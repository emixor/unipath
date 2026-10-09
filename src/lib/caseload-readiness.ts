/**
 * Caseload readiness — the counselor-side view over the same deterministic
 * readiness engine students see. For each student, the NEXT-dated application
 * (soonest deadline, not yet decided) gets one readiness computation, so the
 * desk can answer "who needs a conversation before what" without ever
 * scoring a student or predicting an outcome.
 *
 * Honest by construction:
 *  - a student with no dated applications gets NO readiness row (absence is
 *    shown as "nothing dated", not as a zero or a risk);
 *  - the verdict text is the engine's own — no counselor-specific spin;
 *  - three buckets only: steady / unknowns / attention, defined below.
 */
import { computeReadiness, type ReadinessUniversity, type ReadinessApplication, type ReadinessContext } from "@/lib/readiness";

export type CaseloadReadinessStatus = "steady" | "unknowns" | "attention";

export interface CaseloadReadinessRow {
  applicationId: string;
  university: string;
  program: string;
  deadline: string | null;
  counts: { ok: number; note: number; gap: number; unknown: number };
  status: CaseloadReadinessStatus;
  verdict: string;
  topActions: string[];
}

export function readinessBucket(counts: { gap: number; unknown: number }): CaseloadReadinessStatus {
  if (counts.gap > 0) return "attention";
  if (counts.unknown > 0) return "unknowns";
  return "steady";
}

export function computeCaseloadReadiness(
  students: { id: string; grades: string; tests: string; budgetBand: string; field: string }[],
  apps: {
    id: string; userId: string; program: string; degree: string; status: string;
    deadline: Date | null; universityId: string;
  }[],
  docs: { userId: string; kind: string }[],
  tasks: { userId: string; applicationId: string | null; done: boolean; due: Date | null }[],
  uniById: Map<string, ReadinessUniversity>,
  now: Date = new Date()
): Map<string, CaseloadReadinessRow | null> {
  const out = new Map<string, CaseloadReadinessRow | null>();
  for (const s of students) {
    const myApps = apps
      .filter((a) => a.userId === s.id)
      .sort((a, b) => {
        const da = a.deadline ? a.deadline.getTime() : Infinity;
        const dbb = b.deadline ? b.deadline.getTime() : Infinity;
        return da - dbb;
      });
    const target = myApps.find((a) => a.deadline && a.status !== "decision") ?? myApps[0];
    if (!target) { out.set(s.id, null); continue; }

    const uni = uniById.get(target.universityId);
    if (!uni) { out.set(s.id, null); continue; }

    const ctx: ReadinessContext = {
      docKinds: docs.filter((d) => d.userId === s.id).map((d) => d.kind),
      openTasks: tasks
        .filter((t) => t.userId === s.id && !t.done && t.applicationId === target.id)
        .map((t) => ({ title: "", due: t.due })),
    };
    const application: ReadinessApplication = {
      program: target.program, degree: target.degree, status: target.status,
      deadline: target.deadline ? target.deadline.toISOString() : null,
    };
    const r = computeReadiness(s, uni, application, ctx);
    out.set(s.id, {
      applicationId: target.id,
      university: uni.name,
      program: target.program,
      deadline: target.deadline ? target.deadline.toISOString() : null,
      counts: r.counts,
      status: readinessBucket(r.counts),
      verdict: r.verdict,
      topActions: r.checks
        .filter((c) => c.status === "gap" || c.status === "unknown")
        .flatMap((c) => c.actions.slice(0, 1))
        .slice(0, 2),
    });
  }
  return out;
}
