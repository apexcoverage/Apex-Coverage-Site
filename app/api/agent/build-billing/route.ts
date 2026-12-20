import { NextResponse } from "next/server";
import Stripe from "stripe";
import { agentBuildBillingLive, agentBuildBillingTest, agentListLeads, agentLiveBillingRecords } from "@/lib/agentAppsScript";
import { isCoverageCustomer } from "@/lib/agentLifecycle";
import { assertNoAmbiguousBuildTestSubscription, buildOneTimeTestEnabled, readBuildOneTimeTestHistory, startBuildOneTimeTestCheckout, verifiedBuildOneTimeRecords } from "@/lib/buildOneTimeTest";
import { buildBillingEmail, buildBillingTestEnabled, buildPremiumCents, storedBuildPremiumCents, buildSubscriptionCanRestart } from "@/lib/buildBillingTest";
import { BuildBillingError, findBuildSubscriptions, getSharedBillingTestCustomer, readBuildInvoiceHistory, readBuildTestBilling, startBuildTestCheckout } from "@/lib/buildStripeBilling";
import { requireEmployeeApi } from "@/lib/internalAuth";
import { liveCancelScope, checkLegacyCheckout, getLiveStripeCustomer, LiveBillingError, liveBuildBillingEnabled, livePlanState } from "@/lib/liveBuildBilling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TestBuildRecord = {
  id: number; email: string; vin: string; status: string; key: string;
  customerId: string; premiumCents: string;
};

const json = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: { "Cache-Control": "no-store" },
});
const idOf = (value: unknown) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id >= 2 ? id : null;
};

async function buildRecord(id: number, live: boolean, attrs: Record<string, unknown> = {}) {
  const result = await (live ? agentBuildBillingLive : agentBuildBillingTest)({ id, mode: "read", ...attrs });
  return result.record as TestBuildRecord;
}

function failed(reason: unknown) {
  if (reason instanceof BuildBillingError || reason instanceof LiveBillingError) return json({ ok: false, error: reason.message }, 409);
  if (reason instanceof Stripe.errors.StripeIdempotencyError) {
    return json({ ok: false, error: "A checkout was already started. Refresh before trying again." }, 409);
  }
  return json({ ok: false, error: "Build billing could not be completed. Refresh the billing panel before trying again." }, 503);
}

export async function GET(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  const id = idOf(new URL(request.url).searchParams.get("buildId"));
  if (!id) return json({ ok: false, error: "Select a valid Build record." }, 400);
  const live = liveBuildBillingEnabled();
  if (!live && !buildBillingTestEnabled()) return json({ ok: false, error: "Build billing is disabled." }, 404);

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    let needsReview = false;
    let canUpdateCard = false;
    let verifiedCancelScope: ReturnType<typeof liveCancelScope>;
    if (live) {
      const selected = await livePlanState(stripe, await agentLiveBillingRecords(), "build", id);
      needsReview = selected.needsReview;
      canUpdateCard = Boolean(selected.customer);
      verifiedCancelScope = liveCancelScope("build", selected);
      if (selected.legacy && selected.current) {
        return json({ ok: true, ...await readBuildInvoiceHistory(stripe, [selected.current]), live: true,
          canStart: false, canCancel: Boolean(verifiedCancelScope), cancelScope: verifiedCancelScope, canOneTime: false, canUpdateCard, legacy: selected.combined ? "combined" : "build",
          premiumCents: selected.current.items.data.length === 1 ? selected.current.items.data[0]?.price.unit_amount : null });
      }
    }
    const record = await buildRecord(id, live);
    const state = record.key && record.customerId
      ? await readBuildTestBilling(stripe, record.customerId, record.key, live)
      : { status: null, pendingCancel: false, nextBillingAt: null, subscriptionPremiumCents: null, canStart: true, canCancel: false, subscriptionId: undefined, invoices: [] };
    let canOneTime = false;
    let oneTimeReason = "One-time Build checkout is available only in the dedicated Stripe test environment.";
    let oneTimePayments: Awaited<ReturnType<typeof readBuildOneTimeTestHistory>> = [];
    if (!live && buildOneTimeTestEnabled()) {
      try {
        verifiedBuildOneTimeRecords(await agentLiveBillingRecords(), id, record.email, record.vin);
        canOneTime = true;
        oneTimeReason = "";
      } catch (error) {
        oneTimeReason = error instanceof BuildBillingError ? error.message : "The separate Build record could not be verified.";
      }
      if (record.customerId && record.key) {
        try {
          oneTimePayments = await readBuildOneTimeTestHistory(stripe, record.customerId, record.key, id);
        } catch {
          canOneTime = false;
          oneTimeReason = "The one-time payment history could not be verified. Refresh before opening checkout.";
        }
      }
    }
    return json({
      ok: true, ...state, live, canOneTime, oneTimeReason, oneTimePayments, canUpdateCard,
      canCancel: state.canCancel && (!live || !!verifiedCancelScope),
      cancelScope: verifiedCancelScope || (live ? undefined : "build"),
      canStart: state.canStart && !needsReview && isCoverageCustomer("build", record),
      needsReview,
      premiumCents: state.canStart ? storedBuildPremiumCents(record.premiumCents) : state.subscriptionPremiumCents,
    });
  } catch (reason) {
    return failed(reason);
  }
}

export async function POST(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  const live = liveBuildBillingEnabled();
  if (!live && !buildBillingTestEnabled()) return json({ ok: false, error: "Build billing is disabled." }, 404);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ ok: false, error: "Invalid Build billing request format." }, 415);
  }
  if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) {
    return json({ ok: false, error: "Open the agent dashboard to manage Build billing." }, 403);
  }
  const body = await request.json().catch(() => null);
  const id = idOf(body?.buildId);
  if (!id || !["checkout", "cancel", "one_time"].includes(body?.action)) {
    return json({ ok: false, error: "Select a valid Build record and action." }, 400);
  }
  const oneTime = body.action === "one_time";
  if (oneTime && (live || !buildOneTimeTestEnabled())) {
    return json({ ok: false, error: "One-time Build checkout is available only in the dedicated Stripe test environment." }, 403);
  }
  if (oneTime && (typeof body.amountCents !== "number" || storedBuildPremiumCents(body.amountCents) === null)) {
    return json({ ok: false, error: "Enter a valid one-time Build amount of at least $0.50." }, 400);
  }

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    if (live && body.action === "cancel") {
      const selected = await livePlanState(stripe, await agentLiveBillingRecords(), "build", id);
      const scope = liveCancelScope("build", selected);
      if (!scope || !selected.current || body.subscriptionId !== selected.current.id || body.cancelScope !== scope) {
        throw new BuildBillingError("The subscription could not be verified or its billing changed. Refresh before canceling.");
      }
      await stripe.subscriptions.update(selected.current.id, { cancel_at_period_end: true });
      return json({ ok: true });
    }
    const record = await buildRecord(id, live);
    const email = buildBillingEmail(body.email);
    const vin = typeof body.vin === "string" ? body.vin.trim().toUpperCase() : "";
    if (!email || !vin || record.email !== email || record.vin !== vin) {
      return json({ ok: false, error: "Reload the profile and verify the Build record email and VIN." }, 409);
    }
    if (oneTime) {
      const scope = verifiedBuildOneTimeRecords(await agentLiveBillingRecords(), id, email, vin);
      const linkedIds = [record.customerId, ...scope.autos.map((auto) => String(auto.stripeCustomerId || "").trim())];
      const customer = await getSharedBillingTestCustomer(stripe, email, linkedIds);
      await assertNoAmbiguousBuildTestSubscription(stripe, customer.id, record.key, scope.autos[0]?.id);
      const reserved = await buildRecord(id, false, { mode: "reserve", email, vin });
      await buildRecord(id, false, { mode: "bind", email, vin, key: reserved.key, customerId: customer.id });
      const testUrl = await startBuildOneTimeTestCheckout(stripe, {
        key: reserved.key, id, customer: customer.id, cents: body.amountCents,
        origin: new URL(request.url).origin, autoId: scope.autos[0]?.id,
      });
      return json({ ok: true, url: testUrl });
    }
    const liveState = live ? await livePlanState(stripe, await agentLiveBillingRecords(), "build", id) : undefined;
    if (liveState?.legacy) throw new BuildBillingError("This Build plan is already on the customer's existing subscription. No changes were made.");
    if (body.action === "cancel") {
      if (!record.key || !record.customerId) throw new BuildBillingError("No Build subscription is on file.");
      const plans = (await findBuildSubscriptions(stripe, record.customerId, record.key, live)).filter((plan) => !buildSubscriptionCanRestart(plan.status));
      if (plans.length !== 1 || body.subscriptionId !== plans[0].id) {
        throw new BuildBillingError("The current Build subscription changed or could not be verified. Refresh before canceling.");
      }
      await stripe.subscriptions.update(plans[0].id, { cancel_at_period_end: true });
      return json({ ok: true });
    }

    const savedCents = storedBuildPremiumCents(record.premiumCents);
    // Keep the existing explicit-amount checkout available for records without a saved premium.
    const cents = savedCents ?? buildPremiumCents(body.premium);
    if (cents === null || (savedCents !== null && body.expectedPremiumCents !== savedCents)) {
      return json({ ok: false, error: "Enter a valid monthly premium or refresh the saved premium. No payment was started." }, 409);
    }
    if (!isCoverageCustomer("build", record)) return json({ ok: false, error: "Activate the Build plan before starting checkout." }, 409);
    let customerId: string;
    if (liveState) {
      if (liveState.needsReview) throw new BuildBillingError("An older Build record has no verified Stripe customer. Review existing billing before taking another payment.");
      if (liveState.current) throw new BuildBillingError("Build monthly billing is already set up. No new checkout was started.");
      const customer = liveState.customer || await getLiveStripeCustomer(stripe, liveState.email, liveState.group, true);
      if (!customer) throw new BuildBillingError("The Stripe customer could not be verified.");
      await checkLegacyCheckout(stripe, customer.id);
      customerId = customer.id;
    } else {
      const { rows: autos } = await agentListLeads();
      const linkedIds = (autos || []).filter((auto: { email?: string }) => buildBillingEmail(auto.email) === email)
        .map((auto: { stripeCustomerId?: string }) => String(auto.stripeCustomerId || "").trim());
      customerId = (await getSharedBillingTestCustomer(stripe, email, [record.customerId, ...linkedIds])).id;
    }
    const reserved = await buildRecord(id, live, { mode: "reserve", email, vin });
    const binding = { mode: "bind", email, vin, key: reserved.key, customerId };
    await buildRecord(id, live, binding);
    const url = await startBuildTestCheckout(stripe, {
      key: reserved.key, customer: customerId, cents, origin: new URL(request.url).origin, live,
      customerPath: "/agent/customers/build-" + id,
    });
    if (savedCents === null) await buildRecord(id, live, { ...binding, premiumCents: cents });
    return json({ ok: true, url });
  } catch (reason) {
    return failed(reason);
  }
}
