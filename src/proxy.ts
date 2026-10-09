import { NextRequest, NextResponse } from "next/server";

/**
 * UniPath edge proxy (Next 16's successor to middleware).
 *
 * 1. CSRF/Origin gate — browsers attach cookies to cross-site requests even
 *    under SameSite=Lax for top-level navigations; state-changing API calls
 *    must present a same-origin Origin header when they present one at all.
 *    Non-browser clients (curl, server-to-server) send no Origin and pass.
 * 2. Global payload cap — a cheap content-length ceiling before any route
 *    logic runs. Routes additionally enforce tighter per-body caps via
 *    `readBody` (the header can lie about chunked requests).
 * 3. Nonce-based CSP — a per-request nonce is minted here and attached to the
 *    request headers, where Next.js picks it up and stamps it onto its own
 *    bootstrap scripts. Production policy drops `unsafe-inline`/`unsafe-eval`
 *    entirely ('strict-dynamic' propagates the nonce to lazy chunks); dev
 *    keeps eval for Turbopack HMR but still exercises the nonce so the
 *    pipeline is verified in every browser session, not just in prod.
 *    UNIPATH_STRICT_CSP=1 forces the production policy under `next dev` for
 *    pre-deploy verification of the exact policy the public site will serve.
 *
 * Non-CSP security headers live in next.config.ts so they also cover static
 * assets, which this proxy deliberately skips.
 */

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_API_BYTES = 2_000_000; // 2 MB hard ceiling for any API call

const PROD = process.env.NODE_ENV === "production" || process.env.UNIPATH_STRICT_CSP === "1";

/** Random 128-bit nonce, base64 — standard alphabet, safe for the CSP grammar. */
function mintNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function cspFor(nonce: string): string {
  const scriptSrc = PROD
    ? `'self' 'nonce-${nonce}' 'strict-dynamic'`
    : `'self' 'nonce-${nonce}' 'unsafe-inline' 'unsafe-eval'`;
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // Next injects inline styles (styled-viewport + CSS-in-JS bootstraps).
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const isApi = req.nextUrl.pathname.startsWith("/api/");

  if (isApi) {
    // CSRF/origin gate — two layers:
    //
    // LAYER 1 (modern browsers): `Sec-Fetch-Site` is a forbidden header name —
    // the browser always stamps it and JavaScript cannot set or override it.
    // `same-origin` (our own pages) and `none` (direct navigation) pass;
    // `cross-site` (the classic CSRF vector) is rejected outright. This works
    // even when a hosting gateway rewrites Host, because it never depends on
    // knowing the public origin.
    //
    // LAYER 2 (clients without Fetch Metadata — curl, old browsers): legacy
    // Origin↔Host comparison. Self-hosted `docker compose up` and plain
    // reverse proxies preserve Host, so this stays airtight there.
    //
    // Found on the first public deployment: the platform's gateway rewrites
    // Host AND x-forwarded-host to an internal address, so layer 2 403'd every
    // browser write on the public URL (login included) while remaining green
    // on localhost. Layer 1 restores the public deployments; layer 2 still
    // guards self-hosters behind any browser that lacks Fetch Metadata.
    //
    // Non-browser clients send no Origin and no Fetch Metadata → pass.
    const fetchSite = req.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return new NextResponse(JSON.stringify({ error: "Cross-origin writes are not allowed." }), { status: 403, headers: { "Content-Type": "application/json" } });
    }
    if (!fetchSite) {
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
    }
    const length = Number(req.headers.get("content-length") ?? "0");
    if (MUTATING.has(req.method) && length > MAX_API_BYTES) {
      return new NextResponse(JSON.stringify({ error: "That payload is too large." }), { status: 413, headers: { "Content-Type": "application/json" } });
    }
  }

  const nonce = mintNonce();
  const csp = cspFor(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  // Static assets skip the proxy — they carry no script surface and the
  // non-CSP security headers reach them via next.config.ts.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|logo.svg|robots.txt|sw.js|offline.html|manifest.webmanifest).*)"],
};
