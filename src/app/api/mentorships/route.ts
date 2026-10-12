import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody, requiredId, boundedTrim } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";
import { notify, awardBadge, parse } from "@/lib/server-utils";
import type { MentorshipT } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Mentorships — a student asks a verified mentor for structured guidance.
 *
 * Lifecycle: requested → active | declined → closed.
 * Both sides see the row (role = "student" | "mentor"); session notes live in
 * a JSON column capped at 100 entries; a `checkinDue` flag nudges both sides
 * when a cadence window has passed since the last note. Every notification is
 * emitted from real state transitions only — nothing automatic, nothing fake.
 */

const CADENCE_DAYS: Record<string, number> = { weekly: 7, biweekly: 14, monthly: 30 };
const CADENCES = Object.keys(CADENCE_DAYS);
const OPEN_STATUSES = ["requested", "active"];

const USER_SELECT = {
  id: true, name: true, avatarHue: true, field: true, country: true, verified: true, mentor: true,
} as const;
const MENTORSHIP_INCLUDE = {
  student: { select: USER_SELECT },
  mentor: { select: USER_SELECT },
} as const;

type LogEntry = { date: string; notes: string };

function parseLog(raw: string | null | undefined): LogEntry[] {
  const a = parse<any[]>(raw, []);
  if (!Array.isArray(a)) return [];
  return a.filter((e: any) => e && typeof e.date === "string" && typeof e.notes === "string");
}

/** checkinDue contract: active + (no notes yet OR cadence window elapsed since last note). */
function computeCheckinDue(status: string, cadence: string, log: LogEntry[]): boolean {
  if (status !== "active") return false;
  const days = CADENCE_DAYS[cadence] ?? 7;
  if (log.length === 0) return true;
  let last = 0;
  for (const e of log) {
    const t = new Date(e.date).getTime();
    if (Number.isFinite(t) && t > last) last = t;
  }
  return Date.now() - last > days * 86_400_000;
}

function serialize(m: any, myId: string): MentorshipT {
  const log = parseLog(m.log);
  const role: "student" | "mentor" = m.studentId === myId ? "student" : "mentor";
  return {
    id: m.id,
    status: m.status as MentorshipT["status"],
    goal: m.goal,
    cadence: m.cadence,
    log,
    createdAt: m.createdAt.toISOString(),
    respondedAt: m.respondedAt ? m.respondedAt.toISOString() : null,
    closedAt: m.closedAt ? m.closedAt.toISOString() : null,
    student: {
      id: m.student.id, name: m.student.name, avatarHue: m.student.avatarHue,
      field: m.student.field, country: m.student.country,
    },
    mentor: {
      id: m.mentor.id, name: m.mentor.name, avatarHue: m.mentor.avatarHue,
      field: m.mentor.field, country: m.mentor.country, verified: m.mentor.verified,
    },
    role,
    checkinDue: computeCheckinDue(m.status, m.cadence, log),
  };
}

/** Display order: active first, then requested, then closed/declined; newest first within a group. */
const STATUS_RANK: Record<string, number> = { active: 0, requested: 1, closed: 2, declined: 2 };

/* ————— GET /api/mentorships ————— */

export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const rows = await db.mentorship.findMany({
    where: { OR: [{ studentId: me.id }, { mentorId: me.id }] },
    include: MENTORSHIP_INCLUDE,
  });

  const mentorships = rows
    .map((m) => serialize(m, me.id))
    .sort((a, b) => {
      const r = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3);
      if (r !== 0) return r;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return Response.json({ mentorships });
}

/* ————— POST /api/mentorships — student requests a mentor ————— */

export async function POST(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const _body = await readBody(req, 16_000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const mentorId = requiredId(b.mentorId);
  if (!mentorId) return Response.json({ error: "Pick a mentor to ask." }, { status: 400 });
  if (mentorId === me.id) return Response.json({ error: "You can't mentor yourself — that's just a diary." }, { status: 400 });

  const goal = boundedTrim(b.goal, 500);
  if (goal.length < 10) {
    return Response.json({ error: "Tell the mentor what you'd like to work on — at least 10 characters." }, { status: 400 });
  }
  const cadence = typeof b.cadence === "string" ? b.cadence : "weekly";
  if (!CADENCES.includes(cadence)) {
    return Response.json({ error: "Cadence must be weekly, biweekly, or monthly." }, { status: 400 });
  }

  const mentor = await db.user.findUnique({ where: { id: mentorId } });
  if (!mentor || mentor.mentor !== true) {
    return Response.json({ error: "This person isn't offering mentorship right now." }, { status: 404 });
  }

  const limited = await limitOr429(req, `u:${me.id}:mentorreq`, 10, 3_600_000);
  if (limited) return limited;

  const existing = await db.mentorship.findFirst({
    where: {
      status: { in: OPEN_STATUSES },
      OR: [
        { studentId: me.id, mentorId },
        { studentId: mentorId, mentorId: me.id },
      ],
    },
  });
  if (existing) {
    return Response.json({ error: "You already have an open mentorship with this mentor." }, { status: 409 });
  }

  const created = await db.mentorship.create({
    data: { studentId: me.id, mentorId, goal, cadence },
    include: MENTORSHIP_INCLUDE,
  });
  await notify(mentorId, "mentorship", `${me.name} requested mentorship`, goal.slice(0, 120), "people");
  return Response.json({ mentorship: serialize(created, me.id) }, { status: 201 });
}

/* ————— PATCH /api/mentorships — accept / decline / log / goal / close ————— */

export async function PATCH(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const _body = await readBody(req, 16_000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing mentorship id." }, { status: 400 });
  const op = typeof b.op === "string" ? b.op : "";

  const row = await db.mentorship.findUnique({ where: { id }, include: MENTORSHIP_INCLUDE });
  if (!row || (row.studentId !== me.id && row.mentorId !== me.id)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const fresh = () => db.mentorship.findUnique({ where: { id: row.id }, include: MENTORSHIP_INCLUDE });
  const otherId = row.studentId === me.id ? row.mentorId : row.studentId;

  if (op === "accept") {
    if (row.mentorId !== me.id) return Response.json({ error: "Only the mentor can accept this request." }, { status: 403 });
    if (row.status !== "requested") return Response.json({ error: "This request was already handled." }, { status: 409 });
    await db.mentorship.update({ where: { id: row.id }, data: { status: "active", respondedAt: new Date() } });
    await awardBadge(row.studentId, "mentor-connect");
    await notify(row.studentId, "mentorship", `${me.name} accepted your mentorship request`, `Goal: ${row.goal.slice(0, 100)}`, "people");
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  if (op === "decline") {
    if (row.mentorId !== me.id) return Response.json({ error: "Only the mentor can decline this request." }, { status: 403 });
    if (row.status !== "requested") return Response.json({ error: "This request was already handled." }, { status: 409 });
    await db.mentorship.update({ where: { id: row.id }, data: { status: "declined", respondedAt: new Date() } });
    await notify(row.studentId, "mentorship", `${me.name} declined your mentorship request`, "It's not a match this time — the right mentor is still out there.", "people");
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  if (op === "log") {
    if (row.status !== "active") return Response.json({ error: "Session notes belong to active mentorships." }, { status: 409 });
    const notes = boundedTrim(b.notes, 1000);
    if (notes.length < 3) return Response.json({ error: "Write at least three characters — three lines is plenty." }, { status: 400 });
    const log = parseLog(row.log);
    log.push({ date: new Date().toISOString(), notes });
    const capped = log.slice(-100); // cap at 100 entries, keep the newest
    await db.mentorship.update({ where: { id: row.id }, data: { log: JSON.stringify(capped) } });
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  if (op === "delete-log") {
    // Shared journal hygiene: either party can tidy an entry while active.
    if (row.status !== "active") return Response.json({ error: "Session notes belong to active mentorships." }, { status: 409 });
    const idx = Number(b.index);
    if (!Number.isInteger(idx) || idx < 0) return Response.json({ error: "Which entry? Pass a log index." }, { status: 400 });
    const log = parseLog(row.log);
    if (idx >= log.length) return Response.json({ error: "That entry no longer exists." }, { status: 404 });
    log.splice(idx, 1);
    await db.mentorship.update({ where: { id: row.id }, data: { log: JSON.stringify(log) } });
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  if (op === "goal") {
    if (row.status !== "active") return Response.json({ error: "Only an active mentorship can be edited." }, { status: 409 });
    const goal = boundedTrim(b.goal, 500);
    if (goal.length < 10) return Response.json({ error: "Say what you're working toward — at least 10 characters." }, { status: 400 });
    const cadence = typeof b.cadence === "string" ? b.cadence : row.cadence;
    if (!CADENCES.includes(cadence)) return Response.json({ error: "Cadence must be weekly, biweekly, or monthly." }, { status: 400 });
    await db.mentorship.update({ where: { id: row.id }, data: { goal, cadence } });
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  if (op === "close") {
    if (row.status !== "requested" && row.status !== "active") {
      return Response.json({ error: "This mentorship is already closed." }, { status: 409 });
    }
    await db.mentorship.update({ where: { id: row.id }, data: { status: "closed", closedAt: new Date() } });
    await notify(otherId, "mentorship", "Mentorship closed", "Say thank you — and keep what you learned.", "people");
    return Response.json({ mentorship: serialize(await fresh(), me.id) });
  }

  return Response.json({ error: "Unknown operation." }, { status: 400 });
}

/* ————— DELETE /api/mentorships — student withdraws a pending request ————— */

export async function DELETE(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const _body = await readBody(req, 4_000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing mentorship id." }, { status: 400 });

  const row = await db.mentorship.findUnique({ where: { id } });
  if (!row || (row.studentId !== me.id && row.mentorId !== me.id)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (row.status !== "requested" || row.studentId !== me.id) {
    return Response.json({ error: "Only the student can withdraw a pending request." }, { status: 409 });
  }

  await db.mentorship.delete({ where: { id } });
  return Response.json({ ok: true });
}
