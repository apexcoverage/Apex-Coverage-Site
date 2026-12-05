import { NextRequest, NextResponse } from "next/server";
import { getEmployeeSessionFromRequest } from "@/lib/internalAuth";
import { getPersistentRateConfig, savePersistentRateConfig, validRateConfig } from "@/lib/quotes/persistentRateConfig";
import { getDefaultRateConfig, withRateConfig } from "@/lib/quotes/rateConfigStore";
import { getStoredQuote } from "@/lib/quotes/persistentStore";
import { generateQuoteFromMatrix } from "@/lib/quotes/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function canManageRates(role: string) {
  return role === "MANAGER" || role === "ADMIN";
}

export async function GET(request: NextRequest) {
  const session = await getEmployeeSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Not signed in." },
      { status: 401 }
    );
  }

  try {
    return NextResponse.json({ ok: true, config: await getPersistentRateConfig(), defaults: canManageRates(session.user.role) ? getDefaultRateConfig() : undefined, canManage: canManageRates(session.user.role) });
  } catch {
    return NextResponse.json({ ok: false, error: "Rate matrix is temporarily unavailable." }, { status: 503 });
  }
}

export async function PUT(request: NextRequest) {
  const session = await getEmployeeSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Not signed in." },
      { status: 401 }
    );
  }

  if (!canManageRates(session.user.role)) {
    return NextResponse.json(
      { ok: false, error: "Manager or admin access is required." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  if (body?.publish !== true || typeof body.baseUpdatedAt !== "string") {
    return NextResponse.json({ ok: false, error: "Publish the reviewed draft from the rate editor." }, { status: 400 });
  }
  try {
    const config = await savePersistentRateConfig(body.config, session.user, false, body.baseUpdatedAt);
    return NextResponse.json({ ok: true, config });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Could not save rate matrix." }, { status: 400 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getEmployeeSessionFromRequest(request);
  if (!session || !canManageRates(session.user.role)) return NextResponse.json({ ok: false, error: "Manager or admin access is required." }, { status: session ? 403 : 401 });
  const body = await request.json().catch(() => null);
  if (!validRateConfig(body?.config) || !/^APX-\d{4}-\d+$/.test(String(body?.quoteId || ""))) {
    return NextResponse.json({ ok: false, error: "Enter a saved quote ID and a valid rate draft." }, { status: 400 });
  }
  try {
    const [quote, active] = await Promise.all([getStoredQuote(body.quoteId), getPersistentRateConfig()]);
    if (!quote) return NextResponse.json({ ok: false, error: "Saved quote not found." }, { status: 404 });
    const compare = (config: typeof active) => withRateConfig(config, () => generateQuoteFromMatrix(quote.quoteType, quote.input)).result;
    const before = compare(active);
    const after = compare(body.config);
    return NextResponse.json({ ok: true, before: { monthly: before.pricing.monthly_estimate, status: before.status }, after: { monthly: after.pricing.monthly_estimate, status: after.status } });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not preview this quote against the draft." }, { status: 503 });
  }
}
