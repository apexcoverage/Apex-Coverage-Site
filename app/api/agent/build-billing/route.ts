import { NextResponse } from "next/server";
import Stripe from "stripe";
import { agentBuildBillingTest, agentListLeads } from "@/lib/agentAppsScript";
import { isCoverageCustomer } from "@/lib/agentLifecycle";
import { buildBillingEmail, buildBillingTestEnabled, buildPremiumCents, buildSubscriptionCanRestart } from "@/lib/buildBillingTest";
import { BuildBillingError, findBuildSubscriptions, getSharedBillingTestCustomer, readBuildTestBilling, startBuildTestCheckout } from "@/lib/buildStripeBilling";
import { requireEmployeeApi } from "@/lib/internalAuth";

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

async function buildRecord(id: number, attrs: Record<string, unknown> = {}) {
  const result = await agentBuildBillingTest({ id, mode: "read", ...attrs });
  return result.record as TestBuildRecord;
}

function failed(reason: unknown) {
  if (reason instanceof BuildBillingError) return json({ ok: false, error: reason.message }, 409);
  if (reason instanceof Stripe.errors.StripeIdempotencyError) {
    return json({ ok: false, error: "A checkout was already started. Refresh before trying again." }, 409);
  }
  return json({ ok: false, error: "Build test billing could not be completed. Check the test Stripe and Apps Script configuration, then refresh." }, 503);
}

export async function GET(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  if (!buildBillingTestEnabled()) return json({ ok: false, error: "Build test billing is disabled." }, 404);
  const id = idOf(new URL(request.url).searchParams.get("buildId"));
  if (!id) return json({ ok: false, error: "Select a valid Build record." }, 400);

  try {
    const record = await buildRecord(id);
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    const state = record.key && record.customerId
      ? await readBuildTestBilling(stripe, record.customerId, record.key)
      : { status: null, pendingCancel: false, nextBillingAt: null, subscriptionPremiumCents: null, canStart: true, canCancel: false, invoices: [] };
    return json({
      ok: true, ...state,
      canStart: state.canStart && isCoverageCustomer("build", record),
      premiumCents: state.subscriptionPremiumCents ?? (Number(record.premiumCents) || null),
    });
  } catch (reason) {
    return failed(reason);
  }
}

export async function POST(request: Request) {
  const denied = await requireEmployeeApi(request);
  if (denied) return denied;
  if (!buildBillingTestEnabled()) return json({ ok: false, error: "Build test billing is disabled." }, 404);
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
    const record = await buildRecord(id);
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    const email = buildBillingEmail(body.email);
    const vin = typeof body.vin === "string" ? body.vin.trim().toUpperCase() : "";
    if (!email || !vin || record.email !== email || record.vin !== vin) {
      return json({ ok: false, error: "Reload the profile and verify the Build record email and VIN." }, 409);
    }
    if (body.action === "cancel") {
      if (!record.key || !record.customerId) throw new BuildBillingError("No Build subscription is on file.");
      const plans = (await findBuildSubscriptions(stripe, record.customerId, record.key)).filter((plan) => !buildSubscriptionCanRestart(plan.status));
      if (plans.length !== 1) throw new BuildBillingError("There is not exactly one current Build subscription. Check Stripe before canceling.");
      await stripe.subscriptions.update(plans[0].id, { cancel_at_period_end: true });
      return json({ ok: true });
    }

    const cents = buildPremiumCents(body.premium);
    if (!cents) return json({ ok: false, error: "Enter a valid Build monthly premium of at least $0.50." }, 400);
    if (!isCoverageCustomer("build", record)) return json({ ok: false, error: "Activate the Build plan before starting checkout." }, 409);
    const reserved = await buildRecord(id, { mode: "reserve", email, vin });
    const { rows: autos } = await agentListLeads();
    const linkedIds = (autos || []).filter((auto: { email?: string }) => buildBillingEmail(auto.email) === email)
      .map((auto: { stripeCustomerId?: string }) => String(auto.stripeCustomerId || "").trim());
    const customer = await getSharedBillingTestCustomer(stripe, email, [reserved.customerId, ...linkedIds]);
    const binding = { mode: "bind", email, vin, key: reserved.key, customerId: customer.id };
    await buildRecord(id, binding);
    const url = await startBuildTestCheckout(stripe, {
      key: reserved.key, customer: customer.id, cents, origin: new URL(request.url).origin,
      customerPath: "/agent/customers/build-" + id,
    });
    await buildRecord(id, { ...binding, premiumCents: cents });
    return json({ ok: true, url });
  } catch (reason) {
    return failed(reason);
  }
}
