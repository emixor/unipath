import { NextRequest, NextResponse } from "next/server";

/**
 * API boundary middleware.
 *
 * 1. CSRF/Origin gate — browsers attach cookies to cross-site requests even
 *    under SameSite=Lax for top-level navigations; state-changing API calls
 *    must present a same-origin Origin header when they present one at all.
 *    Non-browser clients (curl, server-to-server) send no Origin and pass.
 * 2. Global payload cap — a cheap content-length ceiling before any route
 *    logic runs. Routes additionally enforce tighter per-body caps via
 *    `readBody` (the header can lie about chunked requests).
 *
 * Security headers are set centrally in next.config.ts so they also cover
 * static assets, which middleware deliberately skips.
 */

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_API_BYTES = 2_000_000; // 2 MB hard ceiling for any API call

export function middleware(req: NextRequest) {
  const isApi = req.nextUrl.pathname.startsWith("/api/");

  if (isApi) {
    const origin = req.headers.get("origin");
    if (origin) {
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {
        return new NextResponse(JSON.stringify({ error: "Bad origin" }), { status: 403, headers: { "Content-Type": "application/json" } });
      }
      const host = req.headers.get("host");
      if (host && originHost !== host) {
        return new NextResponse(JSON.stringify({ error: "Cross-origin writes are not allowed." }), { status: 403, headers: { "Content-Type": "application/json" } });
      }
    }
    const length = Number(req.headers.get("content-length") ?? "0");
    if (MUTATING.has(req.method) && length > MAX_API_BYTES) {
      return new NextResponse(JSON.stringify({ error: "That payload is too large." }), { status: 413, headers: { "Content-Type": "application/json" } });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
