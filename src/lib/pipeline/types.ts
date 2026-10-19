/**
 * UniPath Data Pipeline — shared type contracts.
 *
 * Every pipeline module (core, adapters, engine, UI) builds against these.
 * Additive only: existing UniPath models are extended, never reshaped.
 *
 * Invariants (from docs/pipeline/AUDIT.md + GPT_SCRAPER_SUGGESTION.md):
 *  - TRUTH: never fabricate; missing stays null/absent; unknown is explicit.
 *  - VERIFIABILITY: every important field carries FieldProvenance evidence.
 *  - SAFETY: fetches go through the polite fetcher (SSRF-guard, robots, caps).
 *  - RELIABILITY: queue is durable; retries bounded; failures isolated.
 *  - IDEMPOTENCE: re-running identical input must not duplicate anything.
 */
import type { PrismaClient } from "@prisma/client";

export type EntityType = "university" | "scholarship";
export type Tier = 1 | 2 | 3;
export type ProvenanceMethod =
  | "sparql"   // Wikidata SPARQL query result
  | "api"      // REST/JSON API (ROR, official APIs)
  | "jsonld"   // schema.org JSON-LD on an official page
  | "html"     // deterministic HTML extraction
  | "feed"     // RSS/Atom/sitemap
  | "seed"     // pre-pipeline seed data (attribution, not machine evidence)
  | "manual";  // human operator entry
export type Confidence = "high" | "medium" | "low";
export type ErrorClass =
  | "transient"   // network blip, timeout, 5xx, 429 (with Retry-After)
  | "permanent"   // 4xx, dead link, nonexistent resource — do not retry forever
  | "policy"      // robots/ToS/SSRF blocked — never retried on same URL
  | "parse"       // content fetched but unusable
  | "db"          // database issue — retryable
  | "quota";      // external API budget exhausted — pause source

export type DeadlineKind = "fixed" | "rolling" | "recurring" | "unknown";

/** Normalized university record produced by a discovery/enrichment adapter. */
export interface UniRecord {
  /** Canonical cross-source key: "wikidata:Q491436" | "ror:04bm3wy68" */
  entityKey: string;
  name: string;                 // official English name (non-empty)
  altNames?: string[];          // acronyms, other spellings
  localName?: string;           // Unicode NFC original-script name
  country: string;              // English country name (non-empty)
  countryCode: string;          // ISO-3166-1 alpha-2, uppercase (non-empty)
  city?: string;
  region?: string;
  lat?: number;
  lng?: number;
  website?: string;             // https(s) official site, SSRF-safe
  founded?: number;             // year, 800..2030
  instType?: string;            // "university" | "public" | "private" | "technical" | …
  degrees?: string[];           // subset of bachelor|master|phd
  languages?: string[];         // instruction languages
  fields?: string[];            // broad fields of study
  providerIds?: { wikidata?: string; ror?: string };
  /** Evidence URL establishing identity (official site or registry entry). */
  sourceUrl: string;
  raw?: Record<string, unknown>;
}

/** Normalized scholarship record produced by an adapter. */
export interface ScholarshipRecord {
  entityKey: string;
  name: string;                 // official award name (non-empty)
  provider: string;             // providing organization (non-empty)
  kind?: "merit" | "need" | "field" | "country" | "athletic";
  /** USD display figure only when the source states an amount; null = unknown. */
  amount?: number | null;
  amountRaw?: string;           // original amount string, preserved
  currency?: string;            // ISO-4217 of the stated amount
  levels?: string[];            // subset of bachelor|master|phd, [] = any
  countryEligibility?: string[];// [] = any
  fields?: string[];
  minGpa?: number | null;       // normalized 4.0; null = none stated
  needsEssay?: boolean | null;
  deadline?: string | null;     // ISO-8601 date
  deadlineKind?: DeadlineKind;
  cycle?: string;               // "2026-27" when the source states a cycle
  url: string;                  // official opportunity page (non-empty)
  description?: string;
  /** Structured benefit components — never flattened "fully funded" claims. */
  benefits?: string[];
  status?: "open" | "closed" | "upcoming" | "suspended" | "discontinued" | "unknown";
  sourceUrl: string;            // page the record was extracted from
  raw?: Record<string, unknown>;
}

/** One field-level claim with evidence. Evidence snippets are code-verified
 *  to appear in the fetched document before storage (anti-hallucination). */
export interface FieldClaim {
  entityKey: string;
  entityType: EntityType;
  field: string;                // "website", "tuitionIntl", "deadline", "amount", …
  value: string;                // normalized value, string form
  rawValue: string;             // exactly as stated
  sourceUrl: string;            // direct evidence URL for THIS claim
  /** ≤300 chars that must literally appear in the fetched document. */
  evidence?: string;
  method: ProvenanceMethod;
  confidence?: Confidence;
  cycle?: string;
  language?: string;
}

/** A staged observation (pre-publication state). */
export interface StagedEntity {
  entityType: EntityType;
  entityKey: string;
  record: UniRecord | ScholarshipRecord;
  claims: FieldClaim[];
  contentHash: string;
}

/** Adapter output — records are staged, never published directly. */
export interface AdapterOutput {
  records: (UniRecord | ScholarshipRecord)[];
  /** Field claims with evidence for the records above. */
  claims: FieldClaim[];
  /** Non-null = enqueue a follow-up job with this payload (pagination cursor). */
  nextPayload?: Record<string, unknown> | null;
  done?: boolean;               // discovery exhausted (no more pages)
  metrics?: Record<string, number>;
  /** Programmes bound to a known university (publishProgramme path). */
  programmes?: { universitySlug: string; universityId?: string; programmes: ProgrammeExtract[] }[];
}

/** The job a worker hands to an adapter. */
export interface JobSpec {
  jobId: string;
  sourceKey: string;
  kind: "discover" | "fetch" | "verify" | "enrich";
  url: string;
  payload: Record<string, unknown>;
}

/** Programme row extracted from a source (published via publishProgramme). */
export interface ProgrammeExtract {
  name: string;
  level: string;
  field: string;
  language: string;
  applicationUrl: string;
  tuitionRaw: string;
}

/** Context passed into adapters — fetch is the ONLY way out to the network.
 *  db is provided for the discovery adapter (candidates/assessments live in
 *  the DB, not in records); extraction adapters must not write directly. */
export interface AdapterContext {
  sourceKey: string;
  now: Date;
  /** Polite, SSRF-guarded, robots-checked, size-capped fetch bound to the
   *  source's rate limits. Throws FetchError with .errorClass on failure. */
  fetch(url: string, init?: { accept?: string; maxBytes?: number }): Promise<FetchResult>;
  log(level: "info" | "warn" | "error", msg: string): void;
  db: PrismaClient;
  /** Active declarative parser config for this source (when configVersion>0).
   *  Generic adapters use it before falling back to heuristics. */
  parserConfig?: { id: string; pageType: string; data: unknown } | null;
}

export interface FetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;                 // decoded & size-capped
  bytes: number;
  url: string;                  // final URL after safe redirects
  contentType: string;
  charset: string;
  notModified: boolean;         // 304 via conditional request
  durationMs: number;
}

/** Adapter interface. One adapter serves one PipelineSource.adapter key. */
export interface Adapter {
  key: string;
  /** Human-readable description for the Data Hub. */
  describe(): string;
  run(ctx: AdapterContext, job: JobSpec): Promise<AdapterOutput>;
}

/** Publication-gate verdict. */
export type PublishAction =
  | "published"    // created new live row
  | "updated"      // merged fields into existing live row
  | "skipped"      // unchanged (contentHash hit) or nothing to do
  | "quarantined"  // below minimum publication bar — stays staged
  | "rejected";    // unusable/unsafe (bad name, bad URL, spam pattern)

export interface PublishResult {
  action: PublishAction;
  entityId?: string;
  reason: string;
  fieldsWritten?: string[];
}

/** Completeness scoring rubric weights (published in docs/pipeline). */
export const COMPLETENESS_WEIGHTS = {
  university: {
    name: 10, country: 10, city: 5, website: 15, degrees: 10, languages: 5,
    fields: 10, founded: 5, location: 5, tuition: 15, deadlines: 5, tests: 5,
  },
  scholarship: {
    name: 15, provider: 15, url: 20, levels: 10, eligibility: 15,
    deadline: 10, amount: 5, benefits: 5, description: 5,
  },
} as const;

/** Minimum publication bar (spec Phase V + boundary list). */
export const MIN_PUBLISH = {
  university: { name: true, country: true, countryCode: true, website: true, claims: 1 },
  scholarship: {
    name: true, provider: true, url: true,
    // plus at least one of: deadline, eligibility summary, benefits, description
    anyOfFields: ["deadline", "levels", "countryEligibility", "benefits", "description"],
  },
} as const;

export function isUniRecord(r: UniRecord | ScholarshipRecord): r is UniRecord {
  return (r as UniRecord).countryCode !== undefined || !(r as ScholarshipRecord).provider;
}
