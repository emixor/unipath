/**
 * Autonomous discovery engine tests (Task 24).
 *
 * Covers: multilingual terminology, authority-suffix classification, parser
 * config validation/execution/generation/drift, generic extractors, discovery
 * channels (link/sitemap/feed/directory/entity/search + saturation), candidate
 * enqueue dedup/safety, trust assessment verdicts + auto-registration, stats
 * (diminishing returns, LLM budget), coverage gaps, and the engine-level
 * gated scheduler cycles + a full discovery→assess→auto-register integration.
 *
 * DB isolation follows the pipeline-test-*.db convention (see
 * pipeline-adapters.test.ts): env override FIRST, dynamic imports, PRAGMA
 * guard, per-test table cleanup, unlink in afterAll.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "bun:test";
import { execSync } from "child_process";
import { existsSync, rmSync } from "fs";
import { join } from "path";

const ROOT = "/home/z/my-project";
const TEST_DB = join(ROOT, "db", "pipeline-test-discovery.db");
const TEST_DB_URL = `file:${TEST_DB}`;

process.env.DATABASE_URL = TEST_DB_URL;

let db: any;
let term: typeof import("../src/lib/pipeline/discovery/terminology");
let assess: typeof import("../src/lib/pipeline/discovery/assess");
let channels: typeof import("../src/lib/pipeline/discovery/channels");
let stats: typeof import("../src/lib/pipeline/discovery/stats");
let sp: typeof import("../src/lib/pipeline/discovery/search-provider");
let pc: typeof import("../src/lib/pipeline/parser-config");
let gen: typeof import("../src/lib/pipeline/extract/generic");
let engine: typeof import("../src/lib/pipeline/engine");
let reg: typeof import("../src/lib/pipeline/registry");
let FetchErrorCtor: typeof import("../src/lib/pipeline/fetcher").FetchError;

const TEST_DB_RE = /pipeline-test-.+\.db$/;
let boundFile = "";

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
  await db.parserConfig.deleteMany({});
  await db.discoveryCandidate.deleteMany({});
  await db.pipelineSource.deleteMany({});
  await db.programme.deleteMany({});
  await db.scholarship.deleteMany({});
  await db.university.deleteMany({});
}

beforeAll(async () => {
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
  term = await import("../src/lib/pipeline/discovery/terminology");
  assess = await import("../src/lib/pipeline/discovery/assess");
  channels = await import("../src/lib/pipeline/discovery/channels");
  stats = await import("../src/lib/pipeline/discovery/stats");
  sp = await import("../src/lib/pipeline/discovery/search-provider");
  pc = await import("../src/lib/pipeline/parser-config");
  gen = await import("../src/lib/pipeline/extract/generic");
  engine = await import("../src/lib/pipeline/engine");
  reg = await import("../src/lib/pipeline/registry");
  FetchErrorCtor = (await import("../src/lib/pipeline/fetcher")).FetchError;

  // Zombie-binding recovery (same protocol as pipeline-adapters.test.ts):
  // bun shares ONE PrismaClient across test files, and a sibling file's
  // afterAll may have already unlinked the file the client is bound to —
  // reads on the open inode work, writes fail 'readonly'. Disconnecting
  // forces Prisma to resolve env(DATABASE_URL) again at reconnect, which
  // lands on OUR pushed test DB. We never adopt a non-pipeline-test file.
  let actual = await bindingFile();
  if (!actual.endsWith("pipeline-test-discovery.db")) {
    if (actual && !TEST_DB_RE.test(actual.split("/").pop() ?? "")) {
      throw new Error(
        `DB isolation guard failed: shared client bound to '${actual || "nothing"}' — not a dedicated pipeline-test-*.db`,
      );
    }
    await db.$disconnect();
    actual = await bindingFile();
  }
  if (!actual.endsWith("pipeline-test-discovery.db")) {
    throw new Error(
      `DB isolation guard failed: re-bind landed on '${actual || "nothing"}' instead of pipeline-test-discovery.db`,
    );
  }
  boundFile = actual;
  await db.$queryRawUnsafe("PRAGMA journal_mode=WAL;");
  await db.$queryRawUnsafe("PRAGMA busy_timeout=5000;");
});

afterAll(async () => {
  try {
    const cur = await bindingFile();
    if (cur === boundFile && TEST_DB_RE.test(cur)) {
      await db.$disconnect();
      for (const suffix of ["", "-journal", "-wal", "-shm"]) {
        if (existsSync(TEST_DB + suffix)) rmSync(TEST_DB + suffix);
      }
    }
  } catch {
    /* best-effort cleanup */
  }
});

/* ————— helpers ————— */

const NOW = new Date("2026-10-16T12:00:00Z");

function stubFetch(routes: Record<string, string | Error>) {
  return async (url: string): Promise<any> => {
    const hit = routes[url] ?? routes["*"];
    if (hit instanceof Error) throw hit;
    if (hit === undefined) throw new Error(`stub 404: ${url}`);
    return {
      status: 200,
      headers: {},
      body: hit,
      bytes: hit.length,
      url,
      contentType: "text/html; charset=utf-8",
      charset: "utf-8",
      notModified: false,
      durationMs: 1,
    };
  };
}

function deps(overrides: Partial<channels.ChannelDeps> = {}): channels.ChannelDeps {
  return {
    db,
    fetch: stubFetch({}),
    now: NOW,
    searchProvider: new sp.NullSearchProvider(),
    budget: { maxFetches: 6, maxCandidates: 15, maxDomains: 10 },
    log: () => {},
    ...overrides,
  };
}

async function seedSource(key: string, over: Record<string, unknown> = {}) {
  const data = {
    key,
    name: key,
    domain: 'example.edu',
    tier: 1,
    adapter: 'official-site',
    entryUrl: 'https://www.example.edu/',
    robotsState: 'allowed',
    rateMs: 10,
    enabled: true,
    ...over,
  };
  return db.pipelineSource.upsert({ where: { key }, update: over, create: data });
}

const LISTING_HTML = `<!doctype html><html><head><title>Scholarships — Example University</title></head>
<body><h1>International Scholarships</h1>
<ul id="results">
<li><a href="/scholarship/dean-excellence">Dean's Excellence Award</a><p>Tuition waiver for international students.</p></li>
<li><a href="/scholarship/global-leaders">Global Leaders Grant</a><p>Deadline: 31 October 2027. Worth $20,000 per year.</p></li>
<li><a href="/scholarship/research-fund">Research Fellowship</a><p>For master applicants.</p></li>
<li><a href="/scholarship/legacy">Legacy Bursary</a></li>
</ul></body></html>`;

const DETAIL_HTML = `<!doctype html><html><head><title>Dean's Excellence Award — Example University</title>
<meta name="description" content="A merit award covering tuition for outstanding international applicants.">
</head><body>
<h1>Dean's Excellence Award</h1>
<p>The Dean's Excellence Award is a merit scholarship for international students entering the master programme.</p>
<dl>
<dt>Deadline:</dt><dd>31 October 2027</dd>
<dt>Amount:</dt><dd>$20,000 per year</dd>
<dt>Eligibility:</dt><dd>Open to applicants from any country with a bachelor degree</dd>
</dl>
</body></html>`;

/* ————— 1. terminology ————— */

describe("terminology registry", () => {
  it("matches scholarship concepts across languages", () => {
    expect(term.matchConcepts("apply for a scholarship today").some((m) => m.concept === "scholarship")).toBe(true);
    expect(term.matchConcepts("bourse d'excellence").some((m) => m.concept === "scholarship" && m.language === "fr")).toBe(true);
    expect(term.matchConcepts("stipendien für internationale studierende").some((m) => m.concept === "scholarship" && m.language === "de")).toBe(true);
    expect(term.matchConcepts("中国国家留学基金委奖学金").some((m) => m.concept === "scholarship")).toBe(true);
    expect(term.matchConcepts("奨学金のご案内").some((m) => m.concept === "scholarship")).toBe(true);
    expect(term.matchConcepts("장학금 안내").some((m) => m.concept === "scholarship")).toBe(true);
    expect(term.matchConcepts("منح دراسية للطلاب الدوليين").some((m) => m.concept === "scholarship")).toBe(true);
    expect(term.matchConcepts("burs baik di indonesia").some((m) => m.concept === "scholarship" && m.language === "tr")).toBe(true);
    expect(term.matchConcepts("học bổng du học").some((m) => m.concept === "scholarship")).toBe(true);
  });

  it("matches distinct concepts without duplicates", () => {
    const concepts = term.matchConcepts("scholarship deadline and tuition fees for international students").map((m) => m.concept);
    expect(new Set(concepts).size).toBe(concepts.length);
    expect(concepts).toContain("scholarship");
    expect(concepts).toContain("deadline");
    expect(concepts).toContain("tuition");
    expect(concepts).toContain("international-students");
  });

  it("classifies URL paths in several languages", () => {
    expect(term.matchPath("/en/scholarships")).toContain("scholarship");
    expect(term.matchPath("/fr/bourses")).toContain("scholarship");
    expect(term.matchPath("/de/stipendien")).toContain("scholarship");
    expect(term.matchPath("/admissions/apply")).toContain("admissions");
    expect(term.matchPath("/studiengang/master")).toContain("programme");
    expect(term.matchPath("/about/history")).toEqual([]);
    // segment boundary: /scholarshipx/ does NOT match
    expect(term.matchPath("/scholarshipx/page")).toEqual([]);
  });

  it("infers category and score", () => {
    expect(term.categoryFromConcepts(["scholarship"])).toBe("scholarship");
    expect(term.categoryFromConcepts(["programme", "university"])).toBe("programme");
    expect(term.categoryFromConcepts(["university"])).toBe("university");
    expect(term.categoryFromConcepts([])).toBe("page");
    expect(term.scoreFromConcepts(["scholarship"])).toBeGreaterThan(term.scoreFromConcepts(["deadline"]));
    expect(term.scoreFromConcepts(["scholarship", "scholarship"])).toBe(term.scoreFromConcepts(["scholarship"]));
  });

  it("spam patterns catch irrelevant domains", () => {
    const spam = term.SPAM_PATTERNS;
    expect(spam.some((re) => re.test("https://casino.example/win-big"))).toBe(true);
    expect(spam.some((re) => re.test("https://essay-writing-service.example/buy"))).toBe(true);
    expect(spam.some((re) => re.test("https://www.example.edu/scholarships"))).toBe(false);
  });
});

/* ————— 2. authority suffixes ————— */

describe("officialSuffixSignal", () => {
  it("recognizes controlled suffixes as strong evidence", () => {
    for (const host of ["mit.edu", "ox.ac.uk", "u-tokyo.ac.jp", "tsinghua.edu.cn", "university.gov.uk", "study.go.jp", "unimelb.edu.au"]) {
      const s = assess.officialSuffixSignal(host);
      expect(s).not.toBeNull();
      expect(s?.weight).toBe(0.35);
    }
  });
  it("gives weak evidence for unlisted .ac/.edu/.gov cc patterns", () => {
    const s = assess.officialSuffixSignal("university.ac.zz");
    expect(s?.signal).toBe("official-suffix-weak");
    expect(s?.weight).toBe(0.15);
  });
  it("returns null for plain commercial domains", () => {
    expect(assess.officialSuffixSignal("scholarships-site.com")).toBeNull();
    expect(assess.officialSuffixSignal("university-helper.org")).toBeNull();
  });
});

/* ————— 3. parser config ————— */

describe("parser config", () => {
  it("accepts safe selectors and rejects unsafe ones", () => {
    for (const ok of ["ul li", "div.item > a", "h1", ".result", "#main [data-x]", "table tr", "dd"]) {
      expect(pc.validateSelector(ok)).toBe(true);
    }
    for (const bad of ["", "a{};javascript:alert(1)", "div < script", "a::first-child;{}", "li > @import", ".x{background:url(//evil)}"]) {
      expect(pc.validateSelector(bad)).toBe(false);
    }
    // attribute selectors with arbitrary values are inert (we MATCH on them,
    // never execute) — valid selector syntax
    expect(pc.validateSelector("a[onclick=alert]")).toBe(true);
  });

  it("validates configs via the zod schema", () => {
    const ok = pc.validateConfig({
      pageType: "scholarship-listing", itemSelector: "ul li", fields: { name: { selector: "a", attr: "text" }, url: { selector: "a", attr: "href" } }, maxItems: 10, version: 1,
    });
    expect(ok.ok).toBe(true);
    const bad = pc.validateConfig({ pageType: "nope", itemSelector: "ul li", fields: {}, maxItems: 1, version: 1 });
    expect(bad.ok).toBe(false);
    const unsafe = pc.validateConfig({ pageType: "scholarship-listing", itemSelector: "a{}", fields: {}, maxItems: 1, version: 1 });
    expect(unsafe.ok).toBe(false);
  });

  it("selects elements: tag, class, id, attr, descendant, child", () => {
    const html = `<div id="root"><ul class="list"><li><a href="/a">A</a></li><li class="x"><a href="/b">B</a></li></ul><p data-x="1">p</p><section><ul><li>inner</li></ul></section></div>`;
    expect(pc.selectAll(html, "li").length).toBe(3);
    expect(pc.selectAll(html, "li.x").length).toBe(1);
    expect(pc.selectAll(html, "#root .list li").length).toBe(2);
    expect(pc.selectAll(html, "[data-x]").length).toBe(1);
    expect(pc.selectAll(html, "ul > li").length).toBe(3);
    expect(pc.selectAll(html, "section li").length).toBe(1);
    expect(pc.selectAll(html, "span li")).toEqual([]); // no match
    expect(pc.selectAll(html, "a{}")).toEqual([]); // unsafe → empty, never throws
  });

  it("executes a listing config into {name,url} pairs with pagination", () => {
    const cfg = pc.generateListingConfig(LISTING_HTML, "scholarship-listing");
    expect(cfg).not.toBeNull();
    const run = pc.runParserConfig(cfg as any, LISTING_HTML, "https://www.example.edu/scholarships", NOW, "Example University");
    expect(run.itemCount).toBe(4);
    expect(run.listings.map((l) => l.name)).toContain("Dean's Excellence Award");
    expect(run.listings.every((l) => l.url.startsWith("https://www.example.edu"))).toBe(true);
    expect(run.listings.every((l) => l.url.length > 0)).toBe(true);
  });

  it("executes a detail config preserving evidence + never inventing", () => {
    const cfg: pc.ParserConfigData = {
      pageType: "scholarship-detail",
      itemSelector: "body",
      version: 1,
      maxItems: 1,
      fields: {
        name: { selector: "h1", attr: "text" },
        deadline: { selector: "dd", attr: "text", label: "Deadline" },
        amount: { selector: "dd", attr: "text", label: "Amount" },
        eligibility: { selector: "dd", attr: "text", label: "Eligibility" },
      },
    };
    const run = pc.runParserConfig(cfg, DETAIL_HTML, "https://www.example.edu/scholarship/dean-excellence", NOW, "Example University");
    expect(run.records.length).toBe(1);
    const rec = run.records[0];
    expect(rec.name).toBe("Dean's Excellence Award");
    expect(rec.deadline).toBe("2027-10-31");
    expect(rec.amount).toBe(null); // "fully covered" not claimed; raw preserved
    expect(rec.amountRaw).toBe("$20,000 per year");
    const fields = Object.fromEntries(run.claims.map((c) => [c.field, c]));
    expect(fields.deadline.evidence).toContain("31 October 2027"); // literal-in-document
    expect(fields.deadline.rawValue).toContain("31 October 2027");
  });

  it("generates a detail config from h1+labeled dl structure", () => {
    const cfg = pc.generateDetailConfig(DETAIL_HTML);
    expect(cfg).not.toBeNull();
    expect((cfg as any).fields.name.selector).toBe("h1");
  });

  it("detects drift: zero-drop and >50% drop, not normal fluctuation", () => {
    expect(pc.detectDrift({ recordCount: 10, ranAt: NOW }, 0).drift).toBe(true);
    expect(pc.detectDrift({ recordCount: 10, ranAt: NOW }, 4).drift).toBe(true);
    expect(pc.detectDrift({ recordCount: 10, ranAt: NOW }, 6).drift).toBe(false);
    expect(pc.detectDrift({ recordCount: 0, ranAt: NOW }, 0).drift).toBe(false); // consistent zero is not drift
    expect(pc.detectDrift({ recordCount: 3, ranAt: NOW }, 2).drift).toBe(false); // small source
  });

  it("sample hash is stable and content-sensitive", () => {
    expect(pc.sampleHash("<html>a</html>")).toBe(pc.sampleHash("<html>a</html>"));
    expect(pc.sampleHash("<html>a</html>")).not.toBe(pc.sampleHash("<html>b</html>"));
  });
});

/* ————— 4. generic extractors ————— */

describe("generic extractors", () => {
  it("extracts a scholarship with literal evidence", () => {
    const { record, claims } = gen.extractScholarshipFromHtml(DETAIL_HTML, "https://www.example.edu/scholarship/dean-excellence", "Example University", NOW);
    expect(record).not.toBeNull();
    expect(record!.name).toBe("Dean's Excellence Award");
    expect(record!.provider).toBe("Example University");
    expect(record!.deadline).toBe("2027-10-31");
    expect(record!.levels).toContain("master");
    const byField = Object.fromEntries(claims.map((c) => [c.field, c]));
    expect(byField.deadline.evidence.length).toBeGreaterThan(0);
    expect(byField.eligibility.rawValue.toLowerCase()).toContain("open to applicants");
  });

  it("returns no record when no name exists", () => {
    const { record } = gen.extractScholarshipFromHtml("<html><body><p>nothing</p></body></html>", "https://x.example.edu/p", "X", NOW);
    expect(record).toBeNull();
  });

  it("extracts JSON-LD Course programmes", () => {
    const html = `<html><head><script type="application/ld+json">{"@graph":[{"@type":"Course","name":"MSc Data Science","url":"/study/msc-data"},{"@type":"Course","name":"BSc Economics"},{"@type":"WebSite","name":"x"}]}</script></head><body></body></html>`;
    const progs = gen.extractProgrammesFromJsonLd(html, "https://www.example.edu/");
    expect(progs.length).toBe(2);
    expect(progs[0].name).toBe("MSc Data Science");
    expect(progs[0].level).toBe("master");
    expect(progs[1].level).toBe("bachelor");
    expect(progs[0].applicationUrl).toContain("https://www.example.edu/study/msc-data");
  });

  it("outboundLinks returns cross-domain only, resolved", () => {
    const html = `<a href="/internal">i</a><a href="https://other.example.org/scholarships">ext</a><a href="#frag">f</a>`;
    const links = gen.outboundLinks(html, "https://www.example.edu/page", 10);
    expect(links.length).toBe(1);
    expect(links[0].url).toBe("https://other.example.org/scholarships");
  });
});

/* ————— 5. candidate enqueue ————— */

describe("enqueueCandidates", () => {
  beforeEach(async () => {
    await cleanDb();
    // NOTE: domain must NOT be example.edu — domainOf(university.example.edu)
    // is the registrable domain example.edu, which would shadow the candidates
    await seedSource("src.example", { domain: "other.org" });
  });

  it("dedups by URL, skips unsafe/spam/irrelevant, counts duplicates", async () => {
    const d = deps();
    const r1 = await channels.enqueueCandidates(d, [
      { url: "https://university.example.edu/scholarships", origin: "link", method: "link:test", anchorText: "scholarships for international students" },
      { url: "https://university.example.edu/scholarships", origin: "link", method: "link:test", anchorText: "scholarships" }, // same URL
    ]);
    expect(r1.enqueued).toBe(1);
    expect(r1.duplicates).toBe(1);

    const r2 = await channels.enqueueCandidates(d, [
      { url: "https://casino.example.com/", origin: "link", method: "link:test", anchorText: "gambling" },
      { url: "https://plain.example.com/", origin: "link", method: "link:test", anchorText: "nothing relevant here" },
      { url: "https://ok.example.edu/logo.png", origin: "link", method: "link:test", anchorText: "scholarship" },
      { url: "javascript:alert(1)", origin: "link", method: "link:test", anchorText: "scholarship" },
    ]);
    expect(r2.enqueued).toBe(0);
    expect(r2.skipped).toBe(4);
  });

  it("marks candidates on registered-source domains as duplicates", async () => {
    const d = deps();
    await seedSource("src.example", { domain: "example.edu" }); // covers university.example.edu
    const r = await channels.enqueueCandidates(d, [
      { url: "https://www.example.edu/financial-aid", origin: "link", method: "link:test", anchorText: "financial aid office" },
    ]);
    expect(r.enqueued).toBe(0);
    expect(r.duplicates).toBe(1);
  });

  it("caps per-run candidate count", async () => {
    const d = deps({ budget: { maxFetches: 6, maxCandidates: 2, maxDomains: 10 } });
    const r = await channels.enqueueCandidates(d, [
      { url: "https://a.example.edu/scholarships", origin: "link", method: "m", anchorText: "scholarships" },
      { url: "https://b.example.edu/scholarships", origin: "link", method: "m", anchorText: "scholarships" },
      { url: "https://c.example.edu/scholarships", origin: "link", method: "m", anchorText: "scholarships" },
    ]);
    expect(r.enqueued).toBe(2);
    expect(r.skipped).toBe(1);
  });
});

/* ————— 6. channels ————— */

describe("discovery channels", () => {
  beforeEach(cleanDb);

  it("linkChannel mines relevant links from a registered source and queues own-domain pages as fetch jobs", async () => {
    const src = await seedSource("uni.main", {
      domain: "example.edu",
      entryUrl: "https://www.example.edu/",
      adapter: "official-site",
    });
    const d = deps({
      fetch: stubFetch({
        "https://www.example.edu/": `<html><body>
          <a href="https://partner.example.org/scholarships">Partner scholarships</a>
          <a href="https://other.example.net/financial-aid">Financial aid portal</a>
          <a href="https://www.example.edu/admissions/scholarships">Our scholarships</a>
          <a href="https://www.example.edu/about">About us</a>
        </body></html>`,
      }),
    });
    const r = await channels.linkChannel(d, "uni.main");
    expect(r.pagesFetched).toBe(1);
    expect(r.candidatesEnqueued).toBe(2); // cross-domain relevant
    expect(r.directJobs).toBe(1); // own-domain scholarship page
    const job = await db.crawlJob.findFirst({ where: { sourceId: src.id, kind: "fetch" } });
    expect(job).not.toBeNull();
    expect(JSON.parse(job.payload).stage).toBe("pages");
    expect(job.url).toBe("https://www.example.edu/admissions/scholarships");
  });

  it("linkChannel handles fetch failure honestly", async () => {
    await seedSource("uni.dead", { domain: "dead.example", entryUrl: "https://dead.example/" });
    const d = deps({ fetch: stubFetch({ "https://dead.example/": new Error("boom") }) });
    const r = await channels.linkChannel(d, "uni.dead");
    expect(r.candidatesEnqueued).toBe(0);
    expect(r.notes.join(" ")).toContain("fetch failed");
  });

  it("sitemapChannel parses robots sitemap directives and filters by relevance", async () => {
    await seedSource("portal.main", { domain: "portal.example", entryUrl: "https://portal.example/", adapter: "portal" });
    const d = deps({
      fetch: stubFetch({
        "https://portal.example/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://portal.example/sitemap.xml",
        "https://portal.example/sitemap.xml": `<?xml version="1.0"?><urlset>
          <url><loc>https://portal.example/scholarships/list</loc></url>
          <url><loc>https://portal.example/about</loc></url>
          <url><loc>https://grants.example.org/scholarship-db</loc></url>
        </urlset>`,
      }),
    });
    const r = await channels.sitemapChannel(d, "portal.main");
    // own-domain locs are skipped (source owns them); cross-domain relevant kept
    expect(r.candidatesEnqueued).toBe(1);
    const cand = await db.discoveryCandidate.findFirst({});
    expect(cand?.url).toBe("https://grants.example.org/scholarship-db");
  });

  it("sitemapChannel honestly reports missing sitemaps", async () => {
    await seedSource("portal.nosm", { domain: "nosm.example", entryUrl: "https://nosm.example/", adapter: "portal" });
    const d = deps({ fetch: stubFetch({ "https://nosm.example/robots.txt": "User-agent: *\nAllow: /", "*": "<html>nope</html>" }) });
    const r = await channels.sitemapChannel(d, "portal.nosm");
    expect(r.candidatesEnqueued).toBe(0);
    expect(r.notes.join(" ")).toContain("no sitemap");
  });

  it("parseFeedItems reads RSS + Atom links", () => {
    const rss = `<rss><channel><item><title>A</title><link>https://a.example.org/scholarship-1</link></item>
      <item><title>B</title><link><![CDATA[ https://b.example.org/bourses ]]></link></item></channel></rss>`;
    expect(channels.parseFeedItems(rss).length).toBe(2);
    const atom = `<feed><entry><title>C</title><link href="https://c.example.org/stipendium"/></entry></feed>`;
    expect(channels.parseFeedItems(atom)[0].url).toBe("https://c.example.org/stipendium");
  });

  it("directoryChannel seeds curated agencies as candidates (idempotent)", async () => {
    const d = deps();
    const r1 = await channels.directoryChannel(d);
    // capped by the per-run candidate budget (15) — the catalogue has 16
    expect(r1.candidatesEnqueued).toBe(Math.min(channels.DIRECTORY_CATALOGUE.length, 15));
    const r2 = await channels.directoryChannel(d);
    expect(r2.candidatesEnqueued).toBe(channels.DIRECTORY_CATALOGUE.length - Math.min(channels.DIRECTORY_CATALOGUE.length, 15)); // the deferred entry
    const r3 = await channels.directoryChannel(d);
    expect(r3.candidatesEnqueued).toBe(0); // now idempotent
    const first = await db.discoveryCandidate.findFirst({ where: { origin: "directory" } });
    expect(first?.status).toBe("discovered");
    expect(first?.reassessAt?.getTime()).toBe(0);
  });

  it("entityChannel derives funding-page candidates from university websites with rotation cursor", async () => {
    await db.university.create({ data: { slug: "example-uni", name: "Example University", country: "Testland", countryCode: "TL", city: "Test City", website: "https://www.example.edu/" } });
    const d = deps();
    const r = await channels.entityChannel(d);
    expect(r.candidatesEnqueued).toBeGreaterThan(0);
    const cand = await db.discoveryCandidate.findFirst({ where: { origin: "entity" } });
    expect(cand?.category).toBe("scholarship");
    expect(cand?.linkedUniversitySlug).toBe("example-uni");
    const cursor = await db.pipelineState.findUnique({ where: { id: "discovery:entity-cursor" } });
    expect(cursor).not.toBeNull();
    // second run advances rotation: cursor university's paths already exist → no new for that uni
    const r2 = await channels.entityChannel(d);
    expect(r2.candidatesEnqueued).toBe(0); // same uni paths already enqueued; cursor wrapped to itself
  });

  it("searchChannel generates gap-driven queries and records template yield", async () => {
    await db.university.create({ data: { slug: "gap-uni", name: "Gap University", country: "Gapland", countryCode: "GL", city: "Gap City", website: "https://gap.example.edu/" } });
    await db.pipelineState.create({ data: { id: "discovery:coverage", value: JSON.stringify({
      computedAt: NOW.toISOString(), countries: [], gapCountries: ["Gapland"], unlinkedUniversities: 1, totalUniversities: 1, totalScholarships: 0,
    }) } });
    const provider: sp.SearchProvider = {
      name: "test",
      search: async (q) => [
        { url: "https://found.example.org/scholarships", title: "Scholarships in Gapland", snippet: "list" },
        { url: "https://found.example.org/page", title: "About us", snippet: "no keywords" },
      ],
    };
    const d = deps({ searchProvider: provider });
    const r = await channels.searchChannel(d);
    expect(r.queriesRun).toBeGreaterThan(0);
    expect(r.candidatesEnqueued).toBe(1); // only the relevant result passes the gate
    const st = await stats.loadStats();
    expect(Object.keys(st.templates).length).toBeGreaterThan(0);
  });

  it("searchChannel isolates provider failures and records empty yield", async () => {
    await db.pipelineState.create({ data: { id: "discovery:coverage", value: JSON.stringify({
      computedAt: NOW.toISOString(), countries: [], gapCountries: ["Xland"], unlinkedUniversities: 0, totalUniversities: 0, totalScholarships: 0,
    }) } });
    const provider: sp.SearchProvider = { name: "broken", search: async () => { throw new Error("provider down"); } };
    const d = deps({ searchProvider: provider });
    const r = await channels.searchChannel(d);
    expect(r.candidatesEnqueued).toBe(0);
    expect(r.notes.join(" ")).toContain("provider failed");
  });

  it("runChannels isolates a broken channel", async () => {
    const d = deps({ fetch: stubFetch({}) });
    const results = await channels.runChannels(d, ["sitemap", "mystery-channel"], "");
    expect(results.length).toBe(2);
    expect(results[1].notes.join(" ")).toContain("unknown channel");
  });
});

/* ————— 7. assessment + onboarding ————— */

const APPROVE_HTML = `<html><head><title>Department of Higher Education — Scholarships</title>
<script type="application/ld+json">{"@type":"GovernmentOrganization","name":"Department of Higher Education"}</script>
</head><body><p>National scholarships for international students. Application deadline and eligibility published annually.</p>
${"<p>filler text for content length threshold</p>".repeat(20)}</body></html>`;

describe("trust assessment + auto-registration", () => {
  beforeEach(cleanDb);

  it("approves a government-suffix site with JSON-LD identity and auto-registers a source", async () => {
    const cand = await db.discoveryCandidate.create({ data: {
      url: "https://www.scholarships-demo.gov/scholarships", domain: "scholarships-demo.gov",
      category: "scholarship", origin: "directory", originTier: 1, entityHint: "scholarship", reassessAt: new Date(0),
    } });
    const result = await assess.assessCandidate(cand, { db, fetch: stubFetch({ "https://www.scholarships-demo.gov/scholarships": APPROVE_HTML }), now: NOW });
    expect(result.verdict).toBe("approve");
    expect(result.authority).toBe("gov-authority");
    expect(result.signals.map((s) => s.signal)).toContain("jsonld-gov");

    const reg = await assess.registerApprovedSource(cand, result, { db, fetch: stubFetch({}), now: NOW });
    expect("sourceKey" in reg && reg.created).toBe(true);
    const src = await db.pipelineSource.findUnique({ where: { key: (reg as any).sourceKey } });
    expect(src).not.toBeNull();
    expect(src.enabled).toBe(true);
    expect(JSON.parse(src.allowedDomains)).toContain("scholarships-demo.gov");
    expect(src.discoveryOrigin).toBe("directory");
    const job = await db.crawlJob.findFirst({ where: { sourceId: src.id } });
    expect(job).not.toBeNull();
    // idempotent second registration
    const reg2 = await assess.registerApprovedSource(cand, result, { db, fetch: stubFetch({}), now: NOW });
    expect((reg2 as any).created).toBe(false);
  });

  it("rejects spam and unsafe URLs before any fetch", async () => {
    const spam = await db.discoveryCandidate.create({ data: {
      url: "https://casino.example.com/scholarships", domain: "casino.example.com", category: "scholarship", origin: "search", reassessAt: new Date(0),
    } });
    const r1 = await assess.assessCandidate(spam, { db, fetch: stubFetch({}), now: NOW });
    expect(r1.verdict).toBe("rejected");

    const unsafe = await db.discoveryCandidate.create({ data: {
      url: "http://127.0.0.1:8080/scholarships", domain: "127.0.0.1", category: "scholarship", origin: "search", reassessAt: new Date(0),
    } });
    const r2 = await assess.assessCandidate(unsafe, { db, fetch: stubFetch({}), now: NOW });
    expect(r2.verdict).toBe("rejected");
  });

  it("marks duplicates against registered sources", async () => {
    await seedSource("existing", { domain: "example.edu" });
    const cand = await db.discoveryCandidate.create({ data: {
      url: "https://www.example.edu/scholarships", domain: "example.edu", category: "scholarship", origin: "link", reassessAt: new Date(0),
    } });
    const r = await assess.assessCandidate(cand, { db, fetch: stubFetch({}), now: NOW });
    expect(r.verdict).toBe("duplicate");
    expect(r.reason).toContain("already registered");
    expect(r.reason).toContain("existing");
  });

  it("blocks robots-policy failures and marks transient failures unavailable with retry", async () => {
    const blocked = await db.discoveryCandidate.create({ data: {
      url: "https://nobot.example.org/", domain: "nobot.example.org", category: "scholarship", origin: "directory", reassessAt: new Date(0),
    } });
    const r1 = await assess.assessCandidate(blocked, { db, fetch: stubFetch({ "https://nobot.example.org/": new FetchErrorCtor("robots disallow", "policy", { status: 403 }) }), now: NOW });
    expect(r1.verdict).toBe("blocked");
    expect(r1.robots).toBe("blocked");

    const flaky = await db.discoveryCandidate.create({ data: {
      url: "https://flaky.example.org/", domain: "flaky.example.org", category: "scholarship", origin: "directory", reassessAt: new Date(0),
    } });
    const r2 = await assess.assessCandidate(flaky, { db, fetch: stubFetch({ "https://flaky.example.org/": new Error("timeout") }), now: NOW });
    expect(r2.verdict).toBe("temporarily_unavailable");
    expect(r2.fetchOk).toBe(false);
  });

  it("assessBatch: updates candidates, respects registration budget, writes error history", async () => {
    await db.discoveryCandidate.create({ data: {
      url: "https://www.scholarships-demo.gov/", domain: "scholarships-demo.gov",
      category: "scholarship", origin: "directory", originTier: 1, reassessAt: new Date(0),
    } });
    const d = { db, fetch: stubFetch({ "https://www.scholarships-demo.gov/": APPROVE_HTML }), now: NOW, log: () => {} };
    const out = await assess.assessBatch(d);
    expect(out.assessed).toBe(1);
    expect(out.registered).toBe(1);
    const cand = await db.discoveryCandidate.findFirst({});
    expect(cand.status).toBe("registered");
    expect(cand.registeredSourceKey).toContain("auto.");
    expect(cand.authorityScore).toBeGreaterThan(0);
    expect(JSON.parse(cand.authoritySignals).length).toBeGreaterThan(0);
    // second batch: nothing due (registered is terminal for this flow)
    const out2 = await assess.assessBatch(d);
    expect(out2.assessed).toBe(0);
  });

  it("reassessment honors policy intervals: rejected waits, unavailable retries sooner", async () => {
    const d = { db, fetch: stubFetch({ "*": new Error("down") }), now: NOW, log: () => {} };
    await db.discoveryCandidate.create({ data: {
      url: "https://down.example.org/", domain: "down.example.org", category: "scholarship", origin: "directory", reassessAt: new Date(0),
    } });
    await assess.assessBatch(d);
    const cand = await db.discoveryCandidate.findFirst({});
    expect(cand.status).toBe("temporarily_unavailable");
    expect(cand.reassessAt!.getTime()).toBeGreaterThan(NOW.getTime());
    const policy = await stats.loadPolicy();
    const expectedHours = policy.retryUnavailableHours;
    expect(Math.abs((cand.reassessAt!.getTime() - NOW.getTime()) / 3_600_000 - expectedHours)).toBeLessThan(1);
  });
});

/* ————— 8. stats: saturation + coverage + budget ————— */

describe("discovery stats", () => {
  beforeEach(cleanDb);

  it("records channel runs and reports per-channel stats", async () => {
    await stats.recordChannelRun("link", { candidates: 5, newDomains: 2 });
    await stats.recordChannelRun("link", { candidates: 3, accepted: 1 });
    const s = await stats.loadStats();
    expect(s.channels.link.candidates).toBe(8);
    expect(s.channels.link.newDomains).toBe(2);
    expect(s.channels.link.accepted).toBe(1);
    expect(s.channels.link.lastRunAt).not.toBeNull();
  });

  it("diminishing returns: 3 consecutive empty runs saturate a template but exploration persists", async () => {
    expect((await stats.templateEligible("t1")).eligible).toBe(true); // first-run
    await stats.recordTemplateRun("t1", "empty");
    await stats.recordTemplateRun("t1", "empty");
    expect((await stats.templateEligible("t1")).eligible).toBe(true); // only 2 empties
    await stats.recordTemplateRun("t1", "empty");
    const blocked = await stats.templateEligible("t1");
    expect(blocked.eligible).toBe(false);
    expect(blocked.reason).toContain("saturated");
    // a yield resets
    await stats.recordTemplateRun("t1", "new");
    expect((await stats.templateEligible("t1")).eligible).toBe(true);
  });

  it("llm budget is capped per day", async () => {
    process.env.PIPELINE_LLM_DAILY_BUDGET = "2";
    try {
      expect(await stats.llmBudgetConsume()).toBe(true);
      expect(await stats.llmBudgetConsume()).toBe(true);
      expect(await stats.llmBudgetConsume()).toBe(false);
      const st = await stats.llmBudgetState();
      expect(st.used).toBe(2);
      expect(st.limit).toBe(2);
    } finally {
      delete process.env.PIPELINE_LLM_DAILY_BUDGET;
    }
  });

  it("computeCoverage finds countries with universities but no scholarships", async () => {
    const uni = await db.university.create({ data: { slug: "cov-uni", name: "Coverage University", country: "Coverland", countryCode: "CV", city: "Cover City" } });
    await db.scholarship.create({ data: { name: "Cover Grant", provider: "Coverland Gov", universityId: uni.id } });
    await db.university.create({ data: { slug: "gap-uni-2", name: "Gap University 2", country: "Gapland2", countryCode: "G2", city: "Gap City" } });
    const cov = await stats.computeCoverage();
    expect(cov.totalUniversities).toBe(2);
    expect(cov.totalScholarships).toBe(1);
    expect(cov.gapCountries).toContain("Gapland2");
    expect(cov.gapCountries).not.toContain("Coverland");
    const cached = await stats.loadCoverage();
    expect(cached?.gapCountries).toContain("Gapland2");
  });
});

/* ————— 9. engine integration ————— */

describe("engine integration (discovery cycles + full flow)", () => {
  beforeEach(async () => {
    await cleanDb();
    await reg.ensureRegistry(db); // creates unipath.discovery + seeds
  });

  it("ensureRegistry seeds the discovery source with the discovery adapter", async () => {
    const src = await db.pipelineSource.findUnique({ where: { key: "unipath.discovery" } });
    expect(src).not.toBeNull();
    expect(src.adapter).toBe("discovery");
  });

  it("discoveryAssessCycle enqueues an assess job only when candidates are due, then executes it end-to-end", async () => {
    // no candidates → no job
    expect(await engine.schedulerTick()).toBeUndefined();
    let assessJobs = await db.crawlJob.findMany({ where: { source: { key: "unipath.discovery" } } });
    const hadAssess = assessJobs.some((j: any) => j.payload.includes('"stage":"assess"'));
    expect(hadAssess).toBe(false);

    await db.discoveryCandidate.create({ data: {
      url: "https://www.scholarships-demo.gov/", domain: "scholarships-demo.gov",
      category: "scholarship", origin: "directory", originTier: 1, reassessAt: new Date(0),
    } });
    // scheduler creates the assess job (gates are KV timestamps that start empty)
    await engine.schedulerTick();
    // schedulerTick also enqueues seed-source recrawls — drop them so the
    // claim below gets the discovery job (priority 18 beats most, but the
    // assertion must not depend on that)
    await db.crawlJob.deleteMany({ where: { source: { key: { not: "unipath.discovery" } } } });
    assessJobs = await db.crawlJob.findMany({ where: { source: { key: "unipath.discovery" }, status: "queued" } });
    const assessJob = assessJobs.find((j: any) => j.payload.includes('"stage":"assess"'));
    expect(assessJob).toBeDefined();

    // execute it: assessment fetches the candidate via politeFetch — stub at the fetcher level
    const { __testInjectFetch } = engine;
    const { clearRobotsCache } = await import("../src/lib/pipeline/fetcher");
    __testInjectFetch(async (url: string) => {
      if (String(url).includes("scholarships-demo.gov")) {
        return { status: 200, headers: {}, body: APPROVE_HTML, bytes: APPROVE_HTML.length, url: String(url), contentType: "text/html", charset: "utf-8", notModified: false, durationMs: 1 };
      }
      throw new FetchErrorCtor("unreachable in test", "transient", { status: 503, url: String(url) });
    });
    clearRobotsCache();
    try {
      const claimedAll = await engine.claimJobs("test-worker", 4);
      const claimed = claimedAll.filter((j: any) => j.payload.includes('"stage":"assess"'));
      expect(claimed.length).toBeGreaterThan(0);
      for (const job of claimed) {
        const r = await engine.executeJob(job, "test-worker");
        expect(r.ok).toBe(true);
      }
    } finally {
      __testInjectFetch(null);
      clearRobotsCache();
    }
    const cand = await db.discoveryCandidate.findFirst({});
    expect(cand.status).toBe("registered");
    const newSource = await db.pipelineSource.findFirst({ where: { discoveryOrigin: "directory" } });
    expect(newSource).not.toBeNull();
    expect(newSource.key.startsWith("auto.")).toBe(true);
    // auto-registered source got its first crawl job
    const firstCrawl = await db.crawlJob.findFirst({ where: { sourceId: newSource.id } });
    expect(firstCrawl).not.toBeNull();
  });

  it("channels stage executes via the queue and produces candidates", async () => {
    // seed a source whose page the link channel can mine
    await seedSource("mine.me", { domain: "mine.example", entryUrl: "https://mine.example/", adapter: "portal" });
    const { __testInjectFetch } = engine;
    const { clearRobotsCache } = await import("../src/lib/pipeline/fetcher");
    __testInjectFetch(async (url: string) => {
      const u = String(url);
      if (u === "https://mine.example/") {
        const body = `<html><body><a href="https://newportal.example.org/scholarships">Scholarships portal</a></body></html>`;
        return { status: 200, headers: {}, body, bytes: body.length, url: u, contentType: "text/html", charset: "utf-8", notModified: false, durationMs: 1 };
      }
      throw new FetchErrorCtor("unreachable", "transient", { status: 503, url: u });
    });
    clearRobotsCache();
    try {
      const out = await engine.enqueueJobs(null, [{ sourceKey: "unipath.discovery", kind: "discover", payload: { stage: "channels", channels: ["link"], sourceKey: "mine.me", maxCandidates: 5 } }]);
      expect(out).toBe(1);
      const claimedAll = await engine.claimJobs("test-worker", 4);
      const claimed = claimedAll.filter((j: any) => j.payload.includes('"stage":"channels"'));
      expect(claimed.length).toBe(1);
      const r = await engine.executeJob(claimed[0], "test-worker");
      expect(r.ok).toBe(true);
      const cand = await db.discoveryCandidate.findFirst({ where: { origin: "link" } });
      expect(cand).not.toBeNull();
      expect(cand.url).toBe("https://newportal.example.org/scholarships");
    } finally {
      __testInjectFetch(null);
      clearRobotsCache();
    }
  });

  it("parser maintenance promotes a good config after two passing tests and publishes via it", async () => {
    // zero-yield portal source → generation path
    await seedSource("zero.yield", { domain: "zero.example", adapter: "portal", entryUrl: "https://zero.example/scholarships", okCount: 2, recordsYielded: 0 });
    const { __testInjectFetch } = engine;
    const { clearRobotsCache } = await import("../src/lib/pipeline/fetcher");
    __testInjectFetch(async (url: string) => {
      const u = String(url);
      if (u.startsWith("https://zero.example")) {
        return { status: 200, headers: {}, body: LISTING_HTML.replace(/www\.example\.edu/g, "zero.example"), bytes: 1, url: u, contentType: "text/html", charset: "utf-8", notModified: false, durationMs: 1 };
      }
      throw new FetchErrorCtor("unreachable", "transient", { status: 503, url: u });
    });
    clearRobotsCache();
    try {
      // cycle 1: generates config (status testing, testsPassed 1)
      await engine.enqueueJobs(null, [{ sourceKey: "unipath.discovery", kind: "discover", payload: { stage: "parsers" } }]);
      let claimed = await engine.claimJobs("test-worker", 4);
      expect(claimed.length).toBe(1);
      expect((await engine.executeJob(claimed[0], "test-worker")).ok).toBe(true);
      const cfg1 = await db.parserConfig.findFirst({ where: { sourceKey: "zero.yield" } });
      expect(cfg1).not.toBeNull();
      expect(cfg1.status).toBe("testing");
      expect(cfg1.testsPassed).toBe(1);
      expect(cfg1.generator).toBe("heuristic");

      // cycle 2: re-test passes again → promoted to active, source.configVersion set
      await db.pipelineState.deleteMany({ where: { id: "discovery:parsers:gate" } });
      await engine.enqueueJobs(null, [{ sourceKey: "unipath.discovery", kind: "discover", payload: { stage: "parsers" } }]);
      claimed = await engine.claimJobs("test-worker", 4);
      expect((await engine.executeJob(claimed[0], "test-worker")).ok).toBe(true);
      const cfg2 = await db.parserConfig.findUnique({ where: { id: cfg1.id } });
      expect(cfg2.status).toBe("active");
      const src = await db.pipelineSource.findUnique({ where: { key: "zero.yield" } });
      expect(src.configVersion).toBe(1);

      // engine hands the active config to adapters via ctx.parserConfig
      await db.pipelineState.deleteMany({ where: { id: "discovery:parsers:gate" } });
      await engine.enqueueJobs(null, [{ sourceKey: "unipath.discovery", kind: "discover", payload: { stage: "parsers" } }]);
      claimed = await engine.claimJobs("test-worker", 4);
      expect((await engine.executeJob(claimed[0], "test-worker")).ok).toBe(true);
      const cfg3 = await db.parserConfig.findUnique({ where: { id: cfg1.id } });
      expect(cfg3.status).toBe("active"); // stable — no drift (same page)
      expect(cfg3.driftCount).toBe(0);
    } finally {
      __testInjectFetch(null);
      clearRobotsCache();
    }
  });

  it("drift demotes an active config and the last-known-good records stay untouched", async () => {
    await seedSource("drifty", { domain: "drifty.example", adapter: "portal", entryUrl: "https://drifty.example/list", okCount: 2, recordsYielded: 10 });
    await db.parserConfig.create({ data: {
      sourceKey: "drifty", domain: "drifty.example", pageType: "scholarship-listing", version: 1,
      status: "active", config: JSON.stringify({ pageType: "scholarship-listing", itemSelector: "ul li", fields: { name: { selector: "a", attr: "text" }, url: { selector: "a", attr: "href" } }, maxItems: 50, version: 1 }),
      recordCount: 4, testsPassed: 2,
    } });
    const { __testInjectFetch } = engine;
    const { clearRobotsCache } = await import("../src/lib/pipeline/fetcher");
    __testInjectFetch(async (url: string) => {
      const u = String(url);
      if (u.startsWith("https://drifty.example")) {
        // site redesign: the configured ul li structure is gone
        const body = `<html><body><div class="redesign">We moved to cards.</div></body></html>`;
        return { status: 200, headers: {}, body, bytes: 1, url: u, contentType: "text/html", charset: "utf-8", notModified: false, durationMs: 1 };
      }
      throw new FetchErrorCtor("unreachable", "transient", { status: 503, url: u });
    });
    clearRobotsCache();
    try {
      await engine.enqueueJobs(null, [{ sourceKey: "unipath.discovery", kind: "discover", payload: { stage: "parsers" } }]);
      const claimed = await engine.claimJobs("test-worker", 4);
      expect((await engine.executeJob(claimed[0], "test-worker")).ok).toBe(true);
      const cfg = await db.parserConfig.findFirst({ where: { sourceKey: "drifty" } });
      expect(cfg.status).toBe("testing"); // demoted — publication from it stops
      expect(cfg.driftCount).toBe(1);
      expect(cfg.notes).toContain("drift");
      // no records were deleted anywhere (nothing to delete — and the gate holds)
      const obs = await db.pipelineObservation.count({});
      expect(obs).toBe(0);
    } finally {
      __testInjectFetch(null);
      clearRobotsCache();
    }
  });

  it("programmes publish through the mini-gate and are idempotent", async () => {
    const uni = await db.university.create({ data: { slug: "prog-uni", name: "Programme University", country: "Testland", countryCode: "TL", city: "Test City" } });
    const { publishProgramme } = await import("../src/lib/pipeline/publish");
    const r1 = await publishProgramme(uni.id, { name: "MSc Data Science", level: "master", field: "", language: "English", applicationUrl: "https://www.example.edu/msc", tuitionRaw: "" }, "official.sites", "https://www.example.edu/");
    expect(r1.action).toBe("published");
    const r2 = await publishProgramme(uni.id, { name: "MSc Data Science", level: "master", field: "", language: "English", applicationUrl: "https://www.example.edu/msc", tuitionRaw: "" }, "official.sites", "https://www.example.edu/");
    expect(r2.action).toBe("skipped");
    const r3 = await publishProgramme(uni.id, { name: "MSc Data Science", level: "master", field: "", language: "English", applicationUrl: "https://www.example.edu/msc-new", tuitionRaw: "$5,000" }, "official.sites", "https://www.example.edu/");
    expect(r3.action).toBe("updated");
    const rows = await db.programme.findMany({ where: { universityId: uni.id } });
    expect(rows.length).toBe(1);
    expect(rows[0].tuitionIntl).toBeGreaterThan(0); // $5,000 → USD
    expect(rows[0].pipelineState).toBe("provisional");
    // missing-name rejected; unknown university rejected
    expect((await publishProgramme(uni.id, { name: "", level: "", field: "", language: "", applicationUrl: "", tuitionRaw: "" }, "s", "u")).action).toBe("rejected");
    expect((await publishProgramme("nonexistent", { name: "X", level: "", field: "", language: "", applicationUrl: "", tuitionRaw: "" }, "s", "u")).action).toBe("rejected");
  });
});
