import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { cookies } from "next/headers";

export const SESSION_COOKIE = "unipath_session";

export async function currentUserFromRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { token }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt < new Date()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  return session.user;
}

export async function currentUserFromCookies() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { token }, include: { user: true } });
  if (!session || session.expiresAt < new Date()) return null;
  return session.user;
}

export async function createSession(userId: string, device = "") {
  const token = crypto.randomUUID() + crypto.randomUUID().slice(0, 8);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);
  await db.session.create({ data: { token, userId, expiresAt, device } });
  return { token, expiresAt };
}

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}
