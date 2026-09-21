import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest, SESSION_COOKIE } from "@/lib/session";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (b.confirm !== "DELETE") return Response.json({ error: "Type DELETE to confirm" }, { status: 400 });
  await db.user.delete({ where: { id: me.id } });
  const res = Response.json({ ok: true, deleted: true });
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0`);
  return res;
}
