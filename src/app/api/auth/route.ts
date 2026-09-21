import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, createSession, currentUserFromRequest } from "@/lib/session";
import { serializeUser, touchStreak } from "@/lib/server-utils";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";

export const runtime = "nodejs";
const DEMO_DEVICE = "UniPath Web";

function setCookie(res: Response, token: string, expiresAt: Date) {
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=${token}; Path=/; Expires=${expiresAt.toUTCString()}; HttpOnly; SameSite=Lax`);
  return res;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
}

async function verifyPassword(password: string, stored: string) {
  try {
    if (stored.startsWith("scrypt$")) {
      const [, salt, key] = stored.split("$");
      return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(key, "hex"));
    }
    return false;
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ user: null });
  await touchStreak(user);
  return Response.json({ user: serializeUser(user, true) });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body.action as string;

  if (action === "logout") {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    if (token) await db.session.deleteMany({ where: { token } });
    const res = Response.json({ ok: true });
    res.headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0`);
    return res;
  }

  const start = async (userId: string) => {
    const { token, expiresAt } = await createSession(userId, DEMO_DEVICE);
    return { token, expiresAt };
  };

  if (action === "demo") {
    const email = String(body.email ?? "");
    const user = await db.user.findUnique({ where: { email } });
    if (!user) return Response.json({ error: "Demo account not found" }, { status: 404 });
    const { token, expiresAt } = await start(user.id);
    return setCookie(Response.json({ user: serializeUser(user, true) }), token, expiresAt);
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const name = String(body.name ?? "").trim();
  if (!email || !email.includes("@")) return Response.json({ error: "A valid email is required" }, { status: 400 });

  if (action === "signup") {
    if (name.length < 2) return Response.json({ error: "Please tell us your name" }, { status: 400 });
    const password = String(body.password ?? "");
    if (password.length < 6) return Response.json({ error: "Password needs 6+ characters" }, { status: 400 });
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) return Response.json({ error: "That email is already on UniPath — log in instead." }, { status: 409 });
    const passwordHash = await hashPassword(password);
    const user = await db.user.create({ data: { email, name, passwordHash } });
    const { token, expiresAt } = await start(user.id);
    return setCookie(Response.json({ user: serializeUser(user, true) }), token, expiresAt);
  }

  if (action === "login") {
    const user = await db.user.findUnique({ where: { email } });
    if (!user) return Response.json({ error: "No UniPath account with that email yet — sign up first." }, { status: 404 });
    if (user.passwordHash) {
      const ok = await verifyPassword(String(body.password ?? ""), user.passwordHash);
      if (!ok) return Response.json({ error: "Wrong password" }, { status: 401 });
    }
    const { token, expiresAt } = await start(user.id);
    return setCookie(Response.json({ user: serializeUser(user, true) }), token, expiresAt);
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
