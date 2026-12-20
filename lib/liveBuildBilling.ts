import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { billingStripeId, buildBillingEmail, buildSubscriptionCanRestart, isBuildBillingTag } from "./buildBillingTest";
import { isCoverageCustomer } from "./agentLifecycle";

export const AUTO_BILLING_TAG = "apex_auto_coverage";
const CONTACT_TAG = "apex_billing_contact";
type Env = Readonly<Record<string, string | undefined>>;
export type BillingKind = "auto" | "build";
export type BillingRecord = { id: number; status?: string; email?: string; billingTrack?: string; monthlyPremium?: string; stripeCustomerId?: string; stripeSubscriptionId?: string; buildBillingKey?: string; buildStripeCustomerId?: string };
export type BillingRecords = { autos: BillingRecord[]; builds: BillingRecord[] };
export class LiveBillingError extends Error {}

export function liveBuildBillingEnabled(env: Env = process.env) {
  return env.VERCEL_ENV === "production" && /^(?:sk|rk)_live_\S+$/.test(env.STRIPE_SECRET_KEY || "");
}

export function liveStripeOutsideProduction(env: Env = process.env) {
  return env.VERCEL_ENV !== "production" && /^(?:sk|rk)_live_\S+$/.test(env.STRIPE_SECRET_KEY || "");
}

export async function checkLegacyCheckout(stripe: Stripe, customerId: string) {
  for await (const session of stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 100 })) {
    if (session.mode === "subscription" && !isBuildBillingTag(session.metadata) && !session.metadata?.[AUTO_BILLING_TAG]) {
      throw new LiveBillingError("An older Stripe checkout is still open. Review it in Stripe before starting another.");
    }
  }
}

export function billingRecordsForEmail(records: BillingRecords, email: string) {
  const match = (row: BillingRecord) => Boolean(email && buildBillingEmail(row.email) === email);
  return { autos: records.autos.filter(match), builds: records.builds.filter(match) };
}

export function getLiveBillingRecord(records: BillingRecords, kind: BillingKind, id: number) {
  const record = (kind === "auto" ? records.autos : records.builds).find((row) => Number(row.id) === id);
  if (!record) throw new LiveBillingError("Coverage record not found. Refresh the profile.");
  const email = buildBillingEmail(record.email);
  if (!email) throw new LiveBillingError("Save the customer's email before using billing.");
  return { record, email, group: billingRecordsForEmail(records, email) };
}

export function activeLegacyCoverage(group: BillingRecords) {
  const legacyAuto = group.autos.filter((row) => isCoverageCustomer("auto", row) && row.billingTrack !== "separate");
  const legacyBuild = group.builds.filter((row) => isCoverageCustomer("build", row) && row.billingTrack !== "separate");
  return { auto: legacyAuto.length > 0, build: legacyBuild.length > 0 };
}

export async function getLiveStripeCustomer(stripe: Stripe, email: string, group: BillingRecords, create = false) {
  const ids = new Set([
    ...group.autos.map((row) => String(row.stripeCustomerId || "").trim()),
    ...group.builds.map((row) => String(row.buildStripeCustomerId || "").trim()),
  ].filter(Boolean));
  const spellings = new Set([email, ...[...group.autos, ...group.builds].map((row) => String(row.email || "").trim()).filter(Boolean)]);
  for (const spelling of spellings) {
    for await (const customer of stripe.customers.list({ email: spelling, limit: 100 })) {
      if (customer.livemode && buildBillingEmail(customer.email) === email) ids.add(customer.id);
    }
  }
  if (ids.size > 1) throw new LiveBillingError("More than one Stripe customer matches. Verify the Stripe record before taking payment.");
  const id = [...ids][0];
  if (id) {
    const customer = await stripe.customers.retrieve(id);
    if (customer.deleted || !customer.livemode || buildBillingEmail(customer.email) !== email) {
      throw new LiveBillingError("The Stripe customer does not match this profile. Verify it before taking payment.");
    }
    return customer;
  }
  if (group.autos.some((row) => row.stripeSubscriptionId) || group.builds.some((row) => row.buildBillingKey && row.buildStripeCustomerId)) {
    throw new LiveBillingError("An existing billing record couldn’t be verified. Don’t start another checkout.");
  }
  if (!create) return undefined;
  const contact = createHash("sha256").update(email).digest("hex");
  const customer = await stripe.customers.create({ email, metadata: { [CONTACT_TAG]: contact } }, {
    idempotencyKey: "apex-live-customer:" + contact,
  });
  if (!customer.livemode) throw new LiveBillingError("The Stripe customer was not created in live mode.");
  return customer;
}

export function classifyLiveSubscriptions(plans: Stripe.Subscription[], group: BillingRecords, record: BillingRecord, kind: BillingKind) {
  const current = plans.filter((plan) => !buildSubscriptionCanRestart(plan.status));
  const legacy = current.filter((plan) => !isBuildBillingTag(plan.metadata) && !plan.metadata?.[AUTO_BILLING_TAG]);
  const covered = activeLegacyCoverage(group);
  if (legacy.length > 1 || (legacy.length && !covered.auto && !covered.build)) {
    throw new LiveBillingError("Existing recurring billing could not be assigned to a single plan. Review Stripe before taking another payment.");
  }
  const legacyPlan = legacy[0];
  const combined = Boolean(legacyPlan && covered.auto && covered.build);
  const shared = legacyPlan && covered[kind] && record.billingTrack !== "separate" ? legacyPlan : undefined;
  const owns = (plan: Stripe.Subscription) => kind === "auto"
    ? !isBuildBillingTag(plan.metadata) && (plan.id === record.stripeSubscriptionId || plan.metadata?.leadId === String(record.id))
    : Boolean(record.buildBillingKey && isBuildBillingTag(plan.metadata, record.buildBillingKey));
  const own = plans.filter((plan) => (kind === "build" || plan.metadata?.[AUTO_BILLING_TAG]) && owns(plan));
  const active = own.filter((plan) => !buildSubscriptionCanRestart(plan.status));
  if (active.length > 1 || (active.length && shared) ||
      (kind === "auto" && Boolean(shared && !combined && !owns(shared) && group.autos.filter((row) => isCoverageCustomer("auto", row)).length !== 1))) {
    throw new LiveBillingError("Multiple or conflicting subscriptions match this coverage. Review Stripe before making changes.");
  }
  if (!active.length && !shared && current.some((plan) => kind === "auto"
    ? plan.metadata?.[AUTO_BILLING_TAG] && !group.autos.some((row) => ownsTaggedAuto(plan, row))
    : isBuildBillingTag(plan.metadata) && !group.builds.some((row) => row.buildBillingKey && isBuildBillingTag(plan.metadata, row.buildBillingKey)))) {
    throw new LiveBillingError("An existing subscription is not linked to a coverage record. Review Stripe before taking another payment.");
  }
  return { current: active[0] || shared, own, legacy: Boolean(shared), combined: combined && Boolean(shared) };
}

// Row status can change independently of a Stripe subscription. Older untagged
// subscriptions are never eligible for one-product cancellation in the portal.
export function canCancelLiveCoverageSubscription(kind: BillingKind, state: {
  current?: Stripe.Subscription; legacy: boolean; combined: boolean;
  record: BillingRecord; group: BillingRecords;
}) {
  const plan = state.current;
  if (!plan || state.legacy || state.combined || buildSubscriptionCanRestart(plan.status) ||
      !isCoverageCustomer(kind, state.record) || plan.items.has_more || plan.items.data.length !== 1) return false;
  if (kind === "auto") return ownsTaggedAuto(plan, state.record);
  return Boolean(state.record.buildBillingKey && isBuildBillingTag(plan.metadata, state.record.buildBillingKey) &&
    !plan.metadata?.[AUTO_BILLING_TAG] && !state.group.autos.some((row) => row.stripeSubscriptionId === plan.id));
}

// A cancellation ends exactly one Stripe subscription. An untagged subscription
// needs whole-subscription wording even if only one local coverage row is active.
export function liveCancelScope(kind: BillingKind, state: {
  current?: Stripe.Subscription; customer?: Stripe.Customer; legacy: boolean; combined: boolean;
  record: BillingRecord; group: BillingRecords;
}): "combined" | "subscription" | BillingKind | undefined {
  const plan = state.current;
  if (!state.customer || !plan || !plan.livemode || billingStripeId(plan.customer) !== state.customer.id ||
      plan.cancel_at_period_end || buildSubscriptionCanRestart(plan.status) || !isCoverageCustomer(kind, state.record)) return;
  if (state.combined) return kind === "build" ? "combined" : undefined;
  if (state.legacy) return "subscription";
  if (kind === "auto") return ownsTaggedAuto(plan, state.record) ? "auto" : undefined;
  if (state.record.buildBillingKey && isBuildBillingTag(plan.metadata, state.record.buildBillingKey) &&
      !plan.metadata?.[AUTO_BILLING_TAG] && !state.group.autos.some(row => row.stripeSubscriptionId === plan.id)) return "build";
}

export function ownsTaggedAuto(plan: Stripe.Subscription, record: BillingRecord) {
  return Boolean(plan.metadata?.[AUTO_BILLING_TAG] && !isBuildBillingTag(plan.metadata) &&
    (plan.id === record.stripeSubscriptionId || plan.metadata.leadId === String(record.id)));
}

export function liveAutoLeadForStripeEvent(records: BillingRecords, customerId: string, subId: string, metadata?: Stripe.Metadata | null) {
  if (!customerId || !metadata?.[AUTO_BILLING_TAG] || isBuildBillingTag(metadata)) return null;
  const linked = records.autos.filter((row) => row.stripeCustomerId === customerId);
  const exact = subId ? linked.filter((row) => row.stripeSubscriptionId === subId) : [];
  const matching = exact.length ? exact : linked.filter((row) => String(row.id) === metadata.leadId);
  return matching.length === 1 ? Number(matching[0].id) : null;
}

export async function livePlanState(stripe: Stripe, records: BillingRecords, kind: BillingKind, id: number, create = false) {
  const selected = getLiveBillingRecord(records, kind, id);
  const customer = await getLiveStripeCustomer(stripe, selected.email, selected.group, create);
  const plans: Stripe.Subscription[] = [];
  if (customer) {
    for await (const sub of stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 100 })) {
      if (sub.livemode && billingStripeId(sub.customer) === customer.id) plans.push(sub);
    }
  }
  const state = classifyLiveSubscriptions(plans, selected.group, selected.record, kind);
  const needsReview = !customer && selected.record.billingTrack !== "separate" && isCoverageCustomer(kind, selected.record);
  return { ...selected, ...state, customer, needsReview };
}

export async function liveLegacyBelongsInBuild(stripe: Stripe, records: BillingRecords, customerId: string) {
  if (!customerId) return false;
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted || !customer.livemode) return false;
  return activeLegacyCoverage(billingRecordsForEmail(records, buildBillingEmail(customer.email))).build;
}
