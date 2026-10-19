import { db } from "@/lib/db";
import { normalizeName, safeText } from "../normalize";
import { normalizeUrl, domainOf, sameRegistrableDomain } from "../url-policy";
import { FetchError } from "../fetcher";
import { extractScholarshipFromHtml, extractProgrammesFromJsonLd } from "../extract/generic";
import type { Adapter, AdapterContext, AdapterOutput, FieldClaim } from "../types";

/**
 * UniPath Data Pipeline — official-site adapter (Tier-1 verification).
 *
 * Two stages:
 *
 *  DEFAULT — payload { universityId }: fetch the university's OWN homepage and
 *  verify identity. Outcomes, all honest:
 *   (a) 200 + HTML + <title>/og:site_name fuzzy-contains the normalized
 *       university name (or vice versa) → "website" claim, method "html",
 *       confidence "high", evidence = title tag text (≤300).
 *   (b) JSON-LD CollegeOrUniversity present → "website" (+ "name") claims,
 *       method "jsonld".
 *   (c) 404/410/DNS-dead → metrics { dead: 1 }, NO claims, NO data changes —
 *       an inaccessible page must never delete existing data.
 *   (d) 403/anti-bot/robots-policy → metrics { blocked: 1 }.
 *
 *  "pages" — payload { stage: "pages", url }: a scholarship/financial-aid page
 *  on a university's own domain (discovered by the entity/link channels).
 *  Generic scholarship extraction with evidence; programmes from JSON-LD
 *  Course nodes. Provider = the university's own name (never guessed).
 *
 * Claims carry entityKey "university:<id>"; the engine routes them to
 * writeProvenance with entityId = payload.universityId.
 */

function jsonLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      const stack: unknown[] = [parsed];
      while (stack.length && nodes.length < 50) {
        const cur = stack.pop();
        if (Array.isArray(cur)) stack.push(...cur);
        else if (cur && typeof cur === "object") {
          const obj = cur as Record<string, unknown>;
          nodes.push(obj);
          if (obj["@graph"]) stack.push(obj["@graph"]);
        }
      }
    } catch {
      // malformed block — skipped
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

function tagText(html: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i");
  return safeText(re.exec(html)?.[1] ?? "", 300);
}

function metaContent(html: string, key: string): string {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${esc}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0] ?? "";
  return safeText(/content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "", 300);
}

/** Attribute a page URL to a known university via registrable domain. */
async function universityForPage(url: string): Promise<{ id: string; slug: string; name: string } | null> {
  const pageDomain = domainOf(url);
  if (!pageDomain) return null;
  const stem = pageDomain.split(".")[0] ?? "";
  if (!stem || stem.length < 3) return null;
  const candidates = await db.university.findMany({
    where: { website: { contains: stem } },
    select: { id: true, slug: true, name: true, website: true },
    take: 20,
  });
  for (const c of candidates) {
    const site = normalizeUrl(c.website);
    if (site && sameRegistrableDomain(site, url)) return { id: c.id, slug: c.slug, name: c.name };
  }
  return null;
}

export const officialSiteAdapter: Adapter = {
  key: "official-site",
  describe(): string {
    return "Verification pass over published universities' own websites — identity via title/JSON-LD; plus scholarship/aid page extraction on their domains.";
  },

  async run(ctx: AdapterContext, job): Promise<AdapterOutput> {
    const metrics: Record<string, number> = {};

    // ——— "pages" stage ———
    if (String(job.payload.stage ?? "") === "pages" && typeof job.payload.url === "string") {
      return runPages(ctx, job.payload.url);
    }

    // Self-selecting batch mode: when the scheduler enqueues { batch: N }
    // without an explicit universityId, this job picks its own bounded work
    // (oldest-verified first, published universities only). Follow-up jobs
    // keep the walk resumable without unbounded in-job loops.
    let universityId = String(job.payload.universityId ?? "");
    if (!universityId) {
      const batch = Math.min(Math.max(Number(job.payload.batch) || 20, 1), 50);
      const candidates = await db.university.findMany({
        where: { website: { not: "" } },
        orderBy: [{ verifiedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
        take: batch,
        select: { id: true },
      });
      metrics.batch = candidates.length;
      if (!candidates.length) {
        return { records: [], claims: [], done: true, metrics };
      }
      // Verify only the FIRST candidate in this job and requeue the rest as a
      // follow-up — keeps per-job duration bounded under the worker budget.
      // (Lazy import: adapters/index → engine must not form a static cycle.)
      universityId = candidates[0].id;
      const rest = candidates.slice(1).map((c) => ({
        sourceKey: ctx.sourceKey,
        kind: "verify" as const,
        payload: { universityId: c.id },
        priority: 30,
      }));
      try {
        const { enqueueJobs } = await import("../engine");
        await enqueueJobs(null, rest);
      } catch (e) {
        ctx.log("warn", `official-site follow-up enqueue failed: ${String(e).slice(0, 120)}`);
      }
    }
    const uni = await db.university.findUnique({
      where: { id: universityId },
      select: { id: true, name: true, website: true },
    });
    if (!uni || !uni.website) {
      metrics.missing = 1;
      return { records: [], claims: [], done: true, metrics };
    }

    const homepage = normalizeUrl(uni.website) ?? uni.website;
    metrics.checked = 1;

    try {
      const res = await ctx.fetch(homepage, { accept: "text/html,application/xhtml+xml" });
      if (res.notModified) {
        metrics.notModified = 1;
        return { records: [], claims: [], done: true, metrics };
      }
      const claims: FieldClaim[] = [];
      const isHtml = /text\/html|application\/xhtml/i.test(res.contentType || "");
      if (!isHtml) {
        metrics.notHtml = 1;
        return { records: [], claims: [], done: true, metrics };
      }

      const title = tagText(res.body, "title");
      const ogSite = metaContent(res.body, "og:site_name");
      const normUni = normalizeName(uni.name);
      const normTitle = normalizeName(`${title} ${ogSite}`.trim());
      const identityOk =
        !!normUni &&
        (normTitle.includes(normUni) || (normTitle.length >= 4 && normUni.includes(normTitle)));

      const jsonLd = jsonLdNodes(res.body);
      const college = jsonLd.find((n) => /collegeoruniversity|university/.test(typeOf(n)));

      if (college) {
        const collegeName = safeText(String(college.name ?? ""), 200);
        const jsonldUrl = normalizeUrl(String(college.url ?? "")) ?? "";
        if (jsonldUrl) {
          claims.push({
            entityKey: `university:${universityId}`,
            entityType: "university",
            field: "website",
            value: homepage,
            rawValue: uni.website,
            sourceUrl: homepage,
            evidence: safeText(`"@type": "CollegeOrUniversity" ... "url": "${jsonldUrl}"`, 300),
            method: "jsonld",
            confidence: "high",
          });
        }
        if (collegeName) {
          claims.push({
            entityKey: `university:${universityId}`,
            entityType: "university",
            field: "name",
            value: collegeName,
            rawValue: collegeName,
            sourceUrl: homepage,
            evidence: safeText(`"@type": "CollegeOrUniversity" ... "name": "${collegeName}"`, 300),
            method: "jsonld",
            confidence: "high",
          });
        }
      }

      if (identityOk && title) {
        claims.push({
          entityKey: `university:${universityId}`,
          entityType: "university",
          field: "website",
          value: homepage,
          rawValue: uni.website,
          sourceUrl: homepage,
          evidence: safeText(`<title>${title}</title>`, 300),
          method: "html",
          confidence: "high",
        });
      }

      // de-duplicate website claims (jsonld + html may both fire)
      const seen = new Set<string>();
      const uniqueClaims = claims.filter((c) => {
        const k = `${c.field}:${c.method}:${c.value}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      if (uniqueClaims.length) metrics.verified = 1;
      else metrics.mismatch = 1;
      return { records: [], claims: uniqueClaims, done: true, metrics };
    } catch (e) {
      // Failure never mutates the university row — the website survives.
      if (e instanceof FetchError) {
        if (e.status === 404 || e.status === 410 || e.errorClass === "permanent") metrics.dead = 1;
        else if (e.status === 403 || e.status === 429 || e.errorClass === "policy") metrics.blocked = 1;
        else metrics.error = 1;
        ctx.log("warn", `official-site: ${uni.name} → ${e.errorClass}${e.status ? ` HTTP ${e.status}` : ""}`);
      } else {
        metrics.error = 1;
        ctx.log("warn", `official-site: ${uni.name} → ${(e as Error).message}`);
      }
      return { records: [], claims: [], done: true, metrics };
    }
  },
};

/** Extract scholarship records + programmes from one page of a known
 *  university's own site. Failures are honest metrics; nothing deletes data. */
async function runPages(ctx: AdapterContext, rawUrl: string): Promise<AdapterOutput> {
  const metrics: Record<string, number> = {};
  const url = normalizeUrl(rawUrl);
  if (!url) return { records: [], claims: [], done: true, metrics: { badUrl: 1 } };

  const uniMatch = await universityForPage(url);
  if (!uniMatch) {
    metrics.noUniversityMatch = 1;
    return { records: [], claims: [], done: true, metrics };
  }

  try {
    const res = await ctx.fetch(url, { accept: "text/html" });
    if (res.notModified) return { records: [], claims: [], done: true, metrics: { notModified: 1 } };
    const isHtml = /text\/html|application\/xhtml/i.test(res.contentType || "");
    if (!isHtml) return { records: [], claims: [], done: true, metrics: { notHtml: 1 } };

    const { record, claims } = extractScholarshipFromHtml(res.body, url, uniMatch.name, ctx.now);
    const programmes = extractProgrammesFromJsonLd(res.body, url, 12);
    metrics.pagesFetched = 1;
    metrics.scholarshipsExtracted = record ? 1 : 0;
    metrics.programmesExtracted = programmes.length;
    return {
      records: record ? [record] : [],
      claims,
      done: true,
      metrics,
      ...(programmes.length
        ? { programmes: [{ universitySlug: uniMatch.slug, programmes }] }
        : {}),
    };
  } catch (e) {
    if (e instanceof FetchError) {
      if (e.status === 404 || e.status === 410 || e.errorClass === "permanent") metrics.dead = 1;
      else if (e.status === 403 || e.status === 429 || e.errorClass === "policy") metrics.blocked = 1;
      else metrics.error = 1;
    } else metrics.error = 1;
    ctx.log("warn", `official-site pages: ${url.slice(0, 80)} → ${Object.keys(metrics).join(",")}`);
    return { records: [], claims: [], done: true, metrics };
  }
}
