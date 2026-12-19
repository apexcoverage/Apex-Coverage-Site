import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { BUILD_BILLING_TAG, buildPremiumCents, isBuildBillingEvent, isBuildBillingInvoice } from "../lib/buildBillingTest";
import { buildOneTimeTestEnabled, readBuildOneTimeTestHistory, startBuildOneTimeTestCheckout, verifiedBuildOneTimeRecords } from "../lib/buildOneTimeTest";
import { startBuildTestCheckout } from "../lib/buildStripeBilling";

const key = "verified-build-key", email = "fixture@example.invalid", vin = "1FTFW1ET3EFA00001";
const details = { id: 12, key, customer: "cus_test", cents: 1875, origin: "http://localhost:3000", autoId: 8 };
const oneTime = { [BUILD_BILLING_TAG]: key, apex_build_payment_purpose: "one_time", apex_build_record_id: "12" };

async function* list<T>(rows: T[]) { yield* rows; }

function fixture() {
  const plans: Stripe.Subscription[] = [], sessions: Stripe.Checkout.Session[] = [], invoices: Stripe.Invoice[] = [];
  const requests: { params: Stripe.Checkout.SessionCreateParams; options: Stripe.RequestOptions }[] = [];
  const stripe = {
    subscriptions: { list: () => list(plans) },
    invoices: {
      list: () => list(invoices),
      retrieve: async (id: string) => invoices.find((invoice) => invoice.id === id),
    },
    checkout: { sessions: {
      list: () => list(sessions),
      create: async (params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions) => {
        requests.push({ params, options });
        return { id: "cs_open", mode: params.mode, customer: params.customer, status: "open", livemode: false, url: "https://checkout.stripe.com/mock" };
      },
    } },
  } as unknown as Stripe;
  return { stripe, plans, sessions, invoices, requests };
}

const plan = (metadata: Stripe.Metadata) => ({ id: "sub_test", status: "active", customer: details.customer, livemode: false, metadata }) as Stripe.Subscription;
const session = (fields: object = {}) => ({
  id: "cs_existing", status: "open", payment_status: "unpaid", mode: "payment", customer: details.customer,
  livemode: false, currency: "usd", amount_total: details.cents, url: "https://checkout.stripe.com/existing", metadata: oneTime, ...fields,
}) as unknown as Stripe.Checkout.Session;
const invoice = (fields: object = {}) => ({
  id: "in_build_test", status: "paid", customer: details.customer, livemode: false, amount_paid: details.cents, currency: "usd",
  status_transitions: { paid_at: 900 }, hosted_invoice_url: "https://invoice.stripe.com/fixture", metadata: oneTime, ...fields,
}) as unknown as Stripe.Invoice;

test("one-time checkout requires dedicated opt-in, a nonproduction test key and exact cents", () => {
  const env = { APEX_BUILD_ONE_TIME_TEST: "1", NEXT_PUBLIC_APEX_BUILD_BILLING_TEST: "1", STRIPE_SECRET_KEY: "sk_test_mock" };
  assert.equal(buildOneTimeTestEnabled(env), true);
  assert.equal(buildOneTimeTestEnabled({ ...env, APEX_BUILD_ONE_TIME_TEST: "0" }), false);
  assert.equal(buildOneTimeTestEnabled({ ...env, VERCEL_ENV: "production" }), false);
  assert.equal(buildOneTimeTestEnabled({ ...env, STRIPE_SECRET_KEY: "sk_live_mock" }), false);
  for (const n of ["0", "0.49", "1.111", "1000000", "-1", "1e4"]) assert.equal(buildPremiumCents(n), null);
  assert.equal(buildPremiumCents("$0.50"), 50);
  assert.equal(buildPremiumCents("999,999.99"), 99_999_999);
});

test("Build one-time is bound to one exact active, separate record and refuses combined plans", () => {
  const build = { id: 12, email, vin, status: "Active", billingTrack: "separate" };
  const auto = { id: 8, email, status: "Won", billingTrack: "separate" };
  assert.equal(verifiedBuildOneTimeRecords({ builds: [build], autos: [auto] }, 12, email, vin).build.id, 12);
  assert.throws(() => verifiedBuildOneTimeRecords({ builds: [build], autos: [auto] }, 12, email, "bad"), /verify its email and VIN/);
  assert.throws(() => verifiedBuildOneTimeRecords({ builds: [{ ...build, status: "Canceled" }], autos: [] }, 12, email, vin), /active Build/);
  assert.throws(() => verifiedBuildOneTimeRecords({ builds: [{ ...build, billingTrack: "" }], autos: [] }, 12, email, vin), /Combined billing is unchanged/);
  assert.throws(() => verifiedBuildOneTimeRecords({ builds: [build], autos: [{ ...auto, billingTrack: "combined" }] }, 12, email, vin), /Combined billing is unchanged/);
  assert.throws(() => verifiedBuildOneTimeRecords({ builds: [build, { ...build, id: 13 }], autos: [] }, 12, email, vin), /unambiguous/);
});

test("checkout is a single test payment with exact amount and tagging; no subscription or premium updates", async () => {
  const f = fixture();
  f.plans.push(plan({ [BUILD_BILLING_TAG]: key }), plan({ leadId: "8" }));
  await startBuildOneTimeTestCheckout(f.stripe, details);
  await startBuildOneTimeTestCheckout(f.stripe, details);
  const [{ params, options }] = f.requests;
  assert.equal(params.mode, "payment");
  assert.equal(params.line_items?.[0].price_data?.unit_amount, 1875);
  assert.equal(params.line_items?.[0].price_data?.recurring, undefined);
  assert.equal(params.subscription_data, undefined);
  assert.equal(params.invoice_creation?.enabled, true);
  assert.deepEqual(params.metadata, oneTime);
  assert.deepEqual(params.invoice_creation?.invoice_data?.metadata, oneTime);
  assert.deepEqual(params.payment_intent_data?.metadata, oneTime);
  assert.equal(f.requests[1].options.idempotencyKey, options.idempotencyKey);
  for (const cents of [49, 100_000_000, 50.1, NaN]) {
    await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, { ...details, cents }), /valid one-time/);
  }
  assert.equal(f.requests.length, 2);
});

test("one-time checkout blocks ambiguous/duplicate subscriptions and reuses only a verified exact open checkout", async () => {
  const f = fixture();
  f.plans.push(plan({}));
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, details), /not clearly linked/);
  f.plans.length = 0;
  f.sessions.push(session({ mode: "subscription", metadata: { [BUILD_BILLING_TAG]: key } }));
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, details), /monthly checkout is still open/);
  f.sessions[0] = session();
  await assert.rejects(startBuildTestCheckout(f.stripe, { key, customer: details.customer, cents: 6100, origin: details.origin, customerPath: "/agent/customers/build-12" }), /separate Build payment is still open/);
  assert.equal(await startBuildOneTimeTestCheckout(f.stripe, details), "https://checkout.stripe.com/existing");
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, { ...details, cents: 1900 }), /already open/);
  f.sessions.push(session({ id: "cs_duplicate" }));
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, details), /More than one/);
  assert.equal(f.requests.length, 0);
});

test("a recent or unsettled Build payment blocks another, and future monthly checkout ignores it", async () => {
  const f = fixture();
  f.sessions.push(session({ status: "complete", payment_status: "unpaid" }));
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, details, 1000), /still processing/);
  f.sessions[0] = session({ status: "complete", payment_status: "paid", invoice: "in_build_test" });
  f.invoices.push(invoice());
  await assert.rejects(startBuildOneTimeTestCheckout(f.stripe, details, 1000), /recent Build payment/);
  assert.equal(f.requests.length, 0);
  await startBuildOneTimeTestCheckout(f.stripe, details, 1300);
  assert.match(f.requests[0].options.idempotencyKey || "", /cs_existing$/);
  await startBuildTestCheckout(f.stripe, { key, customer: details.customer, cents: 6100, origin: details.origin, customerPath: "/agent/customers/build-12" });
  assert.equal(f.requests[1].params.mode, "subscription");
  assert.equal(f.requests[1].params.line_items?.[0].price_data?.unit_amount, 6100);
});

test("paid Build one-time invoices appear once and never become Auto or recurring Build history", async () => {
  const f = fixture();
  const own = invoice();
  f.invoices.push(own, own,
    invoice({ id: "in_open", status: "open" }),
    invoice({ id: "in_auto", metadata: { leadId: "8" } }),
    invoice({ id: "in_recurring", metadata: { [BUILD_BILLING_TAG]: key }, parent: { subscription_details: { subscription: "sub_build" } } }),
    invoice({ id: "in_other_build", metadata: { ...oneTime, apex_build_record_id: "13" } }),
    invoice({ id: "in_other_customer", customer: "cus_other" }),
    invoice({ id: "in_live", livemode: true }),
  );
  assert.deepEqual(await readBuildOneTimeTestHistory(f.stripe, details.customer, key, 12),
    [{ id: own.id, amountPaid: 1875, currency: "usd", paidAt: 900, invoiceUrl: own.hosted_invoice_url }]);
  assert.equal(await isBuildBillingInvoice(f.stripe, own), true);
  assert.equal(await isBuildBillingEvent(f.stripe, { type: "checkout.session.completed", data: { object: session() } } as Stripe.Event), true);
});

