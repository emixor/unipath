import { db } from "@/lib/db";
import { safeText } from "../normalize";
import { normalizeUrl } from "../url-policy";
import { findExistingUniversity } from "../entity-resolution";
import type { Adapter, AdapterContext, AdapterOutput, FieldClaim, UniRecord } from "../types";

/**
 * UniPath Data Pipeline — ROR adapter (enrichment + corroboration, CC-BY 4.0).
 *
 * Walks https://api.ror.org/organizations?filter=types:Education page by page.
 * Every org is matched against existing universities (entity-resolution:
 * provider ids → website domain → name+country). When matched, the ROR facts
 * become enrichment claims against that identity; the record is ALSO staged
 * (staging is free and idempotent) so the publish gate can merge through the
 * normal provenance path — no special-casing in the engine.
 *
 * Attribution: ROR data is used under CC-BY 4.0 (sourceUrl on every claim).
 */

const DEFAULT_ENDPOINT = "https://api.ror.org/organizations";
const HARD_PAGE_CAP = 200;      // spec ceiling per job
const SOFT_RECORD_CAP = 500;    // keep one job's DB-matching work bounded

let ENDPOINT_OVERRIDES: Record<string, string> = {};

/** TESTS ONLY — remap endpoint per source key (e.g. local fixture server). */
export function __testOverrides(overrides: Record<string, string>): void {
  ENDPOINT_OVERRIDES = { ...overrides };
}

function endpointFor(sourceKey: string): string {
  return ENDPOINT_OVERRIDES[sourceKey] ?? DEFAULT_ENDPOINT;
}

export interface RorLink { type?: string; value?: string }
export interface RorLocation {
  geonames_details?: { name?: string; country_code?: string; country_name?: string; lat?: number; lng?: number };
  lat?: number;
  lng?: number;
  city?: string;
}
export interface RorNameEntry { lang?: string | null; types?: string[]; value?: string }
export interface RorExtIdEntry { type?: string; all?: string[]; preferred?: string | null }
export interface RorOrg {
  id?: string;
  // v1 flat fields (kept as fallback — fixtures/tests may use either schema)
  name?: string;
  aliases?: string[];
  acronyms?: string[];
  country?: { country_code?: string; country_name?: string };
  wikipedia_url?: string;
  external_ids?: Record<string, unknown>;
  // v2 schema (live api.ror.org since 2024): names list, locations with
  // geonames_details, links list, external_ids list, status/types.
  names?: RorNameEntry[];
  established?: number;
  links?: RorLink[];
  locations?: RorLocation[];
  addresses?: RorLocation[];
  status?: string;
  types?: string[];
  admin?: { created?: { date?: string }; last_modified?: { date?: string } };
  [k: string]: unknown;
}

/** Preferred display name: v2 names[] (ror_display > en label > any label)
 *  with v1 `name` fallback. */
function pickDisplayName(org: RorOrg): string {
  const names = Array.isArray(org.names) ? org.names : [];
  const disp = names.find((n) => (n.types ?? []).includes("ror_display"))?.value;
  if (disp) return safeText(String(disp), 200);
  const en = names.find((n) => (n.types ?? []).includes("label") && n.lang === "en")?.value;
  if (en) return safeText(String(en), 200);
  const anyLabel = names.find((n) => (n.types ?? []).includes("label"))?.value;
  if (anyLabel) return safeText(String(anyLabel), 200);
  return safeText(String(org.name ?? ""), 200);
}

function pickAltNames(org: RorOrg): string[] {
  const names = Array.isArray(org.names) ? org.names : [];
  const aliases = names.filter((n) => (n.types ?? []).includes("alias")).map((n) => String(n.value ?? ""));
  return aliases.length ? aliases : (org.aliases ?? []);
}

function pickAcronyms(org: RorOrg): string[] {
  const names = Array.isArray(org.names) ? org.names : [];
  const acros = names.filter((n) => (n.types ?? []).includes("acronym")).map((n) => String(n.value ?? ""));
  return acros.length ? acros : (org.acronyms ?? []);
}

/** Literal-appearing evidence: locate `needle` variants in the fetched body
 *  and return a ≤max-chars window around it ("" when absent). */
export function snippetOf(body: string, needle: string, max = 300): string {
  const b = String(body ?? "");
  if (!needle) return "";
  const compact = needle.replace(/\s+/g, "");
  for (const n of [needle, compact]) {
    const idx = b.indexOf(n);
    if (idx >= 0) {
      const start = Math.max(0, idx - 60);
      return safeText(b.slice(start, idx + n.length + 120), max);
    }
  }
  return "";
}

function rorIdOf(id: string): string {
  return String(id ?? "").replace(/^https?:\/\/ror\.org\//, "").trim();
}

function pickWebsite(org: RorOrg): string {
  const links = Array.isArray(org.links) ? org.links : [];
  const typed = links.find((l) => String(l?.type ?? "").toLowerCase() === "website");
  const candidates = [typed?.value, links[0]?.value, org.wikipedia_url].filter(Boolean) as string[];
  for (const c of candidates) {
    const u = normalizeUrl(c);
    if (u) return u;
  }
  return "";
}

function pickCity(org: RorOrg): string {
  const locs = Array.isArray(org.locations) ? org.locations : [];
  if (locs.length) {
    const gd = locs[0]?.geonames_details;
    if (gd?.name) return safeText(gd.name, 100);
  }
  const addr = Array.isArray(org.addresses) ? org.addresses : [];
  return safeText(addr[0]?.city ?? "", 100);
}

/** v2-first country: locations[].geonames_details; v1 org.country fallback. */
function pickCountry(org: RorOrg): { code: string; name: string } {
  const locs = Array.isArray(org.locations) ? org.locations : [];
  const gd = locs[0]?.geonames_details;
  if (gd?.country_code) {
    return { code: safeText(gd.country_code, 2).toUpperCase(), name: safeText(String(gd.country_name ?? ""), 100) };
  }
  return {
    code: safeText(String(org.country?.country_code ?? ""), 2).toUpperCase(),
    name: safeText(String(org.country?.country_name ?? ""), 100),
  };
}

function pickCoords(org: RorOrg): { lat: number; lng: number } | null {
  const locs = Array.isArray(org.locations) ? org.locations : [];
  const gd = locs[0]?.geonames_details;
  if (typeof gd?.lat === "number" && typeof gd?.lng === "number") return { lat: gd.lat, lng: gd.lng };
  const addr = Array.isArray(org.addresses) ? org.addresses : [];
  if (typeof addr[0]?.lat === "number" && typeof addr[0]?.lng === "number") {
    return { lat: addr[0].lat as number, lng: addr[0].lng as number };
  }
  return null;
}

/** Handles v2 list-shaped external_ids, v1 object shape, and bare arrays. */
function pickWikidata(org: RorOrg): string {
  const Q = /^Q\d+$/;
  // v2: external_ids is an array of { type, all, preferred }
  if (Array.isArray(org.external_ids)) {
    const entries = org.external_ids as unknown as RorExtIdEntry[];
    const wd = entries.find((e) => String(e?.type ?? "").toLowerCase() === "wikidata");
    const pool = [String(wd?.preferred ?? ""), ...(wd?.all ?? [])].map(String);
    const q = pool.find((x) => Q.test(x.trim()));
    if (q) return q.trim();
    return "";
  }
  const ext = org.external_ids ?? {};
  const wd = (ext as Record<string, unknown>).Wikidata ?? (ext as Record<string, unknown>).wikidata;
  if (!wd || typeof wd !== "object") return "";
  const obj = wd as { preferred?: string; all?: string[] };
  if (typeof obj.preferred === "string" && Q.test(obj.preferred)) return obj.preferred;
  if (Array.isArray(obj.all)) {
    const q = obj.all.find((x) => typeof x === "string" && Q.test(x));
    if (q) return q;
  }
  return "";
}

/** ROR org → UniRecord for staging (tier-2 evidence). */
export function orgToUniRecord(org: RorOrg): UniRecord | null {
  const rid = rorIdOf(String(org.id ?? ""));
  const name = pickDisplayName(org);
  if (!rid || !name) return null;
  const website = pickWebsite(org);
  const city = pickCity(org);
  const coords = pickCoords(org);
  const cc = pickCountry(org).code;
  const alt = [
    ...new Set([...pickAltNames(org), ...pickAcronyms(org)]
      .map((a) => safeText(String(a), 100))
      .filter(Boolean)),
  ].slice(0, 12);
  const wikidata = pickWikidata(org);
  const coordsFinal = coords;
  return {
    entityKey: `ror:${rid}`,
    name,
    ...(alt.length ? { altNames: alt } : {}),
    country: pickCountry(org).name || cc,
    countryCode: cc,
    ...(city ? { city } : {}),
    ...(coordsFinal ? { lat: coordsFinal.lat, lng: coordsFinal.lng } : {}),
    ...(website ? { website } : {}),
    founded: typeof org.established === "number" && org.established > 0 ? org.established : undefined,
    providerIds: { ror: rid, ...(wikidata ? { wikidata } : {}) },
    sourceUrl: `https://ror.org/${rid}`,
    raw: org as unknown as Record<string, unknown>,
  };
}

/** Enrichment claims for one org. Evidence windows are cut from the actual
 *  fetched body (literal-appearing), with a compact locator fallback. */
export function orgClaims(
  rec: UniRecord,
  org: RorOrg,
  body: string,
): FieldClaim[] {
  const claims: FieldClaim[] = [];
  const rid = rec.providerIds?.ror ?? rorIdOf(String(org.id ?? ""));
  const src = `https://ror.org/${rid}`;
  const push = (field: string, value: string, rawValue: string, needle: string, locator: string): void => {
    if (!value) return;
    const evidence = snippetOf(body, needle) || safeText(locator, 300);
    claims.push({
      entityKey: rec.entityKey,
      entityType: "university",
      field,
      value: safeText(value, 500),
      rawValue: safeText(rawValue, 500),
      sourceUrl: src,
      evidence,
      method: "api",
      confidence: "medium",
    });
  };
  const cc = rec.countryCode;
  if (cc) push("countryCode", cc, String(org.country?.country_code ?? cc), `"country_code": "${org.country?.country_code ?? cc}"`, `ror:${rid} country_code ${cc}`);
  if (rec.city) push("city", rec.city, rec.city, rec.city, `ror:${rid} city ${rec.city}`);
  if (rec.founded) push("founded", String(rec.founded), String(org.established ?? ""), `"established": ${org.established}`, `ror:${rid} established ${rec.founded}`);
  if (rec.website) push("website", rec.website, rec.website, `"value": "${rec.website}"`, `ror:${rid} website ${rec.website}`);
  if (rec.altNames?.length) {
    const json = JSON.stringify(rec.altNames);
    push("altNames", json, json, `"aliases"`, `ror:${rid} altNames ${json.slice(0, 120)}`);
  }
  return claims;
}

export const rorAdapter: Adapter = {
  key: "ror",
  describe(): string {
    return "ROR (api.ror.org) education-org enrichment + identity corroboration — CC-BY 4.0, page-walked with bounds.";
  },
  async run(ctx: AdapterContext, job): Promise<AdapterOutput> {
    let page = Math.max(1, Number(job.payload.page) || 1);
    const records: UniRecord[] = [];
    const claims: FieldClaim[] = [];
    const metrics: Record<string, number> = { orgs: 0, matched: 0, unmatched: 0, pages: 0 };
    let done = false;
    let total: number | null = null;

    while (metrics.pages < HARD_PAGE_CAP && records.length < SOFT_RECORD_CAP) {
      const url = `${endpointFor(ctx.sourceKey)}?filter=${encodeURIComponent("types:Education")}&page=${page}`;
      const res = await ctx.fetch(url, { accept: "application/json" });
      if (res.notModified) {
        done = true;
        break;
      }
      // ROR v2 REST returns the page array under `items` (older v1 drafts used
      // `results` — accept both so the walk never silently no-ops).
      const j = JSON.parse(res.body) as { number_of_results?: number; items?: RorOrg[]; results?: RorOrg[] };
      const results = Array.isArray(j.items) ? j.items : Array.isArray(j.results) ? j.results : [];
      total = typeof j.number_of_results === "number" ? j.number_of_results : total;
      metrics.pages += 1;
      if (!results.length) {
        done = true;
        break;
      }

      for (const org of results) {
        const rec = orgToUniRecord(org);
        if (!rec) continue;
        metrics.orgs += 1;
        records.push(rec);
        claims.push(...orgClaims(rec, org, res.body));
        const existing = await findExistingUniversity(rec);
        if (existing) metrics.matched += 1;
        else metrics.unmatched += 1;
      }

      const pageSize = results.length;
      if (total != null && page * pageSize >= total) {
        done = true; // pages exhausted (number_of_results respected)
        break;
      }
      page += 1;
    }

    return {
      records,
      claims,
      nextPayload: done ? null : { mode: "enrich", page },
      done,
      metrics,
    };
  },
};
