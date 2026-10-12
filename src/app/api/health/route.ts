import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { connect } from "node:net";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** TCP reachability probe with a hard timeout. */
function tcpProbe(port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const done = (ok: boolean) => { try { socket.destroy(); } catch { /* already gone */ } resolve(ok); };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/**
 * Ops healthcheck (R20 quick-close): one honest JSON answer for operators and
 * uptime monitors. Never throws — a failed dependency degrades the payload,
 * not the endpoint. No auth: it exposes counters, never user data.
 * GET /api/health → { status, db, chatRelay, time, version }
 */
export async function GET(_req: NextRequest) {
  const checks: Record<string, unknown> = {};
  let ok = true;

  const t0 = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    checks.db = { ok: true, latencyMs: Date.now() - t0 };
  } catch {
    checks.db = { ok: false };
    ok = false;
  }

  // Chat relay (:3003) — optional service; down = degraded, not broken.
  // The relay's socket.io path is "/", so it owns every HTTP request on that
  // port — a TCP connect probe is the only honest reachability signal.
  const relayUp = await tcpProbe(3003);
  checks.chatRelay = { ok: relayUp, transport: "websocket" };

  return Response.json(
    { status: ok ? "ok" : "degraded", ...checks, time: new Date().toISOString(), version: "unipath-r21" },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
