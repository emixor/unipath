import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody, requiredId } from "@/lib/validate";
import { buildPortfolio, type PlannerUniversity } from "@/lib/portfolio-planner";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Feature B — Constraint-Aware Application Portfolio Planner.
 *
 * GET  /api/portfolio-plan           → explainable reach/target/safe plan built
 *                                      from the student's profile + Atlas data.
 * GET  /api/portfolio-plan?saved=1   → the student's saved plans.
 * POST /api/portfolio-plan           → persist an accepted plan (named, ≤12).
 * DELETE /api/portfolio-plan         → delete one of your saved plans.
 *
 * Owner-scoped throughout. The planner NEVER fabricates an admission
 * probability — tiers are labelled estimates, unknown stays unknown.
 */

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  if (req.nextUrl.searchParams.get("saved") === "1") {
    const plans = await db.savedPlan.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 12 });
    return Response.json({
      plans: plans.map((p) => ({ id: p.id, name: p.name, payload: JSON.parse(p.payload), createdAt: p.createdAt })),
    });
  }

  const universities = (await db.university.findMany({ include: { scholarships: { select: { id: true } } } })).map(
    (u): PlannerUniversity => ({
      slug: u.slug,
      name: u.name,
      country: u.country,
      fields: u.fields,
      acceptanceRate: u.acceptanceRate,
      avgGpa: u.avgGpa || null,
      avgSat: u.avgSat || null,
      tuitionIntl: u.tuitionIntl,
      tuitionLocal: u.tuitionLocal,
      livingCost: u.livingCost,
      currency: u.currency,
      deadlines: u.deadlines,
      tests: u.tests,
      scholarshipCount: u.scholarships.length,
    }),
  );

  const plan = buildPortfolio(
    { grades: user.grades, tests: user.tests, targetLevel: user.targetLevel, targetCountries: user.targetCountries, budgetBand: user.budgetBand, field: user.field },
    universities,
  );
  // Honest context: what the plan could even compare (drives the "add your
  // grades/tests" empty-state instead of overconfident tiering).
  return Response.json({
    plan,
    profileBasis: {
      hasGrades: Boolean(user.grades && user.grades !== "{}"),
      hasTests: Boolean(user.tests && user.tests !== "[]"),
      budgetBand: user.budgetBand || null,
    },
  });
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await limitOr429(req, `u:${user.id}:plan-save`, 10, 60 * 60_000);
  if (limited) return limited;
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) return Response.json({ error: "Give the plan a name" }, { status: 400 });
  const payload = b.plan ?? null;
  if (!payload || typeof payload !== "object") return Response.json({ error: "Plan payload missing" }, { status: 400 });
  const count = await db.savedPlan.count({ where: { userId: user.id } });
  if (count >= 12) return Response.json({ error: "Plan shelf is full (12) — delete one to save another." }, { status: 400 });
  const saved = await db.savedPlan.create({ data: { userId: user.id, name, payload: JSON.stringify(payload) } });
  return Response.json({ plan: { id: saved.id, name: saved.name, payload, createdAt: saved.createdAt } }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 2000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const id = requiredId((_body.data as any)?.id);
  if (!id) return Response.json({ error: "Missing plan id" }, { status: 400 });
  const res = await db.savedPlan.deleteMany({ where: { id, userId: user.id } });
  if (res.count === 0) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}
