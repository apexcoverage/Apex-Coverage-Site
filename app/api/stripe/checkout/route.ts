import { NextResponse } from "next/server";
import { requireEmployeeApi } from "@/lib/internalAuth";
import Stripe from "stripe";
import { billingPreviewMisconfigured, billingStripeId, buildBillingEmail, buildBillingTestEnabled, buildSubscriptionCanRestart } from "@/lib/buildBillingTest";
import { AutoBillingLookupError, findAutoTestBilling, findLatestAutoTestCheckout } from "@/lib/autoStripeBillingTest";
import { AUTO_BILLING_TAG, checkLegacyCheckout, getLiveStripeCustomer, LiveBillingError, liveBuildBillingEnabled, livePlanState, liveStripeOutsideProduction } from "@/lib/liveBuildBilling";
import { isCoverageCustomer } from "@/lib/agentLifecycle";
import { BuildBillingError, getSharedBillingTestCustomer } from "@/lib/buildStripeBilling";
import {
  agentListLeads,
  agentLiveBillingRecords,
  agentUpdateLead,
  getStripeModeFromSecretKey,
  requireBillingPreviewSheet,
} from "@/lib/agentAppsScript";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_SUCCESS_URL = process.env.STRIPE_SUCCESS_URL;
const STRIPE_CANCEL_URL = process.env.STRIPE_CANCEL_URL;

function mustGetStripe() {
  if (!STRIPE_SECRET_KEY) {
    throw new Error("Missing STRIPE_SECRET_KEY");
  }

  return new Stripe(STRIPE_SECRET_KEY, { apiVersion: "2025-06-30.basil" });
}

function normalizeOptionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseAmountToCents(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;

  const raw = String(value).replace(/[$,\s]/g, "");
  const parsed = Number(raw);

  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  return Math.round(parsed * 100);
}

function formatAmountForLog(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function normalizeChargeType(
  mode: "subscription" | "payment",
  chargeType: unknown
) {
  const raw = String(chargeType || "").trim().toLowerCase();

  if (mode === "subscription") {
    if (raw === "subscription_setup" || raw === "subscription_start") {
      return "subscription_setup";
    }
    return "subscription_setup";
  }

  if (raw === "manual_one_time") return "manual_one_time";
  if (raw === "first_payment" || raw === "initial_payment") {
    return "first_payment";
  }

  return "first_payment";
}

async function getOrCreateStripeCustomer(params: {
  stripe: Stripe;
  stripeCustomerId?: string;
  email?: string;
  name?: string;
  phone?: string;
  leadId: number;
}) {
  const { stripe, stripeCustomerId, email, name, phone, leadId } = params;

  if (stripeCustomerId) {
    try {
      const existing = await stripe.customers.retrieve(stripeCustomerId);

      if (!("deleted" in existing) || existing.deleted !== true) {
        const updated = await stripe.customers.update(stripeCustomerId, {
          email: email || undefined,
          name: name || undefined,
          phone: phone || undefined,
          metadata: {
            ...(existing.metadata || {}),
            leadId: String(leadId),
          },
        });

        return updated;
      }
    } catch (err) {
      console.warn(
        "[/api/stripe/checkout] Failed to reuse stripeCustomerId, creating new customer instead:",
        stripeCustomerId,
        err
      );
    }
  }

  return stripe.customers.create({
    email: email || undefined,
    name: name || undefined,
    phone: phone || undefined,
    metadata: {
      leadId: String(leadId),
    },
  });
}

export async function POST(req: Request) {
  const denied = await requireEmployeeApi(req);
  if (denied) return denied;
  if (billingPreviewMisconfigured()) {
    return NextResponse.json({ ok: false, error: "Billing Preview requires a Stripe test key and cannot run in Production." }, { status: 503 });
  }
  if (liveStripeOutsideProduction()) return NextResponse.json({ ok: false, error: "Live checkout is available only on the production site." }, { status: 403 });
  try {
    await requireBillingPreviewSheet();
    const stripe = mustGetStripe();
    const stripeMode = getStripeModeFromSecretKey(STRIPE_SECRET_KEY!);

    const body = await req.json().catch(() => ({}));
    const {
      id,
      email,
      name,
      phone,
      stripeCustomerId,
      mode,
      amount,
      monthlyPremium,
      currency,
      description,
      chargeType,
    } = body || {};

    if (!id) {
      return NextResponse.json(
        { ok: false, error: "Missing id" },
        { status: 400 }
      );
    }

    const leadId = Number(id);
    if (!Number.isFinite(leadId) || leadId < 2) {
      return NextResponse.json(
        { ok: false, error: "Invalid id" },
        { status: 400 }
      );
    }

    const checkoutMode: "subscription" | "payment" =
      mode === "payment" ? "payment" : "subscription";

    const normalizedCurrency = normalizeOptionalString(currency) || "usd";
    const normalizedChargeType = normalizeChargeType(checkoutMode, chargeType);

    const origin =
      req.headers.get("origin") ||
      (req.headers.get("host") ? `https://${req.headers.get("host")}` : "");

    const billingTest = buildBillingTestEnabled();
    const live = liveBuildBillingEnabled();
    const successUrl =
      (!billingTest && STRIPE_SUCCESS_URL) ||
      (origin ? `${origin}/agent/customers/${leadId}?paid=1` : "");

    const cancelUrl =
      (!billingTest && STRIPE_CANCEL_URL) ||
      (origin ? `${origin}/agent/customers/${leadId}?canceled=1` : "");

    let sharedTestCustomer: Stripe.Customer | undefined;
    let previousAutoCheckout: Stripe.Checkout.Session | undefined;
    if (live) {
      const state = await livePlanState(stripe, await agentLiveBillingRecords(), "auto", leadId);
      if (!isCoverageCustomer("auto", state.record) || normalizeOptionalString(email)?.toLowerCase() !== state.email) {
        throw new LiveBillingError("Select an active Auto record and verify its email before billing.");
      }
      if (state.combined) throw new LiveBillingError("Existing combined billing is unchanged. No new Auto checkout was started.");
      if (state.needsReview) throw new LiveBillingError("An older Auto record has no verified Stripe customer. Review existing billing before taking another payment.");
      if (checkoutMode === "payment" && normalizedChargeType !== "manual_one_time") {
        throw new LiveBillingError("Use Auto monthly checkout for the first payment, or choose a separate one-time charge.");
      }
      const cents = checkoutMode === "subscription" ? parseAmountToCents(monthlyPremium) : (typeof amount === "number" ? amount : parseAmountToCents(amount));
      if (!cents || !Number.isFinite(cents) || cents < 50) throw new LiveBillingError("Enter a valid Auto amount before opening checkout.");
      if (checkoutMode === "subscription" && cents !== parseAmountToCents(state.record.monthlyPremium)) {
        throw new LiveBillingError("The saved Auto premium changed. Refresh and confirm the amount before opening checkout.");
      }
      if (checkoutMode === "subscription" && state.current) throw new LiveBillingError("Auto monthly billing is already set up. No new checkout was started.");
      sharedTestCustomer = state.customer || await getLiveStripeCustomer(stripe, state.email, state.group, true);
      if (!sharedTestCustomer) throw new LiveBillingError("The Stripe customer could not be verified.");
      if (checkoutMode === "subscription") {
        await checkLegacyCheckout(stripe, sharedTestCustomer.id);
        previousAutoCheckout = await findLatestAutoTestCheckout(stripe, sharedTestCustomer.id, leadId, true);
        if (previousAutoCheckout?.status === "open") {
          if (previousAutoCheckout.url && previousAutoCheckout.amount_total === cents && previousAutoCheckout.currency === normalizedCurrency) {
            return NextResponse.json({ ok: true, url: previousAutoCheckout.url, stripeCustomerId: sharedTestCustomer.id });
          }
          throw new LiveBillingError("An Auto checkout is already open. Complete it or let it expire before changing the amount.");
        }
        if (previousAutoCheckout?.status === "complete" &&
            !state.own.some((plan) => plan.id === billingStripeId(previousAutoCheckout?.subscription) && buildSubscriptionCanRestart(plan.status))) {
          throw new LiveBillingError("A previous Auto checkout completed. Refresh the subscription status before continuing.");
        }
      }
    }
    if (billingTest) {
      const { rows } = await agentListLeads();
      const savedAuto = rows.find((row: { id: number }) => Number(row.id) === leadId);
      if (!savedAuto) throw new BuildBillingError("The Auto record could not be verified.");
      const savedEmail = buildBillingEmail(savedAuto.email);
      if (!savedEmail && checkoutMode === "subscription") {
        throw new AutoBillingLookupError("Save a valid email on the Auto record before opening test checkout.");
      }
      if (savedEmail) {
        if (buildBillingEmail(email) !== savedEmail) throw new BuildBillingError("Reload the profile to confirm the Auto customer email.");
        const customer = await getSharedBillingTestCustomer(stripe, savedEmail, [String(savedAuto.stripeCustomerId || "")]);
        if (checkoutMode === "subscription") {
          const cents = parseAmountToCents(monthlyPremium);
          if (!cents || cents < 50) throw new AutoBillingLookupError("Save a valid Auto monthly premium before opening checkout.");
          const state = await findAutoTestBilling(stripe, { ...savedAuto, id: leadId, stripeCustomerId: customer.id });
          if (state.current) throw new AutoBillingLookupError("Auto monthly billing already exists. No new checkout was started.");
          previousAutoCheckout = await findLatestAutoTestCheckout(stripe, customer.id, leadId);
          if (previousAutoCheckout?.status === "open") {
            if (!previousAutoCheckout.url || previousAutoCheckout.amount_total !== cents || previousAutoCheckout.currency !== normalizedCurrency) {
              throw new AutoBillingLookupError("An Auto checkout is already open. Complete it or let it expire before starting another.");
            }
            return NextResponse.json({ ok: true, url: previousAutoCheckout.url, stripeCustomerId: customer.id });
          }
          if (previousAutoCheckout?.status === "complete") {
            const previousPlan = state.subscriptions.find((plan) => plan.id === billingStripeId(previousAutoCheckout?.subscription));
            if (!previousPlan || !buildSubscriptionCanRestart(previousPlan.status)) {
              throw new AutoBillingLookupError("The previous Auto checkout has completed. Refresh the subscription status before continuing.");
            }
          }
        }
        sharedTestCustomer = await stripe.customers.update(customer.id, { metadata: { leadId: String(leadId) } });
      }
    }

    const customer = sharedTestCustomer || await getOrCreateStripeCustomer({
      stripe,
      stripeCustomerId: normalizeOptionalString(stripeCustomerId),
      email: normalizeOptionalString(email),
      name: normalizeOptionalString(name),
      phone: normalizeOptionalString(phone),
      leadId,
    });

    await agentUpdateLead(leadId, {
      stripeCustomerId: customer.id,
      stripeMode,
      billingStatus: "initiated",
    });

    let session: Stripe.Checkout.Session;

    if (checkoutMode === "subscription") {
      const monthlyPremiumCents = parseAmountToCents(monthlyPremium);

      if (!monthlyPremiumCents || monthlyPremiumCents < 50) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Missing or invalid monthlyPremium. Add the customer's Monthly Premium before starting billing.",
          },
          { status: 400 }
        );
      }

      session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customer.id,
        client_reference_id: String(leadId),
        line_items: [
          {
            price_data: {
              currency: normalizedCurrency,
              product_data: {
                name: description || "Apex Coverage Monthly Billing",
              },
              recurring: {
                interval: "month",
              },
              unit_amount: monthlyPremiumCents,
            },
            quantity: 1,
          },
        ],
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
          leadId: String(leadId),
          monthlyPremium: String(monthlyPremium || ""),
          chargeType: normalizedChargeType,
          ...(live ? { [AUTO_BILLING_TAG]: "1" } : {}),
        },
        subscription_data: {
          metadata: {
            leadId: String(leadId),
            monthlyPremium: String(monthlyPremium || ""),
            chargeType: normalizedChargeType,
            ...(live ? { [AUTO_BILLING_TAG]: "1" } : {}),
          },
        },
      }, billingTest || live ? { idempotencyKey: `apex-auto-${live ? "live" : "preview"}:${leadId}:${customer.id}:${previousAutoCheckout?.id || "first"}` } : undefined);

      await agentUpdateLead(leadId, {
        activityNote: `Started monthly billing checkout (${formatAmountForLog(
          monthlyPremiumCents
        )})`,
      });
    } else {
      let oneTimeAmountCents: number | null = null;

      if (typeof amount === "number" && Number.isFinite(amount)) {
        oneTimeAmountCents = Math.round(amount);
      } else {
        oneTimeAmountCents = parseAmountToCents(amount);
      }

      if (!oneTimeAmountCents || oneTimeAmountCents < 50) {
        return NextResponse.json(
          {
            ok: false,
            error: "Missing/invalid amount for payment mode",
          },
          { status: 400 }
        );
      }

      const isManualOneTime = normalizedChargeType === "manual_one_time";

      session = await stripe.checkout.sessions.create({
        mode: "payment",
        customer: customer.id,
        client_reference_id: String(leadId),
        line_items: [
          {
            price_data: {
              currency: normalizedCurrency,
              product_data: {
                name:
                  description ||
                  (isManualOneTime
                    ? "Apex Coverage One-Time Charge"
                    : "Apex Coverage Initial Payment"),
              },
              unit_amount: oneTimeAmountCents,
            },
            quantity: 1,
          },
        ],
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
          leadId: String(leadId),
          chargeType: normalizedChargeType,
        },
        payment_intent_data: {
          metadata: {
            leadId: String(leadId),
            chargeType: normalizedChargeType,
          },
        },
      });

      await agentUpdateLead(leadId, {
        activityNote: isManualOneTime
          ? `Started one-time charge checkout (${formatAmountForLog(
              oneTimeAmountCents
            )})`
          : `Started first payment checkout (${formatAmountForLog(
              oneTimeAmountCents
            )})`,
      });
    }

    return NextResponse.json({
      ok: true,
      url: session.url,
      stripeCustomerId: customer.id,
    });
  } catch (err: any) {
    if (err instanceof AutoBillingLookupError || err instanceof LiveBillingError || err instanceof Stripe.errors.StripeIdempotencyError) {
      return NextResponse.json({ ok: false, error: err instanceof Stripe.errors.StripeIdempotencyError ? "An Auto checkout is already being opened. Refresh before trying again." : err.message }, { status: 409 });
    }
    console.error("[/api/stripe/checkout] Error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Unexpected error" },
      { status: 500 }
    );
  }
}
