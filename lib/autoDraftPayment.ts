import type Stripe from "stripe";
import { billingInvoiceSubscriptionId, billingStripeId, isBuildBillingTag } from "./buildBillingTest";
import { suggestedMonthlyExpiration } from "./insuranceCards";

export function autoDraftPaidAt(invoice: Stripe.Invoice, sub: Stripe.Subscription) {
  const paidAt = invoice.status_transitions?.paid_at;
  if (invoice.status !== "paid" || !Number.isSafeInteger(invoice.amount_paid) || invoice.amount_paid <= 0 ||
      (invoice.billing_reason !== "subscription_create" && invoice.billing_reason !== "subscription_cycle") ||
      !paidAt || !Number.isSafeInteger(paidAt) || paidAt < 1 ||
      invoice.lines.has_more || sub.items.has_more || sub.status === "canceled" ||
      isBuildBillingTag(invoice.metadata) || isBuildBillingTag(invoice.parent?.subscription_details?.metadata) ||
      isBuildBillingTag(sub.metadata) || billingInvoiceSubscriptionId(invoice) !== sub.id ||
      !billingStripeId(invoice.customer) || billingStripeId(invoice.customer) !== billingStripeId(sub.customer)) return;
  const items = new Map(sub.items.data.map(item => [item.id, item.price.recurring]));
  const ends = new Set<number>();
  for (const line of invoice.lines.data) {
    const details = line.parent?.subscription_item_details;
    const legacy = line as Stripe.InvoiceLineItem & { subscription_item?: string; proration?: boolean };
    const item = details?.subscription_item || legacy.subscription_item;
    if (!item || details?.proration || legacy.proration || line.amount <= 0) continue;
    const recurring = items.get(item);
    if (recurring?.interval !== "month" || recurring.interval_count !== 1 ||
        !Number.isSafeInteger(line.period?.end) || !(line.period.end > line.period.start)) return;
    ends.add(line.period.end);
  }
  if (ends.size === 1) return paidAt;
}

export function autoDraftPeriod(paidAt?: number) {
  if (!paidAt || !Number.isSafeInteger(paidAt) || paidAt < 1) return null;
  const timestamp = new Date(paidAt * 1000);
  if (!Number.isFinite(timestamp.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(timestamp);
  const part = (kind: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === kind)?.value;
  const effectiveDate = `${part("year")}-${part("month")}-${part("day")}`;
  const expirationDate = suggestedMonthlyExpiration(effectiveDate);
  return expirationDate ? { effectiveDate, expirationDate } : null;
}
