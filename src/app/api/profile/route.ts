import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { serializeUser, awardBadge } from "@/lib/server-utils";
import { readBody, boundedTrim } from "@/lib/validate";

export const runtime = "nodejs";

/**
 * Server-side field allowlist for self-service profile updates (SEC-001 fix).
 *
 * The handler previously copied a client-supplied `role` straight into
 * `user.update` — any student could escalate to counselor/admin in one request
 * and reach the counselor desk (every student's roster, applications, notes and
 * wellbeing pulse). Reproduced live during the external audit; this allowlist is
 * the remediation.
 *
 * NEVER client-settable: role, verified, email, id, passwordHash, streakCount,
 * lastActiveDay, moodSharing (own consent lives in /api/wellbeing), homeCurrency
 * (lives in /api/offers), timestamps. Role transitions happen only through a
 * dedicated admin pathway — never here.
 */
const PROFILE_STRINGS: Record<string, { max: number }> = {
  name: { max: 80 },
  bio: { max: 2000 },
  country: { max: 80 },
  city: { max: 80 },
  field: { max: 80 },
};

const PROFILE_ENUMS: Record<string, string[]> = {
  targetLevel: ["", "bachelor", "master", "phd", "foundation", "diploma"],
  budgetBand: ["", "low", "medium", "high", "full-ride"],
  stage: ["", "exploring", "shortlisting", "testing", "applying", "decided"],
};

/** JSON-serialized columns a client may set, with a strict size ceiling. */
const PROFILE_JSON_FIELDS: Record<string, number> = {
  languages: 4000,
  targetCountries: 4000,
  examTimeline: 8000,
  grades: 4000,
  tests: 8000,
  visibility: 2000,
};

function rejectProtectedFields(b: Record<string, unknown>, userId: string) {
  const protectedKeys = ["role", "verified", "email", "id", "passwordHash", "streakCount", "moodSharing", "homeCurrency"];
  const attempted = protectedKeys.filter((k) => k in b);
  if (attempted.length > 0) {
    // Loud, structured, non-blocking: makes any future mass-assignment probe
    // visible in logs without leaking values back to the caller.
    console.warn("profile: rejected protected-field assignment", { userId, attempted });
  }
}

function collectProfileData(b: Record<string, unknown>): { data: Record<string, unknown>; errors: string[] } {
  const data: Record<string, unknown> = {};
  const errors: string[] = [];

  for (const [key, { max }] of Object.entries(PROFILE_STRINGS)) {
    if (b[key] === undefined) continue;
    const v = boundedTrim(b[key], max);
    data[key] = v;
  }
  for (const [key, allowed] of Object.entries(PROFILE_ENUMS)) {
    if (b[key] === undefined) continue;
    const v = String(b[key] ?? "");
    if (!allowed.includes(v)) {
      errors.push(`Invalid value for ${key}`);
      continue;
    }
    data[key] = v;
  }
  for (const [key, cap] of Object.entries(PROFILE_JSON_FIELDS)) {
    if (b[key] === undefined) continue;
    try {
      // Validate shape and normalize through serialize/parse so nothing raw
      // and unbounded reaches the column. Values must survive a JSON
      // round-trip; non-serializable input is rejected, not guessed.
      const parsed = JSON.parse(JSON.stringify(b[key] ?? null));
      const encoded = JSON.stringify(parsed);
      if (encoded.length > cap) {
        errors.push(`${key} is too large`);
        continue;
      }
      data[key] = encoded;
    } catch {
      errors.push(`${key} is not valid data`);
    }
  }
  if (b.avatarHue !== undefined) {
    const hue = Number(b.avatarHue);
    if (!Number.isFinite(hue)) errors.push("avatarHue must be a number");
    else data.avatarHue = ((Math.round(hue) % 360) + 360) % 360;
  }
  return { data, errors };
}

export async function PUT(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as Record<string, unknown>;

  rejectProtectedFields(b, user.id);
  const { data, errors } = collectProfileData(b);
  if (errors.length > 0) return Response.json({ error: errors[0] }, { status: 400 });
  if (b.onboarded) data.onboarded = true;

  if (Object.keys(data).length === 0) return Response.json({ error: "Nothing to update" }, { status: 400 });
  const updated = await db.user.update({ where: { id: user.id }, data });
  if (b.onboarded) await awardBadge(user.id, "onboarded");
  return Response.json({ user: serializeUser(updated, true) });
}

export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as Record<string, unknown>;

  rejectProtectedFields(b, user.id);
  const data: Record<string, unknown> = {};
  if (b.accent !== undefined) data.accent = boundedTrim(b.accent, 40);
  if (b.density !== undefined) data.density = boundedTrim(b.density, 40);
  if (b.reducedMotion !== undefined) data.reducedMotion = !!b.reducedMotion;
  if (b.focusMode !== undefined) data.focusMode = !!b.focusMode;
  if (b.anonDefault !== undefined) data.anonDefault = !!b.anonDefault;
  if (b.mentor !== undefined) data.mentor = !!b.mentor;
  for (const key of ["quietHours", "slots"] as const) {
    if (b[key] !== undefined) {
      try {
        const encoded = JSON.stringify(JSON.parse(JSON.stringify(b[key])));
        if (encoded.length > 4000) return Response.json({ error: `${key} is too large` }, { status: 400 });
        data[key] = encoded;
      } catch {
        return Response.json({ error: `${key} is not valid data` }, { status: 400 });
      }
    }
  }
  if (Object.keys(data).length === 0) return Response.json({ error: "Nothing to update" }, { status: 400 });
  const updated = await db.user.update({ where: { id: user.id }, data });
  return Response.json({ user: serializeUser(updated, true) });
}
