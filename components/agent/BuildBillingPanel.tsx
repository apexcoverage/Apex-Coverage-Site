"use client";

import { useCallback, useEffect, useState } from "react";
import { buildPremiumCents } from "@/lib/buildBillingTest";
import { BillingHistory, BillingNotice, BillingPanel, BillingStatus, BillingSummary, billingCancel, billingPrimary, billingSecondary } from "./BillingPanel";

type BuildPaymentInvoice = { id: string; amountPaid: number; currency: string; status: string | null; created: number };
type BuildBillingState = {
  live: boolean;
  legacy?: "combined" | "build";
  needsReview?: boolean;
  canUpdateCard?: boolean;
  cancelScope?: "combined" | "subscription" | "build";
  subscriptionId?: string;
  premiumCents: number | null; status: string | null; pendingCancel: boolean;
  nextBillingAt: number | null; canStart: boolean; canCancel: boolean;
  invoices: BuildPaymentInvoice[];
  canOneTime?: boolean; oneTimeReason?: string;
  oneTimePayments?: Array<{ id: string; amountPaid: number; currency: string; paidAt: number; invoiceUrl: string | null }>;
};

const money = (cents: number, currency = "usd") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
const date = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-US");

export function BuildBillingPanel({ id, name, email, vin, savedPremiumCents, showCardAction = true }: {
  id: number; name?: string; email?: string; vin?: string; savedPremiumCents: number | null; showCardAction?: boolean;
}) {
  const [state, setState] = useState<BuildBillingState>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"read" | "checkout" | "cancel" | "one_time" | "card" | null>(null);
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

  async function updateCard() {
    if (busy || !state?.canUpdateCard) return;
    setBusy("card");
    setError("");
    try {
      const res = await fetch("/api/stripe/customer-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, kind: "build" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.url) throw new Error(data?.error || "Could not open the card update page.");
      window.location.assign(data.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the card update page.");
    } finally {
      setBusy(null);
    }
  }

  async function run(action: "checkout" | "cancel" | "one_time") {
    if (busy) return;
    if (action === "checkout" && (!state?.canStart || state.legacy || !email || !vin)) return;
    if (action === "cancel" && (!state?.canCancel || state.pendingCancel || !state.subscriptionId)) return;
    if (action === "one_time" && (!state?.canOneTime || state.live || state.legacy || !email || !vin)) return;
    const subject = name || "This customer";
    let amountCents: number | undefined;
    let checkoutCents = cents;
    let premium: string | undefined;
    if (action === "checkout" && checkoutCents === null) {
      const entered = window.prompt("Enter the Build monthly premium in dollars");
      if (entered === null) return;
      checkoutCents = buildPremiumCents(entered);
      if (checkoutCents === null) {
        setError("Enter a valid Build monthly premium of at least $0.50.");
        return;
      }
      premium = entered;
    }
    if (action === "one_time") {
      const entered = window.prompt("Enter the one-time Build charge amount in dollars (example: 75 or 125.50)");
      if (entered === null) return;
      amountCents = buildPremiumCents(entered) ?? undefined;
      if (amountCents === undefined) {
        setError("Enter a valid one-time Build amount of at least $0.50, with at most two decimal places.");
        return;
      }
    }
    const message = action === "checkout" && checkoutCents
      ? `${subject}: ${money(checkoutCents)} at Build checkout, then ${money(checkoutCents)} every month. This does not change Auto billing. ${state?.live ? "Open LIVE checkout? Completing it will charge the customer." : "Open Stripe test checkout?"}`
      : action === "one_time" && amountCents !== undefined
        ? `${subject}: Open Stripe test checkout for a one-time Build payment of ${money(amountCents)}? This does not start or change monthly billing or touch Auto.`
        : state?.cancelScope === "combined"
          ? "End combined Auto and Build billing at the end of the current period? This stops billing for both plans on this subscription."
          : state?.cancelScope === "subscription"
            ? "End this Stripe subscription at the end of its current period? This stops all billing on this subscription."
            : "End the Build subscription at the end of its current billing period? This does not cancel Auto.";
    if (!window.confirm(message)) return;

    setError("");
    setNotice("");
    setBusy(action);
    try {
      const res = await fetch("/api/agent/build-billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildId: id, action, email, vin, ...(action === "checkout" ? { expectedPremiumCents: cents, premium } : {}), ...(action === "one_time" ? { amountCents } : {}), ...(action === "cancel" ? { subscriptionId: state?.subscriptionId, cancelScope: state?.cancelScope } : {}) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Build billing could not be updated.");
      if ((action === "checkout" || action === "one_time") && data.url) {
        window.location.assign(data.url);
      } else if (action === "cancel") {
        await load();
        setNotice("Cancellation is scheduled for the end of the billing period.");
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
      : !state ? (error ? "Build billing must be available before taking a payment." : "Waiting for Build billing status.")
          : !state.canStart ? (state.needsReview ? "Verify the existing Stripe billing before taking a payment."
            : state.pendingCancel ? "Build billing ends at the close of the current period."
              : state.status ? "This Build plan already has monthly billing set up." : "Activate the Build plan before starting monthly billing.")
            : !email || !vin ? "Save the customer email and Build VIN before billing."
              : cents ? `Charge today: ${money(cents)} at checkout, then ${money(cents)} per month.`
                : "Save the monthly premium in Build Coverage or enter it at checkout.";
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
      {!state?.legacy && <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <h4 className="font-semibold">Monthly billing</h4>
            <button type="button" className={billingPrimary} onClick={() => void run("checkout")}
              disabled={busy !== null || !state?.canStart || !!state.legacy || !email || !vin}
              aria-describedby="build-checkout-detail">
              {busy === "checkout" ? "Opening checkout..." : "Start Build monthly billing"}
            </button>
            <p id="build-checkout-detail" className="text-slate-600">{monthlyDetail}</p>
          </div>
          <div className="space-y-2 sm:border-l sm:border-slate-200 sm:pl-4">
            <h4 className="font-semibold">One-time payment</h4>
            <button type="button" className={billingSecondary} onClick={() => void run("one_time")}
              disabled={busy !== null || !state?.canOneTime || state.live || !!state.legacy || !email || !vin}
              aria-describedby="build-one-time-detail">
              {busy === "one_time" ? "Opening test checkout..." : "One-time Build charge"}
            </button>
            <p id="build-one-time-detail" className="text-slate-600">
              {combined ? "Separate charges are not available for this combined subscription."
                : state?.canOneTime ? "Enter a separate amount for Build. This does not start or change monthly billing."
                  : state?.oneTimeReason || "One-time Build checkout is available only in the dedicated Stripe test environment."}
            </p>
          </div>
      </div>}
      {state && <>
        {combined && <BillingNotice>Stripe shows one older subscription for both coverages, not two separate subscriptions. Canceling this subscription ends billing for both plans at period end.</BillingNotice>}
        {(showCardAction && state.canUpdateCard || state.canCancel) && (
          <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
            {showCardAction && state.canUpdateCard && <button type="button" className={billingSecondary} onClick={() => void updateCard()} disabled={busy !== null}>Update customer default card</button>}
            {state.canCancel && <button type="button" className={billingCancel} onClick={() => void run("cancel")} disabled={busy !== null || state.pendingCancel || !state.subscriptionId}>{busy === "cancel" ? "Scheduling cancellation..." : state.cancelScope === "combined" ? "Cancel combined billing at period end" : state.cancelScope === "subscription" ? "Cancel subscription at period end" : "Cancel Build at period end"}</button>}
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
        {(state.canOneTime || !!state.oneTimePayments?.length) && <BillingHistory
          title="One-time Build payment history"
          headers={["Paid on", "Amount paid", "Status", "Invoice"]}
          rows={(state.oneTimePayments || []).map((payment) => ({
            id: payment.id,
            cells: [date(payment.paidAt), money(payment.amountPaid, payment.currency), <BillingStatus status="Paid" />,
              payment.invoiceUrl ? <a className="underline" href={payment.invoiceUrl} target="_blank" rel="noreferrer">Open invoice</a> : "Not available"],
          }))}
          empty="No one-time Build payments have been recorded."
        />}
      </>}
    </BillingPanel>
  );
}
