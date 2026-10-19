import type { PrismaClient } from "@prisma/client";

/**
 * UniPath Data Pipeline — version-controlled source registry.
 *
 * This file IS the source of truth for what the pipeline crawls. Editing it
 * (adding/disabling/re-tuning a source) never requires engine changes: the
 * worker calls ensureRegistry() on boot to reconcile the DB with this list.
 *
 * `recrawlHours` is registry-owned scheduling metadata (NOT a DB column) —
 * the scheduler imports SEED_SOURCES / recrawlMsFor() to decide cadence.
 *
 * Tiers: 1 = official/primary (portals, universities' own sites),
 *        2 = trusted open data (Wikidata CC0, ROR CC-BY),
 *        3 = secondary discovery leads (Wikipedia lists — never published
 *            without Tier-1/2 corroboration).
 */

export interface SeedSource {
  key: string;
  name: string;
  domain: string;
  tier: 1 | 2 | 3;
  adapter: string;
  country?: string;
  entryUrl?: string;
  license?: string;
  licenseUrl?: string;
  robotsState?: "allowed" | "restricted" | "blocked" | "unchecked";
  rateMs?: number;
  notes?: string;
  enabled?: boolean;
  priority?: number;
  /** Scheduler cadence in hours (registry-owned, not persisted to PipelineSource). */
  recrawlHours?: number;
}

/**
 * Wikipedia list pages used as discovery leads. Kept here so the portal
 * adapter (mode "leads") can cycle pages via job payload { page: n }.
 */
export const WIKIPEDIA_LEAD_PAGES = [
  "https://en.wikipedia.org/wiki/List_of_universities_and_colleges_in_Sweden",
  "https://en.wikipedia.org/wiki/List_of_universities_in_Norway",
  "https://en.wikipedia.org/wiki/List_of_universities_in_Finland",
];

export const SEED_SOURCES: SeedSource[] = [
  {
    key: "openalex.institutions",
    name: "OpenAlex institutions",
    domain: "api.openalex.org",
    tier: 2,
    adapter: "openalex",
    entryUrl: "https://api.openalex.org/institutions",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    robotsState: "allowed",
    rateMs: 200,
    recrawlHours: 720,
    priority: 10,
    notes:
      "PRIMARY discovery engine (R23): OpenAlex institutions filter=type:education, cursor-paginated, polite pool via mailto param. robots.txt Allow: /. CC0. Contains all education institutions — the publish gate classifies university-ness, non-university entities are quarantined, never published.",
  },
  {
    key: "wikidata.sparql",
    name: "Wikidata SPARQL (WDQS)",
    domain: "query.wikidata.org",
    tier: 2,
    adapter: "wikidata",
    entryUrl: "https://query.wikidata.org/sparql",
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    robotsState: "blocked",
    rateMs: 1200,
    recrawlHours: 24,
    priority: 98,
    enabled: false,
    notes:
      "DISABLED 2026-10-16, honest policy decision: query.wikidata.org/robots.txt disallows /sparql for User-agent: * and www.wikidata.org/robots.txt disallows /w/api.php — the bulk-query paths are robots-disallowed. Per the pipeline non-negotiables we do NOT bypass robots; discovery moved to OpenAlex (CC0, robots Allow: /) which carries the same facts incl. Wikidata ids. Adapter kept for when an authorized channel (partnership/dump) exists.",
  },
  {
    key: "ror.api",
    name: "ROR (Research Organization Registry)",
    domain: "api.ror.org",
    tier: 2,
    adapter: "ror",
    entryUrl: "https://api.ror.org",
    license: "CC-BY-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    robotsState: "allowed",
    rateMs: 800,
    recrawlHours: 168,
    priority: 20,
    notes:
      "Identity enrichment + corroboration over education orgs. Attribution required: ROR data used under CC-BY 4.0.",
  },
  {
    key: "erasmus.catalogue",
    name: "Erasmus+ opportunities catalogue",
    domain: "erasmus-plus.ec.europa.eu",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://erasmus-plus.ec.europa.eu/opportunities/opportunities-for-individuals",
    license: "site-terms",
    robotsState: "allowed",
    rateMs: 3000,
    recrawlHours: 72,
    priority: 40,
    notes: "Tier-1 EU scholarship/funding portal. Deterministic HTML + JSON-LD extraction only; JS-only content honestly yields zero.",
  },
  {
    key: "campusfrance.eiffel",
    name: "Campus France — Eiffel Scholarship",
    domain: "campusfrance.org",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://www.campusfrance.org/en/eiffel-scholarship-program-of-excellence",
    license: "site-terms",
    robotsState: "allowed",
    rateMs: 3000,
    recrawlHours: 168,
    priority: 40,
    notes: "Single detail page (Eiffel excellence scholarship).",
  },
  {
    key: "australia.awards",
    name: "Australia Awards Scholarships",
    domain: "australiaawards.org.au",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://www.australiaawards.org.au/study/australia-awards-scholarships",
    license: "site-terms",
    robotsState: "allowed",
    rateMs: 3000,
    recrawlHours: 168,
    priority: 40,
    notes: "Single detail page (Australia Awards Scholarships).",
  },
  {
    key: "fulbright.foreign",
    name: "Fulbright Foreign Student Program",
    domain: "foreign.fulbrightonline.org",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://foreign.fulbrightonline.org/fulbright-foreign-student-program",
    license: "site-terms",
    robotsState: "allowed",
    rateMs: 3000,
    recrawlHours: 168,
    priority: 40,
    notes: "Single detail page (Fulbright Foreign Student Program).",
  },
  {
    key: "wikipedia.lists",
    name: "Wikipedia university lists (leads)",
    domain: "en.wikipedia.org",
    tier: 3,
    adapter: "portal",
    entryUrl: WIKIPEDIA_LEAD_PAGES[0],
    license: "CC-BY-SA-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    robotsState: "unchecked",
    rateMs: 3000,
    recrawlHours: 720,
    priority: 90,
    notes: JSON.stringify({
      mode: "leads",
      pages: WIKIPEDIA_LEAD_PAGES,
      attribution:
        "Text from Wikipedia, CC BY-SA 4.0; list of authors via page history (https://en.wikipedia.org/wiki/Wikipedia:Contributing_CC_BY-SA). Discovery leads only — Tier-3, never published without Tier-1/2 corroboration.",
    }),
  },
  {
    key: "official.sites",
    name: "Official university websites (verification pass)",
    domain: "varies",
    tier: 1,
    adapter: "official-site",
    license: "factual-extraction",
    robotsState: "allowed",
    rateMs: 4000,
    recrawlHours: 720,
    priority: 30,
    notes:
      "Verification pass over published universities' own websites (title/JSON-LD identity check). Never deletes data on failure; per-domain robots checked by the fetcher.",
  },
  {
    key: "chevening.org",
    name: "Chevening Scholarships",
    domain: "chevening.org",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://www.chevening.org/scholarships/",
    license: "site-terms",
    robotsState: "blocked",
    rateMs: 3000,
    recrawlHours: 168,
    priority: 99,
    enabled: false,
    notes: "403 observed 2026-10-16 — no bypass, seek authorized alternative.",
  },
  {
    key: "daad.de",
    name: "DAAD (German Academic Exchange Service)",
    domain: "daad.de",
    tier: 1,
    adapter: "portal",
    entryUrl: "https://www.daad.de/en/study-and-research-in-germany/scholarships/",
    license: "site-terms",
    robotsState: "blocked",
    rateMs: 3000,
    recrawlHours: 168,
    priority: 99,
    enabled: false,
    notes: "Unreachable from sandbox 2026-10-16.",
  },
  {
    key: "unipath.discovery",
    name: "UniPath autonomous discovery engine",
    domain: "unipath.internal",
    tier: 2,
    adapter: "discovery",
    entryUrl: "",
    license: "internal",
    robotsState: "allowed",
    rateMs: 0,
    recrawlHours: 0, // dedicated scheduler branches own the cadence (KV-gated)
    priority: 15, // ahead of bulk source crawls: discovery feeds everything else
    notes:
      "The discovery engine itself (SCRAPER_UPDATE_TASK spec §5): link/sitemap/feed/directory/search/entity/domain-expansion channels → DiscoveryCandidate → trust assessment → automatic source registration. Internal source: no external fetches happen under this key except assessment probes via the polite fetcher.",
  },
];

/**
 * Idempotently reconcile the PipelineSource table with SEED_SOURCES.
 * Creates missing rows and updates registry-owned fields; health counters,
 * lastCrawlAt and other dynamic state are preserved. Returns the number of
 * sources ensured (== SEED_SOURCES.length).
 */
export async function ensureRegistry(db: PrismaClient): Promise<number> {
  let count = 0;
  for (const s of SEED_SOURCES) {
    const data = {
      key: s.key,
      name: s.name,
      domain: s.domain,
      tier: s.tier,
      adapter: s.adapter,
      country: s.country ?? "",
      entryUrl: s.entryUrl ?? "",
      license: s.license ?? "",
      licenseUrl: s.licenseUrl ?? "",
      robotsState: s.robotsState ?? "unchecked",
      rateMs: s.rateMs ?? 1000,
      notes: s.notes ?? "",
      enabled: s.enabled ?? true,
      priority: s.priority ?? 50,
    };
    await db.pipelineSource.upsert({
      where: { key: s.key },
      update: {
        name: data.name,
        domain: data.domain,
        tier: data.tier,
        adapter: data.adapter,
        country: data.country,
        entryUrl: data.entryUrl,
        license: data.license,
        licenseUrl: data.licenseUrl,
        robotsState: data.robotsState,
        rateMs: data.rateMs,
        notes: data.notes,
        enabled: data.enabled,
        priority: data.priority,
      },
      create: data,
    });
    count += 1;
  }
  return count;
}

/** Scheduler cadence for a source key, in ms (0 when unknown). */
export function recrawlMsFor(key: string): number {
  const s = SEED_SOURCES.find((x) => x.key === key);
  return s?.recrawlHours ? s.recrawlHours * 3_600_000 : 0;
}

/** Registry seed row for a key (null when unknown). */
export function seedSourceFor(key: string): SeedSource | null {
  return SEED_SOURCES.find((x) => x.key === key) ?? null;
}
