import { safeText, parseIsoDate } from "../normalize";
import { normalizeUrl } from "../url-policy";
import type { Adapter, AdapterContext, AdapterOutput, FieldClaim, UniRecord, ScholarshipRecord } from "../types";

/**
 * UniPath Data Pipeline — Wikidata adapter (primary discovery engine, CC0).
 *
 * One bounded SPARQL query per job, QID-cursor paginated (no OFFSET):
 *   universities  — ?item wdt:P31 ?type . ?type wdt:P279* wd:Q3918
 *   scholarships  — ?item wdt:P31/wdt:P279* wd:Q1400737
 *
 * Determinism rules: the wikibase label SERVICE is banned (nondeterministic
 * output); labels come from explicit rdfs:label bindings. Multi-valued
 * OPTIONALS are aggregated with MIN()/GROUP BY so one entity = one row,
 * always in the same order. Records missing a usable EN label or an
 * unresolvable country are skipped (metrics.skipped) — never fabricated.
 *
 * Claims carry compact locators (`wd:Q491436 P856 "https://web.mit.edu"`)
 * built from the actual binding row — evidence is derived, not authored.
 */

const DEFAULT_ENDPOINT = "https://query.wikidata.org/sparql";

let ENDPOINT_OVERRIDES: Record<string, string> = {};

/** TESTS ONLY — remap endpoint per source key (e.g. local fixture server). */
export function __testOverrides(overrides: Record<string, string>): void {
  ENDPOINT_OVERRIDES = { ...overrides };
}

function endpointFor(sourceKey: string): string {
  return ENDPOINT_OVERRIDES[sourceKey] ?? DEFAULT_ENDPOINT;
}

export interface WdValue {
  type: string;
  value: string;
  "xml:lang"?: string;
  datatype?: string;
}
export type WdBinding = Record<string, WdValue | undefined>;

/** "http://www.wikidata.org/entity/Q491436" → "Q491436" */
export function qidOf(uri: string): string {
  const m = /\/(Q\d+)\s*$/.exec(String(uri ?? "").trim());
  return m ? m[1] : "";
}

/** WKT "Point(lng lat)" → { lat, lng } (Wikidata stores longitude first). */
export function parsePoint(wkt: string): { lat: number; lng: number } | null {
  const m = /Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/.exec(wkt ?? "");
  if (!m) return null;
  const lng = Number(m[1]);
  const lat = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function yearOf(iso: string): number | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  const y = d.getUTCFullYear();
  return y >= 800 && y <= 2030 ? y : null;
}

function val(row: WdBinding, key: string): string {
  return row[key]?.value ?? "";
}

// ------------------------------------------------------------------ queries

export function buildUniversitySparql(batch: number, cursor?: string): string {
  const b = Math.max(1, Math.min(5000, Math.round(batch) || 800));
  const cursorFilter = cursor && /^Q\d+$/.test(cursor) ? `FILTER(?item > wd:${cursor}) .` : "";
  return `SELECT ?item (MIN(?enLabel) AS ?enLabel) (MIN(?official) AS ?official) (MIN(?countryLabel) AS ?countryLabel) (MIN(?cityLabel) AS ?cityLabel) (MIN(?coord) AS ?coord) (MIN(?website) AS ?website) (MIN(?inception) AS ?inception) (MIN(?iso) AS ?iso) WHERE {
  ?item wdt:P31 ?type . ?type wdt:P279* wd:Q3918 .
  ${cursorFilter}
  OPTIONAL { ?item wdt:P17 ?c . ?c wdt:P297 ?iso . }
  FILTER(BOUND(?iso) && ?iso != "")
  OPTIONAL { ?item rdfs:label ?enLabel . FILTER(LANG(?enLabel) = "en") }
  OPTIONAL { ?item wdt:P1448 ?official . }
  OPTIONAL { ?c rdfs:label ?countryLabel . FILTER(LANG(?countryLabel) = "en") }
  OPTIONAL { ?item wdt:P131 ?cityItem . ?cityItem rdfs:label ?cityLabel . FILTER(LANG(?cityLabel) = "en") }
  OPTIONAL { ?item wdt:P625 ?coord . }
  OPTIONAL { ?item wdt:P856 ?website . }
  OPTIONAL { ?item wdt:P571 ?inception . }
}
GROUP BY ?item
ORDER BY ?item
LIMIT ${b}`;
}

export function buildScholarshipSparql(batch: number, cursor?: string): string {
  const b = Math.max(1, Math.min(5000, Math.round(batch) || 800));
  const cursorFilter = cursor && /^Q\d+$/.test(cursor) ? `FILTER(?item > wd:${cursor}) .` : "";
  return `SELECT ?item (MIN(?enLabel) AS ?enLabel) (MIN(?desc) AS ?desc) (MIN(?providerLabel) AS ?providerLabel) (MIN(?website) AS ?website) WHERE {
  ?item wdt:P31/wdt:P279* wd:Q1400737 .
  ${cursorFilter}
  OPTIONAL { ?item rdfs:label ?enLabel . FILTER(LANG(?enLabel) = "en") }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?item wdt:P127 ?prov . ?prov rdfs:label ?providerLabel . FILTER(LANG(?providerLabel) = "en") }
  OPTIONAL { ?item wdt:P856 ?website . }
}
GROUP BY ?item
ORDER BY ?item
LIMIT ${b}`;
}

// --------------------------------------------------------------- transforms

/** Wikidata university row → UniRecord (null = skipped, counted in metrics). */
export function rowToUniRecord(row: WdBinding): UniRecord | null {
  const qid = qidOf(val(row, "item"));
  if (!qid) return null;
  const enLabel = val(row, "enLabel").trim();
  if (!enLabel) return null; // no usable EN label → skip, never fabricate
  const iso = val(row, "iso").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso)) return null; // country must be resolvable
  const name = safeText(enLabel, 200);
  if (!name) return null;

  const website = normalizeUrl(val(row, "website")) ?? "";
  const official = safeText(val(row, "official"), 200);
  const coord = parsePoint(val(row, "coord"));
  const founded = yearOf(val(row, "inception"));

  return {
    entityKey: `wikidata:${qid}`,
    name,
    localName: official && official !== name ? official : undefined,
    country: safeText(val(row, "countryLabel"), 100),
    countryCode: iso,
    city: safeText(val(row, "cityLabel"), 100) || undefined,
    lat: coord?.lat,
    lng: coord?.lng,
    website: website || undefined,
    founded: founded ?? undefined,
    providerIds: { wikidata: qid },
    sourceUrl: `https://www.wikidata.org/wiki/${qid}`,
    raw: row as unknown as Record<string, unknown>,
  };
}

/** Field claims for a university record — one per PRESENT binding only. */
export function uniClaims(rec: UniRecord, row: WdBinding): FieldClaim[] {
  const claims: FieldClaim[] = [];
  const qid = rec.providerIds?.wikidata ?? qidOf(val(row, "item"));
  const src = rec.sourceUrl;
  const push = (field: string, value: string, rawValue: string, locator: string): void => {
    if (!value) return;
    claims.push({
      entityKey: rec.entityKey,
      entityType: "university",
      field,
      value: safeText(value, 500),
      rawValue: safeText(rawValue, 500),
      sourceUrl: src,
      evidence: safeText(locator, 300),
      method: "sparql",
      confidence: "high",
    });
  };
  if (rec.website) push("website", rec.website, val(row, "website"), `wd:${qid} P856 "${val(row, "website")}"`);
  if (rec.country) push("country", rec.country, val(row, "countryLabel"), `wd:${qid} P17 "${val(row, "countryLabel")}"`);
  if (rec.countryCode) push("countryCode", rec.countryCode, rec.countryCode, `wd:${qid} P297 "${rec.countryCode}"`);
  if (rec.city) push("city", rec.city, val(row, "cityLabel"), `wd:${qid} P131 "${val(row, "cityLabel")}"`);
  if (rec.founded) push("founded", String(rec.founded), val(row, "inception"), `wd:${qid} P571 "${val(row, "inception")}"`);
  if (typeof rec.lat === "number" && typeof rec.lng === "number") {
    push("location", `${rec.lat},${rec.lng}`, val(row, "coord"), `wd:${qid} P625 "${val(row, "coord")}"`);
  }
  return claims;
}

/** Wikidata scholarship row → ScholarshipRecord (minimal: label + provider +
 *  website + description). provider/url stay "" when unbound — honest; the
 *  publish gate quarantines those until enrichment fills them. */
export function rowToScholarshipRecord(row: WdBinding): ScholarshipRecord | null {
  const qid = qidOf(val(row, "item"));
  if (!qid) return null;
  const enLabel = val(row, "enLabel").trim();
  if (!enLabel) return null;
  const name = safeText(enLabel, 200);
  if (!name) return null;
  const website = normalizeUrl(val(row, "website")) ?? "";
  return {
    entityKey: `wikidata:${qid}`,
    name,
    provider: safeText(val(row, "providerLabel"), 200), // "" when unbound — honest
    url: website,                                       // "" when unbound — honest
    description: safeText(val(row, "desc"), 1000) || undefined,
    sourceUrl: `https://www.wikidata.org/wiki/${qid}`,
    raw: row as unknown as Record<string, unknown>,
  };
}

export function schClaims(rec: ScholarshipRecord, row: WdBinding): FieldClaim[] {
  const claims: FieldClaim[] = [];
  const qid = rec.entityKey.replace(/^wikidata:/, "");
  const src = rec.sourceUrl;
  const push = (field: string, value: string, rawValue: string, locator: string): void => {
    if (!value) return;
    claims.push({
      entityKey: rec.entityKey,
      entityType: "scholarship",
      field,
      value: safeText(value, 500),
      rawValue: safeText(rawValue, 500),
      sourceUrl: src,
      evidence: safeText(locator, 300),
      method: "sparql",
      confidence: "high",
    });
  };
  if (rec.name) push("name", rec.name, val(row, "enLabel"), `wd:${qid} rdfs:label "${val(row, "enLabel")}"`);
  if (rec.provider) push("provider", rec.provider, val(row, "providerLabel"), `wd:${qid} P127 "${val(row, "providerLabel")}"`);
  if (rec.url) push("url", rec.url, val(row, "website"), `wd:${qid} P856 "${val(row, "website")}"`);
  if (rec.description) push("description", rec.description, val(row, "desc"), `wd:${qid} schema:description`);
  return claims;
}

// --------------------------------------------------------------------- run

function parseSparqlJson(body: string): WdBinding[] {
  const j = JSON.parse(body) as { results?: { bindings?: WdBinding[] } };
  return Array.isArray(j?.results?.bindings) ? j.results.bindings : [];
}

export const wikidataAdapter: Adapter = {
  key: "wikidata",
  describe(): string {
    return "Wikidata SPARQL discovery (universities Q3918, scholarships Q1400737) — QID-cursor pagination, CC0, one bounded query per job.";
  },
  async run(ctx: AdapterContext, job): Promise<AdapterOutput> {
    const entity = job.payload.entity === "scholarship" ? "scholarship" : "university";
    const batch = Math.max(1, Math.min(5000, Number(job.payload.batch) || 800));
    const cursorRaw = typeof job.payload.cursor === "string" ? job.payload.cursor : "";
    const cursor = /^Q\d+$/.test(cursorRaw) ? cursorRaw : undefined;

    const sparql = entity === "university" ? buildUniversitySparql(batch, cursor) : buildScholarshipSparql(batch, cursor);
    const url = `${endpointFor(ctx.sourceKey)}?query=${encodeURIComponent(sparql)}`;

    // Fetch failures (FetchError with .errorClass) propagate: the engine owns
    // retry/backoff classification (429 → transient). Never swallowed here.
    const res = await ctx.fetch(url, { accept: "application/sparql-results+json" });
    if (res.notModified) {
      return { records: [], claims: [], done: true, metrics: { fetched: 0, records: 0, skipped: 0 } };
    }

    const bindings = parseSparqlJson(res.body);
    const records: (UniRecord | ScholarshipRecord)[] = [];
    const claims: FieldClaim[] = [];
    let skipped = 0;

    for (const row of bindings) {
      if (entity === "university") {
        const rec = rowToUniRecord(row);
        if (!rec) {
          skipped += 1;
          continue;
        }
        records.push(rec);
        claims.push(...uniClaims(rec, row));
      } else {
        const rec = rowToScholarshipRecord(row);
        if (!rec) {
          skipped += 1;
          continue;
        }
        records.push(rec);
        claims.push(...schClaims(rec, row));
      }
    }

    const lastBinding = bindings[bindings.length - 1];
    const lastQid = lastBinding ? qidOf(val(lastBinding, "item")) : "";
    const exhausted = bindings.length < batch || !lastQid;

    return {
      records,
      claims,
      nextPayload: exhausted ? null : { entity, batch, cursor: lastQid },
      done: exhausted,
      metrics: { fetched: bindings.length, records: records.length, skipped },
    };
  },
};
