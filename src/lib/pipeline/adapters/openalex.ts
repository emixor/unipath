/**
 * OpenAlex institutions adapter — PRIMARY university discovery engine.
 *
 * Why OpenAlex: the Wikidata bulk-query paths (query.wikidata.org/sparql,
 * www.wikidata.org/w/api.php) are robots-disallowed for generic agents, so
 * per our non-negotiables we disabled those collection paths and sought an
 * authorized API carrying the same CC0-derived facts. OpenAlex is CC0, keys
 * off ROR/Wikidata/Grid ids, and its institutions endpoint is a documented,
 * authorized API (polite pool via mailto param + honest UA).
 *
 * Scope honesty: OpenAlex type:education (≈30.5k) contains ALL education
 * institutions, not only universities. This adapter stages everything it
 * legitimately sees; the publish gate (publish.ts) applies the
 * university-name classification + identity requirements, so schools,
 * districts, ministries etc. are quarantined, never published as
 * universities.
 */
import type {
  Adapter, AdapterContext, AdapterOutput, FieldClaim, JobSpec, UniRecord,
} from "../types"; // adapters live one level below the shared contracts
import { safeText } from "../normalize";
import { normalizeUrl } from "../url-policy";

const MAILTO = "contact@unipath.example";
const PER_PAGE = 200;
const HARD_PAGE_CAP = 8; // ≤1600 records per job — bounded crawl budget

export function endpointFor(sourceKey: string): string {
  return process.env[`OPENALEX_ENDPOINT_${sourceKey.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`]
    ?? process.env.OPENALEX_ENDPOINT
    ?? "https://api.openalex.org/institutions";
}

/** OpenAlex record shape we consume (only fields we actually use). */
export interface OaFull {
  id?: string;
  ror?: string;
  display_name?: string;
  display_name_alternatives?: string[];
  country_code?: string;
  homepage_url?: string;
  type?: string;
  geo?: { latitude?: number; longitude?: number; city?: string; region?: string; country?: string };
  ids?: { openalex?: string; ror?: string; wikidata?: string; grid?: string };
  founded_year?: number;            // hmm: OpenAlex may expose this per-institution
  created_date?: string;            // OpenAlex record creation — NEVER use as founding year
  is_deleted?: boolean;
}

export function oaIdOf(raw: string | undefined): string | null {
  const m = /openalex\.org\/(I\d+)/.exec(String(raw ?? ""));
  return m ? m[1] : /^I\d+$/.test(String(raw ?? "")) ? String(raw) : null;
}

export function wikidataQidOf(raw: string | undefined): string | null {
  const m = /wikidata\.org\/(?:wiki\/)?(Q\d+)/.exec(String(raw ?? ""));
  return m ? m[1] : /^Q\d+$/.test(String(raw ?? "")) ? String(raw) : null;
}

export function rorIdOf2(raw: string | undefined): string | null {
  const m = /ror\.org\/(0[a-z0-9]{6,10})/.exec(String(raw ?? ""));
  return m ? m[1] : null;
}

/**
 * Transform one OpenAlex institution → UniRecord (or null when unusable).
 * founded_year is only emitted when OpenAlex explicitly provides it — the
 * record-creation date is NOT an institutional founding date.
 */
export function oaToUniRecord(oa: OaFull): UniRecord | null {
  const oaId = oaIdOf(String(oa.id ?? oa.ids?.openalex ?? ""));
  const name = safeText(String(oa.display_name ?? ""), 200);
  const cc = safeText(String(oa.country_code ?? ""), 2).toUpperCase();
  if (!oaId || !name || !cc || oa.is_deleted) return null;
  const website = normalizeUrl(String(oa.homepage_url ?? ""));
  const qid = wikidataQidOf(String(oa.ids?.wikidata ?? ""));
  const ror = rorIdOf2(String(oa.ror ?? oa.ids?.ror ?? ""));
  const alt = [...new Set((oa.display_name_alternatives ?? [])
    .map((a) => safeText(String(a), 100)).filter(Boolean))].slice(0, 12);
  const founded = typeof oa.founded_year === "number" && oa.founded_year > 800 && oa.founded_year <= 2030
    ? oa.founded_year : undefined;
  return {
    entityKey: `openalex:${oaId}`,
    name,
    ...(alt.length ? { altNames: alt } : {}),
    country: COUNTRY_NAMES[cc] ?? cc,
    countryCode: cc,
    ...(oa.geo?.city ? { city: safeText(String(oa.geo.city), 120) } : {}),
    ...(oa.geo?.region ? { region: safeText(String(oa.geo.region), 120) } : {}),
    ...(oa.geo?.latitude && oa.geo?.longitude
      ? { lat: Number(oa.geo.latitude), lng: Number(oa.geo.longitude) } : {}),
    ...(website ? { website } : {}),
    ...(founded ? { founded } : {}),
    instType: safeText(String(oa.type ?? ""), 40) || "education",
    providerIds: { ...(qid ? { wikidata: qid } : {}), ...(ror ? { ror } : {}) },
    sourceUrl: `https://openalex.org/${oaId}`,
    raw: oa as unknown as Record<string, unknown>,
  };
}

/** Field-level claims cut with evidence locators from the fetched body. */
export function oaClaims(rec: UniRecord, body: string): FieldClaim[] {
  const claims: FieldClaim[] = [];
  const src = rec.sourceUrl;
  const push = (field: string, value: string, rawValue: string, evidence: string) => {
    if (!value) return;
    claims.push({
      entityKey: rec.entityKey, entityType: "university", field,
      value, rawValue: rawValue || value,
      sourceUrl: src,
      evidence: evidence.slice(0, 300),
      method: "api", confidence: "medium",
    });
  };
  // Evidence: compact JSON locator from the literal body. For API sources the
  // evidence string is a deterministic locator (key:value fragment of the
  // fetched JSON) — code-derivable, not model-invented.
  const ev = (needle: string) => {
    const i = body.indexOf(needle);
    if (i === -1) return `${rec.entityKey} ${needle}`;
    return body.slice(Math.max(0, i), i + 160).replace(/\s+/g, " ");
  };
  push("name", rec.name, rec.name, ev(rec.name));
  push("country", rec.country, String((rec.raw as OaFull)?.country_code ?? rec.country), ev("country_code"));
  if (rec.website) push("website", rec.website, rec.website, ev("homepage_url"));
  if (rec.city) push("city", rec.city, rec.city, ev("city"));
  if (rec.lat != null && rec.lng != null) {
    push("location", `${rec.lat.toFixed(4)},${rec.lng.toFixed(4)}`, `${rec.lat},${rec.lng}`, ev("latitude"));
  }
  if (rec.founded) push("founded", String(rec.founded), String(rec.founded), ev("founded_year"));
  if (rec.providerIds?.wikidata) push("wikidataId", rec.providerIds.wikidata, rec.providerIds.wikidata, ev("wikidata"));
  if (rec.providerIds?.ror) push("rorId", rec.providerIds.ror, rec.providerIds.ror, ev("ror"));
  return claims;
}

/** ISO-3166-1 alpha-2 → English country name (compact, includes all UN-ish members). */
export const COUNTRY_NAMES: Record<string, string> = {
  AD: "Andorra", AE: "United Arab Emirates", AF: "Afghanistan", AG: "Antigua and Barbuda",
  AL: "Albania", AM: "Armenia", AO: "Angola", AR: "Argentina", AT: "Austria", AU: "Australia",
  AZ: "Azerbaijan", BA: "Bosnia and Herzegovina", BB: "Barbados", BD: "Bangladesh", BE: "Belgium",
  BF: "Burkina Faso", BG: "Bulgaria", BH: "Bahrain", BI: "Burundi", BJ: "Benin", BN: "Brunei",
  BO: "Bolivia", BR: "Brazil", BS: "Bahamas", BT: "Bhutan", BW: "Botswana", BY: "Belarus",
  BZ: "Belize", CA: "Canada", CD: "Democratic Republic of the Congo", CF: "Central African Republic",
  CG: "Republic of the Congo", CH: "Switzerland", CI: "Côte d'Ivoire", CL: "Chile", CM: "Cameroon",
  CN: "China", CO: "Colombia", CR: "Costa Rica", CU: "Cuba", CV: "Cabo Verde", CY: "Cyprus",
  CZ: "Czechia", DE: "Germany", DJ: "Djibouti", DK: "Denmark", DM: "Dominica", DO: "Dominican Republic",
  DZ: "Algeria", EC: "Ecuador", EE: "Estonia", EG: "Egypt", ER: "Eritrea", ES: "Spain", ET: "Ethiopia",
  FI: "Finland", FJ: "Fiji", FM: "Micronesia", FO: "Faroe Islands", FR: "France", GA: "Gabon",
  GB: "United Kingdom", GD: "Grenada", GE: "Georgia", GH: "Ghana", GM: "Gambia", GN: "Guinea",
  GQ: "Equatorial Guinea", GR: "Greece", GT: "Guatemala", GW: "Guinea-Bissau", GY: "Guyana",
  HK: "Hong Kong", HN: "Honduras", HR: "Croatia", HT: "Haiti", HU: "Hungary", ID: "Indonesia",
  IE: "Ireland", IL: "Israel", IN: "India", IQ: "Iraq", IR: "Iran", IS: "Iceland", IT: "Italy",
  JM: "Jamaica", JO: "Jordan", JP: "Japan", KE: "Kenya", KG: "Kyrgyzstan", KH: "Cambodia",
  KM: "Comoros", KR: "South Korea", KW: "Kuwait", KZ: "Kazakhstan", LA: "Laos", LB: "Lebanon",
  LI: "Liechtenstein", LK: "Sri Lanka", LR: "Liberia", LS: "Lesotho", LT: "Lithuania", LU: "Luxembourg",
  LV: "Latvia", LY: "Libya", MA: "Morocco", MC: "Monaco", MD: "Moldova", ME: "Montenegro",
  MG: "Madagascar", MK: "North Macedonia", ML: "Mali", MM: "Myanmar", MN: "Mongolia", MO: "Macao",
  MR: "Mauritania", MT: "Malta", MU: "Mauritius", MV: "Maldives", MW: "Malawi", MX: "Mexico",
  MY: "Malaysia", MZ: "Mozambique", NA: "Namibia", NE: "Niger", NG: "Nigeria", NI: "Nicaragua",
  NL: "Netherlands", NO: "Norway", NP: "Nepal", NZ: "New Zealand", OM: "Oman", PA: "Panama",
  PE: "Peru", PG: "Papua New Guinea", PH: "Philippines", PK: "Pakistan", PL: "Poland", PT: "Portugal",
  PY: "Paraguay", QA: "Qatar", RO: "Romania", RS: "Serbia", RU: "Russia", RW: "Rwanda",
  SA: "Saudi Arabia", SB: "Solomon Islands", SC: "Seychelles", SD: "Sudan", SE: "Sweden",
  SG: "Singapore", SI: "Slovenia", SK: "Slovakia", SL: "Sierra Leone", SM: "San Marino",
  SN: "Senegal", SO: "Somalia", SR: "Suriname", SS: "South Sudan", SV: "El Salvador", SY: "Syria",
  SZ: "Eswatini", TD: "Chad", TG: "Togo", TH: "Thailand", TJ: "Tajikistan", TL: "Timor-Leste",
  TM: "Turkmenistan", TN: "Tunisia", TO: "Tonga", TR: "Türkiye", TT: "Trinidad and Tobago",
  TW: "Taiwan", TZ: "Tanzania", UA: "Ukraine", UG: "Uganda", US: "United States", UY: "Uruguay",
  UZ: "Uzbekistan", VA: "Vatican City", VC: "Saint Vincent and the Grenadines", VE: "Venezuela",
  VN: "Vietnam", VU: "Vanuatu", WS: "Samoa", XK: "Kosovo", YE: "Yemen", ZA: "South Africa",
  ZM: "Zambia", ZW: "Zimbabwe",
};

export const openalexAdapter: Adapter = {
  key: "openalex",
  describe() {
    return "OpenAlex institutions (CC0) — authorized-API primary discovery of education institutions; publish gate classifies university-ness.";
  },
  async run(ctx: AdapterContext, job: JobSpec): Promise<AdapterOutput> {
    const payload = job.payload as { cursor?: string; perPage?: number };
    let cursor = payload.cursor || "*";
    const perPage = Math.min(Math.max(Number(payload.perPage) || PER_PAGE, 1), 200);
    const records: UniRecord[] = [];
    const claims: FieldClaim[] = [];
    let next: string | null = null;
    let pages = 0;

    // Each job walks at most HARD_PAGE_CAP cursor pages (~bounded budget),
    // then hands the cursor back as a follow-up job — resumable + bounded.
    while (pages < HARD_PAGE_CAP) {
      // NOTE: founded_year/is_deleted are NOT selectable on /institutions —
      // including them in select= yields HTTP 400 (verified live 2026-10-16).
      const fields = [
        "id", "ror", "display_name", "display_name_alternatives", "country_code",
        "homepage_url", "type", "geo", "ids",
      ].join(",");
      const url = `${endpointFor(ctx.sourceKey)}?filter=type:education&per-page=${perPage}&cursor=${encodeURIComponent(cursor)}&select=${encodeURIComponent(fields)}&mailto=${MAILTO}`;
      // Full institution records are ~25KB each; with select= a 200-row page is
      // ~1-2MB. Give the fetcher an explicit JSON headroom instead of the 5MB
      // HTML default so full sweeps don't die as "oversized".
      const res = await ctx.fetch(url, { accept: "application/json", maxBytes: 12 * 1024 * 1024 });
      if (res.notModified) break;
      const j = JSON.parse(res.body) as {
        meta?: { count?: number; next_cursor?: string };
        results?: OaFull[];
      };
      const rows = Array.isArray(j.results) ? j.results : [];
      pages += 1;
      for (const oa of rows) {
        const rec = oaToUniRecord(oa);
        if (!rec) continue;
        records.push(rec);
        claims.push(...oaClaims(rec, res.body));
      }
      next = typeof j.meta?.next_cursor === "string" && j.meta.next_cursor ? j.meta.next_cursor : null;
      if (!rows.length || !next) break;
      cursor = next;
    }

    return {
      records,
      claims,
      nextPayload: next ? { cursor: next, perPage } : null,
      done: !next,
      metrics: { records: records.length, pages },
    };
  },
};
