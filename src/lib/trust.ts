/**
 * UniPath — Data Trust & Staleness Engine (Feature A).
 *
 * Faithful TypeScript port of the audit's reference implementation
 * (`unipath_features/trust_engine.py`, 28 passing tests), adapted to the
 * app's serialized-JSON column style.
 *
 * Design principles (unchanged from the reference):
 *  - Deterministic. No LLM. Every output is explainable and reproducible.
 *  - Never fabricates: it only *classifies* what already exists and marks
 *    genuinely unknown things as "unknown" — never upgrades unverified to
 *    verified, never invents a value.
 *  - Actionable: `reviewQueue()` ranks records worst-first so a small data
 *    team can fix what matters most first.
 */

// --- Tunable policy thresholds (config, not hardcoded business logic) --------
export const FRESH_DAYS = 180; // verified within 6 months  → "fresh"
export const AGING_DAYS = 365; // verified within 12 months → "aging"; beyond → "stale"
/** A tuition below this floor (fee-charging context) is flagged for review —
 * labelled "review", never asserted "wrong". */
export const INTL_TUITION_FLOOR_USD = 500;

export type TrustTier = "fresh" | "aging" | "stale" | "unknown";

export interface TrustInput {
  source?: string | null;
  verifiedAt?: string | Date | null;
  changeLog?: { date: string; summary: string; fields: string[] }[] | string | null;
  deadlines?: { intake: string; date: string; note?: string }[] | string | null;
  tuitionIntl?: number | null;
  currency?: string | null;
}

export interface TrustReport {
  tier: TrustTier;
  verifiedAt: string | null;
  ageDays: number | null;
  source: string | null;
  confidence: number; // 0..100, higher = more trustworthy
  warnings: string[];
  lastChange: string | null;
}

function daysSince(verifiedAt: TrustInput["verifiedAt"], now: Date): number | null {
  if (!verifiedAt) return null;
  const t = verifiedAt instanceof Date ? verifiedAt.getTime() : Date.parse(verifiedAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}

/** Classify record freshness. "unknown" when there is no verification date. */
export function freshnessTier(verifiedAt: TrustInput["verifiedAt"], now: Date): TrustTier {
  const d = daysSince(verifiedAt, now);
  if (d === null) return "unknown";
  if (d <= FRESH_DAYS) return "fresh";
  if (d <= AGING_DAYS) return "aging";
  return "stale";
}

function intakeYear(intake: string): number | null {
  const toks = (intake || "").trim().split(/\s+/);
  const last = toks[toks.length - 1] ?? "";
  return /^\d{4}$/.test(last) ? parseInt(last, 10) : null;
}

/**
 * Flag deadlines whose date year is AFTER the labelled intake year — a
 * deadline in 2027 for a "Fall 2026" intake is internally inconsistent (that
 * intake has already begun). We report it; we never silently "fix" it here.
 */
export function detectDeadlineIntakeConflicts(record: TrustInput): string[] {
  const deadlines = Array.isArray(record.deadlines)
    ? record.deadlines
    : typeof record.deadlines === "string"
      ? safeParse(record.deadlines, [])
      : [];
  const conflicts: string[] = [];
  for (const dl of deadlines) {
    const iy = intakeYear(dl?.intake ?? "");
    const date = dl?.date ?? "";
    if (!iy || !date || date.length < 4) continue;
    const dateYear = parseInt(date.slice(0, 4), 10);
    if (!Number.isFinite(dateYear)) continue;
    if (dateYear > iy) {
      conflicts.push(
        `Deadline ${date} falls after the '${dl.intake}' intake year (likely mislabelled; should be Fall ${dateYear}).`,
      );
    }
  }
  return conflicts;
}

/** A record with no source or no verification date cannot be trusted as fact. */
export function detectMissingProvenance(record: TrustInput): string[] {
  const missing: string[] = [];
  if (!record.source) missing.push("No source recorded — provenance unknown.");
  if (!record.verifiedAt) missing.push("Never verified (no verifiedAt) — treat all figures as unconfirmed.");
  return missing;
}

/** Heuristic plausibility screen (labelled "review", never asserted as wrong). */
export function detectTuitionAnomaly(record: TrustInput): string[] {
  const flags: string[] = [];
  const intl = record.tuitionIntl;
  const curr = (record.currency || "USD").toUpperCase();
  if (typeof intl === "number" && Number.isFinite(intl) && curr === "USD" && 0 < intl && intl < INTL_TUITION_FLOOR_USD) {
    flags.push(
      `International tuition $${intl.toLocaleString("en-US")}/yr is below the $${INTL_TUITION_FLOOR_USD} review floor — verify against the official fee schedule.`,
    );
  }
  return flags;
}

function safeParse<T>(raw: string, fallback: T): T {
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

/**
 * Produce an explainable TrustReport for one university/scholarship record.
 * Confidence: start at 100; − tier penalty (aging 15 / stale 40 / unknown 55);
 * − 20 if no source or never verified; − 10 per conflict/anomaly warning
 * (capped at 3); bounded [0,100].
 */
export function assessRecord(record: TrustInput, now: Date = new Date()): TrustReport {
  const verifiedAt = record.verifiedAt instanceof Date ? record.verifiedAt.toISOString() : record.verifiedAt ?? null;
  const tier = freshnessTier(record.verifiedAt, now);
  const age = daysSince(record.verifiedAt, now);

  const warnings: string[] = [];
  warnings.push(...detectMissingProvenance(record));
  warnings.push(...detectDeadlineIntakeConflicts(record));
  warnings.push(...detectTuitionAnomaly(record));
  if (tier === "stale") warnings.push(`Verification is ${age} days old (> ${AGING_DAYS}) — likely outdated.`);
  else if (tier === "aging") warnings.push(`Verification is ${age} days old — re-check before relying on it.`);
  else if (tier === "unknown") warnings.push("No verification date — freshness unknown.");

  let penalty = { fresh: 0, aging: 15, stale: 40, unknown: 55 }[tier];
  if (!record.source || !record.verifiedAt) penalty += 20;
  const detectorWarnings = warnings.filter((w) => w.includes("intake") || w.toLowerCase().includes("tuition")).length;
  penalty += 10 * Math.min(3, detectorWarnings);
  const confidence = Math.max(0, Math.min(100, 100 - penalty));

  const changeLog = Array.isArray(record.changeLog)
    ? record.changeLog
    : typeof record.changeLog === "string"
      ? safeParse<{ date: string }[]>(record.changeLog, [])
      : [];
  const lastEntry = changeLog[changeLog.length - 1];
  const lastChange = lastEntry && typeof lastEntry === "object" && "date" in lastEntry ? lastEntry.date : null;

  return {
    tier,
    verifiedAt: verifiedAt ?? null,
    ageDays: age,
    source: record.source ?? null,
    confidence,
    warnings,
    lastChange,
  };
}

/**
 * Rank records for human remediation: lowest confidence first, then most
 * warnings, then oldest verification. Never fabricates — unknown ages sort
 * last (as effectively "oldest possible").
 */
export function reviewQueue<T extends Partial<TrustInput> & { name?: string | null; slug?: string | null }>(records: T[], now: Date = new Date()) {
  const scored = records.map((r) => {
    const rep = assessRecord(r, now);
    return {
      name: r.name ?? null,
      slug: r.slug ?? null,
      confidence: rep.confidence,
      tier: rep.tier,
      warningCount: rep.warnings.length,
      ageDays: rep.ageDays ?? 10 ** 6,
      topWarning: rep.warnings[0] ?? "",
    };
  });
  scored.sort((a, b) => a.confidence - b.confidence || b.warningCount - a.warningCount || b.ageDays - a.ageDays);
  return scored;
}

/** Compact human label for badges, e.g. "Verified 5 months ago". */
export function freshnessLabel(report: TrustReport): string {
  if (report.tier === "unknown" || report.ageDays === null) return "Never verified";
  if (report.ageDays < 1) return "Verified today";
  if (report.ageDays < 31) return `Verified ${report.ageDays}d ago`;
  const months = Math.round(report.ageDays / 30.44);
  if (months < 12) return `Verified ${months} mo ago`;
  const years = (report.ageDays / 365.25).toFixed(1).replace(/\.0$/, "");
  return `Verified ${years} yr ago`;
}
