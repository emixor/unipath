import { safeText, parseDeadline, parseMoney } from "../normalize";
import { normalizeUrl, normalizeUrlWithBase, domainOf, sameRegistrableDomain } from "../url-policy";
import { WIKIPEDIA_LEAD_PAGES } from "../registry";
import { validateConfig, runParserConfig } from "../parser-config";
import type { Adapter, AdapterContext, AdapterOutput, FieldClaim, ScholarshipRecord, UniRecord } from "../types";

/**
 * UniPath Data Pipeline — Tier-1 scholarship portal adapter + Wikipedia lead
 * extractor (adapter key "portal", config-driven per source key).
 *
 * Two stages per scholarship source:
 *   scan   — fetch the entry page, extract candidate opportunity links
 *            (same registrable domain + path heuristic, bounded ≤40/job),
 *            emit nextPayload { stage: "detail", urls } (≤8).
 *   detail — fetch each candidate, parse JSON-LD (Scholarship/ItemList/
 *            ItemPage) + deterministic HTML (title, meta description,
 *            deadline/money/levels from the sentence fragments that contain
 *            the keywords). Evidence = the literal fragment the value came
 *            from. Never synthesizes deadlines or amounts.
 *
 * HONESTY: portals are JS-heavy — few or zero extracted records is an honest
 * result and lands in metrics { linksFound, detailsFetched, recordsExtracted }.
 *
 * Wikipedia lists (mode "leads") emit UniRecords keyed web:<domain> with
 * empty countryCode — they can only ever stage as Tier-3 leads; the publish
 * gate quarantines them unless a Tier-1/2 source corroborates the domain.
 */

interface PortalCfg {
  provider: string;
  entryUrl: string;
  /** entry page IS the scholarship detail page */
  singleDetail?: boolean;
  mode?: "scholarships" | "leads";
  pages?: string[];
}

const CONFIG: Record<string, PortalCfg> = {
  "erasmus.catalogue": {
    provider: "Erasmus+",
    entryUrl: "https://erasmus-plus.ec.europa.eu/opportunities/opportunities-for-individuals",
  },
  "campusfrance.eiffel": {
    provider: "Campus France",
    entryUrl: "https://www.campusfrance.org/en/eiffel-scholarship-program-of-excellence",
    singleDetail: true,
  },
  "australia.awards": {
    provider: "Australia Awards",
    entryUrl: "https://www.australiaawards.org.au/study/australia-awards-scholarships",
    singleDetail: true,
  },
  "fulbright.foreign": {
    provider: "Fulbright Program",
    entryUrl: "https://foreign.fulbrightonline.org/fulbright-foreign-student-program",
    singleDetail: true,
  },
  "wikipedia.lists": {
    provider: "Wikipedia",
    entryUrl: WIKIPEDIA_LEAD_PAGES[0],
    mode: "leads",
    pages: WIKIPEDIA_LEAD_PAGES,
  },
};

const LIST_PATH_RE = /scholarship|funding|grant|award|call|opportunit/i;
const MAX_LINKS_PER_SCAN = 40;
const DETAIL_BATCH = 8;
/** Domains that are never "official university sites" when mining leads. */
const LEAD_BLOCKED_DOMAINS = new Set([
  "wikipedia.org", "wikimedia.org", "wikidata.org", "wiktionary.org", "wikibooks.org",
  "wikiquote.org", "wikisource.org", "wikivoyage.org", "wikinews.org", "wikiversity.org",
  "wmflabs.org", "toolforge.org", "archive.org", "web.archive.org", "doi.org",
  "google.com", "googleapis.com", "facebook.com", "twitter.com", "x.com",
  "instagram.com", "youtube.com", "linkedin.com",
]);

let ENTRY_OVERRIDES: Record<string, string> = {};

/** TESTS ONLY — remap the entry URL per source key (local fixture server). */
export function __testOverrides(overrides: Record<string, string>): void {
  ENTRY_OVERRIDES = { ...overrides };
}

function cfgFor(sourceKey: string): PortalCfg {
  const base = CONFIG[sourceKey] ?? { provider: sourceKey, entryUrl: "" };
  const ov = ENTRY_OVERRIDES[sourceKey];
  if (!ov) return base;
  return { ...base, entryUrl: ov, ...(base.mode === "leads" ? { pages: [ov] } : {}) };
}

// ------------------------------------------------------------- html helpers

export interface Anchor {
  href: string;
  text: string;
}

/** Deterministic anchor extraction: href + inner text (tags stripped). */
export function extractAnchors(html: string): Anchor[] {
  const out: Anchor[] = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    out.push({ href: m[1].trim(), text: safeText(m[2], 200) });
    if (out.length >= 500) break; // bounded scan
  }
  return out;
}

/** Tolerant JSON-LD extraction: every <script type="application/ld+json">,
 *  parsed individually; @graph arrays flattened. Invalid blocks are skipped. */
export function extractJsonLd(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      const stack: unknown[] = [parsed];
      while (stack.length && nodes.length < 100) {
        const cur = stack.pop();
        if (Array.isArray(cur)) stack.push(...cur);
        else if (cur && typeof cur === "object") {
          const obj = cur as Record<string, unknown>;
          nodes.push(obj);
          if (obj["@graph"]) stack.push(obj["@graph"]);
        }
      }
    } catch {
      // malformed block — skipped honestly
    }
  }
  return nodes;
}

function typeOf(node: Record<string, unknown>): string {
  const t = node["@type"];
  if (typeof t === "string") return t.toLowerCase();
  if (Array.isArray(t)) return t.map(String).join(",").toLowerCase();
  return "";
}

function metaContent(html: string, key: string): string {
  const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0] ?? "";
  return safeText(/content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "", 500);
}

function firstTagText(html: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i");
  return safeText(re.exec(html)?.[1] ?? "", 300);
}

/** Plain-text body (tags stripped) for deterministic prose extraction. */
function textOf(html: string): string {
  return safeText(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " "),
    20000,
  );
}

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

function firstSentence(sentences: string[], re: RegExp): string {
  return sentences.find((s) => re.test(s)) ?? "";
}

/** Literal-appearing evidence: window around the needle in the raw body. */
function evidenceFor(body: string, needle: string, max = 300): string {
  if (!needle) return "";
  const idx = body.indexOf(needle);
  if (idx < 0) return "";
  const start = Math.max(0, idx - 100);
  return safeText(body.slice(start, idx + needle.length + 100), max);
}

function slugOf(s: string): string {
  return String(s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

function lastPathSegment(url: string): string {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop() ?? "";
    return decodeURIComponent(seg);
  } catch {
    return "";
  }
}

// ------------------------------------------------------------ scan stage

interface ScanCandidate {
  url: string;
  text: string;
}

async function scanScholarships(
  ctx: AdapterContext,
  jobPayload: Record<string, unknown>,
  cfg: PortalCfg,
): Promise<AdapterOutput> {
  const entry = normalizeUrl(cfg.entryUrl || String(jobPayload.url ?? "")) ?? "";
  if (!entry) {
    return { records: [], claims: [], done: true, metrics: { linksFound: 0, detailsFetched: 0, recordsExtracted: 0 } };
  }
  const res = await ctx.fetch(entry, { accept: "text/html" });
  const finalUrl = res.url || entry;

  // JSON-LD ItemList scan on the entry page (structured candidates first).
  const candidates: ScanCandidate[] = [];
  const seen = new Set<string>();
  const addCandidate = (raw: string, text: string): void => {
    const abs = normalizeUrlWithBase(raw, finalUrl);
    if (!abs) return;
    if (!sameRegistrableDomain(abs, finalUrl)) return;
    if (!LIST_PATH_RE.test(abs) && !LIST_PATH_RE.test(text)) return;
    const d = domainOf(abs);
    const key = `${d}:${new URL(abs).pathname}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ url: abs, text: safeText(text, 200) });
  };

  for (const node of extractJsonLd(res.body)) {
    const t = typeOf(node);
    if (t.includes("itemlist")) {
      const els = node.itemListElement;
      if (Array.isArray(els)) {
        for (const el of els) {
          if (el && typeof el === "object") {
            const o = el as Record<string, unknown>;
            const u = o.url ?? (o.item as Record<string, unknown> | undefined)?.url;
            if (typeof u === "string") addCandidate(u, typeof o.name === "string" ? o.name : "");
          } else if (typeof el === "string") addCandidate(el, "");
        }
      }
    }
  }

  // Active declarative parser config (spec §7.3) — takes precedence over the
  // generic anchor heuristic when the source has a promoted config.
  if (ctx.parserConfig && ctx.parserConfig.pageType === "scholarship-listing") {
    const parsed = validateConfig(ctx.parserConfig.data);
    if (parsed.ok) {
      const run = runParserConfig(parsed.config, res.body, finalUrl, ctx.now, cfg.provider);
      for (const item of run.listings) addCandidate(item.url, item.name);
      if (run.listings.length > 0) {
        const bounded2 = candidates.slice(0, MAX_LINKS_PER_SCAN);
        const skip2 = Math.max(0, Number(jobPayload.skip) || 0);
        const slice2 = bounded2.slice(skip2, skip2 + DETAIL_BATCH);
        const more2 = skip2 + DETAIL_BATCH < bounded2.length;
        return {
          records: [],
          claims: [],
          nextPayload: slice2.length ? { stage: "detail", urls: slice2.map((c) => c.url), names: slice2.map((c) => c.text), skip: skip2, total: bounded2.length } : more2 ? { stage: "scan", skip: skip2 + DETAIL_BATCH } : null,
          done: !slice2.length && !more2,
          metrics: { linksFound: bounded2.length, detailsFetched: 0, recordsExtracted: 0, viaParserConfig: 1 },
        };
      }
    } else {
      ctx.log("warn", "parser config invalid at run time — heuristic fallback");
    }
  }

  for (const a of extractAnchors(res.body)) addCandidate(a.href, a.text);

  const bounded = candidates.slice(0, MAX_LINKS_PER_SCAN);
  const skip = Math.max(0, Number(jobPayload.skip) || 0);
  // Defensive pagination cap: if a site's list never shrinks (broken total,
  // dynamic feeds), stop the walk instead of ping-ponging forever.
  const SKIP_HARD_CAP = 600;
  if (skip >= SKIP_HARD_CAP) {
    return { records: [], claims: [], done: true, metrics: { linksFound: bounded.length, detailsFetched: 0, recordsExtracted: 0, skipCapped: 1 } };
  }
  const slice = bounded.slice(skip, skip + DETAIL_BATCH);
  const metrics = { linksFound: bounded.length, detailsFetched: 0, recordsExtracted: 0 };
  if (!slice.length) {
    return { records: [], claims: [], done: true, metrics };
  }
  return {
    records: [],
    claims: [],
    nextPayload: {
      stage: "detail",
      urls: slice.map((c) => c.url),
      names: slice.map((c) => c.text),
      skip,
      total: bounded.length,
    },
    done: false,
    metrics,
  };
}

// ----------------------------------------------------------- detail stage

async function detailScholarships(
  ctx: AdapterContext,
  jobPayload: Record<string, unknown>,
  cfg: PortalCfg,
): Promise<AdapterOutput> {
  const urls = Array.isArray(jobPayload.urls) ? (jobPayload.urls as unknown[]).filter((u): u is string => typeof u === "string").slice(0, DETAIL_BATCH) : [];
  const names = Array.isArray(jobPayload.names) ? (jobPayload.names as unknown[]).map((n) => (typeof n === "string" ? n : "")) : [];
  const skip = Math.max(0, Number(jobPayload.skip) || 0);
  const total = Math.max(0, Number(jobPayload.total) || 0);

  const records: ScholarshipRecord[] = [];
  const claims: FieldClaim[] = [];
  let detailsFetched = 0;

  for (let i = 0; i < urls.length; i += 1) {
    const url = normalizeUrl(urls[i]);
    if (!url) continue;
    let res;
    try {
      res = await ctx.fetch(url, { accept: "text/html" });
    } catch {
      continue; // single dead detail page never fails the batch
    }
    detailsFetched += 1;

    // Active declarative detail config (spec §7.3) — evidence-preserving.
    if (ctx.parserConfig && ctx.parserConfig.pageType === "scholarship-detail") {
      const parsed = validateConfig(ctx.parserConfig.data);
      if (parsed.ok) {
        const run = runParserConfig(parsed.config, res.body, url, ctx.now, cfg.provider);
        records.push(...run.records);
        claims.push(...run.claims);
        continue;
      }
      ctx.log("warn", "parser config invalid at run time — heuristic fallback");
    }

    const body = res.body;
    const bodyText = textOf(body);
    const sentences = sentencesOf(bodyText);

    const jsonLd = extractJsonLd(body);
    const schNode = jsonLd.find((n) => typeOf(n).includes("scholarship"));
    const pageNode = jsonLd.find((n) => /itempage|webpage/.test(typeOf(n)));

    // ---- name: JSON-LD > h1 > og:title > <title> > scan-pass link text
    let name = "";
    let nameMethod: "jsonld" | "html" = "html";
    let nameNeedle = "";
    if (schNode && typeof schNode.name === "string" && safeText(schNode.name, 200)) {
      name = safeText(schNode.name, 200);
      nameMethod = "jsonld";
    } else {
      name = firstTagText(body, "h1") || metaContent(body, "og:title") || firstTagText(body, "title") || safeText(names[i] ?? "", 200);
      nameNeedle = name;
    }
    if (!name) continue;

    // ---- description: JSON-LD > meta description
    let description = "";
    let descMethod: "jsonld" | "html" = "html";
    let descNeedle = "";
    const metaDesc = metaContent(body, "description");
    if (schNode && typeof schNode.description === "string" && safeText(schNode.description, 1000)) {
      description = safeText(schNode.description, 1000);
      descMethod = "jsonld";
    } else if (metaDesc) {
      description = metaDesc;
      descNeedle = metaDesc;
    }

    // ---- deadline: deterministic sentence fragment near deadline keywords
    const dlSentence = firstSentence(sentences, /deadline|apply by|closing date|applications? close/i);
    const parsedDeadline = dlSentence ? parseDeadline(dlSentence, { now: ctx.now }) : null;

    // ---- money: sentence near award keywords; parsed, never invented
    const moneySentence = firstSentence(sentences, /\baward\b|\bworth\b|\bstipend\b|\bamount\b|\bfunded\b|\ballowance\b/i);
    const parsedMoney = moneySentence ? parseMoney(moneySentence) : null;

    // ---- degree levels near keywords
    const levelSentence = firstSentence(sentences, /\bmaster\b|\bundergraduate\b|\bphd\b|\bdoctoral\b|\bbachelor\b/i);
    const levels: string[] = [];
    if (levelSentence) {
      const s = levelSentence.toLowerCase();
      if (/\bundergraduate\b|\bbachelor\b/.test(s) && !levels.includes("bachelor")) levels.push("bachelor");
      if (/\bmaster\b/.test(s) && !levels.includes("master")) levels.push("master");
      if (/\bphd\b|\bdoctoral\b|\bdoctorate\b/.test(s) && !levels.includes("phd")) levels.push("phd");
    }

    const domain = domainOf(url);
    const entityKey = `urlkey:${domain}:${slugOf(name) || slugOf(lastPathSegment(url)) || "page"}`;
    const rec: ScholarshipRecord = {
      entityKey,
      name,
      provider: cfg.provider,
      ...(levels.length ? { levels } : {}),
      ...(parsedMoney && parsedMoney.amount !== null
        ? { amount: null, amountRaw: parsedMoney.raw, currency: parsedMoney.currency || undefined }
        : {}),
      ...(parsedDeadline?.iso ? { deadline: parsedDeadline.iso, deadlineKind: parsedDeadline.kind } : {}),
      ...(parsedDeadline && parsedDeadline.kind !== "unknown" && !parsedDeadline.iso ? { deadlineKind: parsedDeadline.kind } : {}),
      ...(parsedDeadline?.cycle ? { cycle: parsedDeadline.cycle } : {}),
      url,
      ...(description ? { description } : {}),
      sourceUrl: url,
      raw: {
        title: firstTagText(body, "title"),
        metaDescription: metaDesc,
        jsonld: schNode ? { type: String(schNode["@type"] ?? "") } : null,
        pageNode: pageNode ? String(pageNode["@type"] ?? "") : null,
        deadlineSentence: dlSentence || null,
        moneySentence: moneySentence || null,
      },
    };
    records.push(rec);

    // ---- claims with literal-fragment evidence
    const mkClaim = (
      field: string,
      value: string,
      rawValue: string,
      method: "jsonld" | "html",
      confidence: "medium" | "low",
      needle: string,
    ): FieldClaim | null => {
      if (!value) return null;
      return {
        entityKey,
        entityType: "scholarship",
        field,
        value: safeText(value, 500),
        rawValue: safeText(rawValue, 500),
        sourceUrl: url,
        evidence: evidenceFor(body, needle) || safeText(needle, 300),
        method,
        confidence,
      };
    };

    const nameClaim = mkClaim("name", name, name, nameMethod, "medium", nameNeedle || name);
    if (nameClaim) claims.push(nameClaim);
    if (description) {
      const c = mkClaim("description", description, description, descMethod, "medium", descNeedle || description.slice(0, 120));
      if (c) claims.push(c);
    }
    if (parsedDeadline && (parsedDeadline.iso || parsedDeadline.kind !== "unknown") && dlSentence) {
      const c = mkClaim("deadline", parsedDeadline.iso ?? parsedDeadline.kind, dlSentence, "html", "low", dlSentence);
      if (c) claims.push(c);
    }
    if (parsedMoney && parsedMoney.amount !== null && moneySentence) {
      const c = mkClaim("amount", String(parsedMoney.amount), parsedMoney.raw, "html", "low", moneySentence);
      if (c) claims.push(c);
    }
    if (levels.length && levelSentence) {
      const c = mkClaim("levels", JSON.stringify(levels), levelSentence, "html", "medium", levelSentence);
      if (c) claims.push(c);
    }
  }

  const metrics = { linksFound: 0, detailsFetched, recordsExtracted: records.length };
  const more = total > skip + urls.length;
  return {
    records,
    claims,
    nextPayload: more ? { stage: "scan", skip: skip + urls.length } : null,
    done: !more,
    metrics,
  };
}

// ------------------------------------------------------------- leads stage

async function runLeads(
  ctx: AdapterContext,
  jobPayload: Record<string, unknown>,
  cfg: PortalCfg,
): Promise<AdapterOutput> {
  const pages = cfg.pages ?? [cfg.entryUrl];
  const pageIndex = Math.max(0, Number(jobPayload.page) || 0);
  if (pageIndex >= pages.length) {
    return { records: [], claims: [], done: true, metrics: { linksFound: 0, recordsExtracted: 0 } };
  }
  const entry = pages[pageIndex];
  const res = await ctx.fetch(entry, { accept: "text/html" });
  const finalUrl = res.url || entry;

  const records: UniRecord[] = [];
  const claims: FieldClaim[] = [];
  const seenDomains = new Set<string>();
  let linksFound = 0;

  for (const a of extractAnchors(res.body)) {
    const abs = normalizeUrlWithBase(a.href, finalUrl);
    if (!abs) continue;
    const d = domainOf(abs);
    if (!d) continue;
    if (LEAD_BLOCKED_DOMAINS.has(d) || /(^|\.)wiki(pedia|media|data)\.org$/.test(d)) continue;
    if (sameRegistrableDomain(abs, finalUrl)) continue; // external only
    linksFound += 1;
    if (seenDomains.has(d) || records.length >= MAX_LINKS_PER_SCAN) continue;
    seenDomains.add(d);
    const linkName = safeText(a.text, 120) || d;
    const rec: UniRecord = {
      entityKey: `web:${d}`,
      name: linkName,
      country: "",
      countryCode: "", // unknown at lead stage — fails the publish bar by design
      website: abs,
      sourceUrl: finalUrl,
      raw: { linkText: a.text, page: finalUrl, domain: d },
    };
    records.push(rec);
    claims.push({
      entityKey: rec.entityKey,
      entityType: "university",
      field: "website",
      value: abs,
      rawValue: a.href,
      sourceUrl: finalUrl,
      evidence: evidenceFor(res.body, a.href) || safeText(a.text, 300),
      method: "html",
      confidence: "low",
    });
  }

  const hasMore = pageIndex + 1 < pages.length;
  return {
    records,
    claims,
    nextPayload: hasMore ? { page: pageIndex + 1 } : null,
    done: !hasMore,
    metrics: { linksFound, recordsExtracted: records.length },
  };
}

// --------------------------------------------------------------------- run

export const portalAdapter: Adapter = {
  key: "portal",
  describe(): string {
    return "Tier-1 scholarship portals (scan → detail, JSON-LD + deterministic HTML) and Wikipedia list-page lead extraction; extraction gaps are honest.";
  },
  async run(ctx: AdapterContext, job): Promise<AdapterOutput> {
    const cfg = cfgFor(ctx.sourceKey);
    if (cfg.mode === "leads") return runLeads(ctx, job.payload, cfg);
    const stage = job.payload.stage === "detail" ? "detail" : "scan";
    if (stage === "detail") return detailScholarships(ctx, job.payload, cfg);
    // single-detail sources skip the scan: the entry page IS the detail page
    if (cfg.singleDetail) {
      const entry = normalizeUrl(cfg.entryUrl || String(job.payload.url ?? ""));
      if (!entry) return { records: [], claims: [], done: true, metrics: { linksFound: 0, detailsFetched: 0, recordsExtracted: 0 } };
      return detailScholarships(ctx, { urls: [entry], names: [""], skip: 0, total: 0 }, cfg);
    }
    return scanScholarships(ctx, job.payload, cfg);
  },
};
