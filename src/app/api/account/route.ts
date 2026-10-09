import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest, SESSION_COOKIE } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Irreversible — the confirm gate plus a hard rate limit.
  const limited = await limitOr429(req, `u:${me.id}:account-delete`, 3, 60 * 60_000);
  if (limited) return limited;
  const _body = await readBody(req, 2000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (b.confirm !== "DELETE") return Response.json({ error: "Type DELETE to confirm" }, { status: 400 });
  await db.user.delete({ where: { id: me.id } });
  const res = Response.json({ ok: true, deleted: true });
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0`);
  return res;
}
