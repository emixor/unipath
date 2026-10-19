import { NextRequest } from "next/server";
import { currentUserFromRequest } from "@/lib/session";
import { limitOr429 } from "@/lib/rate-limit";
import { pipelineEnabled, requeueDeadJobs } from "@/lib/pipeline/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/pipeline/retry-dlq — requeue up to 100 dead jobs (attempts reset,
 * nextRunAt now; lastError is KEPT for the audit trail). Auth: counselor/admin.
 */
export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (user.role !== "admin" && user.role !== "counselor") {
    return Response.json({ error: "Pipeline control is for admin or counselor roles" }, { status: 403 });
  }
  if (!pipelineEnabled()) {
    return Response.json({ error: "Pipeline is disabled (PIPELINE_ENABLED=false)" }, { status: 503 });
  }
  const limited = await limitOr429(req, `u:${user.id}:pipeline-retry-dlq`, 6, 60_000);
  if (limited) return limited;

  const requeued = await requeueDeadJobs(100);
  return Response.json({ requeued });
}
