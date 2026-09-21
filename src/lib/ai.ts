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

function clamp10(v: number) { return Math.max(2, Math.min(9.5, v)); }
function clampN(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }
