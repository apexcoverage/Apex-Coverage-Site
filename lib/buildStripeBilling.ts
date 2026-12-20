import { createHash } from "node:crypto";
import type Stripe from "stripe";
import {
  billingStripeId, BUILD_BILLING_TAG, buildBillingEmail, buildCheckoutKey,
  buildSubscriptionCanRestart, isBuildBillingTag,
} from "./buildBillingTest";

const CONTACT_TAG = "apex_test_billing_contact";

export class BuildBillingError extends Error {}

export async function getSharedBillingTestCustomer(
  stripe: Stripe, email: string, linkedIds: string[],
) {
  const normalizedEmail = buildBillingEmail(email);
  if (!normalizedEmail) throw new BuildBillingError("A verified customer email is needed to link test subscriptions.");
  const contact = createHash("sha256").update(normalizedEmail).digest("hex");
  const ids = new Set(linkedIds.filter(Boolean));
  for await (const customer of stripe.customers.list({ email: normalizedEmail, limit: 100 })) {
    if (customer.metadata[CONTACT_TAG] === contact) ids.add(customer.id);
  }
  if (ids.size > 1) throw new BuildBillingError("More than one Stripe customer is linked. Resolve the records before starting checkout.");
  const customerId = [...ids][0];
  if (customerId) {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted || customer.livemode || buildBillingEmail(customer.email) !== normalizedEmail) {
      throw new BuildBillingError("The saved Stripe test customer does not match the verified email.");
    }
    return customer;
  }
  return stripe.customers.create({
    email: normalizedEmail, metadata: { [CONTACT_TAG]: contact },
  }, { idempotencyKey: "apex-dual-test-customer:" + contact });
}

export async function findBuildSubscriptions(stripe: Stripe, customer: string, key: string, live = false) {
  const plans: Stripe.Subscription[] = [];
  for await (const subscription of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (Boolean(subscription.livemode) === live && isBuildBillingTag(subscription.metadata, key)) plans.push(subscription);
  }
  return plans;
}

export async function startBuildTestCheckout(
  stripe: Stripe,
  details: { key: string; customer: string; cents: number; origin: string; customerPath: string; live?: boolean },
) {
  const { key, customer, cents, origin, customerPath, live = false } = details;
  const plans = await findBuildSubscriptions(stripe, customer, key, live);
  if (plans.some((plan) => !buildSubscriptionCanRestart(plan.status))) {
    throw new BuildBillingError("A Build subscription already exists. Review it before starting another.");
  }
  let previous: Stripe.Checkout.Session | undefined;
  for await (const session of stripe.checkout.sessions.list({ customer, limit: 100 })) {
    if (Boolean(session.livemode) !== live || !isBuildBillingTag(session.metadata, key)) continue;
    if (!live && session.mode === "payment" && session.status === "open") {
      throw new BuildBillingError("A separate Build payment is still open. Resolve it before starting monthly checkout.");
    }
    if (session.mode === "subscription" && !previous) previous = session;
  }
  if (previous?.status === "open") {
    if (!previous.url || previous.amount_total !== cents) {
      throw new BuildBillingError("A Build checkout is already open. Complete it or let it expire before changing the amount.");
    }
    return previous.url;
  }
  if (previous?.status === "complete") {
    const sub = plans.find((plan) => plan.id === billingStripeId(previous.subscription));
    if (!sub || !buildSubscriptionCanRestart(sub.status)) {
      throw new BuildBillingError("The previous checkout has completed. Refresh the Build billing status before continuing.");
    }
  }
  const success = new URL(customerPath, origin);
  success.searchParams.set("buildCheckout", "complete");
  const cancel = new URL(customerPath, origin);
  cancel.searchParams.set("buildCheckout", "canceled");
  const metadata = { [BUILD_BILLING_TAG]: key };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription", customer,
    line_items: [{
      quantity: 1, price_data: {
        currency: "usd", unit_amount: cents, recurring: { interval: "month" },
        product_data: { name: "Apex Modified Vehicle Protection" },
      },
    }],
    metadata, subscription_data: { metadata },
    success_url: success.toString(), cancel_url: cancel.toString(),
  }, { idempotencyKey: live ? "live:" + buildCheckoutKey(key, previous?.id) : buildCheckoutKey(key, previous?.id) });
  if (Boolean(session.livemode) !== live || !session.url || session.status !== "open") {
    throw new BuildBillingError("Checkout is no longer open. Refresh the Build billing status.");
  }
  return session.url;
}

export async function readBuildTestBilling(stripe: Stripe, customer: string, key: string, live = false) {
  const plans = await findBuildSubscriptions(stripe, customer, key, live);
  return readBuildInvoiceHistory(stripe, plans);
}

export async function readBuildInvoiceHistory(stripe: Stripe, plans: Stripe.Subscription[]) {
  const current = plans.filter((plan) => !buildSubscriptionCanRestart(plan.status));
  const subscription = current[0] || plans[0];
  const invoiceGroups = await Promise.all(plans.slice(0, 3).map((plan) =>
    stripe.invoices.list({ subscription: plan.id, limit: 8 }),
  ));
  return {
    status: subscription?.status || null,
    pendingCancel: Boolean(subscription?.cancel_at_period_end),
    nextBillingAt: subscription?.items.data[0]?.current_period_end || null,
    subscriptionPremiumCents: subscription?.items.data[0]?.price.unit_amount ?? null,
    canStart: !plans.some((plan) => !buildSubscriptionCanRestart(plan.status)),
    canCancel: current.length === 1 && !current[0].cancel_at_period_end,
    subscriptionId: current.length === 1 ? current[0].id : undefined,
    invoices: invoiceGroups.flatMap((group) => group.data).sort((a, b) => b.created - a.created).slice(0, 8)
      .map((invoice) => ({ id: invoice.id, status: invoice.status, amountPaid: invoice.amount_paid, currency: invoice.currency, created: invoice.created })),
  };
}
