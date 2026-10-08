import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Health probe: verifies the process is up AND the database answers.
 * Deliberately leaks nothing — no counts, no versions, no internals.
 */
export async function GET() {
  let dbOk = false;
  try {
    await db.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }
  return Response.json(
    { ok: true, db: dbOk, time: new Date().toISOString() },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
