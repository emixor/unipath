import type { NextConfig } from "next";

/**
 * Security headers applied to every response (including static assets that
 * middleware deliberately skips). CSP notes:
 *  - `unsafe-inline` scripts: Next.js hydration bootstrap is inline; a nonce
 *    pipeline is the follow-up hardening step (tracked in the audit).
 *  - `unsafe-eval`: required by Next dev (Turbopack HMR) — kept so dev and
 *    prod share one policy; production impact is bounded because UniPath
 *    renders all user content as escaped text/markdown (no raw HTML sinks).
 *  - Google Fonts runtime import needs fonts.googleapis.com (styles) and
 *    fonts.gstatic.com (font binaries).
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Type errors fail the build — the audit relies on this gate staying on.
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
