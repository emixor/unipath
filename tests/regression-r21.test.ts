import { describe, it, expect } from "bun:test";
import { classifyList, balanceSummary, LIST_BALANCE_DISCLAIMER } from "../src/lib/list-balance";
import { detectStacking, sortItems, monthGrid, isoDay, REMINDER_OFFSETS } from "../src/lib/calendar-utils";
import { TEST_REGISTRY, findTest, TEST_REGISTRY_DISCLAIMER } from "../src/lib/test-dates";
import { essayBrainstormFallback, whatIfAnalysis, recoDraftFallback, appealDraftFallback, studyPlanFallback, admissionEstimate } from "../src/lib/ai";

/* ——— List balance: honest gauge, honest unknowns ——— */
describe("list-balance", () => {
  it("classifies by acceptance rate bands", () => {
    const items = classifyList(
      [
        { id: "1", name: "Ultra Selective", slug: "ultra", acceptanceRate: 8, avgGpa: 3.9 },
        { id: "2", name: "Mid", slug: "mid", acceptanceRate: 45, avgGpa: 3.3 },
        { id: "3", name: "Open", slug: "open", acceptanceRate: 75, avgGpa: 3.0 },
      ],
      { gpa4: 3.5, sat: 1300 },
    );
    expect(items[0].level).toBe("reach");
    expect(items[1].level).toBe("target");
    expect(items[2].level).toBe("likely");
  });

  it("returns unknown — never a guess — when data is missing", () => {
    const [noData] = classifyList([{ id: "x", name: "Opaque U", slug: "opaque" }], { gpa4: 3.8 });
    expect(noData.level).toBe("unknown");
    const [noStudent] = classifyList([{ id: "y", name: "Known U", slug: "known", acceptanceRate: 20 }], {});
    expect(noStudent.level).toBe("unknown");
    expect(noStudent.basis).toContain("your own grades");
  });

  it("summary honors the <3-items honesty rule and the min-list copy", () => {
    const s = balanceSummary([]);
    expect(s.total).toBe(0);
    expect(s.sentence).toContain("No schools");
    const [one] = classifyList([{ id: "1", name: "A", slug: "a", acceptanceRate: 10 }], { gpa4: 3.9 });
    const s2 = balanceSummary([one]);
    expect(s2.sentence).toContain("three onward");
  });

  it("flags reach-heavy lists with actionable, non-predictive advice", () => {
    const items = classifyList(
      [
        { id: "1", name: "A", slug: "a", acceptanceRate: 5, avgGpa: 3.95 },
        { id: "2", name: "B", slug: "b", acceptanceRate: 7, avgGpa: 3.97 },
        { id: "3", name: "C", slug: "c", acceptanceRate: 9, avgGpa: 3.99 },
        { id: "4", name: "D", slug: "d", acceptanceRate: 11, avgGpa: 3.93 },
      ],
      { gpa4: 3.6 },
    );
    const s = balanceSummary(items);
    expect(s.reach).toBeGreaterThanOrEqual(4);
    expect(s.advice).toBeTruthy();
    expect(s.advice).toContain("fall back");
    expect(LIST_BALANCE_DISCLAIMER).toContain("not a prediction");
  });
});

/* ——— Calendar utils: stacking, grids, reminder offsets ——— */
describe("calendar-utils", () => {
  it("detects deadline stacking within Monday-anchored weeks", () => {
    const base = Date.UTC(2026, 10, 2); // Monday, Nov 2 2026
    const items = [0, 1, 3, 40].map((d, i) => ({
      id: String(i), kind: "application" as const, title: `D${i}`, date: new Date(base + d * 86400000).toISOString(),
    }));
    const stacks = detectStacking(items, 3);
    expect(stacks.length).toBe(1);
    expect(stacks[0].count).toBe(3);
    expect(stacks[0].weekStart).toBe("2026-11-02");
  });

  it("ignores weeks below the threshold", () => {
    const base = Date.UTC(2026, 10, 2);
    const items = [0, 5].map((d, i) => ({ id: String(i), kind: "task" as const, title: `T${i}`, date: new Date(base + d * 86400000).toISOString() }));
    expect(detectStacking(items, 3)).toHaveLength(0);
  });

  it("sortItems is chronological and monthGrid is Monday-anchored with 42 cells", () => {
    const sorted = sortItems([
      { id: "b", kind: "task", title: "B", date: "2026-03-05" },
      { id: "a", kind: "task", title: "A", date: "2026-03-01" },
    ]);
    expect(sorted[0].id).toBe("a");
    const grid = monthGrid(2026, 10); // November 2026
    expect(grid).toHaveLength(42);
    expect(grid[0].getUTCDay()).toBe(1); // Monday
    expect(isoDay(grid[0])).toBe("2026-10-26"); // backfills the prior week
  });

  it("reminder offsets are the honest fixed ladder", () => {
    expect(REMINDER_OFFSETS).toEqual([14, 7, 3, 1]);
  });
});

/* ——— Test registry: cadence facts only, never invented dates ——— */
describe("test-dates registry", () => {
  it("every entry is explicitly unverified with an official page", () => {
    for (const t of TEST_REGISTRY) {
      expect(t.verificationStatus).toBe("unverified");
      expect(t.officialUrl).toMatch(/^https:\/\/(www\.)?(satsuite\.collegeboard\.org|act\.org|ielts\.org|ets\.org|englishtest\.duolingo\.com|mba\.com)/);
      expect(t.registrationLeadDays).toBeGreaterThan(0);
    }
  });

  it("findTest matches by name or prefix", () => {
    expect(findTest("IELTS")?.exam).toBe("IELTS");
    expect(findTest("toefl ibt")?.exam).toBe("TOEFL iBT");
    expect(findTest("Nonexistent Exam")).toBeUndefined();
  });

  it("the disclaimer tells the truth about not inventing dates", () => {
    expect(TEST_REGISTRY_DISCLAIMER).toContain("never invents official dates");
  });
});

/* ——— AI engines: honesty contracts of the new actions ——— */
describe("r21 ai engines", () => {
  const cur = { gpa4: 3.4, sat: 1300, ielts: 7, portfolioCount: 3, essaysReady: true, targetRank: 50, acceptanceRate: 30, avgGpa: 3.5, avgSat: 1350, testOptional: false };

  it("brainstorm grounds angles in the student's own material", () => {
    const r = essayBrainstormFallback({
      prompt: "Describe a problem you solved.",
      portfolio: [{ title: "Solar radio", kind: "project", description: "Built from e-waste", highlights: ["3 prototypes"] }],
      journalNotes: [],
    });
    expect(r.angles.length).toBeGreaterThanOrEqual(3);
    expect(r.angles[0].source).toContain("Portfolio entry: Solar radio");
    expect(r.note).toContain("will not draft");
  });

  it("what-if reports a directional shift, never a probability claim", () => {
    const r = whatIfAnalysis(cur, { ...cur, sat: 1450, gpa4: 3.6 }, { label: "Retake +150 & GPA up", changes: [{ field: "sat", from: "1300", to: "1450" }] });
    expect(r.after.mid).toBeGreaterThan(r.before.mid);
    expect(r.disclaimer).toContain("Nothing here predicts an outcome");
    expect(r.actions.some((a) => a.includes("retake"))).toBe(true);
  });

  it("reco drafts address the named person and stay send-it-yourself", () => {
    const ask = recoDraftFallback({ kind: "ask", recommenderName: "Mrs. Nwosu", program: "CS at Georgia Tech", deadline: "2026-12-01", specificReason: "she saw my robotics team fail and recover" });
    expect(ask).toContain("Dear Mrs. Nwosu");
    expect(ask).toContain("December 1");
    expect(ask).toContain("robotics");
    const thanks = recoDraftFallback({ kind: "thank-you", recommenderName: "Dr. Ade", program: "CS", deadline: null, specificReason: "" });
    expect(thanks).toContain("Thank you");
  });

  it("appeal drafts refuse to invent policy and carry placeholders", () => {
    const r = appealDraftFallback({ universityName: "ASU", offerOrAidSummary: "Tuition 33500 USD/yr", newInformation: "Father's workshop closed in October; household income dropped by half.", tone: "warm" });
    expect(r).toContain("Financial Aid Office");
    expect(r).toContain("October");
    expect(r).toContain("[Student ID");
  });

  it("study plans clamp weeks and anchor to the exam date honestly", () => {
    const r = studyPlanFallback({ exam: "IELTS", targetScore: "7.5", examDate: "2026-12-20", weeks: 50, weakAreas: ["speaking"], currentScore: null });
    expect(r.weeks).toBe(24);
    expect(r.schedule).toHaveLength(24);
    expect(r.schedule[23].week).toContain("24");
    expect(r.disclaimer).toContain("not a question bank");
  });

  it("admission estimate stays a band (regression guard for what-if reuse)", () => {
    const e = admissionEstimate(cur);
    expect(e.band.low).toBeLessThan(e.band.mid);
    expect(e.band.mid).toBeLessThan(e.band.high);
    expect(e.disclaimer).toContain("Never a single number");
  });
});
