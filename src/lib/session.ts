import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";

export const SESSION_COOKIE = "unipath_session";

/** 30 days, matching createSession. */
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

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
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { token }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt < new Date()) return null;
  return session.user;
}

/**
 * Session tokens are 256 bits of CSPRNG output (not derivable, not
 * enumerable). UUIDv4-based tokens were used by earlier builds; they keep
 * working because lookup is by exact token equality.
 */
export async function createSession(userId: string, device = "") {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({ data: { token, userId, expiresAt, device } });
  return { token, expiresAt };
}

/**
 * Single place that knows how session cookies are shaped.
 * `Secure` is enabled whenever the process runs in production mode —
 * self-hosters terminate TLS at their proxy, and browsers then see https.
 * Development (plain http) keeps the cookie sendable.
 */
export function sessionCookie(token: string, expiresAt: Date): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; Expires=${expiresAt.toUTCString()}; HttpOnly; SameSite=Lax${secure}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0`;
}

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}
