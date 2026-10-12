import { db } from "@/lib/db";
import { BADGES } from "@/lib/badges";
import { assessRecord } from "@/lib/trust";
import type { User } from "@prisma/client";

export function parse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

export function hueFromStr(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

export async function awardBadge(userId: string, code: string) {
  if (!BADGES[code]) return null;
  const existing = await db.badge.findUnique({ where: { userId_code: { userId, code } } });
  if (existing) return null;
  const badge = await db.badge.create({ data: { userId, code } });
  await db.notification.create({
    data: { userId, kind: "badge", title: `Badge earned: ${BADGES[code].label}`, body: BADGES[code].description, ref: "profile" },
  });
  return badge;
}

export async function notify(userId: string, kind: string, title: string, body = "", ref = "") {
  await db.notification.create({ data: { userId, kind, title, body, ref } });
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Record daily activity & maintain streak. Returns new streak count. */
export async function touchStreak(user: User): Promise<number> {
  const d = today();
  if (user.lastActiveDay === d) return user.streakCount;
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const continuing = user.lastActiveDay === yesterday;
  const streak = continuing ? user.streakCount + 1 : 1;
  await db.user.update({ where: { id: user.id }, data: { lastActiveDay: d, streakCount: streak } });
  await db.dailyActivity.upsert({
    where: { userId_day: { userId: user.id, day: d } },
    create: { userId: user.id, day: d, points: 2 },
    update: { points: { increment: 2 } },
  });
  if (streak === 7) await awardBadge(user.id, "streak-7");
  if (streak === 30) await awardBadge(user.id, "streak-30");
  return streak;
}

export async function publicUser(u: User) {
  return {
    id: u.id, name: u.name, role: u.role, avatarHue: u.avatarHue, bio: u.bio,
    country: u.country, city: u.city, field: u.field, verified: u.verified, mentor: u.mentor,
    streakCount: u.streakCount,
  };
}

export function serializeUniversity(u: any) {
  const serialized = {
    ...u,
    languages: parse<string[]>(u.languages, []),
    fields: parse<string[]>(u.fields, []),
    deadlines: parse<{ intake: string; date: string; note: string }[]>(u.deadlines, []),
    tests: parse<string[]>(u.tests, []),
    changeLog: parse<{ date: string; summary: string; fields: string[] }[]>(u.changeLog, []),
    // Fee provenance block (R21): null fee = not in the record — UI must show
    // "check the official page", never a guessed number.
    fee: {
      applicationFeeUSD: u.applicationFeeUSD ?? null,
      waiverNote: u.feeWaiverNote ?? "",
      source: u.feeSource ?? "",
      verifiedAt: u.feeVerifiedAt ?? null,
    },
  };
  // Feature A (Data Trust & Staleness Engine): every served record carries an
  // explainable trust classification — freshness tier, confidence, warnings —
  // computed from the provenance the data model already stores.
  (serialized as any).trust = assessRecord({
    source: u.source ?? "Wikidata + univ.cc (WHED)",
    verifiedAt: u.verifiedAt,
    changeLog: serialized.changeLog,
    deadlines: serialized.deadlines,
    tuitionIntl: u.tuitionIntl,
    currency: u.currency,
  });
  return serialized;
}

export function serializeUser(u: User, full = false) {
  const base: any = {
    id: u.id, name: u.name, role: u.role, avatarHue: u.avatarHue, bio: u.bio,
    country: u.country, city: u.city, field: u.field, verified: u.verified, mentor: u.mentor,
    streakCount: u.streakCount, languages: parse<string[]>(u.languages, []),
  };
  if (!full) return base;
  return {
    ...base,
    email: u.email, onboarded: u.onboarded, targetLevel: u.targetLevel,
    targetCountries: parse<string[]>(u.targetCountries, []),
    budgetBand: u.budgetBand, stage: u.stage, examTimeline: parse<any[]>(u.examTimeline, []),
    grades: parse<any>(u.grades, {}), tests: parse<any[]>(u.tests, []),
    visibility: parse<Record<string, string>>(u.visibility, {}),
    accent: u.accent, density: u.density, reducedMotion: u.reducedMotion,
    focusMode: u.focusMode, anonDefault: u.anonDefault, quietHours: parse<any>(u.quietHours, {}),
    notifCats: parse<any>(u.notifCats, {}),
  };
}
