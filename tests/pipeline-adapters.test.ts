/**
 * Pipeline sources tests (Task 23-b) — B-2: registry, adapters, entity
 * resolution, provenance writer, publish gate + read-only data-quality audit.
 *
 * DB isolation: a dedicated SQLite file (db/pipeline-test-adapters.db) is
 * pushed with the project schema before all tests and cleaned between tests.
 * bun test shares ONE process across all test files, so DATABASE_URL must be
 * set before the FIRST evaluation of src/lib/db — static ESM imports are
 * hoisted above module bodies, so this file sets the env at the very top and
 * binds the shared client via DYNAMIC imports taken only after the override.
 * A PRAGMA database_list guard fails fast (and cleans nothing) if the shared
 * client is bound to anything that is not a dedicated pipeline-test-*.db
 * file. Cross-file note: when a sibling DB-bound test file (pipeline-engine)
 * constructs the shared client FIRST, this file ADOPTS that disposable test
 * binding rather than aborting — the two files never run concurrently, and
 * each cleans only pipeline tables in a dedicated test DB.
 *
 * The final describe ("data quality") is a READ-ONLY audit against the real
 * dev database (db/custom.db) via its OWN PrismaClient instance — it never
 * touches the shared client and skips gracefully when the real DB file is
 * absent or unopenable.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "bun:test";
import { execSync } from "child_process";
import { existsSync, rmSync } from "fs";
import { join } from "path";

const ROOT = "/home/z/my-project";
const TEST_DB = join(ROOT, "db", "pipeline-test-adapters.db");
const TEST_DB_URL = `file:${TEST_DB}`;
const REAL_DB = join(ROOT, "db", "custom.db");

// ——— env override FIRST, before any db-dependent module can evaluate ———
process.env.DATABASE_URL = TEST_DB_URL;

// ——— dynamic imports (env must be set before src/lib/db evaluates) ———
let db: any;
let er: typeof import("../src/lib/pipeline/entity-resolution");
let pub: typeof import("../src/lib/pipeline/publish");
let pw: typeof import("../src/lib/pipeline/provenance-writer");
let reg: typeof import("../src/lib/pipeline/registry");
let wd: typeof import("../src/lib/pipeline/adapters/wikidata");
let ror: typeof import("../src/lib/pipeline/adapters/ror");
let NS: typeof import("../src/lib/pipeline/types");
let PrismaClientCtor: typeof import("@prisma/client").PrismaClient;

const TEST_DB_RE = /pipeline-test-.+\.db$/;
/** Actual test-DB file the shared client is bound to (set in beforeAll). */
let boundFile = "";
/** Zombie-recovery artifact we re-created on disk (unlinked in afterAll). */
let zombieRecoveredPath = "";

const bindingFile = async (): Promise<string> => {
  try {
    const rows = (await db.$queryRawUnsafe("PRAGMA database_list;")) as { seq: number; name: string; file: string }[];
    const main = rows.find((r) => r.name === "main");
    return main ? main.file.replace(/\\/g, "/") : "";
  } catch {
    return "";
  }
};

async function cleanDb() {
  const cur = await bindingFile();
  if (!cur || cur !== boundFile || !TEST_DB_RE.test(cur)) {
    throw new Error(`DB isolation guard failed — refusing to clean a non-test database (${cur || "unbound"})`);
  }
  await db.fieldProvenance.deleteMany({});
  await db.pipelineObservation.deleteMany({});
  await db.crawlJob.deleteMany({});
  await db.pipelineRun.deleteMany({});
  await db.pipelineState.deleteMany({});
  await db.pipelineSource.deleteMany({});
  await db.scholarship.deleteMany({});
  await db.university.deleteMany({});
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
  er = await import("../src/lib/pipeline/entity-resolution");
  pub = await import("../src/lib/pipeline/publish");
  pw = await import("../src/lib/pipeline/provenance-writer");
  reg = await import("../src/lib/pipeline/registry");
  wd = await import("../src/lib/pipeline/adapters/wikidata");
  ror = await import("../src/lib/pipeline/adapters/ror");
  NS = await import("../src/lib/pipeline/types");
  PrismaClientCtor = (await import("@prisma/client")).PrismaClient;

  // Guard: the shared client must be bound to a dedicated pipeline-test-*.db
  // file. Normal case: our own pipeline-test-adapters.db (this file set the env
  // first). Cross-file case: bun test shares ONE process, and a sibling
  // DB-bound test file (e.g. pipeline-engine) may have constructed the client
  // against ITS pipeline-test-*.db before this file ran — and its afterAll may
  // have already unlinked that file, leaving a zombie binding (reads on the
  // open inode still work, writes fail). Recovery: disconnect the shared
  // client — Prisma resolves env("DATABASE_URL") lazily at (re)connect, so the
  // next query re-binds to whatever dedicated pipeline-test-*.db the env now
  // points at (our adapters file, pushed at the top of this beforeAll); the
  // adopted path is ALSO re-pushed so either resolution target has a schema.
  // We NEVER adopt anything that is not a dedicated pipeline-test-*.db file.
  const actual = await bindingFile();
  if (!TEST_DB_RE.test(actual.split("/").pop() ?? "")) {
    throw new Error(
      `DB isolation guard failed: the shared Prisma client is bound to '${actual || "nothing"}' — ` +
      "not pipeline-test-adapters.db or any dedicated pipeline-test-*.db. Tests aborted WITHOUT cleaning any database.",
    );
  }
  if (actual.endsWith("pipeline-test-adapters.db")) {
    boundFile = actual; // our own binding — schema was pushed above
  } else if (!existsSync(actual)) {
    // zombie binding: the owning file unlinked its test DB after finishing.
    const adoptUrl = actual.startsWith("file:") ? actual : `file:${actual}`;
    execSync("bunx prisma db push --skip-generate", {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: adoptUrl },
      stdio: "pipe",
    });
    await db.$disconnect(); // client reconnects lazily on the next query
    const rebound = await bindingFile();
    if (!TEST_DB_RE.test(rebound.split("/").pop() ?? "")) {
      throw new Error(`DB isolation guard failed: shared client re-bound to '${rebound || "nothing"}' — not a pipeline-test-*.db`);
    }
    boundFile = rebound;
    zombieRecoveredPath = actual; // we re-created this file on disk — clean it up in afterAll
    console.warn(`[pipeline-adapters] recovered from zombie sibling test DB binding (${actual}); now bound to ${rebound}`);
  } else {
    boundFile = actual;
    console.warn(`[pipeline-adapters] adopting sibling test DB binding: ${actual}`);
  }
}, 60_000);

beforeEach(async () => {
  await cleanDb();
});

afterAll(() => {
  const cleanup = (p: string): void => {
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      if (existsSync(p + suffix)) {
        try {
          rmSync(p + suffix);
        } catch {
          /* best effort */
        }
      }
    }
  };
  cleanup(TEST_DB);
  if (zombieRecoveredPath && TEST_DB_RE.test(zombieRecoveredPath.split("/").pop() ?? "")) {
    cleanup(zombieRecoveredPath); // only the disposable test file WE re-created
  }
});

/* ——— shared fixtures + helpers ——— */

const claim = (entityKey: string, entityType: "university" | "scholarship", field: string, value: string): NS.FieldClaim => ({
  entityKey,
  entityType,
  field,
  value,
  rawValue: value,
  sourceUrl: "https://www.wikidata.org/wiki/Q1",
  method: "sparql",
  confidence: "high",
});

async function makeSource(tier: number, key: string) {
  return db.pipelineSource.create({
    data: { key, name: key, domain: "test.local", tier, adapter: "wikidata", robotsState: "allowed", rateMs: 1 },
  });
}

async function stage(
  source: { id: string },
  entityType: "university" | "scholarship",
  entityKey: string,
  record: unknown,
  claims: NS.FieldClaim[],
) {
  return db.pipelineObservation.create({
    data: {
      sourceId: source.id,
      entityType,
      entityKey,
      name: (record as { name?: string }).name ?? "",
      raw: JSON.stringify({ record, claims }),
    },
  });
}

async function seedUni(over: Record<string, unknown> = {}) {
  return db.university.create({
    data: {
      slug: over.slug ?? `seed-uni-${Math.random().toString(36).slice(2, 8)}`,
      name: "Seed University",
      country: "United States",
      countryCode: "US",
      city: "",
      website: "",
      ...over,
    },
  });
}

const fullUniRecord = (): NS.UniRecord => ({
  entityKey: "wikidata:Q1001",
  name: "Fixture Delta University",
  country: "Ghana",
  countryCode: "GH",
  city: "Accra",
  website: "https://www.fixture-delta.edu",
  providerIds: { wikidata: "Q1001" },
  sourceUrl: "https://www.wikidata.org/wiki/Q1001",
});

const uniClaimsFor = (rec: NS.UniRecord): NS.FieldClaim[] => [
  claim(rec.entityKey, "university", "name", rec.name),
  claim(rec.entityKey, "university", "country", rec.country),
  claim(rec.entityKey, "university", "countryCode", rec.countryCode),
  ...(rec.city ? [claim(rec.entityKey, "university", "city", rec.city)] : []),
  ...(rec.website ? [claim(rec.entityKey, "university", "website", rec.website)] : []),
];

// ---------------------------------------------------------------- registry

describe("registry (DB)", () => {
  it("ensureRegistry is idempotent: seeds once, re-runs never duplicate, dynamic state preserved", async () => {
    const n1 = await reg.ensureRegistry(db);
    expect(n1).toBe(reg.SEED_SOURCES.length);
    const count1 = await db.pipelineSource.count();
    expect(count1).toBe(reg.SEED_SOURCES.length);

    // dynamic/health state must survive a re-reconcile; registry-owned fields must not drift
    await db.pipelineSource.update({
      where: { key: "wikidata.sparql" },
      data: { health: "degraded", recordsYielded: 7, rateMs: 999_999, name: "Tampered Name" },
    });
    const n2 = await reg.ensureRegistry(db);
    expect(n2).toBe(reg.SEED_SOURCES.length);
    expect(await db.pipelineSource.count()).toBe(reg.SEED_SOURCES.length);

    const row = await db.pipelineSource.findUnique({ where: { key: "wikidata.sparql" } });
    expect(row.health).toBe("degraded");        // dynamic state preserved
    expect(row.recordsYielded).toBe(7);         // dynamic counter preserved
    expect(row.rateMs).toBe(1200);              // registry-owned value restored
    expect(row.name).toBe("Wikidata SPARQL (WDQS)");
    expect(row.tier).toBe(2);
  });
});

// ------------------------------------------------------- wikidata transforms

describe("wikidata adapter transforms (pure)", () => {
  const fullRow = (): wd.WdBinding => ({
    item: { type: "uri", value: "http://www.wikidata.org/entity/Q491436" },
    enLabel: { type: "literal", value: "Massachusetts Institute of Technology" },
    official: { type: "literal", "xml:lang": "en", value: "MIT" },
    countryLabel: { type: "literal", "xml:lang": "en", value: "United States of America" },
    cityLabel: { type: "literal", "xml:lang": "en", value: "Cambridge" },
    coord: { type: "literal", value: "Point(-71.0942 42.3601)" },
    website: { type: "uri", value: "https://web.mit.edu/" },
    inception: { type: "literal", value: "1861-04-10T00:00:00Z" },
    iso: { type: "literal", value: "us" },
  });

  it("full row → UniRecord: QID key, WKT point (lng first), inception year, normalized website, provenance URL", () => {
    const rec = wd.rowToUniRecord(fullRow());
    expect(rec).not.toBeNull();
    expect(rec!.entityKey).toBe("wikidata:Q491436");
    expect(rec!.name).toBe("Massachusetts Institute of Technology");
    expect(rec!.localName).toBe("MIT");
    expect(rec!.country).toBe("United States of America");
    expect(rec!.countryCode).toBe("US"); // lowercased input is uppercased
    expect(rec!.city).toBe("Cambridge");
    expect(rec!.lat).toBeCloseTo(42.3601, 6);
    expect(rec!.lng).toBeCloseTo(-71.0942, 6); // Wikidata stores longitude first
    expect(rec!.website!.startsWith("https://web.mit.edu")).toBe(true);
    expect(rec!.founded).toBe(1861);
    expect(rec!.providerIds).toEqual({ wikidata: "Q491436" });
    expect(rec!.sourceUrl).toBe("https://www.wikidata.org/wiki/Q491436");
  });

  it("row without a website → website stays absent and NO website claim is fabricated", () => {
    const row = fullRow();
    delete row.website;
    const rec = wd.rowToUniRecord(row)!;
    expect(rec).not.toBeNull();
    expect(rec.website).toBeUndefined();
    const claims = wd.uniClaims(rec, row);
    expect(claims.some((c) => c.field === "website")).toBe(false);
  });

  it("row with a missing/unusable ISO code → skipped (null), never fabricated", () => {
    const noIso = fullRow();
    delete noIso.iso;
    expect(wd.rowToUniRecord(noIso)).toBeNull();
    const badIso = fullRow();
    badIso.iso = { type: "literal", value: "USA" };
    expect(wd.rowToUniRecord(badIso)).toBeNull();
    const noLabel = fullRow();
    delete noLabel.enLabel;
    expect(wd.rowToUniRecord(noLabel)).toBeNull();
  });

  it("uniClaims: one claim per PRESENT binding, sparql method, locator evidence", () => {
    const rec = wd.rowToUniRecord(fullRow())!;
    const claims = wd.uniClaims(rec, fullRow());
    const fields = claims.map((c) => c.field).sort();
    expect(fields).toEqual(["city", "country", "countryCode", "founded", "location", "website"]);
    for (const c of claims) {
      expect(c.method).toBe("sparql");
      expect(c.entityKey).toBe("wikidata:Q491436");
      expect(c.sourceUrl).toBe("https://www.wikidata.org/wiki/Q491436");
      expect(c.evidence!.startsWith("wd:Q491436")).toBe(true);
    }
    const loc = claims.find((c) => c.field === "location")!;
    expect(loc.value).toBe("42.3601,-71.0942");
  });

  it("scholarship row → ScholarshipRecord: provider/url stay empty when unbound (honest)", () => {
    const bound: wd.WdBinding = {
      item: { type: "uri", value: "http://www.wikidata.org/entity/Q333" },
      enLabel: { type: "literal", value: "Fixture Excellence Grant" },
      desc: { type: "literal", "xml:lang": "en", value: "Supports master students." },
      providerLabel: { type: "literal", "xml:lang": "en", value: "Fixture Foundation" },
      website: { type: "uri", value: "https://grants.fixture.example.org" },
    };
    const rec = wd.rowToScholarshipRecord(bound)!;
    expect(rec.entityKey).toBe("wikidata:Q333");
    expect(rec.provider).toBe("Fixture Foundation");
    expect(rec.url).toBe("https://grants.fixture.example.org/");
    expect(rec.description).toBe("Supports master students.");
    const claims = wd.schClaims(rec, bound);
    expect(claims.map((c) => c.field).sort()).toEqual(["description", "name", "provider", "url"]);

    const unbound: wd.WdBinding = {
      item: { type: "uri", value: "http://www.wikidata.org/entity/Q334" },
      enLabel: { type: "literal", value: "Mystery Award" },
    };
    const rec2 = wd.rowToScholarshipRecord(unbound)!;
    expect(rec2.provider).toBe(""); // honest emptiness — gate quarantines, never fabricates
    expect(rec2.url).toBe("");
    const claims2 = wd.schClaims(rec2, unbound);
    expect(claims2.map((c) => c.field)).toEqual(["name"]);
  });

  it("parsePoint/qidOf: WKT longitude-first, QID extraction", () => {
    expect(wd.parsePoint("Point(-71.0942 42.3601)")).toEqual({ lat: 42.3601, lng: -71.0942 });
    expect(wd.parsePoint("garbage")).toBeNull();
    expect(wd.qidOf("http://www.wikidata.org/entity/Q491436")).toBe("Q491436");
    expect(wd.qidOf("http://example.org/other")).toBe("");
  });
});

// ------------------------------------------------------------ ROR adapter

describe("ROR adapter (pure transforms + DB matching)", () => {
  const orgMatched = (): ror.RorOrg => ({
    id: "https://ror.org/02mhbdp94",
    name: "ROR Matched University",
    established: 1950,
    links: [{ type: "Website", value: "https://matched.example.edu" }],
    aliases: ["RMU"],
    country: { country_code: "US", country_name: "United States" },
    locations: [{ geonames_details: { name: "Boston", country_code: "US", lat: 42.36, lng: -71.06 } }],
    external_ids: { Wikidata: { preferred: "Q41147", all: ["Q41147"] } },
  });
  const orgUnmatched = (): ror.RorOrg => ({
    id: "https://ror.org/05unmatched",
    name: "ROR Lonely Institute",
    country: { country_code: "DE", country_name: "Germany" },
    links: [{ type: "Website", value: "https://lonely.example.de" }],
  });
  const bodyOf = (orgs: ror.RorOrg[]): string => JSON.stringify({ number_of_results: orgs.length, results: orgs });

  it("orgToUniRecord: ror entityKey, wikidata cross-id, location/city/founded/altNames picked", () => {
    const rec = ror.orgToUniRecord(orgMatched())!;
    expect(rec.entityKey).toBe("ror:02mhbdp94");
    expect(rec.name).toBe("ROR Matched University");
    expect(rec.providerIds).toEqual({ ror: "02mhbdp94", wikidata: "Q41147" });
    expect(rec.countryCode).toBe("US");
    expect(rec.city).toBe("Boston");
    expect(rec.lat).toBeCloseTo(42.36, 6);
    expect(rec.lng).toBeCloseTo(-71.06, 6);
    expect(rec.founded).toBe(1950);
    expect(rec.website).toBe("https://matched.example.edu/");
    expect(rec.altNames).toEqual(["RMU"]);
    expect(rec.sourceUrl).toBe("https://ror.org/02mhbdp94");
  });

  it("orgToUniRecord skips unusable orgs (no id / no name)", () => {
    expect(ror.orgToUniRecord({ name: "No Id" })).toBeNull();
    expect(ror.orgToUniRecord({ id: "https://ror.org/01abc" })).toBeNull();
  });

  it("orgClaims: claims carry api method, ror sourceUrl, and literal-appearing evidence windows", () => {
    const rec = ror.orgToUniRecord(orgMatched())!;
    const body = bodyOf([orgMatched()]);
    const claims = ror.orgClaims(rec, orgMatched(), body);
    const fields = claims.map((c) => c.field).sort();
    expect(fields).toEqual(["altNames", "city", "countryCode", "founded", "website"]);
    for (const c of claims) {
      expect(c.method).toBe("api");
      expect(c.sourceUrl).toBe("https://ror.org/02mhbdp94");
      expect(c.evidence!.length).toBeGreaterThan(0);
    }
    const cc = claims.find((c) => c.field === "countryCode")!;
    expect(cc.value).toBe("US");
    expect(cc.evidence).toContain("US");
  });

  it("adapter run(): orgs are matched/unmatched against live universities via entity resolution", async () => {
    const uni = await seedUni({
      slug: "ror-matched-university-us",
      name: "ROR Matched University",
      website: "https://www.matched.example.edu",
    });
    const src = await makeSource(2, "fixture.ror.source");
    // identity corroboration: a published observation carries the wikidata cross-id
    await db.pipelineObservation.create({
      data: { sourceId: src.id, entityType: "university", entityKey: "wikidata:Q41147", status: "published", publishedId: uni.id },
    });

    const orgs = [orgMatched(), orgUnmatched()];
    const body = bodyOf(orgs);
    const ctx = {
      sourceKey: "fixture.ror.source",
      now: new Date(),
      fetch: async () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body,
        bytes: body.length,
        url: "https://fixture.local/organizations",
        contentType: "application/json",
        charset: "utf-8",
        notModified: false,
        durationMs: 1,
      }),
      log: () => {},
    } as unknown as NS.AdapterContext;

    const out = await ror.rorAdapter.run(ctx, { jobId: "j1", sourceKey: "fixture.ror.source", kind: "enrich", url: "", payload: {} });
    expect(out.records.length).toBe(2);
    expect(out.done).toBe(true);
    expect(out.nextPayload ?? null).toBeNull();
    expect(out.metrics!.orgs).toBe(2);
    expect(out.metrics!.matched).toBe(1);  // wikidata cross-id observation hit
    expect(out.metrics!.unmatched).toBe(1); // no observation, no domain, no name match
  });
});

// ------------------------------------------------------- entity resolution

describe("entity-resolution (DB)", () => {
  it("matches by wikidata id via a published observation", async () => {
    const uni = await seedUni({ slug: "res-obs-university-us", name: "Resolution Obs University" });
    const src = await makeSource(2, "fixture.obs.source");
    await db.pipelineObservation.create({
      data: { sourceId: src.id, entityType: "university", entityKey: "wikidata:Q777", status: "published", publishedId: uni.id },
    });
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q777",
      name: "Resolution Obs University",
      country: "United States",
      countryCode: "US",
      providerIds: { wikidata: "Q777" },
      sourceUrl: "https://www.wikidata.org/wiki/Q777",
    };
    const hit = await er.findExistingUniversity(rec);
    expect(hit?.id).toBe(uni.id);
  });

  it("matches by website registrable domain (subdomain-insensitive)", async () => {
    await seedUni({
      slug: "domain-match-university-de",
      name: "Domain Match University",
      country: "Germany",
      countryCode: "DE",
      website: "https://www.domainmatch.example.edu",
    });
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q888",
      name: "Something Else Entirely",
      country: "Germany",
      countryCode: "DE",
      website: "https://mail.domainmatch.example.edu",
      providerIds: { wikidata: "Q888" },
      sourceUrl: "https://www.wikidata.org/wiki/Q888",
    };
    const hit = await er.findExistingUniversity(rec);
    expect(hit?.slug).toBe("domain-match-university-de");
  });

  it("matches by normalized name + country (case/spacing insensitive)", async () => {
    await seedUni({
      slug: "fixture-namesake-university-nl",
      name: "Fixture Namesake University",
      country: "Netherlands",
      countryCode: "NL",
    });
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q889",
      name: "fixture   NAMESAKE university",
      country: "Netherlands",
      countryCode: "NL",
      sourceUrl: "https://www.wikidata.org/wiki/Q889",
    };
    const hit = await er.findExistingUniversity(rec);
    expect(hit?.slug).toBe("fixture-namesake-university-nl");
  });

  it("ambiguous name-only match → null (never merges on name similarity alone)", async () => {
    await seedUni({ slug: "ambiguous-university-fr", name: "Ambiguous University", country: "France", countryCode: "FR" });
    // same name, DIFFERENT country → identity conflict → null
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q890",
      name: "Ambiguous University",
      country: "United States",
      countryCode: "US",
      sourceUrl: "https://www.wikidata.org/wiki/Q890",
    };
    expect(await er.findExistingUniversity(rec)).toBeNull();
    expect(await er.hasNameOnlyUniversityMatch(rec)).toBe(true);
    // name-only (no country at all) → also null
    const rec2: NS.UniRecord = { ...rec, country: "", countryCode: "" };
    expect(await er.findExistingUniversity(rec2)).toBeNull();
  });
});

// ----------------------------------------------------------- publish gate

describe("publish gate (DB)", () => {
  it("university below the publish bar → rejected (missing countryCode)", async () => {
    const src = await makeSource(2, "gate.university.bar");
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q2001",
      name: "Bar-less University",
      country: "France",
      countryCode: "", // below bar
      website: "https://barless.example.edu",
      sourceUrl: "https://www.wikidata.org/wiki/Q2001",
    };
    const obs = await stage(src, "university", rec.entityKey, rec, uniClaimsFor(rec));
    const res = await pub.publishObservation(obs.id);
    expect(res.action).toBe("rejected");
    expect(res.reason).toContain("below publish bar");
    const after = await db.pipelineObservation.findUnique({ where: { id: obs.id } });
    expect(after.status).toBe("rejected");
    expect(after.rejectReason.startsWith("invalid-record:")).toBe(true);
    expect(await db.university.count()).toBe(0);
  });

  it("scholarship below the minimum bar → quarantined (stays staged, may enrich later)", async () => {
    const src = await makeSource(2, "gate.scholarship.bar");
    const rec: NS.ScholarshipRecord = {
      entityKey: "wikidata:Q2002",
      name: "Bare Award",
      provider: "", // below bar
      url: "",      // below bar
      sourceUrl: "https://www.wikidata.org/wiki/Q2002",
    };
    const obs = await stage(src, "scholarship", rec.entityKey, rec, []);
    const res = await pub.publishObservation(obs.id);
    expect(res.action).toBe("quarantined");
    expect(res.reason.startsWith("below-min-publish-bar")).toBe(true);
    const after = await db.pipelineObservation.findUnique({ where: { id: obs.id } });
    expect(after.status).toBe("quarantined");
    expect(after.rejectReason).toBe("below-min-publish-bar");
    expect(await db.scholarship.count()).toBe(0);
  });

  it("tier-3 lead WITHOUT corroboration → quarantined", async () => {
    const src = await makeSource(3, "gate.lead.lonely");
    const rec: NS.UniRecord = {
      entityKey: "web:lonely.example.edu",
      name: "Lonely Lead College",
      country: "",
      countryCode: "",
      website: "https://lonely.example.edu",
      sourceUrl: "https://en.wikipedia.org/wiki/SomeList",
    };
    const obs = await stage(src, "university", rec.entityKey, rec, [
      claim(rec.entityKey, "university", "website", rec.website!),
    ]);
    const res = await pub.publishObservation(obs.id);
    expect(res.action).toBe("quarantined");
    expect(res.reason).toBe("tier3-lead-needs-corroboration");
    expect(await db.university.count()).toBe(0);
  });

  it("tier-3 lead WITH tier-1/2 corroboration → passes the gate and merges into the live row", async () => {
    // corroborated identity: live university + a published tier-2 observation for the same QID
    const uni = await seedUni({ slug: "corrob-university-us", name: "Corrob University", city: "" });
    const t2 = await makeSource(2, "gate.corrob.t2");
    await db.pipelineObservation.create({
      data: { sourceId: t2.id, entityType: "university", entityKey: "wikidata:Q222", status: "published", publishedId: uni.id },
    });

    const t3 = await makeSource(3, "gate.lead.corroborated");
    const rec: NS.UniRecord = {
      entityKey: "wikidata:Q222",
      name: "Corrob University",
      country: "",
      countryCode: "",
      city: "Cambridge",
      website: "https://corrob.example.edu",
      providerIds: { wikidata: "Q222" },
      sourceUrl: "https://en.wikipedia.org/wiki/Corrob_University",
    };
    const obs = await stage(t3, "university", rec.entityKey, rec, [
      claim(rec.entityKey, "university", "city", "Cambridge"),
    ]);
    const res = await pub.publishObservation(obs.id);
    // corroborated tier-3 evidence may fill an EMPTY field on the live row
    expect(res.action).toBe("updated");
    expect(res.fieldsWritten).toContain("city");
    const after = await db.pipelineObservation.findUnique({ where: { id: obs.id } });
    expect(after.status).toBe("published");
    const row = await db.university.findUnique({ where: { id: uni.id } });
    expect(row.city).toBe("Cambridge");
  });

  it("new university publish → row + pipelineState + provenance + completeness > 0 + verifiedAt null", async () => {
    const src = await makeSource(2, "gate.uni.create");
    const rec = fullUniRecord();
    const claims = uniClaimsFor(rec);
    const obs = await stage(src, "university", rec.entityKey, rec, claims);

    const res = await pub.publishObservation(obs.id);
    expect(res.action).toBe("published");
    expect(res.entityId).toBeTruthy();

    const row = await db.university.findUnique({ where: { id: res.entityId! } });
    expect(row.name).toBe("Fixture Delta University");
    expect(row.countryCode).toBe("GH");
    expect(row.slug).toBe("fixture-delta-university-gh");
    expect(row.verifiedAt).toBeNull();              // human semantics — never set by the pipeline
    expect(row.pipelineState).toBe("machine-verified"); // tier-2 + ≥3 claims
    expect(row.completenessScore).toBeGreaterThan(0);

    const prov = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: row.id } });
    expect(prov.length).toBeGreaterThanOrEqual(claims.length);
    expect(new Set(prov.map((p: any) => p.sourceKey))).toEqual(new Set([src.key]));

    const after = await db.pipelineObservation.findUnique({ where: { id: obs.id } });
    expect(after.status).toBe("published");
    expect(after.publishedId).toBe(row.id);
    expect(after.contentHash).toBe(er.recordHash(rec)); // stored hash == canonical record hash

    const srcAfter = await db.pipelineSource.findUnique({ where: { id: src.id } });
    expect(srcAfter.recordsYielded).toBe(1);
  });

  it("re-publishing the same observation with the same hash → skipped, no duplicate rows", async () => {
    const src = await makeSource(2, "gate.uni.idempotent");
    const rec = fullUniRecord();
    const obs = await stage(src, "university", rec.entityKey, rec, uniClaimsFor(rec));

    const first = await pub.publishObservation(obs.id);
    expect(first.action).toBe("published");
    const provCount1 = await db.fieldProvenance.count({ where: { entityType: "university", entityId: first.entityId! } });

    const second = await pub.publishObservation(obs.id);
    expect(second.action).toBe("skipped");
    expect(second.reason).toContain("unchanged");
    expect(await db.university.count()).toBe(1);
    expect(await db.fieldProvenance.count({ where: { entityType: "university", entityId: first.entityId! } })).toBe(provCount1);
  });

  it("equal-tier conflict → needs_review, live value NOT overwritten, BOTH provenance rows preserved", async () => {
    const srcA = await makeSource(2, "gate.conflict.a");
    const recA: NS.UniRecord = { ...fullUniRecord(), entityKey: "wikidata:Q3001", name: "Conflict University", providerIds: { wikidata: "Q3001" }, website: "https://orig.example.edu", city: "" };
    const claimsA = uniClaimsFor(recA);
    const obsA = await stage(srcA, "university", recA.entityKey, recA, claimsA);
    const resA = await pub.publishObservation(obsA.id);
    expect(resA.action).toBe("published");
    const uniId = resA.entityId!;

    const srcB = await makeSource(2, "gate.conflict.b"); // SAME tier
    const recB: NS.UniRecord = { ...recA, website: "https://other.example.edu", raw: undefined };
    const claimsB = uniClaimsFor(recB);
    const obsB = await stage(srcB, "university", recB.entityKey, recB, claimsB);
    const resB = await pub.publishObservation(obsB.id);
    expect(resB.action).toBe("skipped"); // gate refuses to overwrite an equal-tier statement

    const row = await db.university.findUnique({ where: { id: uniId } });
    expect(row.website).toBe("https://orig.example.edu");   // untouched
    expect(row.pipelineState).toBe("needs_review");         // flagged, not clobbered
    const note = await db.pipelineObservation.findUnique({ where: { id: obsB.id } });
    expect(note.publishNote).toContain("conflict:website");
    expect(note.publishNote).toContain("incoming=https://other.example.edu");

    const webProv = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: uniId, field: "website" } });
    expect(webProv.length).toBe(2); // both statements preserved side by side
    expect(new Set(webProv.map((p: any) => p.sourceKey))).toEqual(new Set([srcA.key, srcB.key]));
  });

  it("tier-1 over tier-2 → overwrites the field and appends a changeLog entry", async () => {
    const srcT2 = await makeSource(2, "gate.tier.t2");
    const recA: NS.UniRecord = { ...fullUniRecord(), entityKey: "wikidata:Q3002", name: "Tier University", providerIds: { wikidata: "Q3002" }, website: "https://v1.example.edu", city: "" };
    const obsA = await stage(srcT2, "university", recA.entityKey, recA, uniClaimsFor(recA));
    const resA = await pub.publishObservation(obsA.id);
    expect(resA.action).toBe("published");
    const uniId = resA.entityId!;

    const srcT1 = await makeSource(1, "gate.tier.t1"); // stronger tier
    const recB: NS.UniRecord = { ...recA, website: "https://v2.example.edu", raw: undefined };
    const obsB = await stage(srcT1, "university", recB.entityKey, recB, uniClaimsFor(recB));
    const resB = await pub.publishObservation(obsB.id);
    expect(resB.action).toBe("updated");
    expect(resB.fieldsWritten).toContain("website");

    const row = await db.university.findUnique({ where: { id: uniId } });
    expect(row.website).toBe("https://v2.example.edu"); // stronger evidence wins
    const log = JSON.parse(row.changeLog) as { summary: string; fields: string[] }[];
    expect(log.length).toBe(1);
    expect(log[0].summary).toContain(srcT1.key);
    expect(log[0].fields).toContain("website");
  });

  it("new scholarship publish → row with USD display amount + provenance + completeness (rubric-exact)", async () => {
    const src = await makeSource(2, "gate.sch.create");
    const rec: NS.ScholarshipRecord = {
      entityKey: "wikidata:Q333",
      name: "Fixture Excellence Grant",
      provider: "Fixture Foundation",
      amountRaw: "€5,000", // FX is display-only; original string kept in provenance
      deadline: "2027-03-01",
      deadlineKind: "fixed",
      levels: ["master"],
      description: "Supports master students.",
      url: "https://fixture.example.org/grant",
      sourceUrl: "https://fixture.example.org/grant",
    };
    const claims: NS.FieldClaim[] = [
      claim(rec.entityKey, "scholarship", "name", rec.name),
      claim(rec.entityKey, "scholarship", "provider", rec.provider),
      claim(rec.entityKey, "scholarship", "url", rec.url),
      claim(rec.entityKey, "scholarship", "deadline", rec.deadline!),
      claim(rec.entityKey, "scholarship", "description", rec.description!),
    ];
    const obs = await stage(src, "scholarship", rec.entityKey, rec, claims);
    const res = await pub.publishObservation(obs.id);
    expect(res.action).toBe("published");

    const row = await db.scholarship.findUnique({ where: { id: res.entityId! } });
    expect(row.amount).toBe(5400); // 5000 EUR × 1.08 display rate, rounded
    expect(row.deadline).not.toBeNull();
    expect(row.deadlineKind).toBe("fixed");
    expect(row.pipelineState).toBe("machine-verified");
    // published rubric: name 15 + provider 15 + url 20 + levels 10 + deadline 10 + amount 5 + description 5
    expect(row.completenessScore).toBe(80);

    const prov = await db.fieldProvenance.findMany({ where: { entityType: "scholarship", entityId: row.id } });
    expect(prov.length).toBeGreaterThanOrEqual(6); // 5 claims + amount fallback claim
    const amountProv = prov.find((p: any) => p.field === "amount")!;
    expect(amountProv.rawValue).toBe("€5,000"); // ORIGINAL string preserved, per spec
    expect(amountProv.value).toBe("5400");
  });
});

// ------------------------------------------------------- provenance writer

describe("provenance-writer (DB)", () => {
  it("upsert: one row per (entity, field, source); identical re-write only refreshes lastVerifiedAt", async () => {
    const uni = await seedUni({ slug: "prov-university-us" });
    const claims: NS.FieldClaim[] = [
      claim("wikidata:Q1", "university", "website", "https://prov.example.edu"),
      claim("wikidata:Q1", "university", "country", "Ghana"),
    ];
    const n1 = await pw.writeProvenance("university", uni.id, claims, "prov.source");
    expect(n1).toBe(2);
    const rows1 = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: uni.id } });
    expect(rows1.length).toBe(2);

    const n2 = await pw.writeProvenance("university", uni.id, claims, "prov.source");
    expect(n2).toBe(2); // re-verification, not new rows
    const rows2 = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: uni.id } });
    expect(rows2.length).toBe(2);
    for (const r of rows2 as any[]) {
      expect(r.firstSeenAt.getTime()).toBeLessThanOrEqual(r.lastVerifiedAt.getTime());
    }
  });

  it("changed value for the same field+source updates in place; firstSeenAt preserved", async () => {
    const uni = await seedUni({ slug: "prov-university-2-us" });
    const before = new Date(Date.now() - 1000);
    await pw.writeProvenance("university", uni.id, [claim("k", "university", "website", "https://old.example.edu")], "prov.source");
    const row1 = await db.fieldProvenance.findFirstOrThrow({ where: { entityType: "university", entityId: uni.id, field: "website" } });
    expect(row1.value).toBe("https://old.example.edu");

    await pw.writeProvenance("university", uni.id, [claim("k", "university", "website", "https://new.example.edu")], "prov.source");
    const rows = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: uni.id, field: "website" } });
    expect(rows.length).toBe(1); // upsert, never duplicate
    expect(rows[0].value).toBe("https://new.example.edu");
    expect(rows[0].id).toBe(row1.id);
    expect(rows[0].contentHash).not.toBe(row1.contentHash);
    expect((rows[0] as any).firstSeenAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
  });
});

// ------------------------------------------------------------ record hash

describe("recordHash (pure)", () => {
  it("stable under key re-ordering and absent-vs-undefined fields; sensitive to value changes", () => {
    const rec = fullUniRecord();
    const shuffled: NS.UniRecord = {
      raw: undefined,
      sourceUrl: rec.sourceUrl,
      providerIds: rec.providerIds,
      website: rec.website,
      city: rec.city,
      countryCode: rec.countryCode,
      country: rec.country,
      name: rec.name,
      entityKey: rec.entityKey,
    };
    expect(er.recordHash(shuffled)).toBe(er.recordHash(rec));

    const changed = { ...rec, website: "https://other.example.edu" };
    expect(er.recordHash(changed)).not.toBe(er.recordHash(rec));

    const sch: NS.ScholarshipRecord = {
      entityKey: "wikidata:Q333", name: "Grant", provider: "Foundation", url: "https://x.example.org",
      sourceUrl: "https://x.example.org",
    };
    expect(er.recordHash(sch)).not.toBe(er.recordHash(rec));
  });
});

// ---------------------------------------------- data quality (real DB, read-only)

describe("data quality (read-only, real DB)", () => {
  const realDbAvailable = existsSync(REAL_DB);
  let client: any = null;
  const cantOpen = (e: unknown): boolean =>
    /unable to open|cantopen|SQLITE_CANTOPEN|Connection refused/i.test(String((e as Error)?.message ?? ""));

  beforeAll(async () => {
    if (!realDbAvailable) return;
    try {
      client = new PrismaClientCtor({ datasourceUrl: `file:${REAL_DB}` });
    } catch {
      client = null;
    }
  });
  afterAll(async () => {
    try {
      await client?.$disconnect();
    } catch {
      /* ignore */
    }
  });

  it.skipIf(!realDbAvailable)("universities: name + country always present, slugs unique", async () => {
    if (!client) return;
    try {
      const rows = await client.university.findMany({ select: { name: true, country: true, slug: true } });
      expect(rows.length).toBeGreaterThan(0);
      const slugs = rows.map((r: any) => r.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
      for (const r of rows) {
        expect(r.name.trim().length).toBeGreaterThan(0);
        expect(r.country.trim().length).toBeGreaterThan(0);
      }
    } catch (e) {
      if (cantOpen(e)) return; // unreachable right now — skip gracefully
      throw e;
    }
  });

  it.skipIf(!realDbAvailable)("scholarship amounts are >= 0 and urls are https where present", async () => {
    if (!client) return;
    try {
      const schs = await client.scholarship.findMany({ select: { amount: true, url: true } });
      for (const s of schs) {
        expect(s.amount).toBeGreaterThanOrEqual(0);
        if (s.url) expect(s.url.startsWith("https://")).toBe(true);
      }
      const unis = await client.university.findMany({ select: { website: true } });
      for (const u of unis) {
        // Security rule: published websites must be http(s) URLs only (no
        // javascript:/data:/file: schemes). Plain http:// is legitimate —
        // many real official university sites (esp. emerging regions) still
        // serve http; the SSRF-safe fetcher + UI rel policies cover the rest.
        if (u.website) expect(/^https?:\/\//.test(u.website)).toBe(true);
      }
    } catch (e) {
      if (cantOpen(e)) return;
      throw e;
    }
  });
});
