import { NextResponse } from "next/server";
import Stripe from "stripe";
import { agentListLeads, agentLiveBillingRecords, agentReadAutoBillingLead, requireBillingPreviewSheet } from "@/lib/agentAppsScript";
import { AutoBillingLookupError, findAutoTestBilling } from "@/lib/autoStripeBillingTest";
import { buildBillingTestEnabled } from "@/lib/buildBillingTest";
import { requireEmployeeApi } from "@/lib/internalAuth";
import { LiveBillingError, liveBuildBillingEnabled, liveCancelScope, livePlanState } from "@/lib/liveBuildBilling";
import { agentReviewPreview } from "@/lib/agentPreview";
import { isCoverageCustomer } from "@/lib/agentLifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await requireEmployeeApi(req);
  if (denied) return denied;
  const id = Number(new URL(req.url).searchParams.get("leadId"));
  if (!Number.isSafeInteger(id) || id < 2) return NextResponse.json({ ok: false, error: "Select a valid Auto record." }, { status: 400 });
  if (agentReviewPreview()) {
    const { rows } = await agentListLeads();
    const sample = rows?.find((row: { id: number }) => row.id === id);
    if (!sample || !isCoverageCustomer("auto", sample)) return NextResponse.json({ ok: false, error: "Active Auto sample not found." }, { status: 404 });
    return NextResponse.json({ ok: true, sample: true, leadId: id, subscriptionId: "sample-auto-" + id, status: "active", cancelAtPeriodEnd: false, canStart: false, combined: id === 10 }, { headers: { "Cache-Control": "no-store" } });
  }
  const live = liveBuildBillingEnabled();
  if (!live && !buildBillingTestEnabled()) return NextResponse.json({ ok: false, error: "Auto billing is unavailable in this deployment." }, { status: 404 });
  try {
    await requireBillingPreviewSheet();
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    if (live) {
      const state = await livePlanState(stripe, await agentLiveBillingRecords(), "auto", id);
      return NextResponse.json({ ok: true, leadId: id, subscriptionId: state.current?.id || "",
        status: state.current?.status || state.own[0]?.status || "",
        cancelAtPeriodEnd: Boolean(state.current?.cancel_at_period_end), combined: state.combined,
        canStart: !state.current && !state.needsReview && isCoverageCustomer("auto", state.record),
        needsReview: state.needsReview,
        canUpdateCard: Boolean(state.customer),
        cancelScope: liveCancelScope("auto", state), canCancel: Boolean(liveCancelScope("auto", state)),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    const lead = await agentReadAutoBillingLead(id);
    if (!lead) return NextResponse.json({ ok: false, error: "Auto record not found." }, { status: 404 });
    const state = await findAutoTestBilling(stripe, lead);
    return NextResponse.json({
      ok: true, leadId: id, subscriptionId: state.current?.id || "",
      status: state.current?.status || state.subscriptions[0]?.status || "",
      cancelAtPeriodEnd: Boolean(state.current?.cancel_at_period_end),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({
      ok: false, error: err instanceof AutoBillingLookupError || err instanceof LiveBillingError ? err.message : "Auto subscription status could not be verified. Refresh before opening checkout.",
    }, { status: err instanceof AutoBillingLookupError || err instanceof LiveBillingError ? 409 : 503 });
  }
}
