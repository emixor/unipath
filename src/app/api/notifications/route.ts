import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";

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
  const b = await req.json().catch(() => ({}));
  if (b.id) await db.notification.updateMany({ where: { id: b.id, userId: user.id }, data: { read: true } });
  else await db.notification.updateMany({ where: { userId: user.id }, data: { read: true } });
  return Response.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  await db.notification.deleteMany({ where: { userId: user.id, read: true } });
  return Response.json({ ok: true });
}
