import type { NextConfig } from "next";

/**
 * Security headers applied to every response (including static assets that
 * the src/proxy.ts edge layer deliberately skips).
 *
 * CSP is NOT set here anymore: it is per-request (minted nonce) and lives in
 * src/proxy.ts. Production serves `script-src 'self' 'nonce-…' 'strict-dynamic'`
 * with no unsafe-inline/unsafe-eval — closing the round-13 audit residual.
 * Notes:
 *  - `strict-dynamic` propagates the nonce to lazily-loaded chunks.
 *  - Google Fonts runtime import needs fonts.googleapis.com (styles) and
 *    fonts.gstatic.com (font binaries).
 *  - style-src keeps 'unsafe-inline' (Next injects inline styles at hydration);
 *    script execution is the high-value surface and that gate is now strict.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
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
