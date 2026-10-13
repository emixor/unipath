import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const notifications = await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return Response.json({ notifications, unread: notifications.filter((n) => !n.read).length });
}

export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "notifications", 120);
  if (limited) return limited;
  const _body = await readBody(req, 4000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (b.id) await db.notification.updateMany({ where: { id: b.id, userId: user.id }, data: { read: true } });
  else await db.notification.updateMany({ where: { userId: user.id }, data: { read: true } });
  return Response.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "notifications", 120);
  if (limited) return limited;
  await db.notification.deleteMany({ where: { userId: user.id, read: true } });
  return Response.json({ ok: true });
}
