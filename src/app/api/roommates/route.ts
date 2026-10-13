import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Roommate finder — opt-in profiles for students heading to the same campus.
 * Compatibility is explained trait-by-trait ("5 of 6 preferences align"),
 * never a single opaque score. Nothing is shown except what people wrote.
 */
const UNI_SELECT = { id: true, name: true, country: true, city: true, slug: true } as const;

type Prefs = {
  sleep: string; cleanliness: number; guests: string; smoking: boolean; noise: string; study: string;
};

const TRAITS: { key: keyof Prefs; label: string; fmt: (v: any) => string }[] = [
  { key: "sleep", label: "Sleep schedule", fmt: (v) => ({ early: "early bird", late: "night owl", flexible: "flexible" }[v as string] ?? String(v)) },
  { key: "cleanliness", label: "Cleanliness", fmt: (v) => `${v}/5` },
  { key: "guests", label: "Guests", fmt: (v) => ({ rarely: "rarely host", sometimes: "sometimes host", often: "often host" }[v as string] ?? String(v)) },
  { key: "smoking", label: "Smoking", fmt: (v) => (v ? "smokes" : "smoke-free") },
  { key: "noise", label: "Noise level", fmt: (v) => ({ quiet: "quiet", moderate: "moderate", social: "social" }[v as string] ?? String(v)) },
  { key: "study", label: "Study spot", fmt: (v) => ({ "in-room": "in-room", library: "library", mixed: "mixed" }[v as string] ?? String(v)) },
];

function agreement(mine: Prefs | null, theirs: Prefs) {
  if (!mine) return { matches: 0, total: TRAITS.length, aligned: [], differed: TRAITS.map((t) => t.label) };
  const aligned: string[] = [];
  const differed: string[] = [];
  for (const t of TRAITS) {
    const a = mine[t.key] as any;
    const b = theirs[t.key] as any;
    const ok = t.key === "cleanliness" ? Math.abs(Number(a) - Number(b)) <= 1 : a === b;
    (ok ? aligned : differed).push(t.label);
  }
  return { matches: aligned.length, total: TRAITS.length, aligned, differed };
}

const serialize = (p: any, mine: Prefs | null, viewerId: string) => {
  const prefs: Prefs = { sleep: p.sleep, cleanliness: p.cleanliness, guests: p.guests, smoking: p.smoking, noise: p.noise, study: p.study };
  const cmp = agreement(mine, prefs);
  return {
    id: p.id, universityId: p.universityId, university: p.university ?? null,
    intake: p.intake, budget: p.budget, bio: p.bio, active: p.active,
    updatedAt: p.updatedAt,
    user: p.user,
    prefs,
    match: mine && p.user.id !== viewerId ? cmp : null,
    prefsVsMine: mine && p.user.id !== viewerId
      ? TRAITS.map((t) => ({
          label: t.label,
          mine: t.fmt(mine[t.key] as any),
          theirs: t.fmt(prefs[t.key]),
          ok: cmp.aligned.includes(t.label),
        }))
      : null,
  };
};

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const mine = await db.roommateProfile.findUnique({
    where: { userId: user.id },
    include: { user: { select: { id: true, name: true, avatarHue: true, country: true, city: true, field: true, verified: true } }, university: { select: UNI_SELECT } },
  });
  const minePrefs = mine ? { sleep: mine.sleep, cleanliness: mine.cleanliness, guests: mine.guests, smoking: mine.smoking, noise: mine.noise, study: mine.study } : null;
  const profiles = await db.roommateProfile.findMany({
    where: { active: true },
    include: { user: { select: { id: true, name: true, avatarHue: true, country: true, city: true, field: true, verified: true } }, university: { select: UNI_SELECT } },
    orderBy: { updatedAt: "desc" },
  });
  const list = profiles.map((p) => serialize(p, minePrefs, user.id));
  const sameUni = list.filter((p) => p.user.id !== user.id && mine?.universityId && p.universityId === mine.universityId);
  sameUni.sort((a, b) => (b.match!.matches - a.match!.matches));
  return Response.json({ mine: mine ? serialize(mine, minePrefs, user.id) : null, profiles: list, sameUniversity: sameUni.map((p) => p.id) });
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roommates", 30);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const data: any = {
    intake: b.intake ?? "Fall 2027",
    budget: Math.max(0, Math.min(5000, Number(b.budget) || 800)),
    sleep: ["early", "late", "flexible"].includes(b.sleep) ? b.sleep : "flexible",
    cleanliness: Math.max(1, Math.min(5, Number(b.cleanliness) || 3)),
    guests: ["rarely", "sometimes", "often"].includes(b.guests) ? b.guests : "sometimes",
    smoking: !!b.smoking,
    noise: ["quiet", "moderate", "social"].includes(b.noise) ? b.noise : "moderate",
    study: ["in-room", "library", "mixed"].includes(b.study) ? b.study : "mixed",
    bio: (b.bio ?? "").slice(0, 500),
    active: b.active !== false,
  };
  if (b.universityId) {
    const uni = await db.university.findUnique({ where: { id: b.universityId } });
    if (!uni) return Response.json({ error: "University not found" }, { status: 400 });
    data.universityId = b.universityId;
  } else {
    data.universityId = null;
  }
  const profile = await db.roommateProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...data },
    update: data,
    include: { user: { select: { id: true, name: true, avatarHue: true, country: true, city: true, field: true, verified: true } }, university: { select: UNI_SELECT } },
  });
  const minePrefs = { sleep: profile.sleep, cleanliness: profile.cleanliness, guests: profile.guests, smoking: profile.smoking, noise: profile.noise, study: profile.study };
  return Response.json({ profile: serialize(profile, minePrefs, user.id) }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roommates", 30);
  if (limited) return limited;
  await db.roommateProfile.updateMany({ where: { userId: user.id }, data: { active: false } });
  return Response.json({ ok: true });
}
