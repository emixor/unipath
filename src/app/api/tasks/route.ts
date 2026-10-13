import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { awardBadge } from "@/lib/server-utils";
import { readBody, requiredId, dateOr400 } from "@/lib/validate";
import { parseSubtasks, stringifySubtasks } from "@/lib/task-serialize";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

// QA round: task titles are short labels by nature — an unbounded title
// (5000+ chars stored raw in the load probe) is a data-hygiene defect, not
// a feature. Detail gets a generous essay-sized ceiling.
const MAX_TITLE = 200;
const MAX_DETAIL = 2000;

function fieldBounds(b: { title?: unknown; detail?: unknown }): Response | null {
  if (b.title !== undefined) {
    const t = String(b.title);
    if (t.trim().length > MAX_TITLE) return Response.json({ error: `Task title is limited to ${MAX_TITLE} characters.` }, { status: 400 });
  }
  if (b.detail !== undefined) {
    const d = String(b.detail);
    if (d.length > MAX_DETAIL) return Response.json({ error: `Task detail is limited to ${MAX_DETAIL} characters.` }, { status: 400 });
  }
  return null;
}

async function me(req: NextRequest) {
  return currentUserFromRequest(req);
}

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const tasks = await db.task.findMany({ where: { userId: user.id }, orderBy: [{ done: "asc" }, { due: "asc" }] });
  return Response.json({ tasks: tasks.map((t) => ({ ...t, subtasks: parseSubtasks(t.subtasks) })) });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "tasks", 60);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.title?.trim()) return Response.json({ error: "Task needs a title" }, { status: 400 });
  const bounded = fieldBounds(b);
  if (bounded) return bounded;
  let due: Date | null = null;
  const bad = dateOr400(b.due, (d) => { due = d; });
  if (bad) return bad;
  const task = await db.task.create({
    data: {
      userId: user.id, title: b.title.trim(), detail: b.detail ?? "",
      applicationId: b.applicationId || null,
      subtasks: JSON.stringify(b.subtasks ?? []),
      estimateMins: Number(b.estimateMins ?? 0),
      due,
    },
  });
  return Response.json({ task });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing task id" }, { status: 400 });
  const existing = await db.task.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const bounded = fieldBounds(b);
  if (bounded) return bounded;
  const data: any = {};
  if (b.title !== undefined) data.title = String(b.title).trim();
  if (b.detail !== undefined) data.detail = b.detail;
  if (b.done !== undefined) data.done = !!b.done;
  if (b.subtasks !== undefined) data.subtasks = stringifySubtasks(b.subtasks);
  if (b.due !== undefined) { const bad = dateOr400(b.due, (d) => { data.due = d; }); if (bad) return bad; }
  if (b.estimateMins !== undefined) data.estimateMins = Number(b.estimateMins);
  if (b.applicationId !== undefined) data.applicationId = b.applicationId || null;
  const task = await db.task.update({ where: { id }, data });
  if (b.done) {
    const due = task.due ? task.due.getTime() : Date.now();
    const weekAgo = Date.now() - 7 * 86400000;
    if (due > weekAgo) {
      const undoneThisWeek = await db.task.count({
        where: { userId: user.id, done: false, due: { gte: new Date(weekAgo), lte: new Date(Date.now() + 7 * 86400000) } },
      });
      if (undoneThisWeek === 0) await awardBadge(user.id, "deadline-hero");
    }
  }
  return Response.json({ task });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "tasks", 60);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing task id" }, { status: 400 });
  const existing = await db.task.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.task.delete({ where: { id } });
  return Response.json({ ok: true });
}
