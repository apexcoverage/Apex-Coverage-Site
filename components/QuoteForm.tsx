'use client';

import React, { useRef, useState } from 'react';
import ConsentDisclosure from './ConsentDisclosure';
import { RequestReceipt, requestInterest, useRequestLink } from "./RequestReceipt";
import { requestHref } from "@/lib/interestIntake";

export default function QuoteForm() {
  const link = useRequestLink("auto");
  const [consent, setConsent] = useState<boolean | null>(null);
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof requestInterest>>>();
  const [error, setError] = useState("");
  const key = useRef("");
  const [formStatus, setFormStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');

  async function onSubmitQuote(e: React.FormEvent) {
    e.preventDefault();
    const formEl = e.target as HTMLFormElement;

    const fd = new FormData(formEl);
    const details = { ...Object.fromEntries(fd), consent: consent ?? link.result?.draft?.consent === true };
    try {
      setError("");
      setFormStatus('submitting');
      key.current ||= link.token || crypto.randomUUID();
      setReceipt(await requestInterest({ action: "complete", kind: "auto", source: "auto-review", token: key.current, resume: !!link.token, details }));
      setFormStatus('success');
      formEl.reset();
      setConsent(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your review.");
      setFormStatus('error');
    }
  }

  if (receipt) return <RequestReceipt token={key.current} result={receipt} />;
  if (link.pending) return <p className="rounded-lg bg-white p-5 text-slate-800" role="status">Loading review...</p>;
  if (link.error || (link.token && !link.result?.draft)) return <div className="rounded-lg bg-white p-5 text-slate-800"><p role="status">{link.error || "This review is already with Apex."}</p>{link.token && <a className="mt-2 block font-semibold underline" href={requestHref("/status", link.token)}>Check request status</a>}</div>;
  const draft = link.result?.draft;

  return (
    <div className="relative rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_28px_80px_rgba(2,6,23,.18)]">
      <h3 className="mb-1 text-2xl font-black">Start an auto coverage review</h3>
      <p className="mb-4 text-sm leading-6 text-slate-600">
        Apex uses your date of birth to help price auto coverage. An agent will follow up after reviewing your details.
      </p>

      {formStatus === 'error' && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error} For help, email{' '}
          <a className="underline" href="mailto:support@driveapexcoverage.com">
            support@driveapexcoverage.com
          </a>.
        </div>
      )}

      <form onSubmit={onSubmitQuote} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="text-sm" htmlFor="auto-name">Full name</label>
          <input id="auto-name" name="name" autoComplete="name" defaultValue={String(draft?.name || "")} required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="Jane Driver" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-email">Email (or provide a phone number)</label>
          <input type="email" id="auto-email" name="email" autoComplete="email" defaultValue={String(draft?.email || "")} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="jane@example.com" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-phone">Phone (or provide an email)</label>
          <input id="auto-phone" name="phone" type="tel" autoComplete="tel" defaultValue={String(draft?.phone || "")} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="844-398-2739" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-zip">ZIP</label>
          <input id="auto-zip" name="zip" inputMode="numeric" autoComplete="postal-code" defaultValue={String(draft?.zip || "")} pattern="\d{5}" required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="23219" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-dob">Date of birth</label>
          <input type="date" id="auto-dob" name="dob" autoComplete="bday" required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-year">Vehicle year</label>
          <input id="auto-year" name="year" defaultValue={String(draft?.year || "")} required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="2022" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-make">Make</label>
          <input id="auto-make" name="make" defaultValue={String(draft?.make || "")} required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="Toyota" />
        </div>
        <div>
          <label className="text-sm" htmlFor="auto-model">Model</label>
          <input id="auto-model" name="model" defaultValue={String(draft?.model || "")} required className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-blue-500 focus:bg-white" placeholder="Camry" />
        </div>
        <div className="sm:col-span-2">
          <p className="mb-2 text-sm font-semibold">Texting consent (optional)</p>
          <label className="inline-flex items-start gap-2 text-xs leading-5 text-slate-600">
            <input
              type="checkbox"
              checked={consent ?? draft?.consent === true}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-1"
            />
            <ConsentDisclosure />
          </label>
        </div>
        <div className="sm:col-span-2">
          <button
            className="w-full rounded-xl bg-blue-600 py-3.5 font-black text-white shadow-lg shadow-blue-600/25 hover:bg-blue-500 disabled:opacity-50"
            disabled={formStatus === 'submitting'}
          >
            {formStatus === 'submitting' ? 'Submitting...' : 'Request Coverage Review'}
          </button>
        </div>
        <p className="sm:col-span-2 text-[11px] text-slate-500">
          This is a request for review only. Final pricing and eligibility depend
          on approval and available options.
        </p>
      </form>
    </div>
  );
}
