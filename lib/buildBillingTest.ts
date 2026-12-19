import type Stripe from "stripe";

export const BUILD_BILLING_TAG = "apex_build_billing_key";
type BillingEnv = Readonly<Record<string, string | undefined>>;

export function isTestStripeKey(key?: string) {
  return /^(?:sk|rk)_test_\S+$/.test(key || "");
}

export function buildBillingTestEnabled(env: BillingEnv = process.env) {
  return env.NEXT_PUBLIC_APEX_BUILD_BILLING_TEST === "1" &&
    env.VERCEL_ENV !== "production" &&
    isTestStripeKey(env.STRIPE_SECRET_KEY);
}

export function billingPreviewMisconfigured(env: BillingEnv = process.env) {
  return env.NEXT_PUBLIC_APEX_BUILD_BILLING_TEST === "1" && !buildBillingTestEnabled(env);
}

export function buildBillingEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function buildPremiumCents(value: unknown): number | null {
  const amount = typeof value === "string" ? value.trim().replace(/^\$/, "").replace(/,/g, "") : "";
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)) return null;
  const cents = Math.round(Number(amount) * 100);
  return cents >= 50 && cents <= 99_999_999 ? cents : null;
}

export function storedBuildPremiumCents(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d{1,8}$/.test(value))) return null;
  const cents = Number(value);
  return Number.isSafeInteger(cents) && cents >= 50 && cents <= 99_999_999 ? cents : null;
}

export function billingStripeId(value: unknown): string {
  return typeof value === "string" ? value : value && typeof value === "object" && "id" in value && typeof value.id === "string" ? value.id : "";
}

export function billingInvoiceSubscriptionId(invoice: Stripe.Invoice) {
  const legacy = invoice as Stripe.Invoice & { subscription?: string | Stripe.Subscription | null };
  return billingStripeId(invoice.parent?.subscription_details?.subscription || legacy.subscription);
}

export function isBuildBillingTag(metadata?: Stripe.Metadata | null, key?: string) {
  const tag = metadata?.[BUILD_BILLING_TAG];
  return key === undefined ? Boolean(tag) : tag === key;
}

export function buildCheckoutKey(buildKey: string, previousSession?: string) {
  return "apex-build-test-checkout:" + buildKey + ":" + (previousSession || "first");
}

export function buildSubscriptionCanRestart(status: Stripe.Subscription.Status) {
  return status === "canceled" || status === "incomplete_expired";
}

export async function isBuildBillingInvoice(stripe: Stripe, invoice: Stripe.Invoice, cache?: Map<string, Promise<boolean>>) {
  const parent = invoice.parent?.subscription_details;
  if (isBuildBillingTag(invoice.metadata) || isBuildBillingTag(parent?.metadata)) return true;
  const id = billingInvoiceSubscriptionId(invoice);
  if (!id) return false;
  const lookup = () => stripe.subscriptions.retrieve(id).then((subscription) => isBuildBillingTag(subscription.metadata));
  if (!cache) return lookup();
  const pending = cache.get(id) || lookup();
  cache.set(id, pending);
  return pending;
}

export async function isBuildBillingEvent(stripe: Stripe, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return isBuildBillingTag(event.data.object.metadata);
    case "invoice.paid":
    case "invoice.payment_failed":
      return isBuildBillingInvoice(stripe, event.data.object);
    default:
      return false;
  }
}
