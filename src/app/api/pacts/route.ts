import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { notify, touchStreak, awardBadge } from "@/lib/server-utils";
import { readBody } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Study pacts — accountability with a partner, gamified gently.
 * A pact is a weekly goal shared by two people; each checks in per day,
 * sees the other's dots, and can send a gentle (rate-limited) nudge.
 */
type CheckIns = string[]; // ["2026-09-22", …]
const parseCheckIns = (raw: string | null | undefined): CheckIns => {
  try { const a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
};
// Rest-first days: marked "I'm sitting this one out" — the pact keeps running,
// the partner sees a rest marker instead of an empty dot. No streak guilt.
const parseRestDays = parseCheckIns;
const todayKey = () => new Date().toISOString().slice(0, 10);
const mondayOf = (d = new Date()) => {
  const m = new Date(d); const day = (m.getDay() + 6) % 7; // 0 = Monday
  m.setDate(m.getDate() - day); m.setHours(0, 0, 0, 0); return m;
};
const weekDates = (weekStart: Date) => {
  const days: string[] = [];
  for (let i = 0; i < 7; i++) { const d = new Date(weekStart); d.setDate(d.getDate() + i); days.push(d.toISOString().slice(0, 10)); }
  return days;
};

async function me(req: NextRequest) { return currentUserFromRequest(req); }

const POPULATED = {
  initiator: { select: { id: true, name: true, avatarHue: true, verified: true, country: true } },
  partner: { select: { id: true, name: true, avatarHue: true, verified: true, country: true } },
} as const;

const serialize = (p: any, myId: string) => {
  const iAmInitiator = p.initiatorId === myId;
  const other = iAmInitiator ? p.partner : p.initiator;
  const myCheckIns = parseCheckIns(iAmInitiator ? p.checkInsInitiator : p.checkInsPartner);
  const theirCheckIns = parseCheckIns(iAmInitiator ? p.checkInsPartner : p.checkInsInitiator);
  const myRestDays = parseRestDays(iAmInitiator ? p.restDaysInitiator : p.restDaysPartner);
  const theirRestDays = parseRestDays(iAmInitiator ? p.restDaysPartner : p.restDaysInitiator);
  return {
    id: p.id, goal: p.goal, active: p.active, weekStart: p.weekStart,
    days: weekDates(mondayOf(p.weekStart)),
    other: { id: other.id, name: other.name, avatarHue: other.avatarHue, verified: other.verified, country: other.country },
    role: iAmInitiator ? "initiator" : "partner",
    myCheckIns, theirCheckIns,
    myRestDays, theirRestDays,
    checkedInToday: myCheckIns.includes(todayKey()),
    restingToday: myRestDays.includes(todayKey()),
    createdAt: p.createdAt,
  };
};

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const pacts = await db.studyPact.findMany({
    where: { OR: [{ initiatorId: user.id }, { partnerId: user.id }] },
    include: POPULATED,
    orderBy: { updatedAt: "desc" },
  });
  return Response.json({ pacts: pacts.map((p) => serialize(p, user.id)) });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Pact creation notifies the partner — cap the rate so close/re-propose
  // loops can't be turned into a notification-spam channel (AUD-03).
  const limited = await limitOr429(req, `u:${user.id}:pact-create`, 10, 3_600_000);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.partnerId) return Response.json({ error: "Pick a partner" }, { status: 400 });
  if (!b.goal?.trim()) return Response.json({ error: "A pact needs a goal" }, { status: 400 });
  if (b.partnerId === user.id) return Response.json({ error: "You can't pact with yourself — find a study buddy instead" }, { status: 400 });
  const partner = await db.user.findUnique({ where: { id: b.partnerId } });
  if (!partner) return Response.json({ error: "Partner not found" }, { status: 404 });

  const existing = await db.studyPact.findFirst({
    where: { active: true, OR: [
      { initiatorId: user.id, partnerId: b.partnerId },
      { initiatorId: b.partnerId, partnerId: user.id },
    ] },
  });
  if (existing) return Response.json({ error: "You already have an active pact with this person" }, { status: 409 });

  const pact = await db.studyPact.create({
    data: { goal: b.goal.trim().slice(0, 140), initiatorId: user.id, partnerId: b.partnerId, weekStart: mondayOf() },
    include: POPULATED,
  });
  await notify(b.partnerId, "pact", `${user.name} proposed a study pact`, `"${pact.goal}" — check in daily, gently.`, "/people");
  return Response.json({ pact: serialize(pact, user.id) }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.id) return Response.json({ error: "Missing pact id" }, { status: 400 });
  const pact = await db.studyPact.findUnique({ where: { id: b.id } });
  if (!pact || (pact.initiatorId !== user.id && pact.partnerId !== user.id)) return Response.json({ error: "Not found" }, { status: 404 });
  const fullPact = () => db.studyPact.findUnique({ where: { id: pact.id }, include: POPULATED });

  if (b.action === "checkin") {
    if (!pact.active) return Response.json({ error: "This pact is closed" }, { status: 400 });
    const iAmInitiator = pact.initiatorId === user.id;
    const field = iAmInitiator ? "checkInsInitiator" : "checkInsPartner";
    const mine = parseCheckIns(iAmInitiator ? pact.checkInsInitiator : pact.checkInsPartner);
    const t = todayKey();
    if (mine.includes(t)) {
      return Response.json({ error: "Already checked in today — rest is productive too", pact: serialize(await fullPact(), user.id) }, { status: 409 });
    }
    mine.push(t);
    // renew the week window if we drifted past it. If today was marked as a
    // rest day, showing up anyway clears the marker — you did the thing.
    const restField = iAmInitiator ? "restDaysInitiator" : "restDaysPartner";
    const rested = parseRestDays(iAmInitiator ? pact.restDaysInitiator : pact.restDaysPartner).filter((d) => d !== t);
    const data: any = { [field]: JSON.stringify(mine), [restField]: JSON.stringify(rested) };
    if (mondayOf(pact.weekStart).getTime() !== mondayOf().getTime()) data.weekStart = mondayOf();
    const updated = await db.studyPact.update({ where: { id: pact.id }, data });
    await touchStreak(user);
    const mineNew = parseCheckIns(iAmInitiator ? updated.checkInsInitiator : updated.checkInsPartner);
    if (mineNew.length >= 7) await awardBadge(user.id, "pact-keeper");
    const otherId = iAmInitiator ? pact.partnerId : pact.initiatorId;
    await notify(otherId, "pact", `${user.name} checked in`, `Pact: "${pact.goal}" — ${mineNew.length} day${mineNew.length === 1 ? "" : "s"} this week.`, "/people");
    return Response.json({ pact: serialize(await fullPact(), user.id) });
  }

  if (b.action === "rest") {
    if (!pact.active) return Response.json({ error: "This pact is closed" }, { status: 400 });
    const iAmInitiator = pact.initiatorId === user.id;
    const field = iAmInitiator ? "restDaysInitiator" : "restDaysPartner";
    const mine = parseRestDays(iAmInitiator ? pact.restDaysInitiator : pact.restDaysPartner);
    const t = todayKey();
    const resting = mine.includes(t);
    const next = resting ? mine.filter((d) => d !== t) : [...mine, t];
    const data: any = { [field]: JSON.stringify(next) };
    if (mondayOf(pact.weekStart).getTime() !== mondayOf().getTime()) data.weekStart = mondayOf();
    const updated = await db.studyPact.update({ where: { id: pact.id }, data });
    if (!resting) {
      const otherId = iAmInitiator ? pact.partnerId : pact.initiatorId;
      await notify(otherId, "pact", `${user.name} is taking a rest day`, `Pact: "${pact.goal}" — no dot owed today. The pact keeps running; they'll be back.`, `pact-rest:${pact.id}:${t}`);
    }
    return Response.json({ pact: serialize(await fullPact(), user.id) });
  }

  if (b.action === "nudge") {
    if (!pact.active) return Response.json({ error: "This pact is closed" }, { status: 400 });
    const otherId = pact.initiatorId === user.id ? pact.partnerId : pact.initiatorId;
    const t = todayKey();
    const already = await db.notification.findFirst({
      where: { userId: otherId, kind: "pact", ref: `pact-nudge:${pact.id}:${t}` },
    });
    if (already) return Response.json({ error: "One nudge per day — the gentle rule", pact: serialize(await fullPact(), user.id) }, { status: 429 });
    await notify(otherId, "pact", `${user.name} is thinking of you`, `Pact check-in: "${pact.goal}" — no pressure, one dot is enough today.`, `pact-nudge:${pact.id}:${t}`);
    return Response.json({ ok: true, pact: serialize(await fullPact(), user.id) });
  }

  if (b.action === "close") {
    await db.studyPact.update({ where: { id: pact.id }, data: { active: false } });
    return Response.json({ pact: serialize(await fullPact(), user.id) });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
