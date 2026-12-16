import { NextRequest, NextResponse } from "next/server";
import { agentReviewPreview, reviewPreviewCanCallApi } from "./lib/agentPreview";

export function middleware(request: NextRequest) {
  if (agentReviewPreview() && (request.nextUrl.pathname === "/api" || request.nextUrl.pathname.startsWith("/api/")) &&
      !reviewPreviewCanCallApi(request.nextUrl.pathname, request.method)) {
    return NextResponse.json({ ok: false, error: "The review preview uses sample data and is read-only." }, { status: 403 });
  }
  const headers = new Headers(request.headers);
  headers.set("x-apex-agent-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/agent/:path*", "/api/:path*"] };
