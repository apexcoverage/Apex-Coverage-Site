"use client";

import { useCallback, useEffect, useState } from "react";
import { BillingHistory, BillingNotice, BillingPanel, BillingStatus, BillingSummary, billingCancel, billingPrimary, billingSecondary } from "./BillingPanel";

type BuildPaymentInvoice = { id: string; amountPaid: number; currency: string; status: string | null; created: number };
type BuildBillingState = {
  live: boolean;
  legacy?: "combined" | "build";
  needsReview?: boolean;
  premiumCents: number | null; status: string | null; pendingCancel: boolean;
  nextBillingAt: number | null; canStart: boolean; canCancel: boolean;
  invoices: BuildPaymentInvoice[];
};

const money = (cents: number, currency = "usd") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
const date = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-US");

export function BuildBillingPanel({ id, name, email, vin, savedPremiumCents }: {
  id: number; name?: string; email?: string; vin?: string; savedPremiumCents: number | null;
}) {
  const [state, setState] = useState<BuildBillingState>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"read" | "checkout" | "cancel" | null>(null);
  const cents = state?.premiumCents ?? null;

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy("read");
    setError("");
    try {
      const res = await fetch("/api/agent/build-billing?buildId=" + id, { signal, cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Build billing could not be loaded.");
      if (!signal?.aborted) {
        setState(data);
      }
    } catch (cause) {
      if (!signal?.aborted) {
        setState(undefined);
        setError(cause instanceof Error ? cause.message : "Build billing could not be loaded.");
      }
    } finally {
      if (!signal?.aborted) setBusy(null);
    }
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, savedPremiumCents]);

  async function run(action: "checkout" | "cancel") {
    if (busy) return;
    if (action === "checkout" && (!state?.canStart || !cents)) return;
    if (action === "cancel" && !state?.canCancel) return;
    const subject = name || "This customer";
    const message = action === "checkout" && cents
      ? `${subject}: ${money(cents)} at Build checkout, then ${money(cents)} every month. This does not change Auto billing. ${state?.live ? "Open LIVE checkout? Completing it will charge the customer." : "Open Stripe test checkout?"}`
      : "End the Build subscription at the end of its current billing period? This does not cancel Auto.";
    if (!window.confirm(message)) return;

    setError("");
    setNotice("");
    setBusy(action);
    try {
      const res = await fetch("/api/agent/build-billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildId: id, action, email, vin, ...(action === "checkout" ? { expectedPremiumCents: cents } : {}) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Build billing could not be updated.");
      if (action === "checkout" && data.url) {
        window.location.assign(data.url);
      } else if (action === "cancel") {
        await load();
        setNotice("Build cancellation is scheduled for the end of the billing period.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Build billing could not be updated.");
    } finally {
      setBusy(null);
    }
  }

  const combined = state?.legacy === "combined";
  const monthlyDetail = combined ? "Keep using the existing combined subscription."
    : state?.legacy === "build" ? "Keep using the existing Build subscription."
      : state?.status === "Sample only" ? "Billing is disabled in the sample preview."
        : !state ? (error ? "Build billing must be available before taking a payment." : "Waiting for Build billing status.")
          : !state.canStart ? (state.needsReview ? "Verify the existing Stripe billing before taking a payment."
            : state.pendingCancel ? "Build billing ends at the close of the current period."
              : state.status ? "This Build plan already has monthly billing set up." : "Activate the Build plan before starting monthly billing.")
            : !email || !vin ? "Save the customer email and Build VIN before billing."
              : cents ? `Charge today: ${money(cents)} at checkout, then ${money(cents)} per month.`
                : "Save the monthly premium in Build Coverage to see the first charge.";
  return (
    <BillingPanel
      id="build-billing-title"
      title={combined ? "Combined Auto & Build billing" : "Build Protection billing"}
      testMode={state?.live === false}
      actions={<button type="button" className={billingSecondary} onClick={() => void load()} disabled={busy !== null}>{busy === "read" ? "Refreshing..." : "Refresh billing"}</button>}
    >
      {busy === "read" && !state && <p role="status" className="text-slate-600">Checking Build billing in Stripe...</p>}
      {error && <BillingNotice tone="error">{error}</BillingNotice>}
      {notice && <BillingNotice tone="success">{notice}</BillingNotice>}
      {state && <>
        {state.legacy && <BillingNotice>{combined
          ? "This customer already pays for Auto and Build together. The amount and renewal schedule stay the same. Do not start a second payment for either plan."
          : "This plan is already billed through the customer's existing subscription. No new payment is needed."}</BillingNotice>}
        <BillingSummary rows={[
          ["Status", <BillingStatus status={state.pendingCancel ? "Ends at period close" : state.status || (state.needsReview ? "Needs review" : undefined)} />],
          [combined ? "Combined monthly payment" : "Monthly premium", state.premiumCents == null ? "Not set" : money(state.premiumCents)],
          ["Billing period ends", state.nextBillingAt && !state.canStart ? date(state.nextBillingAt) : "Not available"],
        ]} />
      </>}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <h4 className="font-semibold">Monthly billing</h4>
            <button type="button" className={billingPrimary} onClick={() => void run("checkout")}
              disabled={busy !== null || !state?.canStart || !!state.legacy || !cents || !email || !vin}
              aria-describedby="build-checkout-detail">
              {busy === "checkout" ? "Opening checkout..." : "Start Build monthly billing"}
            </button>
            <p id="build-checkout-detail" className="text-slate-600">{monthlyDetail}</p>
          </div>
          <div className="space-y-2 sm:border-l sm:border-slate-200 sm:pl-4">
            <h4 className="font-semibold">One-time payment</h4>
            <button type="button" className={billingSecondary} disabled aria-describedby="build-one-time-detail">
              One-time Build charge
            </button>
            <p id="build-one-time-detail" className="text-slate-600">
              {combined ? "Separate charges are not available for this combined subscription."
                : "One-time Build payments aren't supported yet. Don't use Auto billing to charge for Build."}
            </p>
          </div>
      </div>
      {state && <>
        {state.canCancel && (
          <div className="border-t border-slate-200 pt-3">
            <button type="button" className={billingCancel} onClick={() => void run("cancel")} disabled={busy !== null}>{busy === "cancel" ? "Scheduling cancellation..." : "Cancel Build at period end"}</button>
          </div>
        )}
        <BillingHistory
          title={combined ? "Combined payment history" : "Build payment history"}
          headers={["Date", "Amount paid", "Status"]}
          rows={state.invoices.map((invoice) => ({
            id: invoice.id,
            cells: [date(invoice.created), money(invoice.amountPaid, invoice.currency), <BillingStatus status={invoice.status || "Pending"} />],
          }))}
          empty="No invoices have been recorded yet."
        />
      </>}
    </BillingPanel>
  );
}
