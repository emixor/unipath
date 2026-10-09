import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, awardBadge } from "@/lib/server-utils";
import { tryLLM, essayRubric, admissionEstimate, profileAudit, gapAnalysis, interviewBankFor } from "@/lib/ai";
import { toUS4 } from "@/lib/grades";
import { llmStatus } from "@/lib/ai";
import { readBody } from "@/lib/validate";
import { openVault } from "@/lib/vault-crypto";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET() {
  const available = await llmStatus().catch(() => false);
  return Response.json({ modelAvailable: available });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Inference is the platform's most expensive operation: 40 runs/hour/user
  // keeps cost bounded without touching a student doing a real work session.
  const limited = await limitOr429(req, `u:${user.id}:ai`, 40, 60 * 60_000);
  if (limited) return limited;
  const parsed = await readBody(req, 64_000);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const b = parsed.data as any;
  const action = String(b.action ?? "");

  const profile = {
    hasGrades: !!parse<any>(user.grades, {}).value,
    testCount: parse<any[]>(user.tests, []).length,
    portfolioCount: await db.portfolioEntry.count({ where: { userId: user.id } }),
    appCount: await db.application.count({ where: { userId: user.id } }),
    roadmapItems: (await db.roadmap.findFirst({ where: { userId: user.id } }))?.quarters ? JSON.parse((await db.roadmap.findFirst({ where: { userId: user.id } }))!.quarters).reduce((a: number, q: any) => a + q.items.length, 0) : 0,
    docCount: await db.vaultDoc.count({ where: { userId: user.id } }),
    bioLength: user.bio.length,
    targetCountries: parse<string[]>(user.targetCountries, []).length,
    examsPlanned: parse<any[]>(user.examTimeline, []).length,
  };

  /* ——— Profile audit ——— */
  if (action === "audit") {
    const h = profileAudit(profile);
    let narrative: string | null = null;
    narrative = await tryLLM([
      { role: "assistant", content: "You are UniPath's counselor. Given a student's profile audit factors and score, write a warm, honest 120-word coaching summary. No flattery. End with the single highest-leverage next step. Never promise admission." },
      { role: "user", content: `Score: ${h.score}/100. Factors: ${h.factors.map((f: any) => `${f.name}: ${f.ok ? "strong" : "missing"}`).join("; ")}. Student: ${user.name}, from ${user.country || "unspecified"}, field ${user.field || "unspecified"}.` },
    ]);
    const result = { ...h, narrative, engine: narrative ? "model" : "heuristic" };
    await db.aiSession.create({ data: { userId: user.id, kind: "audit", title: `Profile audit`, input: "{}", output: JSON.stringify(result), engine: result.engine } });
    await awardBadge(user.id, "profile-audit");
    return Response.json(result);
  }

  /* ——— Admission estimate ——— */
  if (action === "estimate") {
    const uniId = String(b.universityId ?? "");
    const uni = uniId ? await db.university.findUnique({ where: { id: uniId } }).catch(() => null) : null;
    const grades = parse<any>(user.grades, {});
    const tests = parse<any[]>(user.tests, []);
    const gpa4 = grades.value ? toUS4(grades.system ?? "pct", grades.value) : 2.5;
    const sat = tests.find((t) => t.exam === "SAT")?.score ?? 0;
    const ielts = tests.find((t) => /IELTS|TOEFL|DET/i.test(t.exam))?.score ?? 0;
    const est = admissionEstimate({
      gpa4, sat, ielts, portfolioCount: profile.portfolioCount,
      essaysReady: profile.docCount > 0,
      targetRank: uni?.ranking ?? 50, acceptanceRate: uni?.acceptanceRate ?? null,
      avgGpa: uni?.avgGpa ?? 3.5, avgSat: uni?.avgSat ?? 0,
      testOptional: (parse<string[]>(uni?.tests ?? "[]", []) ?? []).some((t) => /optional/i.test(t)),
    });
    const narrative = await tryLLM([
      { role: "assistant", content: "You are UniPath's counselor. Given an explained admission estimate (factors + confidence band), write a 100-word honest reading: what the student controls, what is uncertain, and one concrete lever. Never promise admission, never call it a verdict." },
      { role: "user", content: JSON.stringify({ university: uni?.name ?? "target", band: est.band, factors: est.factors.map((f: any) => f.note) }) },
    ]);
    const result = { ...est, narrative, university: uni?.name ?? null, engine: narrative ? "model" : "heuristic" };
    await db.aiSession.create({ data: { userId: user.id, kind: "estimate", title: `Estimate — ${uni?.name ?? "general"}`, input: JSON.stringify({ universityId: uniId || null }), output: JSON.stringify(result), engine: result.engine } });
    await awardBadge(user.id, "estimate-run");
    return Response.json(result);
  }

  /* ——— Essay coach: rubric feedback, refuses to write ——— */
  if (action === "essay") {
    let text = String(b.text ?? "");
    let sourceDoc: string | null = null;
    // When the client references a vault doc (and sends the matching text), read
    // the stored version server-side — what gets analyzed is exactly what's saved.
    if (b.docId) {
      const doc = await db.vaultDoc.findUnique({ where: { id: String(b.docId) } }).catch(() => null);
      if (doc && doc.userId === user.id) { text = openVault(doc.content); sourceDoc = doc.name; }
    }
    if (text.trim().length < 120) return Response.json({ error: "Give the coach at least a few paragraphs (120+ characters) to read." }, { status: 400 });
    const h = essayRubric(text);
    const narrative = await tryLLM([
      { role: "assistant", content: "You are UniPath's essay coach. Analyze the student's draft. Structure: 1) one-sentence honest overall read, 2) 'What works' (2 bullets), 3) 'What to revise' (3 bullets, concrete, line-referencing). Rubric: hook, structure, specificity, voice, grammar. HARD RULE: never rewrite the essay, never write new paragraphs, never produce sentences the student could paste in. Only critique and point. Max 150 words." },
      { role: "user", content: text.slice(0, 6000) },
    ]);
    const result = { ...h, narrative, sourceDoc, engine: narrative ? "model" : "heuristic" };
    await db.aiSession.create({ data: { userId: user.id, kind: "essay", title: `Essay feedback — ${sourceDoc ?? `${text.slice(0, 40)}…`}`, input: JSON.stringify({ length: text.length, ...(sourceDoc ? { doc: sourceDoc } : {}) }), output: JSON.stringify(result), engine: result.engine } });
    await awardBadge(user.id, "essay-coached");
    return Response.json(result);
  }

  /* ——— Mock interview ——— */
  if (action === "interview") {
    const uniSlug = String(b.slug ?? "");
    const { bank, specific } = interviewBankFor(b.universityName ?? uniSlug);
    const questionIdx = Number(b.questionIdx ?? 0) % bank.length;
    const question = bank[questionIdx];
    const answer = String(b.answer ?? "").trim();
    let feedback: string | null = null;
    if (answer.length > 20) {
      feedback = await tryLLM([
        { role: "assistant", content: "You are a university admissions interviewer giving spoken-answer feedback. Structure: 1) content substance (did they answer the question?), 2) structure (STAR or claim-evidence-so-what), 3) delivery tips for speaking aloud. Encouraging but honest, max 120 words." },
        { role: "user", content: `Interview question: ${question}\nStudent answer: ${answer}` },
      ]);
      if (!feedback) {
        const words = answer.split(/\s+/).length;
        feedback = [
          words < 40 ? "Your answer was brief — aim for 60–120 words: enough room for a situation, an action, and a takeaway." : "Good length for a spoken answer.",
          answer.toLowerCase().includes("i ") ? "You kept it first-person — interviewers want the real you." : "Use more 'I' statements: what did YOU do?",
          /[0-9]/.test(answer) ? "Nice: you included a concrete detail or number." : "Add one specific number, name, or place to ground the answer.",
          "For delivery: end your last sentence with a downward inflection — it signals confidence rather than asking permission.",
        ].join(" ");
      }
    }
    return Response.json({ question, questionIdx, bank, specific, feedback, engine: feedback ? (feedback.length > 200 ? "model" : "heuristic") : null });
  }

  /* ——— Gap analysis ——— */
  if (action === "gap") {
    const grades = parse<any>(user.grades, {});
    const tests = parse<any[]>(user.tests, []);
    const uniId = String(b.universityId ?? "");
    const uni = uniId ? await db.university.findUnique({ where: { id: uniId } }).catch(() => null) : null;
    const h = gapAnalysis({
      gpa4: grades.value ? toUS4(grades.system ?? "pct", grades.value) : 2.5,
      avgGpa: uni?.avgGpa ?? 3.5, sat: tests.find((t) => t.exam === "SAT")?.score ?? 0,
      avgSat: uni?.avgSat ?? 0, portfolioCount: profile.portfolioCount, essayReady: profile.docCount > 0,
    });
    const narrative = await tryLLM([
      { role: "assistant", content: "You are UniPath's counselor. Turn this gap analysis into a motivating but honest 100-word 90-day plan summary. Address the student directly. No guarantees." },
      { role: "user", content: JSON.stringify(h) },
    ]);
    const result = { ...h, narrative, engine: narrative ? "model" : "heuristic" };
    await db.aiSession.create({ data: { userId: user.id, kind: "gap", title: "Gap analysis", input: JSON.stringify({ universityId: uniId || null }), output: JSON.stringify(result), engine: result.engine } });
    return Response.json(result);
  }

  /* ——— Roadmap generation (deterministic, editable) ——— */
  if (action === "plan") {
    const stage = user.stage || "exploring";
    const target = user.targetLevel || "bachelor";
    const exams = parse<any[]>(user.examTimeline, []);
    const q = (offset: number) => {
      const d = new Date(); d.setMonth(d.getMonth() + offset * 3);
      return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
    };
    const item = (id: string, label: string, tag: string, done = false) => ({ id, label, tag, done });
    const quarters = [
      { q: q(0), label: "Foundation", items: [
        item("p1", "Finalize 8-school shortlist (2 reach, 4 match, 2 safe)", "list"),
        item("p2", `Register + prep ${exams[0]?.exam ?? "required exams"}`, "tests"),
        item("p3", "Draft one master essay skeleton", "essays", profile.docCount > 0),
      ]},
      { q: q(1), label: "Testing & drafting", items: [
        item("p4", exams[0] ? `Sit ${exams[0].exam} (${exams[0].date ?? "scheduled"})` : "Sit required exams", "tests"),
        item("p5", "Request 2 recommendation letters (4+ weeks lead)", "recs"),
        item("p6", "Tailor 3 essays from skeleton", "essays"),
      ]},
      { q: q(2), label: "Submission", items: [
        item("p7", `Submit early round for first-choice ${target === "master" ? "programs" : "universities"}`, "apps"),
        item("p8", "Submit scholarship applications", "money"),
        item("p9", "Order official transcripts + translations", "docs"),
      ]},
      { q: q(3), label: "Decisions & launch", items: [
        item("p10", "Compare offers side-by-side", "decisions"),
        item("p11", "Visa paperwork + financial proof", "visa"),
        item("p12", "Housing, flights, pre-orientation", "move"),
      ]},
    ];
    return Response.json({ quarters, stage, engine: "heuristic" });
  }

  /* ——— Free-form "Ask UniPath" grounded helper ——— */
  if (action === "ask") {
    const question = String(b.question ?? "").slice(0, 800);
    const all = await db.university.findMany();
    const tokens = question.toLowerCase().split(/[\s,]+/).filter((t) => t.length > 2);
    const stop = new Set(["programs", "program", "university", "universities", "the", "and", "for", "with", "taught", "english", "cheap", "affordable", "best", "in", "of", "at", "a"]);
    const meaningful = tokens.filter((t) => !stop.has(t));
    const scored = all
      .map((u) => {
        const hay = `${u.name} ${u.country} ${u.city} ${u.fields} ${u.languages} ${u.description}`.toLowerCase();
        let s = 0;
        for (const t of meaningful) if (hay.includes(t)) s += 10;
        if (/(cheap|affordable|budget)/.test(question)) s += Math.max(0, (30000 - u.tuitionIntl) / 3000);
        if (/english/.test(question) && /english/i.test(u.languages)) s += 6;
        return { u, s };
      })
      .sort((a, b2) => b2.s - a.s)
      .slice(0, 24);
    const context = scored.map(({ u }) => `${u.name} (${u.country} · ${u.city}; fields: ${u.fields}; languages: ${u.languages}; intl tuition $${u.tuitionIntl}/yr; living $${u.livingCost}/yr${u.acceptanceRate ? `; acceptance ${u.acceptanceRate}%` : ""})`).join("\n");
    const answer = await tryLLM([
      { role: "assistant", content: "You are UniPath's honest search assistant. Answer briefly (max 130 words) using ONLY the university dataset provided. Reference actual universities from the dataset by name. If the dataset doesn't cover something, say so and suggest Atlas filters. Never invent universities or numbers." },
      { role: "user", content: `Dataset (ranked by relevance):\n${context}\n\nQuestion: ${question}` },
    ]);
    if (!answer) {
      return Response.json({ answer: null, engine: "none", message: "No language model is configured on this instance — but the Atlas search understands natural language. Try typing exactly that question into the Atlas search box; the facet engine handles affordability, language and field filters without a model." });
    }
    return Response.json({ answer, engine: "model" });
  }

  /* ——— Offer-letter import: paste the letter, get a prefill, stay the judge ——— */
  if (action === "parse-offer") {
    const text = String(b.text ?? "").slice(0, 12000).trim();
    if (text.length < 40) return Response.json({ error: "Paste a bit more of the letter — there's nothing to read yet." }, { status: 400 });

    // Pass 1: labeled heuristics. Works with no model configured; every hit
    // is surfaced to the student as a suggestion, never auto-saved.
    const found: Record<string, any> = {};
    const curSym: Record<string, string> = { "$": "USD", "€": "EUR", "£": "GBP", "₦": "NGN", "¥": "JPY", "₩": "KRW" };
    const currency = (/USD|US dollars/i.test(text) && "USD") || (/EUR|euros?/i.test(text) && "EUR") || (/GBP|pounds/i.test(text) && "GBP") || (/NGN|naira/i.test(text) && "NGN") || (Object.keys(curSym).find((s) => text.includes(s)) ?? null);
    const amountNear = (re: RegExp): number | null => {
      const m = text.match(re);
      if (!m) return null;
      const around = text.slice(Math.max(0, (m.index ?? 0) - 80), (m.index ?? 0) + 160);
      const amt = around.match(/(?:[$€£₦¥]\s?)([\d][\d,]*(?:\.\d+)?)|([\d][\d,]{2,}(?:\.\d+)?)\s?(?:USD|EUR|GBP|NGN)/);
      if (!amt) return null;
      const n = Number((amt[1] ?? amt[2]).replace(/,/g, ""));
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const tuition = amountNear(/tuition|cost of attendance|annual fee|per year fee/i);
    const scholarship = amountNear(/scholarship|award|grant|renewable|merit/i);
    const living = amountNear(/living|stipend|housing|accommodation|room and board/i);
    const intakeM = text.match(/(Fall|Spring|Summer|Autumn|Winter)\s*(Term|Semester|Intake)?\s*(20\d{2})/i);
    const conditional = /conditional (?:offer|admission|on|upon)|subject to/i.test(text);
    const uniM = text.split(/\n+/).map((l) => l.trim()).find((l) => /(University|College|Institute|Polytechnic|School)\b/i.test(l) && l.length < 90);
    const progM = text.match(/(?:Master of|Bachelor of|B\.?S\.?c?\.?|M\.?S\.?c?\.?|M\.?Eng|B\.?Eng|Ph\.?D\.?)\s+[A-Z][A-Za-z &-]+|(?:program(?:me)?)\s*[:\-]\s*([A-Z][A-Za-z &-]{3,60})/i);
    const decideM = text.match(/(?:by|before|no later than)\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})/i);
    const heuristic = {
      ...(currency ? { currency } : {}),
      ...(tuition ? { tuition } : {}),
      ...(scholarship ? { scholarshipAmount: scholarship } : {}),
      ...(living ? { living } : {}),
      ...(intakeM ? { intake: `${intakeM[1][0].toUpperCase()}${intakeM[1].slice(1).toLowerCase()} ${intakeM[3]}` } : {}),
      ...(uniM ? { universityName: uniM.replace(/^(Dear|From|Congratulations[^,\n]*[,—-]\s*)/i, "").replace(/\s*[!,].*$/, "").trim() } : {}),
      ...(progM ? { program: (progM[1] ?? progM[0]).trim().slice(0, 80) } : {}),
      ...(decideM ? { decideBy: new Date(decideM[1].replace(",", "")).toISOString().slice(0, 10) } : {}),
      conditional,
    };

    // Pass 2: the model, when present, reads the letter and fills the gaps.
    let model: Record<string, any> | null = null;
    const raw = await tryLLM([
      { role: "assistant", content: "Extract admission-offer facts from the letter text. Reply with ONLY a JSON object, no prose, using exactly these keys (omit any you cannot find in the text — never guess): universityName, program, degree (bachelor|master|phd), intake (like \"Fall 2027\"), tuition (number, year 1, in the letter's currency), living (number, year 1), currency (ISO code), scholarshipName, scholarshipAmount (number per year), scholarshipRenewable (boolean), conditional (boolean), decideBy (YYYY-MM-DD). HARD RULE: only values literally present or trivially derivable from the letter." },
      { role: "user", content: text.slice(0, 5000) },
    ]);
    if (raw) {
      try {
        const json = JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim());
        if (json && typeof json === "object") model = json;
      } catch { /* model output wasn't JSON — heuristics stand alone */ }
    }

    const merged: Record<string, any> = { ...heuristic };
    if (model) {
      for (const [k, v] of Object.entries(model)) {
        if (v === null || v === undefined || v === "") continue;
        merged[k] = k === "conditional" ? !!v : v;
      }
    }
    const FIELDS = ["universityName", "program", "degree", "intake", "tuition", "living", "currency", "scholarshipName", "scholarshipAmount", "conditional", "decideBy"];
    const present = FIELDS.filter((f) => merged[f] !== undefined && merged[f] !== "");
    const missing = FIELDS.filter((f) => !present.includes(f));
    return Response.json({
      parsed: merged,
      found: present,
      missing,
      engine: model ? "model" : "heuristic",
      note: "Every field here is a suggestion from your letter — check each number against the official invoice before you trust it.",
    });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
