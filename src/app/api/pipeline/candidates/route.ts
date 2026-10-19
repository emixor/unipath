import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import { logLine } from "@/lib/pipeline/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/pipeline/candidates — discovery-candidate inspection (Data Hub).
 * Auth: any signed-in session. Filters: status, origin, category, q (url
 * substring). Includes per-status counts + per-origin counts.
 *
 * POST /api/pipeline/candidates — administrative actions on ONE candidate:
 *   { id, action: "approve" | "reject" | "register" | "disable" | "reopen",
 *     note? }
 * Auth: admin or counselor. Every action is audit-logged into reviewNote.
 */

const STATUSES = [
  "discovered", "queued", "assessing", "approved", "registered", "active", "monitored",
  "duplicate", "rejected", "restricted", "blocked", "needs_review", "temporarily_unavailable", "disabled",
];

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? "";
  const origin = url.searchParams.get("origin") ?? "";
  const category = url.searchParams.get("category") ?? "";
  const q = (url.searchParams.get("q") ?? "").slice(0, 120);
  const take = Math.min(Math.max(Number(url.searchParams.get("take")) || 50, 1), 200);

  const where: Record<string, unknown> = {};
  if (status && STATUSES.includes(status)) where.status = status;
  if (origin) where.origin = origin;
  if (category) where.category = category;
  if (q) where.url = { contains: q };

  const [rows, byStatus, byOrigin] = await Promise.all([
    db.discoveryCandidate.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }],
      take,
      select: {
        id: true, url: true, domain: true, category: true, status: true,
        origin: true, method: true, originUrl: true, originSourceKey: true,
        country: true, score: true, authorityScore: true, confidence: true,
        entityHint: true, lastResult: true, lastError: true, attempts: true,
        registeredSourceKey: true, reviewedBy: true, reviewNote: true,
        discoveredAt: true, updatedAt: true, reassessAt: true,
        keywords: true, assessment: true,
      },
    }),
    db.discoveryCandidate.groupBy({ by: ["status"], _count: { _all: true } }),
    db.discoveryCandidate.groupBy({ by: ["origin"], _count: { _all: true } }),
  ]);

  return Response.json({
    candidates: rows.map((r) => ({
      ...r,
      keywords: safeParse(r.keywords),
      assessment: safeParse(r.assessment),
    })),
    byStatus: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])),
    byOrigin: Object.fromEntries(byOrigin.map((g) => [g.origin, g._count._all])),
  });
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw || "null");
  } catch {
    return null;
  }
}

const ACTIONS = ["approve", "reject", "register", "disable", "reopen"] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Candidate review is for admin or counselor roles" }, { status: 403 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-candidates`, 30, 60_000);
  if (limited) return limited;

  let body: { id?: string; action?: string; note?: string } = {};
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const { id, action, note } = body;
  if (!id || typeof id !== "string") return Response.json({ error: "id required" }, { status: 400 });
  if (!action || !ACTIONS.includes(action as Action)) {
    return Response.json({ error: `action must be one of: ${ACTIONS.join(", ")}` }, { status: 400 });
  }

  const cand = await db.discoveryCandidate.findUnique({ where: { id } });
  if (!cand) return Response.json({ error: "Candidate not found" }, { status: 404 });

  const stamp = `${new Date().toISOString()} ${user.email ?? user.id}: ${action}${note ? ` — ${String(note).slice(0, 200)}` : ""}`;
  const reviewTrail = `${cand.reviewNote ? cand.reviewNote + "\n" : ""}${stamp}`.slice(-1000);

  try {
    if (action === "approve" || action === "register") {
      // Manual registration runs the same assessor first (evidence trail),
      // then registers through the same gate as automatic onboarding.
      const { assessCandidate, registerApprovedSource } = await import("@/lib/pipeline/discovery/assess");
      const { politeFetch } = await import("@/lib/pipeline/fetcher");
      const doFetch = (u: string, init?: { accept?: string; maxBytes?: number }) =>
        politeFetch(u, { ...init, sourceKey: "unipath.discovery", rateMs: 1500, timeoutMs: 20_000 });
      const result = await assessCandidate(cand, { db, fetch: doFetch, now: new Date() });
      if (action === "register" || result.verdict === "approve") {
        const reg = await registerApprovedSource(cand, result, { db, fetch: doFetch, now: new Date() });
        const registered = "sourceKey" in reg;
        await db.discoveryCandidate.update({
          where: { id },
          data: {
            status: registered ? "registered" : "needs_review",
            registeredSourceKey: registered ? reg.sourceKey : "",
            reviewedBy: user.email ?? user.id,
            reviewNote: reviewTrail,
            lastResult: `manual ${action}: ${result.verdict} (${result.reason.slice(0, 160)})`,
            authorityScore: result.authorityScore,
            confidence: result.confidence,
          },
        });
        logLine("info", "manual candidate registration", { candidateId: id, by: user.id, result: result.verdict });
        return Response.json({
          ok: true,
          status: registered ? "registered" : "needs_review",
          sourceKey: registered ? reg.sourceKey : null,
          assessment: result,
        });
      }
      await db.discoveryCandidate.update({
        where: { id },
        data: {
          status: "approved",
          reassessAt: new Date(0),
          reviewedBy: user.email ?? user.id,
          reviewNote: reviewTrail,
          lastResult: `manual approve (assessment: ${result.verdict} — ${result.reason.slice(0, 140)})`,
        },
      });
      return Response.json({ ok: true, status: "approved", assessment: result });
    }

    if (action === "reject") {
      await db.discoveryCandidate.update({
        where: { id },
        data: {
          status: "rejected",
          reviewedBy: user.email ?? user.id,
          reviewNote: reviewTrail,
          lastResult: `manual reject${note ? `: ${String(note).slice(0, 160)}` : ""}`,
          // rejected candidates are NOT reconsidered on every cycle (spec §5.3)
          reassessAt: new Date(Date.now() + 14 * 86_400_000),
        },
      });
    } else if (action === "disable") {
      await db.discoveryCandidate.update({
        where: { id },
        data: { status: "disabled", reviewedBy: user.email ?? user.id, reviewNote: reviewTrail },
      });
    } else if (action === "reopen") {
      await db.discoveryCandidate.update({
        where: { id },
        data: { status: "discovered", reassessAt: new Date(0), reviewedBy: user.email ?? user.id, reviewNote: reviewTrail },
      });
    }

    logLine("info", "manual candidate action", { candidateId: id, action, by: user.id });
    return Response.json({ ok: true });
  } catch (e) {
    logLine("error", "candidate action failed", { candidateId: id, action, error: String(e).slice(0, 200) });
    return Response.json({ error: `Action failed: ${String(e).slice(0, 160)}` }, { status: 500 });
  }
}
