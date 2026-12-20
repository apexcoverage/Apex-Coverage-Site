import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { billingInvoiceSubscriptionId, billingPreviewMisconfigured, BUILD_BILLING_TAG, buildBillingTestEnabled, buildPremiumCents, isBuildBillingEvent, isBuildBillingInvoice } from "../lib/buildBillingTest";
import { findAutoTestBilling, findLatestAutoTestCheckout, ownsAutoTestSubscription } from "../lib/autoStripeBillingTest";
import { AUTO_BILLING_TAG, canCancelLiveCoverageSubscription, classifyLiveSubscriptions, liveAutoLeadForStripeEvent, liveBuildBillingEnabled, liveCancelScope, livePlanState, liveStripeOutsideProduction } from "../lib/liveBuildBilling";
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
  f.sessions.push({ id: "cs_open", mode: "subscription", status: "open", metadata: buildMetadata, url: "https://checkout.stripe.com/open", amount_total: 3700 } as unknown as Stripe.Checkout.Session);
  assert.equal(await startBuildTestCheckout(f.stripe, details), "https://checkout.stripe.com/open");
  await assert.rejects(startBuildTestCheckout(f.stripe, { ...details, cents: 4200 }), /already open/);
  assert.equal(f.requests.length, 0);
});

test("A completed Build checkout and a current Build subscription both block duplicate billing", async () => {
  const f = fixture();
  f.sessions.push({ id: "cs_completed", mode: "subscription", status: "complete", metadata: buildMetadata, subscription: "sub_build" } as unknown as Stripe.Checkout.Session);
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
  assert.equal(state.subscriptionId, "sub_build");
  assert.equal(state.canCancel, true);
  assert.deepEqual(f.invoiceRequests, ["sub_build"]);
});

test("ambiguous Build subscriptions never expose a cancel target", async () => {
  const f = fixture();
  f.plans.push(subscription("sub_build_1", "active", buildMetadata));
  f.plans.push(subscription("sub_build_2", "active", buildMetadata));
  const state = await readBuildTestBilling(f.stripe, details.customer, buildKey);
  assert.equal(state.canStart, false);
  assert.equal(state.canCancel, false);
  assert.equal(state.subscriptionId, undefined);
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

test("live billing uses the existing production key without feature switches", () => {
  const env = { VERCEL_ENV: "production", STRIPE_SECRET_KEY: "sk_live_mock" };
  assert.equal(liveBuildBillingEnabled(env), true);
  assert.equal(liveBuildBillingEnabled({}), false);
  assert.equal(liveBuildBillingEnabled({ ...env, VERCEL_ENV: "preview" }), false);
  assert.equal(liveBuildBillingEnabled({ ...env, STRIPE_SECRET_KEY: "sk_test_mock" }), false);
  assert.equal(liveStripeOutsideProduction({ ...env, VERCEL_ENV: "preview" }), true);
});

test("the five existing subscribers keep their original billing: three Auto, one Build and one combined", () => {
  for (const kind of ["auto", "auto", "auto", "build", "combined"] as const) {
    const auto = { id: 8, status: kind === "build" ? "New" : "Won", stripeSubscriptionId: "sub_legacy", email };
    const build = { id: 10, status: "Active", email };
    const plan = subscription("sub_legacy", "active", { leadId: "8" }, 8900);
    const records = { autos: [auto], builds: kind === "auto" ? [] : [build] };
    if (kind !== "auto") {
      const state = classifyLiveSubscriptions([plan], records, build, "build");
      assert.equal(state.current?.id, plan.id);
      assert.equal(state.legacy, true);
      assert.equal(state.combined, kind === "combined");
    }
    const state = classifyLiveSubscriptions([plan], records, auto, "auto");
    assert.equal(state.current?.id, kind === "build" ? undefined : plan.id);
    assert.equal(state.combined, kind === "combined");
    assert.equal(plan.items.data[0].price.unit_amount, 8900);
    assert.equal(plan.status, "active");
  }
});

test("an existing subscription stays on its original product when the other product is newly activated", () => {
  const plan = subscription("sub_legacy", "active", { leadId: "8" });
  const auto = { id: 8, status: "Won", email };
  const build = { id: 10, status: "Active", email };
  const autoFirst = { autos: [auto], builds: [{ ...build, billingTrack: "separate" }] };
  assert.equal(classifyLiveSubscriptions([plan], autoFirst, auto, "auto").current?.id, plan.id);
  assert.equal(classifyLiveSubscriptions([plan], autoFirst, autoFirst.builds[0], "build").current, undefined);
  const buildFirst = { autos: [{ ...auto, billingTrack: "separate" }], builds: [build] };
  assert.equal(classifyLiveSubscriptions([plan], buildFirst, build, "build").current?.id, plan.id);
  assert.equal(classifyLiveSubscriptions([plan], buildFirst, buildFirst.autos[0], "auto").current, undefined);
});

test("legacy Build-only billing is found by matching Stripe email without an Auto record", async () => {
  const f = fixture(true);
  f.customers.push({ id: "cus_test", email, livemode: true, metadata: {} });
  f.plans.push({ ...subscription("sub_old", "active", {}), livemode: true });
  const records = { autos: [], builds: [{ id: 10, status: "Active", email }] };
  const state = await livePlanState(f.stripe, records, "build", 10);
  assert.equal(state.current?.id, "sub_old");
  assert.equal(state.legacy, true);
  assert.equal(state.combined, false);
  assert.equal(f.requests.length, 0);
  f.customers.push({ id: "cus_other", email, livemode: true, metadata: {} });
  await assert.rejects(livePlanState(f.stripe, records, "build", 10), /More than one/);
});

test("new Auto and Build renewal records stay separate on the same customer", () => {
  const auto = { id: 8, status: "Won", billingTrack: "separate", email, stripeCustomerId: "cus_test" };
  const build = { id: 10, status: "Active", billingTrack: "separate", email, buildBillingKey: buildKey };
  const records = { autos: [auto], builds: [build] };
  const a = subscription("sub_auto", "active", { leadId: "8", [AUTO_BILLING_TAG]: "1" }, 8900, 1894060800);
  const b = subscription("sub_build", "active", buildMetadata, 3700);
  assert.equal(classifyLiveSubscriptions([a, b], records, auto, "auto").current?.id, a.id);
  assert.equal(classifyLiveSubscriptions([a, b], records, build, "build").current?.id, b.id);
  assert.equal(liveAutoLeadForStripeEvent(records, "cus_test", a.id, a.metadata), 8);
  assert.equal(liveAutoLeadForStripeEvent(records, "cus_test", b.id, b.metadata), null);
  assert.equal(liveAutoLeadForStripeEvent(records, "cus_other", a.id, a.metadata), null);
  a.status = "canceled";
  assert.equal(classifyLiveSubscriptions([a, b], records, build, "build").current?.id, b.id);
  assert.equal(classifyLiveSubscriptions([a, b], records, auto, "auto").current, undefined);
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


test("one Stripe customer can have two independently cancelable single-product subscriptions", () => {
  const auto = { id: 8, email, status: "Won", billingTrack: "separate", stripeCustomerId: "cus_test", stripeSubscriptionId: "sub_auto" };
  const build = { id: 9, email, status: "Active", billingTrack: "separate", buildStripeCustomerId: "cus_test", buildBillingKey: buildKey };
  const group = { autos: [auto], builds: [build] };
  const a = subscription("sub_auto", "active", { [AUTO_BILLING_TAG]: "1", leadId: "8" });
  const b = subscription("sub_build", "active", buildMetadata);
  const aState = classifyLiveSubscriptions([a, b], group, auto, "auto");
  const bState = classifyLiveSubscriptions([a, b], group, build, "build");
  assert.equal(aState.current?.customer, bState.current?.customer);
  assert.equal(canCancelLiveCoverageSubscription("auto", { ...aState, record: auto, group }), true);
  assert.equal(canCancelLiveCoverageSubscription("build", { ...bState, record: build, group }), true);
  assert.equal(canCancelLiveCoverageSubscription("build", { ...bState, current: a, record: build, group }), false);
  assert.equal(canCancelLiveCoverageSubscription("auto", { ...aState, current: b, record: auto, group }), false);
});

test("an untagged old subscription stays review-only when either coverage row becomes inactive", () => {
  const old = subscription("sub_old", "active", {});
  const auto = { id: 8, email, status: "Won", stripeSubscriptionId: old.id };
  const build = { id: 9, email, status: "Active" };
  for (const [autoStatus, buildStatus] of [["Won", "Inactive"], ["Inactive", "Active"], ["Won", "Active"]]) {
    const group = { autos: [{...auto, status: autoStatus}], builds: [{...build, status: buildStatus}] };
    if (autoStatus === "Won") {
      const record = group.autos[0];
      const state = classifyLiveSubscriptions([old], group, record, "auto");
      assert.equal(canCancelLiveCoverageSubscription("auto", { ...state, record, group }), false);
    }
    if (buildStatus === "Active") {
      const record = group.builds[0];
      const state = classifyLiveSubscriptions([old], group, record, "build");
      assert.equal(canCancelLiveCoverageSubscription("build", { ...state, record, group }), false);
    }
  }
});

test("Build-only cancel requires one tagged item and no Auto claim, including inactive rows", () => {
  const b = subscription("sub_build", "active", buildMetadata);
  const record = { id: 9, email, status: "Active", buildBillingKey: buildKey };
  const state = { current: b, record, group: { autos: [], builds: [record] }, legacy: false, combined: false };
  assert.equal(canCancelLiveCoverageSubscription("build", state), true);
  assert.equal(canCancelLiveCoverageSubscription("build", { ...state, current: { ...b, metadata: {...b.metadata, [AUTO_BILLING_TAG]:"1"} } }), false);
  assert.equal(canCancelLiveCoverageSubscription("build", { ...state, current: {...b, items:{...b.items,data:[...b.items.data, ...b.items.data]}} }), false);
  assert.equal(canCancelLiveCoverageSubscription("build", { ...state, group: { ...state.group, autos: [{ id: 8, status:"Inactive", stripeSubscriptionId:b.id }] } }), false);
});


test("one Cancel action for the actual Stripe subscription, including combined and older records", () => {
  const customer = { id: "cus_test", livemode: true } as Stripe.Customer;
  const auto = {id: 8, email, status:"Won", stripeSubscriptionId:"sub_old"};
  const build = {id: 9, email, status:"Active", buildBillingKey: buildKey};
  const old = {...subscription("sub_old", "active", {}), livemode: true};
  const a = {...subscription("sub_auto", "active", {[AUTO_BILLING_TAG]:"1", leadId:"8"}), livemode:true};
  const b = {...subscription("sub_build", "active", buildMetadata), livemode:true};
  const group = {autos:[auto],builds:[build]};
  const state = {customer,group,current:old,legacy:true,combined:true};
  assert.equal(liveCancelScope("auto", {...state,record:auto}), undefined);
  assert.equal(liveCancelScope("build", {...state,record:build}), "combined");
  assert.equal(liveCancelScope("build", {...state,record:build,current:{...old,cancel_at_period_end:true}}), undefined);
  assert.equal(liveCancelScope("build", {...state,record:build,customer:undefined}), undefined);
  assert.equal(liveCancelScope("auto", {...state,record:auto,combined:false}), "subscription");
  assert.equal(liveCancelScope("build", {...state,record:build,combined:false}), "subscription");
  assert.equal(liveCancelScope("auto", {...state,record:auto,current:a,combined:false,legacy:false}), "auto");
  assert.equal(liveCancelScope("build", {...state,record:build,current:b,combined:false,legacy:false}), "build");
  assert.equal(liveCancelScope("build", {...state,record:build,current:a,combined:false,legacy:false}), undefined);
});
