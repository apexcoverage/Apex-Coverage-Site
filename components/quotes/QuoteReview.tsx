"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { readJsonResponse } from "@/lib/quotes/apiClient";
import type { EmployeeUser, QuoteStatus, SavedQuoteRecord } from "@/lib/quotes/types";

function quoteTypeLabel(type: string) {
  return type === "AUTO_INSURANCE"
    ? "Auto Coverage"
    : "Modified Vehicle Protection";
}

function editHref(quote: SavedQuoteRecord) {
  return quote.quoteType === "AUTO_INSURANCE"
    ? `/agent/quotes/new/auto?fromQuote=${quote.quoteId}`
    : `/agent/quotes/new/modified-vehicle?fromQuote=${quote.quoteId}`;
}

export default function QuoteReview({ quoteId }: { quoteId: string }) {
  const router = useRouter();
  const [quote, setQuote] = useState<SavedQuoteRecord | null>(null);
  const [currentUser, setCurrentUser] = useState<EmployeeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reviewNote, setReviewNote] = useState("");

  async function loadQuote() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/internal/quotes/${quoteId}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        router.push("/employee-sign-in");
        return;
      }
      const data = await readJsonResponse(res);
      if (!data.ok) throw new Error(data.error || "Could not load quote.");
      setQuote(data.quote);

      const meRes = await fetch("/api/internal/auth/me", { cache: "no-store" });
      if (meRes.status === 401) {
        router.push("/employee-sign-in");
        return;
      }
      const meData = await readJsonResponse(meRes);
      if (meData.ok) setCurrentUser(meData.user);
    } catch (err: any) {
      setError(err.message || "Could not load quote.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadQuote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteId]);

  async function useApprovedQuote() {
    if (!quote || quote.status !== "APPROVED" || !quote.result.workflow?.lead) return;
    setBusy("SETUP");
    setError("");
    try {
      const response = await fetch("/api/agent/onboarding", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...quote.result.workflow.lead, quoteId: quote.quoteId, action: "begin" }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not start setup.");
      router.push(data.path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start setup.");
    } finally { setBusy(""); }
  }

  async function updateStatus(status: QuoteStatus) {
    setBusy(status);
    setError("");
    try {
      const res = await fetch(`/api/internal/quotes/${quoteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, note: reviewNote }),
      });
      const data = await readJsonResponse(res);
      if (!data.ok) throw new Error(data.error || "Could not update quote.");
      setQuote(data.quote);
      setReviewNote("");
    } catch (err: any) {
      setError(err.message || "Could not update quote.");
    } finally {
      setBusy("");
    }
  }

  async function regenerate() {
    if (!quote) return;
    setBusy("REGENERATE");
    setError("");
    try {
      const res = await fetch("/api/internal/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quoteType: quote.quoteType,
          input: quote.input,
          fromQuote: quote.quoteId,
        }),
      });
      const data = await readJsonResponse(res);
      if (!data.ok) throw new Error(data.error || "Could not regenerate quote.");
      router.push(`/agent/quotes/${data.quote.quoteId}`);
    } catch (err: any) {
      setError(err.message || "Could not regenerate quote.");
    } finally {
      setBusy("");
    }
  }

  const vehicleSummary = useMemo(() => {
    if (!quote) return "";
    return [quote.vehicle.year, quote.vehicle.make, quote.vehicle.model, quote.vehicle.trim]
      .filter(Boolean)
      .join(" ");
  }, [quote]);

  const canManageReview =
    currentUser?.role === "MANAGER" || currentUser?.role === "ADMIN";

  if (loading) {
    return (
      <main className="apex-agent-shell px-4 py-8 text-sm text-blue-100">
        Loading quote...
      </main>
    );
  }

  if (!quote) {
    return (
      <main className="apex-agent-shell px-4 py-8">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error || "Quote not found."}
        </div>
      </main>
    );
  }

  return (
    <main className="apex-agent-shell">
      <div className="apex-agent-container">
        <header className="apex-agent-hero apex-agent-hero-compact mb-6 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <Link href="/agent/quotes" className="text-sm font-bold text-blue-200 hover:text-white">
              Back to Quote Dashboard
            </Link>
            <h1 className="apex-agent-title mt-3">{quote.quoteId}</h1>
            <p className="apex-agent-subtitle mt-2 text-sm">
              {quoteTypeLabel(quote.quoteType)} - created by {quote.employee.name} on{" "}
              {new Date(quote.createdAt).toLocaleString()}
              {quote.result.workflow?.revisionOf && <> · Revision of <Link className="underline" href={"/agent/quotes/" + quote.result.workflow.revisionOf}>{quote.result.workflow.revisionOf}</Link></>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {quote.status === "APPROVED" && quote.result.workflow?.lead && <button type="button" disabled={!!busy} onClick={useApprovedQuote} className="apex-agent-button-primary px-3 py-2 text-sm">Use approved quote in setup</button>}
            <Link
              href={editHref(quote)}
              className="apex-agent-button-secondary px-3 py-2 text-sm"
            >
              Edit Information
            </Link>
            <button
              type="button"
              disabled={!!busy}
              onClick={regenerate}
              className="apex-agent-button-secondary px-3 py-2 text-sm disabled:opacity-60"
            >
              {busy === "REGENERATE" ? "Regenerating..." : "Regenerate Quote"}
            </button>
            <button
              type="button"
              disabled={!!busy || quote.status === "APPROVED" || quote.status === "DECLINED" || quote.status === "SAVED" || quote.status === "NEEDS_REVIEW"}
              onClick={() => updateStatus("SAVED")}
              className="apex-agent-button-secondary px-3 py-2 text-sm disabled:opacity-60"
            >
              {busy === "SAVED" ? "Saving..." : "Save Quote"}
            </button>
            <button
              type="button"
              disabled={!!busy || quote.status === "APPROVED" || quote.status === "DECLINED" || quote.status === "NEEDS_REVIEW"}
              onClick={() => updateStatus("NEEDS_REVIEW")}
              className="apex-agent-button-secondary px-3 py-2 text-sm disabled:opacity-60"
            >
              {busy === "NEEDS_REVIEW" ? "Requesting..." : "Request Review"}
            </button>
            {canManageReview && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => updateStatus("DECLINED")}
                className="apex-agent-button-secondary px-3 py-2 text-sm disabled:opacity-60"
              >
                {busy === "DECLINED" ? "Declining..." : "Decline"}
              </button>
            )}
            {canManageReview && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => updateStatus("APPROVED")}
                className="apex-agent-button-primary px-3 py-2 text-sm disabled:opacity-60"
              >
                {busy === "APPROVED" ? "Approving..." : "Approve Quote"}
              </button>
            )}
          </div>
        </header>

        {error && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <section className="mb-5 grid gap-3 md:grid-cols-4">
          <SummaryBox label="Status" value={quote.status.replace(/_/g, " ")} />
          <SummaryBox label="Customer" value={quote.customer.name} />
          <SummaryBox label="Vehicle" value={vehicleSummary || "-"} />
          <SummaryBox label="Matrix" value={quote.result.rate_version || quote.result.rating_details?.rate_version || quoteTypeLabel(quote.quoteType)} />
        </section>

        <section className="apex-agent-card-light mb-5 p-5">
          <div className="grid gap-3 lg:grid-cols-[1fr_280px] lg:items-end">
            <label className="text-sm font-semibold text-slate-700">
              Review note
              <textarea
                className="mt-2 min-h-[86px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                value={reviewNote}
                onChange={(event) => setReviewNote(event.target.value)}
                placeholder="Add a short note before saving, requesting review, approving, or declining."
              />
            </label>
            <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
              {canManageReview
                ? "You can approve or decline quotes as a manager/admin."
                : "Employees can save quotes or request manager review. Approval requires a manager/admin account."}
            </div>
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
          <section className="space-y-5">
            <Panel title="Customer Quote Text">
              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
                {quote.result.customer_quote_text}
              </p>
            </Panel>

            <Panel title="Coverage">
              <div className="grid gap-3 md:grid-cols-3">
                <KeyValue label="Type" value={quote.result.coverage.type} />
                <KeyValue label="Tier" value={quote.result.coverage.tier} />
                <KeyValue label="Deductible" value={quote.result.coverage.deductible} />
              </div>
              <TwoColumnLists
                leftTitle="Included"
                leftItems={quote.result.coverage.included_items}
                rightTitle="Not Included / Excluded"
                rightItems={quote.result.coverage.excluded_or_not_included}
              />
            </Panel>

            <Panel title="Pricing">
              <div className="grid gap-3 md:grid-cols-4">
                <KeyValue label="Monthly" value={quote.result.pricing.monthly_estimate} />
                <KeyValue label="Monthly Range" value={quote.result.pricing.monthly_range} />
                <KeyValue label="6 Months" value={quote.result.pricing.six_month_estimate} />
                <KeyValue label="Annual" value={quote.result.pricing.annual_estimate} />
              </div>
              <BulletList title="Pricing Notes" items={quote.result.pricing.pricing_notes} />
            </Panel>

            {quote.result.rating_details && (
              <Panel title="Matrix Rating Details">
                <div className="grid gap-3 md:grid-cols-3">
                  {quote.result.rating_details.factors.map((item) => (
                    <KeyValue key={`${item.label}-${item.value}`} label={item.label} value={item.value} />
                  ))}
                </div>

                <div className="mt-5 space-y-3">
                  {quote.result.rating_details.line_items.map((item) => (
                    <div key={`${item.label}-${item.value}`} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <h3 className="font-semibold text-slate-900">{item.label}</h3>
                        <span className="text-sm font-bold text-blue-700">{item.value}</span>
                      </div>
                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        {item.details.map((detail) => (
                          <KeyValue key={`${item.label}-${detail.label}-${detail.value}`} label={detail.label} value={detail.value} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <TwoColumnLists
                  leftTitle="Manual Review Reasons"
                  leftItems={quote.result.rating_details.manual_review_reasons}
                  rightTitle="Audit Notes"
                  rightItems={quote.result.rating_details.audit_notes}
                />
              </Panel>
            )}

            <Panel title="Underwriting">
              <div className="grid gap-3 md:grid-cols-2">
                <KeyValue label="Decision" value={quote.result.underwriting.decision} />
                <KeyValue label="Risk Score" value={quote.result.underwriting.risk_score} />
              </div>
              <TwoColumnLists
                leftTitle="Required Before Binding"
                leftItems={quote.result.underwriting.required_before_binding}
                rightTitle="Review Flags"
                rightItems={quote.result.underwriting.review_flags}
              />
            </Panel>
          </section>

          <aside className="space-y-5">
            <Panel title="Customer">
              <KeyValue label="Name" value={quote.result.customer.name || quote.customer.name} />
              <KeyValue label="ZIP" value={quote.result.customer.zip || quote.customer.zip} />
              <KeyValue label="Age" value={quote.result.customer.age} />
              <KeyValue label="DOB" value={quote.result.customer.dob} />
              <KeyValue label="Gender" value={quote.result.customer.gender} />
            </Panel>

            <Panel title="Vehicle">
              <KeyValue label="Year" value={quote.result.vehicle.year} />
              <KeyValue label="Make" value={quote.result.vehicle.make} />
              <KeyValue label="Model" value={quote.result.vehicle.model} />
              <KeyValue label="Trim" value={quote.result.vehicle.trim} />
              <KeyValue label="Summary" value={quote.result.vehicle.summary} />
            </Panel>

            <Panel title="Warnings and Missing Info">
              <BulletList title="Warnings" items={quote.result.warnings} />
              <BulletList title="Missing Information" items={quote.result.missing_information} />
            </Panel>

            <Panel title="Employee Notes">
              <p className="whitespace-pre-wrap text-sm text-slate-700">
                {quote.result.employee_notes || "No employee notes returned."}
              </p>
            </Panel>

            <Panel title="Review Activity">
              {(quote.reviewEvents || []).length === 0 ? (
                <p className="text-sm text-slate-500">No review actions yet.</p>
              ) : (
                <div className="space-y-3">
                  {(quote.reviewEvents || []).map((event) => (
                    <div key={event.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div className="text-sm font-semibold text-slate-900">
                          {event.status.replace(/_/g, " ")}
                        </div>
                        <div className="text-xs text-slate-500">
                          {new Date(event.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        {event.action.replace(/_/g, " ")} by {event.reviewer.name}
                      </div>
                      {event.note && (
                        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                          {event.note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </aside>
        </div>
      </div>
    </main>
  );
}

function SummaryBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="apex-agent-stat">
      <div className="text-xs font-semibold uppercase tracking-wide text-blue-100/70">
        {label}
      </div>
      <div className="mt-1 font-semibold text-white">{value || "-"}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="apex-agent-card-light p-5">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function KeyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="mt-1 text-sm text-slate-900">{value || "-"}</div>
    </div>
  );
}

function BulletList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mt-4">
      <h3 className="text-sm font-semibold text-slate-700">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-slate-500">None listed.</p>
      ) : (
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TwoColumnLists({
  leftTitle,
  leftItems,
  rightTitle,
  rightItems,
}: {
  leftTitle: string;
  leftItems: string[];
  rightTitle: string;
  rightItems: string[];
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <BulletList title={leftTitle} items={leftItems} />
      <BulletList title={rightTitle} items={rightItems} />
    </div>
  );
}
