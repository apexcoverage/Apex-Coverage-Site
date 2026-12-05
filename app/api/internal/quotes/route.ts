import { NextRequest, NextResponse } from "next/server";
import { getEmployeeSessionFromRequest } from "@/lib/internalAuth";
import { generateQuoteFromMatrix } from "@/lib/quotes/pricing";
import {
  createStoredQuote,
  getStoredQuote,
  listStoredQuotes,
} from "@/lib/quotes/persistentStore";
import { parseQuoteLead } from "@/lib/quotes/leadInput";
import { getPersistentRateConfig } from "@/lib/quotes/persistentRateConfig";
import { withRateConfig } from "@/lib/quotes/rateConfigStore";
import type {
  QuoteType,
} from "@/lib/quotes/types";
import { validateQuoteInput } from "@/lib/quotes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isQuoteType(value: unknown): value is QuoteType {
  return value === "AUTO_INSURANCE" || value === "MODIFIED_VEHICLE_PROTECTION";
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
    const search = (request.nextUrl.searchParams.get("search") || "").slice(0, 120);
    const reviewOnly = request.nextUrl.searchParams.get("queue") === "review";
    const requestedPage = Number(request.nextUrl.searchParams.get("page"));
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 10000) : 1;
    const quotes = await listStoredQuotes(search, reviewOnly, page);
    return NextResponse.json({ ok: true, quotes: quotes.slice(0, 30), hasMore: quotes.length > 30, page });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err?.message ||
          "Quote history could not be loaded. Please try again.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getEmployeeSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Not signed in." },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const quoteType = body?.quoteType;

  if (!isQuoteType(quoteType)) {
    return NextResponse.json(
      { ok: false, error: "Invalid quote type." },
      { status: 400 }
    );
  }

  const validation = validateQuoteInput(quoteType, body?.input || {});

  if (!validation.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "Additional information required before this quote can be generated.",
        missingInformation: validation.missing,
        warnings: validation.warnings,
      },
      { status: 400 }
    );
  }

  try {
    const revisionOf = typeof body.fromQuote === "string" && /^APX-\d{4}-\d+$/.test(body.fromQuote) ? body.fromQuote : undefined;
    const previous = revisionOf ? await getStoredQuote(revisionOf) : null;
    if (revisionOf && (!previous || previous.quoteType !== quoteType)) {
      return NextResponse.json({ ok: false, error: "The original quote could not be found." }, { status: 400 });
    }
    const lead = previous ? previous.result.workflow?.lead : parseQuoteLead(body.fromLead);
    if (lead && (lead.kind === "auto") !== (quoteType === "AUTO_INSURANCE")) {
      return NextResponse.json({ ok: false, error: "The quote product must match the request." }, { status: 400 });
    }
    const config = await getPersistentRateConfig();
    const generated = withRateConfig(config, () => generateQuoteFromMatrix(
      quoteType,
      validation.normalizedInput
    ));

    const quote = await createStoredQuote({
      quoteType,
      employee: session.user,
      input: validation.normalizedInput,
      result: {
        ...generated.result,
        workflow: { lead, revisionOf },
        warnings: [
          ...validation.pricingContext.warnings,
          ...generated.pricingContext.warnings,
          ...generated.result.warnings,
        ],
      },
      status: generated.status,
    });

    return NextResponse.json({ ok: true, quote });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err?.message ||
          "Matrix quote generation failed. Please try again or review the input.",
      },
      { status: 503 }
    );
  }
}
