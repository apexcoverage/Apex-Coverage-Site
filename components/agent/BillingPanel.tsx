import type { ReactNode } from "react";

const billingButton = "inline-flex items-center justify-center rounded-md border px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50";
export const billingPrimary = `${billingButton} border-blue-700 bg-blue-700 text-white hover:bg-blue-800`;
export const billingSecondary = `${billingButton} border-slate-300 bg-white text-slate-800 hover:bg-slate-50`;
export const billingCancel = `${billingButton} border-red-200 bg-white text-red-800 hover:bg-red-50`;

export function BillingPanel({ id, title, testMode, actions, children }: {
  id: string;
  title: string;
  testMode?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-4 border-t border-slate-200 p-4 text-sm text-slate-900 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 id={id} className="text-base font-bold">{title}</h3>
          {testMode && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Stripe test mode</span>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function BillingStatus({ status }: { status?: string | null }) {
  const name = status?.trim().toLowerCase().replace(/[_-]+/g, " ") || "not started";
  const tone = ["active", "paid", "trialing", "succeeded"].includes(name)
    ? "bg-emerald-100 text-emerald-900"
    : ["failed", "past due", "canceled", "cancelled"].includes(name)
      ? "bg-red-100 text-red-900"
      : ["initiated", "incomplete", "processing", "open", "unpaid", "paused", "pending", "ends at period close", "needs review"].includes(name)
        ? "bg-amber-100 text-amber-900"
        : "bg-slate-200 text-slate-800";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${tone}`}>{name}</span>;
}

export function BillingSummary({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-3 sm:grid-cols-4 sm:px-4">
      {rows.map(([label, value]) => (
        <div className="min-w-0" key={label}>
          <dt className="text-xs font-medium text-slate-600">{label}</dt>
          <dd className="mt-1 break-words font-semibold tabular-nums">{value ?? "Not available"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BillingNotice({ tone = "info", children }: {
  tone?: "info" | "error" | "success";
  children: ReactNode;
}) {
  const color = tone === "error" ? "border-red-200 bg-red-50 text-red-900"
    : tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-slate-200 bg-slate-50 text-slate-700";
  return (
    <p role={tone === "error" ? "alert" : tone === "success" ? "status" : undefined} className={`rounded-md border px-3 py-2.5 ${color}`}>
      {children}
    </p>
  );
}

export function BillingHistory({ title, headers, rows, empty }: {
  title: string;
  headers: string[];
  rows: Array<{ id: string; cells: ReactNode[] }>;
  empty: string;
}) {
  return (
    <div>
      <h4 className="mb-2 font-semibold">{title}</h4>
      {!rows.length ? <p className="text-slate-600">{empty}</p> : (
        <div className="max-h-80 max-w-full overflow-auto rounded-md border border-slate-200">
          <table role="table" aria-label={title} className="block w-full text-left text-sm sm:table">
            <thead role="rowgroup" className="sr-only bg-slate-50 text-xs text-slate-700 sm:not-sr-only sm:sticky sm:top-0 sm:table-header-group">
              <tr role="row">{headers.map((heading) => <th role="columnheader" scope="col" key={heading} className="border-b border-slate-200 px-3 py-2.5 font-semibold">{heading}</th>)}</tr>
            </thead>
            <tbody role="rowgroup" className="block divide-y divide-slate-200 sm:table-row-group">
              {rows.map(({ id, cells }) => (
                <tr role="row" key={id} className="grid grid-cols-2 gap-x-3 gap-y-2 p-3 sm:table-row sm:p-0">
                  {cells.map((cell, index) => (
                    <td role="cell" key={headers[index]} className="min-w-0 break-words align-top tabular-nums sm:px-3 sm:py-2.5">
                      <span aria-hidden="true" className="mb-0.5 block text-xs font-medium text-slate-600 sm:hidden">{headers[index]}</span>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
