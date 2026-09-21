/**
 * Roadmap plan templates — curated quarter plans a counselor can propose to a
 * student on their caseload. The student always accepts or declines; nothing
 * touches their roadmap without their say-so.
 *
 * Quarters carry no dates: when a student accepts, `q` keys are generated from
 * THEIR current quarter forward, so a plan proposed in January lands on sane
 * months. Items have no ids and never arrive pre-done — acceptance imports
 * them as open work the student owns.
 */

export type PlanTemplateItem = { label: string; tag: string };
export type PlanTemplateQuarter = { q: string; label: string; items: PlanTemplateItem[] };
export type PlanTemplate = {
  id: string;
  name: string;
  blurb: string;
  bestFor: string; // the stage where this plan fits ("applying", "decided"…)
  quarters: PlanTemplateQuarter[];
};

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: "final-stretch",
    name: "Final stretch — 8 weeks to deadline",
    blurb: "Weekly milestones from today to submit day: essays, portal checks, recommendations, buffer week.",
    bestFor: "applying",
    quarters: [
      {
        q: "",
        label: "Final stretch",
        items: [
          { label: "Freeze the school list — no new additions", tag: "list" },
          { label: "Essay draft 1 for every remaining school (skeletons ok)", tag: "essays" },
          { label: "Confirm recommender deadlines in writing", tag: "recs" },
          { label: "Draft 2 + read-aloud pass on the main essay", tag: "essays" },
          { label: "Transcripts & test scores ordered and verified", tag: "docs" },
          { label: "Supplemental essays — draft 1", tag: "essays" },
          { label: "Full portal dry run: upload, preview, fix formatting", tag: "apps" },
          { label: "Submit — 72 hours before the real deadline", tag: "apps" },
          { label: "Buffer: fix any submission errors, log confirmation emails", tag: "apps" },
        ],
      },
    ],
  },
  {
    id: "scholarship-sprint",
    name: "Scholarship sprint",
    blurb: "A funding quarter: essays, financial aid forms, interviews — money has its own deadlines.",
    bestFor: "applying",
    quarters: [
      {
        q: "",
        label: "Scholarship sprint",
        items: [
          { label: "Shortlist 6 scholarships you actually match (Atlas filters)", tag: "money" },
          { label: "Build a reuse bank: 3 stories that adapt to any prompt", tag: "money" },
          { label: "Draft the 'why this award' essay — one per provider", tag: "money" },
          { label: "Financial aid forms: CSS/ISFA or university equivalents", tag: "money" },
          { label: "Ask one recommender for a scholarship-specific letter", tag: "recs" },
          { label: "Mock interview for the awards that interview", tag: "money" },
          { label: "Submit every scholarship 5 days early", tag: "money" },
        ],
      },
    ],
  },
  {
    id: "tests-and-list",
    name: "Tests & list quarter",
    blurb: "One quarter to close the loop on test scores and lock a school list you believe in.",
    bestFor: "testing",
    quarters: [
      {
        q: "",
        label: "Tests & lists",
        items: [
          { label: "Diagnostic test — baseline both sections", tag: "tests" },
          { label: "8-week study block booked into the calendar (4h/wk)", tag: "tests" },
          { label: "Register for the exam date (yes, actually register)", tag: "tests" },
          { label: "Research 15 schools → cut to 10 (Atlas compare)", tag: "list" },
          { label: "Sort the 10 into reach / match / safety — in writing", tag: "list" },
          { label: "Check each school's score policy & superscoring", tag: "list" },
          { label: "Test day. Then one retake only if the math says so", tag: "tests" },
        ],
      },
    ],
  },
  {
    id: "decision-season",
    name: "Decision season — offer to visa",
    blurb: "From comparing offers to visa prep: the quarter after the yes.",
    bestFor: "decided",
    quarters: [
      {
        q: "",
        label: "Decision season",
        items: [
          { label: "Put every offer on the Decision Desk — real numbers", tag: "decisions" },
          { label: "Compare 4-year net cost with family, in one sitting", tag: "decisions" },
          { label: "Email the winner: accept + ask about next steps & deposit", tag: "decisions" },
          { label: "Decline the others — politely, in writing", tag: "decisions" },
          { label: "Housing: application window, roommate search (Roommates tab)", tag: "move" },
          { label: "Visa paperwork: financial proof, SEVIS/CAS equivalent", tag: "visa" },
          { label: "Health checks, insurance, vaccinations per country rules", tag: "visa" },
          { label: "Flights + arrival plan for orientation week", tag: "move" },
        ],
      },
    ],
  },
  {
    id: "restart",
    name: "Restart after a setback",
    blurb: "A gentle quarter for gap years and rejections: three small wins per month, no guilt.",
    bestFor: "exploring",
    quarters: [
      {
        q: "",
        label: "Restart, gently",
        items: [
          { label: "Write the honest post-mortem: what was in your control?", tag: "prep" },
          { label: "Pick ONE anchor goal for the quarter (not five)", tag: "prep" },
          { label: "Two small wins a week — logged, any size", tag: "prep" },
          { label: "One skill shipped to portfolio (project, certificate, talk)", tag: "prep" },
          { label: "Revisit the school list with fresh eyes and new data", tag: "list" },
          { label: "Talk to one person who walked a similar road (People tab)", tag: "prep" },
        ],
      },
    ],
  },
];

export const planTemplate = (id: string) => PLAN_TEMPLATES.find((t) => t.id === id) ?? null;

/** Next N quarter keys ("2027-Q1") starting from the student's current quarter. */
export function nextQuarterKeys(n: number, from = new Date()): string[] {
  const keys: string[] = [];
  const d = new Date(from);
  for (let i = 0; i < n; i++) {
    keys.push(`${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`);
    d.setMonth(d.getMonth() + 3);
  }
  return keys;
}

/** Quarter keys the template needs (its quarters length). */
export function templateQuarterKeys(t: PlanTemplate): string[] {
  return nextQuarterKeys(Math.max(1, t.quarters.length));
}
