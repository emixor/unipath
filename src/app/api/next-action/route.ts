import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse } from "@/lib/server-utils";

export const runtime = "nodejs";

/**
 * Feature D — Next-Best-Action engine.
 *
 * GET /api/next-action → the single highest-value next action for THIS
 * student, scored deterministically (deadline proximity × open tasks × vault
 * gaps) from their real applications, tasks and documents. No LLM, no
 * fabricated urgency: nothing to act on → an honest "you're on top of it".
 */

interface Action {
  kind: "deadline" | "task" | "document" | "profile";
  title: string;
  detail: string;
  score: number; // 0..100 — higher = do this first
  reason: string;
  ref: string;
  due?: string | null;
}

const DAY = 86_400_000;

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const actions: Action[] = [];

  if (!user.onboarded) {
    actions.push({
      kind: "profile",
      title: "Finish your profile setup",
      detail: "Two minutes — grades, tests and budget. Every plan and readiness check gets sharper with them.",
      score: 92,
      reason: "The profile is the basis for every other recommendation.",
      ref: "profile",
      due: null,
    });
  }

  const [apps, tasks, docs] = await Promise.all([
    db.application.findMany({
      where: { userId: user.id },
      include: { university: { select: { name: true, slug: true, deadlines: true } } },
      orderBy: { deadline: "asc" },
    }),
    db.task.findMany({ where: { userId: user.id, done: false }, orderBy: [{ due: "asc" }, { createdAt: "asc" }], take: 40 }),
    db.vaultDoc.findMany({ where: { userId: user.id }, select: { kind: true } }),
  ]);

  if (apps.length === 0 && !user.onboarded) {
    return Response.json({
      action: {
        kind: "profile" as const,
        title: "Add your first school",
        detail: "Open the Atlas, shortlist 2–3 universities, and your readiness engine switches on.",
        score: 100,
        reason: "No applications yet — nothing else can be scored.",
        ref: "atlas",
        due: null,
      },
      alternates: [],
    });
  }

  // 1) Deadline proximity — the irreplaceable clock.
  // BUG-1 (R21 QA): the student's OWN deadline wins; published intake
  // deadlines are only a fallback (and are labeled as such).
  for (const a of apps) {
    if (a.status === "submitted" || a.status === "decision") continue;
    const own = a.deadline ? a.deadline.toISOString().slice(0, 10) : null;
    let next = own;
    let published = false;
    if (!next) {
      const dls = parse<{ date: string }[]>(a.university.deadlines, []);
      next = dls.map((d) => d.date).sort()[0] ?? null;
      published = !!next;
    }
    if (!next) continue;
    const days = Math.ceil((Date.parse(next) - Date.now()) / DAY);
    if (Number.isNaN(days) || days < 0 || days > 120) continue;
    const urgency = days <= 7 ? 100 : days <= 14 ? 88 : days <= 30 ? 72 : days <= 60 ? 55 : 40;
    actions.push({
      kind: "deadline",
      title: `${a.university.name} deadline in ${days} ${days === 1 ? "day" : "days"}`,
      detail: a.status === "shortlisted" ? "Still shortlisted — decide soon or move it out of the way." : `Status: ${a.status}. Close the remaining gaps.`,
      score: urgency,
      reason: published
        ? `Published intake deadline ${next} — ${days} days out. Set your own date in the Command Center to make this yours.`
        : `Deadline ${next} — ${days} days out (a clock, not a guess).`,
      ref: "applications",
      due: next,
    });
  }

  // 2) Open tasks by due date (user-authored — highest intent).
  for (const t of tasks.slice(0, 8)) {
    const days = t.due ? Math.ceil((t.due.getTime() - Date.now()) / DAY) : null;
    const urgency = days === null ? 42 : days < 0 ? 90 : days <= 3 ? 82 : days <= 7 ? 70 : days <= 14 ? 55 : 38;
    actions.push({
      kind: "task",
      title: t.title,
      detail: t.detail || (t.due ? `Due ${t.due.toISOString().slice(0, 10)}.` : "No due date — a quick win if you have 15 minutes."),
      score: urgency,
      reason: days === null ? "Open task without a date — schedule it or drop it." : days < 0 ? `Overdue by ${-days} day(s).` : `Due in ${days} day(s).`,
      ref: "applications",
      due: t.due ? t.due.toISOString() : null,
    });
  }

  // 3) Vault coverage — transcripts/essays missing for active applications.
  const kinds = new Set(docs.map((d) => d.kind));
  if (apps.length > 0) {
    if (!kinds.has("transcript")) {
      actions.push({
        kind: "document",
        title: "Add your transcript to the vault",
        detail: "Counselors can't review readiness without it — it stays encrypted and yours.",
        score: 60,
        reason: "Active applications with no transcript on file.",
        ref: "documents",
        due: null,
      });
    }
    if (!kinds.has("essay") && apps.some((a) => a.status !== "shortlisted")) {
      actions.push({
        kind: "document",
        title: "Draft (or import) your main essay",
        detail: "The essay coach reviews structure and rubric fit — it never writes for you.",
        score: 52,
        reason: "Applications past shortlisting usually need an essay.",
        ref: "documents",
        due: null,
      });
    }
  }

  actions.sort((a, b) => b.score - a.score);
  const [top, ...rest] = actions;
  if (!top) {
    return Response.json({
      action: {
        kind: "profile" as const,
        title: "You're on top of it",
        detail: "No deadlines inside 120 days and no open tasks. Enjoy the margin — check the Atlas for next cycle.",
        score: 10,
        reason: "Nothing urgent scored above threshold.",
        ref: "atlas",
        due: null,
      },
      alternates: [],
    });
  }
  return Response.json({ action: top, alternates: rest.slice(0, 2) });
}
