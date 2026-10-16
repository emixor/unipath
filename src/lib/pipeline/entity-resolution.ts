import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { normalizeName } from "./normalize";
import { domainOf } from "./url-policy";
import type { UniRecord, ScholarshipRecord } from "./types";

/**
 * UniPath Data Pipeline — entity resolution.
 *
 * Decides whether a staged record corresponds to an entity that already
 * exists in the live tables. Matching is deliberately conservative:
 * identity comes from provider ids (Wikidata QID / ROR id) or website
 * registrable domain or exact normalized name + country — NEVER from name
 * similarity alone (an ambiguous name match returns null and the publish
 * gate quarantines the record as "ambiguous-identity").
 */

export interface ExistingUni {
  id: string;
  slug: string;
  name: string;
  website: string;
  country: string;
  countryCode: string;
  city: string;
  description: string;
  founded: number;
  lat: number;
  lng: number;
}

export interface ExistingSch {
  id: string;
  deadline: Date | null;
  amount: number;
  minGpa: number;
  description: string;
}

/** Shared projection for identity lookups — publish's merge/diff logic reads
 *  every one of these fields, so a lookup must never return a narrower row. */
const UNI_SELECT = {
  id: true, slug: true, name: true, website: true, country: true,
  countryCode: true, city: true, description: true, founded: true,
  lat: true, lng: true,
} as const;
const SCH_SELECT = {
  id: true, deadline: true, amount: true, minGpa: true, description: true,
} as const;

const MAX_SCAN = 5000;

/** Stable field whitelist — the record content that defines "identical". */
const UNI_HASH_FIELDS = [
  "entityKey", "name", "altNames", "localName", "country", "countryCode",
  "city", "region", "lat", "lng", "website", "founded", "instType",
  "degrees", "languages", "fields", "providerIds", "sourceUrl",
] as const;
const SCH_HASH_FIELDS = [
  "entityKey", "name", "provider", "kind", "amount", "amountRaw", "currency",
  "levels", "countryEligibility", "fields", "minGpa", "needsEssay",
  "deadline", "deadlineKind", "cycle", "url", "description", "benefits",
  "status", "sourceUrl",
] as const;

/** Recursively key-sorted JSON so key order never changes the hash. */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** sha256 of the stable-JSON projection of a record (order-insensitive). */
export function recordHash(rec: UniRecord | ScholarshipRecord): string {
  const whitelist = "provider" in rec ? SCH_HASH_FIELDS : UNI_HASH_FIELDS;
  const picked: Record<string, unknown> = {};
  for (const f of whitelist) {
    const v = (rec as unknown as Record<string, unknown>)[f];
    if (v !== undefined) picked[f] = v;
  }
  return createHash("sha256").update(stableStringify(picked)).digest("hex");
}

/** Canonical observation entityKeys for a record's provider ids. */
export function providerEntityKeys(rec: UniRecord): string[] {
  const keys: string[] = [];
  if (rec.providerIds?.wikidata) keys.push(`wikidata:${rec.providerIds.wikidata}`);
  if (rec.providerIds?.ror) keys.push(`ror:${rec.providerIds.ror}`);
  return keys;
}

/**
 * University match. Order:
 *  1. providerIds.wikidata / providerIds.ror via published PipelineObservations
 *  2. website registrable-domain equality against live rows (unique only)
 *  3. normalized name + countryCode exact unique match
 *  4. normalized-name-only match → AMBIGUOUS → null
 */
export async function findExistingUniversity(rec: UniRecord): Promise<ExistingUni | null> {
  // 1) provider ids → published observations → live row
  const keys = providerEntityKeys(rec);
  if (keys.length) {
    const obs = await db.pipelineObservation.findMany({
      where: { entityType: "university", entityKey: { in: keys }, publishedId: { not: "" } },
      take: 5,
      orderBy: { updatedAt: "desc" },
    });
    for (const o of obs) {
      const row = await db.university.findUnique({
        where: { id: o.publishedId },
        select: UNI_SELECT,
      });
      if (row) return row;
    }
  }

  // 2) website registrable domain (unique match only)
  if (rec.website) {
    const d = domainOf(rec.website);
    if (d) {
      const rows = await db.university.findMany({
        where: { website: { not: "" } },
        select: { ...UNI_SELECT },
        take: MAX_SCAN,
      });
      const hits = rows.filter((r) => domainOf(r.website) === d);
      const uniqueIds = [...new Set(hits.map((h) => h.id))];
      if (uniqueIds.length === 1) return hits[0];
      if (uniqueIds.length > 1) return null; // domain shared by several rows → ambiguous
    }
  }

  // 3) normalized name + countryCode exact, unique
  const normName = normalizeName(rec.name);
  if (normName) {
    const byCountry = rec.countryCode
      ? await db.university.findMany({
          where: { countryCode: rec.countryCode },
          select: { ...UNI_SELECT },
          take: MAX_SCAN,
        })
      : [];
    const sameCountry = byCountry.filter((r) => normalizeName(r.name) === normName);
    if (sameCountry.length === 1) return sameCountry[0];
    if (sameCountry.length > 1) return null;

    // 4) name matches rows in OTHER countries → ambiguous, never merge
    if (!sameCountry.length) {
      const others = await db.university.findMany({
        where: rec.countryCode ? { countryCode: { not: rec.countryCode } } : {},
        select: { id: true, name: true, countryCode: true },
        take: MAX_SCAN,
      });
      if (others.some((r) => normalizeName(r.name) === normName)) return null;
    }
  }
  return null;
}

/** True when a normalized-name-only match exists (the ambiguous case). */
export async function hasNameOnlyUniversityMatch(rec: UniRecord): Promise<boolean> {
  const normName = normalizeName(rec.name);
  if (!normName) return false;
  const rows = await db.university.findMany({
    select: { id: true, name: true, countryCode: true },
    take: MAX_SCAN,
  });
  return rows.some((r) => normalizeName(r.name) === normName);
}

/**
 * Scholarship match:
 *  1. entityKey exact via published PipelineObservations
 *  2. provider + normalized name unique
 */
export async function findExistingScholarship(
  rec: ScholarshipRecord,
): Promise<ExistingSch | null> {
  if (rec.entityKey) {
    const obs = await db.pipelineObservation.findFirst({
      where: { entityType: "scholarship", entityKey: rec.entityKey, publishedId: { not: "" } },
      orderBy: { updatedAt: "desc" },
    });
    if (obs) {
      const row = await db.scholarship.findUnique({
        where: { id: obs.publishedId },
        select: SCH_SELECT,
      });
      if (row) return row;
    }
  }
  const normProvider = normalizeName(rec.provider);
  const normName = normalizeName(rec.name);
  if (normProvider && normName) {
    const rows = await db.scholarship.findMany({
      select: { ...SCH_SELECT, name: true, provider: true },
      take: MAX_SCAN,
    });
    const hits = rows.filter(
      (r) => normalizeName(r.provider) === normProvider && normalizeName(r.name) === normName,
    );
    const uniqueIds = [...new Set(hits.map((h) => h.id))];
    if (uniqueIds.length === 1) return hits[0];
  }
  return null;
}
