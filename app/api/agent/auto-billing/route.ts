import { NextResponse } from "next/server";
import Stripe from "stripe";
import { agentReadAutoBillingLead, requireBillingPreviewSheet } from "@/lib/agentAppsScript";
import { AutoBillingLookupError, findAutoTestBilling } from "@/lib/autoStripeBillingTest";
import { buildBillingTestEnabled } from "@/lib/buildBillingTest";
import { requireEmployeeApi } from "@/lib/internalAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await requireEmployeeApi(req);
  if (denied) return denied;
  if (!buildBillingTestEnabled()) return NextResponse.json({ ok: false, error: "Auto billing preview is disabled." }, { status: 404 });
  const id = Number(new URL(req.url).searchParams.get("leadId"));
  if (!Number.isSafeInteger(id) || id < 2) return NextResponse.json({ ok: false, error: "Select a valid Auto record." }, { status: 400 });
  try {
    await requireBillingPreviewSheet();
    const lead = await agentReadAutoBillingLead(id);
    if (!lead) return NextResponse.json({ ok: false, error: "Auto record not found." }, { status: 404 });
    const state = await findAutoTestBilling(new Stripe(process.env.STRIPE_SECRET_KEY!), lead);
    return NextResponse.json({
      ok: true, leadId: id, subscriptionId: state.current?.id || "",
      status: state.current?.status || state.subscriptions[0]?.status || "",
      cancelAtPeriodEnd: Boolean(state.current?.cancel_at_period_end),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({
      ok: false, error: err instanceof AutoBillingLookupError ? err.message : "Auto subscription status could not be verified. Refresh before opening checkout.",
    }, { status: err instanceof AutoBillingLookupError ? 409 : 503 });
  }
}
