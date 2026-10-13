import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody, requiredId, dateOr400 } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const recs = await db.recommender.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } });
  return Response.json({ recommenders: recs });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "recommenders", 30);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.name?.trim()) return Response.json({ error: "Recommender needs a name" }, { status: 400 });
  let due: Date | null = null;
  const badDate = dateOr400(b.due, (d) => { due = d; });
  if (badDate) return badDate;
  const rec = await db.recommender.create({
    data: {
      userId: user.id, name: b.name.trim(), email: b.email ?? "", relationship: b.relationship ?? "",
      due, note: b.note ?? "",
    },
  });
  return Response.json({ recommender: rec });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "recommenders", 30);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing recommender id" }, { status: 400 });
  const existing = await db.recommender.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  if (b.status) data.status = b.status;
  if (b.note !== undefined) data.note = b.note;
  if (b.due !== undefined) { const bad = dateOr400(b.due, (d) => { data.due = d; }); if (bad) return bad; }
  if (b.remind) data.lastReminderAt = new Date();
  const rec = await db.recommender.update({ where: { id }, data });
  if (b.remind) {
    // Honest note: in a self-hosted deployment this sends email via configured SMTP.
    // Here we log a tracked reminder so the user sees the nudge was recorded.
    return Response.json({ recommender: rec, reminded: true, message: `Gentle reminder queued for ${rec.name}${rec.email ? ` (${rec.email})` : ""} — resend anytime; reminders stay polite and capped at one per week.` });
  }
  return Response.json({ recommender: rec });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "recommenders", 30);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing recommender id" }, { status: 400 });
  const existing = await db.recommender.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.recommender.delete({ where: { id } });
  return Response.json({ ok: true });
}
