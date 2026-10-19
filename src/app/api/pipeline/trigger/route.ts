import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import {
  pipelineEnabled,
  enqueueJobs,
  enqueueInitialJobs,
  initialJobSpec,
  logLine,
} from "@/lib/pipeline/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/pipeline/trigger — create a manual PipelineRun and enqueue its
 * jobs. Auth: counselor/admin. Rate-limit: ONE manual run per 60s per trigger
 * key (kind + optional sourceKey), persisted in PipelineState so it holds
 * across processes — a second press inside the window is an honest 429, never
 * a silent queue bomb.
 *
 * Body: { kind: "full" | "discovery" | "enrich" | "verify", sourceKey?, limit? }
 */

const KINDS = ["full", "discovery", "enrich", "verify"] as const;
type TriggerKind = (typeof KINDS)[number];

const RUN_KIND: Record<TriggerKind, string> = {
  full: "backfill",
  discovery: "discovery",
  enrich: "incremental",
  verify: "verify",
};

const RATELIMIT_STATE_ID = "ratelimit:trigger:lastRunAt";
const RATELIMIT_WINDOW_MS = 60_000;

type LastRunMap = Record<string, string>; // triggerKey → ISO timestamp

function readLastRunMap(raw: string | null | undefined): LastRunMap {
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Wikidata/ROR flavor match over key+adapter (mirrors engine.sourceFlavor). */
function flavorSource(sources: { key: string; adapter: string; entryUrl: string; priority: number }[], flavor: "wikidata" | "ror") {
  return sources.find((s) => `${s.key} ${s.adapter}`.toLowerCase().includes(flavor)) ?? null;
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Pipeline control is for admin or counselor roles" }, { status: 403 });
  }
  if (!pipelineEnabled()) {
    return Response.json({ error: "Pipeline is disabled (PIPELINE_ENABLED=false)" }, { status: 503 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-trigger`, 10, 60_000);
  if (limited) return limited;

  let body: { kind?: string; sourceKey?: string; limit?: number } = {};
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const kind = body.kind as TriggerKind;
  if (!KINDS.includes(kind)) {
    return Response.json({ error: `kind must be one of: ${KINDS.join(", ")}` }, { status: 400 });
  }
  const limitRaw = typeof body.limit === "number" ? Math.floor(body.limit) : undefined;
  if (limitRaw !== undefined && (limitRaw < 1 || limitRaw > 500)) {
    return Response.json({ error: "limit must be between 1 and 500" }, { status: 400 });
  }
  const sourceKey = typeof body.sourceKey === "string" && body.sourceKey.trim() ? body.sourceKey.trim() : undefined;
  if (sourceKey) {
    const exists = await db.pipelineSource.findUnique({ where: { key: sourceKey }, select: { key: true } });
    if (!exists) return Response.json({ error: `Unknown sourceKey: ${sourceKey}` }, { status: 400 });
  }

  // ——— 60s manual-run throttle per trigger key (persisted, cross-process) ———
  const triggerKey = `${kind}:${sourceKey ?? "*"}`;
  const stateRow = await db.pipelineState.findUnique({ where: { id: RATELIMIT_STATE_ID } });
  const lastRunMap = readLastRunMap(stateRow?.value);
  const lastAt = lastRunMap[triggerKey] ? Date.parse(lastRunMap[triggerKey]) : 0;
  const elapsed = Date.now() - lastAt;
  if (lastAt && elapsed < RATELIMIT_WINDOW_MS) {
    return Response.json(
      { error: `A "${triggerKey}" run was triggered ${Math.ceil(elapsed / 1000)}s ago — one manual run per 60s per key.` },
      { status: 429, headers: { "Retry-After": String(Math.ceil((RATELIMIT_WINDOW_MS - elapsed) / 1000)) } },
    );
  }

  // ——— manual triggers revive degraded sources (quarantine pauses AUTO only) ———
  const enabledSources = await db.pipelineSource.findMany({ where: { enabled: true } });

  const run = await db.pipelineRun.create({
    data: { kind: RUN_KIND[kind], trigger: "manual", status: "running" },
  });

  let enqueued = 0;

  if (kind === "full") {
    if (sourceKey) {
      // Per-source backfill: just this source's initial job set. Disabled
      // sources enqueue nothing (scheduling stays user-controlled) — the
      // response is an honest { enqueued: 0 }.
      const src = enabledSources.find((s) => s.key === sourceKey);
      enqueued = src ? await enqueueJobs(run.id, [initialJobSpec(src)]) : 0;
    } else {
      // Initial job set for all enabled sources, 1 job per source by default,
      // total bounded by `limit` when provided.
      enqueued = await enqueueInitialJobs({ force: true, limit: limitRaw });
    }
  } else if (kind === "discovery") {
    const targets = sourceKey ? enabledSources.filter((s) => s.key === sourceKey) : enabledSources;
    const src = flavorSource(targets, "wikidata");
    if (src) {
      enqueued = await enqueueJobs(run.id, [
        { sourceKey: src.key, kind: "discover", url: src.entryUrl || undefined, payload: { entity: "university", batch: 800 } },
      ]);
    }
  } else if (kind === "enrich") {
    const targets = sourceKey ? enabledSources.filter((s) => s.key === sourceKey) : enabledSources;
    const src = flavorSource(targets, "ror");
    if (src) {
      enqueued = await enqueueJobs(run.id, [
        { sourceKey: src.key, kind: "enrich", url: src.entryUrl || undefined, payload: { mode: "enrich" } },
      ]);
    }
  } else if (kind === "verify") {
    // Official-site verify jobs over up to N published universities (default
    // batch 20). Provenance attributes the source when it exists; otherwise
    // the first enabled Tier-2 source carries the job — never an invented row.
    const n = limitRaw ?? 20;
    const unis = await db.university.findMany({
      where: { website: { not: "" } },
      select: { id: true, website: true },
      take: n,
      orderBy: { name: "asc" },
    });
    const fallback = enabledSources
      .filter((s) => s.tier === 2)
      .sort((a, b) => a.priority - b.priority)[0] ?? null;
    const specs: Parameters<typeof enqueueJobs>[1] = [];
    for (const uni of unis) {
      const prov = await db.fieldProvenance.findFirst({
        where: { entityType: "university", entityId: uni.id, field: "website" },
        select: { sourceKey: true },
      });
      const key = prov?.sourceKey ?? fallback?.key;
      if (!key) continue;
      specs.push({ sourceKey: key, kind: "verify", url: uni.website, payload: { universityId: uni.id, stage: "verify" }, priority: 20 });
    }
    enqueued = await enqueueJobs(run.id, specs);
  }

  await db.pipelineRun.update({ where: { id: run.id }, data: { jobsTotal: enqueued } });
  if (enqueued === 0) {
    // Honest run record: nothing to do (dedup, disabled sources, empty atlas).
    await db.pipelineRun.update({
      where: { id: run.id },
      data: {
        status: "done",
        finishedAt: new Date(),
        notes: JSON.stringify([{ t: new Date().toISOString(), level: "info", msg: "no jobs enqueued — sources disabled or identical jobs already queued" }]),
      },
    });
  }

  // Record the throttle AFTER a successful run creation.
  lastRunMap[triggerKey] = new Date().toISOString();
  for (const k of Object.keys(lastRunMap)) {
    if (Date.now() - Date.parse(lastRunMap[k]) > 24 * 3_600_000) delete lastRunMap[k]; // prune
  }
  await db.pipelineState.upsert({
    where: { id: RATELIMIT_STATE_ID },
    update: { value: JSON.stringify(lastRunMap) },
    create: { id: RATELIMIT_STATE_ID, value: JSON.stringify(lastRunMap) },
  });

  logLine("info", "manual trigger", { runId: run.id, kind, sourceKey, enqueued, by: user.id });
  return Response.json({ runId: run.id, enqueued });
}
