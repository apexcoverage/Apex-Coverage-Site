import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { billingInvoiceSubscriptionId, billingPreviewMisconfigured, BUILD_BILLING_TAG, buildBillingTestEnabled, buildPremiumCents, isBuildBillingEvent, isBuildBillingInvoice } from "../lib/buildBillingTest";
import { findAutoTestBilling, findLatestAutoTestCheckout, ownsAutoTestSubscription } from "../lib/autoStripeBillingTest";
import { getBuildPilot, liveBuildBillingEnabled, matchesBuildPilot, pilotCheckoutEnabled } from "../lib/liveBuildBilling";
import { getSharedBillingTestCustomer, readBuildTestBilling, startBuildTestCheckout } from "../lib/buildStripeBilling";

const email = "agent-test@example.test";
const buildKey = "test-build-key";
const buildMetadata = { [BUILD_BILLING_TAG]: buildKey };
const details = { key: buildKey, customer: "cus_test", cents: 3700, origin: "http://localhost:3000", customerPath: "/agent/customers/build-2" };

async function* list<T>(items: T[]) { yield* items; }

function fixture(live = false) {
  const customers: Array<{ id: string; email: string; metadata: Stripe.Metadata; livemode: boolean }> = [];
  const plans: Stripe.Subscription[] = [];
  const sessions: Stripe.Checkout.Session[] = [];
  const requests: Array<{ params: Stripe.Checkout.SessionCreateParams; options: Stripe.RequestOptions }> = [];
  const invoiceRequests: string[] = [];
  let reads = 0;
  const stripe = {
    customers: {
      list: ({ email: value }: { email: string }) => list(customers.filter((customer) => customer.email === value)),
      retrieve: async (id: string) => customers.find((customer) => customer.id === id),
      create: async (params: { email: string; metadata: Stripe.Metadata }) => {
        const customer = { ...params, id: "cus_test", livemode: false };
        customers.push(customer);
        return customer;
      },
    },
    subscriptions: {
      list: () => list(plans),
      retrieve: async (id: string) => { ++reads; return plans.find((plan) => plan.id === id); },
    },
    checkout: { sessions: {
      list: () => list(sessions),
      create: async (params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions) => {
        requests.push({ params, options });
        return { status: "open", livemode: live, url: "https://checkout.stripe.com/mock" };
      },
    } },
    invoices: {
      list: async ({ subscription }: { subscription: string }) => {
        invoiceRequests.push(subscription);
        return { data: [] };
      },
    },
  } as unknown as Stripe;
  return { stripe, customers, plans, sessions, requests, invoiceRequests, reads: () => reads };
}

function subscription(id: string, status: Stripe.Subscription.Status, metadata: Stripe.Metadata, cents = 3700, period = 1893456000) {
  return { id, status, metadata, customer: "cus_test", livemode: false, items: { data: [{ price: { unit_amount: cents }, current_period_end: period }] } } as Stripe.Subscription;
}

test("Build billing cannot operate with a live key or on Vercel Production", () => {
  const env = { NEXT_PUBLIC_APEX_BUILD_BILLING_TEST: "1", STRIPE_SECRET_KEY: "sk_test_mock" };
  assert.equal(buildBillingTestEnabled(env), true);
  assert.equal(buildBillingTestEnabled({ ...env, VERCEL_ENV: "production" }), false);
  assert.equal(buildBillingTestEnabled({ ...env, STRIPE_SECRET_KEY: "sk_live_mock" }), false);
  assert.equal(buildBillingTestEnabled({ ...env, NEXT_PUBLIC_APEX_BUILD_BILLING_TEST: "0" }), false);
  assert.equal(billingPreviewMisconfigured({ ...env, STRIPE_SECRET_KEY: "sk_live_mock" }), true);
  assert.equal(billingPreviewMisconfigured({ STRIPE_SECRET_KEY: "sk_live_mock" }), false);
});

test("Build pricing validates cents and remains independent of Auto pricing", () => {
  assert.equal(buildPremiumCents("$37.50"), 3750);
  for (const invalid of ["", "0.49", "-1", "1.234", "1000000", "1e3"]) assert.equal(buildPremiumCents(invalid), null);
});

test("Build-first enrollment provides the same Stripe customer when Auto is added later", async () => {
  const f = fixture();
  const build = await getSharedBillingTestCustomer(f.stripe, email, []);
  const auto = await getSharedBillingTestCustomer(f.stripe, email, []);
  assert.equal(auto.id, build.id);
  assert.equal(f.customers.length, 1);
});

test("Auto-first enrollment reuses the linked customer and refuses conflicting links", async () => {
  const f = fixture();
  f.customers.push({ id: "cus_auto", email, metadata: { leadId: "12" }, livemode: false });
  assert.equal((await getSharedBillingTestCustomer(f.stripe, email, ["cus_auto"])).id, "cus_auto");
  await assert.rejects(getSharedBillingTestCustomer(f.stripe, email, ["cus_auto", "cus_other"]), /More than one/);
  await assert.rejects(getSharedBillingTestCustomer(f.stripe, "another@example.test", ["cus_auto"]), /does not match/);
});

test("Build can start while Auto is already active, with its own premium and checkout tag", async () => {
  const f = fixture();
  f.plans.push(subscription("sub_auto", "active", { leadId: "8" }, 12200));
  await startBuildTestCheckout(f.stripe, details);
  const { params, options } = f.requests[0];
  assert.deepEqual(params.subscription_data?.metadata, buildMetadata);
  assert.equal(params.mode, "subscription");
  assert.equal(params.customer, "cus_test");
  assert.equal(params.line_items?.[0].price_data?.unit_amount, 3700);
  assert.equal(params.line_items?.[0].price_data?.recurring?.interval, "month");
  await startBuildTestCheckout(f.stripe, details);
  assert.equal(f.requests[1].options.idempotencyKey, options.idempotencyKey);
});

test("Build checkout reuses its open session and refuses another for a different amount", async () => {
  const f = fixture();
  f.sessions.push({ id: "cs_open", status: "open", metadata: buildMetadata, url: "https://checkout.stripe.com/open", amount_total: 3700 } as unknown as Stripe.Checkout.Session);
  assert.equal(await startBuildTestCheckout(f.stripe, details), "https://checkout.stripe.com/open");
  await assert.rejects(startBuildTestCheckout(f.stripe, { ...details, cents: 4200 }), /already open/);
  assert.equal(f.requests.length, 0);
});

test("A completed Build checkout and a current Build subscription both block duplicate billing", async () => {
  const f = fixture();
  f.sessions.push({ id: "cs_completed", status: "complete", metadata: buildMetadata, subscription: "sub_build" } as unknown as Stripe.Checkout.Session);
  await assert.rejects(startBuildTestCheckout(f.stripe, details), /has completed/);
  f.plans.push(subscription("sub_build", "past_due", buildMetadata));
  await assert.rejects(startBuildTestCheckout(f.stripe, details), /already exists/);
  assert.equal(f.requests.length, 0);
});

test("Build status and renewal date use only its subscription and invoices", async () => {
  const f = fixture();
  f.plans.push(subscription("sub_auto", "active", { leadId: "8" }, 12200, 1894060800));
  f.plans.push(subscription("sub_build", "active", buildMetadata));
  const state = await readBuildTestBilling(f.stripe, details.customer, buildKey);
  assert.equal(state.subscriptionPremiumCents, 3700);
  assert.equal(state.nextBillingAt, 1893456000);
  assert.equal(state.canStart, false);
  assert.deepEqual(f.invoiceRequests, ["sub_build"]);
});

test("Build events do not enter Auto webhook processing or manual sync", async () => {
  const f = fixture();
  f.plans.push(subscription("sub_auto", "active", { leadId: "8" }));
  f.plans.push(subscription("sub_build", "active", buildMetadata));
  const modern = { parent: { subscription_details: { subscription: "sub_build", metadata: buildMetadata } } } as unknown as Stripe.Invoice;
  const legacy = { subscription: "sub_build", customer: "cus_test" } as unknown as Stripe.Invoice;
  const legacyAuto = { subscription: "sub_auto", customer: "cus_test" } as unknown as Stripe.Invoice;
  assert.equal(billingInvoiceSubscriptionId(modern), "sub_build");
  assert.equal(billingInvoiceSubscriptionId(legacyAuto), "sub_auto");
  assert.equal(await isBuildBillingEvent(f.stripe, { type: "invoice.paid", data: { object: modern } } as Stripe.Event), true);
  const cache = new Map<string, Promise<boolean>>();
  assert.equal(await isBuildBillingInvoice(f.stripe, legacy, cache), true);
  assert.equal(await isBuildBillingInvoice(f.stripe, legacy, cache), true);
  assert.equal(await isBuildBillingInvoice(f.stripe, legacyAuto, cache), false);
  assert.equal(f.reads(), 2);
});

test("Auto state recovers a missing sheet subscription ID without adopting Build", async () => {
  const f = fixture();
  const customer = await getSharedBillingTestCustomer(f.stripe, email, []);
  const build = subscription("sub_build", "active", { ...buildMetadata, leadId: "8" });
  const auto = subscription("sub_auto", "active", { leadId: "8" }, 8900);
  f.plans.push(build, auto, subscription("sub_other_auto", "active", { leadId: "12" }));
  const lead = { id: 8, email, stripeCustomerId: customer.id, stripeSubscriptionId: "" };
  const state = await findAutoTestBilling(f.stripe, lead);
  assert.equal(state.current?.id, "sub_auto");
  assert.deepEqual(state.subscriptions.map((plan) => plan.id), ["sub_auto"]);
  assert.equal(ownsAutoTestSubscription(build, 8, customer.id), false);
  assert.equal(ownsAutoTestSubscription(auto, 8, "cus_unmatched"), false);
  await assert.rejects(findAutoTestBilling(f.stripe, { ...lead, stripeSubscriptionId: "sub_build" }), /cannot be safely linked/);
  await assert.rejects(findAutoTestBilling(f.stripe, { ...lead, email: "different@example.test" }), /does not match/);
});

test("a scheduled Auto cancellation still blocks another monthly signup until the plan ends", async () => {
  const f = fixture();
  const customer = await getSharedBillingTestCustomer(f.stripe, email, []);
  const lead = { id: 8, email, stripeCustomerId: customer.id };
  const auto = subscription("sub_auto", "active", { leadId: "8" });
  auto.cancel_at_period_end = true;
  f.plans.push(auto, subscription("sub_build", "active", buildMetadata));
  assert.equal((await findAutoTestBilling(f.stripe, lead)).current?.cancel_at_period_end, true);
  auto.status = "canceled";
  assert.equal((await findAutoTestBilling(f.stripe, lead)).current, undefined);
});

test("Auto renewal status refuses ambiguous or untagged current subscriptions", async () => {
  const f = fixture();
  const customer = await getSharedBillingTestCustomer(f.stripe, email, []);
  const lead = { id: 8, email, stripeCustomerId: customer.id };
  f.plans.push(subscription("sub_auto", "active", { leadId: "8" }));
  f.plans.push(subscription("sub_auto_dupe", "incomplete", { leadId: "8" }));
  await assert.rejects(findAutoTestBilling(f.stripe, lead), /Multiple Auto subscriptions/);
  f.plans.pop();
  f.plans.push(subscription("sub_untagged", "active", {}));
  await assert.rejects(findAutoTestBilling(f.stripe, lead), /cannot be safely linked/);
});

test("a pending Build checkout never becomes the Auto checkout", async () => {
  const f = fixture();
  f.sessions.push(
    { id: "cs_build", mode: "subscription", metadata: { ...buildMetadata, leadId: "8" } } as unknown as Stripe.Checkout.Session,
    { id: "cs_other", mode: "subscription", metadata: { leadId: "12" } } as unknown as Stripe.Checkout.Session,
    { id: "cs_manual", mode: "payment", metadata: { leadId: "8" } } as unknown as Stripe.Checkout.Session,
    { id: "cs_auto", mode: "subscription", metadata: { leadId: "8" } } as unknown as Stripe.Checkout.Session,
  );
  assert.equal((await findLatestAutoTestCheckout(f.stripe, "cus_test", 8))?.id, "cs_auto");
});

test("the live pilot is off by default, isolated from Preview and test keys, and limited to the approved record", () => {
  const env = {
    VERCEL_ENV: "production", STRIPE_SECRET_KEY: "sk_live_mock",
    APEX_BUILD_BILLING_LIVE: "1", APEX_BUILD_BILLING_PILOT_CHECKOUT: "1",
    APEX_BUILD_BILLING_PILOT: JSON.stringify({
      email: "customer@billing.invalid", vin: "1FTFW1ET3EFA00001",
      stripeCustomerId: "cus_Approved", monthlyPremium: "43.00",
    }),
  };
  assert.equal(liveBuildBillingEnabled({}), false);
  assert.equal(liveBuildBillingEnabled({ ...env, VERCEL_ENV: "preview" }), false);
  assert.equal(liveBuildBillingEnabled({ ...env, STRIPE_SECRET_KEY: "sk_test_mock" }), false);
  assert.equal(liveBuildBillingEnabled({ ...env, NEXT_PUBLIC_APEX_BUILD_BILLING_TEST: "1" }), false);
  const pilot = getBuildPilot(env);
  assert.ok(pilot);
  assert.equal(pilot.cents, 4300);
  assert.equal(matchesBuildPilot(pilot, { email: pilot.email, vin: pilot.vin, customerId: pilot.stripeCustomerId }), true);
  assert.equal(matchesBuildPilot(pilot, { email: pilot.email, vin: "1FTFW1ET3EFA00002" }), false);
  assert.equal(matchesBuildPilot(pilot, { email: pilot.email, vin: pilot.vin, customerId: "cus_Other" }), false);
  assert.equal(getBuildPilot({ ...env, APEX_BUILD_BILLING_PILOT: "{invalid" }), null);
  assert.equal(getBuildPilot({ ...env, APEX_BUILD_BILLING_PILOT: env.APEX_BUILD_BILLING_PILOT.replace("customer@billing.invalid", "fake@example.test") }), null);
  assert.equal(pilotCheckoutEnabled(env), true);
  assert.equal(pilotCheckoutEnabled({ ...env, APEX_BUILD_BILLING_PILOT_CHECKOUT: "0" }), false);
  assert.equal(liveBuildBillingEnabled({ ...env, APEX_BUILD_BILLING_PILOT_CHECKOUT: "0" }), true);
});

test("a live Build checkout creates a separate Stripe subscription without replacing an existing Auto plan", async () => {
  const f = fixture(true);
  const auto = subscription("sub_auto", "active", { leadId: "8" }, 8900);
  auto.livemode = true;
  f.plans.push(auto);
  await startBuildTestCheckout(f.stripe, { ...details, live: true });
  assert.equal(f.requests[0].params.customer, auto.customer);
  assert.equal(f.requests[0].params.line_items?.[0].price_data?.unit_amount, 3700);
  assert.deepEqual(f.requests[0].params.subscription_data?.metadata, buildMetadata);
  assert.equal(auto.items.data[0].price.unit_amount, 8900);
  assert.equal(auto.status, "active");
  assert.match(f.requests[0].options.idempotencyKey!, /^live:/);
});
