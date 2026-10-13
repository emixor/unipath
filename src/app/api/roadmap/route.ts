import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse } from "@/lib/server-utils";
import { readBody } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const roadmap = await db.roadmap.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  if (!roadmap) return Response.json({ roadmap: null });
  return Response.json({
    roadmap: {
      id: roadmap.id, title: roadmap.title, goal: roadmap.goal, targetDate: roadmap.targetDate,
      quarters: parse<any[]>(roadmap.quarters, []),
    },
  });
}

export async function PUT(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roadmap", 30);
  if (limited) return limited;
  const _body = await readBody(req, 128000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const existing = await db.roadmap.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  const data: any = {};
  if (b.title !== undefined) data.title = b.title;
  if (b.goal !== undefined) data.goal = b.goal;
  if (b.targetDate !== undefined) data.targetDate = b.targetDate;
  if (b.quarters !== undefined) data.quarters = JSON.stringify(b.quarters);
  const roadmap = existing
    ? await db.roadmap.update({ where: { id: existing.id }, data })
    : await db.roadmap.create({ data: { userId: user.id, title: b.title ?? "My road", goal: b.goal ?? "", quarters: b.quarters ? JSON.stringify(b.quarters) : "[]" } });
  return Response.json({ roadmap: { id: roadmap.id, title: roadmap.title, goal: roadmap.goal, targetDate: roadmap.targetDate, quarters: parse<any[]>(roadmap.quarters, []) } });
}
