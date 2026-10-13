import { NextRequest } from "next/server";
import { db } from "@/lib/db";

/**
 * Shared fixed-window rate limiter, persisted in SQLite.
 *
 * Round-13/14 audits flagged the old in-memory limiter as per-process: buckets
 * vanished on restart and every extra process would have had its own budget.
 * The fixed window now lives in the `RateLimitBucket` table, so limits hold
 * across restarts and across every process sharing this database — the honest
 * middle ground for self-hosting before a Redis deployment is warranted.
 *
 * The module keeps the exact same call contract (`limitOr429` → 429 +
 * Retry-After); it only became async. One indexed read + one indexed write per
 * checked request on a local SQLite file is well within budget for the
 * traffic limits here (all limits are ≥5/min per identity).
 */

type Decision = { ok: boolean; retryAfter: number };

let lastSweep = 0;
let lastLimiterFailureLog = 0;

/** Periodically drop expired buckets so the table cannot grow unbounded. */
async function sweep() {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  try {
    await db.rateLimitBucket.deleteMany({ where: { resetAt: { lte: new Date() } } });
  } catch {
    // A failed sweep must never fail the request it rides on.
  }
}

export async function rateLimit(key: string, limit: number, windowMs: number): Promise<Decision> {
  sweep();
  const now = new Date();
  try {
    const bucket = await db.rateLimitBucket.findUnique({ where: { key } });
    if (!bucket || bucket.resetAt.getTime() <= now.getTime()) {
      // New window. `update` (not bare create) keeps two concurrent first
      // hits from colliding on the primary key.
      const resetAt = new Date(now.getTime() + windowMs);
      await db.rateLimitBucket.upsert({
        where: { key },
        create: { key, count: 1, resetAt },
        update: { count: 1, resetAt },
      });
      return { ok: true, retryAfter: 0 };
    }
    if (bucket.count >= limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt.getTime() - now.getTime()) / 1000)) };
    }
    await db.rateLimitBucket.update({ where: { key }, data: { count: { increment: 1 } } });
    return { ok: true, retryAfter: 0 };
  } catch (err) {
    // Fail open: a limiter outage must not take the product down. The
    // in-memory heritage had the same property by accident; we keep it on
    // purpose and honestly.
    //
    // Fail-open is only acceptable if it is VISIBLE — otherwise a broken
    // limiter silently disables abuse protection for everyone (external
    // audit R16-SEC-03). Every storage failure emits one structured,
    // rate-limited (one per 30s) warning line an operator can alert on.
    const now = Date.now();
    if (now - lastLimiterFailureLog > 30_000) {
      lastLimiterFailureLog = now;
      console.warn(
        JSON.stringify({
          level: "warn",
          component: "rate-limiter",
          event: "storage_failure_fail_open",
          detail: err instanceof Error ? err.message : String(err),
          at: new Date().toISOString(),
        }),
      );
    }
    return { ok: true, retryAfter: 0 };
  }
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
export async function limitOr429(req: NextRequest, scope: string, limit: number, windowMs: number): Promise<Response | null> {
  const { ok, retryAfter } = await rateLimit(scope, limit, windowMs);
  return ok ? null : tooMany(retryAfter);
}

/**
 * Per-user write throttle for owner-scoped mutation endpoints (QA round:
 * 11 routes shipped with mutating handlers but no limiter — an automated
 * client could grow the DB without bound, 878 rows in 8 seconds in the
 * load probe). The blast radius of these writes is the user's own rows,
 * so a generous ceiling (60/min by default) only engages on scripted
 * abuse, never on real usage.
 */
export async function userWriteLimit(
  userId: string,
  route: string,
  limit = 60,
  windowMs = 60_000,
): Promise<Response | null> {
  const { ok, retryAfter } = await rateLimit(`u:${userId}:w:${route}`, limit, windowMs);
  return ok ? null : tooMany(retryAfter);
}
