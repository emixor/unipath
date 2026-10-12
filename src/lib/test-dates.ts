/**
 * Test-date registry — cadence facts only, never invented calendar dates.
 *
 * Honesty contract (house rule): we do NOT fabricate specific test dates or
 * fees. This registry records each exam's typical scheduling cadence, an
 * assumed registration lead time, the official page to confirm on, and an
 * `unverified` provenance status. When a student plans an exam they pick the
 * date themselves after confirming on the official page; the registration
 * reminder is computed from the assumed lead and labeled as such.
 */

export type TestCadence = "fixed" | "monthly" | "rolling";

export interface TestInfo {
  exam: string;
  cadence: TestCadence;
  /** For "monthly" exams: 0-indexed months that typically offer the test. */
  typicalMonths?: number[];
  /** For "rolling": plain-language cadence note. */
  cadenceNote: string;
  /** Assumed registration lead in days — the reminder is labeled as assumed. */
  registrationLeadDays: number;
  /** Typical published fee — shown as "typical, varies by country". */
  typicalFeeUSD?: number;
  officialUrl: string;
  officialLabel: string;
  note: string;
  verificationStatus: "unverified";
  lastChecked: string; // ISO date this cadence summary was last sanity-checked
}

export const TEST_REGISTRY: TestInfo[] = [
  {
    exam: "SAT",
    cadence: "monthly",
    typicalMonths: [2, 4, 5, 7, 9, 10, 11], // Mar, May, Jun, Aug, Oct, Nov, Dec
    cadenceNote: "Digital SAT — typically offered ~7 times a year (Mar, May, Jun, Aug, Oct, Nov, Dec), mostly Saturdays.",
    registrationLeadDays: 30,
    typicalFeeUSD: 68,
    officialUrl: "https://satsuite.collegeboard.org/sat/dates-deadlines",
    officialLabel: "College Board — SAT dates and deadlines",
    note: "International centers differ from US ones; some dates are international-only. Confirm the exact date and late-registration cutoff on the official page.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "ACT",
    cadence: "monthly",
    typicalMonths: [1, 3, 5, 6, 8, 9, 11], // Feb, Apr, Jun, Jul, Sep, Oct, Dec
    cadenceNote: "Typically offered 7 times a year (Feb, Apr, Jun, Jul, Sep, Oct, Dec).",
    registrationLeadDays: 30,
    typicalFeeUSD: 69,
    officialUrl: "https://www.act.org/content/act/en/products-and-services/the-act/registration.html",
    officialLabel: "ACT — test dates and registration",
    note: "Fees higher outside the US; writing section optional. Confirm on the official page.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "IELTS",
    cadence: "rolling",
    cadenceNote: "Paper-based sessions run up to ~4 times a month; computer-based often available near-daily in larger cities.",
    registrationLeadDays: 21,
    typicalFeeUSD: 230,
    officialUrl: "https://ielts.org/take-a-test/test-locations",
    officialLabel: "IELTS — official test locations",
    note: "Fee and availability vary a lot by country and city. Book through an official IELTS centre; confirm the speaking-slot arrangement.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "TOEFL iBT",
    cadence: "rolling",
    cadenceNote: "Offered most weekends year-round at centres, plus the Home Edition almost any day.",
    registrationLeadDays: 14,
    typicalFeeUSD: 205,
    officialUrl: "https://www.ets.org/toefl/test-takers/ibt/about/dates-locations.html",
    officialLabel: "ETS — TOEFL iBT dates and locations",
    note: "Fee varies by country. Scores arrive in ~4–8 days — plan application deadlines around that.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "Duolingo English Test",
    cadence: "rolling",
    cadenceNote: "On demand — take it any time from home; results in ~2 days.",
    registrationLeadDays: 2,
    typicalFeeUSD: 65,
    officialUrl: "https://englishtest.duolingo.com/applicants",
    officialLabel: "Duolingo English Test — official site",
    note: "Check your target universities accept it (some require IELTS/TOEFL). Requirements per school live on each Atlas page's tests block.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "GRE",
    cadence: "rolling",
    cadenceNote: "General Test at centres most days, plus the at-home edition near-daily.",
    registrationLeadDays: 14,
    typicalFeeUSD: 220,
    officialUrl: "https://www.ets.org/gre/test-takers/general-test/prepare/dates-locations.html",
    officialLabel: "ETS — GRE dates and locations",
    note: "Mainly for graduate admission. Fee varies by country; confirm on the official page.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
  {
    exam: "GMAT",
    cadence: "rolling",
    cadenceNote: "By appointment at centres or online, most days.",
    registrationLeadDays: 14,
    typicalFeeUSD: 275,
    officialUrl: "https://www.mba.com/exams/gmat-focus-edition/registration",
    officialLabel: "MBA.com — GMAT registration",
    note: "Business-school admissions. Confirm the edition and fee for your country.",
    verificationStatus: "unverified",
    lastChecked: "2026-10-01",
  },
];

export function findTest(exam: string): TestInfo | undefined {
  const e = exam.trim().toLowerCase();
  return TEST_REGISTRY.find((t) => t.exam.toLowerCase() === e || t.exam.toLowerCase().startsWith(e) || e.startsWith(t.exam.toLowerCase().split(" ")[0]));
}

export const TEST_REGISTRY_DISCLAIMER =
  "Cadence summaries are community-maintained and unverified. UniPath never invents official dates — confirm your date and registration cutoff on the official page before planning around it.";
