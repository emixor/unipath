import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { safeText } from "./normalize";
import type { FieldClaim } from "./types";

/**
 * UniPath Data Pipeline — provenance writer.
 *
 * Upserts FieldProvenance rows keyed by (entityType, entityId, field,
 * sourceKey): one row per field per source. Content-hash skip: when the
 * existing row already carries the identical value+sourceUrl+evidence, only
 * lastVerifiedAt is refreshed (a re-verification, not a new write).
 * firstSeenAt is always preserved. Returns the number of rows written or
 * refreshed.
 */

const CONFIDENCE = new Set(["high", "medium", "low"]);

function claimHash(value: string, sourceUrl: string, evidence: string): string {
  return createHash("sha256").update(`${value}\u241f${sourceUrl}\u241f${evidence}`).digest("hex");
}

export async function writeProvenance(
  entityType: "university" | "scholarship",
  entityId: string,
  claims: FieldClaim[],
  sourceKey: string,
): Promise<number> {
  if (!entityId) return 0;
  let n = 0;
  for (const claim of claims) {
    if (!claim?.field) continue;
    const value = safeText(claim.value ?? "", 500);
    const rawValue = safeText(claim.rawValue ?? "", 500);
    const evidence = safeText(claim.evidence ?? "", 300);
    const sourceUrl = safeText(claim.sourceUrl ?? "", 500);
    const confidence = CONFIDENCE.has(claim.confidence ?? "") ? claim.confidence! : "medium";
    const contentHash = claimHash(value, sourceUrl, evidence);

    const existing = await db.fieldProvenance.findUnique({
      where: {
        entityType_entityId_field_sourceKey: {
          entityType,
          entityId,
          field: claim.field,
          sourceKey,
        },
      },
      select: { id: true, contentHash: true },
    });

    if (existing) {
      if (existing.contentHash === contentHash) {
        // Identical evidence → re-verification only (no data write).
        await db.fieldProvenance.update({
          where: { id: existing.id },
          data: { lastVerifiedAt: new Date() },
        });
      } else {
        await db.fieldProvenance.update({
          where: { id: existing.id },
          data: {
            value,
            rawValue,
            sourceUrl,
            evidence,
            method: claim.method,
            confidence,
            cycle: safeText(claim.cycle ?? "", 100),
            language: safeText(claim.language ?? "", 20),
            contentHash,
            lastVerifiedAt: new Date(),
          },
        });
      }
    } else {
      await db.fieldProvenance.create({
        data: {
          entityType,
          entityId,
          field: claim.field,
          value,
          rawValue,
          sourceKey,
          sourceUrl,
          evidence,
          method: claim.method,
          confidence,
          cycle: safeText(claim.cycle ?? "", 100),
          language: safeText(claim.language ?? "", 20),
          contentHash,
        },
      });
    }
    n += 1;
  }
  return n;
}
