import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { leaderInfo } from "@/lib/pipeline/leader";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/pipeline/status — read-only observability for the Data Hub.
 * Auth: any signed-in session (numbers are aggregate/operational, never
 * user data). Every number is honest: zero states are explicit zeros.
 */
export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const [heartbeatRow, leader, queueGroups, lastRuns, sources, uniStates, schStates, recentObs, quarantined, dead, candByStatus, candByOrigin, discoveryStats, coverage, parserRows] =
    await Promise.all([
      db.pipelineState.findUnique({ where: { id: "worker-heartbeat" } }),
      leaderInfo(),
      db.crawlJob.groupBy({ by: ["status"], _count: { _all: true } }),
      db.pipelineRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 10,
        select: {
          id: true, kind: true, trigger: true, status: true, startedAt: true, finishedAt: true,
          jobsTotal: true, jobsDone: true, jobsFailed: true, jobsSkipped: true,
          unisDiscovered: true, schsDiscovered: true, unisEnriched: true, schsEnriched: true,
          fieldsProvenanced: true,
        },
      }),
      db.pipelineSource.findMany({
        orderBy: [{ priority: "asc" }, { key: "asc" }],
        select: {
          key: true, name: true, tier: true, health: true, okCount: true, failCount: true,
          recordsYielded: true, lastCrawlAt: true, lastError: true, enabled: true, priority: true,
        },
      }),
      db.university.groupBy({ by: ["pipelineState"], _count: { _all: true } }),
      db.scholarship.groupBy({ by: ["pipelineState"], _count: { _all: true } }),
      db.pipelineObservation.findMany({
        orderBy: { updatedAt: "desc" },
        take: 20,
        select: { id: true, entityType: true, name: true, status: true, updatedAt: true, source: { select: { key: true } } },
      }),
      db.pipelineObservation.count({ where: { status: "quarantined" } }),
      db.crawlJob.count({ where: { status: "dead" } }),
      db.discoveryCandidate.groupBy({ by: ["status"], _count: { _all: true } }),
      db.discoveryCandidate.groupBy({ by: ["origin"], _count: { _all: true } }),
      db.pipelineState.findUnique({ where: { id: "discovery:stats" } }),
      db.pipelineState.findUnique({ where: { id: "discovery:coverage" } }),
      db.parserConfig.findMany({
        orderBy: { updatedAt: "desc" },
        take: 20,
        select: {
          id: true, sourceKey: true, domain: true, pageType: true, version: true,
          status: true, generator: true, testsPassed: true, testsFailed: true,
          recordCount: true, driftCount: true, lastDriftAt: true, updatedAt: true,
        },
      }),
    ]);

  const queue: Record<string, number> = {};
  for (const g of queueGroups) queue[g.status] = g._count._all;

  const stateCounts = (groups: { pipelineState: string; _count: { _all: number } }[]) => {
    const by: Record<string, number> = { machineVerified: 0, provisional: 0, needsReview: 0, unprocessed: 0 };
    let total = 0;
    for (const g of groups) {
      total += g._count._all;
      if (g.pipelineState === "machine-verified") by.machineVerified = g._count._all;
      else if (g.pipelineState === "provisional") by.provisional = g._count._all;
      else if (g.pipelineState === "needs_review") by.needsReview = g._count._all;
      else if (g.pipelineState === "unprocessed") by.unprocessed = g._count._all;
    }
    return { total, ...by };
  };

  let heartbeat: { at: string; processed?: number } | null = null;
  if (heartbeatRow) {
    try {
      const v = JSON.parse(heartbeatRow.value);
      if (v && typeof v.at === "string") heartbeat = v;
    } catch {
      /* corrupt heartbeat — honest null */
    }
  }

  return Response.json({
    workerHeartbeat: heartbeat,
    leader,
    queue,
    lastRuns,
    sourceHealth: sources,
    counts: { universities: stateCounts(uniStates), scholarships: stateCounts(schStates) },
    recentObservations: recentObs.map((o) => ({
      entityType: o.entityType,
      name: o.name,
      status: o.status,
      sourceKey: o.source.key,
      updatedAt: o.updatedAt,
    })),
    quarantined,
    dead,
    discovery: {
      candidates: Object.fromEntries(candByStatus.map((g) => [g.status, g._count._all])),
      byOrigin: Object.fromEntries(candByOrigin.map((g) => [g.origin, g._count._all])),
      stats: safeParse(discoveryStats?.value),
      coverage: safeParse(coverage?.value),
      parserConfigs: parserRows,
    },
  });
}

function safeParse(raw: string | undefined | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
