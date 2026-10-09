import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { computeReadiness, summarizeReadiness, type ReadinessUniversity, type ReadinessApplication, type ReadinessStudent, type ReadinessContext } from "@/lib/readiness";

export const runtime = "nodejs";

/**
 * GET /api/readiness                     → per-application summaries for the radar strip
 * GET /api/readiness?applicationId=X     → full readiness breakdown for ONE application
 *
 * Authorization: every application is scoped to the session user at the query
 * level — cross-student readiness is unrepresentable by construction.
 */
export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const applicationId = req.nextUrl.searchParams.get("applicationId");

  const student: ReadinessStudent = {
    grades: me.grades,
    tests: me.tests,
    budgetBand: me.budgetBand,
    field: me.field,
  };

  if (applicationId) {
    const app = await db.application.findFirst({
      where: { id: applicationId, userId: me.id },
      include: {
        university: true,
        tasks: { where: { done: false }, select: { title: true, due: true } },
      },
    });
    if (!app) return Response.json({ error: "Not found" }, { status: 404 });
    const [docKinds, scholarshipCount] = await Promise.all([
      db.vaultDoc.findMany({ where: { userId: me.id }, select: { kind: true } }),
      db.scholarship.count({ where: { universityId: app.universityId } }),
    ]);
    const uni = toReadinessUni(app.university as any, scholarshipCount);
    const application: ReadinessApplication = {
      program: app.program,
      degree: app.degree,
      status: app.status,
      deadline: app.deadline ? app.deadline.toISOString() : null,
    };
    const ctx: ReadinessContext = { docKinds: docKinds.map((d) => d.kind), openTasks: app.tasks };
    const result = computeReadiness(student, uni, application, ctx);
    return Response.json({ readiness: result, application: { id: app.id, university: app.university.name, program: app.program, status: app.status } });
  }

  // Summary mode for the dashboard / radar strip
  const apps = await db.application.findMany({
    where: { userId: me.id },
    include: { university: true },
    orderBy: [{ deadline: "asc" }, { updatedAt: "desc" }],
  });
  if (apps.length === 0) return Response.json({ summaries: [] });

  const [docKinds, allLinked] = await Promise.all([
    db.vaultDoc.findMany({ where: { userId: me.id }, select: { kind: true } }),
    db.scholarship.findMany({ where: { universityId: { in: apps.map((a) => a.universityId) } }, select: { universityId: true } }),
  ]);
  const linkedCount = new Map<string, number>();
  for (const s of allLinked) if (s.universityId) linkedCount.set(s.universityId, (linkedCount.get(s.universityId) ?? 0) + 1);

  const summaries = apps.map((app) => {
    const uni = toReadinessUni(app.university as any, linkedCount.get(app.universityId) ?? 0);
    const application: ReadinessApplication = {
      program: app.program,
      degree: app.degree,
      status: app.status,
      deadline: app.deadline ? app.deadline.toISOString() : null,
    };
    const ctx: ReadinessContext = {
      docKinds: docKinds.map((d) => d.kind),
      openTasks: [], // tasks intentionally omitted in summary mode (2N-query bound stays flat)
    };
    const result = computeReadiness(student, uni, application, ctx);
    return {
      applicationId: app.id,
      university: app.university.name,
      universityId: app.universityId,
      program: app.program,
      status: app.status,
      deadline: app.deadline ? app.deadline.toISOString() : null,
      priority: app.priority,
      ...summarizeReadiness(result),
    };
  });

  return Response.json({ summaries });
}

function toReadinessUni(u: any, scholarshipCount: number): ReadinessUniversity {
  const parse = <T>(raw: unknown, fb: T): T => {
    if (Array.isArray(raw)) return raw as unknown as T;
    try { const v = JSON.parse(String(raw || "")); return v ?? fb; } catch { return fb; }
  };
  return {
    name: u.name,
    tuitionIntl: u.tuitionIntl,
    livingCost: u.livingCost,
    avgGpa: u.avgGpa,
    avgSat: u.avgSat,
    tests: parse<string[]>(u.tests, []),
    fields: parse<string[]>(u.fields, []),
    languages: parse<string[]>(u.languages, []),
    source: u.source,
    verifiedAt: u.verifiedAt ? new Date(u.verifiedAt).toISOString() : null,
    scholarshipCount,
  };
}
