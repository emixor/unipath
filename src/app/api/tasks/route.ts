import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { awardBadge } from "@/lib/server-utils";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

async function me(req: NextRequest) {
  return currentUserFromRequest(req);
}

/**
 * `subtasks` is stored as a JSON string (SQLite primitive columns can't be
 * lists) but the client's `Task` type declares an array. Serialize it here so
 * every consumer receives what the type promises — a raw string reaching
 * `t.subtasks.map()` crashed the whole TasksBoard (found on the deployed
 * build; every task with any subtasks payload tripped it).
 */
function serializeTask(t: { subtasks: unknown; [k: string]: unknown }) {
  let subtasks: unknown = [];
  if (Array.isArray(t.subtasks)) subtasks = t.subtasks;
  else if (typeof t.subtasks === "string" && t.subtasks.trim()) {
    try {
      const v = JSON.parse(t.subtasks);
      if (Array.isArray(v)) subtasks = v;
    } catch {
      /* stored garbage → treat as empty, never crash the list */
    }
  }
  return { ...t, subtasks };
}

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const tasks = await db.task.findMany({ where: { userId: user.id }, orderBy: [{ done: "asc" }, { due: "asc" }] });
  return Response.json({ tasks: tasks.map(serializeTask) });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.title?.trim()) return Response.json({ error: "Task needs a title" }, { status: 400 });
  const task = await db.task.create({
    data: {
      userId: user.id, title: b.title.trim(), detail: b.detail ?? "",
      applicationId: b.applicationId || null,
      subtasks: JSON.stringify(b.subtasks ?? []),
      estimateMins: Number(b.estimateMins ?? 0),
      due: b.due ? new Date(b.due) : null,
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
  const existing = await db.task.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  if (b.title !== undefined) data.title = b.title;
  if (b.detail !== undefined) data.detail = b.detail;
  if (b.done !== undefined) data.done = !!b.done;
  if (b.subtasks !== undefined) {
    // Accept arrays (the client contract) or already-serialized strings —
    // never double-encode, never persist non-JSON garbage.
    if (Array.isArray(b.subtasks)) data.subtasks = JSON.stringify(b.subtasks);
    else if (typeof b.subtasks === "string") {
      try {
        const v = JSON.parse(b.subtasks);
        data.subtasks = JSON.stringify(Array.isArray(v) ? v : []);
      } catch {
        data.subtasks = "[]";
      }
    } else data.subtasks = "[]";
  }
  if (b.due !== undefined) data.due = b.due ? new Date(b.due) : null;
  if (b.estimateMins !== undefined) data.estimateMins = Number(b.estimateMins);
  if (b.applicationId !== undefined) data.applicationId = b.applicationId || null;
  const task = await db.task.update({ where: { id: b.id }, data });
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
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const existing = await db.task.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.task.delete({ where: { id: b.id } });
  return Response.json({ ok: true });
}
