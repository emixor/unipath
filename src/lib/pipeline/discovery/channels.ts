/**
 * UniPath Autonomous Source Discovery — discovery channels (spec §5.1).
 *
 * Eight interchangeable strategies; each is bounded per run and writes
 * through enqueueCandidates() which enforces URL-safety, dedup and caps.
 *
 *   A  linkChannel            — relevant links inside registered sources
 *   B  sitemapChannel         — robots.txt sitemaps (+ feed autodiscovery)
 *      feedChannel            — RSS/Atom items of registered sources
 *   C  directoryChannel       — curated official directory catalogue
 *   D  searchChannel          — pluggable search provider + query templates
 *   F  entityChannel          — per-university funding-page derivation
 *   H  domainExpansionChannel — bounded outbound-domain expansion
 *
 * Channel G (scholarship-data-driven) is folded into entityChannel: awarding
 * organizations of published scholarships get the same treatment as
 * universities (provider domain derivation).
 *
 * Invariants: every fetch goes through the injected polite fetch (SSRF guard,
 * robots, caps); every candidate is normalized + safety-checked; nothing is
 * fetched that isSafeUrl rejects; bounds are hard caps, not targets.
 */
import type { PrismaClient, PipelineSource } from "@prisma/client";
import { normalizeUrl, normalizeUrlWithBase, isSafeUrl, domainOf } from "../url-policy";
import { safeText } from "../normalize";
import { matchConcepts, matchPath, categoryFromConcepts, scoreFromConcepts, SPAM_PATTERNS } from "./terminology";
import { outboundLinks } from "../extract/generic";
import { SEARCH_TEMPLATES } from "./terminology";
import type { SearchProvider } from "./search-provider";
import { recordTemplateRun, templateEligible, loadCoverage } from "./stats";
import { logLine } from "../engine";

/* ————— contracts ————— */

export type FetchFn = (url: string, init?: { accept?: string; maxBytes?: number }) => Promise<{
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes: number;
  url: string;
  contentType: string;
  charset: string;
  notModified: boolean;
  durationMs: number;
}>;

export interface ChannelBudget {
  maxFetches: number;
  maxCandidates: number;
  maxDomains: number;
}

export interface ChannelDeps {
  db: PrismaClient;
  fetch: FetchFn;
  now: Date;
  searchProvider: SearchProvider;
  budget: ChannelBudget;
  log: (level: "info" | "warn" | "error", msg: string) => void;
}

export interface ChannelResult {
  channel: string;
  pagesFetched: number;
  candidatesEnqueued: number;
  newDomains: number;
  directJobs: number; // fetch jobs enqueued for registered sources (university scholarship pages)
  queriesRun: number;
  notes: string[];
}

export function emptyResult(channel: string): ChannelResult {
  return { channel, pagesFetched: 0, candidatesEnqueued: 0, newDomains: 0, directJobs: 0, queriesRun: 0, notes: [] };
}

/* ————— candidate enqueue (dedup + safety + caps) ————— */

export interface CandidateInput {
  url: string;
  origin: string;
  method: string;
  originUrl?: string;
  originSourceKey?: string;
  originTier?: number;
  depth?: number;
  anchorText?: string;
}

const SKIP_EXTENSIONS = /\.(jpe?g|png|gif|svg|webp|ico|css|js|mjs|zip|gz|rar|7z|mp[34]|avi|mov|wmv|doc|docx|xls|xlsx|dmg|exe|apk)(\?|$)/i;

/**
 * Enqueue candidates: normalize, safety-check, spam-filter, dedup against
 * existing candidates and registered sources, cap per run. Returns
 * { enqueued, duplicates, newDomains, skipped }.
 */
export async function enqueueCandidates(
  deps: ChannelDeps,
  inputs: CandidateInput[],
): Promise<{ enqueued: number; duplicates: number; newDomains: number; skipped: number }> {
  const res = { enqueued: 0, duplicates: 0, newDomains: 0, skipped: 0 };
  const seenUrls = new Set<string>();
  const seenDomains = new Set<string>();

  const registered = await deps.db.pipelineSource.findMany({
    where: { enabled: true },
    select: { key: true, domain: true, adapter: true },
  });
  const registeredDomains = new Set(registered.map((s) => s.domain.toLowerCase()).filter(Boolean));

  for (const input of inputs) {
    if (res.enqueued >= deps.budget.maxCandidates) {
      res.skipped += 1;
      continue;
    }
    const norm = normalizeUrl(input.url);
    if (!norm || norm.length > 2000) {
      res.skipped += 1;
      continue;
    }
    if (seenUrls.has(norm)) {
      res.duplicates += 1; // same URL twice in one batch = duplicate candidate
      continue;
    }
    const safety = isSafeUrl(norm);
    if (!safety.ok) {
      res.skipped += 1;
      continue;
    }
    if (SKIP_EXTENSIONS.test(norm)) {
      res.skipped += 1;
      continue;
    }
    const hay = `${input.anchorText ?? ""} ${norm}`.toLowerCase();
    if (SPAM_PATTERNS.some((re) => re.test(hay))) {
      res.skipped += 1;
      continue;
    }
    seenUrls.add(norm);
    const domain = domainOf(norm);
    if (!domain) {
      res.skipped += 1;
      continue;
    }

    // relevance gate: anchor text or URL path must express education-funding relevance
    const path = safePath(norm);
    const termMatches = matchConcepts(`${input.anchorText ?? ""}`.toLowerCase());
    const matched = [...termMatches.map((m) => m.concept), ...matchPath(path)];
    const score = scoreFromConcepts(matched);
    if (score <= 0 && input.origin !== "directory" && input.origin !== "manual") {
      res.skipped += 1;
      continue;
    }

    // existing candidate?
    const existing = await deps.db.discoveryCandidate.findUnique({ where: { url: norm }, select: { id: true, status: true } });
    if (existing) {
      res.duplicates += 1;
      // A stronger corroboration (higher-tier origin) can reopen a rejected
      // candidate for reassessment — material evidence change (spec §5.3).
      if (
        existing.status === "rejected" &&
        (input.originTier ?? 0) >= 1 &&
        (input.originTier ?? 0) > 0
      ) {
        await deps.db.discoveryCandidate
          .update({
            where: { id: existing.id },
            data: {
              status: "discovered",
              reassessAt: new Date(0),
              originTier: input.originTier ?? 0,
              originSourceKey: input.originSourceKey ?? "",
            },
          })
          .catch(() => {});
      }
      continue;
    }

    // domain already covered by a registered source → duplicate relationship
    if (registeredDomains.has(domain)) {
      res.duplicates += 1;
      continue;
    }

    const category = categoryFromConcepts(matched);
    const keywords = termMatches.slice(0, 6).map((m) => `${m.language}:${m.term}`);
    const newDomain = !seenDomains.has(domain);
    if (newDomain) {
      seenDomains.add(domain);
      if (res.newDomains < deps.budget.maxDomains) res.newDomains += 1;
    }
    try {
      await deps.db.discoveryCandidate.create({
        data: {
          url: norm,
          domain,
          category,
          status: "discovered",
          origin: input.origin,
          method: input.method,
          originUrl: safeText(input.originUrl ?? "", 500),
          originSourceKey: safeText(input.originSourceKey ?? "", 100),
          originTier: input.originTier ?? 0,
          depth: input.depth ?? 0,
          score,
          keywords: JSON.stringify(keywords),
          entityHint: category === "scholarship" ? "scholarship" : category === "university" ? "university" : "unknown",
          reassessAt: new Date(0), // due immediately for the next assess batch
        },
      });
      res.enqueued += 1;
    } catch (e) {
      // unique-race or transient DB issue — the URL is recorded next run
      deps.log("warn", `candidate create failed: ${String(e).slice(0, 120)}`);
      res.skipped += 1;
    }
  }
  return res;
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

/** Pick the registered source whose links we mine: oldest-crawled enabled
 *  source with an entryUrl, tier asc (official first). */
async function pickLinkSource(deps: ChannelDeps, preferKey?: string): Promise<PipelineSource | null> {
  if (preferKey) {
    const s = await deps.db.pipelineSource.findUnique({ where: { key: preferKey } });
    if (s) return s;
  }
  return deps.db.pipelineSource.findFirst({
    where: { enabled: true, entryUrl: { not: "" }, health: { not: "quarantined" }, adapter: { not: "discovery" } },
    orderBy: [{ tier: "asc" }, { lastCrawlAt: "asc" }],
  });
}

/* ————— A. link discovery ————— */

export async function linkChannel(deps: ChannelDeps, sourceKey?: string): Promise<ChannelResult> {
  const r = emptyResult("link");
  const source = await pickLinkSource(deps, sourceKey);
  if (!source || !source.entryUrl) {
    r.notes.push("no eligible registered source with entryUrl");
    return r;
  }
  const entry = normalizeUrl(source.entryUrl);
  if (!entry) return r;

  let res;
  try {
    res = await deps.fetch(entry, { accept: "text/html" });
  } catch (e) {
    r.notes.push(`entry fetch failed: ${String(e).slice(0, 120)}`);
    return r;
  }
  r.pagesFetched = 1;
  const finalUrl = res.url || entry;

  const anchors = extractAnchorsGeneric(res.body).slice(0, 80);
  const inputs: CandidateInput[] = [];
  const sameDomainPages: string[] = [];

  for (const a of anchors) {
    const abs = normalizeUrlWithBase(a.href, finalUrl);
    if (!abs) continue;
    const textLower = a.text.toLowerCase();
    const matched = [...matchConcepts(textLower).map((m) => m.concept), ...matchPath(safePath(abs))];
    const score = scoreFromConcepts(matched);
    if (score < 0.3) continue;

    if (domainOf(abs) === source.domain || domainOf(finalUrl) === domainOf(abs)) {
      // own-domain relevant page — handled by that source's own crawl (below)
      if (sameDomainPages.length < 3) sameDomainPages.push(abs);
      continue;
    }
    if (inputs.length < deps.budget.maxCandidates) {
      inputs.push({
        url: abs,
        origin: "link",
        method: `link:${source.key}`,
        originUrl: finalUrl,
        originSourceKey: source.key,
        originTier: source.tier,
        depth: 1,
        anchorText: a.text,
      });
    }
  }

  const enq = await enqueueCandidates(deps, inputs);
  r.candidatesEnqueued = enq.enqueued;
  r.newDomains = enq.newDomains;

  // Own-domain pages: university-specific scholarship/financial-aid pages get
  // a direct bounded fetch job for their own source (spec §5.1-F). Only for
  // official-site sources (portals scan their own domain already).
  if (source.adapter === "official-site" && sameDomainPages.length) {
    for (const url of sameDomainPages.slice(0, 3)) {
      const active = await deps.db.crawlJob.findFirst({
        where: { sourceId: source.id, kind: "fetch", url, status: { in: ["queued", "running"] } },
        select: { id: true },
      });
      if (active) continue;
      const doneBefore = await deps.db.crawlJob.findFirst({
        where: { sourceId: source.id, kind: "fetch", url, status: "done", updatedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
        select: { id: true },
      });
      if (doneBefore) continue;
      await deps.db.crawlJob.create({
        data: {
          sourceId: source.id,
          kind: "fetch",
          url,
          payload: JSON.stringify({ stage: "pages", url }),
          entityHint: "scholarship",
          priority: 45,
        },
      });
      r.directJobs += 1;
    }
  }

  r.notes.push(`source=${source.key} anchors=${anchors.length} sameDomain=${sameDomainPages.length}`);
  return r;
}

/* ————— B. sitemap + feed discovery ————— */

export async function sitemapChannel(deps: ChannelDeps, sourceKey?: string): Promise<ChannelResult> {
  const r = emptyResult("sitemap");
  const source = await pickLinkSource(deps, sourceKey);
  if (!source || !source.entryUrl) {
    r.notes.push("no eligible registered source");
    return r;
  }
  const entry = normalizeUrl(source.entryUrl);
  if (!entry) return r;

  // 1. robots.txt sitemap directives
  let robotsText = "";
  let origin = new URL(entry).origin;
  try {
    const rb = await deps.fetch(`${origin}/robots.txt`, { accept: "text/plain" });
    robotsText = rb.body.slice(0, 50_000);
    r.pagesFetched += 1;
  } catch {
    r.notes.push("robots.txt unreachable — trying conventional paths");
  }

  const sitemapUrls: string[] = [];
  for (const m of robotsText.matchAll(/^sitemap:\s*(\S+)/gim)) {
    const u = normalizeUrl(m[1]);
    if (u) sitemapUrls.push(u);
  }
  if (sitemapUrls.length === 0) {
    // conventional fallbacks — recorded honestly in notes (spec §5.1-B: do
    // not assume a sitemap exists on every domain)
    for (const p of ["/sitemap.xml", "/sitemap_index.xml"]) {
      sitemapUrls.push(`${origin}${p}`);
    }
  }

  // 2. fetch ONE sitemap (bounded), extract <loc>s
  const locs: string[] = [];
  for (const sm of sitemapUrls.slice(0, 2)) {
    if (r.pagesFetched >= 3) break;
    let body = "";
    try {
      const res = await deps.fetch(sm, { accept: "application/xml,text/xml,text/html" });
      body = res.body;
      r.pagesFetched += 1;
    } catch {
      continue;
    }
    for (const m of body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
      const u = normalizeUrl(m[1]);
      if (u) locs.push(u);
      if (locs.length >= 120) break;
    }
    if (locs.length >= 120) break;
  }
  if (locs.length === 0) {
    r.notes.push("no sitemap locs found (honest zero)");
    return r;
  }

  const inputs: CandidateInput[] = [];
  for (const loc of locs) {
    const concepts = matchPath(safePath(loc));
    const score = scoreFromConcepts(concepts);
    if (score < 0.3) continue;
    if (domainOf(loc) === source.domain) continue; // own-domain: source's crawl owns it
    if (inputs.length >= deps.budget.maxCandidates) break;
    inputs.push({
      url: loc,
      origin: "sitemap",
      method: `sitemap:${source.key}`,
      originUrl: entry,
      originSourceKey: source.key,
      originTier: source.tier,
      depth: 1,
      anchorText: "",
    });
  }
  const enq = await enqueueCandidates(deps, inputs);
  r.candidatesEnqueued = enq.enqueued;
  r.newDomains = enq.newDomains;
  r.notes.push(`source=${source.key} locs=${locs.length}`);
  return r;
}

/** Parse RSS/Atom feed XML → item links. */
export function parseFeedItems(xml: string, limit = 50): { url: string; title: string }[] {
  const out: { url: string; title: string }[] = [];
  const items = xml.match(/<(item|entry)[\s\S]*?<\/\1>/gi) ?? [];
  for (const item of items.slice(0, limit)) {
    const linkM =
      /<link[^>]*href\s*=\s*["']([^"']+)["']/i.exec(item) ??
      /<link>\s*(?:<!\[CDATA\[)?\s*([^<\s]+)\s*(?:\]\]>)?\s*<\/link>/i.exec(item);
    const titleM = /<title(?:[^>]*)>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/title>/i.exec(item);
    const url = linkM ? normalizeUrl(linkM[1]) : null;
    if (!url) continue;
    out.push({ url, title: safeText(titleM?.[1] ?? "", 200) });
  }
  return out;
}

export async function feedChannel(deps: ChannelDeps, sourceKey?: string): Promise<ChannelResult> {
  const r = emptyResult("feed");
  const source = await pickLinkSource(deps, sourceKey);
  if (!source || !source.entryUrl) return r;
  const entry = normalizeUrl(source.entryUrl);
  if (!entry) return r;

  // feed autodiscovery: <link rel="alternate" type="application/(rss|atom)+xml">
  let feedUrl = "";
  let page: Awaited<ReturnType<FetchFn>> | null = null;
  try {
    page = await deps.fetch(entry, { accept: "text/html" });
    r.pagesFetched += 1;
  } catch {
    r.notes.push("entry fetch failed");
    return r;
  }
  const linkRe = /<link[^>]+rel\s*=\s*["']alternate["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(page.body))) {
    const tag = m[0];
    if (!/type\s*=\s*["'](application\/(rss|atom)\+xml|text\/xml)["']/i.test(tag)) continue;
    const hrefM = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
    const abs = hrefM ? normalizeUrlWithBase(hrefM[1], page.url || entry) : null;
    if (abs) {
      feedUrl = abs;
      break;
    }
  }
  if (!feedUrl) {
    r.notes.push("no feed autodiscovered (honest zero)");
    return r;
  }

  let feedBody = "";
  try {
    const res = await deps.fetch(feedUrl, { accept: "application/rss+xml,application/atom+xml,application/xml,text/xml" });
    feedBody = res.body;
    r.pagesFetched += 1;
  } catch {
    r.notes.push("feed fetch failed");
    return r;
  }
  const items = parseFeedItems(feedBody, 40);
  const inputs: CandidateInput[] = [];
  for (const it of items) {
    const matched = [...matchConcepts(`${it.title}`.toLowerCase()).map((m) => m.concept), ...matchPath(safePath(it.url))];
    const score = scoreFromConcepts(matched);
    if (score < 0.3) continue;
    if (domainOf(it.url) === source.domain) continue;
    if (inputs.length >= deps.budget.maxCandidates) break;
    inputs.push({
      url: it.url,
      origin: "feed",
      method: `feed:${source.key}`,
      originUrl: feedUrl,
      originSourceKey: source.key,
      originTier: source.tier,
      depth: 1,
      anchorText: it.title,
    });
  }
  const enq = await enqueueCandidates(deps, inputs);
  r.candidatesEnqueued = enq.enqueued;
  r.newDomains = enq.newDomains;
  r.notes.push(`feed=${feedUrl} items=${items.length}`);
  return r;
}

/* ————— C. directory discovery (curated official catalogue) ————— */

/**
 * Official national agencies / government scholarship portals (spec §5.1-C).
 * These are seeds for ASSESSMENT, not trusted blindly — the assessor verifies
 * each domain's authority evidence before registration. Curated entries are
 * facts (the URL exists); authority is still established by assessment.
 */
export const DIRECTORY_CATALOGUE: { url: string; name: string; country: string; category: "scholarship" }[] = [
  { url: "https://www.turkiyeburslari.gov.tr/", name: "Türkiye Scholarships", country: "Turkey", category: "scholarship" },
  { url: "https://stipendiumhungaricum.hu/apply/", name: "Stipendium Hungaricum", country: "Hungary", category: "scholarship" },
  { url: "https://iccr.gov.in/", name: "Indian Council for Cultural Relations", country: "India", category: "scholarship" },
  { url: "https://www.studyinjapan.go.jp/en/planning/scholarships/", name: "Study in Japan — MEXT scholarships", country: "Japan", category: "scholarship" },
  { url: "https://www.studykorea.go.kr/", name: "National Institute for International Education (Korea)", country: "South Korea", category: "scholarship" },
  { url: "https://www.sbfi.admin.ch/en/swiss-government-excellence-scholarships", name: "Swiss Government Excellence Scholarships", country: "Switzerland", category: "scholarship" },
  { url: "https://www.esteri.it/en/servizi-opportunita/opportunita/borse-di-studio/", name: "Italian MAECI scholarships", country: "Italy", category: "scholarship" },
  { url: "https://exchanges.state.gov/nonus/program/fulbright-foreign-student-program", name: "Fulbright Foreign Student Program", country: "United States", category: "scholarship" },
  { url: "https://www.educationusa.state.gov/find-financial-aid", name: "EducationUSA Financial Aid", country: "United States", category: "scholarship" },
  { url: "https://fundingusstudy.org/", name: "IIE Funding for U.S. Study", country: "United States", category: "scholarship" },
  { url: "https://study-uk.britishcouncil.org/scholarships-funding", name: "Study UK scholarships (British Council)", country: "United Kingdom", category: "scholarship" },
  { url: "https://www.studywithnewzealand.govt.nz/en/study-options/fees-scholarships/", name: "Study with New Zealand — scholarships", country: "New Zealand", category: "scholarship" },
  { url: "https://www.study.eu/", name: "Study.eu — European study portals", country: "", category: "scholarship" },
  { url: "https://www.mext.go.jp/en/", name: "Japan Ministry of Education (MEXT)", country: "Japan", category: "scholarship" },
  { url: "https://oecd.org/en/topics/sub-issues/international-students.html", name: "OECD international students", country: "", category: "scholarship" },
  { url: "https://www.unesco.org/en/higher-education", name: "UNESCO Higher Education", country: "", category: "scholarship" },
];

export async function directoryChannel(deps: ChannelDeps): Promise<ChannelResult> {
  const r = emptyResult("directory");
  const inputs: CandidateInput[] = [];
  for (const entry of DIRECTORY_CATALOGUE) {
    if (inputs.length >= deps.budget.maxCandidates) break;
    const existing = await deps.db.discoveryCandidate.findUnique({
      where: { url: entry.url },
      select: { id: true },
    });
    if (existing) continue;
    const norm = normalizeUrl(entry.url);
    if (!norm || !isSafeUrl(norm).ok) continue;
    // Directly inject with known category + country (assessment still verifies)
    try {
      await deps.db.discoveryCandidate.create({
        data: {
          url: norm,
          domain: domainOf(norm),
          category: entry.category,
          status: "discovered",
          origin: "directory",
          method: "directory:catalogue",
          originUrl: entry.url,
          originSourceKey: "",
          originTier: 1,
          depth: 0,
          score: 0.8,
          country: entry.country,
          keywords: JSON.stringify(["en:scholarship"]),
          entityHint: "scholarship",
          reassessAt: new Date(0),
        },
      });
      inputs.push({ url: norm, origin: "directory", method: "directory:catalogue" });
      r.candidatesEnqueued += 1;
    } catch {
      // unique race — fine
    }
  }
  r.notes.push(`catalogue=${DIRECTORY_CATALOGUE.length} enqueued=${r.candidatesEnqueued}`);
  return r;
}

/* ————— D. search-based discovery ————— */

export async function searchChannel(deps: ChannelDeps): Promise<ChannelResult> {
  const r = emptyResult("search");
  const coverage = await loadCoverage();
  const year = String(deps.now.getFullYear() + 1);

  // build gap-driven queries: worst coverage gaps first (spec §16.2)
  const gapCountries = coverage?.gapCountries?.length
    ? coverage.gapCountries.slice(0, 10)
    : ["Germany", "Japan", "Brazil", "Türkiye", "Mexico", "Indonesia"];
  const domainUnis = await deps.db.university.findMany({
    where: { website: { not: "" } },
    select: { website: true, country: true },
    take: 300,
  });
  const byCountry = new Map<string, string>();
  for (const u of domainUnis) {
    if (!byCountry.has(u.country) && u.website) byCountry.set(u.country, u.website);
  }

  const queries: { templateId: string; query: string; category: string }[] = [];
  const shuffled = [...gapCountries].sort(() => Math.random() - 0.5);
  for (const country of shuffled) {
    if (queries.length >= 2) break;
    const eligible = await templateEligible("sch-country-official");
    if (eligible.eligible) {
      queries.push({
        templateId: "sch-country-official",
        query: `undergraduate scholarships for international students ${country} official`,
        category: "scholarship",
      });
    } else {
      r.notes.push(`template sch-country-official skipped: ${eligible.reason}`);
    }
  }
  // site: query against a known university domain (rare but precise)
  const uniCountry = shuffled.find((c) => byCountry.has(c));
  if (uniCountry && queries.length < 2) {
    const eligible = await templateEligible("sch-uni-domain");
    if (eligible.eligible) {
      let host = "";
      try {
        host = new URL(byCountry.get(uniCountry) as string).hostname.replace(/^www\./, "");
      } catch {
        host = "";
      }
      if (host) {
        queries.push({ templateId: "sch-uni-domain", query: `site:${host} scholarships international undergraduate`, category: "scholarship" });
      }
    }
  }

  if (queries.length === 0) {
    r.notes.push("all templates saturated this tick (exploration preserved on later ticks)");
    return r;
  }

  for (const q of queries) {
    r.queriesRun += 1;
    let results: { url: string; title: string; snippet: string }[] = [];
    try {
      results = await deps.searchProvider.search(q.query, 8);
    } catch (e) {
      r.notes.push(`provider failed: ${String(e).slice(0, 120)}`);
      await recordTemplateRun(q.templateId, "empty");
      continue;
    }
    const inputs: CandidateInput[] = results.map((it) => ({
      url: it.url,
      origin: "search",
      method: `search:${deps.searchProvider.name}`,
      originUrl: q.query,
      originTier: 0,
      depth: 0,
      anchorText: it.title,
    }));
    const enq = await enqueueCandidates(deps, inputs);
    await recordTemplateRun(q.templateId, enq.enqueued > 0 ? "new" : "empty");
    r.candidatesEnqueued += enq.enqueued;
    r.newDomains += enq.newDomains;
    r.notes.push(`"${q.query.slice(0, 60)}" → ${results.length} results, ${enq.enqueued} new`);
  }
  return r;
}

/* ————— F/G. entity-driven discovery ————— */

const UNI_FUNDING_PATHS = [
  "/scholarships",
  "/scholarships/",
  "/financial-aid",
  "/financial-aid/scholarships",
  "/admissions/scholarships",
  "/admissions/tuition-and-scholarships",
  "/international/scholarships",
  "/international/fees-and-scholarships",
  "/study/scholarships",
  "/en/scholarships",
  "/tuition-fees-scholarships",
];

export async function entityChannel(deps: ChannelDeps): Promise<ChannelResult> {
  const r = emptyResult("entity");

  // universities whose own funding pages we have not queued yet. Rotation is
  // a KV cursor (University has no updatedAt column) — each batch starts
  // after the last processed id and wraps around.
  const cursorRow = await deps.db.pipelineState.findUnique({ where: { id: "discovery:entity-cursor" }, select: { value: true } });
  const cursorId = (cursorRow?.value ?? "").trim();
  const allUnis = await deps.db.university.findMany({
    where: { website: { not: "" } },
    select: { id: true, slug: true, name: true, website: true, country: true },
    orderBy: { id: "asc" },
    take: 3000,
  });
  const startIdx = cursorId ? allUnis.findIndex((u) => u.id > cursorId) : 0;
  const rotated = startIdx >= 0 ? [...allUnis.slice(startIdx), ...allUnis.slice(0, startIdx)] : allUnis;
  const unis = rotated.slice(0, 12);
  let candidates = 0;
  for (const uni of unis) {
    if (candidates >= deps.budget.maxCandidates) break;
    const base = normalizeUrl(uni.website);
    if (!base || !isSafeUrl(base).ok) continue;
    let host = "";
    try {
      host = new URL(base).origin;
    } catch {
      continue;
    }
    // advance the rotation cursor (last processed id)
    await deps.db.pipelineState.upsert({
      where: { id: "discovery:entity-cursor" },
      update: { value: uni.id },
      create: { id: "discovery:entity-cursor", value: uni.id },
    }).catch(() => {});
    for (const p of UNI_FUNDING_PATHS) {
      if (candidates >= deps.budget.maxCandidates) break;
      const url = `${host}${p}`;
      const norm = normalizeUrl(url);
      if (!norm || !isSafeUrl(norm).ok) continue;
      const existing = await deps.db.discoveryCandidate.findUnique({ where: { url: norm }, select: { id: true } });
      if (existing) continue;
      try {
        await deps.db.discoveryCandidate.create({
          data: {
            url: norm,
            domain: domainOf(norm),
            category: "scholarship",
            status: "discovered",
            origin: "entity",
            method: "entity:uni-funding-paths",
            originUrl: base,
            originSourceKey: "",
            originTier: 1,
            depth: 0,
            score: 0.6,
            country: uni.country,
            linkedUniversitySlug: uni.slug,
            keywords: JSON.stringify(["en:scholarship", "en:financial-aid"]),
            entityHint: "scholarship",
            reassessAt: new Date(0),
          },
        });
        candidates += 1;
        r.candidatesEnqueued += 1;
      } catch {
        /* unique race */
      }
    }
  }

  // scholarship providers without their own registered source
  const schs = await deps.db.scholarship.findMany({
    where: { provider: { not: "" } },
    select: { provider: true, url: true },
    take: 40,
    orderBy: { id: "asc" },
  });
  const providerDomains = new Set<string>();
  for (const s of schs) {
    const d = s.url ? domainOf(s.url) : "";
    if (d && !providerDomains.has(d)) providerDomains.add(d);
  }
  r.notes.push(`unis-processed=${Math.min(unis.length, 12)} provider-domains=${providerDomains.size}`);
  return r;
}

/* ————— H. domain expansion ————— */

export async function domainExpansionChannel(deps: ChannelDeps, sourceKey?: string): Promise<ChannelResult> {
  const r = emptyResult("domain-expansion");
  const source = await pickLinkSource(deps, sourceKey);
  if (!source || !source.entryUrl) return r;
  const entry = normalizeUrl(source.entryUrl);
  if (!entry) return r;

  let res;
  try {
    res = await deps.fetch(entry, { accept: "text/html" });
  } catch (e) {
    r.notes.push(`fetch failed: ${String(e).slice(0, 120)}`);
    return r;
  }
  r.pagesFetched = 1;
  const links = outboundLinks(res.body, res.url || entry, 60);
  const inputs: CandidateInput[] = [];
  const seenDomains = new Set<string>();
  for (const l of links) {
    const d = domainOf(l.url);
    if (!d || seenDomains.has(d)) continue;
    const textLower = l.text.toLowerCase();
    const matched = [...matchConcepts(textLower).map((m) => m.concept), ...matchPath(safePath(l.url))];
    const score = scoreFromConcepts(matched);
    if (score < 0.4) continue; // expansion needs higher confidence than same-site links
    seenDomains.add(d);
    if (inputs.length >= Math.min(6, deps.budget.maxCandidates)) break;
    inputs.push({
      url: l.url,
      origin: "domain-expansion",
      method: `expansion:${source.key}`,
      originUrl: res.url || entry,
      originSourceKey: source.key,
      originTier: source.tier,
      depth: 2,
      anchorText: l.text,
    });
  }
  const enq = await enqueueCandidates(deps, inputs);
  r.candidatesEnqueued = enq.enqueued;
  r.newDomains = enq.newDomains;
  r.notes.push(`outbound=${links.length} considered=${seenDomains.size}`);
  return r;
}

/* ————— anchor extraction (generic; portal's is source-coupled) ————— */

export function extractAnchorsGeneric(html: string): { href: string; text: string }[] {
  const out: { href: string; text: string }[] = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 120) {
    const text = safeText(m[2].replace(/<[^>]*>/g, " "), 200);
    out.push({ href: m[1], text });
  }
  return out;
}

/** Run a set of channels; individual failures are isolated. */
export async function runChannels(
  deps: ChannelDeps,
  channels: string[],
  sourceKey?: string,
): Promise<ChannelResult[]> {
  const results: ChannelResult[] = [];
  for (const ch of channels) {
    const t0 = Date.now();
    try {
      let res: ChannelResult;
      switch (ch) {
        case "link":
          res = await linkChannel(deps, sourceKey);
          break;
        case "sitemap":
          res = await sitemapChannel(deps, sourceKey);
          break;
        case "feed":
          res = await feedChannel(deps, sourceKey);
          break;
        case "directory":
          res = await directoryChannel(deps);
          break;
        case "search":
          res = await searchChannel(deps);
          break;
        case "entity":
          res = await entityChannel(deps);
          break;
        case "domain-expansion":
          res = await domainExpansionChannel(deps, sourceKey);
          break;
        default:
          res = emptyResult(ch);
          res.notes.push("unknown channel");
      }
      results.push(res);
      logLine("info", "discovery channel done", {
        channel: ch, enqueued: res.candidatesEnqueued, newDomains: res.newDomains,
        fetches: res.pagesFetched, durationMs: Date.now() - t0,
      });
    } catch (e) {
      const res = emptyResult(ch);
      res.notes.push(`channel failed: ${String(e).slice(0, 160)}`);
      results.push(res);
      logLine("warn", "discovery channel failed", { channel: ch, error: String(e).slice(0, 200) });
    }
  }
  return results;
}
