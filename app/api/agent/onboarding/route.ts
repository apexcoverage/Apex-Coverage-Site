import { NextResponse } from "next/server";
import { getStoredQuote } from "@/lib/quotes/persistentStore";
import { requireEmployeeApi } from "@/lib/internalAuth";
import { agentReviewPreview } from "@/lib/agentPreview";
import { canReopenCoverage, coverageStage, sameContact } from "@/lib/agentLifecycle";
import { autoPolicyNumber, cleanSetupDetails, setupMissingInformation } from "@/lib/agentOnboarding";
import { agentListBuildReviews, agentListLeads, agentUpdateBuildReview, agentUpdateLead } from "@/lib/agentAppsScript";

export const runtime = "nodejs";

type Row = Record<string, unknown> & { id: number; email?: string; phone?: string; status?: string };

function parseSelection(kind: unknown, id: unknown): { kind: "auto" | "build"; id: number } | null {
  const rowId = Number(id);
  return (kind === "auto" || kind === "build") && Number.isInteger(rowId) && rowId >= 2
    ? { kind, id: rowId } : null;
}

async function findSetup(kind: "auto" | "build", id: number) {
  const [autoResult, buildResult] = await Promise.all([agentListLeads(), agentListBuildReviews()]);
  const autos = (autoResult.rows || []) as Row[];
  const builds = (buildResult.rows || []) as Row[];
  const source = (kind === "auto" ? autos : builds).find((row) => Number(row.id) === id);
  if (!source) return null;
  const linkedAutos = autos.filter((row) => sameContact(row, source));
  const linkedBuilds = builds.filter((row) => sameContact(row, source));
  if (kind === "auto" && !linkedAutos.some((row) => row.id === id)) linkedAutos.push(source);
  if (kind === "build" && !linkedBuilds.some((row) => row.id === id)) linkedBuilds.push(source);
  return { source, autos: linkedAutos, builds: linkedBuilds };
}

export async function GET(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const selection = parseSelection(url.searchParams.get("kind"), url.searchParams.get("id"));
  if (!selection) return NextResponse.json({ ok: false, error: "Select a valid customer setup." }, { status: 400 });
  try {
    const setup = await findSetup(selection.kind, selection.id);
    if (!setup) return NextResponse.json({ ok: false, error: "Request not found." }, { status: 404 });
    return NextResponse.json({ ok: true, ...setup });
  } catch {
    return NextResponse.json({ ok: false, error: "Customer setup is temporarily unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  const selection = parseSelection(body.kind, body.id);
  if (!selection) return NextResponse.json({ ok: false, error: "Select a valid pipeline request." }, { status: 400 });
  const action = body.action || "begin";
  if (!["begin", "reopen", "save", "activate"].includes(action)) {
    return NextResponse.json({ ok: false, error: "Unknown setup action." }, { status: 400 });
  }
  if (agentReviewPreview() && action !== "reopen") {
    return NextResponse.json({ ok: false, error: "You can reopen sample coverage here, but other setup actions are disabled in this preview." }, { status: 403 });
  }
  try {
    const setup = await findSetup(selection.kind, selection.id);
    if (!setup) return NextResponse.json({ ok: false, error: "Request not found." }, { status: 404 });
    if (action === "reopen") {
      if (!canReopenCoverage(setup.source.status)) {
        return NextResponse.json({ ok: false, error: "Only inactive or canceled coverage can be reopened for setup." }, { status: 409 });
      }
      const update = selection.kind === "auto" ? agentUpdateLead : agentUpdateBuildReview;
      await update(selection.id, {
        status: "Onboarding",
        activityNote: "Inactive coverage reopened for customer setup; coverage and billing not restarted",
      });
      return NextResponse.json({ ok: true, path: "/agent/onboarding/" + selection.kind + "-" + selection.id });
    }
    if (coverageStage(selection.kind, setup.source.status) === "closed") {
      return NextResponse.json({ ok: false, error: "Reopen this request before starting customer setup." }, { status: 409 });
    }
    if (action === "begin") {
      const stage = coverageStage(selection.kind, setup.source.status);
      if (stage === "active") return NextResponse.json({ ok: false, error: "This product is already active." }, { status: 409 });
      const patch: Record<string, unknown> = { status: "Onboarding", activityNote: "Customer setup started" };
      if (typeof body.quoteId === "string" && body.quoteId) {
        const quote = await getStoredQuote(body.quoteId);
        const expectedType = selection.kind === "auto" ? "AUTO_INSURANCE" : "MODIFIED_VEHICLE_PROTECTION";
        if (!quote || quote.status !== "APPROVED" || quote.quoteType !== expectedType ||
            quote.result.workflow?.lead?.kind !== selection.kind || quote.result.workflow.lead.id !== selection.id ||
            !sameContact(setup.source, quote.customer)) {
          return NextResponse.json({ ok: false, error: "Use an approved quote linked to this exact request." }, { status: 409 });
        }
        const fields = ["year", "make", "model"] as const;
        const mismatch = fields.some((field) => {
          const current = String(setup.source[field] || "").trim().toLowerCase();
          return current && current !== quote.vehicle[field].trim().toLowerCase();
        });
        if (mismatch) return NextResponse.json({ ok: false, error: "The quoted vehicle does not match the selected request. Update the request first." }, { status: 409 });
        Object.assign(patch, { year: quote.vehicle.year, make: quote.vehicle.make, model: quote.vehicle.model, activityNote: "Customer setup started with approved quote " + quote.quoteId });
        if (selection.kind === "auto") {
          patch.coverage = quote.result.coverage.type;
        } else {
          patch.tierInterest = quote.result.coverage.tier;
          patch.deductible = quote.result.coverage.deductible;
          if ("modifications" in quote.input) patch.partsValue = quote.input.modifications.partsValue;
        }
      }
      if (stage === "pipeline" || body.quoteId) await (selection.kind === "auto" ? agentUpdateLead : agentUpdateBuildReview)(selection.id, patch);
      return NextResponse.json({ ok: true, path: "/agent/onboarding/" + selection.kind + "-" + selection.id });
    }

    const details = cleanSetupDetails(body.details);
    if (action === "activate") {
      const missing = setupMissingInformation(details);
      if (missing.length) return NextResponse.json({ ok: false, error: "Complete the required customer and vehicle details.", missing }, { status: 400 });
      if (body.confirmed !== true) return NextResponse.json({ ok: false, error: "Confirm that Apex's binding requirements have been met before activation." }, { status: 400 });
    }
    const shared = {
      name: details.name, email: details.email, phone: details.phone,
      addressLine1: details.addressLine1, addressLine2: details.addressLine2,
      city: details.city, state: details.state, zip: details.zip,
    };
    const auto = selection.kind === "auto" && coverageStage("auto", setup.source.status) === "onboarding" ? setup.source : undefined;
    const build = selection.kind === "build" && coverageStage("build", setup.source.status) === "onboarding" ? setup.source : undefined;
    if (!auto && !build) {
      return NextResponse.json({ ok: false, error: "No product is currently in customer setup." }, { status: 409 });
    }
    if (auto) {
      const cardVehicle = { year: details.year, make: details.make, model: details.model, vin: details.vin };
      let cardVehicles: Array<Record<string, string>> = [];
      try { const parsed = JSON.parse(String(auto.cardVehicles || "")); if (Array.isArray(parsed)) cardVehicles = parsed; } catch { /* No saved card vehicles yet. */ }
      const matchedVehicle = cardVehicles.findIndex((vehicle) => vehicle && ((cardVehicle.vin && vehicle.vin === cardVehicle.vin) || (
        vehicle.year === String(auto.year || "") && vehicle.make === String(auto.make || "") && vehicle.model === String(auto.model || "")
      )));
      if (matchedVehicle >= 0) cardVehicles[matchedVehicle] = { ...cardVehicles[matchedVehicle], ...cardVehicle };
      else if (!cardVehicles.length) cardVehicles = [cardVehicle];
      else return NextResponse.json({ ok: false, error: "The selected vehicle does not match the saved auto schedule. Review the VIN and existing vehicle details before saving." }, { status: 409 });
      const patch: Record<string, unknown> = {
        ...shared, year: details.year, make: details.make, model: details.model,
        coverage: details.coverage, monthlyPremium: details.monthlyPremium,
        cardVehicles: JSON.stringify(cardVehicles),
        activityNote: action === "activate" ? "Auto coverage activated after agent confirmation" : "Auto customer setup saved",
      };
      if (action === "activate") {
        patch.status = "Won";
        patch.billingTrack = "separate";
        patch.policyNumber = String(auto.policyNumber || "") || autoPolicyNumber(Number(auto.id));
        patch.policyState = details.state;
      }
      await agentUpdateLead(Number(auto.id), patch);
    }
    if (build) {
      const patch: Record<string, unknown> = {
        ...shared, year: details.year, make: details.make, model: details.model, vin: details.vin,
        tierInterest: details.tierInterest, partsValue: details.partsValue, deductible: details.deductible,
        activityNote: action === "activate" ? "Build protection activated after agent confirmation" : "Build customer setup saved",
      };
      if (action === "activate") {
        patch.status = "Active";
        patch.billingTrack = "separate";
      }
      await agentUpdateBuildReview(Number(build.id), patch);
    }
    return NextResponse.json({ ok: true, activated: action === "activate", path: action === "activate" ? "/agent/customers/" + selection.kind + "-" + selection.id : undefined });
  } catch {
    return NextResponse.json({ ok: false, error: "Customer setup could not be saved. Refresh to check whether any changes were applied." }, { status: 503 });
  }
}
