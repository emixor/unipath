/**
 * List-balance gauge — deterministic, honest, and explicitly NOT a prediction.
 *
 * Classifies each shortlisted/applied school as reach / target / likely using
 * ONLY figures that are already on the university record (acceptance rate,
 * admitted-cohort GPA, SAT midpoint) compared against the student's own
 * normalized profile. Where the data is missing the answer is "unknown" —
 * never a guess. Bands are rough gauges used to balance a list, not odds.
 */

export interface BalanceUni {
  id: string;
  name: string;
  slug: string;
  acceptanceRate?: number | null; // % — null/0 = not in the record
  avgGpa?: number | null; // normalized 4.0 of admitted cohort; 0 = not in the record
  avgSat?: number | null; // 0 = not used
}

export interface BalanceStudent {
  gpa4?: number | null; // US 4.0 equivalent
  sat?: number | null; // best SAT total; null = none
}

export type BalanceLevel = "reach" | "target" | "likely" | "unknown";

export interface BalanceItem {
  universityId: string;
  name: string;
  slug: string;
  level: BalanceLevel;
  basis: string; // human-readable reason citing the figures used
  confidence: "low" | "medium"; // low = thin data behind the call
}

const SAT_MIDPOINT = 1250; // rough national midpoint used ONLY when the uni publishes avgSat

function classify(uni: BalanceUni, student: BalanceStudent): BalanceItem {
  const basis: string[] = [];
  const signals: { level: BalanceLevel; weight: number }[] = [];

  const rate = uni.acceptanceRate && uni.acceptanceRate > 0 ? uni.acceptanceRate : null;
  const avgGpa = uni.avgGpa && uni.avgGpa > 0 ? uni.avgGpa : null;
  const avgSat = uni.avgSat && uni.avgSat > 0 ? uni.avgSat : null;
  const gpa = student.gpa4 && student.gpa4 > 0 ? student.gpa4 : null;
  const sat = student.sat && student.sat > 0 ? student.sat : null;

  if (rate != null) {
    // Published acceptance rate — the most defensible single signal.
    if (rate < 15) signals.push({ level: "reach", weight: 2 });
    else if (rate < 35) signals.push({ level: gpa != null ? "target" : "reach", weight: 1.5 });
    else if (rate < 60) signals.push({ level: "target", weight: 1 });
    else signals.push({ level: "likely", weight: 1 });
    basis.push(`admits ${rate.toFixed(0)}% of applicants`);
  }

  if (avgGpa != null && gpa != null) {
    const delta = gpa - avgGpa;
    if (delta <= -0.4) signals.push({ level: "reach", weight: 2 });
    else if (delta <= -0.1) signals.push({ level: "target", weight: 1.5 });
    else if (delta >= 0.3) signals.push({ level: "likely", weight: 1 });
    else signals.push({ level: "target", weight: 1 });
    basis.push(`cohort GPA ≈ ${avgGpa.toFixed(1)} vs yours ${gpa.toFixed(1)}`);
  }

  if (avgSat != null && sat != null) {
    const delta = sat - avgSat;
    if (delta <= -100) signals.push({ level: "reach", weight: 1.5 });
    else if (delta >= 100) signals.push({ level: "likely", weight: 1 });
    else signals.push({ level: "target", weight: 1 });
    basis.push(`SAT midpoint ${avgSat} vs yours ${sat}`);
  }

  // Nothing to stand on → honest unknown.
  if (signals.length === 0 || (!rate && !avgGpa && !avgSat) || (!gpa && !sat)) {
    const haveUni = rate != null || avgGpa != null || avgSat != null;
    const missing = haveUni
      ? "your own grades/tests aren't on your profile yet"
      : "this university's admit figures aren't in the record";
    return {
      universityId: uni.id,
      name: uni.name,
      slug: uni.slug,
      level: "unknown",
      basis: `Can't gauge yet — ${missing}.`,
      confidence: "low",
    };
  }

  let score = 0;
  for (const s of signals) score += (s.level === "reach" ? -2 : s.level === "target" ? 0 : 2) * s.weight;
  const level: BalanceLevel = score <= -1.5 ? "reach" : score >= 1.5 ? "likely" : "target";

  return {
    universityId: uni.id,
    name: uni.name,
    slug: uni.slug,
    level,
    basis: basis.join(" · "),
    confidence: signals.length >= 2 ? "medium" : "low",
  };
}

export function classifyList(unis: BalanceUni[], student: BalanceStudent): BalanceItem[] {
  return unis.map((u) => classify(u, student));
}

export interface BalanceSummary {
  reach: number;
  target: number;
  likely: number;
  unknown: number;
  total: number;
  sentence: string;
  advice: string | null;
}

/**
 * Whole-list read with honest, plain-spoken guidance. Thresholds follow the
 * common counselor heuristic (a balanced list leans target/likely with a few
 * reaches) but the copy never promises an outcome.
 */
export function balanceSummary(items: BalanceItem[]): BalanceSummary {
  const s: BalanceSummary = {
    reach: items.filter((i) => i.level === "reach").length,
    target: items.filter((i) => i.level === "target").length,
    likely: items.filter((i) => i.level === "likely").length,
    unknown: items.filter((i) => i.level === "unknown").length,
    total: items.length,
    sentence: "",
    advice: null,
  };

  if (s.total === 0) {
    s.sentence = "No schools on your list yet — the Atlas is your friend.";
    return s;
  }
  if (s.total < 3) {
    s.sentence = `Only ${s.total} school${s.total === 1 ? "" : "s"} listed — balance reads make sense from three onward.`;
    return s;
  }

  s.sentence = `${s.reach} reach · ${s.target} target · ${s.likely} likely${s.unknown ? ` · ${s.unknown} ungauged` : ""}.`;

  if (s.reach >= 4 && s.likely === 0) {
    s.advice = "That's a brave list — mostly reaches and nothing to fall back on. Adding one or two schools where your profile sits above the cohort band is cheap insurance.";
  } else if (s.likely >= 4 && s.reach === 0) {
    s.advice = "A safe list with no reaches. If one of them genuinely excites you, apply anyway — the gauge says you'd likely get in, not that you'd be happy.";
  } else if (s.unknown === s.total) {
    s.advice = "Nothing here can be gauged yet — add your grades and test scores to your profile, and figures for these schools will do the rest.";
  } else if (s.reach > 0 && s.likely > 0) {
    s.advice = "This list has both stretch and fallback options — a healthy spread. Keep each application's checklist moving and let the schools argue over you.";
  } else {
    s.advice = null;
  }
  return s;
}

export const LIST_BALANCE_DISCLAIMER =
  "A rough gauge from published admit figures and cohort averages — not a prediction, and never a guarantee. Where data is missing it says so instead of guessing.";
