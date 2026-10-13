import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { awardBadge, parse } from "@/lib/server-utils";
import { readBody, requiredId, dateOr400 } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const STATUSES = ["shortlisted", "researching", "progress", "submitted", "decision"];

// R21-g fee honesty: the four legal fee states, and the university columns the
// client needs to render fees without inventing them. null applicationFeeUSD
// means "not in the record" — the UI must show "check the official page",
// never $0 or a guessed number.
const FEE_STATUSES = ["unpaid", "paid", "waiver-requested", "waived"];
const UNI_SELECT = {
  name: true,
  country: true,
  city: true,
  slug: true,
  deadlines: true,
  applicationFeeUSD: true,
  feeWaiverNote: true,
  feeSource: true,
  feeVerifiedAt: true,
};

// Same shape serializeUniversity emits for universities: parsed deadlines plus
// a `fee` provenance block on every application's university.
function serializeApplication(a: any) {
  return {
    ...a,
    university: a.university
      ? {
          ...a.university,
          deadlines: parse<{ intake: string; date: string; note: string }[]>(a.university.deadlines, []),
          fee: {
            applicationFeeUSD: a.university.applicationFeeUSD ?? null,
            waiverNote: a.university.feeWaiverNote ?? "",
            source: a.university.feeSource ?? "",
            verifiedAt: a.university.feeVerifiedAt ?? null,
          },
        }
      : a.university,
  };
}

async function me(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return null;
  return user;
}

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const items = await db.application.findMany({
    where: { userId: user.id },
    include: { university: { select: UNI_SELECT } },
    orderBy: [{ priority: "asc" }, { updatedAt: "desc" }],
  });
  return Response.json({ applications: items.map(serializeApplication) });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "applications", 60);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.universityId || !b.program) return Response.json({ error: "University and program are required" }, { status: 400 });
  const uni = await db.university.findUnique({ where: { id: b.universityId } });
  if (!uni) return Response.json({ error: "That university doesn't exist in the Atlas" }, { status: 400 });
  if (b.feeStatus !== undefined && !FEE_STATUSES.includes(b.feeStatus)) {
    return Response.json({ error: "feeStatus must be one of: unpaid, paid, waiver-requested, waived" }, { status: 400 });
  }
  let deadline: Date | null = null;
  const badDate = dateOr400(b.deadline, (d) => { deadline = d; });
  if (badDate) return badDate;
  const app = await db.application.create({
    data: {
      userId: user.id, universityId: b.universityId, program: b.program,
      degree: b.degree ?? "bachelor", intake: b.intake ?? "Fall 2026",
      status: STATUSES.includes(b.status) ? b.status : "shortlisted",
      feeStatus: FEE_STATUSES.includes(b.feeStatus) ? b.feeStatus : undefined,
      deadline, notes: b.notes ?? "",
      priority: Number(b.priority ?? 9),
    },
    include: { university: { select: UNI_SELECT } },
  });
  await awardBadge(user.id, "first-application");
  return Response.json({ application: serializeApplication(app) });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "applications", 60);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing application id" }, { status: 400 });
  const existing = await db.application.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  if (b.status && STATUSES.includes(b.status)) data.status = b.status;
  if (b.decision) data.decision = b.decision;
  if (b.program !== undefined) data.program = b.program;
  if (b.notes !== undefined) data.notes = b.notes;
  if (b.priority !== undefined) data.priority = Number(b.priority);
  if (b.deadline !== undefined) { const bad = dateOr400(b.deadline, (d) => { data.deadline = d; }); if (bad) return bad; }
  if (b.intake !== undefined) data.intake = b.intake;
  if (b.feeStatus !== undefined) {
    if (!FEE_STATUSES.includes(b.feeStatus)) {
      return Response.json({ error: "feeStatus must be one of: unpaid, paid, waiver-requested, waived" }, { status: 400 });
    }
    data.feeStatus = b.feeStatus;
  }
  const app = await db.application.update({ where: { id }, data, include: { university: { select: UNI_SELECT } } });
  if (b.status === "submitted") await awardBadge(user.id, "submitted-first");
  if (b.decision === "offer") {
    await awardBadge(user.id, "first-offer");
    await db.notification.create({ data: { userId: user.id, kind: "system", title: "Offer recorded!", body: `${app.university.name} — celebrate, then compare offers in the Atlas.`, ref: "applications" } });
  }
  return Response.json({ application: serializeApplication(app) });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "applications", 60);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing application id" }, { status: 400 });
  const existing = await db.application.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.application.delete({ where: { id } });
  return Response.json({ ok: true });
}
