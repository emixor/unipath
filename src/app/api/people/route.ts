import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, notify } from "@/lib/server-utils";
import { toUS4 } from "@/lib/grades";
import { readBody } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/** People discovery: "similar journey" matching over shared, user-visible attributes only. */
export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").toLowerCase();
  const filterField = sp.get("field") ?? "";
  const filterCountry = sp.get("country") ?? "";
  const filterTarget = sp.get("target") ?? "";
  const mentors = sp.get("mentors") === "1";

  const users = await db.user.findMany({
    where: { onboarded: true },
    include: { followers: { select: { followerId: true } } },
  });

  let list = users.map((u) => {
    const visibility = parse<Record<string, string>>(u.visibility, {});
    const followerCount = u.followers.length;
    const following = me ? u.followers.some((f) => f.followerId === me.id) : false;
    const sim: string[] = [];
    let score = 0;
    if (me) {
      if (u.country === me.country && u.id !== me.id) { sim.push("Same country"); score += 10; }
      if (u.field && me.field && u.field.toLowerCase() === me.field.toLowerCase()) { sim.push("Same field"); score += 12; }
      const myTargets = parse<string[]>(me.targetCountries, []);
      const theirTargets = parse<string[]>(u.targetCountries, []);
      const overlap = myTargets.filter((t) => theirTargets.includes(t));
      if (overlap.length) { sim.push(`Both targeting ${overlap[0]}`); score += 14; }
      if (u.stage && me.stage && u.stage === me.stage) { sim.push("Same stage"); score += 6; }
      // exam-date proximity
      const myExams = parse<any[]>(me.examTimeline, []);
      const theirExams = parse<any[]>(u.examTimeline, []);
      if (myExams[0]?.exam && theirExams.some((e) => e.exam === myExams[0].exam)) { sim.push(`Both taking ${myExams[0].exam}`); score += 8; }
    }
    return {
      id: u.id, name: u.name, role: u.role, avatarHue: u.avatarHue, bio: u.bio,
      country: u.country, city: u.city, field: u.field, verified: u.verified,
      mentor: u.mentor, streakCount: u.streakCount, stage: u.stage,
      targetCountries: theirTargetsSafe(u),
      followerCount, following, similar: sim, score,
    };
  });

  list = list.filter((u) => u.id !== me?.id);
  if (mentors) list = list.filter((u) => u.mentor);
  if (filterField) list = list.filter((u) => u.field.toLowerCase().includes(filterField.toLowerCase()));
  if (filterCountry) list = list.filter((u) => u.country === filterCountry);
  if (filterTarget) list = list.filter((u) => u.targetCountries.includes(filterTarget));
  if (q) list = list.filter((u) => `${u.name} ${u.bio} ${u.field} ${u.country} ${u.city}`.toLowerCase().includes(q));

  list.sort((a, b) => b.score - a.score || b.followerCount - a.followerCount);

  const countries = [...new Set(users.map((u) => u.country).filter(Boolean))].sort();
  return Response.json({ people: list, countries });
}

function theirTargetsSafe(u: any) { return parse<string[]>(u.targetCountries, []); }

export async function POST(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 4000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const targetId = String(b.userId ?? "");
  if (targetId === me.id) return Response.json({ error: "You already follow yourself, spiritually" }, { status: 400 });
  const existing = await db.follow.findUnique({ where: { followerId_followingId: { followerId: me.id, followingId: targetId } } });
  if (existing) {
    await db.follow.delete({ where: { id: existing.id } });
    return Response.json({ following: false });
  }
  await db.follow.create({ data: { followerId: me.id, followingId: targetId } });
  const mutuals = await db.follow.findMany({ where: { followerId: targetId, followingId: me.id } });
  await notify(targetId, "follow", `${me.name} joined your network`, mutuals.length ? `You follow each other now` : "Say hello in Messages", "people");
  return Response.json({ following: true, mutual: mutuals.length > 0 });
}
