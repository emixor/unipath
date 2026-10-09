import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, awardBadge } from "@/lib/server-utils";
import { hueFromStr } from "@/lib/server-utils";
import { limitOr429 } from "@/lib/rate-limit";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

async function whoami(req: NextRequest) { return currentUserFromRequest(req); }

const ser = (e: any, meId: string | null) => ({
  id: e.id, title: e.title, kind: e.kind, mode: e.mode, location: e.location,
  startAt: e.startAt, endAt: e.endAt, timezone: e.timezone, capacity: e.capacity,
  description: e.description, tags: parse<string[]>(e.tags, []), hue: e.hue,
  host: e.host, going: e.rsvps.filter((r: any) => r.status === "going").length,
  waitlisted: e.rsvps.filter((r: any) => r.status === "waitlist").length,
  me: meId ? (e.rsvps.find((r: any) => r.userId === meId)?.status ?? null) : null,
});

export async function GET(req: NextRequest) {
  const me = await whoami(req);
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  if (id) {
    const event = await db.event.findUnique({ where: { id }, include: { host: { select: { id: true, name: true, avatarHue: true, verified: true } }, rsvps: { include: { user: { select: { id: true, name: true, avatarHue: true } } } } } });
    if (!event) return Response.json({ error: "Event not found" }, { status: 404 });
    return Response.json({
      event: ser(event, me?.id ?? null),
      attendees: event.rsvps.filter((r) => r.status !== "no").map((r) => ({ id: r.user.id, name: r.user.name, avatarHue: r.user.avatarHue })),
    });
  }
  const upcoming = sp.get("upcoming") !== "0";
  const events = await db.event.findMany({
    where: upcoming ? { startAt: { gte: new Date(Date.now() - 2 * 86400000) } } : {},
    include: { host: { select: { id: true, name: true, avatarHue: true, verified: true } }, rsvps: true },
    orderBy: { startAt: "asc" },
    take: 60,
  });
  return Response.json({ events: events.map((e) => ser(e, me?.id ?? null)) });
}

export async function POST(req: NextRequest) {
  const me = await whoami(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await limitOr429(req, `u:${me.id}:event-create`, 10, 60 * 60_000);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.title?.trim() || !b.startAt) return Response.json({ error: "Title and start time are required" }, { status: 400 });
  const startAt = new Date(b.startAt);
  const endAt = b.endAt ? new Date(b.endAt) : new Date(startAt.getTime() + 3600000);
  // Reject impossible dates and impossible rooms rather than storing NaNs.
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    return Response.json({ error: "Those dates could not be read — check the format." }, { status: 400 });
  }
  if (endAt < startAt) return Response.json({ error: "An event can't end before it starts." }, { status: 400 });
  const capacity = Math.floor(Number(b.capacity ?? 50));
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 10_000) {
    return Response.json({ error: "Capacity needs to be between 1 and 10,000." }, { status: 400 });
  }
  const event = await db.event.create({
    data: {
      hostId: me.id, title: b.title.trim(), kind: b.kind ?? "study", mode: b.mode ?? "online",
      location: b.location ?? "", startAt, endAt, timezone: b.timezone ?? "UTC",
      capacity, description: String(b.description ?? "").slice(0, 4000),
      tags: JSON.stringify(b.tags ?? []), hue: hueFromStr(me.id + b.title),
    },
    include: { host: { select: { id: true, name: true, avatarHue: true, verified: true } }, rsvps: true },
  });
  await db.rsvp.create({ data: { eventId: event.id, userId: me.id, status: "going" } });
  return Response.json({ event: ser(event, me.id) });
}

export async function PATCH(req: NextRequest) {
  const me = await whoami(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const event = await db.event.findUnique({ where: { id: b.id }, include: { rsvps: true } });
  if (!event) return Response.json({ error: "Event not found" }, { status: 404 });
  const status = b.status as string; // going | waitlist | no
  const existing = event.rsvps.find((r) => r.userId === me.id);
  const goingCount = event.rsvps.filter((r) => r.status === "going" && r.userId !== me.id).length;
  const effective = status === "going" && goingCount >= event.capacity ? "waitlist" : status;
  if (existing) await db.rsvp.update({ where: { id: existing.id }, data: { status: effective } });
  else await db.rsvp.create({ data: { eventId: event.id, userId: me.id, status: effective } });
  if (effective === "going") await awardBadge(me.id, "event-rsvp");
  return Response.json({ status: effective, waitlisted: effective === "waitlist" });
}
