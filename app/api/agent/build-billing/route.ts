import { NextResponse } from "next/server";
import Stripe from "stripe";
import { agentBuildBillingLive, agentBuildBillingTest, agentListLeads } from "@/lib/agentAppsScript";
import { AutoBillingLookupError, findAutoTestBilling } from "@/lib/autoStripeBillingTest";
import { isCoverageCustomer } from "@/lib/agentLifecycle";
import { buildBillingEmail, buildBillingTestEnabled, buildPremiumCents, buildSubscriptionCanRestart } from "@/lib/buildBillingTest";
import { BuildBillingError, findBuildSubscriptions, getSharedBillingTestCustomer, readBuildTestBilling, startBuildTestCheckout } from "@/lib/buildStripeBilling";
import { getEmployeeSessionFromRequest, requireEmployeeApi } from "@/lib/internalAuth";
import { getBuildPilot, liveBuildBillingEnabled, matchesBuildPilot, pilotCheckoutEnabled } from "@/lib/liveBuildBilling";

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
  if (reason instanceof BuildBillingError || reason instanceof AutoBillingLookupError) return json({ ok: false, error: reason.message }, 409);
  if (reason instanceof Stripe.errors.StripeIdempotencyError) {
    return json({ ok: false, error: "A checkout was already started. Refresh before trying again." }, 409);
  }
  return json({ ok: false, error: "Build billing could not be completed. Refresh the billing panel before trying again." }, 503);
}

export async function GET(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  const live = liveBuildBillingEnabled();
  if (!live && !buildBillingTestEnabled()) return json({ ok: false, error: "Build billing is disabled." }, 404);
  const id = idOf(new URL(request.url).searchParams.get("buildId"));
  if (!id) return json({ ok: false, error: "Select a valid Build record." }, 400);

  try {
    const record = await buildRecord(id, live);
    const pilot = live ? getBuildPilot() : null;
    const approved = matchesBuildPilot(pilot, record);
    if (live && !approved && !(record.key && record.customerId)) return json({ ok: false, error: "This Build plan is not enrolled." }, 404);
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    const state = record.key && record.customerId
      ? await readBuildTestBilling(stripe, record.customerId, record.key, live)
      : { status: null, pendingCancel: false, nextBillingAt: null, subscriptionPremiumCents: null, canStart: true, canCancel: false, invoices: [] };
    return json({
      ok: true, ...state, live,
      canStart: state.canStart && isCoverageCustomer("build", record) && (!live || (approved && pilotCheckoutEnabled())),
      premiumCents: state.subscriptionPremiumCents ?? (live && approved ? pilot?.cents : (Number(record.premiumCents) || null)) ?? null,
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
  if (!id || !["checkout", "cancel"].includes(body?.action)) {
    return json({ ok: false, error: "Select a valid Build record and action." }, 400);
  }

  try {
    if (live) {
      const session = await getEmployeeSessionFromRequest(request);
      if (session?.user.role !== "ADMIN" && session?.user.role !== "MANAGER") {
        return json({ ok: false, error: "A manager or admin must manage live Build pilot billing." }, 403);
      }
    }
    const record = await buildRecord(id, live);
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    const email = buildBillingEmail(body.email);
    const vin = typeof body.vin === "string" ? body.vin.trim().toUpperCase() : "";
    if (!email || !vin || record.email !== email || record.vin !== vin) {
      return json({ ok: false, error: "Reload the profile and verify the Build record email and VIN." }, 409);
    }
    if (body.action === "cancel") {
      if (!record.key || !record.customerId) throw new BuildBillingError("No Build subscription is on file.");
      if (live) {
        const customer = await stripe.customers.retrieve(record.customerId);
        if (customer.deleted || !customer.livemode || buildBillingEmail(customer.email) !== email) {
          throw new BuildBillingError("The live Stripe customer does not match this Build record.");
        }
      }
      const plans = (await findBuildSubscriptions(stripe, record.customerId, record.key, live)).filter((plan) => !buildSubscriptionCanRestart(plan.status));
      if (plans.length !== 1) throw new BuildBillingError("There is not exactly one current Build subscription. Check Stripe before canceling.");
      await stripe.subscriptions.update(plans[0].id, { cancel_at_period_end: true });
      return json({ ok: true });
    }

    const cents = buildPremiumCents(body.premium);
    if (!cents) return json({ ok: false, error: "Enter a valid Build monthly premium of at least $0.50." }, 400);
    if (!isCoverageCustomer("build", record)) return json({ ok: false, error: "Activate the Build plan before starting checkout." }, 409);
    const pilot = live ? getBuildPilot() : null;
    if (live && (!pilot || !pilotCheckoutEnabled() || !matchesBuildPilot(pilot, record) || cents !== pilot.cents)) {
      return json({ ok: false, error: "This Build plan and amount have not been enabled for the live pilot." }, 403);
    }
    const { rows: autos } = await agentListLeads();
    const linkedIds = (autos || []).filter((auto: { email?: string }) => buildBillingEmail(auto.email) === email)
      .map((auto: { stripeCustomerId?: string }) => String(auto.stripeCustomerId || "").trim());
    let customerId: string;
    if (live && pilot) {
      const matching = (autos || []).filter((auto: { email?: string; stripeCustomerId?: string; status?: string }) =>
        isCoverageCustomer("auto", auto) && buildBillingEmail(auto.email) === email && auto.stripeCustomerId === pilot.stripeCustomerId);
      if (matching.length !== 1 || linkedIds.some((linked: string) => linked && linked !== pilot.stripeCustomerId)) {
        throw new BuildBillingError("The pilot requires one verified, existing Auto billing record for this Stripe customer.");
      }
      const auto = matching[0];
      const { current } = await findAutoTestBilling(stripe, { ...auto, id: Number(auto.id) }, true);
      if (current?.status !== "active" || current.cancel_at_period_end || auto.stripeSubscriptionId !== current.id) {
        throw new BuildBillingError("Verify that the linked live Auto subscription is active and its ID is saved on the Auto record before starting the pilot.");
      }
      customerId = pilot.stripeCustomerId;
    } else {
      customerId = (await getSharedBillingTestCustomer(stripe, email, [record.customerId, ...linkedIds])).id;
    }
    const reserved = await buildRecord(id, live, { mode: "reserve", email, vin });
    const binding = { mode: "bind", email, vin, key: reserved.key, customerId };
    await buildRecord(id, live, binding);
    const url = await startBuildTestCheckout(stripe, {
      key: reserved.key, customer: customerId, cents, origin: new URL(request.url).origin, live,
      customerPath: "/agent/customers/build-" + id,
    });
    await buildRecord(id, live, { ...binding, premiumCents: cents });
    return json({ ok: true, url });
  } catch (reason) {
    return failed(reason);
  }
}
