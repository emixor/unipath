import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, serializeUser } from "@/lib/server-utils";
import { toUS4 } from "@/lib/grades";
import { provenanceBlock } from "@/lib/pipeline/serve";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const me = await currentUserFromRequest(req);
  const user = me ? serializeUser(me, true) : null;

  // Single-scholarship fetch (additive, R23): detail pages request one record
  // plus its field-level pipeline evidence block.
  const singleId = sp.get("id");
  if (singleId) {
    const s = await db.scholarship.findUnique({
      where: { id: singleId },
      include: { university: { select: { name: true, country: true, slug: true } } },
    });
    if (!s) return Response.json({ error: "Scholarship not found" }, { status: 404 });
    const pipeline = await provenanceBlock("scholarship", s.id, s.pipelineState, s.completenessScore);
    return Response.json({
      scholarship: { ...s, deadline: s.deadline?.toISOString() ?? null },
      pipeline,
    });
  }

  const items = await db.scholarship.findMany({ include: { university: { select: { name: true, country: true, slug: true } } } });

  const q = (sp.get("q") ?? "").toLowerCase();
  const kind = sp.get("kind") ?? "";
  let list = items.map((s) => {
    const countryEligibility = parse<string[]>(s.countryEligibility, []);
    const fields = parse<string[]>(s.fields, []);
    const levels = parse<string[]>(s.levels, []);

    const out: any = {
      ...s,
      deadline: s.deadline?.toISOString() ?? null,
      countryEligibility, fields, levels,
      university: s.university ?? null,
    };

    // ——— Eligibility matching with explained reasons ———
    const reasons: string[] = [];
    let score = 50;
    if (user && user.grades?.value) {
      const gpa = toUS4(user.grades.system ?? "pct", user.grades.value);
      if (s.minGpa > 0) {
        if (gpa >= s.minGpa) { score += 20; reasons.push(`Your GPA (${gpa.toFixed(2)}) clears the ${s.minGpa} minimum`); }
        else { score -= 30; reasons.push(`Needs GPA ≥ ${s.minGpa} (yours: ${gpa.toFixed(2)})`); }
      }
    }
    if (user && levels.length && user.targetLevel) {
      if (levels.includes(user.targetLevel)) { score += 15; reasons.push(`Fits your ${user.targetLevel} level`); }
      else { score -= 20; reasons.push(`For ${levels.join("/") || "other"} applicants`); }
    }
    if (user && countryEligibility.length) {
      if (countryEligibility.includes(user.country)) { score += 20; reasons.push(`Open to students from ${user.country}`); }
      else { score -= 25; reasons.push(`Country-restricted: ${countryEligibility.slice(0, 3).join(", ")}…`); }
    } else if (user) { score += 5; reasons.push("Open to all nationalities"); }
    if (user && fields.length && user.field) {
      if (fields.some((f) => user.field.toLowerCase().includes(f.toLowerCase()) || f.toLowerCase().includes(user.field.toLowerCase()))) { score += 12; reasons.push("Matches your field"); }
    }
    if (s.needsEssay && user) reasons.push("Requires essay — check the coach before starting");
    out.matchScore = Math.max(5, Math.min(98, score));
    out.matchReasons = reasons;
    return out;
  });

  if (kind) list = list.filter((s) => s.kind === kind);
  if (q) list = list.filter((s) => `${s.name} ${s.provider} ${s.description}`.toLowerCase().includes(q));
  list.sort((a, b) => (b.matchScore ?? 50) - (a.matchScore ?? 50));
  if (sp.get("matched") === "1") list = list.filter((s) => (s.matchScore ?? 0) >= 50);

  return Response.json({ scholarships: list });
}
