/**
 * UniPath AI adapter — server only.
 * Primary engine: Z.ai SDK (OpenAI-compatible chat completions).
 * Every feature degrades gracefully to an honest, rule-based engine
 * that is labeled `heuristic` in the UI. The AI coaches; it never
 * writes essays or issues verdicts.
 */
import ZAI from "z-ai-web-dev-sdk";

export type ChatMsg = { role: "user" | "assistant"; content: string };

let cached: Awaited<ReturnType<typeof ZAI.create>> | null = null;
let probe: boolean | null = null;

async function zai() {
  if (!cached) cached = await ZAI.create();
  return cached;
}

export async function tryLLM(messages: ChatMsg[], maxTokensHint?: number): Promise<string | null> {
  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages,
      thinking: { type: "disabled" },
    });
    const content = completion.choices[0]?.message?.content ?? "";
    if (!content.trim()) throw new Error("empty");
    probe = true;
    return content.trim();
  } catch {
    probe = false;
    return null;
  }
}

export function modelAvailable() {
  return probe === true;
}

export async function llmStatus() {
  if (probe === null) {
    const r = await tryLLM([{ role: "user", content: "Reply with the single word: ok" }]);
    return r !== null;
  }
  return probe;
}

/* ————————————— Heuristic engines (always available) ————————————— */

const CLICHES = ["passionate about", "ever since i was a child", "in today's world", "change the world", "make a difference", "i have always dreamed", "since a young age", "unique perspective", "think outside the box", "hard work and dedication"];

export function essayRubric(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const paras = text.split(/\n{2,}/).filter((p) => p.trim());
  const avgLen = sentences.length ? words.length / sentences.length : 0;
  const lens = sentences.map((s) => s.split(/\s+/).length);
  const variance = Math.round(Math.sqrt(lens.reduce((a, l) => a + (l - avgLen) ** 2, 0) / Math.max(1, lens.length)) * 10) / 10;
  const clichés = CLICHES.filter((c) => text.toLowerCase().includes(c));
  const firstPerson = (text.match(/\b(I|my|me|we)\b/g) ?? []).length / Math.max(1, words.length);
  const numbers = (text.match(/\b\d+([.,]\d+)?%?\b/g) ?? []).length;
  const longWords = words.filter((w) => w.length > 12).length / Math.max(1, words.length);

  const scores = {
    hook: clamp10(firstPerson > 0.01 && words.length > 60 ? 7 : 5) + (paras.length > 1 ? 1 : 0),
    structure: clamp10(paras.length >= 4 ? 8 : paras.length >= 3 ? 6.5 : 4.5),
    specificity: clamp10(5 + Math.min(3, numbers * 0.6) - Math.min(3, clichés.length)),
    voice: clamp10(6 + (variance > 6 ? 1.5 : 0) - (longWords > 0.06 ? 1.5 : 0)),
    grammar: clamp10(7 + (text.includes("  ") ? -1 : 0) + (avgLen > 35 ? -1.5 : 0.5)),
  };
  const overall = Math.round((Object.values(scores).reduce((a, b) => a + b, 0) / 5) * 10) / 10;

  const lines: string[] = [];
  if (clichés.length) lines.push(`Replace cliché phrasing (${clichés.slice(0, 3).map((c) => `"${c}"`).join(", ")}) with concrete scenes — what did you actually see, do, decide?`);
  if (avgLen > 30) lines.push("Average sentence runs long — split the two longest sentences and let a short one land after them.");
  if (variance < 4) lines.push("Sentence rhythm is uniform. Vary length: one-line sentence after a long one creates emphasis.");
  if (numbers === 0 && words.length > 120) lines.push("No specifics or numbers anywhere. Name one place, one person, one measurable outcome.");
  if (paras.length < 4 && words.length > 200) lines.push("Break the body into 2–3 paragraphs: situation → action → consequence.");
  if (!lines.length) lines.push("Strong draft. Cut 10% of adjectives, then read it aloud — the places you stumble are the places to rewrite.");

  return {
    engine: "heuristic" as const,
    overall,
    wordCount: words.length,
    scores: Object.entries(scores).map(([k, v]) => ({ name: k, score: v })),
    suggestions: lines,
    disclaimers: "Rule-based rubric (no model configured). An AI model would add deeper line-level reading. The essay must remain yours.",
  };
}

export type EstimateInput = {
  gpa4: number; sat: number; ielts: number; portfolioCount: number; essaysReady: boolean;
  targetRank: number; acceptanceRate: number | null; avgGpa: number; avgSat: number;
  testOptional: boolean;
};

export function admissionEstimate(i: EstimateInput) {
  const factors: { name: string; note: string; delta: number }[] = [];
  let score = 50;

  const gpaGap = i.avgGpa > 0 ? i.gpa4 - i.avgGpa : 0;
  factors.push({
    name: "Academic record",
    note: `Your normalized GPA ${i.gpa4.toFixed(2)} vs typical admitted cohort ≈ ${i.avgGpa.toFixed(2)}${gpaGap >= 0 ? " — you are at or above band" : " — below the typical band"}`,
    delta: clampN(gpaGap * 55, -18, 16),
  });
  score += clampN(gpaGap * 55, -18, 16);

  if (i.avgSat > 0) {
    const satGap = i.sat > 0 ? i.sat - i.avgSat : -120;
    factors.push({ name: "Standardized tests", note: i.sat > 0 ? `SAT ${i.sat} vs cohort ≈ ${i.avgSat}` : "No SAT on file — test-optional plans need a strong alternative signal", delta: clampN(satGap / 28, -14, 12) });
    score += clampN(satGap / 28, -14, 12);
  }

  if (i.ielts > 0) {
    factors.push({ name: "English proficiency", note: `IELTS ${i.ielts} — ${i.ielts >= 7 ? "clears most requirements" : "meets minimums; 7.0+ opens more doors"}`, delta: i.ielts >= 7 ? 4 : 1 });
    score += i.ielts >= 7 ? 4 : 1;
  }

  factors.push({ name: "Portfolio depth", note: `${i.portfolioCount} documented entries — ${i.portfolioCount >= 4 ? "multi-dimensional" : i.portfolioCount >= 2 ? "emerging" : "thin; add 1–2 deeper commitments"}`, delta: clampN((i.portfolioCount - 2) * 3, -6, 8) });
  score += clampN((i.portfolioCount - 2) * 3, -6, 8);

  factors.push({ name: "Essay readiness", note: i.essaysReady ? "Drafts in the vault signal preparedness" : "No saved essay drafts yet — start 8 weeks before deadline", delta: i.essaysReady ? 3 : -2 });
  score += i.essaysReady ? 3 : -2;

  const base = i.acceptanceRate && i.acceptanceRate > 0
    ? Math.min(95, Math.max(6, i.acceptanceRate * 1.6))
    : 35 - Math.min(15, i.targetRank / 40);
  score = base + (score - 50) * 0.55;
  const low = Math.max(3, Math.round(score - 11));
  const high = Math.min(92, Math.round(score + 13));

  return {
    engine: "heuristic" as const,
    band: { low, mid: Math.round((low + high) / 2), high },
    factors,
    comparables: `Typical admitted cohort: GPA ≈ ${i.avgGpa.toFixed(2)}${i.avgSat ? `, SAT ≈ ${i.avgSat}` : ""}. This is an ${i.testOptional ? "test-optional" : "test-required"} institution.`,
    disclaimer: "An explained estimate, not a verdict. Admissions are holistic and depend on context, pool strength, and choices you control. Never a single number — we show a range on purpose.",
  };
}

export function profileAudit(p: {
  hasGrades: boolean; testCount: number; portfolioCount: number; appCount: number;
  roadmapItems: number; docCount: number; bioLength: number; targetCountries: number; examsPlanned: number;
}) {
  const factors = [
    { name: "Academic record", weight: 22, ok: p.hasGrades, tip: "Add your grades in your national system — everything else converts automatically." },
    { name: "Test scores", weight: 16, ok: p.testCount > 0, tip: p.testCount === 0 ? "Log SAT/IELTS/etc. — even planned exam dates count for planning." : `${p.testCount} logged.` },
    { name: "Portfolio depth", weight: 18, ok: p.portfolioCount >= 3, tip: `${p.portfolioCount}/3 documented entries. Depth beats breadth.` },
    { name: "Application pipeline", weight: 14, ok: p.appCount >= 3, tip: p.appCount === 0 ? "Shortlist 3+ universities in the Atlas." : `${p.appCount} tracked.` },
    { name: "Roadmap momentum", weight: 12, ok: p.roadmapItems >= 4, tip: "A quarterly roadmap turns intentions into deadlines." },
    { name: "Document vault", weight: 8, ok: p.docCount >= 2, tip: "Store essay drafts & transcripts — versioned and reusable." },
    { name: "Profile completeness", weight: 10, ok: p.bioLength >= 40 && p.targetCountries > 0, tip: "A 2-line bio + goals help mentors and peers find you." },
  ];
  const score = Math.round(factors.reduce((a, f) => a + (f.ok ? f.weight : 0), 0));
  const gaps = factors.filter((f) => !f.ok).sort((a, b) => b.weight - a.weight);
  const actions = gaps.length
    ? gaps.slice(0, 4).map((f, i) => ({ when: `Day ${[1, 3, 7, 10][i] ?? 14}`, action: f.tip, factor: f.name }))
    : [
        { when: "Days 1–30", action: "All seven factors strong — switch from building credentials to telling the story: one full essay draft per week.", factor: "Essays" },
        { when: "Days 31–60", action: "Run one mock interview per week and tailor your single strongest essay to each university's prompt.", factor: "Narrative" },
        { when: "Days 61–90", action: "Submit your first 'safe' application early — momentum before perfection, always.", factor: "Momentum" },
      ];
  return { engine: "heuristic" as const, score, factors, ninetyDayPlan: actions };
}

export function gapAnalysis(p: { gpa4: number; avgGpa: number; sat: number; avgSat: number; portfolioCount: number; essayReady: boolean }) {
  const gaps: string[] = [];
  if (p.avgGpa > 0 && p.gpa4 < p.avgGpa - 0.15) gaps.push(`Academic band: you are ${(p.avgGpa - p.gpa4).toFixed(2)} GPA points under the typical cohort — an upward transcript trend + strong teacher notes are your counterweights.`);
  if (p.avgSat > 0 && p.sat < p.avgSat - 60) gaps.push(`Testing: ${p.avgSat - p.sat} SAT points under cohort average — one focused retake cycle (8 weeks, 2 mock tests) usually recovers 40–80.`);
  if (p.portfolioCount < 3) gaps.push(`Portfolio: ${3 - p.portfolioCount} more meaningful entries needed — go deeper on one existing commitment rather than starting new ones.`);
  if (!p.essayReady) gaps.push("Essays: nothing in the vault yet. A first draft exists only after the first ugly page — write 300 imperfect words today.");
  if (!gaps.length) gaps.push("You are at or above cohort bands on every measurable factor. Shift effort from credentials to narrative: the essays and interviews decide now.");
  return { engine: "heuristic" as const, gaps, plan: [
    { when: "Days 1–30", action: gaps[0] ?? "Maintain momentum; run one mock interview per week." },
    { when: "Days 31–60", action: gaps[1] ?? "Tailor essays per university; one skeleton, three variations." },
    { when: "Days 61–90", action: gaps[2] ?? "Full application rehearsal: file every document, hit submit on the first safe school." },
  ] };
}

export const INTERVIEW_BANK: Record<string, string[]> = {
  default: [
    "Why this university, and what will you contribute here?",
    "Tell me about a problem you worked on for more than a month.",
    "What is something you changed your mind about recently, and why?",
    "Describe a time you failed. What did you do next?",
    "What do you read or watch to learn things unrelated to school?",
  ],
  "oxford": [
    "How many differences are there between the sets {1,2,3} and {2,3,4}? Now generalize.",
    "Why do you want to study Computer Science rather than Mathematics?",
    "Here is a weird sorting algorithm — what does it do, and when would it be terrible?",
    "What would you do with a theorem you cannot yet prove?",
  ],
  "cambridge": [
    "Estimate the number of windows in this university. Then defend your error bars.",
    "What is the most interesting thing you have read this year beyond the syllabus?",
    "Supervisions are intense — how do you handle being wrong in front of others?",
  ],
  "mit": [
    "Tell me about something you built, broke, or fixed.",
    "What is the hardest problem you have ever struggled with — not solved, struggled?",
    "If you had a free weekend and a lab budget of $500, what would you make?",
    "What is something at your school that shouldn't exist? What would you replace it with?",
  ],
  "nyu-abu-dhabi": [
    "You'll live with 120 nationalities. When did you last change your mind because of someone unlike you?",
    "Which global problem would you point a four-year education at, and why that one?",
    "How do you want to connect your home region to the world?",
  ],
  "kaist": [
    "Walk me through a recent semiconductor or AI development you followed.",
    "Why engineering in Korea rather than your home country?",
    "Describe a lab or project you would join here and the question it answers.",
  ],
};

export function interviewBankFor(slugOrName: string) {
  const key = slugOrName.toLowerCase().replace(/[^a-z]/g, "");
  for (const k of Object.keys(INTERVIEW_BANK)) {
    if (k !== "default" && key.includes(k)) return { bank: INTERVIEW_BANK[k], specific: true };
  }
  return { bank: INTERVIEW_BANK.default, specific: false };
}

/* ————————————— New engines (R21 features) ————————————— */

export interface BrainstormInput {
  prompt: string;
  portfolio: { title: string; kind: string; description: string; highlights: string[] }[];
  journalNotes: string[]; // vault doc excerpts the student explicitly opted in
}

/**
 * Story-mining for essays. Returns 4 honest angles derived from the student's
 * OWN material (or the prompt alone if nothing was opted in). Never invents
 * achievements — each angle must map to a source the student provided, or be
 * explicitly framed as a question for the student to answer.
 */
export function essayBrainstormFallback(i: BrainstormInput) {
  const angles: { angle: string; why: string; risk: string; firstLine: string; source: string }[] = [];
  const p = i.prompt.trim() || "an essay prompt you'll paste in";

  for (const e of i.portfolio.slice(0, 2)) {
    angles.push({
      angle: `The ${e.title} story, told through the smallest concrete moment in it — not the award.`,
      why: `You have documented evidence (${e.kind}) with specifics: ${(e.highlights[0] ?? e.description).slice(0, 90)}. Specific moments beat summary claims.`,
      risk: "Recounting the whole project chronologically instead of zooming into one decision.",
      firstLine: `Start mid-scene: the exact moment during ${e.title} when something did not go as planned.`,
      source: `Portfolio entry: ${e.title}`,
    });
  }
  for (const n of i.journalNotes.slice(0, 1)) {
    angles.push({
      angle: "The turning point hiding in your own notes.",
      why: "Your vault draft contains a passage where you reconsider something — reconsideration is the engine of memorable essays.",
      risk: "Editing yourself before the reader gets to be surprised.",
      firstLine: "Open with the belief you used to hold, in one sentence, before you knew better.",
      source: "Your saved draft (excerpt you opted in)",
    });
  }
  angles.push({
    angle: `Answer "${p.slice(0, 80)}" with a question you still hold about your field.`,
    why: "Admissions readers remember curiosity with evidence more than certainty without it.",
    risk: "Sounding evasive — pair the open question with one thing you HAVE done about it.",
    firstLine: "Name the question in plain words, then show the messiest step you took toward it.",
    source: "The prompt itself",
  });
  angles.push({
    angle: "A quiet contrast: two communities you belong to that rarely meet.",
    why: "Contrast creates insight without bragging; it shows perspective instead of claiming it.",
    risk: "Clichéd 'two worlds' framing — ground both sides in one specific detail each.",
    firstLine: "Describe one small ritual from each side, back to back, and let the reader feel the gap.",
    source: "Your profile (country, field, activities)",
  });

  return {
    engine: "heuristic" as const,
    angles: angles.slice(0, 4),
    note: "These are yours to break. The essay must remain yours — UniPath will not draft it. Anything above that isn't grounded in your own material is a question to answer, not a fact to use.",
  };
}

export interface WhatIfScenario {
  label: string; // e.g. "Retake SAT (+80)"
  changes: { field: string; from: string; to: string }[];
  note?: string;
}

/**
 * What-if simulator (heuristic core). Reuses the same factor logic as
 * admissionEstimate but compares CURRENT vs SIMULATED inputs and reports the
 * DELTA as a directional read ("readiness shifts up one band-ish") — never a
 * fabricated probability increase. All numbers come from the student's real
 * profile and the university record.
 */
export function whatIfAnalysis(cur: EstimateInput, sim: EstimateInput, scenario: WhatIfScenario) {
  const a = admissionEstimate(cur);
  const b = admissionEstimate(sim);
  const dMid = b.band.mid - a.band.mid;
  const moves: string[] = [];

  if (dMid > 8) moves.push("Readiness shifts meaningfully upward on the gauges that drive the estimate.");
  else if (dMid > 3) moves.push("Readiness edges upward — real, but not decisive on its own.");
  else if (dMid < -8) moves.push("The estimate would drop noticeably — this change trades strength away.");
  else if (dMid < -3) moves.push("A small step back on the gauges; check what it frees up in time first.");
  else moves.push("Roughly neutral on the gauges — the value here is time or narrative, not numbers.");

  const factors = b.factors.map((f, idx) => {
    const before = a.factors[idx]?.note ?? "";
    return { name: f.name, before, after: f.note, delta: f.delta - (a.factors[idx]?.delta ?? 0) };
  }).filter((f) => Math.abs(f.delta) > 0.5);

  const actions: string[] = [];
  for (const c of scenario.changes) {
    if (c.field === "sat" && Number(c.to) > Number(c.from || 0)) actions.push(`Schedule a retake cycle to reach ~${c.to} SAT: 8 weeks, 2 mock tests, one weak-area block per week.`);
    if (c.field === "gpa" ) actions.push("GPA moves slowly — protect it with a realistic term plan rather than heroic last months.");
    if (c.field === "portfolio") actions.push("Go deeper on one existing commitment rather than adding a shallow new one.");
    if (c.field === "budget") actions.push("Re-run the funding scenarios on the Decision Desk with this budget — cheap list, expensive mistake.");
    if (c.field === "country") actions.push("Check visa + total-cost implications for the new country in the Atlas before committing.");
  }
  if (!actions.length) actions.push("No checklist change needed — adopt the scenario and keep the current plan moving.");

  return {
    engine: "heuristic" as const,
    scenario: scenario.label,
    before: a.band,
    after: b.band,
    shift: dMid,
    shiftRead: moves[0],
    factors,
    actions,
    disclaimer: "A directional read from the same explained-estimate math as the Estimate tool — what changes if the change were true. Nothing here predicts an outcome, and adopting a scenario never edits your real profile until you do.",
  };
}

export interface RecoDraftInput {
  kind: "ask" | "follow-up" | "thank-you";
  recommenderName: string;
  program: string;
  deadline?: string | null;
  specificReason: string; // one concrete thing, from the student
}

/** Recommender-request drafts. Draft-only: nothing is ever sent. */
export function recoDraftFallback(i: RecoDraftInput) {
  const d = i.deadline ? new Date(i.deadline).toLocaleDateString("en-US", { month: "long", day: "numeric" }) : "the deadline";
  if (i.kind === "ask") {
    return `Subject: Recommendation request — ${i.program}

Dear ${i.recommenderName},

Would you be willing to write a recommendation for my application to ${i.program}? The deadline is ${d}, and the form takes about 15 minutes online.

I'm asking you specifically because ${i.specificReason}. If it helps, I can send a one-page summary of what I did in your class and what I'm hoping to study.

Of course, if the timing doesn't work, I completely understand — a quick no now is far better than a rushed letter later.

Thank you either way,
[Your name]`;
  }
  if (i.kind === "follow-up") {
    return `Subject: Gentle reminder — recommendation for ${i.program}

Dear ${i.recommenderName},

A small nudge on the recommendation for ${i.program} — it's due ${d}. I know the term is busy; if anything about the form is unclear I'm happy to help.

If the timing no longer works for you, just tell me straight — I'd rather adjust plans than pressure you.

Thank you,
[Your name]`;
  }
  return `Subject: Thank you

Dear ${i.recommenderName},

Thank you for the recommendation for ${i.program}. I know these take real time and thought, and I don't take that for granted.

${i.specificReason ? `Your class is where ${i.specificReason} — that's exactly the direction I want to keep going in.` : ""}

I'll keep you posted on how it goes.

With thanks,
[Your name]`;
}

export interface AppealDraftInput {
  universityName: string;
  offerOrAidSummary: string; // what the student received
  newInformation: string; // the student's actual reason
  tone: "warm" | "factual";
}

/** Financial-aid appeal draft. Draft-only; never auto-sent; never fabricates. */
export function appealDraftFallback(i: AppealDraftInput) {
  return `Subject: Financial aid review request — ${i.universityName}

Dear Financial Aid Office,

I am writing to ask whether my aid package for ${i.universityName} could be reviewed in light of new information.

Current situation: ${i.offerOrAidSummary}

What has changed: ${i.newInformation}

I remain very excited about ${i.universityName} — ${i.tone === "warm" ? "of all my options it is the one I would choose without hesitation" : "it is my first choice academically"}. If there is a form, an appeal process, or additional documentation you need from me, I will provide it promptly.

Thank you for your time and consideration.

Respectfully,
[Your name]
[Student ID, if assigned]`;
}

export interface StudyPlanInput {
  exam: string;
  targetScore: string;
  examDate?: string | null;
  weeks: number; // clamp 2..24
  weakAreas: string[];
  currentScore?: string | null;
}

/** Weekly study plan skeleton — planner, not a question bank. */
export function studyPlanFallback(i: StudyPlanInput) {
  const weeks = Math.max(2, Math.min(24, i.weeks || 8));
  const blocksPerWeek = weeks > 12 ? 4 : 5;
  const weak = i.weakAreas.filter(Boolean);
  const rows: { week: string; focus: string; checks: string }[] = [];
  const phase = (w: number) => (w <= Math.ceil(weeks / 3) ? "Foundation" : w <= Math.ceil((2 * weeks) / 3) ? "Practice" : "Sharpen");
  for (let w = 1; w <= weeks; w++) {
    const focus =
      phase(w) === "Foundation"
        ? weak.length
          ? `Rebuild core skills in ${weak[w % weak.length]}; learn the test's format cold`
          : "Diagnose the format; build vocabulary/core skills; short daily drills"
        : phase(w) === "Practice"
          ? "Timed section practice; error log every session; review wrong answers until you can explain why"
          : w === weeks
            ? "Full mock under real conditions; light review; logistics (route, ID, sleep)"
            : "Mixed timed sets; attack the two weakest error patterns from your log";
    rows.push({
      week: `Week ${w} · ${phase(w)}`,
      focus,
      checks: `${blocksPerWeek} × 45–90 min blocks · 1 error-log review · ${phase(w) === "Sharpen" ? "1 full timed mock" : "1 section mock"}`,
    });
  }
  return {
    engine: "heuristic" as const,
    exam: i.exam,
    target: i.targetScore,
    weeks,
    schedule: rows,
    note: i.examDate
      ? `Plan anchored to your exam date (${new Date(i.examDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}). Registration reminder will be set as ${i.exam === "IELTS" ? "3" : "4"}+ weeks ahead — assumed lead, verify the official cutoff.`
      : "No exam date set yet — pick one after confirming on the official page, then the registration reminder lands automatically.",
    disclaimer: "A planning skeleton, not a question bank — content comes from your own materials and official practice tests. Adjust the weekly load to your real schedule; consistency beats intensity.",
  };
}

function clamp10(v: number) { return Math.max(2, Math.min(9.5, v)); }
function clampN(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }
