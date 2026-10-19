import { NextRequest } from "next/server";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import { pipelineEnabled, runOnce, schedulerTick, logLine } from "@/lib/pipeline/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/pipeline/tick — supervision/demo fallback for when no worker
 * process is running: one bounded inline runOnce (2 jobs, 45s budget) plus a
 * schedulerTick. The leader lease makes concurrent presses single-flight by
 * construction — the second press honestly reports processed: 0.
 * Auth: counselor/admin.
 */
export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Pipeline control is for admin or counselor roles" }, { status: 403 });
  }
  if (!pipelineEnabled()) {
    return Response.json({ pipelineEnabled: false, processed: 0, done: 0, failed: 0 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-tick`, 4, 60_000);
  if (limited) return limited;

  const workerId = `tick-${user.id.slice(0, 8)}-${Math.random().toString(36).slice(2, 8)}`;
  const counts = await runOnce(workerId, { maxJobs: 2, budgetMs: 45_000 });
  await schedulerTick();
  logLine("info", "inline tick", { workerId, ...counts });

  return Response.json({ pipelineEnabled: true, ...counts });
}
