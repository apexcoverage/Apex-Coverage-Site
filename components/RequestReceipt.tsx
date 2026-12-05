"use client";

import { useEffect, useState } from "react";
import { INTEREST_LABELS, requestHref, tokenFromHash, type ReviewKind } from "@/lib/interestIntake";

type RequestResult = {
  reference: string;
  products: ReviewKind[];
  draft?: Record<string, string | boolean>;
  status?: Partial<Record<ReviewKind, { status: string; completed: boolean; canContinue: boolean }>>;
};

export async function requestInterest(input: object): Promise<RequestResult> {
  const res = await fetch("/api/ad-lead", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || "We could not confirm your request. Please try again.");
  return data;
}

export function useRequestLink(kind?: ReviewKind) {
  const [state, setState] = useState<{ pending: boolean; token: string; result?: RequestResult; error?: string }>({ pending: true, token: "" });
  useEffect(() => {
    let active = true;
    const token = tokenFromHash(window.location.hash);
    if (!token) { setState({ pending: false, token }); return; }
    requestInterest({ action: "load", token, kind }).then(
      (result) => { if (active) setState({ pending: false, token, result }); },
      (error: Error) => { if (active) setState({ pending: false, token, error: error.message }); }
    );
    return () => { active = false; };
  }, [kind]);
  return state;
}

export function RequestReceipt({ token, result, showContinue = false }: { token: string; result: RequestResult; showContinue?: boolean }) {
  const [copyStatus, setCopyStatus] = useState("");
  const statusLink = requestHref("/status", token);
  return (
    <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-6 text-emerald-950" role="status">
      <h2 className="text-2xl font-bold">Apex received your request</h2>
      <p className="mt-2">
        Reference: <strong>{result.reference}</strong>. An Apex agent will review your information and follow up using the contact details you provided. You do not need to submit again. If you have not heard back after one business day, call Apex at <a className="underline" href="tel:+18443982739">844-398-2739</a>.
      </p>
      <ul className="my-3 list-inside list-disc text-sm">
        {result.products.map((kind) => <li key={kind}>{INTEREST_LABELS[kind]}</li>)}
      </ul>
      <div className="flex flex-wrap items-center gap-3 text-sm font-semibold">
        <a className="underline" href={statusLink}>Check status</a>
        <button className="rounded-md border border-emerald-500 px-3 py-1.5" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(window.location.origin + statusLink); setCopyStatus("Private link copied."); }
          catch { setCopyStatus("Open Check status and bookmark that page."); }
        }}>Copy private link</button>
      </div>
      {copyStatus && <p className="mt-2 text-sm">{copyStatus}</p>}
      {showContinue && <div className="mt-5 border-t border-emerald-200 pt-4 text-sm">
        <p>Continue now or save the private link for later. Keep it to yourself.</p>
        {result.products.map((kind) => <a key={kind} className="mt-2 block font-semibold underline" href={requestHref(kind === "auto" ? "/quote" : "/build-review", token)}>Continue {INTEREST_LABELS[kind]} review</a>)}
      </div>}
    </section>
  );
}
