import { NextRequest } from "next/server";

/**
 * In-memory fixed-window rate limiter.
 *
 * Sized for UniPath's deployment reality: a single self-hosted Node process
 * (docker compose, one Next server). For multi-instance deployments swap this
 * module for a Redis-backed implementation behind the same interface.
 *
 * Every limit failure returns 429 with a Retry-After header — callers wrap
 * responses via `tooMany()` so the shape stays consistent.
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

/** Periodically drop expired buckets so the map cannot grow unbounded. */
function sweep() {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter: number } {
  sweep();
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true, retryAfter: 0 };
}

export function tooMany(retryAfter: number) {
  return Response.json(
    { error: "Too many requests — take a breath and try again shortly." },
    { status: 429, headers: { "Retry-After": String(retryAfter) } }
  );
}

/** Best-effort client IP behind the sandbox gateway / reverse proxies. */
export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

/** One wrapper for "check the limit or get the 429 response". */
export function limitOr429(req: NextRequest, scope: string, limit: number, windowMs: number): Response | null {
  const { ok, retryAfter } = rateLimit(scope, limit, windowMs);
  return ok ? null : tooMany(retryAfter);
}
