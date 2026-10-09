import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { computeReadiness, summarizeReadiness, type ReadinessUniversity, type ReadinessApplication, type ReadinessStudent, type ReadinessContext } from "@/lib/readiness";
import { readBody } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/readiness                        → per-application summaries for the radar strip
 * GET /api/readiness?applicationId=X        → full readiness breakdown for ONE application
 * GET /api/readiness?universityId=Y         → PRE-SHORTLIST eligibility explorer for a
 *                                             university, computed against the caller's
 *                                             own profile (deterministic, tracker-free)
 *
 * Authorization: every application is scoped to the session user at the query
 * level — cross-student readiness is unrepresentable by construction. The
 * explorer mode reads only the caller's own profile plus public Atlas data.
 */
export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });

  const applicationId = req.nextUrl.searchParams.get("applicationId");
  const universityId = req.nextUrl.searchParams.get("universityId");

  const student: ReadinessStudent = {
    grades: me.grades,
    tests: me.tests,
    budgetBand: me.budgetBand,
    field: me.field,
  };

  if (universityId) {
    // Explorer mode: no tracker required. The synthetic application carries
    // status "exploring" so tracker-specific checks (vault docs, tasks,
    // tracked-deadline runway) self-skip in the engine, and the deadline
    // check becomes an informational on-file fact.
    const uni = await db.university.findUnique({ where: { id: universityId } });
    if (!uni) return Response.json({ error: "Not found" }, { status: 404 });
    const scholarshipCount = await db.scholarship.count({ where: { universityId } });
    const readinessUni = toReadinessUni(uni as any, scholarshipCount);
    const syntheticApp: ReadinessApplication = {
      program: "",
      degree: "bachelor",
      status: "exploring",
      deadline: null,
    };
    const ctx: ReadinessContext = { docKinds: [], openTasks: [], mode: "explorer" };
    const result = computeReadiness(student, readinessUni, syntheticApp, ctx);
    return Response.json({
      readiness: result,
      university: { id: uni.id, name: uni.name },
    });
  }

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
    changeLog: parse<{ date: string }[]>(u.changeLog, []),
    deadlines: parse<{ intake: string; date: string; note?: string }[]>(u.deadlines, []),
    scholarshipCount,
  };
}

/**
 * POST /api/readiness { applicationId, action: "create-tasks" }
 *
 * Turns gap/unknown checks into tasks on the student's OWN application —
 * the bridge from "knowing" to "doing". Anti-spam contract, enforced in code:
 *  - only gap + unknown checks with at least one action become candidates
 *    (notes are context, never work);
 *  - a candidate is SKIPPED when an open task with the same normalized title
 *    already exists (re-running the check never duplicates work);
 *  - hard cap of 4 tasks per run, gaps before unknowns.
 */
export async function POST(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await limitOr429(req, `u:${me.id}:readiness-tasks`, 10, 60 * 60_000);
  if (limited) return limited;

  const _body = await readBody(req, 4096);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (b.action !== "create-tasks" || !b.applicationId) {
    return Response.json({ error: "Needs applicationId and action: create-tasks" }, { status: 400 });
  }

  const app = await db.application.findFirst({
    where: { id: String(b.applicationId), userId: me.id },
    include: { university: true },
  });
  if (!app) return Response.json({ error: "Not found" }, { status: 404 });

  const [docKinds, openTasks, scholarshipCount] = await Promise.all([
    db.vaultDoc.findMany({ where: { userId: me.id }, select: { kind: true } }),
    db.task.findMany({ where: { userId: me.id, done: false }, select: { title: true } }),
    db.scholarship.count({ where: { universityId: app.universityId } }),
  ]);

  const student: ReadinessStudent = { grades: me.grades, tests: me.tests, budgetBand: me.budgetBand, field: me.field };
  const uni = toReadinessUni(app.university as any, scholarshipCount);
  const application: ReadinessApplication = {
    program: app.program, degree: app.degree, status: app.status,
    deadline: app.deadline ? app.deadline.toISOString() : null,
  };
  const ctx: ReadinessContext = { docKinds: docKinds.map((d) => d.kind), openTasks };
  const result = computeReadiness(student, uni, application, ctx);

  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const existing = new Set(openTasks.map((t) => norm(t.title)));

  const candidates = result.checks
    .filter((c) => (c.status === "gap" || c.status === "unknown") && c.actions.length > 0)
    .sort((a, b2) => (a.status === "gap" ? -1 : 1) - (b2.status === "gap" ? -1 : 1));

  const CAP = 4;
  let added = 0, skipped = 0;
  for (const c of candidates) {
    if (added >= CAP) break;
    const title = `${c.label}: ${c.actions[0]}`.slice(0, 240);
    if (existing.has(norm(title))) { skipped++; continue; }
    await db.task.create({
      data: {
        userId: me.id,
        applicationId: app.id,
        title,
        detail: `${c.detail}\n\nFrom the readiness check against ${app.university.name}'s Atlas profile (${new Date().toISOString().slice(0, 10)}). Delete it if it isn't your work to do.`,
      },
    });
    existing.add(norm(title));
    added++;
  }
  skipped += Math.max(0, candidates.length - added - skipped);

  const message = added === 0
    ? "Nothing to add — your open tasks already cover every gap."
    : `${added} task${added === 1 ? "" : "s"} added${skipped > 0 ? ` · ${skipped} already on your list` : ""}`;
  return Response.json({ added, skipped, message }, { status: 201 });
}
