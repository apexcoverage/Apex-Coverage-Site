import { NextResponse } from "next/server";
import Stripe from "stripe";
import { billingInvoiceSubscriptionId, billingStripeId, buildBillingTestEnabled, isBuildBillingEvent, isTestStripeKey } from "@/lib/buildBillingTest";
import { autoDraftPaidAt } from "@/lib/autoDraftPayment";
import { ownsAutoTestSubscription } from "@/lib/autoStripeBillingTest";
import { AUTO_BILLING_TAG, liveAutoLeadForStripeEvent, liveBuildBillingEnabled, liveLegacyBelongsInBuild, liveStripeOutsideProduction } from "@/lib/liveBuildBilling";
import {
  agentUpdateLead,
  agentRecordAutoDraftPayment,
  agentLiveBillingRecords,
  getStripeModeFromSecretKey,
  requireBillingPreviewSheet,
} from "@/lib/agentAppsScript";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

const AGENT_URL =
  process.env.APPSCRIPT_AGENT_WEBHOOK_URL ||
  process.env.APPSCRIPT_WEBHOOK_URL;

const AGENT_SECRET =
  process.env.AGENT_BACKEND_SECRET ||
  process.env.AGENT_SECRET;

function mustGetStripe() {
  if (!STRIPE_SECRET_KEY) {
    throw new Error("Missing STRIPE_SECRET_KEY");
  }

  return new Stripe(STRIPE_SECRET_KEY, { apiVersion: "2025-06-30.basil" });
}

function parseLeadId(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatAmountFromCents(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  return (cents / 100).toFixed(2);
}

function formatAmountForActivity(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function getChargeType(obj: any): string {
  return String(obj?.metadata?.chargeType || "").trim().toLowerCase();
}

async function appendPaymentHistory(entry: {
  leadId: number;
  customerName?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  stripeInvoiceId?: string;
  stripePaymentIntentId?: string;
  amount?: string;
  currency?: string;
  method?: string;
  status?: string;
  receiptUrl?: string;
  eventType?: string;
}) {
  if (!AGENT_URL || !AGENT_SECRET) {
    console.warn(
      "[/api/stripe/webhook] Missing Apps Script env vars for payment history append"
    );
    return;
  }

  const payload = {
    action: "appendpaymenthistory",
    secret: AGENT_SECRET,
    ...entry,
  };

  const res = await fetch(AGENT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  let data: any = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Bad JSON from Apps Script (appendpaymenthistory): " + text);
  }

  if (!res.ok || !data?.ok) {
    throw new Error(
      data?.error || text || res.statusText || "Payment history append failed"
    );
  }
}

async function getLeadIdFromCustomer(
  stripe: Stripe,
  customerId: string | null | undefined
): Promise<number | null> {
  if (!customerId) return null;

  try {
    const customer = await stripe.customers.retrieve(customerId);

    if ("deleted" in customer && customer.deleted) {
      return null;
    }

    return parseLeadId(customer.metadata?.leadId);
  } catch (err) {
    console.warn(
      "[/api/stripe/webhook] Failed to resolve leadId from customer:",
      customerId,
      err
    );
    return null;
  }
}

async function getLeadIdFromSubscription(
  stripe: Stripe,
  subscriptionId: string | null | undefined
): Promise<number | null> {
  if (!subscriptionId) return null;

  try {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    return parseLeadId(sub.metadata?.leadId);
  } catch (err) {
    console.warn(
      "[/api/stripe/webhook] Failed to resolve leadId from subscription:",
      subscriptionId,
      err
    );
    return null;
  }
}

async function resolveLeadId(
  stripe: Stripe,
  obj: any
): Promise<number | null> {
  const fromMetadata = parseLeadId(obj?.metadata?.leadId);
  if (fromMetadata) return fromMetadata;

  const fromClientRef = parseLeadId(obj?.client_reference_id);
  if (fromClientRef) return fromClientRef;

  const customerId =
    typeof obj?.customer === "string" ? obj.customer : null;

  const fromCustomer = await getLeadIdFromCustomer(stripe, customerId);
  if (fromCustomer) return fromCustomer;

  const subscriptionId =
    typeof obj?.subscription === "string"
      ? obj.subscription
      : typeof obj?.id === "string" && obj?.object === "subscription"
      ? obj.id
      : null;

  const fromSubscription = await getLeadIdFromSubscription(
    stripe,
    subscriptionId
  );
  if (fromSubscription) return fromSubscription;

  return null;
}

async function resolveInvoiceBilling(stripe: Stripe, invoice: Stripe.Invoice, billingTest: boolean, live: boolean) {
  const legacy = invoice as Stripe.Invoice & { subscription?: string };
  const subscriptionId = billingTest || live ? billingInvoiceSubscriptionId(invoice) : (typeof legacy.subscription === "string" ? legacy.subscription : "");
  if ((billingTest || live) && subscriptionId) {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    if (live && sub.metadata?.[AUTO_BILLING_TAG]) {
      const leadId = liveAutoLeadForStripeEvent(await agentLiveBillingRecords(), billingStripeId(invoice.customer), sub.id, sub.metadata);
      if (!leadId) throw new Error("A live Auto invoice could not be linked to its Stripe customer and plan.");
      return { leadId, subscriptionId, pendingCancel: sub.cancel_at_period_end };
    }
    if (!billingTest) return { leadId: await resolveLeadId(stripe, invoice), subscriptionId, pendingCancel: sub.cancel_at_period_end };
    const id = parseLeadId(sub.metadata.leadId);
    // A shared Stripe customer is not proof that an invoice belongs to this Auto plan.
    return {
      leadId: id && ownsAutoTestSubscription(sub, id, billingStripeId(invoice.customer)) ? id : null,
      subscriptionId,
      pendingCancel: sub.cancel_at_period_end,
    };
  }
  return { leadId: await resolveLeadId(stripe, invoice), subscriptionId, pendingCancel: false };
}

export async function POST(req: Request) {
  try {
    if (liveStripeOutsideProduction()) return NextResponse.json({ ok: false, error: "Live payments are handled only by the production site." }, { status: 403 });
    if (!STRIPE_WEBHOOK_SECRET) {
      return NextResponse.json(
        { ok: false, error: "Missing STRIPE_WEBHOOK_SECRET" },
        { status: 500 }
      );
    }

    const stripe = mustGetStripe();
    const stripeMode = getStripeModeFromSecretKey(STRIPE_SECRET_KEY!);

    const sig = req.headers.get("stripe-signature");
    if (!sig) {
      return NextResponse.json(
        { ok: false, error: "Missing stripe-signature header" },
        { status: 400 }
      );
    }

    const rawBody = await req.text();

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        rawBody,
        sig,
        STRIPE_WEBHOOK_SECRET
      );
    } catch (err: any) {
      console.error(
        "[/api/stripe/webhook] Signature verify failed:",
        err?.message
      );
      return NextResponse.json(
        { ok: false, error: "Webhook signature verification failed" },
        { status: 400 }
      );
    }

    const live = event.livemode && liveBuildBillingEnabled();
    // Build invoices belong to their plan, not the shared customer's Auto lead.
    if ((live || (!event.livemode && isTestStripeKey(STRIPE_SECRET_KEY))) && await isBuildBillingEvent(stripe, event)) {
      return NextResponse.json({ received: true });
    }
    // This is separate from invoice.paid, which also includes manually marked invoices.
    if (event.type === "invoice.payment_succeeded") {
      if (process.env.APEX_AUTO_DRAFT_PAYMENT_DATES !== "1") return NextResponse.json({ received: true });
      const invoice = event.data.object;
      const subscriptionId = billingInvoiceSubscriptionId(invoice);
      const customerId = billingStripeId(invoice.customer);
      if (!subscriptionId || !customerId || !invoice.id ||
          (invoice.billing_reason !== "subscription_create" && invoice.billing_reason !== "subscription_cycle")) {
        return NextResponse.json({ received: true });
      }
      if (!event.livemode) {
        if (!buildBillingTestEnabled()) return NextResponse.json({ received: true });
        await requireBillingPreviewSheet();
      }
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const paidAt = autoDraftPaidAt(invoice, subscription);
      if (paidAt) {
        const result = await agentRecordAutoDraftPayment({ customerId, subscriptionId, paidAt });
        if (result.unlinked && subscription.metadata?.[AUTO_BILLING_TAG] &&
            invoice.billing_reason === "subscription_create") {
          // Checkout completion can link the exact row after this first event arrives.
          return NextResponse.json({ error: "Waiting for the Auto subscription link." }, { status: 503 });
        }
      }
      return NextResponse.json({ received: true });
    }

    if (live) {
      const isLegacySubscriptionEvent = async () => {
        switch (event.type) {
          case "checkout.session.completed":
            return event.data.object.mode === "subscription" && !event.data.object.metadata?.[AUTO_BILLING_TAG];
          case "customer.subscription.updated":
          case "customer.subscription.deleted":
            return !event.data.object.metadata?.[AUTO_BILLING_TAG];
          case "invoice.paid":
          case "invoice.payment_failed": {
            const invoice = event.data.object;
            const subscriptionId = billingInvoiceSubscriptionId(invoice);
            if (!subscriptionId || invoice.parent?.subscription_details?.metadata?.[AUTO_BILLING_TAG]) return false;
            return !(await stripe.subscriptions.retrieve(subscriptionId)).metadata?.[AUTO_BILLING_TAG];
          }
          default:
            return false;
        }
      };
      if (await isLegacySubscriptionEvent()) {
        const object = event.data.object as { customer?: unknown };
        if (await liveLegacyBelongsInBuild(stripe, await agentLiveBillingRecords(), billingStripeId(object.customer))) {
          return NextResponse.json({ received: true });
        }
      }
    }
    if (!event.livemode) await requireBillingPreviewSheet();
    const billingTest = !event.livemode && buildBillingTestEnabled();

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const taggedAuto = live && session.mode === "subscription" && session.metadata?.[AUTO_BILLING_TAG];
        const leadId = taggedAuto
          ? liveAutoLeadForStripeEvent(await agentLiveBillingRecords(), billingStripeId(session.customer), billingStripeId(session.subscription), session.metadata)
          : await resolveLeadId(stripe, session);
        if (taggedAuto && !leadId) throw new Error("A live Auto checkout could not be linked to its record.");
        const chargeType = getChargeType(session);

        if (leadId) {
          const patch: Record<string, any> = {
            stripeMode,
            stripeCustomerId:
              typeof session.customer === "string" ? session.customer : undefined,
          };

          if (session.mode === "subscription") {
            const subscriptionId = billingTest ? billingStripeId(session.subscription) : (typeof session.subscription === "string" ? session.subscription : "");
            if (subscriptionId) patch.stripeSubscriptionId = subscriptionId;
            patch.billingStatus = "active";
            patch.activityNote = "Monthly billing checkout completed";
          } else {
            patch.billingStatus = "paid";
            patch.activityNote =
              chargeType === "manual_one_time"
                ? "One-time charge checkout completed"
                : "First payment checkout completed";
          }

          await agentUpdateLead(leadId, patch);

          if (session.mode === "payment") {
            await appendPaymentHistory({
              leadId,
              customerName:
                typeof session.customer_details?.name === "string"
                  ? session.customer_details.name
                  : "",
              stripeCustomerId:
                typeof session.customer === "string" ? session.customer : "",
              stripeSubscriptionId: "",
              stripeInvoiceId: "",
              stripePaymentIntentId:
                typeof session.payment_intent === "string"
                  ? session.payment_intent
                  : "",
              amount: formatAmountFromCents(session.amount_total ?? null),
              currency: session.currency || "usd",
              method:
                chargeType === "manual_one_time"
                  ? "One-Time Charge"
                  : "Initial Payment",
              status:
                session.payment_status ||
                (session.status === "complete" ? "paid" : session.status || ""),
              receiptUrl: "",
              eventType: chargeType || event.type,
            });
          }
        } else {
          console.warn(
            "[/api/stripe/webhook] checkout.session.completed had no resolvable leadId",
            {
              sessionId: session.id,
              customer: session.customer,
              subscription: session.subscription,
              client_reference_id: session.client_reference_id,
              metadata: session.metadata,
            }
          );
        }
        break;
      }

      case "invoice.paid": {
        const invoice = event.data.object as Stripe.Invoice;
        const { leadId, subscriptionId, pendingCancel } = await resolveInvoiceBilling(stripe, invoice, billingTest, live);
        const chargeType = getChargeType(invoice);

        if (leadId) {
          const amountText = formatAmountFromCents(invoice.amount_paid);
          const amountLabel = formatAmountForActivity(invoice.amount_paid);
          const isSubscriptionInvoice = !!subscriptionId;

          let activityNote = "";

          if (chargeType === "manual_one_time") {
            activityNote = `One-time charge succeeded${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          } else if (isSubscriptionInvoice) {
            activityNote = `Subscription payment succeeded${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          } else {
            activityNote = `Payment succeeded${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          }

          await agentUpdateLead(leadId, {
            stripeMode,
            stripeCustomerId:
              typeof invoice.customer === "string" ? invoice.customer : undefined,
            stripeSubscriptionId: subscriptionId || undefined,
            lastInvoiceStatus: invoice.status || "paid",
            lastPaymentDate: new Date(
              ((invoice.status_transitions?.paid_at as number | null) ||
                Math.floor(Date.now() / 1000)) * 1000
            ).toISOString(),
            billingStatus: pendingCancel ? "canceling" : isSubscriptionInvoice ? "active" : "paid",
            activityNote,
          });

          await appendPaymentHistory({
            leadId,
            customerName: "",
            stripeCustomerId:
              typeof invoice.customer === "string" ? invoice.customer : "",
            stripeSubscriptionId: subscriptionId,
            stripeInvoiceId: invoice.id || "",
            stripePaymentIntentId:
              typeof invoice.payment_intent === "string"
                ? invoice.payment_intent
                : "",
            amount: amountText,
            currency: invoice.currency || "usd",
            method:
              chargeType === "manual_one_time"
                ? "One-Time Charge"
                : isSubscriptionInvoice
                ? "Stripe Subscription"
                : "Stripe Payment",
            status: invoice.status || "paid",
            receiptUrl: invoice.hosted_invoice_url || invoice.invoice_pdf || "",
            eventType: chargeType || event.type,
          });
        } else {
          console.warn(
            "[/api/stripe/webhook] invoice.paid had no resolvable leadId",
            {
              invoiceId: invoice.id,
              customer: invoice.customer,
              subscription: subscriptionId,
              metadata: invoice.metadata,
            }
          );
        }
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const { leadId, subscriptionId, pendingCancel } = await resolveInvoiceBilling(stripe, invoice, billingTest, live);
        const chargeType = getChargeType(invoice);

        if (leadId) {
          const amountText = formatAmountFromCents(invoice.amount_due);
          const amountLabel = formatAmountForActivity(invoice.amount_due);
          const isSubscriptionInvoice = !!subscriptionId;

          let activityNote = "";

          if (chargeType === "manual_one_time") {
            activityNote = `One-time charge failed${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          } else if (isSubscriptionInvoice) {
            activityNote = `Subscription payment failed${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          } else {
            activityNote = `Payment failed${
              amountLabel ? ` (${amountLabel})` : ""
            }`;
          }

          await agentUpdateLead(leadId, {
            stripeMode,
            stripeCustomerId:
              typeof invoice.customer === "string" ? invoice.customer : undefined,
            stripeSubscriptionId: subscriptionId || undefined,
            lastInvoiceStatus: invoice.status || "open",
            billingStatus: pendingCancel ? "canceling" : "past_due",
            activityNote,
          });

          await appendPaymentHistory({
            leadId,
            customerName: "",
            stripeCustomerId:
              typeof invoice.customer === "string" ? invoice.customer : "",
            stripeSubscriptionId: subscriptionId,
            stripeInvoiceId: invoice.id || "",
            stripePaymentIntentId:
              typeof invoice.payment_intent === "string"
                ? invoice.payment_intent
                : "",
            amount: amountText,
            currency: invoice.currency || "usd",
            method:
              chargeType === "manual_one_time"
                ? "One-Time Charge"
                : isSubscriptionInvoice
                ? "Stripe Subscription"
                : "Stripe Payment",
            status: invoice.status || "failed",
            receiptUrl: invoice.hosted_invoice_url || invoice.invoice_pdf || "",
            eventType: chargeType || event.type,
          });
        } else {
          console.warn(
            "[/api/stripe/webhook] invoice.payment_failed had no resolvable leadId",
            {
              invoiceId: invoice.id,
              customer: invoice.customer,
              subscription: subscriptionId,
              metadata: invoice.metadata,
            }
          );
        }
        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        const taggedAuto = live && sub.metadata?.[AUTO_BILLING_TAG];
        const leadId = taggedAuto
          ? liveAutoLeadForStripeEvent(await agentLiveBillingRecords(), billingStripeId(sub.customer), sub.id, sub.metadata)
          : await resolveLeadId(stripe, sub);
        if (taggedAuto && !leadId) throw new Error("A live Auto subscription could not be linked to its record.");

        if (leadId) {
          let activityNote = "";

          if (event.type === "customer.subscription.deleted") {
            activityNote = "Subscription canceled in Stripe";
          } else if (sub.cancel_at_period_end) {
            activityNote = "Subscription set to cancel at period end";
          } else {
            activityNote = `Subscription updated (${sub.status || "unknown"})`;
          }

          await agentUpdateLead(leadId, {
            stripeMode,
            stripeCustomerId:
              typeof sub.customer === "string" ? sub.customer : undefined,
            stripeSubscriptionId: sub.id,
            billingStatus:
              event.type === "customer.subscription.deleted"
                ? "canceled"
                : (billingTest || live) && sub.cancel_at_period_end ? "canceling"
                : sub.status || "unknown",
            activityNote,
          });
        } else {
          console.warn(
            "[/api/stripe/webhook] subscription event had no resolvable leadId",
            {
              eventType: event.type,
              subscriptionId: sub.id,
              customer: sub.customer,
              metadata: sub.metadata,
            }
          );
        }
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("[/api/stripe/webhook] Error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Unexpected error" },
      { status: 500 }
    );
  }
}
