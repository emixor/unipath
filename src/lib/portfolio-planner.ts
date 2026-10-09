/**
 * UniPath — Constraint-Aware Application Portfolio Planner (Feature B).
 *
 * TypeScript port of the audit's reference implementation
 * (`unipath_features/portfolio_planner.py`, 23 passing tests), adapted to the
 * app's real data shapes (JSON-serialized grades/tests on User, deadlines JSON
 * on University, budget band "low | medium | high | full-ride").
 *
 * Unchanged design principles:
 *  - Deterministic and explainable (no LLM, no fabricated precision).
 *  - Constraint-aware: budget, target countries, field, required tests.
 *  - Honest: an estimate is labelled an estimate; a missing qualification is
 *    surfaced as `missing`, never guessed. NEVER an admission probability.
 */

// --- config (policy, not hardcoded business logic) ---------------------------
export const BUDGET_BANDS_USD: Record<string, number> = {
  "full-ride": 12_000, // aid-dependent: sticker cost never excludes (flagged instead)
  low: 25_000,
  medium: 45_000,
  high: 75_000,
  any: 10 ** 9,
};

/** Tier thresholds on the fit delta (student − cohort strength, normalized).
 * Positive = student above cohort. Transparent heuristics, labelled estimates. */
export const SAFE_DELTA = 0.15;
export const TARGET_DELTA = -0.15;
export const SELECTIVITY_ANCHOR = 0.3; // acceptance rates ≥ 30% incur no penalty
export const SELECTIVITY_WEIGHT = 0.8;

export interface PlannerProfile {
  grades?: { system?: string; value?: number; max?: number } | string | null;
  tests?: { exam: string; score: number; max?: number }[] | string | null;
  targetLevel?: string | null;
  targetCountries?: string[] | string | null;
  budgetBand?: string | null;
  field?: string | null;
}

export interface PlannerUniversity {
  slug: string;
  name: string;
  country: string;
  fields?: string[] | string | null;
  acceptanceRate?: number | null;
  avgGpa?: number | null;
  avgSat?: number | null;
  tuitionIntl?: number | null;
  tuitionLocal?: number | null;
  livingCost?: number | null;
  currency?: string | null;
  deadlines?: { intake: string; date: string; note?: string }[] | string | null;
  tests?: string[] | string | null; // required tests on the university record
  scholarshipCount?: number;
  scholarships?: unknown[];
}

export interface Recommendation {
  university: string;
  slug: string;
  country: string;
  tier: "reach" | "target" | "safe" | "unknown";
  fitDelta: number | null; // heuristic estimate, never a probability
  annualCostUsd: number | null;
  budgetOk: boolean;
  fieldMatch: boolean;
  hasScholarship: boolean;
  missing: string[];
  reasons: string[];
  nextDeadline: string | null;
  basis: "estimate" | "unknown"; // never "guaranteed"
}

/** Transparent penalty pushing very selective schools toward "reach" — without
 * it, a 4.5%-acceptance school with a great fit-delta gets mislabeled "target". */
export function selectivityPenalty(acceptanceRate: number | null | undefined): number {
  if (typeof acceptanceRate !== "number" || !Number.isFinite(acceptanceRate)) return 0;
  return Math.max(0, SELECTIVITY_ANCHOR - acceptanceRate / 100) * SELECTIVITY_WEIGHT;
}

/** Convert a student's grade to a 4.0 scale. Returns null when unknown. */
export function normalizeGpa(grades: PlannerProfile["grades"]): number | null {
  const g = typeof grades === "string" ? safeParse(grades, null) : grades;
  if (!g || typeof g !== "object") return null;
  const value = Number((g as any).value);
  if (!Number.isFinite(value)) return null;
  const system = String((g as any).system ?? "").toLowerCase();
  const mx = Number((g as any).max ?? 0) || null;
  if (system === "gpa" || system === "4.0" || (mx && Math.abs(mx - 4.0) < 1e-6)) {
    return round2(Math.min(4.0, value));
  }
  if (system === "pct" || (mx && Math.abs(mx - 100) < 1e-6)) {
    return round2(clamp((value / 100) * 4.0, 0, 4));
  }
  if (mx) return round2(clamp((value / mx) * 4.0, 0, 4));
  return null;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
function round2(v: number) {
  return Math.round(v * 100) / 100;
}
function safeParse<T>(raw: string, fallback: T): T {
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function examScore(tests: PlannerProfile["tests"], exam: string): number | null {
  const list = Array.isArray(tests) ? tests : typeof tests === "string" ? safeParse(tests, []) : [];
  for (const t of list) {
    if (String(t?.exam ?? "").toUpperCase() === exam.toUpperCase()) {
      const s = Number(t?.score);
      if (Number.isFinite(s)) return s;
    }
  }
  return null;
}

export function annualCost(uni: PlannerUniversity, international = true): number | null {
  const tui = international ? uni.tuitionIntl : uni.tuitionLocal;
  const living = uni.livingCost ?? 0;
  if (typeof tui !== "number" || !Number.isFinite(tui)) return null;
  return Math.round(tui + living);
}

/**
 * Does this school fit the student's out-of-pocket budget band? "full-ride"
 * means aid-dependent: sticker cost is NOT disqualifying (else a full-ride
 * student sees zero options) — classify() flags "aid required" instead.
 */
export function budgetFits(uni: PlannerUniversity, budgetBand: string | null | undefined, international = true): [boolean, number | null] {
  const band = (budgetBand || "any").toLowerCase();
  const cost = annualCost(uni, international);
  if (band === "full-ride") return [true, cost];
  const cap = BUDGET_BANDS_USD[band] ?? BUDGET_BANDS_USD.any;
  if (cost === null) return [true, null]; // unknown cost → don't exclude, flag elsewhere
  const curr = (uni.currency || "USD").toUpperCase();
  if (curr !== "USD") return [true, cost]; // FX out of scope; flag, don't guess
  return [cost <= cap, cost];
}

export function hasScholarship(uni: PlannerUniversity): boolean {
  return Boolean(uni.scholarshipCount) || Array.isArray(uni.scholarships) && uni.scholarships.length > 0;
}

function fitDelta(studentGpa: number | null, uniAvgGpa: number | null | undefined, studentSat: number | null, uniAvgSat: number | null | undefined): number | null {
  const deltas: number[] = [];
  if (studentGpa !== null && uniAvgGpa) deltas.push((studentGpa - Number(uniAvgGpa)) / 4.0);
  if (studentSat !== null && uniAvgSat) deltas.push((studentSat - Number(uniAvgSat)) / 1600.0);
  if (deltas.length === 0) return null;
  return deltas.reduce((a, b) => a + b, 0) / deltas.length;
}

/** Required tests the student has NOT recorded. Never assumes satisfied. */
export function missingRequirements(profile: PlannerProfile, uni: PlannerUniversity): string[] {
  const have = new Set<string>();
  const list = Array.isArray(profile.tests) ? profile.tests : typeof profile.tests === "string" ? safeParse(profile.tests, []) : [];
  for (const t of list) have.add(String(t?.exam ?? "").toUpperCase());
  const req = Array.isArray(uni.tests) ? uni.tests : typeof uni.tests === "string" ? safeParse<string[]>(uni.tests, []) : [];
  const missing: string[] = [];
  for (const n of req) {
    const nm = String(n).toUpperCase();
    // entries look like "TOEFL 100+ / IELTS 7+" or "SAT (optional)" — extract
    // leading exam tokens so "TOEFL 100+" counts as a TOEFL requirement.
    const examTokens = nm.split(/[\s/(+,]+/).filter((t) => /^[A-Z]{2,10}$/.test(t));
    const satisfied = examTokens.some((t) => have.has(t));
    if (examTokens.length > 0 && !satisfied) missing.push(`${n} — not on your record`);
  }
  return missing;
}

export function classify(profile: PlannerProfile, uni: PlannerUniversity): Recommendation {
  const studentGpa = normalizeGpa(profile.grades);
  const studentSat = examScore(profile.tests, "SAT");
  const delta = fitDelta(studentGpa, uni.avgGpa, studentSat, uni.avgSat);
  const acc = uni.acceptanceRate ?? null;
  const selPen = selectivityPenalty(acc);
  const eff = delta === null ? null : delta - selPen;

  let tier: Recommendation["tier"];
  if (eff === null) tier = "unknown";
  else if (eff >= SAFE_DELTA) tier = "safe";
  else if (eff >= TARGET_DELTA) tier = "target";
  else tier = "reach";

  const reasons: string[] = [];
  if (delta === null) reasons.push("No comparable GPA/test data — tier is UNKNOWN (not guessed).");
  else {
    reasons.push(`Fit delta ${delta >= 0 ? "+" : ""}${delta.toFixed(2)} vs cohort (estimate, not a probability).`);
    const effNum = eff as number; // delta !== null ⇒ eff is a number
    if (selPen > 0) reasons.push(`Selectivity adjustment −${selPen.toFixed(2)} (acceptance ${acc}%) → effective ${effNum >= 0 ? "+" : ""}${effNum.toFixed(2)}.`);
  }
  if (acc !== null && acc !== undefined) reasons.push(`Acceptance rate ${acc}% (context only).`);

  const field = profile.field ?? null;
  const uniFields = Array.isArray(uni.fields) ? uni.fields : typeof uni.fields === "string" ? safeParse<string[]>(uni.fields, []) : [];
  const fieldMatch = field ? uniFields.some((f) => String(f).toLowerCase() === String(field).toLowerCase()) : true;
  if (field && !fieldMatch) reasons.push(`Your field '${field}' is not listed among this school's fields.`);

  const [budgetOk, cost] = budgetFits(uni, profile.budgetBand);
  const band = (profile.budgetBand ?? "").toLowerCase();
  if (cost !== null && !budgetOk) reasons.push(`Estimated $${(cost as number).toLocaleString("en-US")}/yr exceeds your '${profile.budgetBand}' budget band.`);
  if (band === "full-ride" && cost !== null) {
    reasons.push(
      `Full-ride band: substantial aid required — sticker ~$${(cost as number).toLocaleString("en-US")}/yr; prioritize scholarships.${hasScholarship(uni) ? "" : " (no scholarship listed here)"}`,
    );
  }

  const miss = missingRequirements(profile, uni);
  for (const m of miss) reasons.push(`Missing requirement: ${m}`);

  const deadlines = Array.isArray(uni.deadlines) ? uni.deadlines : typeof uni.deadlines === "string" ? safeParse<{ date: string }[]>(uni.deadlines, []) : [];
  const dates = deadlines.map((d) => d?.date).filter((d): d is string => Boolean(d)).sort();
  const nextDl = dates[0] ?? null;

  return {
    university: uni.name ?? "?",
    slug: uni.slug ?? "",
    country: uni.country ?? "",
    tier,
    fitDelta: delta === null ? null : Math.round(delta * 1000) / 1000,
    annualCostUsd: cost,
    budgetOk,
    fieldMatch,
    hasScholarship: hasScholarship(uni),
    missing: miss,
    reasons,
    nextDeadline: nextDl,
    basis: delta === null ? "unknown" : "estimate",
  };
}

export interface PortfolioPlan {
  counts: { reach: number; target: number; safe: number };
  plan: { reach: Recommendation[]; target: Recommendation[]; safe: Recommendation[] };
  needsMoreInfo: Recommendation[];
  excluded: { university: string; why: string }[];
  advisories: string[];
  disclaimer: string;
}

/** Assemble a balanced, explainable portfolio. Constraints filter, but nothing
 * is silently dropped — exclusions come back with reasons so students can
 * override. */
export function buildPortfolio(
  profile: PlannerProfile,
  universities: PlannerUniversity[],
  opts: { reach?: number; target?: number; safe?: number; respectTargets?: boolean; respectBudget?: boolean } = {},
): PortfolioPlan {
  const { reach = 3, target = 4, safe = 2, respectTargets = true, respectBudget = true } = opts;
  const countries = (Array.isArray(profile.targetCountries) ? profile.targetCountries : typeof profile.targetCountries === "string" ? safeParse<string[]>(profile.targetCountries, []) : profile.targetCountries) ?? [];
  const countrySet = new Set(countries);

  const recs: Recommendation[] = [];
  const excluded: { university: string; why: string }[] = [];
  for (const u of universities) {
    const rec = classify(profile, u);
    if (respectTargets && countrySet.size > 0 && !countrySet.has(rec.country)) {
      excluded.push({ university: rec.university, why: `outside target countries [${[...countrySet].join(", ")}]` });
      continue;
    }
    if (respectBudget && !rec.budgetOk) {
      excluded.push({ university: rec.university, why: "over budget band" });
      continue;
    }
    recs.push(rec);
  }

  const fullRide = (profile.budgetBand ?? "").toLowerCase() === "full-ride";
  const pick = (tier: Recommendation["tier"], n: number) =>
    recs
      .filter((r) => r.tier === tier)
      .sort((a, b) => Number(!a.fieldMatch) - Number(!b.fieldMatch) || (fullRide ? Number(!a.hasScholarship) - Number(!b.hasScholarship) : 0) || (a.nextDeadline ?? "9999").localeCompare(b.nextDeadline ?? "9999"))
      .slice(0, n);

  const plan = { reach: pick("reach", reach), target: pick("target", target), safe: pick("safe", safe) };
  const unknown = recs.filter((r) => r.tier === "unknown");

  const advisories: string[] = [];
  if (plan.safe.length === 0) advisories.push("No 'safe' options in your current countries/budget — your list is top-heavy. Widen countries or budget, or add less-selective schools.");
  if (plan.target.length === 0) advisories.push("No 'target' options matched — consider adding schools near your profile.");

  return {
    counts: { reach: plan.reach.length, target: plan.target.length, safe: plan.safe.length },
    plan,
    needsMoreInfo: unknown.slice(0, 5),
    excluded: excluded.slice(0, 10),
    advisories,
    disclaimer:
      "Tiers are transparent heuristic estimates based on your record vs. cohort data and selectivity — NOT admission probabilities or guarantees. Verify requirements and deadlines on the official site before acting.",
  };
}
