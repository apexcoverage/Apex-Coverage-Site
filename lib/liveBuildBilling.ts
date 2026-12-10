import { buildBillingEmail, buildPremiumCents } from "./buildBillingTest";

type Env = Readonly<Record<string, string | undefined>>;
export type BuildPilot = { email: string; vin: string; stripeCustomerId: string; cents: number };

export function liveBuildBillingEnabled(env: Env = process.env) {
  return env.VERCEL_ENV === "production" && env.APEX_BUILD_BILLING_LIVE === "1" &&
    env.NEXT_PUBLIC_APEX_BUILD_BILLING_TEST !== "1" &&
    /^(?:sk|rk)_live_\S+$/.test(env.STRIPE_SECRET_KEY || "");
}

export function getBuildPilot(env: Env = process.env): BuildPilot | null {
  if (!liveBuildBillingEnabled(env)) return null;
  try {
    const raw = JSON.parse(env.APEX_BUILD_BILLING_PILOT || "null");
    const email = buildBillingEmail(raw?.email);
    const vin = typeof raw?.vin === "string" ? raw.vin.trim().toUpperCase() : "";
    const stripeCustomerId = typeof raw?.stripeCustomerId === "string" ? raw.stripeCustomerId.trim() : "";
    const cents = buildPremiumCents(raw?.monthlyPremium);
    if (!email || /@(?:[^@]*\.test|example\.(?:com|net|org))$/i.test(email) ||
        !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || !/^cus_[A-Za-z0-9]+$/.test(stripeCustomerId) || !cents) return null;
    return { email, vin, stripeCustomerId, cents };
  } catch { return null; }
}

export function matchesBuildPilot(pilot: BuildPilot | null, record: { email: string; vin: string; customerId?: string }) {
  return Boolean(pilot && pilot.email === record.email && pilot.vin === record.vin &&
    (!record.customerId || pilot.stripeCustomerId === record.customerId));
}

export function pilotCheckoutEnabled(env: Env = process.env) {
  return liveBuildBillingEnabled(env) && env.APEX_BUILD_BILLING_PILOT_CHECKOUT === "1";
}
