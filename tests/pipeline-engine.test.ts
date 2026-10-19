/**
 * Pipeline engine integration tests (offline) — Task 23-c.
 *
 * DB isolation: a dedicated SQLite file (db/pipeline-test-engine.db) is pushed
 * with the project schema before all tests and cleaned between tests. bun test
 * shares ONE process across all test files, so DATABASE_URL must be set before
 * the FIRST evaluation of src/lib/db — static ESM imports are hoisted above
 * module bodies, so this file binds the shared client via DYNAMIC imports
 * taken only after the env override. A PRAGMA database_list guard fails fast
 * (and cleans nothing) if the shared client is ever bound to some other file.
 *
 * SSRF note: tests inject a passthrough fetch through the engine's
 * __testInjectFetch seam so fixtures can live on 127.0.0.1. The SSRF guard in
 * politeFetch is INTENTIONALLY bypassed in this injected seam only — real
 * runtime paths (worker, API tick) always keep politeFetch.
 */
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { execSync } from "child_process";
import { existsSync, rmSync } from "fs";
import { join } from "path";

const ROOT = "/home/z/my-project";
const TEST_DB = join(ROOT, "db", "pipeline-test-engine.db");
const TEST_DB_URL = `file:${TEST_DB}`;

process.env.DATABASE_URL = TEST_DB_URL;
delete process.env.PIPELINE_ENABLED; // kill switch off unless a test sets it

// ——— dynamic imports (env must be set before src/lib/db evaluates) ———
let db: any;
let engine: typeof import("../src/lib/pipeline/engine");
let leader: typeof import("../src/lib/pipeline/leader");
let fetcher: typeof import("../src/lib/pipeline/fetcher");
let wikidataAdapter: typeof import("../src/lib/pipeline/adapters/wikidata");
let AdapterContextNS: typeof import("../src/lib/pipeline/types");

const isolated = async (): Promise<boolean> => {
  try {
    const rows = (await db.$queryRawUnsafe("PRAGMA database_list;")) as { seq: number; name: string; file: string }[];
    const main = rows.find((r) => r.name === "main");
    return !!main && main.file.replace(/\\/g, "/").endsWith("pipeline-test-engine.db");
  } catch {
    return false;
  }
};

async function cleanDb() {
  if (!(await isolated())) throw new Error("DB isolation guard failed — refusing to clean a non-test database");
  await db.fieldProvenance.deleteMany({});
  await db.pipelineObservation.deleteMany({});
  await db.crawlJob.deleteMany({});
  await db.pipelineRun.deleteMany({});
  await db.pipelineState.deleteMany({});
  await db.pipelineSource.deleteMany({});
  await db.scholarship.deleteMany({});
  await db.university.deleteMany({});
}

/* ——— fixture server (WDQS-shaped, robots allow-all) ——— */

let fixture: ReturnType<typeof Bun.serve> | null = null;
let fixtureUrl = "";

const uniRow = (qid: string, name: string, website: string) => ({
  item: { type: "uri", value: `http://www.wikidata.org/entity/${qid}` },
  enLabel: { type: "literal", value: name },
  official: { type: "literal", "xml:lang": "en", value: name },
  countryLabel: { type: "literal", "xml:lang": "en", value: "Ghana" },
  cityLabel: { type: "literal", "xml:lang": "en", value: "Accra" },
  coord: { type: "literal", value: "Point(-0.1870 5.6037)" },
  website: { type: "uri", value: website },
  inception: { type: "literal", value: "2001-01-01T00:00:00Z" },
  iso: { type: "literal", value: "GH" },
});

const PAGE_1 = [uniRow("Q9001", "Fixture University", "https://www.fixture-uni.edu"),
               uniRow("Q9002", "Fixture Polytechnic", "https://www.fixture-poly.edu")];
const PAGE_2 = [uniRow("Q9003", "Fixture Institute of Technology", "https://www.fixture-tech.edu")];

const UNI_HOME_HTML = `<!doctype html><html><head><title>Fixture University — Official Site</title>
<script type="application/ld+json">{"@type":"CollegeOrUniversity","name":"Fixture University","url":"https://www.fixture-uni.edu"}</script>
</head><body><h1>Fixture University</h1></body></html>`;

function startFixture(): void {
  fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0, // random free port
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/robots.txt") {
        return new Response("User-agent: *\nAllow: /", { headers: { "Content-Type": "text/plain" } });
      }
      if (url.pathname === "/sparql") {
        const q = url.searchParams.get("query") ?? "";
        const cursor = /FILTER\(\?item > wd:(Q\d+)\)/.exec(q)?.[1] ?? "";
        // batch comes from the payload (LIMIT n in the query)
        const rows = cursor === "Q9002" ? PAGE_2 : cursor === "" ? PAGE_1 : [];
        return Response.json({ head: { vars: ["item", "enLabel", "iso", "countryLabel", "cityLabel", "coord", "website", "inception"] }, results: { bindings: rows } });
      }
      if (url.pathname === "/university-home.html") {
        return new Response(UNI_HOME_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      return new Response("fixture: not found", { status: 404 });
    },
  });
  fixtureUrl = `http://127.0.0.1:${fixture!.port}`;
}

/* ——— test fetch seam: politeFetch bypass (loopback fixtures only) ——— */
const passthroughFetch = async (url: string): Promise<AdapterContextNS.FetchResult> => {
  const res = await fetch(url);
  const body = await res.text();
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    body,
    bytes: body.length,
    url,
    contentType: res.headers.get("content-type") ?? "",
    charset: "utf-8",
    notModified: false,
    durationMs: 1,
  };
};

async function seedSource(overrides: Record<string, unknown> = {}) {
  return db.pipelineSource.create({
    data: {
      key: "fixture.wikidata.source",
      name: "Fixture Wikidata",
      domain: "127.0.0.1",
      tier: 2,
      adapter: "wikidata",
      entryUrl: `${fixtureUrl}/sparql`,
      robotsState: "allowed",
      rateMs: 1,
      priority: 10,
      ...overrides,
    },
  });
}

async function enqueueDiscover(sourceKey: string, payload: Record<string, unknown> = { entity: "university", batch: 2 }) {
  await engine.enqueueJobs(null, [{ sourceKey, kind: "discover", url: `${fixtureUrl}/sparql`, payload }]);
}

beforeAll(async () => {
  // push the full schema into the isolated DB file (fresh push every run)
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    if (existsSync(TEST_DB + suffix)) rmSync(TEST_DB + suffix);
  }
  execSync("bunx prisma db push --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB_URL },
    stdio: "pipe",
  });

  const dbMod = await import("../src/lib/db");
  db = dbMod.db;
  engine = await import("../src/lib/pipeline/engine");
  leader = await import("../src/lib/pipeline/leader");
  fetcher = await import("../src/lib/pipeline/fetcher");
  wikidataAdapter = await import("../src/lib/pipeline/adapters/wikidata");
  AdapterContextNS = await import("../src/lib/pipeline/types");

  if (!(await isolated())) {
    throw new Error(
      "DB isolation guard failed: the shared Prisma client is NOT bound to pipeline-test-engine.db — " +
      "another test file already constructed it. Tests aborted WITHOUT cleaning any database.",
    );
  }

  startFixture();
  // B-2's adapter exposes a test-only endpoint remap keyed by source key.
  wikidataAdapter.__testOverrides({ "fixture.wikidata.source": `${fixtureUrl}/sparql` });
  engine.__testInjectFetch(passthroughFetch as any);
}, 60_000);

afterAll(() => {
  engine.__testInjectFetch(null);
  try {
    fixture?.stop(true);
  } catch {
    /* already stopped */
  }
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    if (existsSync(TEST_DB + suffix)) {
      try {
        rmSync(TEST_DB + suffix);
      } catch {
        /* best effort */
      }
    }
  }
});

describe("pipeline engine (offline integration)", () => {
  it("(1) enqueue → runOnce publishes a university with provenance rows and a published observation", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);

    const r = await engine.runOnce("test-worker-1", { maxJobs: 8, budgetMs: 30_000 });
    // page 1 (2 rows, batch 2 → cursor) + page 2 (1 row → exhausted) both run in this pass
    expect(r.processed).toBe(2);
    expect(r.done).toBe(2);

    const unis = await db.university.findMany({ where: { name: { in: ["Fixture University", "Fixture Polytechnic", "Fixture Institute of Technology"] } } });
    expect(unis.length).toBe(3);
    const main = unis.find((u: any) => u.name === "Fixture University");
    expect(main.countryCode).toBe("GH");
    expect(main.website).toContain("fixture-uni.edu");

    const prov = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: main.id } });
    expect(prov.length).toBeGreaterThanOrEqual(2); // website + country/countryCode claims ride the wrapper
    const provFields = prov.map((p: any) => p.field).sort();
    expect(provFields).toContain("website");

    const obs = await db.pipelineObservation.findUnique({ where: { sourceId_entityKey: { sourceId: src.id, entityKey: "wikidata:Q9001" } } });
    expect(obs?.status).toBe("published");
    expect(obs?.publishedId).toBe(main.id);
    // source bookkeeping
    const srcAfter = await db.pipelineSource.findUnique({ where: { id: src.id } });
    expect(srcAfter.health).toBe("healthy");
    expect(srcAfter.lastCrawlAt).not.toBeNull();
  }, 45_000);

  it("(2) identical second run does not duplicate universities or re-publish", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);
    await engine.runOnce("test-worker-2a", { maxJobs: 8, budgetMs: 30_000 });
    const uniCount1 = await db.university.count();

    await enqueueDiscover(src.key); // prior job is done → a new identical job is created
    const r2 = await engine.runOnce("test-worker-2b", { maxJobs: 8, budgetMs: 30_000 });
    expect(r2.processed).toBe(2);
    const uniCount2 = await db.university.count();
    expect(uniCount2).toBe(uniCount1); // no duplicates

    const obs = await db.pipelineObservation.findUnique({ where: { sourceId_entityKey: { sourceId: src.id, entityKey: "wikidata:Q9001" } } });
    expect(obs?.status).toBe("published"); // unchanged hash → untouched
    expect(obs?.updatedAt.getTime()).toBeGreaterThanOrEqual(obs?.firstSeenAt.getTime() ?? 0);
  }, 45_000);

  it("(3) transient FetchError → backoff, attempts 1, source failCount 1; backoff blocks re-claim", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);
    engine.__testInjectFetch(async () => {
      throw new fetcher.FetchError("connect ECONNRESET (fixture)", "transient");
    });

    const r = await engine.runOnce("test-worker-3", { maxJobs: 4, budgetMs: 20_000 });
    expect(r.processed).toBe(1);
    expect(r.failed).toBe(1);

    const job = await db.crawlJob.findFirst({ where: { sourceId: src.id } });
    expect(job.status).toBe("queued"); // retryable, not dead
    expect(job.attempts).toBe(1);
    expect(job.errorClass).toBe("transient");
    expect(job.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(job.lastError.length).toBeGreaterThan(0);
    expect(job.lastError.length).toBeLessThanOrEqual(500);

    const srcAfter = await db.pipelineSource.findUnique({ where: { id: src.id } });
    expect(srcAfter.failCount).toBe(1);

    // backoff blocks an immediate re-claim
    const r2 = await engine.runOnce("test-worker-3b", { maxJobs: 4, budgetMs: 20_000 });
    expect(r2.processed).toBe(0);
  }, 45_000);

  it("(4) four consecutive failures → job lands in the DLQ, source degraded", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);
    engine.__testInjectFetch(async () => {
      throw new fetcher.FetchError("fixture 503", "transient", { status: 503 });
    });

    for (let i = 0; i < 4; i++) {
      // collapse the exponential backoff for the test's sake
      await db.crawlJob.updateMany({ where: { sourceId: src.id, status: "queued" }, data: { nextRunAt: new Date(Date.now() - 1_000) } });
      const claimed = await engine.claimJobs("test-worker-4", 1);
      expect(claimed.length).toBe(1);
      const res = await engine.executeJob(claimed[0], "test-worker-4");
      expect(res.ok).toBe(false);
      expect(res.errorClass).toBe("transient");
    }

    const job = await db.crawlJob.findFirst({ where: { sourceId: src.id } });
    expect(job.status).toBe("dead"); // DLQ after maxAttempts (4)
    const srcAfter = await db.pipelineSource.findUnique({ where: { id: src.id } });
    expect(srcAfter.failCount).toBe(4);
    expect(srcAfter.health).toBe("degraded"); // 3+ consecutive fails
  }, 45_000);

  it("(5) expired lease is re-claimed by a fresh worker (crash recovery)", async () => {
    await cleanDb();
    const src = await seedSource();
    const job = await db.crawlJob.create({
      data: {
        sourceId: src.id, kind: "discover", url: `${fixtureUrl}/sparql`,
        payload: JSON.stringify({ entity: "university", batch: 2 }),
        status: "running", leasedBy: "ghost-worker", leasedAt: new Date(Date.now() - 300_000),
        leaseUntil: new Date(Date.now() - 60_000), attempts: 1,
      },
    });

    const claimed = await engine.claimJobs("test-worker-5", 4);
    expect(claimed.length).toBe(1);
    expect(claimed[0].id).toBe(job.id);
    expect(claimed[0].status).toBe("running");
    expect(claimed[0].leasedBy).toBe("test-worker-5");
    expect(claimed[0].attempts).toBe(2); // attempts stays-counted through lease expiry
    expect(claimed[0].leaseUntil!.getTime()).toBeGreaterThan(Date.now());
  }, 30_000);

  it("(6) schedulerTick does not duplicate discovery when an active job exists", async () => {
    await cleanDb();
    const src = await seedSource({ lastCrawlAt: new Date(Date.now() - 8 * 86_400_000) }); // recrawl overdue
    const before = await db.crawlJob.count({ where: { sourceId: src.id, kind: "discover" } });
    expect(before).toBe(0);

    await engine.schedulerTick(); // enqueues the due recrawl
    const afterFirst = await db.crawlJob.count({ where: { sourceId: src.id, kind: "discover" } });
    expect(afterFirst).toBe(1);

    await engine.schedulerTick(); // active job exists → honest no-op
    const afterSecond = await db.crawlJob.count({ where: { sourceId: src.id, kind: "discover" } });
    expect(afterSecond).toBe(1);
  }, 30_000);

  it("(7) runOnce is a no-op while another leader holds a fresh lease", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);

    expect(await leader.acquireLeader("other-leader")).toBe(true);
    expect((await leader.leaderInfo())?.workerId).toBe("other-leader");

    const r = await engine.runOnce("me", { maxJobs: 4, budgetMs: 20_000 });
    expect(r.processed).toBe(0);
    expect((await leader.leaderInfo())?.workerId).toBe("other-leader"); // never evicted

    await leader.releaseLeader("other-leader");
    expect(await leader.leaderInfo()).toBeNull();

    // queue untouched — the job is still queued for the real leader
    const queued = await db.crawlJob.count({ where: { sourceId: src.id, status: "queued" } });
    expect(queued).toBe(1);
  }, 30_000);

  it("(8) retry-dlq requeues dead jobs with attempts reset and lastError kept", async () => {
    await cleanDb();
    const src = await seedSource();
    const deadA = await db.crawlJob.create({
      data: { sourceId: src.id, kind: "discover", url: "https://example.edu/a", status: "dead", attempts: 4, lastError: "boom A", errorClass: "transient" },
    });
    const deadB = await db.crawlJob.create({
      data: { sourceId: src.id, kind: "verify", url: "https://example.edu/b", status: "dead", attempts: 4, lastError: "boom B", errorClass: "policy" },
    });

    const requeued = await engine.requeueDeadJobs(100);
    expect(requeued).toBe(2);

    const a = await db.crawlJob.findUnique({ where: { id: deadA.id } });
    const b = await db.crawlJob.findUnique({ where: { id: deadB.id } });
    expect(a.status).toBe("queued");
    expect(a.attempts).toBe(0);
    expect(a.lastError).toBe("boom A"); // audit trail kept
    expect(b.status).toBe("queued");

    expect(await engine.requeueDeadJobs(100)).toBe(0); // nothing left dead
  }, 30_000);

  it("(9) kill switch: PIPELINE_ENABLED=false makes every entry an honest no-op", async () => {
    await cleanDb();
    const src = await seedSource();
    await enqueueDiscover(src.key);

    process.env.PIPELINE_ENABLED = "false";
    try {
      const r = await engine.runOnce("test-worker-9", { maxJobs: 4, budgetMs: 5_000 });
      expect(r.processed).toBe(0);
      expect(await engine.requeueDeadJobs(10)).toBe(0);
    } finally {
      delete process.env.PIPELINE_ENABLED;
    }
    const stillQueued = await db.crawlJob.count({ where: { sourceId: src.id, status: "queued" } });
    expect(stillQueued).toBe(1);
  }, 30_000);
});
