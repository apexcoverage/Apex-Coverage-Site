"use client";

import { useRef, useState, type FormEvent } from "react";
import ConsentDisclosure from "./ConsentDisclosure";
import { RequestReceipt, requestInterest } from "./RequestReceipt";
import type { InterestProduct } from "@/lib/interestIntake";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    gtag_report_conversion?: (url?: string) => boolean;
  }
}

const input = "mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-slate-950";

export default function AdLeadForm({ source }: { source: "home" | "ad" }) {
  const [interest, setInterest] = useState<InterestProduct | "">("");
  const [channel, setChannel] = useState<"email" | "phone">("email");
  const [showVehicle, setShowVehicle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof requestInterest>>>();
  const key = useRef("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      key.current ||= crypto.randomUUID();
      setReceipt(await requestInterest({
        action: "start", token: key.current, source, product: interest,
        details: { ...Object.fromEntries(form), consent: form.has("consent") },
      }));
      if (source === "ad") {
        try { window.gtag_report_conversion?.(); } catch { /* Tracking cannot invalidate a saved request. */ }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send your request.");
    } finally {
      setBusy(false);
    }
  }

  if (receipt) return <RequestReceipt token={key.current} result={receipt} showContinue />;

  return (
    <form onSubmit={submit} className="rounded-lg border border-slate-200 bg-white p-5 text-slate-950 shadow-lg sm:p-6">
      <h2 className="text-2xl font-bold">Request a quote</h2>
      <p className="mt-2 text-sm text-slate-600">An Apex agent will follow up. No purchase is required.</p>
      <fieldset className="mt-4">
        <legend className="text-sm font-semibold">What can we help with?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {([["build", "Build Protection"], ["auto", "Auto Coverage"], ["both", "Both"]] as const).map(([value, label]) => (
            <label key={value} className={"flex items-center gap-2 rounded-md border px-3 py-2 text-sm " + (interest === value ? "border-blue-600 bg-blue-50" : "border-slate-300")}>
              <input type="radio" name="interest" value={value} checked={interest === value} required onChange={() => setInterest(value)} />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Full name<input name="name" autoComplete="name" required maxLength={100} className={input} /></label>
        <label className="text-sm">ZIP code<input name="zip" inputMode="numeric" autoComplete="postal-code" required pattern="\d{5}" maxLength={5} className={input} /></label>
        <label className="text-sm">How should we reach you?
          <select className={input} value={channel} onChange={(e) => setChannel(e.target.value === "phone" ? "phone" : "email")}>
            <option value="email">Email me</option><option value="phone">Call me</option>
          </select>
        </label>
        {channel === "email"
          ? <label className="text-sm" key="email">Email address<input name="email" type="email" autoComplete="email" required className={input} /></label>
          : <label className="text-sm" key="phone">Phone number<input name="phone" type="tel" autoComplete="tel" required className={input} /></label>}
      </div>
      <button type="button" className="mt-4 text-sm font-semibold text-blue-800 underline" aria-expanded={showVehicle} onClick={() => setShowVehicle(!showVehicle)}>
        {showVehicle ? "Hide vehicle details" : "Add vehicle details (optional)"}
      </button>
      <div hidden={!showVehicle} className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">Year<input name="year" inputMode="numeric" maxLength={4} className={input} /></label>
          <label className="text-sm">Make<input name="make" className={input} /></label>
          <label className="text-sm">Model<input name="model" className={input} /></label>
        </div>
        {interest && interest !== "auto" && <label className="block text-sm">Estimated parts value
          <select name="partsValue" className={input}>
            <option value="">Not sure</option><option value="under-2500">Under $2,500</option><option value="2500-5000">$2,500-$5,000</option><option value="5000-10000">$5,000-$10,000</option><option value="10000-25000">$10,000-$25,000</option><option value="25000-plus">$25,000+</option>
          </select>
        </label>}
      </div>
      {channel === "phone" && <details className="mt-4 text-sm text-slate-600">
        <summary className="cursor-pointer font-semibold">Texting consent (optional)</summary>
        <label className="mt-2 flex items-start gap-2 text-xs leading-5"><input name="consent" type="checkbox" className="mt-1" /><ConsentDisclosure /></label>
      </details>}
      {error && <p className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}
      <button disabled={busy} className="mt-5 w-full rounded-lg bg-blue-700 py-3 font-bold text-white disabled:opacity-50">{busy ? "Sending..." : "Request my quote"}</button>
      <p className="mt-2 text-center text-xs text-slate-600">You can finish the detailed review later.</p>
    </form>
  );
}
