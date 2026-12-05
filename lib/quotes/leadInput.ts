import { EMPTY_AUTO_VEHICLE } from "./options";
import type { AutoInsuranceQuoteInput, ModifiedVehicleProtectionQuoteInput } from "./types";

export type QuoteLead = { kind: "auto" | "build"; id: number };

export function parseQuoteLead(value: unknown): QuoteLead | undefined {
  const match = /^(auto|build)-(\d+)$/.exec(typeof value === "string" ? value : "");
  const id = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(id) || id < 2) return;
  return { kind: match[1] as QuoteLead["kind"], id };
}

function common(row: Record<string, string>) {
  const dob = String(row.dob || "").trim();
  const parsed = new Date(dob);
  return {
    customerName: row.name || "", customerEmail: row.email || "", customerPhone: row.phone || "",
    zip: row.zip || "", dob: dob && Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : "",
  };
}

const title = { clean: "Clean", rebuilt: "Rebuilt", salvage: "Salvage", unknown: "Unknown" } as Record<string, string>;

export function autoLeadInput(base: AutoInsuranceQuoteInput, row: Record<string, string>): AutoInsuranceQuoteInput {
  return {
    ...base, ...common(row),
    vehicles: [{
      ...EMPTY_AUTO_VEHICLE, year: row.year || "", make: row.make || "", model: row.model || "",
      titleStatus: title[String(row.titleStatus || "").toLowerCase()] || "Unknown",
    }],
  };
}

export function buildLeadInput(base: ModifiedVehicleProtectionQuoteInput, row: Record<string, string>): ModifiedVehicleProtectionQuoteInput {
  const mileage = { "under-5000": "Under 5,000", "5000-10000": "5,000-10,000", "10001-15000": "10,001-15,000", "over-15000": "Over 15,000" } as Record<string, string>;
  return {
    ...base, ...common(row), drivingHistory: row.drivingHistory || "", claimHistory: row.claimHistory || "",
    annualMileage: mileage[row.annualMileage] || "",
    vehicle: {
      ...base.vehicle, year: row.year || "", make: row.make || "", model: row.model || "",
      vehicleMileage: row.mileage || "", titleStatus: title[String(row.titleStatus || "").toLowerCase()] || "",
    },
    modifications: {
      ...base.modifications, partsList: row.partsList || "",
      partsValue: /^\$?\d[\d,]*(?:\.\d{1,2})?$/.test(row.partsValue || "") ? row.partsValue : "",
    },
    notes: row.partsValue && !/^\$?\d[\d,]*(?:\.\d{1,2})?$/.test(row.partsValue) ? "Intake parts value range: " + row.partsValue : base.notes,
    underwriting: { ...base.underwriting, vinAvailable: row.vin ? "Yes" : base.underwriting.vinAvailable },
  };
}
