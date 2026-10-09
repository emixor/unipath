import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Community data re-verification — the honesty chain behind Atlas provenance:
 *
 *   student reports stale data → counselor/admin reviews → on confirmation the
 *   university's changeLog records the change and verifiedAt is refreshed.
 *
 * Nothing here edits university facts automatically; a human always decides.
 *
 * POST {universityId, field, message}      → any signed-in user reports stale data
 * GET  ?queue=1                            → counselor/admin: open flag queue
 * PUT  {action:"resolve"|"dismiss", ...}   → counselor/admin: close a flag
 */

const FIELDS = new Set(["deadline", "tuition", "tests", "visa", "other"]);

function isReviewer(role: string) {
  return role === "counselor" || role === "admin";
}

export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isReviewer(me.role)) return Response.json({ error: "Only counselors and admins can review flags." }, { status: 403 });

  const flags = await db.dataFlag.findMany({
    where: { status: "open" },
    include: {
      university: { select: { id: true, name: true, country: true } },
      user: { select: { id: true, name: true, role: true, country: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return Response.json({ flags });
}

export async function POST(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Anti-spam: 5 flags per hour per user — honest reports, not griefing volume.
  const limited = await limitOr429(req, `u:${me.id}:data-flag`, 5, 60 * 60_000);
  if (limited) return limited;

  const _body = await readBody(req, 4096);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const universityId = String(b.universityId ?? "");
  const field = String(b.field ?? "");
  const message = String(b.message ?? "").trim();

  if (!universityId) return Response.json({ error: "Needs universityId" }, { status: 400 });
  if (!FIELDS.has(field)) return Response.json({ error: "field must be one of: deadline, tuition, tests, visa, other" }, { status: 400 });
  if (message.length < 20 || message.length > 600) {
    return Response.json({ error: "Tell us what the official page says — 20 to 600 characters." }, { status: 400 });
  }

  const university = await db.university.findUnique({ where: { id: universityId }, select: { id: true, name: true } });
  if (!university) return Response.json({ error: "Not found" }, { status: 404 });

  // One open flag per (user, university, field) — duplicate reports are the
  // queue's noise, not signal.
  const dupe = await db.dataFlag.findFirst({
    where: { universityId, userId: me.id, field, status: "open" },
    select: { id: true },
  });
  if (dupe) {
    return Response.json({ error: "You already have an open flag on this exact item — a counselor will get to it." }, { status: 409 });
  }

  const flag = await db.dataFlag.create({
    data: { universityId, userId: me.id, field, message },
  });
  return Response.json({ flag: { id: flag.id, field: flag.field, status: flag.status }, university: university.name }, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!isReviewer(me.role)) return Response.json({ error: "Only counselors and admins can review flags." }, { status: 403 });
  const limited = await limitOr429(req, `u:${me.id}:data-flag-review`, 60, 60 * 60_000);
  if (limited) return limited;

  const _body = await readBody(req, 4096);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  if (b.action !== "resolve" && b.action !== "dismiss") {
    return Response.json({ error: "action must be resolve or dismiss" }, { status: 400 });
  }
  const note = String(b.note ?? "").trim();
  if (note.length > 600) return Response.json({ error: "Resolution note is limited to 600 characters." }, { status: 400 });

  const flag = await db.dataFlag.findUnique({
    where: { id: String(b.flagId ?? "") },
    include: { university: { select: { id: true, name: true, changeLog: true } } },
  });
  if (!flag) return Response.json({ error: "Not found" }, { status: 404 });
  if (flag.status !== "open") return Response.json({ error: "This flag was already closed." }, { status: 409 });

  const today = new Date().toISOString().slice(0, 10);

  if (b.action === "resolve") {
    // The provenance update: record the change in the university's history and
    // refresh verifiedAt — a human re-checked the facts today. The changeLog
    // format matches the seed's existing [{date, summary, fields}] shape.
    let log: { date: string; summary: string; fields?: string[] }[] = [];
    try {
      const parsed = JSON.parse(flag.university.changeLog || "[]");
      if (Array.isArray(parsed)) log = parsed;
    } catch { /* keep empty on stored garbage */ }
    const summary = note || `Community-verified update on ${flag.field} (reported by a student).`;
    log.push({ date: today, summary, fields: [flag.field] });
    await db.$transaction([
      db.dataFlag.update({
        where: { id: flag.id },
        data: { status: "resolved", resolution: note, resolvedBy: me.id, resolvedAt: new Date() },
      }),
      db.university.update({
        where: { id: flag.universityId },
        data: { changeLog: JSON.stringify(log), verifiedAt: new Date() },
      }),
    ]);
    await db.notification.create({
      data: {
        userId: flag.userId,
        kind: "system",
        title: "Your data report was reviewed",
        body: `A counselor confirmed the ${flag.field} update for ${flag.university.name} and refreshed its verified date. Thank you — the Atlas stays honest because of reports like yours.`,
        ref: `atlas:${flag.universityId}`,
      },
    }).catch(() => { /* notification must never fail the resolution */ });
    return Response.json({ ok: true, status: "resolved", verifiedAtRefreshed: true });
  }

  // dismiss — no data change; the report just didn't check out.
  await db.dataFlag.update({
    where: { id: flag.id },
    data: { status: "dismissed", resolution: note, resolvedBy: me.id, resolvedAt: new Date() },
  });
  await db.notification.create({
    data: {
      userId: flag.userId,
      kind: "system",
      title: "Your data report was reviewed",
      body: `A counselor looked at the ${flag.field} report for ${flag.university.name} and couldn't confirm a change. If you spot a difference again, flag it with the exact wording from the official page.`,
      ref: `atlas:${flag.universityId}`,
    },
  }).catch(() => { /* notification must never fail the dismissal */ });
  return Response.json({ ok: true, status: "dismissed" });
}
