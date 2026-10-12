import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, createSession, currentUserFromRequest, sessionCookie, clearSessionCookie, hashSessionToken } from "@/lib/session";
import { serializeUser, touchStreak } from "@/lib/server-utils";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "crypto";
import { readBody, boundedTrim } from "@/lib/validate";
import { limitOr429, clientIp } from "@/lib/rate-limit";
import { sendEmail, passwordProblems } from "@/lib/email";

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

// SEC-005: single-use, expiring tokens for password reset and email
// verification. Only the SHA-256 hash is stored, so a database read can never
// mint a working link. Raw tokens exist solely inside the delivered link.
const RESET_TTL_MS = 30 * 60_000; // ≤30 minutes, per the remediation spec
const VERIFY_TTL_MS = 24 * 60 * 60_000;

function tokenHash(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

async function issueAuthToken(userId: string, kind: "reset" | "verify") {
  const raw = randomBytes(32).toString("hex"); // 256-bit
  await db.authToken.create({
    data: { kind, userId, tokenHash: tokenHash(raw), expiresAt: new Date(Date.now() + (kind === "reset" ? RESET_TTL_MS : VERIFY_TTL_MS)) },
  });
  return raw;
}

async function consumeAuthToken(raw: string, kind: "reset" | "verify") {
  const record = await db.authToken.findUnique({ where: { tokenHash: tokenHash(raw) } });
  if (!record || record.kind !== kind || record.usedAt || record.expiresAt.getTime() < Date.now()) return null;
  await db.authToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
  return record;
}

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ user: null });
  await touchStreak(user);
  return Response.json({ user: serializeUser(user, true) });
}

export async function POST(req: NextRequest) {
  const parsed = await readBody(req, 8_000);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const body = parsed.data as Record<string, unknown>;
  const action = String(body.action ?? "");

  // OPS-001: logout must NEVER be rate-limited — a user under a throttled IP
  // (shared NAT, hostile sibling traffic) still has to be able to end their
  // session. It's idempotent and self-scoped, so it sits before the limiter.
  if (action === "logout") {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    if (token) await db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
    const res = Response.json({ ok: true });
    res.headers.append("Set-Cookie", clearSessionCookie());
    return res;
  }

  // SEC-005: account recovery sits before the brute-force limiter on purpose.
  // These endpoints return generic responses and guard 256-bit random tokens —
  // there is nothing to brute-force — while a shared IP exhausted by a login
  // flood must not lock a legitimate user out of RECOVERING their account.
  // Each keeps its own dedicated velocity caps below.
  if (action === "request-reset" || action === "reset" || action === "verify-email") {
    const gated = await limitOr429(req, `ip:${clientIp(req)}:recovery`, 20, 60 * 60_000);
    if (gated) return gated;
    if (action === "request-reset") {
      const email2 = boundedTrim(body.email, 200).toLowerCase();
      const perEmail = await limitOr429(req, `reset:${email2}`, 3, 60 * 60_000);
      if (perEmail) return perEmail;
      if (!email2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email2)) {
        // Same generic response as a miss — don't confirm address validity.
        return Response.json({ ok: true, message: "If that address has an account, a reset link is on its way. The link expires in 30 minutes." });
      }
      const user = await db.user.findUnique({ where: { email: email2 } });
      const generic = () => Response.json({ ok: true, message: "If that address has an account, a reset link is on its way. The link expires in 30 minutes." });
      if (!user || !user.passwordHash) return generic(); // demo personas are passwordless; nothing to reset
      const raw = await issueAuthToken(user.id, "reset");
      const outcome = await sendEmail(
        email2,
        "Reset your UniPath password",
        `Someone (hopefully you) asked to reset your UniPath password. This link works once and expires in 30 minutes:\n\n${appUrl(req)}/reset?token=${raw}\n\nIf you didn't request this, you can safely ignore it — your password stays as it was.`,
      );
      if (outcome === "failed") console.warn("request-reset: provider rejected mail", { userId: user.id });
      return generic();
    }
    if (action === "reset") {
      const raw = String(body.token ?? "");
      const password = String(body.password ?? "");
      if (!raw) return Response.json({ error: "Reset link is missing its token." }, { status: 400 });
      const problems = passwordProblems(password);
      if (problems.length > 0) return Response.json({ error: problems.join(" ") }, { status: 400 });
      const record = await consumeAuthToken(raw, "reset");
      if (!record) return Response.json({ error: "That reset link is invalid, used, or expired. Request a fresh one." }, { status: 400 });
      const passwordHash = await hashPassword(password);
      // Rotate credentials properly: new password + every existing session dies.
      await db.$transaction([
        db.user.update({ where: { id: record.userId }, data: { passwordHash } }),
        db.session.deleteMany({ where: { userId: record.userId } }),
      ]);
      return Response.json({ ok: true, message: "Password updated and all sessions signed out. Log in with your new password." });
    }
    // action === "verify-email"
    const raw = String(body.token ?? "");
    if (!raw) return Response.json({ error: "Verification link is missing its token." }, { status: 400 });
    const record = await consumeAuthToken(raw, "verify");
    if (!record) return Response.json({ error: "That verification link is invalid, used, or expired." }, { status: 400 });
    const user = await db.user.update({ where: { id: record.userId }, data: { verified: "student-email" } });
    return Response.json({ ok: true, message: `Email confirmed — welcome, ${user.name}. The verified-student badge is yours.`, verified: "student-email" });
  }

  // Brute-force resistance: 15 auth attempts / 5 min / IP across the remaining
  // (guessable) actions: login, signup, demo, change-password.
  const limited = await limitOr429(req, `ip:${clientIp(req)}:auth`, 15, 5 * 60_000);
  if (limited) return limited;

  const start = async (userId: string) => {
    const { token, expiresAt } = await createSession(userId, DEMO_DEVICE);
    return { token, expiresAt };
  };

  if (action === "demo") {
    const email = boundedTrim(body.email, 200).toLowerCase();
    if (!email.endsWith(DEMO_DOMAIN)) {
      return Response.json({ error: "Demo doors are only for UniPath's published demo accounts." }, { status: 403 });
    }
    let user = await db.user.findUnique({ where: { email } });
    if (!user) {
      // Fresh deployment without provisioned demo data: self-provision once
      // (strict empty-database gate inside ensureSeeded; never touches a
      // populated DB) and retry the lookup. Covers hosts whose deploy
      // pipeline has no seed step.
      try {
        const total = await db.user.count();
        if (total === 0) {
          const { ensureSeeded } = await import("@/lib/seed");
          await ensureSeeded();
          user = await db.user.findUnique({ where: { email } });
        }
      } catch (e) {
        console.error("[auth] demo self-provision failed:", e);
        return Response.json(
          { error: "Demo data is still being provisioned — try again in a moment." },
          { status: 503 },
        );
      }
    }
    if (!user) {
      return Response.json(
        {
          error: "Demo account not found",
          hint: "Fresh deployments self-seed on first boot; otherwise run `bun prisma/seed.ts` (SEED_DEMO=true in Docker).",
        },
        { status: 404 },
      );
    }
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
    // SEC-005: 10+ chars + local common-password screen (see lib/email.ts).
    const problems = passwordProblems(password);
    if (problems.length > 0) return Response.json({ error: problems.join(" ") }, { status: 400 });
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) return Response.json({ error: "That email is already on UniPath — log in instead." }, { status: 409 });
    const passwordHash = await hashPassword(password);
    const user = await db.user.create({ data: { email, name, passwordHash } });
    // Email verification (TRUST-001): the verified-student badge is granted
    // ONLY after the mailbox is confirmed — never from the domain string.
    const verifyToken = await issueAuthToken(user.id, "verify");
    await sendEmail(
      email,
      "Confirm your UniPath email",
      `Welcome to UniPath, ${name}. Confirm your email address to earn the verified-student badge:\n\n${appUrl(req)}/reset?verify=${verifyToken}\n\nThis link works once and expires in 24 hours.`,
    );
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

  // SEC-005: authenticated password change (requires the CURRENT password —
  // session theft alone must not be enough to own the account).
  if (action === "change-password") {
    const me = await currentUserFromRequest(req);
    if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
    if (!me.passwordHash) return Response.json({ error: "This account signs in through the demo door and has no password." }, { status: 400 });
    const current = String(body.currentPassword ?? "");
    const password = String(body.password ?? "");
    if (!(await verifyPassword(current, me.passwordHash))) return Response.json({ error: "Your current password didn't match." }, { status: 400 });
    const problems = passwordProblems(password);
    if (problems.length > 0) return Response.json({ error: problems.join(" ") }, { status: 400 });
    const passwordHash = await hashPassword(password);
    await db.user.update({ where: { id: me.id }, data: { passwordHash } });
    return Response.json({ ok: true, message: "Password changed. Other sessions stay signed in — sign them out from Settings if that wasn't you." });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}

/** Public origin for links in email — respects proxy headers when present. */
function appUrl(req: NextRequest) {
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  const host = req.headers.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}
