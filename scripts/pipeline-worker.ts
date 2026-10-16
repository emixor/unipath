/**
 * UniPath Data Pipeline — standalone long-running worker.
 *
 *   bun scripts/pipeline-worker.ts          # continuous loop (15s cadence)
 *   bun scripts/pipeline-worker.ts --once   # single bounded pass, then exit
 *                                           # (supervision-cron pattern)
 *
 * No port, no HTTP — control/status lives in the DB (PipelineState,
 * CrawlJob) and the /api/pipeline/* routes. Single-writer discipline via the
 * leader lease in src/lib/pipeline/leader.ts; WAL pragmas in bootstrap.
 * bun resolves the "@/..." tsconfig paths used by the pipeline modules.
 */
import { db } from "../src/lib/db";
import {
  bootstrapPipeline,
  runOnce,
  schedulerTick,
  pipelineEnabled,
  logLine,
} from "../src/lib/pipeline/engine";
import { releaseLeader } from "../src/lib/pipeline/leader";

const ONCE = process.argv.includes("--once");
const TICK_MS = 15_000;
const SCHEDULER_EVERY = 10; // schedulerTick on every 10th loop tick
const SHUTDOWN_GRACE_MS = 30_000;

const workerId = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
let stopping = false;
let sleepResolve: (() => void) | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    sleepResolve = resolve;
    setTimeout(resolve, ms);
  });
}

function wake() {
  try {
    sleepResolve?.();
  } catch {
    /* already resolved */
  }
}

async function heartbeat(processed: number) {
  await db.pipelineState.upsert({
    where: { id: "worker-heartbeat" },
    update: { value: JSON.stringify({ at: new Date().toISOString(), processed }) },
    create: { id: "worker-heartbeat", value: JSON.stringify({ at: new Date().toISOString(), processed }) },
  }).catch((e) => logLine("warn", "heartbeat failed", { error: String(e).slice(0, 200) }));
}

async function main() {
  logLine("info", ONCE ? "pipeline worker boot (once)" : "pipeline worker boot", { workerId, pid: process.pid });
  await bootstrapPipeline();

  let tick = 0;
  let totalProcessed = 0;
  while (!stopping) {
    tick++;
    if (!pipelineEnabled()) {
      logLine("info", "pipeline disabled (PIPELINE_ENABLED=false) — idle");
      if (ONCE) break;
      await sleep(TICK_MS);
      continue;
    }
    try {
      const r = await runOnce(workerId, { maxJobs: 4, budgetMs: 55_000 });
      totalProcessed += r.processed;
      await heartbeat(totalProcessed);
      if (tick % SCHEDULER_EVERY === 0) {
        await schedulerTick();
      }
    } catch (e) {
      // The loop must survive anything a single tick can throw.
      logLine("error", "tick crashed (isolated)", { error: String(e).slice(0, 300) });
    }
    if (ONCE) break;
    if (stopping) break;
    await sleep(TICK_MS);
  }

  logLine("info", ONCE ? "pipeline worker done" : "pipeline worker stopping", { workerId, totalProcessed });
  await releaseLeader(workerId);
  await db.$disconnect().catch(() => {});
  process.exit(0);
}

// Graceful shutdown: stop claiming, let the in-flight job finish (bounded by
// runOnce's budget), release the leader lease, exit 0. A hard 30s cap keeps a
// wedged fetch from outliving the supervisor's patience — an abandoned lease
// is recovered by schedulerTick's expired-lease release.
process.on("SIGTERM", () => {
  logLine("info", "SIGTERM received — draining", { workerId });
  stopping = true;
  wake();
  setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
});
process.on("SIGINT", () => {
  logLine("info", "SIGINT received — draining", { workerId });
  stopping = true;
  wake();
  setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
});

main().catch((e) => {
  logLine("error", "worker boot failed", { error: String(e).slice(0, 400) });
  process.exit(1);
});
