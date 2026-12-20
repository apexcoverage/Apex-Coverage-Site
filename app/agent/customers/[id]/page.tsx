"use client";

import { formatPhoneDisplay } from "@/lib/phoneDisplay";
import { coverageStage, isCoverageCustomer, sameContact } from "@/lib/agentLifecycle";

import React, { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { autoDraftPeriod } from "@/lib/autoDraftPayment";
import { AUTO_DISCOUNT_OPTIONS, MODIFIED_TIER_OPTIONS } from "@/lib/quotes/options";
import { InsuranceCardPanel } from "@/components/InsuranceCardPanel";
import { buildPremiumCents, storedBuildPremiumCents } from "@/lib/buildBillingTest";
import { BuildBillingPanel } from "@/components/agent/BuildBillingPanel";
import { BillingHistory, BillingNotice, BillingPanel, BillingStatus, BillingSummary, billingCancel, billingPrimary, billingSecondary } from "@/components/agent/BillingPanel";
import { parseCardVehicles, policyPeriodIsTooShort, serializeCardVehicles, suggestedMonthlyExpiration, type InsuranceCardVehicle } from "@/lib/insuranceCards";

type AutoLead = {
  id: number;
  when: string;
  name: string;
  email: string;
  phone: string;
  zip: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  dob: string;
  year: string;
  make: string;
  model: string;
  consent: string;
  status?: string;
  agent?: string;
  policyNumber?: string;
  coverage?: string;
  deductibles?: string;
  discounts?: string;
  renewalDate?: string;
  vehicles?: string;
  monthlyPremium?: string;
  issuerNaic?: string;
  effectiveDate?: string;
  expirationDate?: string;
  cardVehicles?: string;
  activityLog?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  billingStatus?: string;
  lastInvoiceStatus?: string;
  lastPaymentDate?: string;
  autoDraftPaidAt?: number;
  stripeMode?: string;
};

type BuildReview = {
  id: number;
  when: string;
  name: string;
  email: string;
  phone: string;
  zip: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  dob: string;
  year: string;
  make: string;
  model: string;
  vin: string;
  mileage: string;
  annualMileage: string;
  titleStatus: string;
  vehicleUse: string;
  partsList: string;
  partsValue: string;
  professionalInstallStatus: string;
  installerInfo: string;
  documentation: string;
  tierInterest: string;
  buildTier?: string;
  deductible: string;
  drivingHistory: string;
  claimHistory: string;
  discountNotes: string;
  autoInsuranceReview: string;
  buildMonthlyPremiumCents?: string | number;
  consent: string;
  status?: string;
  agent?: string;
  source?: string;
  activityLog?: string;
};

type ApiListResponse<T> = {
  ok: boolean;
  rows?: T[];
  error?: string;
};

type PaymentHistoryRow = {
  timestamp: string;
  leadId: string;
  customerName: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripeInvoiceId: string;
  stripePaymentIntentId: string;
  amount: string;
  currency: string;
  method: string;
  status: string;
  receiptUrl: string;
  eventType: string;
};

type UiPaymentRow = {
  date: string;
  amount: string;
  method: string;
  status: string;
  receiptUrl: string;
  eventType: string;
};

type PreviewAutoBilling = {
  sample?: boolean;
  leadId: number;
  subscriptionId: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  combined?: boolean;
  canStart?: boolean;
  canUpdateCard?: boolean;
  canCancel?: boolean;
  cancelScope?: "subscription" | "auto";
  needsReview?: boolean;
};


type ActivityItem = {
  key: string;
  source: "Auto" | "Build";
  createdAt: string;
  text: string;
};

type ContactForm = {
  name: string;
  email: string;
  phone: string;
  zip: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  dob: string;
  agent: string;
};

type AutoForm = {
  policyNumber: string;
  status: string;
  coverage: string;
  deductibles: string;
  discounts: string;
  renewalDate: string;
  vehicles: string;
  monthlyPremium: string;
  issuerNaic: string;
  effectiveDate: string;
  expirationDate: string;
  cardVehicles: InsuranceCardVehicle[];
};

type BuildForm = {
  status: string;
  year: string;
  make: string;
  model: string;
  vin: string;
  mileage: string;
  annualMileage: string;
  titleStatus: string;
  vehicleUse: string;
  partsList: string;
  partsValue: string;
  professionalInstallStatus: string;
  installerInfo: string;
  documentation: string;
  buildTier: string;
  deductible: string;
  drivingHistory: string;
  claimHistory: string;
  discountNotes: string;
  monthlyPremium: string;
};

const AUTO_STATUSES = ["Won", "Inactive", "Canceled", "Lost", "Do Not Contact"];
const BUILD_STATUSES = ["Active", "Inactive", "Canceled", "Rejected", "Lost"];
const BUILD_TIERS = MODIFIED_TIER_OPTIONS.filter((tier) => tier !== "Let system recommend");
const BUILD_TIER_LABELS: Record<string, string> = { Street: "Street Tier", "Street Plus": "Street+ Tier", Apex: "Apex Build Tier" };
const BUILD_OPTIONS: Record<string, [string, string][]> = {
  "titleStatus": [
    [
      "clean",
      "Clean title"
    ],
    [
      "rebuilt",
      "Rebuilt title"
    ],
    [
      "salvage",
      "Salvage title"
    ],
    [
      "not-sure",
      "Not sure"
    ]
  ],
  "vehicleUse": [
    [
      "daily-driver",
      "Daily driver"
    ],
    [
      "weekend-car",
      "Weekend car"
    ],
    [
      "show-car",
      "Show car / meets"
    ],
    [
      "mixed-use",
      "Mixed use"
    ]
  ],
  "professionalInstallStatus": [
    [
      "shop-installed",
      "Shop installed"
    ],
    [
      "mixed-shop-diy",
      "Mix of shop and DIY work"
    ],
    [
      "diy",
      "DIY installed"
    ],
    [
      "not-sure",
      "Not sure"
    ]
  ],
  "deductible": [
    [
      "250",
      "$250"
    ],
    [
      "500",
      "$500"
    ],
    [
      "750",
      "$750"
    ],
    [
      "1000",
      "$1,000"
    ],
    [
      "1500",
      "$1,500"
    ],
    [
      "2000",
      "$2,000"
    ]
  ],
  "drivingHistory": [
    [
      "clean",
      "Clean record"
    ],
    [
      "minor",
      "Minor violations"
    ],
    [
      "accident",
      "Recent accident or claim"
    ],
    [
      "multiple",
      "Multiple incidents"
    ],
    [
      "prefer-discuss",
      "Prefer to discuss"
    ]
  ],
  "claimHistory": [
    [
      "none",
      "No recent claims"
    ],
    [
      "one",
      "One recent claim"
    ],
    [
      "multiple",
      "Multiple recent claims"
    ],
    [
      "not-sure",
      "Not sure"
    ]
  ]
};
const BUILD_DOCUMENTS = ["Receipts", "Photos", "VIN", "Mileage at install", "Labor invoice", "Maintenance records", "Still gathering docs"];

function contactKey(item: { email?: string; phone?: string; name?: string }) {
  const email = String(item.email || "").trim().toLowerCase();
  const phone = String(item.phone || "").replace(/\D/g, "");
  const name = String(item.name || "").trim().toLowerCase();
  return email || phone || name;
}

function vehicleLabel(item: { year?: string; make?: string; model?: string }) {
  return [item.year, item.make, item.model].filter(Boolean).join(" ");
}

function formatDateTime(value?: string) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function formatCurrency(value?: string) {
  if (!value) return "-";
  const amount = Number(String(value).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(amount)) return value;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(amount);
}

function fileSafeName(value?: string) {
  return String(value || "customer")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "customer";
}

function buildProtectionNumber(build: BuildReview) {
  return `APX-MVP-${String(build.id).padStart(5, "0")}`;
}

function mailingAddress(record: { addressLine1?: string; addressLine2?: string; city?: string; state?: string; zip?: string }) {
  return [
    record.addressLine1,
    record.addressLine2,
    [record.city, record.state].filter(Boolean).join(", ") + (record.zip ? ` ${record.zip}` : ""),
  ].filter(Boolean).join("\n");
}

function completeMailingAddress(record: { addressLine1?: string; city?: string; state?: string; zip?: string }) {
  return Boolean(record.addressLine1?.trim() && record.city?.trim() && /^[A-Za-z]{2}$/.test(record.state?.trim() || "") && /^\d{5}(?:-\d{4})?$/.test(record.zip?.trim() || ""));
}

function completeVin(vin: string) {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(vin.trim().toUpperCase());
}

function autoCoverageDocumentPayload(auto: AutoLead, addressSource: AutoLead | BuildReview = auto) {
  const scheduledVehicles = parseCardVehicles(auto);
  const vehicleLines = scheduledVehicles.every((vehicle) => /^[A-HJ-NPR-Z0-9]{17}$/.test(vehicle.vin))
    ? scheduledVehicles.map((vehicle) => [vehicle.vin, vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" "))
    : String(auto.vehicles || vehicleLabel(auto) || "")
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);

  return {
    type: "auto",
    customerName: auto.name || "",
    email: auto.email || "",
    phone: auto.phone || "",
    zip: auto.zip || "",
    mailingAddress: mailingAddress(addressSource.addressLine1 ? addressSource : auto),
    agent: auto.agent || "",
    policyNumber: auto.policyNumber || "",
    effectiveDate: auto.effectiveDate || "",
    policyPeriodStart: auto.effectiveDate || "",
    policyPeriodEnd: auto.expirationDate || "",
    policyTerm: auto.monthlyPremium ? "Monthly" : "",
    status: auto.status || "",
    coverage: auto.coverage || "",
    deductibles: auto.deductibles || "",
    discounts: auto.discounts || "",
    renewalDate: auto.renewalDate || "",
    monthlyPremium: auto.monthlyPremium || "",
    vehicles: vehicleLines,
  };
}

function buildProtectionDocumentPayload(build: BuildReview, addressSource: AutoLead | BuildReview = build) {
  return {
    type: "build",
    customerName: build.name || "",
    email: build.email || "",
    phone: build.phone || "",
    zip: build.zip || "",
    mailingAddress: mailingAddress(addressSource.addressLine1 ? addressSource : build),
    agent: build.agent || "",
    planNumber: buildProtectionNumber(build),
    policyTerm: "Pending confirmation",
    status: build.status || "",
    year: build.year || "",
    make: build.make || "",
    model: build.model || "",
    vin: build.vin || "",
    mileage: build.mileage || "",
    annualMileage: build.annualMileage || "",
    titleStatus: build.titleStatus || "",
    vehicleUse: build.vehicleUse || "",
    partsList: build.partsList || "",
    partsValue: build.partsValue || "",
    installStatus: build.professionalInstallStatus || "",
    installerInfo: build.installerInfo || "",
    documentation: build.documentation || "",
    tierInterest: build.tierInterest || "",
    deductible: build.deductible || "",
    drivingHistory: build.drivingHistory || "",
    claimHistory: build.claimHistory || "",
    discountNotes: build.discountNotes || "",
  };
}

async function downloadCoverageDocument(payload: Record<string, any>, filename: string) {
  const res = await fetch("/api/coverage-documents/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || "Error generating coverage document");
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

async function sendCoveragePdf(payload: Record<string, any>) {
  const res = await fetch("/api/coverage-documents/send-pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok || data.ok === false) {
    throw new Error(data?.error || "Error sending coverage PDF");
  }

  return data as { ok: true; to: string; filename: string };
}

async function downloadCoveragePdfPreview(payload: Record<string, any>, filename: string) {
  const res = await fetch("/api/coverage-documents/preview-pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || "Could not create the PDF preview.");
  }
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 30000);
}

function formatPaymentAmount(value?: string, currency?: string) {
  if (!value) return "-";
  const amount = Number(String(value).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(amount)) return value;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: String(currency || "usd").toUpperCase(),
  }).format(amount);
}

function getFriendlyPaymentMethod(row: PaymentHistoryRow) {
  const rawMethod = String(row.method || "").trim().toLowerCase();
  const rawEvent = String(row.eventType || "").trim().toLowerCase();
  const hasSub = !!String(row.stripeSubscriptionId || "").trim();

  if (rawEvent.includes("manual_one_time")) return "One-Time Charge";
  if (rawEvent.includes("payment_failed")) return hasSub ? "Failed Renewal" : "Failed Payment";
  if (rawEvent.includes("checkout.session.completed")) {
    return hasSub ? "Billing Setup" : "Initial Payment";
  }
  if (rawEvent.includes("invoice.paid")) return hasSub ? "Monthly Renewal" : "Invoice Payment";
  if (rawEvent.includes("invoice.payment_failed")) return hasSub ? "Failed Renewal" : "Failed Invoice";
  if (rawEvent.includes("subscription.deleted")) return "Subscription Ended";
  if (rawEvent.includes("subscription.updated")) return "Subscription Update";
  if (rawMethod.includes("one-time")) return "One-Time Charge";
  if (rawMethod.includes("subscription")) return "Monthly Renewal";
  if (rawMethod.includes("payment")) return "Initial Payment";
  return row.method || "Payment";
}

function getFriendlyPaymentStatus(row: PaymentHistoryRow) {
  const rawStatus = String(row.status || "").trim().toLowerCase();
  const rawEvent = String(row.eventType || "").trim().toLowerCase();

  if (rawEvent.includes("payment_failed")) return "Failed";
  if (rawEvent.includes("invoice.paid")) return "Paid";
  if (rawEvent.includes("checkout.session.completed")) return "Completed";
  if (rawEvent.includes("subscription.deleted")) return "Canceled";
  if (rawStatus === "paid" || rawStatus === "succeeded") return "Paid";
  if (rawStatus === "active") return "Active";
  if (rawStatus === "open") return "Open";
  if (rawStatus === "past_due") return "Past Due";
  if (rawStatus === "canceled" || rawStatus === "cancelled") return "Canceled";
  if (rawStatus === "failed") return "Failed";
  return row.status || "-";
}

function parseDollarInputToCents(value: string): number | null {
  const amount = Number(String(value).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100);
}

function formatCentsForDisplay(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function parseActivityLog(
  raw: string | undefined,
  source: "Auto" | "Build",
  id: number
): ActivityItem[] {
  if (!raw || !raw.trim()) return [];

  return raw
    .split(/\r?\n/)
    .map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return null;

      const parts = trimmed.split(" — ");
      const createdAt = parts.length > 1 ? parts[0].trim() : "Activity";
      const text = parts.length > 1 ? parts.slice(1).join(" — ").trim() : trimmed;

      return {
        key: `${source}-${id}-${index}`,
        source,
        createdAt,
        text,
      };
    })
    .filter(Boolean) as ActivityItem[];
}

function emptyContactForm(seed?: Partial<AutoLead & BuildReview>): ContactForm {
  return {
    name: seed?.name || "",
    email: seed?.email || "",
    phone: seed?.phone || "",
    zip: seed?.zip || "",
    addressLine1: seed?.addressLine1 || "",
    addressLine2: seed?.addressLine2 || "",
    city: seed?.city || "",
    state: seed?.state || "",
    dob: seed?.dob || "",
    agent: seed?.agent || "",
  };
}

function autoFormFromRecord(auto?: AutoLead): AutoForm {
  const fallbackVehicle = auto ? vehicleLabel(auto) : "";
  return {
    policyNumber: auto?.policyNumber || "",
    status: auto?.status || "Won",
    coverage: auto?.coverage || "",
    deductibles: auto?.deductibles || "",
    discounts: auto?.discounts || "",
    renewalDate: auto?.renewalDate || "",
    vehicles: auto?.vehicles || fallbackVehicle,
    monthlyPremium: auto?.monthlyPremium || "",
    issuerNaic: auto?.issuerNaic || "",
    effectiveDate: auto?.effectiveDate || "",
    expirationDate: auto?.expirationDate || "",
    cardVehicles: parseCardVehicles(auto || {}),
  };
}

function buildFormFromRecord(build?: BuildReview): BuildForm {
  const cents = storedBuildPremiumCents(build?.buildMonthlyPremiumCents);
  return {
    status: build?.status || "Active",
    year: build?.year || "",
    make: build?.make || "",
    model: build?.model || "",
    vin: build?.vin || "",
    mileage: build?.mileage || "",
    annualMileage: build?.annualMileage || "",
    titleStatus: build?.titleStatus || "",
    vehicleUse: build?.vehicleUse || "",
    partsList: build?.partsList || "",
    partsValue: build?.partsValue || "",
    professionalInstallStatus: build?.professionalInstallStatus || "",
    installerInfo: build?.installerInfo || "",
    documentation: build?.documentation || "",
    buildTier: build?.buildTier && BUILD_TIERS.includes(build.buildTier) ? build.buildTier : "",
    deductible: build?.deductible || "",
    drivingHistory: build?.drivingHistory || "",
    claimHistory: build?.claimHistory || "",
    discountNotes: build?.discountNotes || "",
    monthlyPremium: cents === null ? "" : (cents / 100).toFixed(2),
  };
}

export default function CustomerProfilePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeId = String(params?.id || "");

  const [autoLeads, setAutoLeads] = useState<AutoLead[]>([]);
  const [buildReviews, setBuildReviews] = useState<BuildReview[]>([]);
  const [paymentHistoryRows, setPaymentHistoryRows] = useState<UiPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [billingActionLoading, setBillingActionLoading] = useState(false);
  const [previewAutoBilling, setPreviewAutoBilling] = useState<PreviewAutoBilling>();
  const [previewAutoBillingError, setPreviewAutoBillingError] = useState<{ leadId: number; message: string }>();
  const [syncPaymentsLoading, setSyncPaymentsLoading] = useState(false);

  const [editingContact, setEditingContact] = useState(false);
  const [editingAuto, setEditingAuto] = useState(false);
  const [editingBuildId, setEditingBuildId] = useState<number | null>(null);
  const [selectedBuildId, setSelectedBuildId] = useState<number>();
  const [selectedAutoId, setSelectedAutoId] = useState<number>();
  const [profileNotice, setProfileNotice] = useState("");
  const [contactForm, setContactForm] = useState<ContactForm>(emptyContactForm());
  const [autoForm, setAutoForm] = useState<AutoForm>(autoFormFromRecord());
  const [buildForm, setBuildForm] = useState<BuildForm>(buildFormFromRecord());

  const parsedRoute = useMemo(() => {
    if (routeId.startsWith("build-")) {
      return { kind: "build", id: Number(routeId.replace("build-", "")) };
    }
    if (routeId.startsWith("auto-")) {
      return { kind: "auto", id: Number(routeId.replace("auto-", "")) };
    }
    return { kind: "auto", id: Number(routeId) };
  }, [routeId]);

  const profile = useMemo(() => {
    const seedAuto =
      parsedRoute.kind === "auto"
        ? autoLeads.find((lead) => lead.id === parsedRoute.id)
        : undefined;
    const seedBuild =
      parsedRoute.kind === "build"
        ? buildReviews.find((review) => review.id === parsedRoute.id)
        : undefined;
    const seed = seedAuto || seedBuild;

    if (!seed) return null;

    const key = contactKey(seed);
    const matchedAutos = autoLeads.filter((lead) => contactKey(lead) === key);
    const matchedBuilds = buildReviews.filter((review) => contactKey(review) === key);
    // A prospect match is not a billable policy. Never use a name-only match for billing.
    const billingAutos = matchedAutos.filter((row) => (row === seed || sameContact(row, seed)) && isCoverageCustomer("auto", row));
    const billingBuilds = matchedBuilds.filter((row) => (row === seed || sameContact(row, seed)) && isCoverageCustomer("build", row));
    const billingAuto = billingAutos.find((row) => row.id === selectedAutoId) || billingAutos.find((row) => row === seed) || billingAutos[0];
    const billingBuild = billingBuilds.find((row) => row.id === selectedBuildId) || billingBuilds.find((row) => row === seed) || billingBuilds[0];
    const billingDisplay = (billingAuto?.addressLine1 ? billingAuto : billingBuild?.addressLine1 ? billingBuild : billingAuto || billingBuild) || seed;
    const auto = matchedAutos.find((row) => row.id === selectedAutoId) || seedAuto || matchedAutos.find((row) => isCoverageCustomer("auto", row)) || matchedAutos[0];
    const activeBuilds = matchedBuilds.filter((row) => isCoverageCustomer("build", row));
    const primaryBuild = matchedBuilds.find((row) => row.id === selectedBuildId) || seedBuild || activeBuilds[0] || matchedBuilds[0];
    const display = (auto?.addressLine1 ? auto : primaryBuild?.addressLine1 ? primaryBuild : auto || primaryBuild) || seed;

    return {
      display,
      auto,
      autos: matchedAutos,
      builds: matchedBuilds,
      billingAuto,
      billingBuild,
      billingDisplay,
      activeBuilds,
      primaryBuild,
      hasAuto: !!auto && isCoverageCustomer("auto", auto),
      hasBuild: activeBuilds.length > 0,
    };
  }, [autoLeads, buildReviews, parsedRoute.id, parsedRoute.kind, selectedAutoId, selectedBuildId]);

  const activityItems = useMemo(() => {
    if (!profile) return [];

    const autoItems = profile.auto
      ? parseActivityLog(profile.auto.activityLog, "Auto", profile.auto.id)
      : [];
    const buildItems = profile.builds.flatMap((build) =>
      parseActivityLog(build.activityLog, "Build", build.id)
    );

    return [...autoItems, ...buildItems];
  }, [profile]);

  const coverageLabel = profile?.hasAuto && profile.hasBuild
    ? "Auto + Build"
    : profile?.hasBuild
      ? "Build Coverage"
      : "Auto Coverage";

  const billingAutoId = profile?.billingAuto?.id;
  const confirmedAutoBilling = previewAutoBilling?.leadId === billingAutoId ? previewAutoBilling : undefined;
  const autoBillingError = previewAutoBillingError?.leadId === billingAutoId ? previewAutoBillingError?.message : "";
  const monthlyPremiumCents = parseDollarInputToCents(profile?.billingAuto?.monthlyPremium || "");
  const monthlyCheckoutAmount = monthlyPremiumCents !== null && monthlyPremiumCents >= 50
    ? formatCentsForDisplay(monthlyPremiumCents)
    : null;

  async function loadProfile() {
    try {
      setLoading(true);
      setError(null);

      const [autoRes, buildRes] = await Promise.all([
        fetch("/api/agent/leads", { cache: "no-store" }),
        fetch("/api/agent/build-reviews", { cache: "no-store" }),
      ]);

      const autoData: ApiListResponse<AutoLead> = await autoRes.json();
      const buildData: ApiListResponse<BuildReview> = await buildRes.json();

      if (!autoData.ok || !autoData.rows) {
        throw new Error(autoData.error || "Failed to load auto policies");
      }

      if (!buildData.ok || !buildData.rows) {
        throw new Error(buildData.error || "Failed to load build coverage");
      }

      setAutoLeads(autoData.rows);
      setBuildReviews(buildData.rows);
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Error loading customer profile");
    } finally {
      setLoading(false);
    }
  }

  async function loadPaymentHistory(autoId?: number) {
    if (!autoId) {
      setPaymentHistoryRows([]);
      return;
    }

    const res = await fetch(`/api/agent/payments?leadId=${autoId}`, {
      cache: "no-store",
    });
    const data: ApiListResponse<PaymentHistoryRow> = await res.json();

    if (!data.ok) {
      throw new Error(data.error || "Failed to load payment history");
    }

    setPaymentHistoryRows(
      (data.rows || []).map((row, index) => {
        const status = getFriendlyPaymentStatus(row);
        return {
          date: formatDateTime(row.timestamp),
          amount: formatPaymentAmount(row.amount, row.currency),
          method: getFriendlyPaymentMethod(row),
          status,
          receiptUrl: row.receiptUrl || "",
          eventType: row.eventType || `payment-${index}`,
        };
      })
    );
  }

  async function loadPreviewAutoBilling(leadId: number, signal?: AbortSignal) {
    setPreviewAutoBillingError(undefined);
    try {
      const res = await fetch("/api/agent/auto-billing?leadId=" + leadId, { cache: "no-store", signal });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || "Auto billing status could not be verified.");
      if (!signal?.aborted) setPreviewAutoBilling(data);
    } catch (err) {
      if (signal?.aborted) return;
      setPreviewAutoBilling((previous) => previous?.leadId === leadId ? undefined : previous);
      setPreviewAutoBillingError({ leadId, message: err instanceof Error ? err.message : "Auto billing status could not be verified." });
    }
  }

  useEffect(() => {
    if (!billingAutoId) return;
    const controller = new AbortController();
    void loadPreviewAutoBilling(billingAutoId, controller.signal);
    return () => controller.abort();
  }, [billingAutoId]);

  useEffect(() => {
    loadProfile();
  }, [routeId]);

  useEffect(() => {
    if (!profile?.billingAuto?.id) {
      setPaymentHistoryRows([]);
      return;
    }

    loadPaymentHistory(profile.billingAuto.id).catch((err) => {
      console.error("Failed to load payment history", err);
    });
  }, [profile?.billingAuto?.id]);

  useEffect(() => {
    const paid = searchParams.get("paid");
    const canceled = searchParams.get("canceled");
    if (!paid && !canceled) return;
    loadProfile();
  }, [searchParams]);

  function openContactEditor() {
    if (!profile) return;
    setContactForm(emptyContactForm(profile.display));
    setEditingContact(true);
  }

  function openAutoEditor() {
    setAutoForm(autoFormFromRecord(profile?.auto));
    setEditingAuto(true);
  }

  function updateCardVehicle(index: number, field: keyof InsuranceCardVehicle, value: string) {
    setAutoForm((previous) => ({
      ...previous,
      cardVehicles: previous.cardVehicles.map((vehicle, vehicleIndex) =>
        vehicleIndex === index ? { ...vehicle, [field]: value } : vehicle
      ),
    }));
  }

  function openBuildEditor(build: BuildReview) {
    setBuildForm(buildFormFromRecord(build));
    setEditingBuildId(build.id);
  }

  async function updateAuto(id: number, patch: Record<string, any>) {
    const res = await fetch("/api/agent/customers/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || "Could not update auto policy");
    }
  }

  async function updateBuild(id: number, patch: Record<string, any>) {
    const res = await fetch("/api/agent/build-reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, patch }),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || "Could not update build coverage");
    }
  }

  async function saveContact() {
    if (!profile) return;
    if (!completeMailingAddress(contactForm)) {
      alert("Enter the customer's street address, city, two-letter state, and ZIP before saving.");
      return;
    }
    setSaving("contact");

    try {
      const note = "Contact/profile details updated";
      const updates: Promise<void>[] = [];

      if (profile.auto) {
        updates.push(updateAuto(profile.auto.id, { ...contactForm, activityNote: note }));
      }

      profile.builds.forEach((build) => {
        updates.push(
          updateBuild(build.id, {
            ...contactForm,
            activityNote: note,
          })
        );
      });

      await Promise.all(updates);
      setEditingContact(false);
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not save contact details.");
    } finally {
      setSaving(null);
    }
  }

  async function saveAuto() {
    if (!profile?.auto) return;
    if (autoForm.cardVehicles.some((vehicle) => !completeVin(vehicle.vin) || !vehicle.year.trim() || !vehicle.make.trim() || !vehicle.model.trim())) {
      alert("Enter the year, make, model, and valid 17-character VIN for every covered auto before saving.");
      return;
    }
    if (policyPeriodIsTooShort(autoForm.effectiveDate, autoForm.expirationDate)) {
      alert("This auto policy period is shorter than one month. Confirm the current period dates with the issued policy before saving.");
      return;
    }
    setSaving("auto");

    try {
      await updateAuto(profile.auto.id, {
        ...autoForm,
        status: autoForm.status === profile.auto.status ? undefined : autoForm.status,
        vehicles: serializeCardVehicles(autoForm.cardVehicles),
        cardVehicles: JSON.stringify(autoForm.cardVehicles),
        activityNote: "Auto policy details updated",
      });
      setEditingAuto(false);
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not save auto policy.");
    } finally {
      setSaving(null);
    }
  }

  async function saveBuild() {
    if (!editingBuildId) return;
    if (!completeVin(buildForm.vin)) {
      alert("Enter a valid 17-character VIN for the covered build before saving.");
      return;
    }
    const { monthlyPremium, buildTier, ...details } = buildForm;
    const cents = monthlyPremium.trim() ? buildPremiumCents(monthlyPremium) : null;
    if (monthlyPremium.trim() && cents === null) {
      alert("Enter a valid Build monthly premium of at least $0.50.");
      return;
    }
    const currentCents = storedBuildPremiumCents(profile?.primaryBuild?.buildMonthlyPremiumCents);
    setSaving(`build-${editingBuildId}`);

    try {
      await updateBuild(editingBuildId, {
        ...details,
        ...(cents === currentCents ? {} : { buildMonthlyPremiumCents: cents ?? "" }),
        ...(buildTier === (profile?.primaryBuild?.buildTier || "") ? {} : { buildTier }),
        status: buildForm.status === profile?.primaryBuild?.status ? undefined : buildForm.status,
        activityNote: "Build coverage details updated",
      });
      setEditingBuildId(null);
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not save build coverage.");
    } finally {
      setSaving(null);
    }
  }

  async function manageInterest(kind: "auto" | "build") {
    if (!profile) return;
    setSaving("add-" + kind);
    setProfileNotice("");
    try {
      const existing = kind === "auto" ? profile.auto : profile.primaryBuild;
      if (existing) {
        const stage = coverageStage(kind, existing.status);
        if (stage === "closed") throw new Error("This request is closed. Review it in the Closed pipeline before restarting setup.");
        if (stage === "active") return;
        if (stage === "onboarding") {
          router.push("/agent/onboarding/" + kind + "-" + existing.id);
          return;
        }
        const response = await fetch("/api/agent/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id: existing.id, action: "begin" }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || "Could not start customer setup.");
        router.push(data.path);
        return;
      }
      const source = kind === "auto" ? profile.primaryBuild : profile.auto;
      if (!source) throw new Error("Select a coverage record first.");
      const body = kind === "auto"
        ? { direction: "auto-from-build", buildReviewId: source.id }
        : { direction: "build-from-auto", autoLeadId: source.id };
      const response = await fetch("/api/agent/cross-coverage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not add interest.");
      if (kind === "auto") setSelectedAutoId(Number(data.id));
      else setSelectedBuildId(Number(data.id));
      await loadProfile();
      setProfileNotice("Interest added to the pipeline. No coverage was activated.");
    } catch (cause) {
      setProfileNotice(cause instanceof Error ? cause.message : "Could not update coverage interest.");
    } finally { setSaving(null); }
  }

  async function deactivateAuto() {
    if (!profile?.auto) return;
    setSaving("auto-status");

    try {
      await updateAuto(profile.auto.id, {
        status: "Inactive",
        activityNote: "Auto coverage deactivated",
      });
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not update auto status.");
    } finally {
      setSaving(null);
    }
  }

  async function deactivateBuild(build: BuildReview) {
    setSaving(`build-status-${build.id}`);

    try {
      await updateBuild(build.id, {
        status: "Inactive",
        activityNote: "Build coverage deactivated",
      });
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not update build status.");
    } finally {
      setSaving(null);
    }
  }

  async function addNote() {
    if (!profile) return;

    const text = window.prompt("Add a note for this customer:");
    if (!text || !text.trim()) return;

    setSaving("note");
    try {
      const note = text.trim();
      const updates: Promise<void>[] = [];

      if (profile.auto) updates.push(updateAuto(profile.auto.id, { activityNote: note }));
      profile.builds.forEach((build) =>
        updates.push(updateBuild(build.id, { activityNote: note }))
      );

      await Promise.all(updates);
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not save note.");
    } finally {
      setSaving(null);
    }
  }

  async function beginStripeCheckout(opts: {
    mode: "subscription" | "payment";
    amount?: number;
    monthlyPremium?: string;
    description?: string;
    chargeType?: string;
  }) {
    if (!profile?.billingAuto) return;

    try {
      setBillingActionLoading(true);
      const auto = profile.billingAuto;

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: auto.id,
          email: auto.email,
          name: auto.name,
          phone: auto.phone,
          stripeCustomerId: auto.stripeCustomerId,
          mode: opts.mode,
          amount: opts.amount,
          monthlyPremium: opts.monthlyPremium,
          description: opts.description,
          chargeType: opts.chargeType,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.ok === false || !data.url) {
        throw new Error(data.error || "Unable to start Stripe checkout.");
      }

      window.location.href = data.url;
    } catch (err: any) {
      console.error(err);
      alert(err.message || "There was a problem starting Stripe checkout.");
    } finally {
      setBillingActionLoading(false);
    }
  }

  async function startMonthlyBilling() {
    if (!confirmedAutoBilling || confirmedAutoBilling.sample || confirmedAutoBilling.subscriptionId || confirmedAutoBilling.combined || confirmedAutoBilling.needsReview || confirmedAutoBilling.canStart === false) return;
    const premium = String(profile?.billingAuto?.monthlyPremium || "").trim();
    if (!monthlyCheckoutAmount) {
      alert("Save a monthly premium of at least $0.50 before starting billing.");
      return;
    }

    const customerName = profile?.billingDisplay.name || "This customer";
    const confirmed = window.confirm([
      `${customerName}: ${monthlyCheckoutAmount} at checkout, then ${monthlyCheckoutAmount} every month.`,
      profile?.billingAuto?.stripeSubscriptionId
        ? "A subscription is already listed for this record. Verify its status in Stripe before starting another."
        : "",
      "If the first payment was already collected separately, continue only if another payment is due today.",
      "Open Stripe Checkout?",
    ].filter(Boolean).join("\n\n"));
    if (!confirmed) return;

    await beginStripeCheckout({
      mode: "subscription",
      monthlyPremium: premium,
      description: `Monthly billing for ${profile?.billingDisplay.name || "customer"}`,
      chargeType: "subscription_setup",
    });
  }

  async function chargeCustomerNow() {
    if (!confirmedAutoBilling || confirmedAutoBilling.sample || confirmedAutoBilling.combined || confirmedAutoBilling.needsReview ||
        (confirmedAutoBilling.canStart === false && !confirmedAutoBilling.subscriptionId)) return;

    const input = window.prompt(
      "Enter the one-time charge amount in dollars (example: 75 or 125.50)"
    );
    if (!input) return;

    const amountCents = parseDollarInputToCents(input);
    if (!amountCents || amountCents < 50) {
      alert("Enter a valid amount of at least $0.50.");
      return;
    }

    const confirmed = window.confirm(
      `Charge ${profile?.billingDisplay.name || "this customer"} ${formatCentsForDisplay(
        amountCents
      )} as a one-time payment?`
    );
    if (!confirmed) return;

    await beginStripeCheckout({
      mode: "payment",
      amount: amountCents,
      description: `One-time charge for ${profile?.billingDisplay.name || "customer"}`,
      chargeType: "manual_one_time",
    });
  }

  async function updateCard() {
    if (confirmedAutoBilling?.sample) return;
    const auto = profile?.billingAuto;
    if (!auto || !(confirmedAutoBilling?.canUpdateCard ?? Boolean(auto.stripeCustomerId))) {
      alert("Start billing first before updating the card on file.");
      return;
    }

    try {
      setBillingActionLoading(true);
      const res = await fetch("/api/stripe/customer-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: auto.id,
          stripeCustomerId: auto.stripeCustomerId,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false || !data.url) {
        throw new Error(data.error || "Unable to open Stripe customer portal.");
      }
      window.location.href = data.url;
    } catch (err: any) {
      console.error(err);
      alert(err.message || "There was a problem opening Stripe.");
    } finally {
      setBillingActionLoading(false);
    }
  }

  async function cancelSubscription() {
    const auto = profile?.billingAuto;
    const subscriptionId = confirmedAutoBilling?.canCancel === false || confirmedAutoBilling?.sample || confirmedAutoBilling?.combined || confirmedAutoBilling?.cancelAtPeriodEnd ? undefined : confirmedAutoBilling?.subscriptionId;
    if (!auto || !subscriptionId) {
      alert("This customer does not have an active Stripe subscription to cancel.");
      return;
    }

    const confirmed = window.confirm(
      confirmedAutoBilling?.cancelScope === "subscription"
        ? "End this Stripe subscription at the end of its current period? This stops all billing on this subscription."
        : "Cancel only Auto monthly billing at the end of its current period? This does not cancel Build billing."
    );
    if (!confirmed) return;

    try {
      setBillingActionLoading(true);
      const res = await fetch("/api/stripe/cancel-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: auto.id,
          stripeSubscriptionId: subscriptionId,
          cancelScope: confirmedAutoBilling?.cancelScope,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || "Unable to cancel subscription.");
      }
      await loadProfile();
      await loadPreviewAutoBilling(auto.id);
      alert("Subscription has been marked to cancel at period end.");
    } catch (err: any) {
      console.error(err);
      alert(err.message || "There was a problem canceling the subscription.");
    } finally {
      setBillingActionLoading(false);
    }
  }

  async function syncStripePayments() {
    const auto = profile?.billingAuto;
    if (!auto) return;

    if (!auto.stripeCustomerId && !auto.stripeSubscriptionId && !confirmedAutoBilling?.subscriptionId) {
      alert("This customer does not have a Stripe customer or subscription ID saved.");
      return;
    }

    try {
      setSyncPaymentsLoading(true);
      const res = await fetch("/api/stripe/sync-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: auto.id,
          stripeCustomerId: auto.stripeCustomerId,
          stripeSubscriptionId: auto.stripeSubscriptionId,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || "Unable to sync Stripe payments.");
      }

      await loadProfile();
      await loadPaymentHistory(auto.id);
      await loadPreviewAutoBilling(auto.id);
      alert(
        `Stripe sync complete. Added ${data.added || 0} missing payment${
          data.added === 1 ? "" : "s"
        }.`
      );
    } catch (err: any) {
      console.error(err);
      alert(err.message || "There was a problem syncing Stripe payments.");
    } finally {
      setSyncPaymentsLoading(false);
    }
  }

  function checkDocumentDetails(record: AutoLead | BuildReview) {
    const contact = record.addressLine1 ? record : profile?.display || record;
    if (!completeMailingAddress(contact)) {
      alert("Add the customer's mailing street address, city, two-letter state, and ZIP in Contact Info before generating documents.");
      return false;
    }
    if (!("vin" in record)) {
      if (parseCardVehicles(record).some((vehicle) => !completeVin(vehicle.vin) || !vehicle.year || !vehicle.make || !vehicle.model)) {
        alert("Add the year, make, model, and 17-character VIN for every covered auto in Edit Auto Policy before generating documents.");
        return false;
      }
    } else if (!completeVin(record.vin)) {
      alert("Add the 17-character build VIN in Edit Build Coverage before generating documents.");
      return false;
    }
    return true;
  }

  async function generateAutoCoveragePacket() {
    const auto = profile?.auto;
    if (!auto || !isCoverageCustomer("auto", auto) || !checkDocumentDetails(auto)) return;

    try {
      setSaving("auto-document");
      await downloadCoverageDocument(
        autoCoverageDocumentPayload(auto, profile?.display),
        `${fileSafeName(auto.name)}-auto-coverage-packet.docx`
      );

      await updateAuto(auto.id, { activityNote: "Auto coverage packet generated" });
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Error generating auto coverage packet");
    } finally {
      setSaving(null);
    }
  }

  async function sendAutoCoveragePdf() {
    const auto = profile?.auto;
    if (!auto || !isCoverageCustomer("auto", auto) || !checkDocumentDetails(auto)) return;
    if (!auto.email) {
      alert("Add a customer email before sending the auto coverage PDF.");
      return;
    }

    try {
      setSaving("auto-pdf-email");
      const result = await sendCoveragePdf(autoCoverageDocumentPayload(auto, profile?.display));
      await updateAuto(auto.id, {
        activityNote: `Auto coverage PDF emailed to ${result.to}`,
      });
      await loadProfile();
      alert(`Auto coverage PDF sent to ${result.to}.`);
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Error sending auto coverage PDF");
    } finally {
      setSaving(null);
    }
  }

  async function previewAutoCoveragePdf() {
    const auto = profile?.auto;
    if (!auto || !isCoverageCustomer("auto", auto) || !checkDocumentDetails(auto)) return;
    try {
      setSaving("auto-pdf-preview");
      await downloadCoveragePdfPreview(
        autoCoverageDocumentPayload(auto, profile?.display),
        `${fileSafeName(auto.name)}-auto-coverage-preview.pdf`
      );
    } catch (err: any) {
      alert(err.message || "Could not preview the auto coverage PDF.");
    } finally {
      setSaving(null);
    }
  }

  async function generateBuildProtectionPacket() {
    const build = profile?.primaryBuild;
    if (!build || !isCoverageCustomer("build", build) || !checkDocumentDetails(build)) return;

    try {
      setSaving("build-document");

      await downloadCoverageDocument(
        buildProtectionDocumentPayload(build, profile?.display),
        `${fileSafeName(build.name)}-build-protection-packet.docx`
      );

      await updateBuild(build.id, { activityNote: "Build protection packet generated" });
      await loadProfile();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Error generating build protection packet");
    } finally {
      setSaving(null);
    }
  }

  async function sendBuildProtectionPdf() {
    const build = profile?.primaryBuild;
    if (!build || !isCoverageCustomer("build", build) || !checkDocumentDetails(build)) return;
    if (!build.email) {
      alert("Add a customer email before sending the build protection PDF.");
      return;
    }

    try {
      setSaving("build-pdf-email");
      const result = await sendCoveragePdf(buildProtectionDocumentPayload(build, profile?.display));
      await updateBuild(build.id, {
        activityNote: `Build protection PDF emailed to ${result.to}`,
      });
      await loadProfile();
      alert(`Build protection PDF sent to ${result.to}.`);
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Error sending build protection PDF");
    } finally {
      setSaving(null);
    }
  }

  async function previewBuildProtectionPdf() {
    const build = profile?.primaryBuild;
    if (!build || !isCoverageCustomer("build", build) || !checkDocumentDetails(build)) return;
    try {
      setSaving("build-pdf-preview");
      await downloadCoveragePdfPreview(
        buildProtectionDocumentPayload(build, profile?.display),
        `${fileSafeName(build.name)}-build-protection-preview.pdf`
      );
    } catch (err: any) {
      alert(err.message || "Could not preview the build protection PDF.");
    } finally {
      setSaving(null);
    }
  }

  function viewReceipt(receiptUrl?: string) {
    if (!receiptUrl) return;
    window.open(receiptUrl, "_blank", "noopener,noreferrer");
  }

  if (loading) {
    return <ShellMessage>Loading customer profile...</ShellMessage>;
  }

  if (error || !profile) {
    return (
      <ShellMessage>
        <button className="btn-secondary" onClick={() => router.push("/agent/customers")}>
          Back to Customers
        </button>
        <div className="notice-error">{error || "Customer not found"}</div>
      </ShellMessage>
    );
  }

  const auto = profile.auto;
  const paidAutoPeriod = autoDraftPeriod(auto?.autoDraftPaidAt);
  const shownAutoEffective = paidAutoPeriod?.effectiveDate || auto?.effectiveDate;
  const shownAutoExpiration = paidAutoPeriod?.expirationDate || auto?.expirationDate;
  const billingAuto = profile.billingAuto;
  const primaryBuild = profile.primaryBuild;
  const display = profile.display;
  const billingBuild = profile.billingBuild;
  const showBuildBilling = Boolean(billingBuild);
  const autoVehicleLines = auto ? parseCardVehicles(auto).map((vehicle) =>
    [vehicle.year, vehicle.make, vehicle.model, vehicle.vin].filter(Boolean).join(" ")
  ) : [];

  return (
    <>
      <div className="crm-page">
        <header className="crm-header">
          <div className="crm-header-left">
            <button className="btn-secondary" onClick={() => router.push("/agent/customers")}>
              Back to Customers
            </button>
            <div>
              <h1>Customer Profile</h1>
              <p className="meta-text">Dashboard / Customers / {display.name || "Customer"}</p>
            </div>
          </div>
          <div id="profile-coverage" aria-label="Coverage controls" role="group" className="crm-header-right min-w-0 w-full justify-center sm:w-auto">
            {profile.hasAuto ? (
              <button className="btn-outline" onClick={deactivateAuto}>
                Deactivate Auto Coverage
              </button>
            ) : (
              <button className="btn-primary" onClick={() => manageInterest("auto")} disabled={saving === "add-auto"}>
                {profile.auto ? "Open Auto Setup" : "Add Auto Interest"}
              </button>
            )}

            {primaryBuild && isCoverageCustomer("build", primaryBuild) ? (
              (
                <button className="btn-outline" onClick={() => deactivateBuild(primaryBuild)}>
                  Deactivate Build Coverage
                </button>
              )
            ) : (
              <button
                className="btn-primary"
                onClick={() => manageInterest("build")}
                disabled={!auto || saving === "add-build"}
              >
                {primaryBuild ? "Open Build Setup" : "Add Build Interest"}
              </button>
            )}


            {!auto && !primaryBuild && (
              <p className="meta-text">No coverage records are available to manage.</p>
            )}
          </div>
        </header>

        {(searchParams.get("paid") === "1" || searchParams.get("canceled") === "1") && (
          <section className="card">
            <div className="card-body">
              {searchParams.get("paid") === "1" ? (
                <div className="notice-success">
                  Stripe checkout returned successfully. Billing data will update after the webhook syncs.
                </div>
              ) : (
                <div className="notice-warning">
                  Stripe checkout was canceled. No billing changes were applied.
                </div>
              )}
            </div>
          </section>
        )}

        {profileNotice && <p className="card card-body" role="status">{profileNotice}</p>}
        {editingContact && (
          <section className="card">
            <div className="card-header">
              <h2>Edit Shared Contact</h2>
            </div>
            <div className="card-body form-grid">
              <Input label="Name" value={contactForm.name} onChange={(value) => setContactForm((prev) => ({ ...prev, name: value }))} />
              <Input label="Email" value={contactForm.email} onChange={(value) => setContactForm((prev) => ({ ...prev, email: value }))} />
              <Input label="Phone" value={contactForm.phone} onChange={(value) => setContactForm((prev) => ({ ...prev, phone: value }))} />
              <Input label="Mailing street address *" value={contactForm.addressLine1} onChange={(value) => setContactForm((prev) => ({ ...prev, addressLine1: value }))} />
              <Input label="Apartment / suite" value={contactForm.addressLine2} onChange={(value) => setContactForm((prev) => ({ ...prev, addressLine2: value }))} />
              <Input label="City *" value={contactForm.city} onChange={(value) => setContactForm((prev) => ({ ...prev, city: value }))} />
              <Input label="State (2 letters) *" value={contactForm.state} onChange={(value) => setContactForm((prev) => ({ ...prev, state: value.toUpperCase().slice(0, 2) }))} />
              <Input label="ZIP *" value={contactForm.zip} onChange={(value) => setContactForm((prev) => ({ ...prev, zip: value }))} />
              <Input label="Date of Birth" value={contactForm.dob} onChange={(value) => setContactForm((prev) => ({ ...prev, dob: value }))} />
              <Input label="Assigned Agent" value={contactForm.agent} onChange={(value) => setContactForm((prev) => ({ ...prev, agent: value }))} />
            </div>
            <CardActions>
              <button className="btn-secondary" onClick={() => setEditingContact(false)}>
                Cancel
              </button>
              <button className="btn-primary" onClick={saveContact} disabled={saving === "contact"}>
                {saving === "contact" ? "Saving..." : "Save Contact"}
              </button>
            </CardActions>
          </section>
        )}

        <main className="crm-main">
          <section className="card card-summary">
            <div>
              <h2>{display.name || "Customer"}</h2>
              <div className="badge-row">
                <CoverageBadge active={profile.hasAuto} label="Auto Coverage" />
                <CoverageBadge active={profile.hasBuild} label="Build Coverage" />
              </div>
              <p className="meta-text">Coverage: {coverageLabel}</p>
              <p className="meta-text">Assigned Agent: {display.agent || "Unassigned"}</p>
            </div>
            <div className="summary-right">
              <p>{formatPhoneDisplay(display.phone) || "-"}</p>
              <p>{display.email || "-"}</p>
              <p>ZIP {display.zip || "-"}</p>
              <p className="meta-text">Created: {display.when || "-"}</p>
            </div>
          </section>

          <section className="card" id="profile-documents">
            <div className="card-header">
              <h2>Coverage Documents</h2>
              <p className="subtitle">
                Generate customer paperwork for the coverage records attached to this profile.
              </p>
            </div>
            <div className="card-body document-actions">
              {auto ? (
                <>
                  <button
                    className="btn-primary"
                    onClick={generateAutoCoveragePacket}
                    disabled={saving === "auto-document"}
                  >
                    {saving === "auto-document"
                      ? "Generating..."
                      : "Generate Auto Declarations"}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={previewAutoCoveragePdf}
                    disabled={saving === "auto-pdf-preview"}
                  >
                    {saving === "auto-pdf-preview" ? "Preparing..." : "Preview Auto PDF"}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={sendAutoCoveragePdf}
                    disabled={saving === "auto-pdf-email" || !auto.email}
                    title={!auto.email ? "Add a customer email before sending." : undefined}
                  >
                    {saving === "auto-pdf-email"
                      ? "Sending..."
                      : "Email Auto PDF"}
                  </button>
                </>
              ) : (
                <p className="meta-text">No auto coverage record is attached.</p>
              )}
              {primaryBuild ? (
                <>
                  <button
                    className="btn-secondary"
                    onClick={generateBuildProtectionPacket}
                    disabled={saving === "build-document"}
                  >
                    {saving === "build-document"
                      ? "Generating..."
                      : "Generate Build Protection Packet"}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={previewBuildProtectionPdf}
                    disabled={saving === "build-pdf-preview"}
                  >
                    {saving === "build-pdf-preview" ? "Preparing..." : "Preview Build PDF"}
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={sendBuildProtectionPdf}
                    disabled={saving === "build-pdf-email" || !primaryBuild.email}
                    title={!primaryBuild.email ? "Add a customer email before sending." : undefined}
                  >
                    {saving === "build-pdf-email"
                      ? "Sending..."
                      : "Email Build PDF"}
                  </button>
                </>
              ) : (
                <p className="meta-text">
                  No build coverage record is attached. Add build coverage before generating
                  build protection paperwork.
                </p>
              )}
            </div>
          </section>

          <section className="card contact-card">
            <div className="card-header card-header-with-actions">
              <h2>Contact Info</h2>
              <button className="btn-secondary" onClick={openContactEditor}>
                Edit contact details
              </button>
            </div>
            <div className="card-body">
              <Details
                rows={[
                  ["Name", display.name],
                  ["Phone", formatPhoneDisplay(display.phone)],
                  ["Email", display.email],
                  ["Mailing Address", mailingAddress(display)],
                  ["ZIP", display.zip],
                  ["Date of Birth", display.dob],
                ]}
              />
            </div>
          </section>

          <section className="card">
            <div className="card-header card-header-with-actions">
              <div>
                <h2>Auto Policy</h2>
                {profile.autos.length > 1 && <label className="meta-text">Auto record <select value={auto?.id} onChange={(event) => { setEditingAuto(false); setSelectedAutoId(Number(event.target.value)); }}>{profile.autos.map((row) => <option key={row.id} value={row.id}>{vehicleLabel(row) || "Vehicle not listed"} · {row.status}</option>)}</select></label>}
                {billingAuto && billingAuto.id !== auto?.id && <p className="meta-text">Billing &amp; Payments still uses {vehicleLabel(billingAuto) || "the original auto record"}.</p>}
                <p className="subtitle">Policy, vehicle, premium, and billing setup.</p>
              </div>
              {auto && (
                <button className="btn-secondary" onClick={openAutoEditor}>
                  Edit Auto Policy
                </button>
              )}
            </div>
            {!auto ? (
              <div className="card-body empty-state">
                No auto policy record is attached to this customer.
              </div>
            ) : editingAuto ? (
              <>
                <div className="card-body form-grid">
                  <Input label="Policy Number" value={autoForm.policyNumber} onChange={(value) => setAutoForm((prev) => ({ ...prev, policyNumber: value }))} />
                  <Select label="Status" value={autoForm.status} options={AUTO_STATUSES} onChange={(value) => setAutoForm((prev) => ({ ...prev, status: value }))} />
                  <Input label="Coverage" value={autoForm.coverage} onChange={(value) => setAutoForm((prev) => ({ ...prev, coverage: value }))} />
                  <Select label="Comprehensive Deductible" value={policyDeductible(autoForm.deductibles, "comp")} options={policyDeductibleOptions(autoForm.deductibles, "comp")} onChange={(value) => setAutoForm((prev) => ({ ...prev, deductibles: updatePolicyDeductible(prev.deductibles, "comp", value) }))} />
                  <Select label="Collision Deductible" value={policyDeductible(autoForm.deductibles, "collision")} options={policyDeductibleOptions(autoForm.deductibles, "collision")} onChange={(value) => setAutoForm((prev) => ({ ...prev, deductibles: updatePolicyDeductible(prev.deductibles, "collision", value) }))} />
                  <PolicyDiscounts value={autoForm.discounts} onChange={(value) => setAutoForm((prev) => ({ ...prev, discounts: value }))} />
                  <Input label="Next Renewal Date" value={autoForm.renewalDate} onChange={(value) => setAutoForm((prev) => ({ ...prev, renewalDate: value }))} />
                  <Input label="Monthly Premium" value={autoForm.monthlyPremium} onChange={(value) => setAutoForm((prev) => ({ ...prev, monthlyPremium: value }))} />
                </div>
                <div className="card-body border-t border-slate-200">
                  <h3 className="mb-2 text-base font-semibold">Insurance card details</h3>
                  <p className="meta-text mb-4">The card uses the mailing state from Contact Info and each vehicle VIN below. Verify the NAIC and policy dates against the issued auto policy.</p>
                  <div className="form-grid">
                    <Input label="Insurer NAIC number" placeholder="17742" value={autoForm.issuerNaic} onChange={(value) => setAutoForm((prev) => ({ ...prev, issuerNaic: value }))} />
                    <Input label="Current policy period starts" type="date" value={autoForm.effectiveDate} onChange={(value) => setAutoForm((prev) => ({ ...prev, effectiveDate: value }))} />
                    <Input label="Current policy period ends" type="date" value={autoForm.expirationDate} onChange={(value) => setAutoForm((prev) => ({ ...prev, expirationDate: value, renewalDate: value }))} />
                  </div>
                  <button type="button" className="btn-secondary mt-3" disabled={!suggestedMonthlyExpiration(autoForm.effectiveDate)} onClick={() => setAutoForm((previous) => {
                    const date = suggestedMonthlyExpiration(previous.effectiveDate);
                    return { ...previous, expirationDate: date, renewalDate: date };
                  })}>
                    Suggest One-Month End Date
                  </button>
                  <p className="meta-text mt-2">Confirm the suggested date against the issued policy before saving.</p>
                  <div className="mt-5 space-y-4">
                    {autoForm.cardVehicles.map((vehicle, index) => (
                      <div className="rounded-md border border-slate-200 p-4" key={index}>
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <h4 className="font-semibold">Covered vehicle {index + 1}</h4>
                          {autoForm.cardVehicles.length > 1 && (
                            <button type="button" className="link-button" onClick={() => setAutoForm((previous) => ({ ...previous, cardVehicles: previous.cardVehicles.filter((_, vehicleIndex) => vehicleIndex !== index) }))}>
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="form-grid">
                          <Input label="Year" value={vehicle.year} onChange={(value) => updateCardVehicle(index, "year", value)} />
                          <Input label="Make" value={vehicle.make} onChange={(value) => updateCardVehicle(index, "make", value)} />
                          <Input label="Model" value={vehicle.model} onChange={(value) => updateCardVehicle(index, "model", value)} />
                          <Input label="VIN" value={vehicle.vin} onChange={(value) => updateCardVehicle(index, "vin", value.toUpperCase())} />
                        </div>
                      </div>
                    ))}
                    <button type="button" className="btn-secondary" onClick={() => setAutoForm((previous) => ({ ...previous, cardVehicles: [...previous.cardVehicles, { year: "", make: "", model: "", vin: "" }] }))}>
                      Add covered vehicle
                    </button>
                  </div>
                </div>
                <CardActions>
                  <button className="btn-secondary" onClick={() => setEditingAuto(false)}>
                    Cancel
                  </button>
                  <button className="btn-primary" onClick={saveAuto} disabled={saving === "auto"}>
                    {saving === "auto" ? "Saving..." : "Save Auto Policy"}
                  </button>
                </CardActions>
              </>
            ) : (
              <div className="card-body">
                <Details
                  rows={[
                    ["Policy #", auto.policyNumber || "Policy number not set"],
                    ["Status", auto.status || "-"],
                    ["Coverage", auto.coverage || "-"],
                    ["Vehicles", autoVehicleLines.length ? autoVehicleLines.join("\n") : "-"],
                    ["Deductibles", auto.deductibles || "-"],
                    ["Discounts", auto.discounts || "-"],
                    ["Renewal Date", paidAutoPeriod?.expirationDate || auto.renewalDate || "-"],
                    ["Monthly Premium", formatCurrency(auto.monthlyPremium)],
                    ["Card State", display.state || "-"],
                    ["Company", "Apex Coverage"],
                    ["NAIC", auto.issuerNaic?.trim() || "17742"],
                    ["Policy Period", shownAutoEffective && shownAutoExpiration ? `${shownAutoEffective} to ${shownAutoExpiration}` : "-"],
                  ]}
                />
              </div>
            )}
          </section>

          {auto && profile.hasAuto && <InsuranceCardPanel policy={{ ...auto, ...(!auto.addressLine1 ? { addressLine1: display.addressLine1, addressLine2: display.addressLine2, city: display.city, state: display.state, zip: display.zip } : {}) }} paidPeriod={paidAutoPeriod} />}

          <section className="card">
            <div className="card-header card-header-with-actions">
              <div>
                <h2>Build Coverage</h2>
                {profile.builds.length > 1 && <label className="meta-text">Build record <select value={primaryBuild?.id} onChange={(event) => { setEditingBuildId(null); setSelectedBuildId(Number(event.target.value)); }}>{profile.builds.map((row) => <option key={row.id} value={row.id}>{vehicleLabel(row) || "Vehicle not listed"} · {row.status}</option>)}</select></label>}
                <p className="subtitle">Modified vehicle protection details and review notes.</p>
              </div>
              {primaryBuild && (
                <button className="btn-secondary" onClick={() => openBuildEditor(primaryBuild)}>
                  Edit Build Coverage
                </button>
              )}
            </div>
            {!primaryBuild ? (
              <div className="card-body empty-state">
                No build coverage record is attached to this customer.
              </div>
            ) : editingBuildId === primaryBuild.id ? (
              <>
                <div className="card-body form-grid">
                  <Select label="Status" value={buildForm.status} options={BUILD_STATUSES} onChange={(value) => setBuildForm((prev) => ({ ...prev, status: value }))} />
                  <Input label="Year" value={buildForm.year} onChange={(value) => setBuildForm((prev) => ({ ...prev, year: value }))} />
                  <Input label="Make" value={buildForm.make} onChange={(value) => setBuildForm((prev) => ({ ...prev, make: value }))} />
                  <Input label="Model" value={buildForm.model} onChange={(value) => setBuildForm((prev) => ({ ...prev, model: value }))} />
                  <Input label="VIN" value={buildForm.vin} onChange={(value) => setBuildForm((prev) => ({ ...prev, vin: value }))} />
                  <Input label="Current Mileage" value={buildForm.mileage} onChange={(value) => setBuildForm((prev) => ({ ...prev, mileage: value }))} />
                  <Input label="Annual Mileage" value={buildForm.annualMileage} onChange={(value) => setBuildForm((prev) => ({ ...prev, annualMileage: value }))} />
                  <BuildSelect options={BUILD_OPTIONS.titleStatus} label="Title Status" value={buildForm.titleStatus} onChange={(value) => setBuildForm((prev) => ({ ...prev, titleStatus: value }))} />
                  <BuildSelect options={BUILD_OPTIONS.vehicleUse} label="Vehicle Use" value={buildForm.vehicleUse} onChange={(value) => setBuildForm((prev) => ({ ...prev, vehicleUse: value }))} />
                  <Input label="Parts Value" value={buildForm.partsValue} onChange={(value) => setBuildForm((prev) => ({ ...prev, partsValue: value }))} />
                  <BuildSelect options={BUILD_OPTIONS.professionalInstallStatus} label="Install Status" value={buildForm.professionalInstallStatus} onChange={(value) => setBuildForm((prev) => ({ ...prev, professionalInstallStatus: value }))} />
                  <BuildDocuments value={buildForm.documentation} onChange={(value) => setBuildForm((prev) => ({ ...prev, documentation: value }))} />
                  <label className="field">
                    <span>Build Tier</span>
                    <select value={buildForm.buildTier} onChange={(event) => setBuildForm((prev) => ({ ...prev, buildTier: event.target.value }))}>
                      <option value="">Not set</option>
                      {BUILD_TIERS.map((tier) => <option key={tier} value={tier}>{BUILD_TIER_LABELS[tier]}</option>)}
                    </select>
                  </label>
                  <BuildSelect options={BUILD_OPTIONS.deductible} label="Deductible" value={buildForm.deductible} onChange={(value) => setBuildForm((prev) => ({ ...prev, deductible: value }))} />
                  <BuildSelect options={BUILD_OPTIONS.drivingHistory} label="Driving History" value={buildForm.drivingHistory} onChange={(value) => setBuildForm((prev) => ({ ...prev, drivingHistory: value }))} />
                  <BuildSelect options={BUILD_OPTIONS.claimHistory} label="Claim History" value={buildForm.claimHistory} onChange={(value) => setBuildForm((prev) => ({ ...prev, claimHistory: value }))} />
                  <Input label="Build Monthly Premium" inputMode="decimal" value={buildForm.monthlyPremium} onChange={(value) => setBuildForm((prev) => ({ ...prev, monthlyPremium: value }))} />
                  <p className="help">Saving this amount does not charge the customer or change an existing subscription.</p>
                  <Textarea label="Parts List" value={buildForm.partsList} onChange={(value) => setBuildForm((prev) => ({ ...prev, partsList: value }))} />
                  <Textarea label="Installer Info" value={buildForm.installerInfo} onChange={(value) => setBuildForm((prev) => ({ ...prev, installerInfo: value }))} />
                  <Textarea label="Discount Notes" value={buildForm.discountNotes} onChange={(value) => setBuildForm((prev) => ({ ...prev, discountNotes: value }))} />
                </div>
                <CardActions>
                  <button className="btn-secondary" onClick={() => setEditingBuildId(null)}>
                    Cancel
                  </button>
                  <button className="btn-primary" onClick={saveBuild} disabled={saving === `build-${primaryBuild.id}`}>
                    {saving === `build-${primaryBuild.id}` ? "Saving..." : "Save Build Coverage"}
                  </button>
                </CardActions>
              </>
            ) : (
              <div className="card-body">
                <Details
                  rows={[
                    ["Status", primaryBuild.status || "-"],
                    ["Vehicle", vehicleLabel(primaryBuild) || "-"],
                    ["VIN", primaryBuild.vin || "-"],
                    ["Mileage", primaryBuild.mileage || "-"],
                    ["Annual Mileage", primaryBuild.annualMileage || "-"],
                    ["Title Status", primaryBuild.titleStatus || "-"],
                    ["Vehicle Use", primaryBuild.vehicleUse || "-"],
                    ["Parts Value", primaryBuild.partsValue || "-"],
                    ["Install Status", primaryBuild.professionalInstallStatus || "-"],
                    ["Documentation", primaryBuild.documentation || "-"],
                    ["Build Tier", BUILD_TIER_LABELS[buildFormFromRecord(primaryBuild).buildTier] || "Not set"],
                    ["Deductible", primaryBuild.deductible || "-"],
                    ["Driving History", primaryBuild.drivingHistory || "-"],
                    ["Claim History", primaryBuild.claimHistory || "-"],
                    ["Monthly Premium", formatCurrency(buildFormFromRecord(primaryBuild).monthlyPremium)],
                    ["Parts List", primaryBuild.partsList || "-"],
                    ["Installer Info", primaryBuild.installerInfo || "-"],
                    ["Discount Notes", primaryBuild.discountNotes || "-"],
                  ]}
                />
              </div>
            )}
          </section>

          <section className="card" id="profile-billing">
            <div className="card-header">
              <h2>Billing &amp; Payments</h2>
              <p className="subtitle">Subscriptions, payment actions, and history.</p>
            </div>
            {!billingAuto && !showBuildBilling && <div className="card-body empty-state">No Auto or Build policy is available for billing.</div>}
            {confirmedAutoBilling?.combined && !showBuildBilling && (
              <div className="card-body"><BillingNotice>Auto and Build share one subscription. Open the matching Build record to review combined billing.</BillingNotice></div>
            )}
            {billingAuto && !confirmedAutoBilling?.combined && (
              <BillingPanel
                id="auto-billing-title"
                title="Auto Coverage billing"
                testMode={billingAuto.stripeMode?.trim().toLowerCase() === "test"}
                actions={<button type="button" className={billingSecondary} onClick={syncStripePayments} disabled={syncPaymentsLoading}>{syncPaymentsLoading ? "Syncing..." : "Sync payments"}</button>}
              >
                {confirmedAutoBilling?.sample && <BillingNotice>Sample only. Billing actions are disabled in this preview.</BillingNotice>}
                <BillingSummary rows={[
                  ["Status", <BillingStatus status={confirmedAutoBilling?.cancelAtPeriodEnd ? "Ends at period close"
                    : confirmedAutoBilling?.status || (confirmedAutoBilling?.needsReview ? "Needs review" : billingAuto.billingStatus)} />],
                  ["Monthly premium", billingAuto.monthlyPremium ? formatCurrency(billingAuto.monthlyPremium) : "Not set"],
                  ["Last invoice", billingAuto.lastInvoiceStatus ? <BillingStatus status={billingAuto.lastInvoiceStatus} /> : "Not available"],
                  ["Last payment", billingAuto.lastPaymentDate ? formatDateTime(billingAuto.lastPaymentDate) : "Not available"],
                ]} />
                <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <h4 className="font-semibold">Monthly billing</h4>
                    <button type="button" className={billingPrimary} onClick={startMonthlyBilling}
                      disabled={billingActionLoading || !confirmedAutoBilling || !!confirmedAutoBilling.subscriptionId || confirmedAutoBilling.needsReview || confirmedAutoBilling.canStart === false || !monthlyCheckoutAmount}
                      aria-describedby="monthly-checkout-detail">
                      Start Auto monthly billing
                    </button>
                    <p id="monthly-checkout-detail" className="text-slate-600">
                      {!confirmedAutoBilling ? (autoBillingError || "Checking Auto billing in Stripe...")
                        : confirmedAutoBilling.subscriptionId
                          ? (confirmedAutoBilling.cancelAtPeriodEnd ? "Auto billing ends at the close of the current billing period." : "This Auto plan already has monthly billing set up.")
                          : confirmedAutoBilling.canStart === false
                            ? (confirmedAutoBilling.needsReview ? "Verify the existing Stripe billing before taking a payment." : "Activate the Auto plan before starting monthly billing.")
                            : monthlyCheckoutAmount
                              ? `Charge today: ${monthlyCheckoutAmount} at checkout, then ${monthlyCheckoutAmount} per month.`
                              : "Save the monthly premium on the Auto policy before starting billing."}
                    </p>
                  </div>
                  <div className="space-y-2 sm:border-l sm:border-slate-200 sm:pl-4">
                    <h4 className="font-semibold">One-time payment</h4>
                    <button type="button" className={billingSecondary} onClick={chargeCustomerNow}
                      disabled={billingActionLoading || !confirmedAutoBilling || confirmedAutoBilling.sample || confirmedAutoBilling.needsReview || (confirmedAutoBilling.canStart === false && !confirmedAutoBilling.subscriptionId)}
                      aria-describedby="one-time-checkout-detail">
                      One-time Auto charge
                    </button>
                    <p id="one-time-checkout-detail" className="text-slate-600">
                      {!confirmedAutoBilling ? (autoBillingError ? "Auto billing must be available before taking a payment." : "Waiting for Auto billing status.")
                        : confirmedAutoBilling.needsReview ? "Verify the existing Stripe billing before taking a payment."
                          : confirmedAutoBilling.canStart === false && !confirmedAutoBilling.subscriptionId ? "Activate the Auto plan before taking a payment."
                            : "Charge a separate amount without starting or changing monthly billing."}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
                  <button type="button" className={billingSecondary} onClick={updateCard} disabled={billingActionLoading || confirmedAutoBilling?.sample || !(confirmedAutoBilling?.canUpdateCard ?? Boolean(billingAuto.stripeCustomerId))}>Update card on file</button>
                  {confirmedAutoBilling?.subscriptionId && confirmedAutoBilling.canCancel !== false && (
                    <button type="button" className={billingCancel} onClick={cancelSubscription} disabled={billingActionLoading || confirmedAutoBilling.sample || confirmedAutoBilling.cancelAtPeriodEnd}>{confirmedAutoBilling.cancelScope === "subscription" ? "Cancel subscription at period end" : "Cancel Auto at period end"}</button>
                  )}
                </div>
                <PaymentHistory rows={paymentHistoryRows} onViewReceipt={viewReceipt} />
                <details className="border-t border-slate-200 pt-3 text-slate-600">
                  <summary className="cursor-pointer font-medium">Stripe record details</summary>
                  <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                    <div><dt>Customer ID</dt><dd className="break-all font-mono">{billingAuto.stripeCustomerId || "Not available"}</dd></div>
                    <div><dt>Subscription ID</dt><dd className="break-all font-mono">{confirmedAutoBilling?.subscriptionId || "Not available"}</dd></div>
                  </dl>
                </details>
              </BillingPanel>
            )}
            {billingBuild && <BuildBillingPanel key={billingBuild.id} id={billingBuild.id} name={billingBuild.name} email={billingBuild.email} vin={billingBuild.vin} savedPremiumCents={storedBuildPremiumCents(billingBuild.buildMonthlyPremiumCents)} />}
          </section>

          <section className="card" id="profile-activity">
            <div className="card-header card-header-with-actions">
              <h2>Activity Log</h2>
              <button className="btn-secondary" onClick={addNote} disabled={saving === "note"}>
                Add Note
              </button>
            </div>
            <div className="card-body activity-log activity-log-scroll">
              {activityItems.length === 0 ? (
                <p className="meta-text">No activity has been recorded yet.</p>
              ) : (
                activityItems.map((item) => (
                  <article key={item.key} className="activity-item">
                    <div className="activity-meta">
                      <span>{item.createdAt}</span>
                      <span>{item.source}</span>
                    </div>
                    <p>{item.text}</p>
                  </article>
                ))
              )}
            </div>
          </section>
        </main>
      </div>

      <style>{`
        :root {
          --bg-page: #020817;
          --bg-card: #ffffff;
          --border-subtle: #dbe4f0;
          --text-main: #111827;
          --text-muted: #6b7280;
          --primary: #0b63ff;
          --accent: #2563eb;
          --radius-lg: 1rem;
          --shadow-soft: 0 20px 55px rgba(2, 8, 23, 0.22);
        }

        body {
          margin: 0;
          background:
            radial-gradient(circle at 14% 10%, rgba(37, 99, 235, 0.28), transparent 34rem),
            radial-gradient(circle at 88% 4%, rgba(220, 38, 38, 0.16), transparent 28rem),
            linear-gradient(135deg, #020817 0%, #071225 44%, #081a33 100%);
          color: var(--text-main);
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
            sans-serif;
        }

        .crm-page {
          max-width: 1200px;
          margin: 0 auto;
          padding: 2rem 1.5rem 3rem;
          position: relative;
        }

        .crm-header,
        .crm-header-left,
        .crm-header-right,
        .card-header-with-actions,
        .card-actions,
        .badge-row {
          display: flex;
          gap: 0.75rem;
          align-items: center;
          flex-wrap: wrap;
        }

        .crm-header {
          background:
            linear-gradient(105deg, rgba(2, 8, 23, 0.94), rgba(8, 26, 51, 0.9) 48%, rgba(37, 99, 235, 0.42)),
            url("/brand/apex-city-build.png");
          background-position: center;
          background-size: cover;
          border: 1px solid rgba(147, 197, 253, 0.18);
          border-radius: 1.5rem;
          box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
          justify-content: space-between;
          margin-bottom: 1rem;
          padding: 1.25rem;
        }

        .crm-header h1 {
          color: #fff;
          margin: 0;
          font-size: 2rem;
          line-height: 1;
        }

        .crm-header .meta-text {
          color: rgba(219, 234, 254, 0.82);
        }

        .crm-main {
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }

        .card {
          background: var(--bg-card);
          border: 1px solid var(--border-subtle);
          border-radius: var(--radius-lg);
          box-shadow: var(--shadow-soft);
          overflow: hidden;
        }

        .card-summary {
          background:
            linear-gradient(135deg, rgba(255, 255, 255, 0.99), rgba(239, 246, 255, 0.96));
          display: flex;
          justify-content: space-between;
          gap: 1rem;
          padding: 1.25rem;
        }

        .summary-right {
          text-align: right;
        }

        .card-header {
          background: linear-gradient(90deg, #f8fbff, #ffffff);
          padding: 0.9rem 1.25rem;
          border-bottom: 1px solid var(--border-subtle);
          justify-content: space-between;
        }

        .card-header h2,
        .card-header h3,
        .card-summary h2 {
          margin: 0;
        }

        .card-header h2 {
          font-size: 1rem;
        }

        .card-body {
          padding: 1rem 1.25rem;
        }

        .card-footer {
          padding: 0.75rem 1.25rem;
          border-top: 1px solid var(--border-subtle);
          display: flex;
          justify-content: flex-end;
          gap: 0.5rem;
        }

        .grid-two {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 1rem;
        }

        .form-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 0.75rem;
        }

        .field {
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
          font-size: 0.85rem;
        }

        .field label,
        .meta-text,
        .subtitle {
          color: var(--text-muted);
          font-size: 0.8rem;
        }

        .field input,
        .field select,
        .field textarea {
          border: 1px solid var(--border-subtle);
          border-radius: 0.5rem;
          padding: 0.45rem 0.55rem;
          font: inherit;
        }

        .field textarea {
          min-height: 5rem;
          resize: vertical;
        }

        .details-list {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 0.55rem;
          margin: 0;
        }

        .details-list div {
          display: grid;
          grid-template-columns: 150px minmax(0, 1fr);
          gap: 0.75rem;
        }

        .details-list dt {
          color: var(--text-muted);
          font-weight: 600;
        }

        .details-list dd {
          margin: 0;
          white-space: pre-wrap;
        }

        .contact-card .card-header {
          flex-wrap: wrap;
          row-gap: 0.5rem;
          padding-block: 0.65rem;
        }

        .contact-card .card-body {
          padding-block: 0.75rem;
        }

        .contact-card .details-list {
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 175px), 1fr));
          gap: 0.75rem 1.25rem;
        }

        .contact-card .details-list div {
          grid-template-columns: minmax(0, 1fr);
          gap: 0.1rem;
        }

        .contact-card .details-list dd {
          overflow-wrap: anywhere;
        }

        .activity-log-scroll {
          max-height: 360px;
          overflow: auto;
        }

        .crm-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 0.85rem;
        }

        .crm-table th,
        .crm-table td {
          border-bottom: 1px solid var(--border-subtle);
          padding: 0.55rem;
          text-align: left;
          white-space: nowrap;
        }

        .activity-item {
          border-bottom: 1px dashed var(--border-subtle);
          padding: 0.6rem 0;
        }

        .activity-meta {
          display: flex;
          gap: 0.5rem;
          color: var(--text-muted);
          font-size: 0.75rem;
          font-weight: 600;
        }

        .action-stack {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
        }

        .document-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.75rem;
          align-items: center;
        }

        .empty-state {
          color: var(--text-muted);
          font-size: 0.9rem;
        }

        .mono-text {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas,
            "Liberation Mono", "Courier New", monospace;
          font-size: 0.8rem;
          word-break: break-all;
        }

        .btn-primary,
        .btn-secondary,
        .btn-outline,
        .link-button {
          border-radius: 999px;
          cursor: pointer;
          font: inherit;
          font-size: 0.85rem;
          padding: 0.45rem 0.9rem;
        }

        .btn-primary:disabled,
        .btn-secondary:disabled,
        .btn-outline:disabled,
        .link-button:disabled {
          cursor: not-allowed;
          opacity: 0.6;
        }

        .btn-primary {
          background: var(--primary);
          border: 1px solid var(--primary);
          color: #fff;
          box-shadow: 0 12px 30px rgba(37, 99, 235, 0.22);
        }

        .btn-secondary,
        .btn-outline {
          background: #fff;
          border: 1px solid var(--border-subtle);
          color: var(--text-main);
        }

        .crm-header .btn-secondary {
          background: rgba(255, 255, 255, 0.1);
          border-color: rgba(255, 255, 255, 0.18);
          color: #fff;
        }

        .link-button {
          background: transparent;
          border: 0;
          color: var(--accent);
          padding: 0;
        }

        .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline):not(.crm-header-left button) {
          border-radius: 0.375rem;
          padding: 0.5rem 0.75rem;
          font-weight: 600;
          max-width: 100%;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.15);
          transition: filter 120ms ease, box-shadow 120ms ease, transform 120ms ease;
        }

        .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline):not(.crm-header-left button):enabled:hover {
          filter: brightness(0.88);
          box-shadow: 0 2px 5px rgba(15, 23, 42, 0.24);
        }

        .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline):not(.crm-header-left button):enabled:active {
          transform: translateY(1px);
          box-shadow: none;
        }

        .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline):not(.crm-header-left button):focus-visible {
          outline: 2px solid #2563eb;
          outline-offset: 2px;
        }

        .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline):not(.crm-header-left button):disabled {
          box-shadow: none;
          filter: none;
          transform: none;
        }

        @media (prefers-reduced-motion: reduce) {
          .crm-page button:is(.btn-primary, .btn-secondary, .btn-outline) { transition: none; }
        }

        .coverage-pill {
          border-radius: 999px;
          display: inline-flex;
          font-size: 0.75rem;
          font-weight: 700;
          padding: 0.18rem 0.6rem;
        }

        .coverage-active {
          background: #dbeafe;
          color: #1d4ed8;
        }

        .coverage-inactive {
          background: #e5e7eb;
          color: #374151;
        }

        .notice-error {
          background: #fee2e2;
          color: #991b1b;
        }

        .notice-success,
        .notice-warning,
        .notice-error {
          border-radius: 0.65rem;
          padding: 0.85rem 1rem;
        }

        .notice-success {
          background: #ecfdf5;
          color: #065f46;
        }

        .notice-warning {
          background: #fffbeb;
          color: #92400e;
        }

        @media (max-width: 900px) {
          .card-summary,
          .crm-header {
            flex-direction: column;
            align-items: flex-start;
          }

          .summary-right {
            text-align: left;
          }

          .grid-two {
            grid-template-columns: minmax(0, 1fr);
          }

          .details-list div {
            grid-template-columns: minmax(0, 1fr);
            gap: 0.1rem;
          }
        }
      `}</style>
    </>
  );
}

function ShellMessage({ children }: { children: React.ReactNode }) {
  return (
    <main className="apex-agent-shell">
      <div className="apex-agent-container max-w-5xl text-sm text-blue-100">
        {children}
      </div>
    </main>
  );
}

function CoverageBadge({ label, active }: { label: string; active: boolean }) {
  return (
    <span className={`coverage-pill ${active ? "coverage-active" : "coverage-inactive"}`}>
      {label}: {active ? "Active" : "Not Active"}
    </span>
  );
}

const POLICY_DEDUCTIBLES = ["$250", "$500", "$1,000", "$1,500", "$2,000"];
type PolicyDeductibleKind = "comp" | "collision";

function policyDeductible(value: string, kind: PolicyDeductibleKind) {
  const first = value.split(";", 1)[0];
  const match = first.match(kind === "comp"
    ? /\bcomp(?:rehensive)?\s*[:=-]?\s*\$?([0-9][0-9,]*)/i
    : /\bcoll(?:ision)?\s*[:=-]?\s*\$?([0-9][0-9,]*)/i);
  return match ? `$${Number(match[1].replace(/,/g, "")).toLocaleString("en-US")}` : "";
}

function policyDeductibleOptions(value: string, kind: PolicyDeductibleKind) {
  const old = policyDeductible(value, kind);
  return ["", ...POLICY_DEDUCTIBLES, ...(old && !POLICY_DEDUCTIBLES.includes(old) ? [old] : [])];
}

function updatePolicyDeductible(previous: string, kind: PolicyDeductibleKind, value: string) {
  const comp = kind === "comp" ? value : policyDeductible(previous, "comp");
  const collision = kind === "collision" ? value : policyDeductible(previous, "collision");
  const amount = (v: string) => v.replace(/[$,]/g, "") || "N/A";
  const [, ...otherVehicles] = previous.split(";");
  return [comp || collision ? `Comp ${amount(comp)} / Collision ${amount(collision)}` : "", ...otherVehicles].join(";");
}

function PolicyDiscounts({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = value.split(/[;,\n]+/).map((entry) => entry.trim()).filter(Boolean);
  const canonical = (entry: string) => AUTO_DISCOUNT_OPTIONS.find((option) => option.toLowerCase() === entry.toLowerCase()) || entry;
  const matching = [...new Set(selected.map(canonical))];
  const options = [...new Set([...AUTO_DISCOUNT_OPTIONS, ...matching])];
  return (
    <div className="field">
      <span>Discounts</span>
      <details>
        <summary className="cursor-pointer rounded-md border border-slate-300 px-3 py-2">{matching.length ? matching.join(", ") : "Select discounts"}</summary>
        <fieldset aria-label="Discounts" className="mt-2 space-y-2 rounded-md border border-slate-300 p-3">
          {options.map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input className="!w-auto" type="checkbox" checked={matching.includes(option)} onChange={(event) => onChange((event.target.checked ? [...matching, option] : matching.filter((item) => item !== option)).join(", "))} />
              {option}
            </label>
          ))}
        </fieldset>
      </details>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  inputMode?: "decimal";
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type={type} inputMode={inputMode} placeholder={placeholder} value={value || ""} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function BuildSelect({ label, value, options, onChange }: {
  label: string; value: string; options: [string, string][]; onChange: (value: string) => void;
}) {
  const known = options.find(([key, text]) => value === key || value.trim().toLowerCase() === text.toLowerCase());
  return (
    <label className="field">
      <span>{label}</span>
      <select value={known?.[0] || value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Not set</option>
        {value && !known && <option value={value}>Saved: {value}</option>}
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  );
}

function BuildDocuments({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = value.split(",").map((part) => part.trim()).filter(Boolean);
  const legacy = selected.filter((item) => !BUILD_DOCUMENTS.includes(item));
  return (
    <details className="field">
      <summary className="cursor-pointer">Documentation: {selected.length ? `${selected.length} selected` : "Not set"}</summary>
      <div className="mt-2 grid gap-2">
        {[...BUILD_DOCUMENTS, ...new Set(legacy)].map((item) => (
          <label key={item} className="flex items-center gap-2">
            <input type="checkbox" checked={selected.includes(item)} onChange={(event) => {
              const next = event.target.checked ? [...selected, item] : selected.filter((entry) => entry !== item);
              onChange(next.join(", "));
            }} />
            {BUILD_DOCUMENTS.includes(item) ? item : `Saved: ${item}`}
          </label>
        ))}
      </div>
    </details>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value || ""} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function Textarea({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <textarea value={value || ""} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Details({ rows }: { rows: Array<[string, string | undefined]> }) {
  return (
    <dl className="details-list">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value && String(value).trim() ? value : "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

function CardActions({ children }: { children: React.ReactNode }) {
  return <div className="card-footer">{children}</div>;
}

function PaymentHistory({
  rows,
  onViewReceipt,
}: {
  rows: UiPaymentRow[];
  onViewReceipt: (url?: string) => void;
}) {
  return <BillingHistory
    title="Auto payment history"
    headers={["Date", "Amount", "Method", "Status", "Receipt"]}
    rows={rows.map((row, index) => ({
      id: `${row.date}-${row.eventType}-${index}`,
      cells: [
        row.date,
        row.amount,
        row.method,
        <BillingStatus status={row.status} />,
        row.receiptUrl ? <button type="button" className="font-semibold text-blue-700 underline" onClick={() => onViewReceipt(row.receiptUrl)}>View receipt</button> : <span className="text-slate-500">Unavailable</span>,
      ],
    }))}
    empty="No Stripe payment history has been synced yet."
  />;
}
