/**
 * Readiness engine regression tests (bun test).
 *
 * The engine is the trust core of UniPath: every rule here exists because a
 * wrong "ok/gap" could push a real student toward a wrong decision. The
 * invariants under test:
 *   1. Test-line parsing never invents requirements out of free text.
 *   2. Missing student data is ALWAYS "unknown", never silently "ok" or "gap".
 *   3. Cohort averages can only ever produce "ok" or "note" — never "gap"
 *      (an average is not a cutoff; saying so would be a fabrication).
 *   4. Language/verdict copy never promises or predicts admission.
 *   5. Radar stage selection catches up (tightest applicable stage) and
 *      refuses to fire for past deadlines.
 */
import { describe, it, expect } from "bun:test";
import { computeReadiness, parseTestLine, type ReadinessStudent, type ReadinessUniversity, type ReadinessApplication, type ReadinessContext } from "../src/lib/readiness";
import { stageFor } from "../src/lib/deadline-radar";

const NOW = new Date("2025-10-09T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString();

const student = (over: Partial<ReadinessStudent> = {}): ReadinessStudent => ({
  grades: JSON.stringify({ system: "us4", value: 3.9, max: 4 }),
  tests: JSON.stringify([{ exam: "IELTS", score: 7.5 }]),
  budgetBand: "high",
  field: "Computer Science",
  ...over,
});

const uni = (over: Partial<ReadinessUniversity> = {}): ReadinessUniversity => ({
  name: "Test University",
  tuitionIntl: 30000,
  livingCost: 12000,
  avgGpa: 3.8,
  avgSat: 1450,
  tests: ["TOEFL 100+ / IELTS 7+"],
  fields: ["Computer Science", "Engineering"],
  languages: ["English"],
  source: "Wikidata + univ.cc (WHED)",
  verifiedAt: day(-30),
  scholarshipCount: 2,
  ...over,
});

const app = (over: Partial<ReadinessApplication> = {}): ReadinessApplication => ({
  program: "Computer Science",
  degree: "bachelor",
  status: "progress",
  deadline: day(60),
  ...over,
});

const ctx = (over: Partial<ReadinessContext> = {}): ReadinessContext => ({
  docKinds: ["transcript", "essay"],
  openTasks: [{ title: "Draft outline" }],
  now: NOW,
  ...over,
});

const check = (r: ReturnType<typeof computeReadiness>, id: string) => r.checks.find((c) => c.id === id)!;

describe("parseTestLine", () => {
  it("splits alternative exams and minimums", () => {
    const p = parseTestLine("TOEFL 100+ / IELTS 7+");
    expect(p.kind).toBe("required");
    expect(p.alts).toHaveLength(2);
    expect(p.alts.map((a) => a.exam)).toEqual(["TOEFL", "IELTS"]);
    expect(p.alts[0].min).toBe(100);
    expect(p.alts[1].min).toBe(7);
  });

  it("treats (optional) as optional", () => {
    expect(parseTestLine("SAT (optional)").kind).toBe("optional");
    expect(parseTestLine("SAT/ACT required").kind).toBe("required");
  });

  it("recognizes explicit not-required", () => {
    expect(parseTestLine("No SAT/ACT").kind).toBe("notrequired");
    expect(parseTestLine("Standardized tests not required").kind).toBe("notrequired");
  });

  it("routes free-text process steps to manual, never invents exams", () => {
    for (const line of ["Interviews", "Admissions tests (MAT, TSA…)", "STEP / admissions assessments"]) {
      expect(parseTestLine(line).kind).toBe("manual");
      expect(parseTestLine(line).alts).toHaveLength(0);
    }
  });

  it("parses decimal minimums like IELTS 6.5–7.0", () => {
    const p = parseTestLine("IELTS 6.5–7.0");
    expect(p.alts[0]?.exam).toBe("IELTS");
    expect(p.alts[0]?.min).toBe(6.5);
  });
});

describe("computeReadiness — deadline", () => {
  it("unknown when no deadline is set", () => {
    expect(check(computeReadiness(student(), uni(), app({ deadline: null }), ctx()), "deadline").status).toBe("unknown");
  });
  it("gap when the deadline passed", () => {
    expect(check(computeReadiness(student(), uni(), app({ deadline: day(-3) }), ctx()), "deadline").status).toBe("gap");
  });
  it("gap (urgent) inside the final week — wording never promises", () => {
    const c = check(computeReadiness(student(), uni(), app({ deadline: day(2) }), ctx()), "deadline");
    expect(c.status).toBe("gap");
    expect(c.detail).toContain("2 days remain");
  });
  it("ok with runway when far out", () => {
    expect(check(computeReadiness(student(), uni(), app({ deadline: day(45) }), ctx()), "deadline").status).toBe("ok");
  });
});

describe("computeReadiness — academic record", () => {
  it("unknown without grades, never fabricated", () => {
    const r = computeReadiness(student({ grades: {} }), uni(), app(), ctx());
    expect(check(r, "grades").status).toBe("unknown");
  });
  it("ok when at/above cohort average", () => {
    expect(check(computeReadiness(student(), uni({ avgGpa: 3.8 }), app(), ctx()), "grades").status).toBe("ok");
  });
  it("a cohort average can never produce a gap — only a note", () => {
    const r = computeReadiness(student({ grades: JSON.stringify({ system: "us4", value: 2.4 }) }), uni({ avgGpa: 3.9 }), app(), ctx());
    expect(check(r, "grades").status).toBe("note");
    expect(check(r, "grades").detail).toContain("not a cutoff");
  });
  it("converts other systems before comparing (92% ≈ 3.68)", () => {
    const r = computeReadiness(student({ grades: JSON.stringify({ system: "pct", value: 92 }) }), uni({ avgGpa: 3.6 }), app(), ctx());
    expect(check(r, "grades").status).toBe("ok");
  });
});

describe("computeReadiness — tests", () => {
  it("satisfies an alternative exam in the same line (IELTS 7.0 ≥ 7 for TOEFL/IELTS line)", () => {
    const r = computeReadiness(student({ tests: JSON.stringify([{ exam: "IELTS", score: 7.0 }]) }), uni(), app(), ctx());
    expect(check(r, "tests").status).toBe("ok");
  });
  it("gap when score is below the stated bar", () => {
    const r = computeReadiness(student({ tests: JSON.stringify([{ exam: "IELTS", score: 6.0 }]) }), uni(), app(), ctx());
    expect(check(r, "tests").status).toBe("gap");
    expect(check(r, "tests").detail).toContain("below the listed bar");
  });
  it("unknown when no scores exist and no alternative covers it", () => {
    const r = computeReadiness(student({ tests: [] }), uni(), app(), ctx());
    expect(check(r, "tests").status).toBe("unknown");
  });
  it("manual process steps surface as their own unknown check", () => {
    const r = computeReadiness(student(), uni({ tests: ["IELTS 7+", "Interviews"] }), app(), ctx());
    const manual = r.checks.find((c) => c.id === "tests-manual");
    expect(manual).toBeDefined();
    expect(manual!.status).toBe("unknown");
    expect(manual!.detail).toContain("Interviews");
  });

  it("check ids are always unique — universities with several manual steps can't collide", () => {
    // Regression: Oxford lists two manual lines; duplicate keys crashed React rendering.
    const r = computeReadiness(student(), uni({ tests: ["IELTS 7.5", "Admissions tests (MAT, TSA…)", "Interviews"] }), app(), ctx());
    const ids = r.checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(r.checks.filter((c) => c.id.startsWith("tests-manual")).length).toBe(2);
  });
});

describe("computeReadiness — budget", () => {
  it("unknown without a budget band", () => {
    const r = computeReadiness(student({ budgetBand: "" }), uni(), app(), ctx());
    expect(check(r, "budget").status).toBe("unknown");
  });
  it("ok when the total fits the band", () => {
    const r = computeReadiness(student({ budgetBand: "high" }), uni({ tuitionIntl: 30000, livingCost: 12000 }), app(), ctx());
    expect(check(r, "budget").status).toBe("ok");
  });
  it("over-budget with linked scholarships is a note with the shortfall, never hidden", () => {
    const r = computeReadiness(student({ budgetBand: "low" }), uni({ scholarshipCount: 2 }), app(), ctx());
    const c = check(r, "budget");
    expect(c.status).toBe("note");
    expect(c.detail).toMatch(/\$[\d,]+\/yr/);
    expect(c.actions[0]).toContain("2 linked scholarships");
  });
  it("over-budget without scholarships is a gap", () => {
    const r = computeReadiness(student({ budgetBand: "low" }), uni({ scholarshipCount: 0 }), app(), ctx());
    expect(check(r, "budget").status).toBe("gap");
  });
  it("full-ride stays honest about needing external funding", () => {
    const r = computeReadiness(student({ budgetBand: "full-ride" }), uni({ scholarshipCount: 0 }), app(), ctx());
    expect(check(r, "budget").status).toBe("gap");
  });
});

describe("computeReadiness — documents, tasks, verdict", () => {
  it("progress without a transcript is a gap; shortlisted is not checked", () => {
    const progress = computeReadiness(student(), uni(), app({ status: "progress" }), ctx({ docKinds: [] }));
    expect(progress.checks.some((c) => c.id === "docs-transcript" && c.status === "gap")).toBe(true);
    const shortlisted = computeReadiness(student(), uni(), app({ status: "shortlisted" }), ctx({ docKinds: [] }));
    expect(shortlisted.checks.some((c) => c.id.startsWith("docs"))).toBe(false);
  });

  it("verdict never predicts admission — scans the whole copy surface", () => {
    const r = computeReadiness(student(), uni(), app(), ctx());
    const all = r.verdict + r.checks.map((c) => c.detail + c.actions.join(" ")).join(" ");
    expect(all.toLowerCase()).not.toMatch(/admission (is|was) (guaranteed|likely|probable)/);
    expect(all.toLowerCase()).not.toMatch(/\b\d+% (chance|probability)\b/);
    // The all-clear path still defers to the official site — hedged, honest.
    expect(r.verdict).toContain("verify the final details on the official site");
    // And a file with gaps names the work, never the odds.
    const withGaps = computeReadiness(student({ budgetBand: "low" }), uni({ scholarshipCount: 0 }), app({ deadline: day(90) }), ctx({ docKinds: [] }));
    expect(withGaps.verdict).toContain("prediction");
    expect(withGaps.verdict).toContain("gap");
  });

  it("provenance flags stale data beyond 365 days", () => {
    const fresh = computeReadiness(student(), uni({ verifiedAt: day(-30) }), app(), ctx());
    expect(fresh.provenance.stale).toBe(false);
    const stale = computeReadiness(student(), uni({ verifiedAt: day(-400) }), app(), ctx());
    expect(stale.provenance.stale).toBe(true);
    expect(stale.provenance.staleDays).toBe(400);
  });
});

describe("radar stage selection", () => {
  it("picks the tightest applicable stage (catch-up semantics)", () => {
    expect(stageFor(31)).toBeNull();
    expect(stageFor(30)).toBe("t30");
    expect(stageFor(25)).toBe("t30");
    expect(stageFor(16)).toBe("t30"); // 16 days is OUTSIDE the 14-day window
    expect(stageFor(15)).toBe("t30");
    expect(stageFor(14)).toBe("t14");
    expect(stageFor(8)).toBe("t14"); // 8 days is OUTSIDE the 7-day window
    expect(stageFor(7)).toBe("t7");
    expect(stageFor(2)).toBe("t7"); // 2 days is OUTSIDE the 1-day window
    expect(stageFor(1)).toBe("t1");
    expect(stageFor(0)).toBe("today");
    expect(stageFor(-2)).toBeNull();
  });
});
