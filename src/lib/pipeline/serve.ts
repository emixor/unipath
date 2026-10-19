import { db } from "@/lib/db";

/**
 * Pipeline provenance serving — compact, UI-ready evidence blocks attached to
 * live entity payloads. Used by /api/universities + /api/scholarships detail
 * responses. Read-only, additive; never mutates anything.
 */

export interface ProvenanceRow {
  field: string;
  value: string;
  rawValue: string;
  sourceKey: string;
  sourceUrl: string;
  evidence: string;
  method: string;
  confidence: string;
  cycle: string;
  lastVerifiedAt: string;
}

export interface EntityPipelineBlock {
  state: string;              // unprocessed | machine-verified | provisional | needs_review
  completeness: number;       // 0-100
  lastMachineCheckAt: string | null;
  provenance: ProvenanceRow[];
  /** Distinct sources that contributed evidence, with licenses for display. */
  sources: { key: string; name: string; tier: number; license: string; domain: string }[];
}

export async function provenanceBlock(
  entityType: "university" | "scholarship",
  entityId: string,
  state: string,
  completeness: number,
): Promise<EntityPipelineBlock> {
  const rows = await db.fieldProvenance.findMany({
    where: { entityType, entityId },
    orderBy: { lastVerifiedAt: "desc" },
    take: 80,
  });
  const lastCheck = rows.reduce<Date | null>(
    (acc, r) => (acc && acc > r.lastVerifiedAt ? acc : r.lastVerifiedAt), null,
  );
  const sourceKeys = [...new Set(rows.map((r) => r.sourceKey))];
  const sources = sourceKeys.length
    ? await db.pipelineSource.findMany({
        where: { key: { in: sourceKeys } },
        select: { key: true, name: true, tier: true, license: true, domain: true },
      })
    : [];
  return {
    state,
    completeness,
    lastMachineCheckAt: lastCheck ? lastCheck.toISOString() : null,
    provenance: rows.map((r) => ({
      field: r.field,
      value: r.value,
      rawValue: r.rawValue,
      sourceKey: r.sourceKey,
      sourceUrl: r.sourceUrl,
      evidence: r.evidence,
      method: r.method,
      confidence: r.confidence,
      cycle: r.cycle,
      lastVerifiedAt: r.lastVerifiedAt.toISOString(),
    })),
    sources,
  };
}
