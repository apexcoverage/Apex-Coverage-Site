'use client';

import React, { useRef, useState } from 'react';
import ConsentDisclosure from './ConsentDisclosure';
import { RequestReceipt, requestInterest, useRequestLink } from "./RequestReceipt";
import { requestHref } from "@/lib/interestIntake";

const steps = ['Contact', 'Vehicle', 'Parts', 'Options', 'Submit'];

export default function BuildReviewForm() {
  const [step, setStep] = useState(0);
  const link = useRequestLink("build");
  const [consent, setConsent] = useState<boolean | null>(null);
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof requestInterest>>>();
  const [error, setError] = useState("");
  const key = useRef("");
  const [formStatus, setFormStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const formRef = useRef<HTMLFormElement | null>(null);

  function validateCurrentStep() {
    const form = formRef.current;
    if (!form) return false;
    const currentPanel = form.querySelector(`[data-step="${step}"]`);
    if (!currentPanel) return false;

    const fields = currentPanel.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input, select, textarea'
    );

    for (const field of Array.from(fields)) {
      if (!field.checkValidity()) {
        field.reportValidity();
        return false;
      }
    }

    return true;
  }

  function goNext() {
    if (!validateCurrentStep()) return;
    if (step === 0 && formRef.current) {
      const data = new FormData(formRef.current);
      if (!String(data.get("email") || "").trim() && !String(data.get("phone") || "").trim()) {
        setError("Enter an email or phone number so Apex can follow up.");
        setFormStatus("error");
        return;
      }
    }
    setFormStatus("idle");
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  function goBack() {
    setStep((current) => Math.max(current - 1, 0));
  }

  async function onSubmitBuildReview(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;

    if (step < steps.length - 1) { goNext(); return; }
    const fd = new FormData(formEl);
    const details = { ...Object.fromEntries(fd), consent: consent ?? link.result?.draft?.consent === true, documentation: fd.getAll("documentation").join(", ") };
    try {
      setError("");
      setFormStatus('submitting');
      key.current ||= link.token || crypto.randomUUID();
      setReceipt(await requestInterest({ action: "complete", kind: "build", source: "build-review", token: key.current, resume: !!link.token, details }));
      setFormStatus('success');
      formEl.reset();
      setConsent(false);
      setStep(0);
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
    <div className="relative rounded-3xl border border-slate-200 bg-white p-6 text-slate-950 shadow-[0_28px_80px_rgba(2,6,23,.18)]">
      <div className="flex items-center justify-between gap-2 mb-5">
        {steps.map((label, index) => (
          <div key={label} className="flex-1">
            <div
              className={`h-2 rounded-full ${index <= step ? 'bg-blue-600' : 'bg-slate-200'}`}
              aria-hidden
            />
            <div className={`mt-1 text-[11px] ${index === step ? 'font-black text-blue-600' : 'text-slate-500'}`}>
              {label}
            </div>
          </div>
        ))}
      </div>

      <h3 className="mb-1 text-2xl font-black">Start your build review</h3>
      <p className="mb-4 text-sm leading-6 text-slate-600">
        Step {step + 1} of {steps.length}: {steps[step]}.
      </p>

      {formStatus === 'error' && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error} For help, email{' '}
          <a className="underline" href="mailto:support@driveapexcoverage.com">
            support@driveapexcoverage.com
          </a>.
        </div>
      )}

      <form ref={formRef} onSubmit={onSubmitBuildReview}>
        <section data-step="0" className={step === 0 ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : 'hidden'}>
          <div className="sm:col-span-2">
            <label className="text-sm" htmlFor="build-name">Full name</label>
            <input name="name" id="build-name" autoComplete="name" defaultValue={String(draft?.name || "")} required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="Jane Driver" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-email">Email (or provide a phone number)</label>
            <input type="email" name="email" id="build-email" autoComplete="email" defaultValue={String(draft?.email || "")} className="w-full mt-1 border rounded-md px-3 py-2" placeholder="jane@example.com" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-phone">Phone (or provide an email)</label>
            <input name="phone" id="build-phone" type="tel" autoComplete="tel" defaultValue={String(draft?.phone || "")} className="w-full mt-1 border rounded-md px-3 py-2" placeholder="844-398-2739" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-zip">ZIP code</label>
            <input name="zip" id="build-zip" inputMode="numeric" autoComplete="postal-code" defaultValue={String(draft?.zip || "")} pattern="\d{5}" required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="23219" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-dob">Date of birth</label>
            <input type="date" name="dob" id="build-dob" autoComplete="bday" required className="w-full mt-1 border rounded-md px-3 py-2" />
          </div>
        </section>

        <section data-step="1" className={step === 1 ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : 'hidden'}>
          <div>
            <label className="text-sm" htmlFor="build-year">Vehicle year</label>
            <input name="year" id="build-year" defaultValue={String(draft?.year || "")} required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="2022" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-make">Make</label>
            <input name="make" id="build-make" defaultValue={String(draft?.make || "")} required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="Subaru" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-model">Model</label>
            <input name="model" id="build-model" defaultValue={String(draft?.model || "")} required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="WRX" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-vin">VIN</label>
            <input name="vin" id="build-vin" required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="17-character VIN" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-mileage">Current mileage</label>
            <input name="mileage" id="build-mileage" required className="w-full mt-1 border rounded-md px-3 py-2" placeholder="48,000" />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-annualMileage">Estimated annual mileage</label>
            <select name="annualMileage" id="build-annualMileage" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="under-5000">Under 5,000 miles</option>
              <option value="5000-10000">5,000-10,000 miles</option>
              <option value="10000-15000">10,000-15,000 miles</option>
              <option value="15000-plus">15,000+ miles</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-titleStatus">Title status</label>
            <select name="titleStatus" id="build-titleStatus" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="clean">Clean title</option>
              <option value="rebuilt">Rebuilt title</option>
              <option value="salvage">Salvage title</option>
              <option value="not-sure">Not sure</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-vehicleUse">How is it used?</label>
            <select name="vehicleUse" id="build-vehicleUse" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="daily-driver">Daily driver</option>
              <option value="weekend-car">Weekend car</option>
              <option value="show-car">Show car / meets</option>
              <option value="mixed-use">Mixed use</option>
            </select>
          </div>
        </section>

        <section data-step="2" className={step === 2 ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : 'hidden'}>
          <div className="sm:col-span-2">
            <label className="text-sm" htmlFor="build-partsList">Parts or build list</label>
            <textarea
              name="partsList" id="build-partsList"
              required
              rows={5}
              className="w-full mt-1 border rounded-md px-3 py-2"
              placeholder="Example: coilovers, wheels/tires, intake, exhaust, tune, turbo kit, upgraded brakes, audio, body kit..."
            />
          </div>
          <div>
            <label className="text-sm" htmlFor="build-partsValue">Estimated value of parts</label>
            <select name="partsValue" id="build-partsValue" defaultValue={String(draft?.partsValue || "")} required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="under-2500">Under $2,500</option>
              <option value="2500-5000">$2,500-$5,000</option>
              <option value="5000-10000">$5,000-$10,000</option>
              <option value="10000-25000">$10,000-$25,000</option>
              <option value="25000-plus">$25,000+</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-professionalInstallStatus">Install details</label>
            <select name="professionalInstallStatus" id="build-professionalInstallStatus" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="shop-installed">Shop installed</option>
              <option value="mixed-shop-diy">Mix of shop and DIY work</option>
              <option value="diy">DIY installed</option>
              <option value="not-sure">Not sure</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm" htmlFor="build-installerInfo">Shop, installer, or DIY notes</label>
            <textarea
              name="installerInfo" id="build-installerInfo"
              rows={3}
              className="w-full mt-1 border rounded-md px-3 py-2"
              placeholder="List shops, installers, or DIY notes if known. Example: installed at home, local performance shop, previous owner records..."
            />
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm">Documentation available</label>
            <div className="mt-2 grid sm:grid-cols-2 gap-2 text-sm text-gray-700">
              {['Receipts', 'Photos', 'VIN', 'Mileage at install', 'Labor invoice', 'Maintenance records', 'Still gathering docs'].map((item) => (
                <label key={item} className="inline-flex items-center gap-2 border rounded-md px-3 py-2">
                  <input type="checkbox" name="documentation" value={item} />
                  {item}
                </label>
              ))}
            </div>
          </div>
        </section>

        <section data-step="3" className={step === 3 ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : 'hidden'}>
          <div>
            <label className="text-sm" htmlFor="build-tierInterest">Tier you are interested in</label>
            <select name="tierInterest" id="build-tierInterest" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="street">Street Tier</option>
              <option value="street-plus">Street+ Tier</option>
              <option value="apex-build">Apex Build Tier</option>
              <option value="not-sure">Not sure yet</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-deductible">Preferred deductible</label>
            <select name="deductible" id="build-deductible" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="250">$250</option>
              <option value="500">$500</option>
              <option value="1000">$1,000</option>
              <option value="2500">$2,500</option>
              <option value="custom">Custom / higher deductible</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-drivingHistory">Driving history</label>
            <select name="drivingHistory" id="build-drivingHistory" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="clean">Clean record</option>
              <option value="minor">Minor violations</option>
              <option value="accident">Recent accident or claim</option>
              <option value="multiple">Multiple incidents</option>
              <option value="prefer-discuss">Prefer to discuss</option>
            </select>
          </div>
          <div>
            <label className="text-sm" htmlFor="build-claimHistory">Past claim history</label>
            <select name="claimHistory" id="build-claimHistory" required className="w-full mt-1 border rounded-md px-3 py-2">
              <option value="">Select one</option>
              <option value="none">No recent claims</option>
              <option value="one">One recent claim</option>
              <option value="multiple">Multiple recent claims</option>
              <option value="not-sure">Not sure</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm" htmlFor="build-discountNotes">Possible discounts / notes</label>
            <textarea
              name="discountNotes" id="build-discountNotes"
              rows={3}
              className="w-full mt-1 border rounded-md px-3 py-2"
              placeholder="Example: garage kept, low mileage, anti-theft, multi-vehicle, preferred shop, current Apex customer..."
            />
          </div>
          <div className="sm:col-span-2">
            <label className="inline-flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" name="autoInsuranceReview" value="yes" checked={draft ? link.result?.products.includes("auto") : undefined} disabled={!!draft} />
              I would also like Apex to review my standard auto coverage options.
            </label>
          </div>
        </section>

        <section data-step="4" className={step === 4 ? 'grid grid-cols-1 gap-3' : 'hidden'}>
          <div className="rounded-xl border bg-gray-50 p-4">
            <h4 className="font-semibold">Before you submit</h4>
            <p className="mt-2 text-sm text-gray-600">
              Apex will review your vehicle, parts value, documentation, use,
              deductible preference, and risk details. The review is free, and
              an agent will explain any available options before anything starts.
            </p>
            <ul className="mt-3 space-y-1 text-sm text-gray-700">
              <li>- Documented parts are easier to review.</li>
              <li>- Salvage or rebuilt vehicles may require stricter review and higher pricing.</li>
              <li>- Undocumented parts may be excluded.</li>
              <li>- Your agent will tell you how to provide receipts or photos if needed.</li>
            </ul>
          </div>
          <label className="inline-flex items-start gap-2 text-xs text-gray-600">
            <input
              type="checkbox"
              checked={consent ?? draft?.consent === true}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-1"
            />
            <ConsentDisclosure />
          </label>
        </section>

        <div className="mt-5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={goBack}
            disabled={step === 0 || formStatus === 'submitting'}
            className="px-4 py-2 rounded-md border font-semibold disabled:opacity-40"
          >
            Back
          </button>

          {step < steps.length - 1 ? (
            <button
              type="button"
              onClick={goNext}
              className="ml-auto rounded-lg bg-blue-600 px-5 py-2 font-black text-white hover:bg-blue-500"
            >
              Next
            </button>
          ) : (
            <button
              className="ml-auto rounded-lg bg-blue-600 px-5 py-2 font-black text-white hover:bg-blue-500 disabled:opacity-50"
              disabled={formStatus === 'submitting'}
            >
              {formStatus === 'submitting' ? 'Submitting...' : 'Submit my build review'}
            </button>
          )}
        </div>

        <p className="mt-4 text-[11px] text-gray-500">
          Apex Modified Vehicle Protection is subject to review, documentation,
          eligibility, deductible selection, and final terms. Standard auto
          coverage is available separately.
        </p>
      </form>
    </div>
  );
}
