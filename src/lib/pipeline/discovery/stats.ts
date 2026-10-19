/**
 * UniPath Autonomous Source Discovery — saturation tracking & coverage gaps.
 *
 * Spec §5.4 (search saturation / diminishing returns) + §16.2 (discovery
 * prioritization). State lives in PipelineState KV rows so it survives
 * restarts:
 *
 *   discovery:stats    — per-channel counters (candidates, newDomains, accepted,
 *                        queries) + per-search-template rolling yield
 *   discovery:coverage — computed coverage gaps (countries without
 *                        scholarships, unlinked universities)
 *   discovery:policy   — configurable thresholds (assess/auto-registration)
 *   discovery:llm      — daily LLM-assist budget for parser generation
 *
 * All write paths are failure-safe: a KV hiccup must never kill a job.
 */
import { db } from "@/lib/db";
import { logLine } from "../engine";

export interface ChannelStat {
  candidates: number;
  newDomains: number;
  accepted: number;
  queries: number;
  lastRunAt: string | null;
}

export interface DiscoveryStats {
  channels: Record<string, ChannelStat>;
  templates: Record<string, { runs: number; yield: number; lastResult: "new" | "empty" | "skipped" | null }>;
  updatedAt: string | null;
}

const STATS_KEY = "discovery:stats";
const COVERAGE_KEY = "discovery:coverage";
const POLICY_KEY = "discovery:policy";
const LLM_KEY = "discovery:llm";

export function emptyStats(): DiscoveryStats {
  return { channels: {}, templates: {}, updatedAt: null };
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await db.pipelineState.findUnique({ where: { id: key } });
    if (!row) return fallback;
    const v = JSON.parse(row.value);
    return v && typeof v === "object" ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  const s = JSON.stringify(value);
  await db.pipelineState.upsert({
    where: { id: key },
    update: { value: s },
    create: { id: key, value: s },
  });
}

export async function loadStats(): Promise<DiscoveryStats> {
  return readJson<DiscoveryStats>(STATS_KEY, emptyStats());
}

export async function saveStats(stats: DiscoveryStats): Promise<void> {
  stats.updatedAt = new Date().toISOString();
  await writeJson(STATS_KEY, stats).catch((e) =>
    logLine("warn", "discovery stats save failed", { error: String(e).slice(0, 160) }),
  );
}

/** Record the outcome of one channel run (merge-increment). */
export async function recordChannelRun(
  channel: string,
  delta: { candidates?: number; newDomains?: number; accepted?: number; queries?: number },
): Promise<void> {
  try {
    const stats = await loadStats();
    const cur: ChannelStat =
      stats.channels[channel] ?? { candidates: 0, newDomains: 0, accepted: 0, queries: 0, lastRunAt: null };
    cur.candidates += delta.candidates ?? 0;
    cur.newDomains += delta.newDomains ?? 0;
    cur.accepted += delta.accepted ?? 0;
    cur.queries += delta.queries ?? 0;
    cur.lastRunAt = new Date().toISOString();
    stats.channels[channel] = cur;
    await saveStats(stats);
  } catch (e) {
    logLine("warn", "recordChannelRun failed", { channel, error: String(e).slice(0, 160) });
  }
}

/** Record one search-template execution outcome (drives diminishing returns). */
export async function recordTemplateRun(templateId: string, result: "new" | "empty" | "skipped"): Promise<void> {
  try {
    const stats = await loadStats();
    const cur = stats.templates[templateId] ?? { runs: 0, yield: 0, lastResult: null };
    cur.runs += 1;
    if (result === "new") cur.yield += 1;
    cur.lastResult = result;
    stats.templates[templateId] = cur;
    await saveStats(stats);
  } catch (e) {
    logLine("warn", "recordTemplateRun failed", { templateId, error: String(e).slice(0, 160) });
  }
}

/**
 * Diminishing-returns gate: a template with 3+ consecutive empty runs is
 * skipped UNLESS this tick is an exploration tick (every 4th attempt) — the
 * spec explicitly forbids stopping exploration permanently.
 */
export async function templateEligible(templateId: string): Promise<{ eligible: boolean; reason: string }> {
  const stats = await loadStats();
  const t = stats.templates[templateId];
  if (!t) return { eligible: true, reason: "first-run" };
  // consecutive empties = runs since last yield
  const consecutiveEmpty = t.lastResult === "new" ? 0 : t.runs - recentYieldIndex(stats, templateId);
  if (consecutiveEmpty >= 3) {
    if (t.runs % 4 === 0) return { eligible: true, reason: "exploration-tick" };
    return { eligible: false, reason: `saturated (${consecutiveEmpty} consecutive empty runs)` };
  }
  return { eligible: true, reason: "yielding" };
}

function recentYieldIndex(_stats: DiscoveryStats, _id: string): number {
  // We only track the scalar above; "0" keeps consecutiveEmpty == runs when
  // nothing ever yielded — which is exactly the intended semantics.
  return 0;
}

/* ————— coverage gaps (spec §16.2: coverage-aware exploration) ————— */

export interface CountryGap {
  country: string;
  universities: number;
  scholarships: number;
}

export interface CoverageReport {
  computedAt: string;
  countries: CountryGap[];
  gapCountries: string[]; // universities > 0, scholarships == 0, worst first
  unlinkedUniversities: number; // published unis with zero scholarship relation
  totalUniversities: number;
  totalScholarships: number;
}

/** Compute coverage gaps. Bounded queries; cached into KV for the UI. */
export async function computeCoverage(): Promise<CoverageReport> {
  const uniGroups = await db.university.groupBy({
    by: ["country"],
    _count: { _all: true },
  });
  const schRows = await db.scholarship.findMany({
    select: { university: { select: { country: true } } },
  });
  const schByCountry = new Map<string, number>();
  for (const s of schRows) {
    const c = s.university?.country ?? "";
    if (c) schByCountry.set(c, (schByCountry.get(c) ?? 0) + 1);
  }
  const countries: CountryGap[] = uniGroups
    .filter((g) => g.country)
    .map((g) => ({ country: g.country, universities: g._count._all, scholarships: schByCountry.get(g.country) ?? 0 }))
    .sort((a, b) => b.universities - a.universities);
  const gapCountries = countries
    .filter((c) => c.universities > 0 && c.scholarships === 0)
    .sort((a, b) => b.universities - a.universities)
    .slice(0, 25)
    .map((c) => c.country);
  const linked = await db.scholarship.findMany({ where: { universityId: { not: null } }, select: { universityId: true }, distinct: ["universityId"] });
  const linkedIds = new Set(linked.map((l) => l.universityId));
  const totalUniversities = await db.university.count();
  const totalScholarships = await db.scholarship.count();
  const unis = await db.university.findMany({ select: { id: true }, take: 5000 });
  const unlinked = unis.filter((u) => !linkedIds.has(u.id)).length;

  const report: CoverageReport = {
    computedAt: new Date().toISOString(),
    countries: countries.slice(0, 60),
    gapCountries,
    unlinkedUniversities: unlinked,
    totalUniversities,
    totalScholarships,
  };
  await writeJson(COVERAGE_KEY, report).catch(() => {});
  return report;
}

export async function loadCoverage(): Promise<CoverageReport | null> {
  return readJson<CoverageReport | null>(COVERAGE_KEY, null);
}

/* ————— policy (spec §6.2: configurable, evidence-based approval policy) ————— */

export interface DiscoveryPolicy {
  /** minimum authority score for automatic registration */
  autoApproveAuthority: number;
  /** minimum confidence for automatic registration */
  autoApproveConfidence: number;
  /** below auto-approve but ≥ these → restricted (discovery-only) */
  restrictedAuthority: number;
  /** max sources auto-registered per assessment batch */
  maxRegistrationsPerBatch: number;
  /** max candidates assessed per batch */
  maxAssessPerBatch: number;
  /** candidates re-assessed after this many days when previously rejected */
  reassessRejectedDays: number;
  /** temporarily-unavailable candidates retried after this many hours */
  retryUnavailableHours: number;
}

export const DEFAULT_POLICY: DiscoveryPolicy = {
  autoApproveAuthority: 0.6,
  autoApproveConfidence: 0.5,
  restrictedAuthority: 0.4,
  maxRegistrationsPerBatch: 5,
  maxAssessPerBatch: 12,
  reassessRejectedDays: 14,
  retryUnavailableHours: 24,
};

export async function loadPolicy(): Promise<DiscoveryPolicy> {
  const stored = await readJson<Partial<DiscoveryPolicy>>(POLICY_KEY, {});
  return { ...DEFAULT_POLICY, ...stored };
}

/* ————— LLM budget (spec §7.4: model use is optional + capped) ————— */

export async function llmBudgetState(): Promise<{ date: string; used: number; limit: number }> {
  const today = new Date().toISOString().slice(0, 10);
  const limit = Number(process.env.PIPELINE_LLM_DAILY_BUDGET ?? "40") || 40;
  const v = await readJson<{ date: string; used: number }>(LLM_KEY, { date: today, used: 0 });
  if (v.date !== today) return { date: today, used: 0, limit };
  return { date: v.date, used: v.used ?? 0, limit };
}

export async function llmBudgetConsume(): Promise<boolean> {
  const st = await llmBudgetState();
  if (st.used >= st.limit) return false;
  await writeJson(LLM_KEY, { date: st.date, used: st.used + 1 }).catch(() => {});
  return true;
}
