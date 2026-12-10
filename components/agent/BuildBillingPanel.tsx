"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { buildPremiumCents } from "@/lib/buildBillingTest";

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
const date = (seconds: number) => new Date(seconds * 1000).toLocaleDateString();
const actionClass = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";
const checkoutClass = "rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50";

export function BuildBillingPanel({ id, name, email, vin }: {
  id: number; name?: string; email?: string; vin?: string;
}) {
  const [state, setState] = useState<BuildBillingState>();
  const [premium, setPremium] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"read" | "checkout" | "cancel" | null>(null);
  const cents = buildPremiumCents(premium);

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy("read");
    setError("");
    try {
      const res = await fetch("/api/agent/build-billing?buildId=" + id, { signal, cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Build billing could not be loaded.");
      if (!signal?.aborted) {
        setState(data);
        setPremium(data.premiumCents == null ? "" : (data.premiumCents / 100).toFixed(2));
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
  }, [load]);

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
        body: JSON.stringify({ buildId: id, action, email, vin, ...(action === "checkout" ? { premium } : {}) }),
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("checkout");
  }

  return <section aria-labelledby="build-billing-title" className="space-y-3 border-t border-slate-200 px-5 py-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="build-billing-title" className="font-semibold">{state?.legacy === "combined" ? "Combined Auto & Build Billing" : "Build Protection Billing"}</h3>
        {state && !state.live && <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">Stripe test mode</span>}
      </div>
      <button type="button" className={actionClass} onClick={() => void load()} disabled={busy !== null}>Refresh Build billing</button>
    </div>
    {busy === "read" && !state && <p role="status">Loading Build billing...</p>}
    {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-red-900">{error}</p>}
    {notice && <p role="status" className="text-emerald-800">{notice}</p>}
    {state && <>
      {state.legacy && <p className="text-slate-600">{state.legacy === "combined"
        ? "One existing subscription covers both plans. The payment and renewal schedule have not changed."
        : "This Build plan is already on the customer's existing subscription. No new payment is needed here."}</p>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <div><dt className="text-xs text-slate-600">Status</dt><dd className="capitalize">{state.pendingCancel ? "Ends at period close" : (state.status || "Not started").replaceAll("_", " ")}</dd></div>
        <div><dt className="text-xs text-slate-600">Monthly premium</dt><dd>{state.premiumCents == null ? "Not set" : money(state.premiumCents)}</dd></div>
        {state.nextBillingAt && state.canStart === false && <div><dt className="text-xs text-slate-600">{state.pendingCancel ? "Period ends" : "Current period ends"}</dt><dd>{date(state.nextBillingAt)}</dd></div>}
      </dl>
      {state.canStart && <form onSubmit={submit} className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-semibold">
            Build monthly premium (USD)
            <input inputMode="decimal" value={premium} onChange={(event) => setPremium(event.target.value)} className="w-40 rounded border border-slate-300 bg-white px-3 py-2 text-sm" disabled={busy !== null}/>
          </label>
          <button type="submit" className={checkoutClass} disabled={busy !== null || !cents || !email || !vin}>
            {busy === "checkout" ? "Opening..." : "Collect First Payment & Start Build Billing"}
          </button>
        </div>
        {(!email || !vin) ? <p className="text-slate-600">Save the customer email and Build VIN before billing.</p>
          : cents && <p className="text-slate-600">{money(cents)} at checkout, then {money(cents)} each month.</p>}
      </form>}
      {!state.canStart && !state.status && <p className="text-slate-600">{state.needsReview ? "This older Build record has no verified Stripe customer. Check its existing billing before taking payment." : "Activate the Build plan before starting its billing."}</p>}
      {state.canCancel && <button type="button" className={actionClass} onClick={() => void run("cancel")} disabled={busy !== null}>Cancel Build at Period End</button>}
      {state.invoices.length > 0 && <div className="overflow-x-auto">
        <table className="w-full min-w-72 text-left">
          <caption className="py-2 text-left font-semibold">{state.legacy === "combined" ? "Recent combined invoices" : "Recent Build invoices"}</caption>
          <thead className="border-b border-slate-200 text-xs text-slate-600"><tr>
            <th scope="col" className="py-1">Date</th><th scope="col">Paid</th><th scope="col">Status</th>
          </tr></thead>
          <tbody>{state.invoices.map((invoice) => <tr key={invoice.id} className="border-b border-slate-200">
            <td className="py-1">{date(invoice.created)}</td><td>{money(invoice.amountPaid, invoice.currency)}</td><td className="capitalize">{invoice.status || "Pending"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
  </section>;
}
