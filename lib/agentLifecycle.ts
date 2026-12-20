export type CoverageStage = "pipeline" | "onboarding" | "active" | "closed";

export function coverageStage(kind: "auto" | "build", status?: string): CoverageStage {
  const value = String(status || "").trim().toLowerCase();
  if (kind === "auto" && ["won", "active", "customer"].includes(value)) return "active";
  if (kind === "build" && ["active", "won", "customer"].includes(value)) return "active";
  if (value === "onboarding") return "onboarding";
  if (["archived", "lost", "rejected", "do not contact", "inactive", "canceled", "cancelled"].includes(value)) return "closed";
  return "pipeline";
}

export function canReopenCoverage(status?: string) {
  return ["inactive", "canceled", "cancelled"].includes(String(status || "").trim().toLowerCase());
}

export function isCoverageCustomer(
  kind: "auto" | "build",
  record: { status?: string; policyNumber?: string }
) {
  return coverageStage(kind, record.status) === "active";
}

export function sameContact(a: { email?: string; phone?: string }, b: { email?: string; phone?: string }) {
  const emailA = String(a.email || "").trim().toLowerCase();
  const emailB = String(b.email || "").trim().toLowerCase();
  if (emailA && emailB) return emailA === emailB;
  const phoneA = String(a.phone || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const phoneB = String(b.phone || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return Boolean(phoneA && phoneB && phoneA === phoneB);
}

export function sameRequestVehicle(a: { year?: string; make?: string; model?: string; requestReference?: string }, b: typeof a) {
  if (a.requestReference && a.requestReference === b.requestReference) return true;
  return (["year", "make", "model"] as const).every((field) =>
    String(a[field] || "").trim().toLowerCase() === String(b[field] || "").trim().toLowerCase()
  );
}
