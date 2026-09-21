import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, awardBadge } from "@/lib/server-utils";
import { tryLLM, essayRubric, admissionEstimate, profileAudit, gapAnalysis, interviewBankFor } from "@/lib/ai";
import { toUS4 } from "@/lib/grades";
import { llmStatus } from "@/lib/ai";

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
  const b = await req.json().catch(() => ({}));
  const action = b.action as string;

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
    const uni = b.universityId ? await db.university.findUnique({ where: { id: b.universityId } }) : null;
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
    await db.aiSession.create({ data: { userId: user.id, kind: "estimate", title: `Estimate — ${uni?.name ?? "general"}`, input: JSON.stringify({ universityId: b.universityId }), output: JSON.stringify(result), engine: result.engine } });
    await awardBadge(user.id, "estimate-run");
    return Response.json(result);
  }

  /* ——— Essay coach: rubric feedback, refuses to write ——— */
  if (action === "essay") {
    const dec = (s: string) => { try { return Buffer.from(s, "base64").toString("utf8"); } catch { return s; } };
    let text = String(b.text ?? "");
    let sourceDoc: string | null = null;
    // When the client references a vault doc (and sends the matching text), read
    // the stored version server-side — what gets analyzed is exactly what's saved.
    if (b.docId) {
      const doc = await db.vaultDoc.findUnique({ where: { id: String(b.docId) } });
      if (doc && doc.userId === user.id) { text = dec(doc.content); sourceDoc = doc.name; }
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
    const uni = b.universityId ? await db.university.findUnique({ where: { id: b.universityId } }) : null;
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
    await db.aiSession.create({ data: { userId: user.id, kind: "gap", title: "Gap analysis", input: JSON.stringify({ universityId: b.universityId }), output: JSON.stringify(result), engine: result.engine } });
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

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
