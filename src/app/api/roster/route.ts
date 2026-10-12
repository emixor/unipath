import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, notify } from "@/lib/server-utils";
import { readBody, requiredId, dateOr400, boundedTrim } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";
import { computeCaseloadReadiness, type CaseloadReadinessRow } from "@/lib/caseload-readiness";
import type { ReadinessUniversity } from "@/lib/readiness";

export const runtime = "nodejs";

/**
 * Counselor desk — caseload workspace for counselor / advisor / admin roles.
 * Stats are computed live from real student data. Notes and flags are private
 * to the counselor. Wellbeing pulse is shown only when the student has
 * check-ins at all (and we never invent values).
 */
const DAY = 86400000;

async function me(req: NextRequest) { return currentUserFromRequest(req); }

const isCounselor = (role: string) => role === "counselor" || role === "admin";

/** Adapter from a DB university row to the readiness engine's input shape. */
function dbUniToReadiness(u: any, scholarshipCount: number): ReadinessUniversity {
  const parse = <T>(raw: unknown, fb: T): T => {
    if (Array.isArray(raw)) return raw as unknown as T;
    try { const v = JSON.parse(String(raw || "")); return v ?? fb; } catch { return fb; }
  };
  return {
    name: u.name, tuitionIntl: u.tuitionIntl, livingCost: u.livingCost,
    avgGpa: u.avgGpa, avgSat: u.avgSat,
    tests: parse<string[]>(u.tests, []), fields: parse<string[]>(u.fields, []),
    languages: parse<string[]>(u.languages, []), source: u.source,
    verifiedAt: u.verifiedAt ? new Date(u.verifiedAt).toISOString() : null,
    changeLog: parse<{ date: string }[]>(u.changeLog, []),
    scholarshipCount,
  };
}

function gradeSummary(gradesRaw: string) {
  const g = parse<{ system?: string; value?: number; max?: number }>(gradesRaw, {});
  if (!g.system || g.value == null) return "";
  const names: Record<string, string> = {
    us: "GPA", pct: "%", ib: "IB", alevel: "A-Level", abitur: "Abitur",
    bac: "Bac", cgpa10: "CGPA", gaokao: "Gaokao",
  };
  return `${g.value}${g.system === "pct" ? "%" : ""}/${g.max ?? ""} ${names[g.system] ?? g.system}`;
}

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isCounselor(user.role)) return Response.json({ error: "Counselor desk is for counselor or admin roles" }, { status: 403 });

  // ——— Moderation queue (UX-001): abuse reports filed by students ———
  // Visible to counselor/admin only; the reported user never sees reports.
  if (req.nextUrl.searchParams.get("reports") === "1") {
    const reports = await db.report.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        reporter: { select: { id: true, name: true } },
        reported: { select: { id: true, name: true } },
      },
    });
    return Response.json({ reports });
  }

  // ——— Cohort aggregates (MIN-CELL RULE) ———
  // Caseload-level numbers only when the caseload is big enough that no
  // individual can be re-identified from an average. Below 5 students the
  // server refuses to compute anything at all — the absence IS the feature,
  // so the client never has to trust itself to hide a number.
  if (req.nextUrl.searchParams.get("cohort") === "1") {
    const links = await db.rosterLink.findMany({
      where: { counselorId: user.id },
      select: { studentId: true, flag: true },
    });
    // (counselorId, studentId) is unique — but dedupe anyway so the privacy
    // guarantee holds even if the constraint ever changes.
    const studentIds = [...new Set(links.map((l) => l.studentId))];
    const n = studentIds.length;
    if (n < 5) return Response.json({ enough: false, n });

    const now = new Date();
    const [apps, tasks, rosterUsers] = await Promise.all([
      db.application.findMany({
        where: { userId: { in: studentIds } },
        select: { status: true, decision: true, deadline: true },
      }),
      db.task.findMany({ where: { userId: { in: studentIds } }, select: { done: true, due: true } }),
      db.user.findMany({ where: { id: { in: studentIds } }, select: { streakCount: true } }),
    ]);

    const stageDistribution: Record<string, number> = {};
    for (const a of apps) stageDistribution[a.status] = (stageDistribution[a.status] ?? 0) + 1;
    // "Submitted" matches the per-student desk stats: status submitted, or a
    // decision already recorded (a decided application was once submitted).
    const submitted = apps.filter((a) => a.status === "submitted" || a.status === "decision").length;
    const missedDeadlines = apps.filter(
      (a) => a.deadline && a.deadline.getTime() < now.getTime() && a.status !== "submitted" && a.status !== "decision",
    ).length;
    const openTasks = tasks.filter((t) => !t.done).length;
    const overdueTasks = tasks.filter((t) => !t.done && t.due && t.due.getTime() < now.getTime()).length;
    const flagCounts = {
      watch: links.filter((l) => l.flag === "watch").length,
      risk: links.filter((l) => l.flag === "risk").length,
      celebrate: links.filter((l) => l.flag === "celebrate").length,
    };
    const avgStreak = rosterUsers.length
      ? +(rosterUsers.reduce((s, u) => s + u.streakCount, 0) / rosterUsers.length).toFixed(1)
      : 0;
    const submittedRate = apps.length ? Math.round((submitted / apps.length) * 1000) / 10 : 0;

    return Response.json({
      enough: true, n, stageDistribution, submittedRate,
      offers: apps.filter((a) => a.decision === "offer").length,
      missedDeadlines, openTasks, overdueTasks, flagCounts, avgStreak,
    });
  }

  // ——— Per-student digest export (counselor work product) ———
  // GET /api/roster?digest=<studentId> → a portable Markdown briefing built
  // from the same desk data: profile, deadlines, readiness verdict, open
  // tasks, vault coverage, and open Atlas data flags on their universities.
  // Scoped to THIS counselor's caseload at the query level.
  const digestId = req.nextUrl.searchParams.get("digest");
  if (digestId) {
    const link = await db.rosterLink.findFirst({
      where: { counselorId: user.id, studentId: digestId },
      include: { student: { select: { name: true, country: true, city: true, field: true, stage: true, targetLevel: true, grades: true, tests: true, budgetBand: true } } },
    });
    if (!link) return Response.json({ error: "Not in your caseload" }, { status: 404 });

    const [studentApps, openTasks, docKinds, studentUnis] = await Promise.all([
      db.application.findMany({
        where: { userId: digestId },
        include: { university: { select: { id: true, name: true, country: true } } },
        orderBy: { deadline: "asc" },
      }),
      db.task.findMany({ where: { userId: digestId, done: false }, orderBy: { due: "asc" }, take: 20 }),
      db.vaultDoc.findMany({ where: { userId: digestId }, select: { kind: true } }),
      db.university.findMany({ where: { id: { in: (await db.application.findMany({ where: { userId: digestId }, select: { universityId: true } })).map((a) => a.universityId) } }, select: { id: true, name: true } }),
    ]);
    const openFlags = studentUnis.length
      ? await db.dataFlag.findMany({ where: { status: "open", universityId: { in: studentUnis.map((u) => u.id) } }, include: { university: { select: { name: true } } } })
      : [];

    const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
    const now = new Date();
    const lines: string[] = [];
    lines.push(`# Caseload digest — ${link.student.name}`);
    lines.push("");
    lines.push(`Generated ${now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · UniPath Counselor Desk`);
    lines.push("");
    lines.push(`**Profile:** ${link.student.country || "—"}${link.student.city ? ` · ${link.student.city}` : ""} · field: ${link.student.field || "—"} · target: ${link.student.targetLevel || "—"} · stage: ${link.student.stage || "—"} · budget band: ${link.student.budgetBand || "unset"}`);
    lines.push("");
    lines.push(`## Applications (${studentApps.length})`);
    for (const a of studentApps) {
      const days = a.deadline ? Math.ceil((new Date(a.deadline).getTime() - now.getTime()) / 86400000) : null;
      lines.push(`- **${a.university.name}** — ${a.program || "program TBD"} (${a.degree}, ${a.intake || "intake TBD"}) · status: ${a.status} · deadline: ${fmt(a.deadline)}${days !== null ? ` (${days}d)` : ""}${a.decision !== "none" ? ` · decision: ${a.decision}` : ""}`);
    }
    if (studentApps.length === 0) lines.push("- None tracked yet.");
    lines.push("");
    lines.push(`## Open tasks (${openTasks.length})`);
    for (const t of openTasks) lines.push(`- [ ] ${t.title}${t.due ? ` — due ${fmt(t.due)}` : ""}`);
    if (openTasks.length === 0) lines.push("- Nothing open.");
    lines.push("");
    const kinds = [...new Set(docKinds.map((d) => d.kind))];
    lines.push(`## Vault coverage`);
    lines.push(kinds.length ? kinds.map((k) => `\`${k}\``).join(" · ") : "No documents in the vault yet.");
    lines.push("");
    if (openFlags.length > 0) {
      lines.push(`## Open Atlas data flags on their universities`);
      for (const f of openFlags) lines.push(`- **${f.university.name}** (${f.field}): ${f.message.slice(0, 160)}${f.message.length > 160 ? "…" : ""}`);
      lines.push("");
    }
    lines.push("---");
    lines.push("_Built from live caseload data. Student work products (essays, notes) are NOT included by design — this digest covers status, not content._");

    return new Response(lines.join("\n"), {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="digest-${link.student.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${now.toISOString().slice(0, 10)}.md"`,
      },
    });
  }

  const links = await db.rosterLink.findMany({
    where: { counselorId: user.id },
    include: {
      student: { select: { id: true, name: true, avatarHue: true, country: true, city: true, field: true, stage: true, targetLevel: true, grades: true, tests: true, budgetBand: true, streakCount: true, lastActiveDay: true, visibility: true, verified: true } },
      notes: { orderBy: { createdAt: "desc" } },
    },
    orderBy: { createdAt: "asc" },
  });

  const studentIds = links.map((l) => l.studentId);
  const [apps, tasks, docs, checkIns, reviews, plans, annotations] = await Promise.all([
    db.application.findMany({
      where: { userId: { in: studentIds } },
      include: { university: { select: { id: true, name: true, country: true, slug: true } } },
      orderBy: { deadline: "asc" },
    }),
    db.task.findMany({ where: { userId: { in: studentIds } }, orderBy: [{ done: "asc" }, { due: "asc" }] }),
    db.vaultDoc.findMany({ where: { userId: { in: studentIds } }, select: { userId: true, kind: true } }),
    db.wellbeingCheckIn.findMany({ where: { userId: { in: studentIds }, day: { gte: new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10) } }, orderBy: { day: "desc" } }),
    db.docReview.findMany({
      where: { counselorId: user.id, studentId: { in: studentIds } },
      include: {
        doc: { select: { name: true } },
        _count: { select: { annotations: { where: { resolved: false } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    db.roadmapProposal.findMany({
      where: { studentId: { in: studentIds } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    // Desk insights: the counselor's own margin notes across the caseload.
    // Only they can author annotations on their rounds, so this is a mirror of
    // their own marking history — nothing here exposes another counselor's
    // material or document contents.
    db.docAnnotation.findMany({
      where: { round: { counselorId: user.id, studentId: { in: studentIds } } },
      include: { round: { select: { id: true, doc: { select: { name: true } }, student: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
  ]);

  // Caseload readiness needs the full Atlas row (tuition, tests, cohort
  // averages, provenance) for every university the caseload touches.
  const caseloadUniIds = [...new Set(apps.map((a) => a.universityId))];
  const [caseloadUnis, caseloadScholarships] = await Promise.all([
    db.university.findMany({ where: { id: { in: caseloadUniIds } } }),
    db.scholarship.findMany({ where: { universityId: { in: caseloadUniIds } }, select: { universityId: true } }),
  ]);
  const schCount = new Map<string, number>();
  for (const s of caseloadScholarships) schCount.set(s.universityId ?? "", (schCount.get(s.universityId ?? "") ?? 0) + 1);
  const uniById = new Map<string, ReadinessUniversity>(caseloadUnis.map((u) => [u.id, dbUniToReadiness(u, schCount.get(u.id) ?? 0)]));
  const readinessByStudent = computeCaseloadReadiness(
    links.map((l) => l.student as any),
    apps.map((a) => ({ id: a.id, userId: a.userId, program: a.program, degree: a.degree, status: a.status, deadline: a.deadline, universityId: a.universityId })),
    docs,
    tasks.map((t) => ({ userId: t.userId, applicationId: t.applicationId, done: t.done, due: t.due })),
    uniById,
  );

  const students = links.map((link) => {
    const s = link.student;
    const myApps = apps.filter((a) => a.userId === s.id);
    const myTasks = tasks.filter((t) => t.userId === s.id);
    const myDocs = docs.filter((d) => d.userId === s.id);
    const myChecks = checkIns.filter((c) => c.userId === s.id);
    const myReviews = reviews.filter((r) => r.studentId === s.id);
    const pendingReviews = myReviews.filter((r) => r.status === "requested");
    const myPlans = plans.filter((p) => p.studentId === s.id);
    const pendingPlans = myPlans.filter((p) => p.status === "pending");

    const upcoming = myApps
      .filter((a) => a.deadline && a.status !== "decision")
      .sort((a, b) => +new Date(a.deadline!) - +new Date(b.deadline!));
    const nextDeadline = upcoming[0]
      ? {
          university: upcoming[0].university.name,
          program: upcoming[0].program,
          deadline: upcoming[0].deadline!.toISOString(),
          days: Math.ceil((upcoming[0].deadline!.getTime() - Date.now()) / DAY),
        }
      : null;

    const open = myTasks.filter((t) => !t.done);
    const overdue = open.filter((t) => t.due && t.due.getTime() < Date.now());

    // Honest, rule-based attention signals — each states why it fired.
    const signals: string[] = [];
    if (overdue.length) signals.push(`${overdue.length} overdue task${overdue.length > 1 ? "s" : ""}`);
    if (nextDeadline && nextDeadline.days <= 7) signals.push(`deadline in ${nextDeadline.days} days — application not submitted yet`);
    if (open.length >= 8) signals.push(`${open.length} open tasks — heaviest load in your caseload`);
    const idleDays = s.lastActiveDay ? Math.floor((Date.now() - new Date(s.lastActiveDay + "T12:00:00Z").getTime()) / DAY) : null;
    if (idleDays != null && idleDays >= 4) signals.push(`away for ${idleDays} days`);
    if (pendingReviews.length) signals.push(`${pendingReviews.length} shared draft${pendingReviews.length > 1 ? "s" : ""} awaiting your review`);
    if (pendingPlans.length) signals.push(`roadmap plan “${pendingPlans[0].title}” waiting for their OK`);

    const byStatus: Record<string, number> = {};
    for (const a of myApps) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;

    // Wellbeing pulse: 7-day averages, only if the student has check-ins AND
    // their per-section visibility doesn't mark wellbeing private.
    const vis = parse<Record<string, string>>(s.visibility, {});
    const wellbeingShared = vis.wellbeing !== "private";
    const pulse = wellbeingShared && myChecks.length
      ? {
          days: myChecks.length,
          mood: +(myChecks.reduce((x, c) => x + c.mood, 0) / myChecks.length).toFixed(1),
          load: +(myChecks.reduce((x, c) => x + c.load, 0) / myChecks.length).toFixed(1),
          lastNote: myChecks[0].note ?? "",
        }
      : null;

    return {
      linkId: link.id,
      flag: link.flag,
      linkedAt: link.createdAt,
      student: {
        id: s.id, name: s.name, avatarHue: s.avatarHue, country: s.country, city: s.city,
        field: s.field, stage: s.stage, level: s.targetLevel, verified: s.verified,
        grade: gradeSummary(s.grades), streak: s.streakCount, lastActiveDay: s.lastActiveDay,
      },
      // One readiness computation on their next-dated application — same
      // engine the student sees, no counselor-only spin, null when they have
      // nothing dated (absence is not a score).
      readiness: readinessByStudent.get(s.id) ?? null,
      stats: {
        apps: myApps.length,
        byStatus,
        submitted: myApps.filter((a) => a.status === "submitted" || a.status === "decision").length,
        decisions: myApps.filter((a) => a.decision !== "none").length,
        offers: myApps.filter((a) => a.decision === "offer").length,
        docs: myDocs.length,
        openTasks: open.length,
        overdueTasks: overdue.length,
      },
      nextDeadline,
      signals,
      pulse,
      reviews: myReviews.slice(0, 12).map((r) => ({
        id: r.id, docId: r.docId, docName: r.doc.name, requestNote: r.requestNote,
        status: r.status, createdAt: r.createdAt, reviewedAt: r.reviewedAt,
        openNotes: r._count.annotations,
      })),
      plans: myPlans.slice(0, 6).map((p) => ({
        id: p.id, title: p.title, templateId: p.templateId, status: p.status,
        createdAt: p.createdAt, respondedAt: p.respondedAt,
        mine: p.counselorId === user.id,
      })),
      applications: myApps.map((a) => ({
        id: a.id, university: a.university.name, program: a.program, status: a.status,
        decision: a.decision, deadline: a.deadline?.toISOString() ?? null,
      })),
      // Open tasks, latest assignments first — provenance included so the
      // counselor can tell what they assigned from what the student wrote.
      tasks: myTasks.filter((t) => !t.done).slice(0, 10).map((t) => ({
        id: t.id, title: t.title, due: t.due?.toISOString() ?? null,
        assignedBy: t.assignedBy, assignedById: t.assignedById, assignedAt: t.assignedAt?.toISOString() ?? null,
      })),
      notes: link.notes.map((n) => ({ id: n.id, body: n.body, pinned: n.pinned, createdAt: n.createdAt })),
    };
  });

  // Suggestable students: everyone with a student-ish role not yet on the desk.
  const suggestable = await db.user.findMany({
    where: { id: { notIn: [...studentIds, user.id] }, role: { in: ["student", "alumni"] } },
    select: { id: true, name: true, avatarHue: true, country: true, field: true, stage: true },
    orderBy: { name: "asc" },
    take: 12,
  });

  const deadlinesSoon = students.filter((s) => s.nextDeadline && s.nextDeadline.days >= 0 && s.nextDeadline.days <= 14).length;
  const flagged = students.filter((s) => s.flag === "watch" || s.flag === "risk").length;

  // Caseload readiness distribution — honest buckets, computed from the same
  // engine. Students with nothing dated are counted as "undated", never as
  // "at risk".
  const readinessRows = students.map((s) => s.readiness).filter(Boolean) as CaseloadReadinessRow[];
  const readinessDistribution = {
    steady: readinessRows.filter((r) => r.status === "steady").length,
    unknowns: readinessRows.filter((r) => r.status === "unknowns").length,
    attention: readinessRows.filter((r) => r.status === "attention").length,
    undated: students.length - readinessRows.length,
    attentionList: students
      .filter((s) => s.readiness?.status === "attention")
      .slice(0, 4)
      .map((s) => ({
        name: s.student.name, studentId: s.student.id,
        university: s.readiness!.university,
        gaps: s.readiness!.counts.gap,
        unknowns: s.readiness!.counts.unknown,
        topAction: s.readiness!.topActions[0] ?? "",
      })),
  };

  // ——— Desk insights: honest reflection on YOUR OWN marking history ———
  // Passages you pinned more than once (exact normalized quote), and the docs
  // that collect the most notes. Pattern-spotting, not a score.
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const passageGroups = new Map<string, { quote: string; count: number; students: Set<string> }>();
  const docGroups = new Map<string, { doc: string; student: string; count: number }>();
  for (const a of annotations) {
    const q = norm(a.quote).slice(0, 90);
    if (q.length >= 12) {
      const g = passageGroups.get(q) ?? { quote: a.quote.replace(/\s+/g, " ").trim().slice(0, 90), count: 0, students: new Set<string>() };
      g.count += 1;
      g.students.add(a.round.student.name);
      passageGroups.set(q, g);
    }
    const key = a.round.id;
    const d = docGroups.get(key) ?? { doc: a.round.doc.name, student: a.round.student.name, count: 0 };
    d.count += 1;
    docGroups.set(key, d);
  }
  const insights = {
    notes: { total: annotations.length, open: annotations.filter((a) => !a.resolved).length },
    docs: [...docGroups.values()].sort((x, y) => y.count - x.count).slice(0, 3),
    passages: [...passageGroups.values()]
      .filter((g) => g.count >= 2)
      .sort((x, y) => y.count - x.count)
      .slice(0, 3)
      .map((g) => ({ quote: g.quote, count: g.count, students: [...g.students].slice(0, 3) })),
  };

  return Response.json({
    students,
    suggestable,
    insights,
    readinessDistribution,
    summary: {
      students: students.length,
      appsInFlight: students.reduce((n, s) => n + s.stats.apps - s.stats.submitted, 0),
      deadlinesSoon,
      flagged,
      totalOffers: students.reduce((n, s) => n + s.stats.offers, 0),
    },
  });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isCounselor(user.role)) return Response.json({ error: "Counselor desk is for counselor or admin roles" }, { status: 403 });
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  if (b.action === "link") {
    if (!b.studentId) return Response.json({ error: "Missing studentId" }, { status: 400 });
    const student = await db.user.findUnique({ where: { id: b.studentId } });
    if (!student) return Response.json({ error: "Student not found" }, { status: 400 });
    const link = await db.rosterLink.upsert({
      where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } },
      create: { counselorId: user.id, studentId: b.studentId },
      update: {},
      include: { student: { select: { id: true, name: true, avatarHue: true } } },
    });
    await db.notification.create({
      data: { userId: student.id, kind: "system", title: "You have a new counselor on UniPath", body: `${user.name} added you to their caseload.`, ref: "dashboard" },
    });
    return Response.json({ link: { id: link.id, flag: link.flag, student: link.student } }, { status: 201 });
  }

  if (b.action === "note") {
    if (!b.studentId || !b.body?.trim()) return Response.json({ error: "Note needs a student and a body" }, { status: 400 });
    let link = await db.rosterLink.findUnique({ where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } } });
    if (!link) link = await db.rosterLink.create({ data: { counselorId: user.id, studentId: b.studentId } });
    const note = await db.counselorNote.create({ data: { linkId: link.id, body: b.body.trim().slice(0, 4000), pinned: !!b.pinned } });
    return Response.json({ note: { id: note.id, body: note.body, pinned: note.pinned, createdAt: note.createdAt } }, { status: 201 });
  }

  // Counselor assigns a task into the student's real workspace. The task is
  // the student's to run (they own done/delete); we only author it + notify.
  if (b.action === "task") {
    if (!b.studentId || !b.title?.trim()) return Response.json({ error: "Task needs a student and a title" }, { status: 400 });
    const student = await db.user.findUnique({ where: { id: b.studentId } });
    if (!student || !student.role.includes("student")) return Response.json({ error: "Student not found" }, { status: 400 });
    const link = await db.rosterLink.upsert({
      where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } },
      create: { counselorId: user.id, studentId: b.studentId },
      update: {},
    });
    let taskDue: Date | null = null;
    const badTaskDate = dateOr400(b.due, (d) => { taskDue = d; });
    if (badTaskDate) return badTaskDate;
    const task = await db.task.create({
      data: {
        userId: b.studentId,
        title: b.title.trim().slice(0, 240),
        detail: typeof b.detail === "string" ? b.detail.slice(0, 2000) : "",
        applicationId: b.applicationId || null,
        estimateMins: Number(b.estimateMins ?? 0),
        due: taskDue,
        assignedBy: user.name, assignedById: user.id, assignedAt: new Date(),
      },
    });
    await db.notification.create({
      data: {
        userId: b.studentId, kind: "task",
        title: `${user.name} assigned you a task`,
        body: task.title, ref: "applications",
      },
    });
    return Response.json({ task: { id: task.id, title: task.title, due: task.due?.toISOString() ?? null, assignedBy: task.assignedBy, assignedById: task.assignedById, assignedAt: task.assignedAt?.toISOString() ?? null }, linkId: link.id }, { status: 201 });
  }

  if (b.action === "flag") {
    if (!b.studentId || !["none", "watch", "risk", "celebrate"].includes(b.flag)) return Response.json({ error: "Flag must be none | watch | risk | celebrate" }, { status: 400 });
    let link = await db.rosterLink.findUnique({ where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } } });
    if (!link) link = await db.rosterLink.create({ data: { counselorId: user.id, studentId: b.studentId } });
    const updated = await db.rosterLink.update({ where: { id: link.id }, data: { flag: b.flag } });
    return Response.json({ link: { id: updated.id, flag: updated.flag } });
  }

  // Broadcast announcement (counselor → their caseload). One notification per
  // DISTINCT linked student, kind "announce", ref "dashboard"; the counselor
  // themself is never notified. Rate-limited hard: 5 sends per hour.
  if (b.action === "announce") {
    const limited = await limitOr429(req, `u:${user.id}:announce`, 5, 3_600_000);
    if (limited) return limited;
    const title = boundedTrim(b.title, 120);
    const body = boundedTrim(b.body, 600);
    if (title.length < 4 || body.length < 4) {
      return Response.json({ error: "Title and body each need at least 4 characters (max 120 and 600)." }, { status: 400 });
    }
    const links = await db.rosterLink.findMany({ where: { counselorId: user.id }, select: { studentId: true } });
    const studentIds = [...new Set(links.map((l) => l.studentId))];
    for (const sid of studentIds) {
      await notify(sid, "announce", title, body, "dashboard");
    }
    return Response.json({ sent: studentIds.length });
  }

  // UX-001 moderation: resolve/dismiss an abuse report. Status-only mutation.
  if (b.action === "resolve-report") {
    const reportId = requiredId(b.reportId);
    if (!reportId) return Response.json({ error: "Missing report id" }, { status: 400 });
    if (!["resolved", "dismissed"].includes(b.status)) return Response.json({ error: "Status must be resolved | dismissed" }, { status: 400 });
    const updated = await db.report.update({ where: { id: reportId }, data: { status: b.status } }).catch(() => null);
    if (!updated) return Response.json({ error: "Report not found" }, { status: 404 });
    return Response.json({ ok: true, report: { id: updated.id, status: updated.status } });
  }

  return Response.json({ error: "Unknown action — use link | note | flag" }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isCounselor(user.role)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (b.noteId) {
    const note = await db.counselorNote.findUnique({ where: { id: b.noteId }, include: { link: true } });
    if (!note || note.link.counselorId !== user.id) return Response.json({ error: "Note not found" }, { status: 404 });
    const updated = await db.counselorNote.update({
      where: { id: b.noteId },
      data: {
        pinned: b.pinned !== undefined ? !!b.pinned : note.pinned,
        body: typeof b.body === "string" && b.body.trim() ? b.body.trim().slice(0, 4000) : note.body,
      },
    });
    return Response.json({ note: { id: updated.id, body: updated.body, pinned: updated.pinned, createdAt: updated.createdAt } });
  }
  return Response.json({ error: "Missing noteId" }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isCounselor(user.role)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (b.noteId) {
    const note = await db.counselorNote.findUnique({ where: { id: b.noteId }, include: { link: true } });
    if (!note || note.link.counselorId !== user.id) return Response.json({ error: "Note not found" }, { status: 404 });
    await db.counselorNote.delete({ where: { id: b.noteId } });
    return Response.json({ ok: true });
  }
  if (b.taskId) {
    // A counselor can only retract a task they authored, and only while it's
    // still open — once the student owns the work, it stays their call.
    const task = await db.task.findUnique({ where: { id: b.taskId } });
    if (!task || task.assignedById !== user.id) return Response.json({ error: "Task not found or not yours" }, { status: 404 });
    if (task.done) return Response.json({ error: "That task is already done — it belongs to their history now" }, { status: 409 });
    await db.task.delete({ where: { id: b.taskId } });
    return Response.json({ ok: true });
  }
  if (b.studentId) {
    const link = await db.rosterLink.findUnique({ where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } } });
    if (!link) return Response.json({ error: "Student not on your desk" }, { status: 404 });
    await db.rosterLink.delete({ where: { id: link.id } });
    return Response.json({ ok: true });
  }
  return Response.json({ error: "Missing noteId, taskId or studentId" }, { status: 400 });
}
