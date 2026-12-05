import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { agentInterestRequest } from "@/lib/agentAppsScript";
import { cleanInterest, interestError, UUID_PATTERN, type ReviewKind } from "@/lib/interestIntake";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const response = (data: object, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
  if (!request.headers.get("content-type")?.includes("application/json")) return response({ ok: false, error: "Invalid request format." }, 400);
  const body = await request.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token.toLowerCase() : "";
  const action = body?.action;
  if (!UUID_PATTERN.test(token) || !["start", "load", "complete"].includes(action)) return response({ ok: false, error: "This request link is not valid." }, 400);
  const product = body.product;
  const kind: ReviewKind | undefined = body.kind === "auto" || body.kind === "build" ? body.kind : undefined;
  const data = cleanInterest(body.details);
  if (action !== "load") {
    if (action === "start" && !["auto", "build", "both"].includes(product)) return response({ ok: false, error: "Choose what you would like help with." }, 400);
    if (action === "complete" && !kind) return response({ ok: false, error: "Choose a valid review." }, 400);
    const error = interestError(data, action === "complete" ? kind : undefined);
    if (error) return response({ ok: false, error }, 400);
  }
  try {
    const result = await agentInterestRequest({
      operation: action, key: createHash("sha256").update(token).digest("hex"),
      reference: "APX-" + token.slice(0, 8).toUpperCase(),
      source: ["home", "ad", "auto-review", "build-review"].includes(body.source) ? body.source : "website",
      product, kind, details: data, resume: body.resume === true,
      ...(action === "load" ? {} : { token }),
    });
    if (result.issue) return response({ ok: false, error: result.issue }, 409);
    return response({ ok: true, reference: result.reference, products: result.products, draft: result.draft, status: result.status });
  } catch {
    return response({ ok: false, error: "We could not confirm your request. Try again or call Apex at 844-398-2739." }, 503);
  }
}
