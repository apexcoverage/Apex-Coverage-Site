import type Stripe from "stripe";
import { isCoverageCustomer } from "./agentLifecycle";
import { ownsAutoTestSubscription } from "./autoStripeBillingTest";
import {
  billingInvoiceSubscriptionId, billingStripeId, BUILD_BILLING_TAG, buildBillingEmail, buildBillingTestEnabled,
  buildSubscriptionCanRestart, isBuildBillingTag, storedBuildPremiumCents,
} from "./buildBillingTest";
import { BuildBillingError } from "./buildStripeBilling";
import type { BillingRecord, BillingRecords } from "./liveBuildBilling";

const PURPOSE = "apex_build_payment_purpose";
const ONE_TIME = "one_time";
const BUILD_ID = "apex_build_record_id";
const DUPLICATE_WINDOW_SECONDS = 300;

export function buildOneTimeTestEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.VERCEL_ENV !== "production" && env.APEX_BUILD_ONE_TIME_TEST === "1" && buildBillingTestEnabled(env);
}

export function verifiedBuildOneTimeRecords(records: BillingRecords, id: number, email: string, vin: string) {
  const builds = records.builds.filter((row) => buildBillingEmail(row.email) === email);
  const autos = records.autos.filter((row) => buildBillingEmail(row.email) === email);
  const build = builds.find((row) => row.id === id) as (BillingRecord & { vin?: string }) | undefined;
  if (!email || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || !build || String(build.vin || "").trim().toUpperCase() !== vin ||
      !isCoverageCustomer("build", build)) {
    throw new BuildBillingError("Select an active Build record and verify its email and VIN.");
  }
  if (builds.length !== 1 || autos.length > 1 || build.billingTrack !== "separate" ||
      autos.some((row) => isCoverageCustomer("auto", row) && row.billingTrack !== "separate")) {
    throw new BuildBillingError("One-time Build test payments require an unambiguous, separate Build record. Combined billing is unchanged.");
  }
  return { build, autos };
}

export async function assertNoAmbiguousBuildTestSubscription(
  stripe: Stripe, customer: string, key: string, autoId?: number,
) {
  let builds = 0;
  let autos = 0;
  for await (const plan of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (plan.livemode || billingStripeId(plan.customer) !== customer) {
      throw new BuildBillingError("Stripe returned a subscription outside this test customer.");
    }
    if (buildSubscriptionCanRestart(plan.status)) continue;
    if (isBuildBillingTag(plan.metadata, key)) { builds++; continue; }
    if (autoId !== undefined && ownsAutoTestSubscription(plan, autoId, customer)) { autos++; continue; }
    throw new BuildBillingError("An existing subscription is not clearly linked to this Build or Auto record. No separate payment was started.");
  }
  if (builds > 1 || autos > 1) throw new BuildBillingError("Multiple recurring subscriptions match this record. Review them before collecting a separate payment.");
}

function oneTimeMetadata(key: string, id: number) {
  return { [BUILD_BILLING_TAG]: key, [PURPOSE]: ONE_TIME, [BUILD_ID]: String(id) };
}

function isExactOneTime(metadata: Stripe.Metadata | null | undefined, key: string, id: number) {
  return isBuildBillingTag(metadata, key) && metadata?.[PURPOSE] === ONE_TIME && metadata?.[BUILD_ID] === String(id);
}

export async function startBuildOneTimeTestCheckout(stripe: Stripe, details: {
  key: string; id: number; customer: string; cents: number; origin: string; autoId?: number;
}, now = Math.floor(Date.now() / 1000)) {
  const { key, id, customer, cents, origin, autoId } = details;
  if (storedBuildPremiumCents(cents) !== cents || !key || !Number.isSafeInteger(id) || id < 2 || !customer) {
    throw new BuildBillingError("Enter a valid one-time Build amount of at least $0.50.");
  }
  await assertNoAmbiguousBuildTestSubscription(stripe, customer, key, autoId);
  let latest: Stripe.Checkout.Session | undefined;
  let open: Stripe.Checkout.Session | undefined;
  for await (const session of stripe.checkout.sessions.list({ customer, limit: 100 })) {
    if (session.livemode || billingStripeId(session.customer) !== customer) {
      throw new BuildBillingError("Stripe returned checkout outside this test customer.");
    }
    const isBuild = isBuildBillingTag(session.metadata, key);
    if (session.status === "open" && session.mode === "subscription" &&
        (isBuild || !session.metadata?.leadId || isBuildBillingTag(session.metadata))) {
      throw new BuildBillingError("A monthly checkout is still open. Resolve it before opening a separate Build payment.");
    }
    if (session.mode !== "payment" || !isExactOneTime(session.metadata, key, id)) {
      if (session.status === "open" && isBuild && session.mode === "payment") {
        throw new BuildBillingError("An older Build payment checkout cannot be matched safely.");
      }
      continue;
    }
    if (!latest) latest = session;
    if (session.status === "open") {
      if (open) throw new BuildBillingError("More than one Build one-time checkout is already open.");
      open = session;
    }
  }
  if (latest?.status === "complete") {
    const invoiceId = billingStripeId(latest.invoice);
    if (latest.payment_status !== "paid" || !invoiceId) {
      throw new BuildBillingError("A Build payment is still processing. Check its history before trying again.");
    }
    const invoice = await stripe.invoices.retrieve(invoiceId);
    const paidAt = invoice.status_transitions.paid_at;
    if (invoice.livemode || billingStripeId(invoice.customer) !== customer || invoice.status !== "paid" ||
        !isExactOneTime(invoice.metadata, key, id) || !paidAt || now - paidAt < DUPLICATE_WINDOW_SECONDS) {
      throw new BuildBillingError("A recent Build payment is paid or still processing. Check its history before trying again.");
    }
  }
  if (open) {
    if (!open.url || open.amount_total !== cents || open.currency !== "usd") {
      throw new BuildBillingError("A one-time Build checkout is already open. Resolve it before changing the amount.");
    }
    return open.url;
  }

  const success = new URL("/agent/customers/build-" + id, origin);
  success.searchParams.set("buildOneTime", "complete");
  const cancel = new URL("/agent/customers/build-" + id, origin);
  cancel.searchParams.set("buildOneTime", "canceled");
  const metadata = oneTimeMetadata(key, id);
  const session = await stripe.checkout.sessions.create({
    mode: "payment", customer, payment_method_types: ["card"],
    line_items: [{ quantity: 1, price_data: {
      currency: "usd", unit_amount: cents, product_data: { name: "Apex Build Protection One-Time Payment" },
    } }],
    metadata, payment_intent_data: { metadata },
    invoice_creation: { enabled: true, invoice_data: { metadata } },
    success_url: success.toString(), cancel_url: cancel.toString(),
  }, { idempotencyKey: ["apex-build-one-time-test", key, id, customer, latest?.id || "first"].join(":") });
  if (session.livemode || !session.url || session.status !== "open" || session.mode !== "payment" ||
      billingStripeId(session.customer) !== customer) {
    throw new BuildBillingError("The one-time Build test checkout is not open for this customer.");
  }
  return session.url;
}

export async function readBuildOneTimeTestHistory(stripe: Stripe, customer: string, key: string, id: number) {
  const paid: Array<{ id: string; amountPaid: number; currency: string; paidAt: number; invoiceUrl: string | null }> = [];
  const seen = new Set<string>();
  for await (const invoice of stripe.invoices.list({ customer, status: "paid", limit: 100 })) {
    if (invoice.livemode || billingStripeId(invoice.customer) !== customer || invoice.status !== "paid" ||
        !invoice.id || seen.has(invoice.id) || billingInvoiceSubscriptionId(invoice) ||
        !isExactOneTime(invoice.metadata, key, id) || invoice.amount_paid < 50 || invoice.currency !== "usd") continue;
    seen.add(invoice.id);
    paid.push({ id: invoice.id, amountPaid: invoice.amount_paid, currency: invoice.currency,
      paidAt: invoice.status_transitions.paid_at ?? invoice.created, invoiceUrl: invoice.hosted_invoice_url ?? null });
    if (paid.length >= 20) break;
  }
  return paid.sort((a, b) => b.paidAt - a.paidAt);
}

