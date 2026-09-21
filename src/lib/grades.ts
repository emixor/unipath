/**
 * Multi-system grade conversion — normalized to a 0–4.0 US scale and a
 * 0–100 percentage band. Reference table used across Atlas + Counselor.
 */
export type GradeSystem =
  | "us4" | "pct" | "ib" | "alevel" | "abitur" | "bac" | "cgpa10" | "gaokao";

export const GRADE_SYSTEMS: Record<GradeSystem, { label: string; range: string; unit: string; max: number }> = {
  us4: { label: "US 4.0 GPA", range: "0.0 – 4.0", unit: "GPA", max: 4 },
  pct: { label: "Percentage", range: "0 – 100", unit: "%", max: 100 },
  ib: { label: "IB Diploma", range: "24 – 45 (subj 1–7)", unit: "/45", max: 45 },
  alevel: { label: "A-Levels", range: "A* – U", unit: "grade", max: 6 },
  abitur: { label: "Abitur (DE)", range: "1.0 – 4.0 (1 best)", unit: "grade", max: 4 },
  bac: { label: "French Bac /20", range: "0 – 20 (20 best)", unit: "/20", max: 20 },
  cgpa10: { label: "10-point CGPA", range: "0 – 10", unit: "CGPA", max: 10 },
  gaokao: { label: "Gaokao", range: "0 – 750", unit: "/750", max: 750 },
};

const ALEVEL_POINTS: Record<string, number> = { "A*": 6, A: 5, B: 4, C: 3, D: 2, E: 1, U: 0 };

/** Normalize any system to a 0–100 band (100 = top of cohort). */
export function normalizeTo100(system: GradeSystem | string, value: number): number {
  switch (system) {
    case "us4": return clamp((value / 4) * 100);
    case "pct": return clamp(value);
    case "ib": return clamp((value / 45) * 100);
    case "alevel": return clamp(ALEVEL_POINTS[String(value).toUpperCase()] !== undefined
      ? (ALEVEL_POINTS[String(value).toUpperCase()] / 6) * 100
      : value);
    case "abitur": return clamp(((4 - Math.min(4, Math.max(1, value))) / 3) * 100);
    case "bac": return clamp((value / 20) * 100);
    case "cgpa10": return clamp((value / 10) * 100);
    case "gaokao": return clamp((value / 750) * 100);
    default: return clamp(value);
  }
}

/** Normalized band → US 4.0 GPA equivalent. */
export function toUS4(system: GradeSystem | string, value: number): number {
  const n = normalizeTo100(system, value);
  return Math.round((n / 100) * 4 * 100) / 100;
}

function clamp(v: number) {
  return Math.max(0, Math.min(100, v));
}

/** The automatic cross-conversion reference table (approximate, for planning). */
export const CONVERSION_TABLE = [
  { us4: "4.0", pct: "97–100", ib: "43–45", alevel: "A*A*A*", abitur: "1.0", bac: "18–20", cgpa10: "9.5–10", gaokao: "720+" },
  { us4: "3.8", pct: "93–96", ib: "40–42", alevel: "A*A*A", abitur: "1.3", bac: "16–17", cgpa10: "9.0–9.4", gaokao: "680–719" },
  { us4: "3.6", pct: "88–92", ib: "37–39", alevel: "AAA", abitur: "1.7", bac: "15", cgpa10: "8.5–8.9", gaokao: "640–679" },
  { us4: "3.3", pct: "83–87", ib: "34–36", alevel: "AAB", abitur: "2.0", bac: "14", cgpa10: "8.0–8.4", gaokao: "600–639" },
  { us4: "3.0", pct: "77–82", ib: "31–33", alevel: "ABB", abitur: "2.3", bac: "13", cgpa10: "7.0–7.9", gaokao: "560–599" },
  { us4: "2.5", pct: "70–76", ib: "28–30", alevel: "BBB", abitur: "2.7", bac: "12", cgpa10: "6.0–6.9", gaokao: "500–559" },
  { us4: "2.0", pct: "60–69", ib: "24–27", alevel: "CCC", abitur: "3.2", bac: "10–11", cgpa10: "5.0–5.9", gaokao: "420–499" },
];

export function convertRow(us4: string) {
  return CONVERSION_TABLE.find((r) => r.us4 === us4) ?? CONVERSION_TABLE[3];
}

export function gradeLabel(system: GradeSystem | string): string {
  return GRADE_SYSTEMS[system as GradeSystem]?.label ?? system;
}
