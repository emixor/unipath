import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET  /api/pipeline/sources — full registry rows for the Data Hub
 *      (status.sourceHealth plus entryUrl/license/notes/robotsState/rateMs).
 *      Auth: any signed-in session.
 * POST /api/pipeline/sources — admin/counselor:
 *      { key, enabled?, priority?, notes? }        → update source settings
 *      { action: "reset-health", key }             → health unknown, failCount 0
 */

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const sources = await db.pipelineSource.findMany({
    orderBy: [{ priority: "asc" }, { key: "asc" }],
    select: {
      key: true, name: true, domain: true, tier: true, adapter: true, country: true,
      entryUrl: true, license: true, licenseUrl: true, robotsState: true, rateMs: true,
      notes: true, enabled: true, priority: true, health: true, okCount: true, failCount: true,
      recordsYielded: true, lastCrawlAt: true, lastAttemptAt: true, lastChangeAt: true, lastError: true,
    },
  });
  return Response.json({ sources });
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Pipeline control is for admin or counselor roles" }, { status: 403 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-sources`, 30, 60_000);
  if (limited) return limited;

  let body: { action?: string; key?: string; enabled?: boolean; priority?: number; notes?: string } = {};
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  if (!body.key || typeof body.key !== "string") {
    return Response.json({ error: "key is required" }, { status: 400 });
  }
  const source = await db.pipelineSource.findUnique({ where: { key: body.key } });
  if (!source) return Response.json({ error: `Unknown source: ${body.key}` }, { status: 404 });

  if (body.action === "reset-health") {
    const updated = await db.pipelineSource.update({
      where: { id: source.id },
      data: { health: "unknown", failCount: 0, lastError: "" },
    });
    return Response.json({ source: { key: updated.key, health: updated.health, failCount: updated.failCount } });
  }

  const data: { enabled?: boolean; priority?: number; notes?: string } = {};
  if (typeof body.enabled === "boolean") data.enabled = body.enabled;
  if (body.priority !== undefined) {
    const p = Math.floor(Number(body.priority));
    if (!Number.isFinite(p) || p < 0 || p > 999) {
      return Response.json({ error: "priority must be an integer between 0 and 999" }, { status: 400 });
    }
    data.priority = p;
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== "string" || body.notes.length > 1000) {
      return Response.json({ error: "notes must be a string ≤1000 chars" }, { status: 400 });
    }
    data.notes = body.notes;
  }
  if (Object.keys(data).length === 0) {
    return Response.json({ error: "Nothing to update — send enabled, priority, notes, or action=reset-health" }, { status: 400 });
  }

  const updated = await db.pipelineSource.update({ where: { id: source.id }, data });
  return Response.json({
    source: { key: updated.key, enabled: updated.enabled, priority: updated.priority, notes: updated.notes, health: updated.health },
  });
}
