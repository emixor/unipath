import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { awardBadge, touchStreak, notify } from "@/lib/server-utils";
import { readBody } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Wellbeing hub — a 20-second daily pace check-in, not a medical tool.
 * Mood / energy / load on 1–5 scales + optional note. Insights are computed
 * from REAL signals (these check-ins + actual task counts) and always come
 * with a "what we measured" line, per UniPath's honesty rule.
 *
 * Consented rhythm sharing: a student MAY turn on moodSharing, which shares
 * the last 7 days of mood/energy/load NUMBERS with their active pact
 * partners. Notes are never shared. Consent is one toggle, revocable
 * instantly, and the partner is told it was given by choice.
 */

const dayKey = (d = new Date()) => {
  const t = new Date(d);
  t.setHours(12, 0, 0, 0); // noon anchors avoid DST edge cases
  return t.toISOString().slice(0, 10);
};
const daysAgoKey = (n: number) => dayKey(new Date(Date.now() - n * 86400000));

async function sharedPartners(meId: string) {
  // Partners I have an ACTIVE pact with who opted into mood sharing.
  const pacts = await db.studyPact.findMany({
    where: { active: true, OR: [{ initiatorId: meId }, { partnerId: meId }] },
    select: { initiatorId: true, partnerId: true },
  });
  const otherIds = pacts.map((p) => (p.initiatorId === meId ? p.partnerId : p.initiatorId));
  if (!otherIds.length) return [];
  const others = await db.user.findMany({
    where: { id: { in: otherIds }, moodSharing: true },
    select: { id: true, name: true, avatarHue: true, country: true },
  });
  const weekAgo = daysAgoKey(6);
  const trends = await db.wellbeingCheckIn.findMany({
    where: { userId: { in: others.map((o) => o.id) }, day: { gte: weekAgo } },
    orderBy: { day: "asc" },
    select: { userId: true, day: true, mood: true, energy: true, load: true }, // never notes
  });
  // Rest-first reading: the last 4 calendar days of a shared strip. Needs at
  // least 2 check-ins to say anything at all — a single bad day is just a day.
  // Heavy = mood low OR load high on average. This feeds a gentle "check in on
  // them" nudge, never a diagnosis, and only from data shared by choice.
  const recentFloor = daysAgoKey(3);
  return others.map((o) => {
    const mine = trends.filter((t) => t.userId === o.id);
    const recent = mine.filter((t) => t.day >= recentFloor);
    const avg = (k: "mood" | "energy" | "load") =>
      recent.length ? recent.reduce((s, t) => s + t[k], 0) / recent.length : 0;
    const heavy = recent.length >= 2 && (avg("mood") <= 2.5 || avg("load") >= 4);
    return {
      id: o.id,
      name: o.name,
      avatarHue: o.avatarHue,
      country: o.country,
      checkedInToday: mine.some((t) => t.day === dayKey()),
      heavy,
      trend: mine.map(({ day, mood, energy, load }) => ({ day, mood, energy, load })),
    };
  });
}

export type Insight = {
  kind: "pace" | "rebalance" | "rest" | "momentum" | "drift" | "note";
  title: string;
  body: string;
  measured: string;
};

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const checkIns = await db.wellbeingCheckIn.findMany({
    where: { userId: user.id, day: { gte: daysAgoKey(29) } },
    orderBy: { day: "asc" },
  });
  const today = dayKey();
  const todays = checkIns.find((c) => c.day === today) ?? null;

  // ——— Real workload numbers (measured, not vibes) ———
  const weekAgo = new Date(Date.now() - 7 * 86400000);
  const twoWeeksAgo = new Date(Date.now() - 14 * 86400000);
  const [doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7] = await Promise.all([
    db.task.count({ where: { userId: user.id, done: true, updatedAt: { gte: weekAgo } } }),
    db.task.count({ where: { userId: user.id, done: true, updatedAt: { gte: twoWeeksAgo, lt: weekAgo } } }),
    db.task.count({ where: { userId: user.id, done: false } }),
    db.task.count({ where: { userId: user.id, done: false, due: { lt: new Date() } } }),
    db.task.count({ where: { userId: user.id, done: false, due: { gte: new Date(), lte: weekAgo } } }),
  ]);

  const insights = buildInsights({ checkIns, today, doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7 });
  const activePacts = await db.studyPact.count({ where: { active: true, OR: [{ initiatorId: user.id }, { partnerId: user.id }] } });

  return Response.json({
    today,
    todays,
    checkIns: checkIns.map((c) => ({ day: c.day, mood: c.mood, energy: c.energy, load: c.load, note: c.note })),
    totals: { count: await db.wellbeingCheckIn.count({ where: { userId: user.id } }) },
    workload: { doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7 },
    insights,
    sharing: { enabled: user.moodSharing },
    partners: await sharedPartners(user.id),
    pacts: activePacts,
  });
}

/** Toggle consent: share my 7-day rhythm (numbers only) with active pact partners. */
export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Mood-sharing changes fan out a notification to every active pact partner —
  // rate-capped so toggling can't be used to spam them (AUD-03).
  const limited = await limitOr429(req, `u:${user.id}:wellbeing-share`, 20, 3_600_000);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (typeof b.moodSharing !== "boolean") return Response.json({ error: "moodSharing must be true or false" }, { status: 400 });
  const enabled = b.moodSharing;
  await db.user.update({ where: { id: user.id }, data: { moodSharing: enabled } });
  if (enabled) {
    // Only partners with an ACTIVE pact learn about it — and the copy says it was voluntary.
    const pacts = await db.studyPact.findMany({
      where: { active: true, OR: [{ initiatorId: user.id }, { partnerId: user.id }] },
      select: { initiatorId: true, partnerId: true },
    });
    const otherIds = pacts.map((p) => (p.initiatorId === user.id ? p.partnerId : p.initiatorId));
    for (const oid of otherIds) {
      await notify(oid, "wellbeing", `${user.name} shared their weekly rhythm with you`, "A 7-day mood/energy/load trend, shared by choice. Notes are never included — and they can turn it off anytime.", "/wellbeing");
    }
  }
  return Response.json({ ok: true, sharing: { enabled }, partners: await sharedPartners(user.id) });
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const clamp = (v: any) => Math.max(1, Math.min(5, Math.round(Number(v) || 0)));
  const mood = clamp(b.mood), energy = clamp(b.energy), load = clamp(b.load);
  const note = String(b.note ?? "").trim().slice(0, 280);
  if (!b.mood || !b.energy || !b.load) return Response.json({ error: "Mood, energy and load are all part of the picture" }, { status: 400 });

  const today = dayKey();
  const entry = await db.wellbeingCheckIn.upsert({
    where: { userId_day: { userId: user.id, day: today } },
    create: { userId: user.id, day: today, mood, energy, load, note },
    update: { mood, energy, load, note },
  });
  await touchStreak(user);

  const total = await db.wellbeingCheckIn.count({ where: { userId: user.id } });
  if (total >= 5) await awardBadge(user.id, "self-aware");
  if (total >= 14) await awardBadge(user.id, "steady-rhythm");

  const checkIns = await db.wellbeingCheckIn.findMany({
    where: { userId: user.id, day: { gte: daysAgoKey(29) } },
    orderBy: { day: "asc" },
  });
  const [doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7] = await Promise.all([
    db.task.count({ where: { userId: user.id, done: true, updatedAt: { gte: new Date(Date.now() - 7 * 86400000) } } }),
    db.task.count({ where: { userId: user.id, done: true, updatedAt: { gte: new Date(Date.now() - 14 * 86400000), lt: new Date(Date.now() - 7 * 86400000) } } }),
    db.task.count({ where: { userId: user.id, done: false } }),
    db.task.count({ where: { userId: user.id, done: false, due: { lt: new Date() } } }),
    db.task.count({ where: { userId: user.id, done: false, due: { gte: new Date(), lte: new Date(Date.now() + 7 * 86400000) } } }),
  ]);
  const insights = buildInsights({ checkIns, today, doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7 });

  return Response.json({
    today,
    entry: { day: entry.day, mood: entry.mood, energy: entry.energy, load: entry.load, note: entry.note },
    totals: { count: total },
    checkIns: checkIns.map((c) => ({ day: c.day, mood: c.mood, energy: c.energy, load: c.load, note: c.note })),
    workload: { doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7 },
    insights,
    sharing: { enabled: user.moodSharing },
    partners: await sharedPartners(user.id),
    pacts: await db.studyPact.count({ where: { active: true, OR: [{ initiatorId: user.id }, { partnerId: user.id }] } }),
  });
}

/* ————— Insight engine: honest, gentle, never diagnostic ————— */
function buildInsights(args: {
  checkIns: { day: string; mood: number; energy: number; load: number }[];
  today: string;
  doneThisWeek: number; doneLastWeek: number; openTasks: number; overdue: number; dueNext7: number;
}): Insight[] {
  const { checkIns, today, doneThisWeek, doneLastWeek, openTasks, overdue, dueNext7 } = args;
  const out: Insight[] = [];
  const last3 = checkIns.slice(-3);
  const prev3 = checkIns.slice(-6, -3);
  const avg = (a: typeof checkIns, k: "mood" | "energy" | "load") =>
    a.length ? a.reduce((s, c) => s + c[k], 0) / a.length : 0;

  // 1 — overdue load vs. reported load → rebalance suggestion
  if (overdue > 0 && last3.length && avg(last3, "load") >= 3.5) {
    out.push({
      kind: "rebalance",
      title: `${overdue} overdue task${overdue === 1 ? "" : "s"} and you reported feeling buried`,
      body: "Try the 10-minute triage: close or reschedule the smallest overdue item today and push one low-stakes task to next week. Momentum first, perfection later.",
      measured: `load avg ${avg(last3, "load").toFixed(1)}/5 over your last ${last3.length} check-ins · ${overdue} overdue · ${openTasks} open`,
    });
  }

  // 2 — energy drained while load high → rest guardrail
  if (last3.length && avg(last3, "energy") <= 2.3 && avg(last3, "load") >= 3.5) {
    out.push({
      kind: "rest",
      title: "Your energy is running low while your load reads heavy",
      body: "That combination is where burnout starts. Pick ONE task that must happen today, then take a genuine break — a walk, a nap, sunlight. Rest is productive; the deadlines will still exist tomorrow and you'll meet them faster with a charged battery.",
      measured: `energy avg ${avg(last3, "energy").toFixed(1)}/5 vs load avg ${avg(last3, "load").toFixed(1)}/5 · last ${last3.length} check-ins`,
    });
  }

  // 3 — mood trending across weeks → gentle check / positive reinforcement
  if (prev3.length && last3.length) {
    const dm = avg(last3, "mood") - avg(prev3, "mood");
    if (dm <= -0.8) {
      out.push({
        kind: "note",
        title: "Your mood has dipped over the past few days",
        body: "Application season is genuinely stressful — dips happen to everyone, and they pass. Talk to someone: your pact partner, the community, or a person you trust. UniPath is a study tool, not a counselor; if the weight feels heavy for weeks, please reach out to the people around you.",
        measured: `mood avg moved ${dm.toFixed(1)} between the two 3-day windows`,
      });
    } else if (dm >= 0.8) {
      out.push({
        kind: "momentum",
        title: "Your mood has been climbing",
        body: "Whatever you changed this week — more sleep, fewer tabs open, one task at a time — note it and keep it. Good weeks are data too.",
        measured: `mood avg moved +${dm.toFixed(1)} between the two 3-day windows`,
      });
    }
  }

  // 4 — pace: tasks done this week vs last
  if (doneThisWeek + doneLastWeek > 0) {
    const diff = doneThisWeek - doneLastWeek;
    out.push({
      kind: "pace",
      title: diff > 0
        ? `Pace is up — ${doneThisWeek} task${doneThisWeek === 1 ? "" : "s"} cleared this week`
        : diff < 0
          ? `Pace softened — ${doneThisWeek} this week vs ${doneLastWeek} last week`
          : `Steady pace — ${doneThisWeek} cleared both weeks`,
      body: diff < 0
        ? "A slower week is not a failed week. If the stack feels right for your energy right now, ignore this line entirely."
        : "Consistency beats sprints. Whatever rhythm you've found, protect it.",
      measured: `${doneThisWeek} done this week · ${doneLastWeek} the week before · ${openTasks} open · ${dueNext7} due in 7 days`,
    });
  } else if (openTasks > 0) {
    out.push({
      kind: "pace",
      title: `${openTasks} open task${openTasks === 1 ? "" : "s"}, none cleared this week yet`,
      body: "Start comically small: a 5-minute version of the task you're avoiding. Starting is the whole trick.",
      measured: `${openTasks} open · ${overdue} overdue`,
    });
  }

  // 5 — check-in drift
  const last = checkIns[checkIns.length - 1];
  const lastIdx = last ? Math.round((new Date(today).getTime() - new Date(last.day).getTime()) / 86400000) : 99;
  if (!checkIns.length) {
    out.push({
      kind: "drift",
      title: "No check-ins yet — 20 seconds is enough",
      body: "A daily pace check-in takes three taps. Over weeks it turns into a map of your rhythm: when you surge, when you dip, and what a sustainable pace actually feels like for you.",
      measured: "no data yet — your first check-in starts the record",
    });
  } else if (lastIdx >= 3) {
    out.push({
      kind: "drift",
      title: `Last check-in was ${lastIdx} days ago`,
      body: "No guilt — the hub is here when you want it. A check-in today re-anchors the rhythm map.",
      measured: `last entry ${last?.day} · ${checkIns.length} entries in the last 30 days`,
    });
  }

  return out;
}
