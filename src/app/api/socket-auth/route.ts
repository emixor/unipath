import { NextRequest } from "next/server";
import { currentUserFromRequest } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal session verification for the realtime chat service.
 *
 * The socket mini-service cannot read the SQLite session table directly
 * (it would need a duplicated Prisma client), so on every handshake it calls
 * this route with the caller's cookies forwarded and expects either
 * `{ userId, name }` (200) or 401. It answers with the caller's *own* identity
 * only — nothing else is exposed, so the route is safe to be publicly
 * reachable even though only localhost and the sandbox gateway call it.
 */
export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  return Response.json({ userId: user.id, name: user.name });
}
