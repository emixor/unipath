/**
 * UniPath Data Pipeline — single-flight leader coordination.
 *
 * SQLite has no advisory locks and Prisma/SQLite has no SELECT … FOR UPDATE,
 * so leadership is a compare-and-set (CAS) row in PipelineState (id "leader"):
 *
 *   value = JSON { workerId, until }   updatedAt = last time the lease was touched
 *
 * - acquire: create-if-absent (unique-PK race is lost via try/catch), then a
 *   takeover CAS `updateMany({ where: { id, updatedAt: { lt: expired } } })`
 *   whose returned count (0 | 1) IS the lock decision.
 * - renew: read → verify ownership → CAS on the exact read `updatedAt` so a
 *   concurrent taker's write (which changes updatedAt) makes us lose.
 * - release: delete the row only when the caller still owns it.
 *
 * Default TTL 90s; every entry in the engine renews well inside it. All
 * functions swallow transient DB errors into a "false" (never a crash) — a
 * worker that cannot talk to the DB is not a leader.
 */
import { db } from "@/lib/db";

export const LEADER_ID = "leader";
export const LEADER_TTL_MS = 90_000;

interface LeaderLease {
  workerId: string;
  until: string; // ISO timestamp, informational (CAS truth lives in updatedAt)
}

function leaseJson(workerId: string, ttlMs: number): string {
  return JSON.stringify({ workerId, until: new Date(Date.now() + ttlMs).toISOString() } satisfies LeaderLease);
}

function parseLease(raw: string): LeaderLease | null {
  try {
    const v = JSON.parse(raw);
    if (v && typeof v.workerId === "string" && typeof v.until === "string") return v;
  } catch {
    /* corrupt row — treat as no lease */
  }
  return null;
}

/** Try to become the leader. True only when this call won the CAS race. */
export async function acquireLeader(workerId: string, ttlMs: number = LEADER_TTL_MS): Promise<boolean> {
  try {
    // Fast path 1: absent → create. Two concurrent creates: the unique PK
    // makes exactly one win; the loser falls through to the takeover CAS.
    try {
      await db.pipelineState.create({ data: { id: LEADER_ID, value: leaseJson(workerId, ttlMs) } });
      return true;
    } catch {
      /* already exists — someone holds or held the lease */
    }
    // Fast path 2: we already hold a fresh lease (idempotent re-acquire).
    const row = await db.pipelineState.findUnique({ where: { id: LEADER_ID } });
    const lease = row ? parseLease(row.value) : null;
    if (lease && lease.workerId === workerId) {
      const fresh = row!.updatedAt.getTime() > Date.now() - ttlMs;
      if (fresh) return true;
    }
    // Takeover CAS: only an EXPIRED lease (untouched for ttlMs) can be taken.
    const expired = new Date(Date.now() - ttlMs);
    const res = await db.pipelineState.updateMany({
      where: { id: LEADER_ID, updatedAt: { lt: expired } },
      data: { value: leaseJson(workerId, ttlMs) },
    });
    return res.count === 1;
  } catch (e) {
    logLeaderError("acquireLeader", e);
    return false;
  }
}

/** Extend the caller's own live lease. False when lost or expired. */
export async function renewLeader(workerId: string, ttlMs: number = LEADER_TTL_MS): Promise<boolean> {
  try {
    const row = await db.pipelineState.findUnique({ where: { id: LEADER_ID } });
    if (!row) return false;
    const lease = parseLease(row.value);
    if (!lease || lease.workerId !== workerId) return false;
    // CAS on the exact snapshot updatedAt — if anyone else wrote between the
    // read and this write, the where clause misses and we honestly report loss.
    const res = await db.pipelineState.updateMany({
      where: { id: LEADER_ID, updatedAt: row.updatedAt },
      data: { value: leaseJson(workerId, ttlMs) },
    });
    return res.count === 1;
  } catch (e) {
    logLeaderError("renewLeader", e);
    return false;
  }
}

/** Give up leadership. Only removes the row when the caller still owns it. */
export async function releaseLeader(workerId: string): Promise<void> {
  try {
    const row = await db.pipelineState.findUnique({ where: { id: LEADER_ID } });
    if (!row) return;
    const lease = parseLease(row.value);
    if (lease && lease.workerId !== workerId) return; // not ours — never evict
    await db.pipelineState.deleteMany({ where: { id: LEADER_ID, updatedAt: row.updatedAt } });
  } catch (e) {
    logLeaderError("releaseLeader", e);
  }
}

/** Current lease (or null) — for the status API / Data Hub. Honest only. */
export async function leaderInfo(): Promise<{ workerId: string; until: string } | null> {
  try {
    const row = await db.pipelineState.findUnique({ where: { id: LEADER_ID } });
    if (!row) return null;
    return parseLease(row.value);
  } catch {
    return null;
  }
}

function logLeaderError(op: string, e: unknown) {
  // Structured single-line JSON — the pipeline's log contract (stdout).
  console.log(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: `leader.${op} failed`, error: String(e).slice(0, 200) }));
}
