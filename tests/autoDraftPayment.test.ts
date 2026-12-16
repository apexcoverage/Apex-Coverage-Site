import assert from "node:assert/strict";
import test from "node:test";
import type Stripe from "stripe";
import { autoDraftPaidAt, autoDraftPeriod } from "../lib/autoDraftPayment";

const sec = (value: string) => Date.parse(value) / 1000;
const at = sec("2026-02-05T16:00:00Z");
const term = { start: at, end: sec("2026-03-05T16:00:00Z") };
const line = { amount: 5000, period: term, parent: { subscription_item_details: { subscription_item: "si_a", proration: false } } };
const invoice = {
  status: "paid", amount_paid: 5000, billing_reason: "subscription_cycle",
  status_transitions: { paid_at: at }, subscription: "sub_a", customer: "cus_a",
  lines: { has_more: false, data: [line] },
} as unknown as Stripe.Invoice;
const item = { id: "si_a", price: { recurring: { interval: "month", interval_count: 1 } } };
const sub = { id: "sub_a", customer: "cus_a", status: "active", metadata: {},
  items: { has_more: false, data: [item] } } as unknown as Stripe.Subscription;

test("monthly paid Auto invoices use the payment day and same day next month", () => {
  assert.equal(autoDraftPaidAt(invoice, sub), at);
  assert.deepEqual(autoDraftPeriod(at), { effectiveDate: "2026-02-05", expirationDate: "2026-03-05" });
  assert.deepEqual(autoDraftPeriod(sec("2026-01-31T18:00:00Z")), { effectiveDate: "2026-01-31", expirationDate: "2026-02-28" });
  assert.equal(autoDraftPaidAt({ ...invoice, billing_reason: "subscription_create" }, sub), at);
});
test("no draft renewal for a failed, free, one-time, mismatched or Build invoice", () => {
  for (const changed of [
    { status: "open" }, { amount_paid: 0 }, { billing_reason: "manual" }, { customer: "cus_other" },
    { lines: { ...invoice.lines, has_more: true } },
  ]) assert.equal(autoDraftPaidAt({ ...invoice, ...changed } as Stripe.Invoice, sub), undefined);
  assert.equal(autoDraftPaidAt(invoice, { ...sub, metadata: { apex_build_billing_key: "build" } }), undefined);
});
test("legacy combined invoices can match multiple monthly items only when term ends agree", () => {
  const combined = { ...sub, items: { ...sub.items, data: [...sub.items.data, { ...sub.items.data[0], id: "si_b" }] } };
  const second = { ...line, parent: { subscription_item_details: { subscription_item: "si_b", proration: false } } };
  const withLines = (data: unknown[]) => ({ ...invoice, lines: { ...invoice.lines, data } } as Stripe.Invoice);
  assert.equal(autoDraftPaidAt(withLines([line, second]), combined), at);
  assert.equal(autoDraftPaidAt(withLines([line, { ...second, period: { ...term, end: term.end + 86400 } }]), combined), undefined);
});
