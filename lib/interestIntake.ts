export type InterestProduct = "auto" | "build" | "both";
export type ReviewKind = Exclude<InterestProduct, "both">;

export const INTEREST_LABELS = {
  auto: "Auto coverage",
  build: "Modified Vehicle Protection",
  both: "Auto coverage and Modified Vehicle Protection",
} as const;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fields = {
  name: 100, email: 250, phone: 30, zip: 20, year: 12, make: 80, model: 100,
  partsValue: 50, dob: 20, vin: 30, mileage: 20, annualMileage: 40, titleStatus: 40,
  vehicleUse: 60, partsList: 6000, professionalInstallStatus: 70, installerInfo: 500,
  documentation: 80, tierInterest: 50, deductible: 50, drivingHistory: 80,
  claimHistory: 80, discountNotes: 500, autoInsuranceReview: 5,
} as const;

export function cleanInterest(input: unknown) {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const clean = Object.fromEntries(
    Object.entries(fields).map(([key, limit]) => [key, typeof raw[key] === "string" ? raw[key].trim().slice(0, limit) : ""])
  ) as Record<keyof typeof fields, string>;
  return { ...clean, consent: raw.consent === true || raw.consent === "true" };
}

export function interestError(data: ReturnType<typeof cleanInterest>, kind?: ReviewKind) {
  const digits = data.phone.replace(/\D/g, "");
  if (!data.name || !/^\d{5}$/.test(data.zip)) return "Enter your name and a five-digit ZIP code.";
  if (!data.email && !data.phone) return "Enter an email address or phone number so we can reach you.";
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return "Enter a valid email address.";
  if (data.phone && !/^(?:1)?\d{10}$/.test(digits)) return "Enter a valid phone number.";
  if (data.consent && !data.phone) return "Enter a mobile number to opt in to texts.";
  if (!kind) return data.year && !/^\d{4}$/.test(data.year) ? "Enter a four-digit vehicle year, or leave it blank." : "";
  if (!/^\d{4}$/.test(data.year) || !data.make || !data.model) return "Enter your vehicle year, make, and model.";
  const dob = new Date(data.dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.dob) || !Number.isFinite(dob.getTime()) || dob.toISOString().slice(0, 10) !== data.dob || dob > new Date()) return "Enter a valid date of birth.";
  if (kind === "build" && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(data.vin)) return "Enter a valid 17-character VIN.";
  if (kind === "build" && [data.mileage, data.annualMileage, data.titleStatus, data.vehicleUse, data.partsList, data.partsValue, data.professionalInstallStatus, data.tierInterest, data.deductible, data.drivingHistory, data.claimHistory].some((value) => !value)) return "Complete the required vehicle, parts, and review fields.";
  return "";
}

export function requestHref(path: string, token: string) {
  return path + "#request=" + encodeURIComponent(token);
}
export function tokenFromHash(hash: string) {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("request") || "";
  return UUID_PATTERN.test(token) ? token : "";
}
