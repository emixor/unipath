import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import { logLine } from "@/lib/pipeline/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/pipeline/parser-configs — declarative parser config registry.
 * Auth: any signed-in session.
 *
 * POST /api/pipeline/parser-configs — admin lifecycle actions:
 *   { id, action: "promote" | "retire" | "rollback" | "reject", note? }
 *   promote  — candidate/testing → active (retires the previous active config
 *              of the same source+pageType; bumps source.configVersion)
 *   retire   — active/testing → retired (source.configVersion → 0: the
 *              generic extractors take over again)
 *   rollback — re-activate the most recent retired/rolled_back version of the
 *              same source+pageType and demote the current one
 *   reject   — candidate/testing → rejected
 */

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const rows = await db.parserConfig.findMany({
    orderBy: [{ updatedAt: "desc" }],
    take: 100,
    select: {
      id: true, sourceKey: true, domain: true, pageType: true, version: true,
      status: true, generator: true, sampleHash: true, testsPassed: true,
      testsFailed: true, recordCount: true, driftCount: true, lastDriftAt: true,
      notes: true, activatedAt: true, retiredAt: true, createdAt: true, updatedAt: true,
      config: true,
    },
  });
  return Response.json({
    configs: rows.map((r) => ({ ...r, config: safeParse(r.config) })),
  });
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw || "null");
  } catch {
    return null;
  }
}

const ACTIONS = ["promote", "retire", "rollback", "reject"] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Parser config control is for admin or counselor roles" }, { status: 403 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-parsers`, 20, 60_000);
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

  const cfg = await db.parserConfig.findUnique({ where: { id } });
  if (!cfg) return Response.json({ error: "Parser config not found" }, { status: 404 });
  const stamp = `${new Date().toISOString()} ${user.email ?? user.id}: ${action}${note ? ` — ${String(note).slice(0, 160)}` : ""}`;
  const notes = `${cfg.notes ? cfg.notes + " | " : ""}${stamp}`.slice(-500);
  const now = new Date();

  try {
    if (action === "promote") {
      if (cfg.status === "active") return Response.json({ error: "Already active" }, { status: 400 });
      await db.parserConfig.updateMany({
        where: { sourceKey: cfg.sourceKey, pageType: cfg.pageType, status: "active", id: { not: cfg.id } },
        data: { status: "retired", retiredAt: now, notes: `retired by manual promotion | ${stamp}`.slice(-500) },
      });
      await db.parserConfig.update({ where: { id }, data: { status: "active", activatedAt: now, notes } });
      await db.pipelineSource.update({ where: { key: cfg.sourceKey }, data: { configVersion: cfg.version } }).catch(() => {});
    } else if (action === "retire") {
      await db.parserConfig.update({ where: { id }, data: { status: "retired", retiredAt: now, notes } });
      if (cfg.status === "active") {
        await db.pipelineSource.update({ where: { key: cfg.sourceKey }, data: { configVersion: 0 } }).catch(() => {});
      }
    } else if (action === "reject") {
      if (cfg.status === "active") return Response.json({ error: "Retire an active config instead of rejecting it" }, { status: 400 });
      await db.parserConfig.update({ where: { id }, data: { status: "rejected", retiredAt: now, notes } });
    } else if (action === "rollback") {
      // find the most recent previously-retired version of the same shape
      const previous = await db.parserConfig.findFirst({
        where: { sourceKey: cfg.sourceKey, pageType: cfg.pageType, status: { in: ["retired", "rolled_back"] }, id: { not: cfg.id } },
        orderBy: { version: "desc" },
      });
      if (!previous) {
        return Response.json({ error: "No previous version to roll back to — retire instead" }, { status: 400 });
      }
      // demote current, re-activate previous
      await db.parserConfig.update({
        where: { id: cfg.id },
        data: { status: "rolled_back", retiredAt: now, notes: `rolled back to v${previous.version} | ${stamp}`.slice(-500) },
      });
      await db.parserConfig.update({
        where: { id: previous.id },
        data: { status: "active", activatedAt: now, retiredAt: null, notes: `re-activated by rollback | ${stamp}`.slice(-500) },
      });
      await db.pipelineSource.update({ where: { key: cfg.sourceKey }, data: { configVersion: previous.version } }).catch(() => {});
    }

    logLine("info", "parser config action", { configId: id, action, by: user.id });
    return Response.json({ ok: true });
  } catch (e) {
    logLine("error", "parser config action failed", { configId: id, action, error: String(e).slice(0, 200) });
    return Response.json({ error: `Action failed: ${String(e).slice(0, 160)}` }, { status: 500 });
  }
}
