import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

const fields = new Set([
  "name", "email", "phone", "zip", "addressLine1", "addressLine2", "city", "state", "dob", "agent",
  "policyNumber", "coverage", "deductibles", "discounts", "renewalDate", "vehicles", "monthlyPremium", "buildMonthlyPremiumCents", "buildTier",
  "policyState", "issuerName", "issuerNaic", "issuerAddress", "effectiveDate", "expirationDate",
  "titleStatus", "vehicleUse", "professionalInstallStatus", "documentation", "drivingHistory", "claimHistory",
  "cardVehicles", "status", "year", "make", "model", "vin", "parts", "partsValue",
  "followUpDate", "documentsReceived", "totalValue", "coverageAmount", "notes", "deductible", "paymentPlan",
]);
const cookieKey = (id: number) => `apex_review_sample_v1_${id}`;
function encryptionKey() {
  const secret = process.env.APEX_INTERNAL_AUTH_SECRET;
  if (!secret) throw new Error("The sample preview is missing its session secret.");
  return createHash("sha256").update("apex-review-sample-v1\0" + secret).digest();
}

function readPatch(id: number) {
  const value = cookies().get(cookieKey(id))?.value;
  if (!value) return {};
  try {
    const [iv, tag, bytes] = value.split(".").map(part => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAAD(Buffer.from(cookieKey(id)));
    decipher.setAuthTag(tag);
    const parsed = JSON.parse(Buffer.concat([decipher.update(bytes), decipher.final()]).toString("utf8"));
    return allowedPatch(parsed);
  } catch { return {}; }
}

function allowedPatch(input: unknown): Record<string, string | number | boolean> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([field, value]) =>
    fields.has(field) && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
  ));
}

export function saveReviewPreviewRow(action: "updatelead" | "updatebuildreview", id: number, input: unknown) {
  const list = action === "updatelead" ? "listLeads" : "listBuildReviews";
  if (!sampleRows(list).some(row => row.id === id)) throw new Error("Only an existing sample record can be edited.");
  const changes = allowedPatch(input);
  if (action === "updatelead") {
    delete changes.buildMonthlyPremiumCents;
    delete changes.buildTier;
  }
  if (action === "updatebuildreview") delete changes.monthlyPremium;
  const patch = { ...readPatch(id), ...changes };
  const cleartext = Buffer.from(JSON.stringify(patch));
  if (cleartext.byteLength > 2300) throw new Error("This sample is too large to keep in this browser.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(cookieKey(id)));
  const bytes = Buffer.concat([cipher.update(cleartext), cipher.final()]);
  const value = [iv, cipher.getAuthTag(), bytes].map(part => part.toString("base64url")).join(".");
  cookies().set(cookieKey(id), value, {
    path: "/api/agent", httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "strict", maxAge: 60 * 60 * 24 * 7,
  });
  return { ok: true,
    premiumSaved: action === "updatebuildreview" && Object.prototype.hasOwnProperty.call(changes, "buildMonthlyPremiumCents"),
    tierSaved: action === "updatebuildreview" && Object.prototype.hasOwnProperty.call(changes, "buildTier") };
}

export function reviewPreviewRows(action: string) {
  return sampleRows(action).map(row => ({ ...row, ...readPatch(Number(row.id)) }));
}


function sampleRows(action: string): Record<string, unknown>[] {
  const sample = { name: "Sample Customer", email: "customer@example.test", phone: "2025550142", addressLine1: "100 Sample Avenue", city: "Raleigh", state: "NC", zip: "27601" };
  const vehicle = { year: "2021", make: "Ford", model: "Mustang", vin: "1FA00000000000001" };
  if (action === "listLeads") return [
    { id: 2, ...sample, ...vehicle, status: "Won", policyNumber: "DEMO-AUTO-0001", monthlyPremium: "89.00", coverage: "Sample Auto coverage", autoDraftPaidAt: Math.floor(Date.now() / 1000) - 172800 },
    { id: 3, ...vehicle, name: "Sample Pipeline Lead", email: "pipeline@example.test", status: "New", documentsReceived: false, requestReference: "PREVIEW-0001" },
    { id: 6, ...vehicle, name: "Sample Build Only", email: "build-only@example.test", status: "Quoted" },
    { id: 10, ...vehicle, name: "Sample Combined Billing", email: "combined@example.test", status: "Won", monthlyPremium: "89.00" },
    { id: 12, ...sample, ...vehicle, name: "Sample Closed Auto Only", email: "closed-auto@example.test", status: "Inactive" },
    { id: 14, ...sample, ...vehicle, name: "Sample Closed Auto + Build", email: "closed-both@example.test", status: "Inactive" },
    { id: 7, ...vehicle, name: "Sample Auto Only", email: "auto-only@example.test", status: "Won", policyNumber: "DEMO-AUTO-0002", monthlyPremium: "89.00" },
  ];
  if (action === "listBuildReviews") return [
    { id: 4, ...sample, ...vehicle, status: "Active", policyNumber: "DEMO-BUILD-0001", buildMonthlyPremiumCents: 4900, tierInterest: "Apex", documentation: "Receipts, Legacy inspection report",
      professionalInstallStatus: "Prior-owner installation, details on file", buildName: "Sample Build coverage" },
    { id: 11, ...vehicle, name: "Sample Combined Billing", email: "combined@example.test", status: "Active", buildMonthlyPremiumCents: 4900 },
    { id: 13, ...sample, ...vehicle, name: "Sample Closed Build Only", email: "closed-build@example.test", status: "Inactive" },
    { id: 15, ...sample, ...vehicle, name: "Sample Closed Auto + Build", email: "closed-both@example.test", status: "Inactive" },
    { id: 5, ...vehicle, name: "Sample Build Only", email: "build-only@example.test", status: "Active", policyNumber: "DEMO-BUILD-0002", buildMonthlyPremiumCents: 4900 },
  ];
  return [];
}
