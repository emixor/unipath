/**
 * UniPath Data Pipeline — engine: durable queue, lease-based claiming,
 * per-job stage pipeline (fetch → stage → publish) and the bounded scheduler.
 *
 * Design invariants (docs/pipeline/AUDIT.md + Task 23 brief):
 *  - SINGLE-FLIGHT: runOnce() takes the leader lease (leader.ts) — SQLite has
 *    no advisory locks, so the PipelineState row CAS *is* the lock.
 *  - TWO-STEP PUBLISH: staging and publishing are separate steps; a crash
 *    between them costs nothing (worst case a staged observation publishes on
 *    the next tick). publishObservation() (B-2) owns the live-row merge.
 *  - HONESTY: failures are recorded (lastError ≤500 chars, errorClass), the
 *    kill switch (PIPELINE_ENABLED="false") is checked at every entry, and no
 *    number in the status surface is invented.
 *  - BOUNDED: every scheduler branch has caps; backoff caps at 60 min.
 */
import { createHash } from "crypto";
import type { Prisma } from "@prisma/client";
import type { CrawlJob, PipelineSource } from "@prisma/client";
import { db } from "@/lib/db";
import type { AdapterContext, AdapterOutput, FetchResult, JobSpec } from "./types";
import { isUniRecord } from "./types";
import { politeFetch, FetchError } from "./fetcher";
import { CircuitBreaker, classifyHttpStatus } from "./circuit";
import { ensureRegistry, seedSourceFor } from "./registry";
import { getAdapter } from "./adapters";
import { publishObservation, publishProgramme } from "./publish";
import { writeProvenance } from "./provenance-writer";
import { recordHash } from "./entity-resolution";
import type { FieldClaim } from "./types";
import { acquireLeader, renewLeader, releaseLeader } from "./leader";

/* ————— constants ————— */
const LEASE_MS = 120_000;            // claim lease; expiry ⇒ scheduler re-queues
const MAX_BACKOFF_MS = 60 * 60_000;  // 60 min cap on any retry delay
const VERIFY_HORIZON_DAYS = 60;      // deadline proximity window for verify jobs
const REVERIFY_AFTER_DAYS = 30;      // stale FieldProvenance re-verify age
const DEFAULT_RECRAWL_HOURS: Record<number, number> = { 1: 72, 2: 24, 3: 168 };
// autonomous discovery cycles (KV-gated; spec §15 job classes)
const DISCOVERY_ASSESS_EVERY_MIN = 10;
const DISCOVERY_CHANNELS_EVERY_MIN = 30;
const DISCOVERY_COVERAGE_EVERY_H = 6;
const PARSER_MAINTENANCE_EVERY_H = 6;

/* ————— kill switch + logging ————— */

/** Pipeline master switch: everything is a no-op when PIPELINE_ENABLED="false". */
export function pipelineEnabled(): boolean {
  return process.env.PIPELINE_ENABLED !== "false";
}

/** Structured JSON log line to stdout (the worker's log contract). */
export function logLine(level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...(extra ?? {}) }));
}

/* ————— small helpers ————— */

/** Deterministic JSON (sorted keys) — dedup keys and hashes stay stable. */
function stableStringify(value: unknown): string {
  const walk = (v: any): any => {
    if (v === null || typeof v !== "object") return typeof v === "undefined" ? null : v;
    if (Array.isArray(v)) return v.map(walk);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
    return out;
  };
  try {
    const s = JSON.stringify(walk(value));
    return s === undefined ? "{}" : s;
  } catch {
    return "{}";
  }
}

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function parseJsonSafe(raw: string | null | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/* ————— test seam ————— */

type FetchFn = AdapterContext["fetch"];
/**
 * Test-only seam. The real AdapterContext always uses politeFetch (SSRF guard,
 * robots, caps). Tests inject a passthrough so fixtures can run on 127.0.0.1 —
 * the SSRF guard is INTENTIONALLY bypassed in this injected seam only; real
 * runtime paths (worker, API tick) always keep politeFetch.
 */
let testFetchOverride: FetchFn | null = null;
export function __testInjectFetch(fn: typeof politeFetch | FetchFn | null): void {
  testFetchOverride = fn as FetchFn | null;
}

/* ————— circuit breakers (engine-owned per source) ————— */

// B-1's CircuitBreaker is a pure state machine (no per-domain registry), so
// the engine owns one per source key: 5 consecutive failures → open for 2 min.
// It never replaces failCount/health escalation — it only keeps a single
// success from flipping health back to "healthy" while the breaker is open.
const breakers = new Map<string, CircuitBreaker>();
function breakerFor(sourceKey: string): CircuitBreaker | null {
  try {
    let br = breakers.get(sourceKey);
    if (!br) {
      br = new CircuitBreaker({ failThreshold: 5, openMs: 120_000 });
      breakers.set(sourceKey, br);
    }
    return br;
  } catch {
    return null; // fail open — failCount/health still protects the source
  }
}
function breakerOpen(sourceKey: string): boolean {
  const br = breakerFor(sourceKey);
  try {
    return br ? !br.canPass() : false;
  } catch {
    return false;
  }
}

/* ————— error classification ————— */

const ERROR_CLASSES = new Set(["transient", "permanent", "policy", "parse", "db", "quota"]);

interface ClassifiedError {
  errorClass: string;
  retryAfterMs?: number;
  message: string;
}

function classifyError(e: unknown): ClassifiedError {
  if (e instanceof FetchError) {
    const fe = e as unknown as { errorClass?: string; status?: number; retryAfterMs?: number; message?: string };
    let cls = fe.errorClass && ERROR_CLASSES.has(fe.errorClass) ? fe.errorClass : "";
    if (!cls) {
      try {
        const mapped = classifyHttpStatus(fe.status ?? 0);
        cls = mapped && ERROR_CLASSES.has(String(mapped)) ? String(mapped) : "transient";
      } catch {
        cls = "transient";
      }
    }
    return { errorClass: cls, retryAfterMs: typeof fe.retryAfterMs === "number" ? fe.retryAfterMs : undefined, message: fe.message ?? String(e) };
  }
  return { errorClass: "transient", message: String(e) };
}

/* ————— job specs ————— */

export interface EnqueueSpec {
  sourceKey: string;
  kind: "discover" | "fetch" | "verify" | "enrich";
  url?: string;
  payload?: Record<string, unknown>;
  priority?: number;
}

function sourceFlavor(source: PipelineSource): "openalex" | "wikidata" | "ror" | "portal" | "official-site" | "discovery" {
  const hay = `${source.key} ${source.adapter}`.toLowerCase();
  if (source.adapter === "discovery") return "discovery";
  if (hay.includes("openalex")) return "openalex";
  if (hay.includes("wikidata")) return "wikidata";
  if (hay.includes("ror")) return "ror";
  if (hay.includes("official") || hay.includes("official-site")) return "official-site";
  return "portal";
}

/** Initial discovery job shape per source flavor (Task-23 payload contract). */
export function initialJobSpec(source: PipelineSource): EnqueueSpec {
  const flavor = sourceFlavor(source);
  const payload =
    flavor === "discovery" ? { stage: "channels" }
    : flavor === "openalex" ? { cursor: "*", perPage: 200 }
    : flavor === "wikidata" ? { entity: "university", batch: 800 }
    : flavor === "ror" ? { mode: "enrich" }
    : flavor === "official-site" ? { batch: 20 }
    : { stage: "scan" };
  return {
    sourceKey: source.key,
    kind: "discover",
    url: source.entryUrl || undefined,
    payload,
    priority: source.priority,
  };
}

function entityHintFor(source: PipelineSource): string {
  const flavor = sourceFlavor(source);
  return flavor === "portal" ? "scholarship" : "university";
}

function recrawlHoursFor(source: PipelineSource, hoursByKey: Map<string, number>): number {
  const override = hoursByKey.get(source.key);
  if (override && override > 0) return override;
  const seeded = seedSourceFor(source.key)?.recrawlHours;
  if (seeded && seeded > 0) return seeded;
  return DEFAULT_RECRAWL_HOURS[source.tier] ?? 48;
}

/* ————— bootstrap ————— */

let pragmasApplied = false;

/**
 * Idempotent boot: WAL pragmas, source registry, initial discovery jobs.
 * Safe to call on every worker start and before every inline tick.
 */
export async function bootstrapPipeline(): Promise<void> {
  if (!pipelineEnabled()) return;

  if (!pragmasApplied) {
    try {
      // PRAGMA journal_mode returns a result row ("wal") — SQLite rejects
      // Execute-with-results, so these must go through queryRawUnsafe.
      await db.$queryRawUnsafe("PRAGMA journal_mode=WAL;");
      await db.$queryRawUnsafe("PRAGMA busy_timeout=5000;");
      pragmasApplied = true;
      logLine("info", "sqlite pragmas applied (WAL, busy_timeout=5000)");
    } catch (e) {
      // WAL is a performance property, not a correctness one — never block boot.
      logLine("warn", "sqlite pragmas failed (continuing)", { error: String(e).slice(0, 200) });
    }
  }

  try {
    await ensureRegistry(db);
  } catch (e) {
    logLine("error", "ensureRegistry failed", { error: String(e).slice(0, 300) });
  }

  // Initial discovery jobs — dedup in enqueueJobs makes this idempotent, and
  // the recrawl window stops every worker restart from re-enqueueing a full
  // crawl of recently-crawled sources.
  await enqueueInitialJobs({ force: false });
}

/**
 * Enqueue the initial job set for all enabled sources.
 * force=false (boot): skips sources crawled inside their recrawl window.
 * force=true  (manual "full" trigger): only the active-job dedup applies, and
 * a manual trigger revives degraded/quarantined sources (failCount reset).
 */
export async function enqueueInitialJobs(opts?: { force?: boolean; limit?: number }): Promise<number> {
  const force = opts?.force ?? false;
  const sources = await db.pipelineSource.findMany({ where: { enabled: true } });
  const hoursByKey = await loadRecrawlHours();
  const specs: EnqueueSpec[] = [];
  for (const source of sources) {
    if (!force) {
      const hours = recrawlHoursFor(source, hoursByKey);
      if (source.lastCrawlAt && Date.now() - source.lastCrawlAt.getTime() < hours * 3_600_000) continue;
      // Anti-spam guard: a FAILING source never sets lastCrawlAt, so without
      // this check every worker boot would enqueue a fresh job for it
      // (dead-letter spam). Rate boot-time retries to one per 30 minutes.
      if (source.lastAttemptAt && Date.now() - source.lastAttemptAt.getTime() < 30 * 60_000) continue;
    }
    if (force) {
      // Manual triggers can revive: quarantine pauses AUTO-scheduling only.
      await db.pipelineSource.update({
        where: { id: source.id },
        data: { failCount: 0, health: source.health === "quarantined" ? "unknown" : source.health },
      }).catch(() => {});
    }
    specs.push(initialJobSpec(source));
  }
  const bounded = typeof opts?.limit === "number" ? specs.slice(0, Math.max(opts.limit, 0)) : specs;
  return enqueueJobs(null, bounded);
}

async function loadRecrawlHours(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const states = await db.pipelineState.findMany({ where: { id: { startsWith: "recrawl:" } } });
    for (const st of states) {
      const hours = parseJsonSafe(st.value).hours;
      if (typeof hours === "number" && hours > 0) out.set(st.id.slice("recrawl:".length), hours);
    }
  } catch {
    /* defaults apply */
  }
  return out;
}

/* ————— queue: enqueue / claim ————— */

/**
 * Durable enqueue. Skips an identical (sourceId, kind, url, payload) job that
 * is queued/running — re-enqueue storms and scheduler duplicates become
 * no-ops. Returns the number of rows actually created.
 */
export async function enqueueJobs(runId: string | null, jobs: EnqueueSpec[]): Promise<number> {
  let created = 0;
  for (const spec of jobs) {
    const source = await db.pipelineSource.findUnique({ where: { key: spec.sourceKey } });
    if (!source) {
      logLine("warn", "enqueue skipped: unknown sourceKey", { sourceKey: spec.sourceKey });
      continue;
    }
    const url = spec.url ?? "";
    const payloadJson = stableStringify(spec.payload ?? {});
    const dup = await db.crawlJob.findFirst({
      where: { sourceId: source.id, kind: spec.kind, url, payload: payloadJson, status: { in: ["queued", "running"] } },
      select: { id: true },
    });
    if (dup) continue;
    await db.crawlJob.create({
      data: {
        runId: runId ?? undefined,
        sourceId: source.id,
        kind: spec.kind,
        url,
        payload: payloadJson,
        entityHint: entityHintFor(source),
        priority: spec.priority ?? source.priority,
      },
    });
    created++;
  }
  return created;
}

/**
 * Lease-based claim. Candidates are selected, then each is won via a CAS on
 * `status: "queued"` — updateMany count===1 means THIS worker owns the lease;
 * losers (another worker was faster) are silently skipped.
 */
export async function claimJobs(workerId: string, limit: number = 4, runId?: string): Promise<CrawlJob[]> {
  const now = new Date();
  // Crash recovery (spec 10.4): a job whose worker died mid-flight has an
  // expired lease. Reclaiming must not depend on a scheduler tick — do it
  // here, first, so any fresh worker can pick the work up immediately.
  // CAS on status keeps this safe if the "dead" worker briefly wakes up.
  await db.crawlJob.updateMany({
    where: { status: "running", leaseUntil: { lt: now } },
    data: { status: "queued", leasedBy: "", leasedAt: null, leaseUntil: null },
  });
  const candidates = await db.crawlJob.findMany({
    where: {
      status: "queued",
      nextRunAt: { lte: now },
      // quarantined sources pause auto-scheduling; the enabled flag stays user-controlled
      source: { enabled: true, health: { not: "quarantined" } },
    },
    orderBy: [{ priority: "asc" }, { updatedAt: "asc" }],
    take: Math.min(Math.max(limit, 1) * 3, 24),
    select: { id: true },
  });
  const claimed: CrawlJob[] = [];
  for (const c of candidates) {
    if (claimed.length >= Math.max(limit, 1)) break;
    const res = await db.crawlJob.updateMany({
      where: { id: c.id, status: "queued" },
      data: {
        status: "running",
        leasedBy: workerId,
        leasedAt: now,
        leaseUntil: new Date(Date.now() + LEASE_MS),
        attempts: { increment: 1 },
        ...(runId ? { runId } : {}),
      },
    });
    if (res.count !== 1) continue; // lost the race
    const job = await db.crawlJob.findUnique({ where: { id: c.id } });
    if (job) claimed.push(job);
  }
  return claimed;
}

/* ————— execution ————— */

function buildFetch(source: PipelineSource): FetchFn {
  if (testFetchOverride) {
    const override = testFetchOverride;
    return (url, init) => override(url, init as any);
  }
  return (url, init) =>
    // 28s: several official portals (e.g. campusfrance.org from this sandbox)
    // need >20s for a cold HTML fetch; the job budget (55s) still bounds the
    // whole job, and the fetcher's own AbortController bounds the request.
    politeFetch(url, { ...(init as any), sourceKey: source.key, rateMs: source.rateMs, timeoutMs: 28_000 });
}

/** The full stage pipeline for ONE job. Never throws — failures come back as
 *  { ok:false, errorClass } after the job row + source health are updated. */
export async function executeJob(job: CrawlJob, workerId: string): Promise<{ ok: boolean; errorClass?: string }> {
  const source = await db.pipelineSource.findUnique({ where: { id: job.sourceId } });
  if (!source) {
    await db.crawlJob.update({
      where: { id: job.id },
      data: { status: "dead", lastError: "source row vanished", errorClass: "permanent", leasedBy: "", leaseUntil: null },
    }).catch(() => {});
    return { ok: false, errorClass: "permanent" };
  }

  // 1. Adapter resolution — missing adapter is a permanent failure.
  let adapter: ReturnType<typeof getAdapter>;
  try {
    adapter = getAdapter(source.adapter);
  } catch (e) {
    return failJob(job, source, { errorClass: "permanent", message: `adapter "${source.adapter}" unavailable: ${String(e).slice(0, 120)}` }, 0, []);
  }
  if (!adapter) {
    return failJob(job, source, { errorClass: "permanent", message: `no adapter registered for "${source.adapter}"` }, 0, []);
  }

  // 2. Adapter context — fetch is the ONLY way out to the network; db is the
  //    ONLY way out to the database (discovery adapter owns its writes).
  const logs: string[] = [];
  // active declarative parser config (spec §7.3): when the source has one,
  // generic adapters prefer it over heuristic extraction.
  let parserConfig: AdapterContext["parserConfig"] = null;
  if (source.configVersion > 0) {
    try {
      const pc = await db.parserConfig.findFirst({
        where: { sourceKey: source.key, version: source.configVersion, status: "active" },
        select: { id: true, pageType: true, config: true },
      });
      if (pc) {
        parserConfig = { id: pc.id, pageType: pc.pageType, data: JSON.parse(pc.config) };
      }
    } catch {
      parserConfig = null; // corrupt config → honest heuristic fallback
    }
  }
  const ctx: AdapterContext = {
    sourceKey: source.key,
    now: new Date(),
    fetch: buildFetch(source),
    db,
    parserConfig,
    log: (level, msg) => {
      logs.push(`${level}: ${String(msg).slice(0, 240)}`);
      if (logs.length > 10) logs.shift();
    },
  };
  const payload = parseJsonSafe(job.payload);

  // 3. Run the adapter. FetchError ⇒ classified; anything else ⇒ transient
  //    (bounded by maxAttempts either way).
  const t0 = Date.now();
  let out: AdapterOutput;
  try {
    out = await adapter.run(ctx, {
      jobId: job.id,
      sourceKey: source.key,
      kind: job.kind as JobSpec["kind"],
      url: job.url,
      payload,
    });
  } catch (e) {
    return await failJob(job, source, classifyError(e), Date.now() - t0, logs);
  }

  // 4. Stage records (sourceId, entityKey) — idempotent upserts. raw carries
  //    the { record, claims } wrapper (B-2's staging convention) so publish
  //    can write field-level provenance; contentHash is B-2's recordHash of
  //    the bare record so their published-idempotence check matches exactly.
  const claimsByEntity = new Map<string, FieldClaim[]>();
  for (const c of out.claims ?? []) {
    const list = claimsByEntity.get(c.entityKey) ?? [];
    list.push(c);
    claimsByEntity.set(c.entityKey, list);
  }
  const now = new Date();
  const metrics = { created: 0, updated: 0, unchanged: 0, unisPublished: 0, unisUpdated: 0, schsPublished: 0, schsUpdated: 0, fieldsProvenanced: 0 };
  for (const record of out.records ?? []) {
    if (!record || !record.entityKey || !record.name) {
      metrics.unchanged++;
      continue;
    }
    const entityType = isUniRecord(record) ? "university" : "scholarship";
    const recordHashHex = recordHash(record);
    const rawJson = stableStringify({ record, claims: claimsByEntity.get(record.entityKey) ?? [] });
    try {
      const existing = await db.pipelineObservation.findUnique({
        where: { sourceId_entityKey: { sourceId: source.id, entityKey: record.entityKey } },
      });
      if (!existing) {
        await db.pipelineObservation.create({
          data: {
            jobId: job.id,
            sourceId: source.id,
            entityType,
            entityKey: record.entityKey,
            entityUrl: record.sourceUrl ?? "",
            name: record.name,
            raw: rawJson,
            status: "staged",
            contentHash: recordHashHex,
            firstSeenAt: now,
            updatedAt: now,
          },
        });
        metrics.created++;
      } else if (existing.contentHash !== recordHashHex) {
        // Content changed → back through the publish gate (quarantined and
        // rejected records get one more chance; published ones re-merge).
        await db.pipelineObservation.update({
          where: { id: existing.id },
          data: {
            jobId: job.id,
            name: record.name,
            entityUrl: record.sourceUrl ?? "",
            raw: rawJson,
            contentHash: recordHashHex,
            status: "staged",
            rejectReason: "",
            updatedAt: now,
          },
        });
        metrics.updated++;
      } else {
        await db.pipelineObservation.update({ where: { id: existing.id }, data: { jobId: job.id, updatedAt: now } });
        metrics.unchanged++;
      }
    } catch (e) {
      // One bad record must not fail the whole job.
      logLine("warn", "staging failed for record", { jobId: job.id, entityKey: record.entityKey, error: String(e).slice(0, 200) });
      metrics.unchanged++;
    }
  }

  // 4b. Direct entity-scoped claims (verification path). Claims whose
  // entityKey is "university:<live-id>" or "scholarship:<live-id>" refer to
  // ALREADY-PUBLISHED entities (e.g. official-site verify pass) — they skip
  // staging entirely and write provenance straight to the evidence table.
  // Identity is established by the caller (it read the live row), so the
  // publish gate has nothing to decide here.
  const tally = { published: 0, updated: 0, skipped: 0, quarantined: 0, rejected: 0, fieldsWritten: 0 };
  for (const claim of out.claims ?? []) {
    const m = /^(university|scholarship):(c[a-z0-9]+)$/.exec(claim.entityKey);
    if (!m) continue;
    try {
      const written = await writeProvenance(m[1] as "university" | "scholarship", m[2], [claim], source.key);
      if (written > 0) {
        tally.fieldsWritten += written;
        metrics.fieldsProvenanced = (metrics.fieldsProvenanced ?? 0) + written;
        // A verified-official claim on a live row upgrades its pipeline state
        // honestly: machine evidence exists, human semantics untouched.
        if (m[1] === "university") {
          await db.university.updateMany({
            where: { id: m[2], pipelineState: { in: ["unprocessed", "provisional", "machine-verified"] } },
            data: { pipelineState: "machine-verified" },
          });
        }
      }
    } catch (e) {
      logLine("warn", "direct provenance write failed", { jobId: job.id, entityKey: claim.entityKey, error: String(e).slice(0, 160) });
    }
  }

  // 5. Publish — separate step, never the same transaction as staging.
  //    Candidates: observations staged BY THIS JOB (staged status; a
  //    quarantined observation only re-enters via the hash-change path above).
  const staged = await db.pipelineObservation.findMany({
    where: { jobId: job.id, status: "staged" },
    select: { id: true, entityType: true },
  });
  for (const obs of staged) {
    try {
      const res = await publishObservation(obs.id);
      if (res.action === "published") {
        tally.published++;
        if (obs.entityType === "university") metrics.unisPublished++;
        else metrics.schsPublished++;
      } else if (res.action === "updated") {
        tally.updated++;
        if (obs.entityType === "university") metrics.unisUpdated++;
        else metrics.schsUpdated++;
      } else if (res.action === "quarantined") tally.quarantined++;
      else if (res.action === "rejected") tally.rejected++;
      else tally.skipped++;
      tally.fieldsWritten += res.fieldsWritten?.length ?? 0;
    } catch (e) {
      // A crashed publish leaves the observation staged — next tick retries it.
      logLine("error", "publishObservation threw", { observationId: obs.id, error: String(e).slice(0, 200) });
    }
  }

  // 5b. Programmes (spec §11): extracted programme rows bound to known
  //     universities publish through their own mini-gate.
  for (const group of out.programmes ?? []) {
    let uniId = group.universityId ?? "";
    if (!uniId && group.universitySlug) {
      const uni = await db.university.findUnique({ where: { slug: group.universitySlug }, select: { id: true } });
      uniId = uni?.id ?? "";
    }
    if (!uniId) continue; // programmes only ever attach to known universities
    let written = 0;
    for (const p of group.programmes.slice(0, 40)) {
      try {
        const r = await publishProgramme(uniId, p, source.key, job.url || source.entryUrl);
        if (r.action === "published" || r.action === "updated") written += 1;
      } catch (e) {
        logLine("warn", "publishProgramme failed", { error: String(e).slice(0, 160) });
      }
    }
    if (written > 0) {
      metrics.fieldsProvenanced = (metrics.fieldsProvenanced ?? 0) + written;
      logLine("info", "programmes published", { source: source.key, universityId: uniId, written });
    }
  }

  // 6. Pagination follow-up (done:true ⇒ no follow-up).
  let followUps = 0;
  if (out.done !== true && out.nextPayload && Object.keys(out.nextPayload).length > 0) {
    followUps = await enqueueJobs(null, [
      { sourceKey: source.key, kind: "discover", url: job.url, payload: { ...payload, ...out.nextPayload } },
    ]);
  }

  // 7. Job + source success bookkeeping.
  const finishedAt = new Date();
  const durationMs = Date.now() - t0;
  await db.crawlJob.update({
    where: { id: job.id },
    data: {
      status: "done",
      resultCount: out.records?.length ?? 0,
      durationMs,
      errorClass: "",
      lastError: "",
      leasedBy: "",
      leaseUntil: null,
    },
  });
  const sourceData: Prisma.PipelineSourceUpdateInput = {
    lastCrawlAt: finishedAt,
    lastAttemptAt: finishedAt,
    okCount: { increment: 1 },
    failCount: 0,
    recordsYielded: { increment: out.records?.length ?? 0 },
  };
  if (metrics.created + metrics.updated > 0) sourceData.lastChangeAt = finishedAt;
  // Breaker consulted BEFORE recording the success: a single half-open probe
  // passing must not declare the source healthy behind its own back.
  if (breakerOpen(source.key)) {
    sourceData.health = "degraded";
  } else {
    breakerFor(source.key)?.recordSuccess();
    sourceData.health = "healthy";
  }
  await db.pipelineSource.update({ where: { id: source.id }, data: sourceData }).catch(() => {});

  // 9. Run counters (only jobs enqueued under a PipelineRun carry them).
  if (job.runId) {
    await db.pipelineRun.update({
      where: { id: job.runId },
      data: {
        jobsDone: { increment: 1 },
        jobsSkipped: { increment: tally.skipped },
        unisDiscovered: { increment: metrics.unisPublished },
        schsDiscovered: { increment: metrics.schsPublished },
        unisEnriched: { increment: metrics.unisUpdated },
        schsEnriched: { increment: metrics.schsUpdated },
        fieldsProvenanced: { increment: tally.fieldsWritten },
      },
    }).catch(() => {});
    await closeRunIfFinished(job.runId, finishedAt);
  }

  logLine("info", "job done", {
    jobId: job.id, workerId, source: source.key, kind: job.kind,
    staged: out.records?.length ?? 0, created: metrics.created, updated: metrics.updated,
    unchanged: metrics.unchanged, published: tally.published, updatedLive: tally.updated,
    quarantined: tally.quarantined, rejected: tally.rejected, followUps,
    durationMs,
  });
  return { ok: true };
}

/** Failure path: classify, back off (or DLQ), track source health. */
async function failJob(
  job: CrawlJob,
  source: PipelineSource,
  err: ClassifiedError,
  durationMs: number,
  logs: string[],
): Promise<{ ok: false; errorClass: string }> {
  const attempts = job.attempts; // claim already incremented
  const noRetry = err.errorClass === "permanent" || err.errorClass === "policy";
  const dead = noRetry || attempts >= job.maxAttempts;
  let nextRunAt: Date | undefined;
  if (!dead) {
    if (typeof err.retryAfterMs === "number" && err.retryAfterMs > 0) {
      nextRunAt = new Date(Date.now() + Math.min(err.retryAfterMs, MAX_BACKOFF_MS));
    } else {
      const backoff = Math.min(MAX_BACKOFF_MS, Math.pow(2, attempts) * 30_000) * (0.5 + Math.random());
      nextRunAt = new Date(Date.now() + backoff);
    }
  }
  const errMsg = [err.message.slice(0, 300), ...logs].join(" | ").slice(0, 500);
  await db.crawlJob.update({
    where: { id: job.id },
    data: {
      status: dead ? "dead" : "queued",
      lastError: errMsg,
      errorClass: err.errorClass,
      nextRunAt,
      durationMs,
      leasedBy: "",
      leaseUntil: null,
    },
  }).catch(() => {});

  // Source health: consecutive failures degrade (3) then quarantine (8);
  // the per-source breaker also counts this failure toward its own trip.
  breakerFor(source.key)?.recordFailure();
  const failCount = source.failCount + 1;
  const health = failCount >= 8 ? "quarantined" : failCount >= 3 ? "degraded" : source.health;
  await db.pipelineSource.update({
    where: { id: source.id },
    data: { lastAttemptAt: new Date(), failCount, health, lastError: errMsg },
  }).catch(() => {});

  if (job.runId) {
    await db.pipelineRun.update({ where: { id: job.runId }, data: { jobsFailed: { increment: 1 } } }).catch(() => {});
    await closeRunIfFinished(job.runId, new Date());
  }

  logLine("warn", "job failed", {
    jobId: job.id, source: source.key, kind: job.kind,
    errorClass: err.errorClass, attempts, dead, nextRunAt: nextRunAt?.toISOString() ?? null,
    error: errMsg.slice(0, 200),
  });
  return { ok: false, errorClass: err.errorClass };
}

async function closeRunIfFinished(runId: string, finishedAt: Date) {
  const remaining = await db.crawlJob.count({ where: { runId, status: { in: ["queued", "running"] } } });
  if (remaining === 0) {
    await db.pipelineRun.updateMany({ where: { id: runId, status: "running" }, data: { status: "done", finishedAt } }).catch(() => {});
  }
}

/* ————— scheduler ————— */

/** (d) Crash recovery: running jobs whose lease expired go back to queued. */
async function releaseExpiredLeases(): Promise<number> {
  const res = await db.crawlJob.updateMany({
    where: { status: "running", leaseUntil: { lt: new Date() } },
    data: { status: "queued", leasedBy: "", leasedAt: null, leaseUntil: null },
  });
  if (res.count > 0) logLine("info", "expired leases released", { count: res.count });
  return res.count;
}

/** (a) Re-enqueue due discovery jobs per source recrawl window. */
async function reenqueueDueRecrawls(): Promise<number> {
  const sources = await db.pipelineSource.findMany({ where: { enabled: true, health: { not: "quarantined" } } });
  const hoursByKey = await loadRecrawlHours();
  let created = 0;
  for (const source of sources) {
    const hours = recrawlHoursFor(source, hoursByKey);
    if (source.lastCrawlAt && Date.now() - source.lastCrawlAt.getTime() < hours * 3_600_000) continue;
    const active = await db.crawlJob.findFirst({
      where: { sourceId: source.id, kind: "discover", status: { in: ["queued", "running"] } },
      select: { id: true },
    });
    if (active) continue;
    const spec = initialJobSpec(source);
    await db.crawlJob.create({
      data: {
        sourceId: source.id,
        kind: spec.kind,
        url: spec.url ?? "",
        payload: stableStringify(spec.payload ?? {}),
        entityHint: entityHintFor(source),
        priority: spec.priority ?? source.priority,
      },
    });
    created++;
  }
  if (created > 0) logLine("info", "recrawl jobs enqueued", { count: created });
  return created;
}

/** (b) Deadline proximity: scholarships closing ≤60d get verify jobs. */
async function deadlineProximityVerify(): Promise<number> {
  const now = Date.now();
  const horizon = now + VERIFY_HORIZON_DAYS * 86_400_000;
  const due = await db.scholarship.findMany({
    where: { deadline: { not: null, gte: new Date(now), lte: new Date(horizon) } },
    select: { id: true, url: true },
    take: 100,
    orderBy: { deadline: "asc" },
  });
  let created = 0;
  for (const sch of due) {
    if (!sch.url) continue;
    const prov = await db.fieldProvenance.findFirst({
      where: { entityType: "scholarship", entityId: sch.id, field: "deadline" },
      select: { sourceKey: true },
    });
    if (!prov) continue; // no attributable source — never invent one
    const source = await db.pipelineSource.findUnique({ where: { key: prov.sourceKey } });
    if (!source || !source.enabled || source.health === "quarantined") continue;
    const active = await db.crawlJob.findFirst({
      where: { sourceId: source.id, kind: "verify", url: sch.url, status: { in: ["queued", "running"] } },
      select: { id: true },
    });
    if (active) continue;
    await db.crawlJob.create({
      data: {
        sourceId: source.id,
        kind: "verify",
        url: sch.url,
        payload: stableStringify({ scholarshipId: sch.id, stage: "verify" }),
        entityHint: "scholarship",
        priority: 20, // time-sensitive: ahead of bulk discovery (default 50)
      },
    });
    created++;
  }
  if (created > 0) logLine("info", "deadline verify jobs enqueued", { count: created });
  return created;
}

/** (c) Stale reverify: deadline provenance untouched >30d (cap 50/tick). */
async function staleReverify(): Promise<number> {
  const cutoff = new Date(Date.now() - REVERIFY_AFTER_DAYS * 86_400_000);
  const stale = await db.fieldProvenance.findMany({
    where: { entityType: "scholarship", field: "deadline", lastVerifiedAt: { lt: cutoff } },
    select: { entityId: true, sourceKey: true },
    take: 200,
    orderBy: { lastVerifiedAt: "asc" },
  });
  let created = 0;
  for (const prov of stale) {
    if (created >= 50) break;
    const sch = await db.scholarship.findUnique({ where: { id: prov.entityId }, select: { url: true, deadline: true } });
    if (!sch?.url || !sch.deadline) continue;
    const source = await db.pipelineSource.findUnique({ where: { key: prov.sourceKey } });
    if (!source || !source.enabled || source.health === "quarantined") continue;
    const active = await db.crawlJob.findFirst({
      where: { sourceId: source.id, kind: "verify", url: sch.url, status: { in: ["queued", "running"] } },
      select: { id: true },
    });
    if (active) continue;
    await db.crawlJob.create({
      data: {
        sourceId: source.id,
        kind: "verify",
        url: sch.url,
        payload: stableStringify({ scholarshipId: prov.entityId, stage: "reverify" }),
        entityHint: "scholarship",
        priority: 30,
      },
    });
    created++;
  }
  if (created > 0) logLine("info", "stale reverify jobs enqueued", { count: created });
  return created;
}

/** (e) Bounded hygiene: done jobs >30d (cap 500), quarantined obs >90d (cap 200). */
async function cleanupOld(): Promise<{ jobs: number; observations: number }> {
  const jobsOld = await db.crawlJob.findMany({
    where: { status: "done", updatedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } },
    select: { id: true },
    take: 500,
  });
  if (jobsOld.length) await db.crawlJob.deleteMany({ where: { id: { in: jobsOld.map((j) => j.id) } } });

  const obsOld = await db.pipelineObservation.findMany({
    where: { status: "quarantined", updatedAt: { lt: new Date(Date.now() - 90 * 86_400_000) } },
    select: { id: true },
    take: 200,
  });
  if (obsOld.length) await db.pipelineObservation.deleteMany({ where: { id: { in: obsOld.map((o) => o.id) } } });

  return { jobs: jobsOld.length, observations: obsOld.length };
}

/* ————— autonomous discovery cycles (spec §15 job classes) ————— */

/** KV-gated cadence: enqueue a job for the discovery source at most every X. */
async function gatedEnqueue(
  gateKey: string,
  intervalMs: number,
  payload: Record<string, unknown>,
): Promise<number> {
  const now = Date.now();
  const last = await db.pipelineState.findUnique({ where: { id: gateKey }, select: { value: true } });
  const lastMs = last ? Number(last.value) || 0 : 0;
  if (now - lastMs < intervalMs) return 0;
  const src = await db.pipelineSource.findUnique({ where: { key: "unipath.discovery" } });
  if (!src || !src.enabled) return 0;
  // one active job per stage — duplicate suppression (spec §15.2)
  const stage = String(payload.stage ?? "channels");
  const active = await db.crawlJob.findFirst({
    where: { sourceId: src.id, status: { in: ["queued", "running"] }, payload: { contains: `"stage":"${stage}"` } },
    select: { id: true },
  });
  if (active) return 0;
  await db.crawlJob.create({
    data: {
      sourceId: src.id,
      kind: "discover",
      url: "",
      payload: stableStringify(payload),
      entityHint: "university",
      priority: 18, // just under deadline verifies, ahead of bulk crawls
    },
  });
  await db.pipelineState.upsert({
    where: { id: gateKey },
    update: { value: String(now) },
    create: { id: gateKey, value: String(now) },
  });
  return 1;
}

/** (f) assess due candidates every DISCOVERY_ASSESS_EVERY_MIN minutes. */
async function discoveryAssessCycle(): Promise<number> {
  // cheap pre-check: are there candidates to assess at all?
  const due = await db.discoveryCandidate.count({
    where: {
      status: { in: ["discovered", "queued", "approved", "temporarily_unavailable", "needs_review"] },
      OR: [{ reassessAt: null }, { reassessAt: { lte: new Date() } }],
    },
  });
  if (due === 0) return 0;
  return gatedEnqueue("discovery:assess:gate", DISCOVERY_ASSESS_EVERY_MIN * 60_000, { stage: "assess", limit: 12 });
}

/** (g) run discovery channels every DISCOVERY_CHANNELS_EVERY_MIN minutes. */
async function discoveryChannelsCycle(): Promise<number> {
  return gatedEnqueue("discovery:channels:gate", DISCOVERY_CHANNELS_EVERY_MIN * 60_000, { stage: "channels", maxCandidates: 15 });
}

/** (h) recompute coverage gaps every DISCOVERY_COVERAGE_EVERY_H hours. */
async function discoveryCoverageCycle(): Promise<number> {
  return gatedEnqueue("discovery:coverage:gate", DISCOVERY_COVERAGE_EVERY_H * 3_600_000, { stage: "coverage" });
}

/** (i) parser maintenance every PARSER_MAINTENANCE_EVERY_H hours. */
async function parserMaintenanceCycle(): Promise<number> {
  return gatedEnqueue("discovery:parsers:gate", PARSER_MAINTENANCE_EVERY_H * 3_600_000, { stage: "parsers" });
}

/** One bounded maintenance pass. Every branch is independently failure-safe. */
export async function schedulerTick(): Promise<void> {
  if (!pipelineEnabled()) return;
  for (const [name, fn] of [
    ["releaseExpiredLeases", releaseExpiredLeases],
    ["reenqueueDueRecrawls", reenqueueDueRecrawls],
    ["deadlineProximityVerify", deadlineProximityVerify],
    ["staleReverify", staleReverify],
    ["discoveryAssessCycle", discoveryAssessCycle],
    ["discoveryChannelsCycle", discoveryChannelsCycle],
    ["discoveryCoverageCycle", discoveryCoverageCycle],
    ["parserMaintenanceCycle", parserMaintenanceCycle],
    ["cleanupOld", cleanupOld],
  ] as const) {
    try {
      await fn();
    } catch (e) {
      logLine("warn", `schedulerTick.${name} failed`, { error: String(e).slice(0, 300) });
    }
  }
}

/* ————— runOnce: the single-flight work unit ————— */

/**
 * One bounded batch of work under the leader lease. When another leader holds
 * a fresh lease this is an honest no-op ({ processed: 0 }) — never a queue
 * duplicate. Jobs claim one at a time so the budget is respected precisely and
 * an overrun never abandons a claimed lease mid-batch.
 */
export async function runOnce(
  workerId: string,
  opts?: { maxJobs?: number; budgetMs?: number },
): Promise<{ processed: number; done: number; failed: number }> {
  if (!pipelineEnabled()) return { processed: 0, done: 0, failed: 0 };

  const won = await acquireLeader(workerId);
  if (!won) return { processed: 0, done: 0, failed: 0 };

  // Every worker pass is a first-class PipelineRun row so the Data Hub's run
  // history is never "no runs yet" while a worker is demonstrably working.
  // Jobs claimed in this pass are stamped with the run id, so the per-job
  // counters in executeJob roll up into it automatically.
  const run = await db.pipelineRun.create({
    data: { kind: "incremental", trigger: "worker", status: "running" },
    select: { id: true },
  }).catch(() => null);
  const runId = run?.id;

  const maxJobs = Math.max(opts?.maxJobs ?? 4, 1);
  const budgetMs = Math.max(opts?.budgetMs ?? 55_000, 1_000);
  const deadline = Date.now() + budgetMs;
  let processed = 0;
  let done = 0;
  let failed = 0;

  try {
    while (processed < maxJobs && Date.now() < deadline) {
      await renewLeader(workerId); // keep the lease alive across long jobs
      const jobs = await claimJobs(workerId, 1, runId);
      if (jobs.length === 0) break; // queue drained
      const job = jobs[0];
      try {
        const r = await executeJob(job, workerId);
        processed++;
        if (r.ok) done++;
        else failed++;
      } catch (e) {
        // executeJob is failure-safe by design; a throw here means an
        // unexpected bug — isolate it, never abort the batch.
        processed++;
        failed++;
        logLine("error", "executeJob crashed (isolated)", { jobId: job.id, error: String(e).slice(0, 300) });
        await db.crawlJob.updateMany({
          where: { id: job.id, status: "running" },
          data: {
            status: "queued",
            nextRunAt: new Date(Date.now() + 60_000),
            lastError: String(e).slice(0, 500),
            errorClass: "db",
            leasedBy: "",
            leaseUntil: null,
          },
        }).catch(() => {});
      }
    }
  } finally {
    await releaseLeader(workerId);
  }

  if (runId) {
    await db.pipelineRun.update({
      where: { id: runId },
      data: {
        status: processed > 0 && done === 0 ? "failed" : "done",
        finishedAt: new Date(),
        jobsTotal: processed,
        jobsDone: done,
        jobsFailed: failed,
      },
    }).catch(() => {});
  }

  if (processed > 0) logLine("info", "runOnce complete", { workerId, processed, done, failed });
  return { processed, done, failed };
}

/* ————— DLQ retry (route + test shared core) ————— */

/** Requeue up to `limit` dead jobs. lastError is kept for the audit trail. */
export async function requeueDeadJobs(limit: number = 100): Promise<number> {
  if (!pipelineEnabled()) return 0;
  const dead = await db.crawlJob.findMany({
    where: { status: "dead" },
    select: { id: true },
    orderBy: { updatedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 500),
  });
  if (dead.length === 0) return 0;
  const res = await db.crawlJob.updateMany({
    where: { id: { in: dead.map((d) => d.id) }, status: "dead" },
    data: { status: "queued", attempts: 0, nextRunAt: new Date(), leasedBy: "", leaseUntil: null },
  });
  if (res.count > 0) logLine("info", "DLQ requeued", { count: res.count });
  return res.count;
}

/* ————— FetchResult re-export for convenience of route-level code ————— */
export type { FetchResult };
