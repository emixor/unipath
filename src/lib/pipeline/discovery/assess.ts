/**
 * UniPath Autonomous Source Discovery — trust assessment + onboarding (§6).
 *
 * Every candidate gets an evidence-based authority classification and a
 * verdict from the configurable policy (stats.loadPolicy):
 *
 *   approve    — auto-registered as a PipelineSource + first crawl enqueued
 *   restricted — registered as discovery-only (enabled=false, documented)
 *   needs_review — ambiguous evidence; waits for an administrator
 *   rejected   — spam/irrelevant/unsafe; stored, reassessed only on material
 *                evidence change or after reassessRejectedDays
 *   blocked    — robots forbids automated access; never fetched again
 *   duplicate  — domain already covered by a registered source
 *   temporarily_unavailable — transient fetch failure; retried later
 *
 * Authority evidence (§6.1): official-suffix domains, JSON-LD identity types,
 * title/description content match, corroboration from the referring
 * registered source's tier, robots state, and university-ness of the site
 * name. No single signal is decisive; the verdict needs the configured score.
 */
import type { PrismaClient, DiscoveryCandidate } from "@prisma/client";
import { normalizeUrl, isSafeUrl, domainOf } from "../url-policy";
import { FetchError } from "../fetcher";
import { safeText } from "../normalize";
import { matchConcepts, scoreFromConcepts, SPAM_PATTERNS } from "./terminology";
import { isUniversityLike } from "../publish";
import { loadPolicy, recordChannelRun, type DiscoveryPolicy } from "./stats";
import type { FetchFn } from "./channels";

export type AuthorityClass =
  | "gov-authority"
  | "official-university"
  | "official-provider"
  | "intl-org"
  | "aggregator"
  | "other"
  | "unknown"
  | "untrusted";

export interface AuthoritySignal {
  signal: string;
  detail: string;
  weight: number;
}

export type Verdict =
  | "approve"
  | "restricted"
  | "needs_review"
  | "rejected"
  | "blocked"
  | "duplicate"
  | "temporarily_unavailable";

export interface AssessmentResult {
  verdict: Verdict;
  authorityScore: number;
  confidence: number;
  signals: AuthoritySignal[];
  category: "university" | "scholarship" | "provider" | "page";
  authority: AuthorityClass;
  reason: string;
  fetchOk: boolean;
  httpStatus?: number;
  robots?: string;
}

/* ————— domain suffix evidence ————— */

/** ccTLDs whose .ac/.edu/.gov second-level labels are government/academic controlled. */
const CONTROLLED_SUFFIX_HINTS = [
  ".edu", ".gov", ".ac.uk", ".edu.au", ".gov.au", ".go.jp", ".gov.uk",
  ".gc.ca", ".edu.sg", ".gov.sg", ".gob.es", ".gob.mx", ".govt.nz",
  ".edu.hk", ".gov.hk", ".ac.jp", ".ac.kr", ".go.kr", ".edu.cn", ".gov.cn",
  ".ac.in", ".gov.in", ".edu.my", ".gov.my", ".ac.th", ".go.th", ".edu.tr",
  ".gov.tr", ".ac.za", ".gov.za", ".edu.br", ".gov.br", ".gouv.fr",
  ".edu.sa", ".gov.sa", ".ac.id", ".go.id", ".edu.ng", ".gov.ng",
  ".edu.pk", ".gov.pk", ".edu.eg", ".gov.eg", ".edu.ph", ".gov.ph",
];

export function officialSuffixSignal(hostname: string): AuthoritySignal | null {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  // exact gTLD edu/gov
  if (/\.(edu|gov)$/.test(host)) {
    return { signal: "official-suffix", detail: `controlled ${host.split(".").slice(-1)[0]} gTLD`, weight: 0.35 };
  }
  // country-controlled second-level labels (.ac.uk, .go.jp, .edu.cn, …):
  // the registry entry itself encodes which SLDs are controlled, so the host
  // merely has to END with the dotted suffix.
  for (const suf of CONTROLLED_SUFFIX_HINTS) {
    if (suf === ".edu" || suf === ".gov") continue; // handled above
    if (host.endsWith(suf)) {
      return { signal: "official-suffix", detail: `${suf} (country-controlled)`, weight: 0.35 };
    }
  }
  // .ac.<cc> and .edu.<cc> patterns not in the explicit list — weaker signal
  const m = /\.(ac|edu|gov)\.([a-z]{2})$/.exec(host);
  if (m) {
    return { signal: "official-suffix-weak", detail: `.${m[1]}.${m[2]} pattern`, weight: 0.15 };
  }
  return null;
}

export function isIntlOrgHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  const INTL = ["un.org", "unesco.org", "europa.eu", "worldbank.org", "oecd.org", "who.int", "imf.org", "britishcouncil.org", "daad.de", "campusfrance.org", "fulbrightonline.org", "chevening.org", "rhodeshouse.ox.ac.uk", "daad.ru"];
  return INTL.some((d) => host === d || host.endsWith(`.${d}`));
}

/* ————— fetch + identity extraction ————— */

function titleOf(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  return m ? safeText(m[1], 300) : "";
}

function metaDescOf(html: string): string {
  const m = /<meta[^>]+name\s*=\s*["']description["'][^>]*>/i.exec(html);
  const tag = m?.[0] ?? "";
  return safeText(/content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "", 300);
}

function jsonLdTypesOf(html: string): string[] {
  const types: string[] = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && types.length < 10) {
    try {
      const parsed: unknown = JSON.parse(m[1].trim());
      walkTypes(parsed, types, 0);
    } catch {
      /* malformed — skipped */
    }
  }
  return types;
}

function walkTypes(node: unknown, out: string[], depth: number): void {
  if (depth > 4 || out.length >= 10) return;
  if (Array.isArray(node)) {
    for (const n of node) walkTypes(n, out, depth + 1);
    return;
  }
  if (node && typeof node === "object") {
    const t = (node as Record<string, unknown>)["@type"];
    if (typeof t === "string") out.push(t.toLowerCase());
    else if (Array.isArray(t)) out.push(...t.map((x) => String(x).toLowerCase()));
    const graph = (node as Record<string, unknown>)["@graph"];
    if (graph) walkTypes(graph, out, depth + 1);
  }
}

/* ————— the assessor ————— */

export interface AssessDeps {
  db: PrismaClient;
  fetch: FetchFn;
  now: Date;
  policy?: DiscoveryPolicy;
}

export async function assessCandidate(cand: DiscoveryCandidate, deps: AssessDeps): Promise<AssessmentResult> {
  const policy = deps.policy ?? (await loadPolicy());
  const url = normalizeUrl(cand.url) ?? cand.url;
  const signals: AuthoritySignal[] = [];

  // 0. safety pre-check
  const safety = isSafeUrl(url);
  if (!safety.ok) {
    return verdict(reject(safety.reason ?? "unsafe URL"), "page", "unknown", signals, 0, false);
  }
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  const domain = domainOf(url);

  // 1. spam deny-list (content unknown yet — URL + stored keywords only)
  if (SPAM_PATTERNS.some((re) => re.test(`${url} ${cand.keywords}`))) {
    return verdict(reject("spam-pattern URL"), "page", "untrusted", signals, 0, false);
  }

  // 2. registered-source overlap → duplicate
  const registered = await deps.db.pipelineSource.findFirst({ where: { domain }, select: { key: true } });
  if (registered) {
    return {
      verdict: "duplicate",
      authorityScore: 0,
      confidence: 0.9,
      signals: [{ signal: "duplicate-domain", detail: `domain covered by ${registered.key}`, weight: 0 }],
      category: classifyCategory(cand.category),
      authority: "unknown",
      reason: `domain already registered (${registered.key})`,
      fetchOk: false,
    };
  }

  // 3. official-suffix evidence
  const suf = officialSuffixSignal(host);
  if (suf) signals.push(suf);

  // 4. corroboration from the referring registered source
  if (cand.originTier >= 1 && cand.originSourceKey) {
    signals.push({
      signal: "referral",
      detail: `linked from registered ${cand.originTier === 1 ? "tier-1" : "tier-" + cand.originTier} source ${cand.originSourceKey}`,
      weight: cand.originTier === 1 ? 0.25 : 0.12,
    });
  }

  // 5. directory-catalogue origin (curated, but still fetched + verified below)
  if (cand.origin === "directory") {
    signals.push({ signal: "curated-directory", detail: "present in the curated official-agency catalogue", weight: 0.15 });
  }

  // 6. fetch homepage (bounded). The polite fetcher enforces robots itself:
  //    a policy-class FetchError IS the robots-blocked verdict — no bypass.
  let html = "";
  let fetchOk = false;
  let httpStatus: number | undefined;
  let robotsState = "unchecked";
  try {
    const res = await deps.fetch(url, { accept: "text/html" });
    html = res.body;
    httpStatus = res.status;
    fetchOk = res.status >= 200 && res.status < 300 && res.body.length > 100;
  } catch (e) {
    fetchOk = false;
    if (e instanceof FetchError) {
      httpStatus = e.status;
      if (e.errorClass === "policy") robotsState = "blocked";
    }
  }

  if (robotsState === "blocked") {
    return {
      verdict: "blocked",
      authorityScore: signals.reduce((a, s) => a + s.weight, 0),
      confidence: 0.9,
      signals,
      category: classifyCategory(cand.category),
      authority: "unknown",
      reason: "robots.txt disallows automated access (policy FetchError)",
      fetchOk: false,
      httpStatus,
      robots: "blocked",
    };
  }

  if (!fetchOk) {
    return {
      verdict: "temporarily_unavailable",
      authorityScore: signals.reduce((a, s) => a + s.weight, 0),
      confidence: 0.2,
      signals,
      category: classifyCategory(cand.category),
      authority: "unknown",
      reason: httpStatus ? `HTTP ${httpStatus}` : "fetch failed",
      fetchOk: false,
      httpStatus,
    };
  }

  // 7. content evidence
  const title = titleOf(html);
  const desc = metaDescOf(html);
  const types = jsonLdTypesOf(html);
  const hay = `${title} ${desc}`.toLowerCase();

  if (types.some((t) => /collegeoruniversity|educationalorganization|highschool|university/.test(t))) {
    signals.push({ signal: "jsonld-identity", detail: `JSON-LD @type: ${types.filter((t) => /educat|univers|college/.test(t)).join(", ")}`, weight: 0.3 });
  }
  if (types.some((t) => /governmentorganization|governmentalorganization/.test(t))) {
    signals.push({ signal: "jsonld-gov", detail: "JSON-LD GovernmentOrganization", weight: 0.3 });
  }
  if (isUniversityLike(title)) {
    signals.push({ signal: "university-name", detail: `title reads as an institution: "${title.slice(0, 80)}"`, weight: 0.25 });
  }
  if (isIntlOrgHost(host)) {
    signals.push({ signal: "intl-org", detail: "recognized international organization domain", weight: 0.3 });
  }
  const concepts = matchConcepts(hay);
  const contentScore = scoreFromConcepts(concepts.map((c) => c.concept));
  if (contentScore >= 0.3) {
    signals.push({ signal: "content-relevance", detail: `page content matches funding concepts (${concepts.slice(0, 3).map((c) => c.concept).join(", ")})`, weight: 0.15 });
  }
  // JS-only shells: minimal text + no identity signals
  const textLen = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().length;
  if (textLen < 400 && signals.length === 0) {
    signals.push({ signal: "thin-content", detail: `rendered text ${textLen} chars, no identity signals — likely JS shell`, weight: -0.2 });
  }
  if (cand.origin === "search" && contentScore === 0 && !suf) {
    signals.push({ signal: "weak-search-origin", detail: "search-sourced with no content corroboration", weight: -0.15 });
  }

  // 8. score + verdict per policy
  const raw = signals.reduce((a, s) => a + s.weight, 0);
  const authorityScore = Math.max(0, Math.min(1, Math.round(raw * 100) / 100));
  const category = classifyCategory(cand.category);
  const authority = classifyAuthority(host, category, types, suf !== null);
  const confidence = Math.min(1, (fetchOk ? 0.3 : 0) + signals.length * 0.12);

  if (authorityScore >= policy.autoApproveAuthority && confidence >= policy.autoApproveConfidence) {
    return verdict(
      { verdict: "approve", authorityScore, confidence, reason: `authority ${authorityScore} ≥ ${policy.autoApproveAuthority} with ${signals.length} signals` },
      category, authority, signals, authorityScore, fetchOk,
    );
  }
  if (authorityScore >= policy.restrictedAuthority) {
    return verdict(
      { verdict: "restricted", authorityScore, confidence, reason: `relevant but authority ${authorityScore} < ${policy.autoApproveAuthority} — discovery-only` },
      category, authority, signals, authorityScore, fetchOk,
    );
  }
  return verdict(
    { verdict: "needs_review", authorityScore, confidence, reason: `authority ${authorityScore} in review band` },
    category, authority, signals, authorityScore, fetchOk,
  );
}

function classifyCategory(c: string): "university" | "scholarship" | "provider" | "page" {
  if (c === "university" || c === "scholarship" || c === "provider") return c;
  return "page";
}

function classifyAuthority(host: string, category: string, types: string[], officialSuffix: boolean): AuthorityClass {
  if (isIntlOrgHost(host)) return "intl-org";
  if (types.some((t) => /governmentorganization|governmentalorganization/.test(t))) return "gov-authority";
  if (officialSuffix && category === "scholarship") return "gov-authority";
  if (category === "university" || types.some((t) => /collegeoruniversity/.test(t))) return "official-university";
  if (officialSuffix) return "gov-authority";
  if (category === "scholarship" || category === "provider") return "official-provider";
  return "unknown";
}

function reject(reason: string): { verdict: Verdict; authorityScore: number; confidence: number; reason: string } {
  return { verdict: "rejected", authorityScore: 0, confidence: 0.9, reason };
}

function verdict(
  base: { verdict: Verdict; authorityScore: number; confidence: number; reason: string },
  category: "university" | "scholarship" | "provider" | "page",
  authority: AuthorityClass,
  signals: AuthoritySignal[],
  score: number,
  fetchOk: boolean,
): AssessmentResult {
  return {
    verdict: base.verdict,
    authorityScore: Math.round(base.authorityScore * 100) / 100,
    confidence: Math.round(base.confidence * 100) / 100,
    signals,
    category,
    authority,
    reason: base.reason,
    fetchOk,
  };
}

/* ————— auto-registration (spec §6.2, §6.4) ————— */

function slugForSource(domain: string): string {
  return domain.replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

/**
 * Register an approved candidate as a PipelineSource (no redeploy needed —
 * existing generic adapters handle it) and enqueue its first discovery job.
 * Idempotent on source key.
 */
export async function registerApprovedSource(
  cand: DiscoveryCandidate,
  result: AssessmentResult,
  deps: AssessDeps,
): Promise<{ sourceKey: string; created: boolean } | { error: string }> {
  const url = normalizeUrl(cand.url);
  if (!url || !isSafeUrl(url).ok) return { error: "unsafe url" };
  const domain = domainOf(url);
  const key = `auto.${slugForSource(domain)}`;

  const existing = await deps.db.pipelineSource.findUnique({ where: { key } });
  if (existing) return { sourceKey: existing.key, created: false };

  // adapter selection (spec §7.1): university sites get the identity-verify
  // adapter; funding portals get the generic scholarship portal adapter.
  const adapter =
    result.category === "university"
      ? "official-site"
      : "portal";
  const tier: 1 | 2 = result.authority === "gov-authority" || result.authority === "official-university" || result.authority === "intl-org" ? 1 : 2;

  const src = await deps.db.pipelineSource.create({
    data: {
      key,
      name: safeText(titleFromCandidate(cand, result), 120) || domain,
      domain,
      tier,
      adapter,
      country: cand.country ?? "",
      entryUrl: url,
      license: "site-terms",
      robotsState: "unchecked",
      rateMs: 3000,
      notes: JSON.stringify({
        auto: true,
        origin: cand.origin,
        originUrl: cand.originUrl,
        authority: result.authority,
        signals: result.signals.slice(0, 6),
        verdict: result.reason,
        registeredAt: deps.now.toISOString(),
      }),
      enabled: true,
      priority: tier === 1 ? 45 : 60,
      authority: result.authority,
      discoveryOrigin: cand.origin,
      allowedDomains: JSON.stringify([domain]),
    },
  });

  // first crawl — the normal engine path takes over from here
  await deps.db.crawlJob.create({
    data: {
      sourceId: src.id,
      kind: "discover",
      url: src.entryUrl,
      payload: JSON.stringify(adapter === "official-site" ? { batch: 10 } : { stage: "scan" }),
      entityHint: adapter === "official-site" ? "university" : "scholarship",
      priority: src.priority,
    },
  });
  return { sourceKey: key, created: true };
}

function titleFromCandidate(cand: DiscoveryCandidate, result: AssessmentResult): string {
  // the fetch-verified title lives in the assessment notes only if we stored
  // it — use the domain + category as the honest default
  void result;
  return `${cand.category === "university" ? "University" : cand.category === "scholarship" ? "Scholarship portal" : "Site"} — ${cand.domain}`;
}

/** Run one assessment batch: pick due candidates, assess, act, update stats. */
export async function assessBatch(
  deps: AssessDeps & { log: (level: "info" | "warn" | "error", msg: string) => void },
): Promise<{ assessed: number; approved: number; registered: number; rejected: number; needsReview: number; duplicate: number; unavailable: number; notes: string[] }> {
  const policy = deps.policy ?? (await loadPolicy());
  const out = { assessed: 0, approved: 0, registered: 0, rejected: 0, needsReview: 0, duplicate: 0, unavailable: 0, notes: [] as string[] };
  let registrations = policy.maxRegistrationsPerBatch;

  const due = await deps.db.discoveryCandidate.findMany({
    where: {
      status: { in: ["discovered", "queued", "approved", "temporarily_unavailable", "needs_review"] },
      OR: [{ reassessAt: null }, { reassessAt: { lte: deps.now } }],
    },
    orderBy: [{ status: "asc" }, { reassessAt: "asc" }],
    take: policy.maxAssessPerBatch,
  });

  for (const cand of due) {
    const t0 = Date.now();
    let result: AssessmentResult;
    try {
      result = await assessCandidate(cand, { ...deps, policy });
    } catch (e) {
      await deps.db.discoveryCandidate.update({
        where: { id: cand.id },
        data: {
          status: "needs_review",
          lastError: String(e).slice(0, 300),
          attempts: { increment: 1 },
          reassessAt: new Date(deps.now.getTime() + policy.retryUnavailableHours * 3_600_000),
        },
      }).catch(() => {});
      out.notes.push(`assess crashed for ${cand.url.slice(0, 60)}: ${String(e).slice(0, 100)}`);
      continue;
    }

    out.assessed += 1;
    const nowStatus =
      result.verdict === "approve" && registrations > 0 ? "registered"
      : result.verdict === "approve" ? "approved"
      : result.verdict;
    let registeredKey = "";
    if (result.verdict === "approve") {
      out.approved += 1;
      if (registrations > 0) {
        const reg = await registerApprovedSource(cand, result, deps);
        if ("sourceKey" in reg) {
          registrations -= 1;
          out.registered += 1;
          registeredKey = reg.created ? reg.sourceKey : reg.sourceKey;
          if (reg.created) out.notes.push(`auto-registered ${reg.sourceKey} (${result.authority}, score ${result.authorityScore})`);
        } else {
          out.notes.push(`registration failed for ${cand.domain}: ${reg.error}`);
        }
      }
    } else if (result.verdict === "rejected") out.rejected += 1;
    else if (result.verdict === "needs_review" || result.verdict === "restricted") out.needsReview += 1;
    else if (result.verdict === "duplicate") out.duplicate += 1;
    else if (result.verdict === "temporarily_unavailable") out.unavailable += 1;

    const errorHistory = parseHistory(cand.errorHistory);
    if (!result.fetchOk && result.verdict !== "duplicate") {
      errorHistory.push({ t: deps.now.toISOString(), class: result.verdict, msg: result.reason.slice(0, 200) });
      if (errorHistory.length > 10) errorHistory.shift();
    }

    const reassessAt =
      result.verdict === "rejected" ? new Date(deps.now.getTime() + policy.reassessRejectedDays * 86_400_000)
      : result.verdict === "temporarily_unavailable" ? new Date(deps.now.getTime() + policy.retryUnavailableHours * 3_600_000)
      : result.verdict === "needs_review" || result.verdict === "restricted" ? new Date(deps.now.getTime() + 7 * 86_400_000)
      : result.verdict === "approve" && registrations <= 0 ? new Date(deps.now.getTime() + 6 * 3_600_000) // budget exhausted → soon
      : null;

    try {
      await deps.db.discoveryCandidate.update({
        where: { id: cand.id },
        data: {
          status: nowStatus,
          registeredSourceKey: registeredKey,
          authorityScore: result.authorityScore,
          confidence: result.confidence,
          authoritySignals: JSON.stringify(result.signals.slice(0, 12)),
          assessment: JSON.stringify({
            verdict: result.verdict,
            authority: result.authority,
            reason: result.reason,
            httpStatus: result.httpStatus ?? null,
            assessedAt: deps.now.toISOString(),
          }),
          entityHint: result.category === "page" ? cand.entityHint : result.category,
          lastResult: result.reason.slice(0, 300),
          lastError: result.verdict === "temporarily_unavailable" ? result.reason.slice(0, 300) : "",
          errorHistory: JSON.stringify(errorHistory),
          attempts: cand.attempts + 1,
          costMs: cand.costMs + (Date.now() - t0),
          reassessAt,
          updatedAt: deps.now,
        },
      });
    } catch (e) {
      deps.log("warn", `candidate update failed: ${String(e).slice(0, 120)}`);
    }

    // channel yield stats (acceptance rate feeds saturation)
    await recordChannelRun(cand.origin, {
      candidates: 0,
      newDomains: 0,
      accepted: result.verdict === "approve" ? 1 : 0,
    }).catch(() => {});
  }

  return out;
}

function parseHistory(raw: string): { t: string; class: string; msg: string }[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.slice(-10) : [];
  } catch {
    return [];
  }
}
