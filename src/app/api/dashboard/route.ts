import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, serializeUser } from "@/lib/server-utils";
import { scanDeadlines } from "@/lib/deadline-radar";
import { computeCaseloadReadiness } from "@/lib/caseload-readiness";

export const runtime = "nodejs";

const parseJsonArr = (raw: string | null | undefined): string[] => {
  try { const a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
};

export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const [applications, tasks, badges, roadmap, portfolioCount, docsCount, events, storiesCount, connections, pendingOffers, activePact, recentCheckIns] = await Promise.all([
    db.application.findMany({ where: { userId: me.id }, include: { university: { select: { name: true, country: true, city: true, slug: true } } }, orderBy: { deadline: "asc" } }),
    db.task.findMany({ where: { userId: me.id }, orderBy: [{ done: "asc" }, { due: "asc" }] }),
    db.badge.findMany({ where: { userId: me.id }, orderBy: { earnedAt: "desc" } }),
    db.roadmap.findFirst({ where: { userId: me.id }, orderBy: { updatedAt: "desc" } }),
    db.portfolioEntry.count({ where: { userId: me.id } }),
    db.vaultDoc.count({ where: { userId: me.id } }),
    db.event.findMany({ where: { startAt: { gte: new Date() } }, include: { host: { select: { id: true, name: true, avatarHue: true } }, rsvps: { where: { userId: me.id } } }, orderBy: { startAt: "asc" }, take: 4 }),
    db.post.count({ where: { isStory: true } }),
    db.follow.count({ where: { followerId: me.id } }),
    db.offer.findMany({ where: { userId: me.id, decision: "pending" }, include: { university: { select: { name: true } } }, orderBy: { decideBy: "asc" }, take: 1 }),
    db.studyPact.findFirst({
      where: { active: true, OR: [{ initiatorId: me.id }, { partnerId: me.id }] },
      include: {
        initiator: { select: { id: true, name: true, avatarHue: true, verified: true } },
        partner: { select: { id: true, name: true, avatarHue: true, verified: true } },
      },
    }),
    db.wellbeingCheckIn.findMany({ where: { userId: me.id }, orderBy: { day: "desc" }, take: 4 }),
  ]);

  // Wellbeing strip: today's state + gentle re-anchor prompt if drifted.
  const dayKey = (d = new Date()) => { const t = new Date(d); t.setHours(12, 0, 0, 0); return t.toISOString().slice(0, 10); };
  const todayEntry = recentCheckIns.find((c) => c.day === dayKey()) ?? null;
  let wellbeingNudge: { days: number } | null = null;
  if (!todayEntry && recentCheckIns.length) {
    const gap = Math.round((new Date(dayKey()).getTime() - new Date(recentCheckIns[0].day + "T12:00:00Z").getTime()) / 86400000);
    if (gap >= 3) wellbeingNudge = { days: gap };
  }

  // Deadline radar: idempotent stage notifications + watchlist for the strip.
  let radar: Awaited<ReturnType<typeof scanDeadlines>>["radar"] = [];
  try {
    radar = (await scanDeadlines(me.id)).radar;
  } catch {
    // The radar must never take the dashboard down — absence of reminders is
    // recoverable, a broken dashboard is not.
  }

  const withDeadlines = applications.filter((a) => a.deadline);
  const next14 = withDeadlines.filter((a) => {
    const d = Math.ceil((a.deadline!.getTime() - Date.now()) / 86400000);
    return d >= 0 && d <= 14;
  });
  const urgent = withDeadlines
    .filter((a) => a.deadline!.getTime() > Date.now())
    .slice(0, 4)
    .map((a) => ({ id: a.id, name: a.university.name, program: a.program, deadline: a.deadline!.toISOString(), days: Math.ceil((a.deadline!.getTime() - Date.now()) / 86400000) }));

  const openTasks = tasks.filter((t) => !t.done);
  const overdue = openTasks.filter((t) => t.due && t.due.getTime() < Date.now());
  const todayTasks = openTasks.filter((t) => t.due && t.due.toDateString() === new Date().toDateString());

  const feed = await db.post.findMany({
    include: { author: { select: { id: true, name: true, avatarHue: true, verified: true, role: true, country: true } }, _count: { select: { comments: true } } },
    orderBy: { createdAt: "desc" }, take: 5,
  });

  const base = {
    user: serializeUser(me, true),
    stats: {
      applications: applications.length,
      submitted: applications.filter((a) => ["submitted", "decision"].includes(a.status)).length,
      offers: applications.filter((a) => a.decision === "offer").length,
      portfolioCount, docsCount, storiesCount, connections,
      streak: me.streakCount,
      badges: badges.map((b) => ({ code: b.code, earnedAt: b.earnedAt })),
    },
    urgent,
    radar,
    deadlineAlert: next14.length >= 3 ? { count: next14.length, window: 14, order: next14.map((a) => ({ name: a.university.name, deadline: a.deadline!.toISOString() })) } : null,
    offerNudge: pendingOffers.length ? { university: pendingOffers[0].university.name, decideBy: pendingOffers[0].decideBy?.toISOString() ?? null } : null,
    pact: activePact ? (() => {
      const iAmInitiator = activePact.initiatorId === me.id;
      const other = iAmInitiator ? activePact.partner : activePact.initiator;
      const mine = parseJsonArr(iAmInitiator ? activePact.checkInsInitiator : activePact.checkInsPartner);
      const theirs = parseJsonArr(iAmInitiator ? activePact.checkInsPartner : activePact.checkInsInitiator);
      const theirRestDays = parseJsonArr(iAmInitiator ? activePact.restDaysPartner : activePact.restDaysInitiator);
      const today = new Date().toISOString().slice(0, 10);
      const monday = (() => { const m = new Date(); const dow = (m.getDay() + 6) % 7; m.setDate(m.getDate() - dow); m.setHours(0, 0, 0, 0); return m; })();
      const days: string[] = [];
      for (let i = 0; i < 7; i++) { const d = new Date(monday); d.setDate(d.getDate() + i); days.push(d.toISOString().slice(0, 10)); }
      return {
        id: activePact.id, goal: activePact.goal, days,
        other: { id: other.id, name: other.name, avatarHue: other.avatarHue },
        checkedInToday: mine.includes(today),
        myCheckIns: mine, theirCheckIns: theirs,
        // Rest-first pact: if today is their chosen rest day, the dashboard
        // says so — rest is communicated, never rendered as a miss.
        otherRestToday: theirRestDays.includes(today),
        otherRestDays: theirRestDays,
      };
    })() : null,
    tasks: { open: openTasks.slice(0, 6).map((t) => ({ id: t.id, title: t.title, due: t.due?.toISOString() ?? null, done: t.done, estimateMins: t.estimateMins, assignedBy: t.assignedBy })), overdue: overdue.length, today: todayTasks.length, totalOpen: openTasks.length },
    roadmap: roadmap ? { title: roadmap.title, quarters: parse<any[]>(roadmap.quarters, []), targetDate: roadmap.targetDate, goal: roadmap.goal } : null,
    events: events.map((e) => ({ id: e.id, title: e.title, startAt: e.startAt, kind: e.kind, mode: e.mode, hue: 0, host: e.host, joined: e.rsvps.length > 0 })),
    feed: feed.map((p) => ({
      id: p.id, content: p.content, createdAt: p.createdAt, isStory: p.isStory, anonymous: p.anonymous,
      likeCount: p.likeCount, commentCount: p._count.comments,
      author: p.anonymous ? { id: "anon", name: "Anonymous", avatarHue: 120, verified: "none", role: "student", country: "" } : p.author,
    })),
    activity: await db.dailyActivity.findMany({ where: { userId: me.id }, orderBy: { day: "asc" } }),
    wellbeing: {
      today: todayEntry ? { mood: todayEntry.mood, energy: todayEntry.energy, load: todayEntry.load, note: todayEntry.note } : null,
      last4: recentCheckIns.map((c) => ({ day: c.day, mood: c.mood, energy: c.energy, load: c.load })),
      nudge: wellbeingNudge,
    },
  };

  async function rosterSummary() {
    if (!me || (me.role !== "counselor" && me.role !== "admin")) return null;
    const links = await db.rosterLink.findMany({ where: { counselorId: me.id }, select: { studentId: true, flag: true } });
    const ids = links.map((l) => l.studentId);
    const emptyReadiness = { steady: 0, unknowns: 0, attention: 0, undated: 0 };
    if (!ids.length) return { students: 0, deadlinesSoon: 0, flagged: 0, notes: 0, next: [] as { name: string; university: string; days: number }[], readiness: emptyReadiness };
    const [apps, noteCount, students, docs, tasks] = await Promise.all([
      db.application.findMany({ where: { userId: { in: ids }, deadline: { not: null }, status: { not: "decision" } }, include: { user: { select: { name: true } }, university: { select: { name: true } } }, orderBy: { deadline: "asc" }, take: 40 }),
      db.counselorNote.count({ where: { link: { counselorId: me.id } } }),
      db.user.findMany({ where: { id: { in: ids } }, select: { id: true, grades: true, tests: true, budgetBand: true, field: true } }),
      db.vaultDoc.findMany({ where: { userId: { in: ids } }, select: { userId: true, kind: true } }),
      db.task.findMany({ where: { userId: { in: ids }, done: false }, select: { userId: true, applicationId: true, done: true, due: true } }),
    ]);
    const next = apps
      .map((a) => ({ name: a.user.name, university: a.university.name, days: Math.ceil((a.deadline!.getTime() - Date.now()) / 86400000) }))
      .filter((a) => a.days >= 0 && a.days <= 21)
      .sort((a, b) => a.days - b.days)
      .slice(0, 3);
    // Same engine, counselor-eye view: buckets only, no detail in the strip.
    const uniIds = [...new Set(apps.map((a) => a.universityId))];
    const [unis, schs] = await Promise.all([
      db.university.findMany({ where: { id: { in: uniIds } } }),
      db.scholarship.findMany({ where: { universityId: { in: uniIds } }, select: { universityId: true } }),
    ]);
    const schCount = new Map<string, number>();
    for (const s of schs) schCount.set(s.universityId ?? "", (schCount.get(s.universityId ?? "") ?? 0) + 1);
    const uniById = new Map(unis.map((u) => [u.id, {
      name: u.name, tuitionIntl: u.tuitionIntl, livingCost: u.livingCost, avgGpa: u.avgGpa, avgSat: u.avgSat,
      tests: parse<string[]>(u.tests, []), fields: parse<string[]>(u.fields, []), languages: parse<string[]>(u.languages, []),
      source: u.source, verifiedAt: u.verifiedAt ? new Date(u.verifiedAt).toISOString() : null,
      changeLog: parse<{ date: string }[]>(u.changeLog, []), scholarshipCount: schCount.get(u.id) ?? 0,
    }]));
    const readinessRows = [...computeCaseloadReadiness(students as any, apps.map((a) => ({ id: a.id, userId: a.userId, program: a.program, degree: a.degree, status: a.status, deadline: a.deadline, universityId: a.universityId })), docs, tasks, uniById).values()].filter(Boolean);
    const readiness = {
      steady: readinessRows.filter((r) => r!.status === "steady").length,
      unknowns: readinessRows.filter((r) => r!.status === "unknowns").length,
      attention: readinessRows.filter((r) => r!.status === "attention").length,
      undated: ids.length - readinessRows.length,
    };
    return {
      students: ids.length,
      deadlinesSoon: next.length,
      flagged: links.filter((l) => l.flag === "watch" || l.flag === "risk").length,
      notes: noteCount,
      next,
      readiness,
    };
  }

  return Response.json({ ...base, roster: await rosterSummary() });
}
