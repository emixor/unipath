import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, createSession, currentUserFromRequest, sessionCookie, clearSessionCookie } from "@/lib/session";
import { serializeUser, touchStreak } from "@/lib/server-utils";
import { randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { readBody, boundedTrim } from "@/lib/validate";
import { limitOr429, clientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
const DEMO_DEVICE = "UniPath Web";

/**
 * Demo personas are seeded with `@unipath.demo` addresses and no password —
 * they exist so reviewers can walk a populated workspace instantly. The gate
 * below is what keeps that convenience from becoming an account-takeover
 * primitive: `action:"demo"` refuses every address outside that domain, so a
 * real signup (which always has a password) can only be entered with the
 * password that created it.
 */
const DEMO_DOMAIN = "@unipath.demo";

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
  // Brute-force resistance: 15 auth attempts / 5 min / IP across all actions.
  const limited = await limitOr429(req, `ip:${clientIp(req)}:auth`, 15, 5 * 60_000);
  if (limited) return limited;

  const parsed = await readBody(req, 8_000);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const body = parsed.data as Record<string, unknown>;
  const action = String(body.action ?? "");

  if (action === "logout") {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    if (token) await db.session.deleteMany({ where: { token } });
    const res = Response.json({ ok: true });
    res.headers.append("Set-Cookie", clearSessionCookie());
    return res;
  }

  const start = async (userId: string) => {
    const { token, expiresAt } = await createSession(userId, DEMO_DEVICE);
    return { token, expiresAt };
  };

  if (action === "demo") {
    const email = boundedTrim(body.email, 200).toLowerCase();
    if (!email.endsWith(DEMO_DOMAIN)) {
      return Response.json({ error: "Demo doors are only for UniPath's published demo accounts." }, { status: 403 });
    }
    const user = await db.user.findUnique({ where: { email } });
    if (!user) return Response.json({ error: "Demo account not found" }, { status: 404 });
    const { token, expiresAt } = await start(user.id);
    return Response.json({ user: serializeUser(user, true) }, { headers: { "Set-Cookie": sessionCookie(token, expiresAt) } });
  }

  const email = boundedTrim(body.email, 200).toLowerCase();
  const name = boundedTrim(body.name, 80);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "A valid email is required" }, { status: 400 });

  if (action === "signup") {
    const limitedSignup = await limitOr429(req, `ip:${clientIp(req)}:signup`, 5, 60 * 60_000);
    if (limitedSignup) return limitedSignup;
    if (name.length < 2) return Response.json({ error: "Please tell us your name" }, { status: 400 });
    if (email.endsWith(DEMO_DOMAIN)) return Response.json({ error: "That address is reserved for UniPath demo accounts." }, { status: 400 });
    const password = String(body.password ?? "");
    if (password.length < 6 || password.length > 200) return Response.json({ error: "Password needs 6+ characters" }, { status: 400 });
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) return Response.json({ error: "That email is already on UniPath — log in instead." }, { status: 409 });
    const passwordHash = await hashPassword(password);
    const user = await db.user.create({ data: { email, name, passwordHash } });
    const { token, expiresAt } = await start(user.id);
    return Response.json({ user: serializeUser(user, true) }, { headers: { "Set-Cookie": sessionCookie(token, expiresAt) } });
  }

  if (action === "login") {
    // Per-account throttle so one mailbox can't be hammered either.
    const limitedLogin = await limitOr429(req, `login:${email}`, 8, 5 * 60_000);
    if (limitedLogin) return limitedLogin;
    const user = await db.user.findUnique({ where: { email } });
    // Generic failure copy for both "no account" and "wrong password" so the
    // endpoint can't be used to enumerate which emails have accounts. The
    // signup flow deliberately stays specific (it's a UX necessity, and the
    // error only confirms what the signup form itself would confirm).
    const genericFail = () => Response.json({ error: "Email or password didn't match an account." }, { status: 401 });
    if (!user) {
      // Burn comparable time so response latency doesn't leak existence either.
      await verifyPassword(String(body.password ?? ""), `scrypt$00$${"0".repeat(64)}`);
      return genericFail();
    }
    if (user.passwordHash) {
      const ok = await verifyPassword(String(body.password ?? ""), user.passwordHash);
      if (!ok) return genericFail();
    } else {
      // Passwordless accounts are exactly the seeded demo personas; they are
      // entered through the demo door, never through the password door.
      return Response.json({ error: "This is a UniPath demo account — use the demo door on the landing page." }, { status: 403 });
    }
    const { token, expiresAt } = await start(user.id);
    return Response.json({ user: serializeUser(user, true) }, { headers: { "Set-Cookie": sessionCookie(token, expiresAt) } });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
