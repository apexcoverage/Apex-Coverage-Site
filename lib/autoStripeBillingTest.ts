import type Stripe from "stripe";
import { billingStripeId, buildBillingEmail, buildSubscriptionCanRestart, isBuildBillingTag } from "./buildBillingTest";

export class AutoBillingLookupError extends Error {}

export type AutoTestLead = { id: number; email?: string; stripeCustomerId?: string; stripeSubscriptionId?: string };

export function ownsAutoTestSubscription(plan: Stripe.Subscription, leadId: number, customerId: string, live = false) {
  return Boolean(plan.livemode) === live && !isBuildBillingTag(plan.metadata) &&
    plan.metadata?.leadId === String(leadId) && billingStripeId(plan.customer) === customerId;
}

export async function findAutoTestBilling(stripe: Stripe, lead: AutoTestLead, live = false) {
  const customerId = String(lead.stripeCustomerId || "").trim();
  if (!customerId) {
    if (lead.stripeSubscriptionId) throw new AutoBillingLookupError("The saved Auto subscription has no linked Stripe customer. Review the Stripe record before continuing.");
    return { customerId, subscriptions: [] as Stripe.Subscription[], current: undefined };
  }
  const customer = await stripe.customers.retrieve(customerId);
  const email = buildBillingEmail(lead.email);
  if (customer.deleted || Boolean(customer.livemode) !== live || (email && buildBillingEmail(customer.email) !== email)) {
    throw new AutoBillingLookupError("The Stripe customer does not match this Auto record.");
  }
  const subscriptions: Stripe.Subscription[] = [];
  for await (const plan of stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 })) {
    if (ownsAutoTestSubscription(plan, lead.id, customerId, live)) subscriptions.push(plan);
    else if (plan.id === lead.stripeSubscriptionId ||
      (!plan.metadata?.leadId && !isBuildBillingTag(plan.metadata) && !buildSubscriptionCanRestart(plan.status))) {
      throw new AutoBillingLookupError("An existing subscription cannot be safely linked to this Auto record. Review it in Stripe.");
    }
  }
  const open = subscriptions.filter((plan) => !buildSubscriptionCanRestart(plan.status));
  if (open.length > 1) throw new AutoBillingLookupError("Multiple Auto subscriptions match this record. Review them in Stripe before continuing.");
  return { customerId, subscriptions, current: open[0] };
}

export async function findLatestAutoTestCheckout(stripe: Stripe, customerId: string, leadId: number, live = false) {
  for await (const session of stripe.checkout.sessions.list({ customer: customerId, limit: 100 })) {
    if (Boolean(session.livemode) === live && session.mode === "subscription" && !isBuildBillingTag(session.metadata) &&
      session.metadata?.leadId === String(leadId)) return session;
  }
  return undefined;
}
