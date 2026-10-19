# UniPath Data Pipeline — Operations Guide

The pipeline continuously discovers universities and scholarships worldwide,
extracts facts from authoritative sources, and publishes them with
**field-level provenance** (every important claim carries its own evidence
URL, snippet, method, confidence and verification timestamp).

Spec: `GPT_SCRAPER_SUGGESTION.md` · Baseline: `docs/pipeline/AUDIT.md` ·
Outcome: `docs/pipeline/REPORT.md`

## Architecture (one paragraph)

`bun scripts/pipeline-worker.ts` (separate process, no port) claims durable
jobs from the SQLite-backed `CrawlJob` queue under a leader lease, runs the
matching **adapter** (OpenAlex · ROR · scholarship portals · official-site
verification), stages every extracted record as a `PipelineObservation`, and
publishes through a gate (`publish.ts`) that transactionally upserts live
`University`/`Scholarship` rows and writes `FieldProvenance` evidence. The web
app reads the same DB; `/api/pipeline/*` exposes status/control; the Data Hub
view (counselor/admin) renders it. The web app NEVER depends on the worker —
a crawler outage cannot make browsing unavailable.

```
registry.ts ──▶ scheduler ──▶ CrawlJob (durable, leased, backoff, DLQ)
                                  │
 adapters/  (openalex │ ror │ portal │ official-site │ wikidata*)
                                  │  politeFetch (SSRF-guard, robots, caps)
                    PipelineObservation (staging, idempotent)
                                  │  publish gate (min bar, tier rules,
                                  ▼  university-ness, conflicts)
             University / Scholarship  +  FieldProvenance
```

\* Wikidata bulk endpoints are **robots-disallowed** and therefore disabled
by policy; the adapter is kept for a future authorized channel (see
DECISIONS in REPORT.md).

## Running

```bash
bun scripts/pipeline-worker.ts          # continuous loop (15s cadence)
bun scripts/pipeline-worker.ts --once   # single bounded pass (supervision cron)
PIPELINE_ENABLED=false bun scripts/pipeline-worker.ts   # kill switch (also read at runtime)
```

Log: `logs/pipeline-worker.log` (JSON lines + Prisma trace). PID file: none —
find via `ps aux | grep pipeline-worker.ts`. After a machine restart:
`bun scripts/pipeline-worker.ts > logs/pipeline-worker.log 2>&1 &`.

**Restart-safety**: jobs are leased (`leaseUntil`, 120s). A crashed worker's
jobs are reclaimed by the next `claimJobs` — no scheduler tick required.
Re-running identical input publishes nothing new (content-hash skip).

## Control & status

| Surface | What |
|---|---|
| Data Hub view (counselor/admin nav) | heartbeat, queue, DLQ retry, coverage bars, run history, sources health, trigger controls |
| `GET /api/pipeline/status` | machine-readable status (auth required) |
| `GET /api/pipeline/sources` | registry + health |
| `POST /api/pipeline/trigger` `{kind:"full"\|"discovery"\|"enrich"\|"verify", sourceKey?, limit?}` | create run + enqueue (1 run/60s) |
| `POST /api/pipeline/tick` | one bounded inline pass (supervision fallback) |
| `POST /api/pipeline/retry-dlq` | requeue ≤100 dead jobs |
| `POST /api/pipeline/sources` `{key, enabled?, priority?}` / `{action:"reset-health", key}` | registry ops |
| `bun scripts/pipeline/admin.mjs status` | CLI status (dev convenience) |
| `bun scripts/pipeline/quality.mjs` | read-only data-quality assertions |

Admin surface is role-gated: read = any session; mutations = admin/counselor.

## Sources & licenses

| Source | Tier | License | State |
|---|---|---|---|
| api.ror.org (organizations) | 2 | CC-BY-4.0 (attribution on every claim) | primary discovery — 30,574 education orgs |
| api.openalex.org (institutions) | 2 | CC0 | secondary — shared IP budget exhausted on first run; auto-resumes on daily reset |
| erasmus-plus / campusfrance / australiaawards / fulbright | 1 | site terms | scholarship portals; JS-heavy pages honestly yield zero |
| en.wikipedia.org lists | 3 | CC-BY-SA-4.0 (attribution stored) | discovery LEADS only — never published without Tier-1/2 corroboration |
| query.wikidata.org · www.wikidata.org/w/api.php | 2 | CC0 | **disabled — robots.txt disallows bulk paths for `User-agent: *`** |
| chevening.org (403) · daad.de (unreachable) | 1 | — | disabled, recorded honestly |

Registries are version-controlled in `src/lib/pipeline/registry.ts`; editing
sources never requires engine changes (`ensureRegistry()` reconciles on boot).
Rankings are never stored — link-only policy.

## Publication gate (what it takes to go live)

- **University** (Tier ≤ 2): safe `name + country + countryCode + website`,
  name reads like a degree-granting institution (`isUniversityLike` — schools,
  districts and ministries are quarantined for review, never published),
  no ambiguous name-only identity match. Rows get `pipelineState:
  machine-verified` + a completeness score. `verifiedAt` is NEVER set by the
  pipeline (human-verification semantics preserved).
- **Scholarship**: `name + provider + url` + ≥1 of deadline/eligibility/
  benefits/description; deadline stored only when the source states one
  (`deadlineKind` fixed/rolling/recurring/unknown). "Fully funded" is never
  converted into a number; amount raw strings are preserved next to the
  normalized USD display value.
- **Conflicts**: an incoming claim never silently overwrites equal-or-better
  existing data; both claims are kept in provenance and the row flips to
  `needs_review`.
- **Inaccessible source ≠ missing data**: a dead official site never nulls
  out published facts.

## Testing

```bash
bun test tests/pipeline-core.test.ts       # URL policy, SSRF, robots, fetch layers, normalizers, breakers (64)
bun test tests/pipeline-adapters.test.ts   # registry, adapters, resolution, publish gate, provenance, data-quality (29)
bun test tests/pipeline-engine.test.ts     # queue, lease recovery, idempotence, DLQ, backoff (9)
bun test tests/pipeline-ui.test.ts         # provenance panel helpers (22)
```

All pipeline tests are offline & deterministic (fixture servers / injected
fetch / isolated SQLite files). Live-source verification is documented in
REPORT.md with per-URL outcomes.

## Cost & resource bounds

- per-domain rate limit (registry `rateMs`), 1 concurrent request per domain
- response cap 5MB (HTML) / 12MB (OpenAlex JSON), 28s fetch timeout,
  55s job budget, ≤4 jobs per 15s pass, bounded pagination caps
- SQLite WAL + busy_timeout; batched small writes; content-hash skip
- no headless browser, no LLM extraction in this build (deterministic only)

---

# Part 2 — Autonomous Source Discovery (SCRAPER_UPDATE_TASK spec)

The ingestion pipeline above processes a **registry**. The discovery engine
(spec §5) is the layer that *grows* the registry on its own. It is a
first-class queue citizen (`unipath.discovery` source, adapter `discovery`),
so leases, retries, DLQ and kill-switch apply to it like any other job.

## The loop

```
 channels ──▶ DiscoveryCandidate (state machine) ──▶ trust assessment
    ▲                    │                                │
    │   saturation +     │        approve ────────────────┘
    │   coverage stats   ▼                ▼
    └──────── feedback ◀── stats KV        PipelineSource (auto.<domain>)
                                          + first CrawlJob → normal ingestion
```

## Channels (`src/lib/pipeline/discovery/channels.ts`)

| Channel | Origin tag | What it does | Bounds/run |
|---|---|---|---|
| **link** (A) | `link` | Mines relevant links from registered sources (multilingual scoring); own-domain funding pages of university sources become direct `fetch` jobs (official-site "pages" stage) | ≤15 candidates, ≤3 direct jobs |
| **sitemap** (B) | `sitemap` | robots.txt `Sitemap:` directives + conventional fallbacks, `<loc>` relevance filter | ≤2 sitemaps, ≤15 candidates |
| **feed** (B) | `feed` | `<link rel=alternate>` autodiscovery + RSS/Atom item links | ≤40 items, ≤15 candidates |
| **directory** (C) | `directory` | Curated official-agency catalogue (16 national portals) seeded as candidates for assessment — authority is still *verified*, never assumed | budget-capped |
| **search** (D) | `search` | Pluggable provider (`UNIPATH_SEARCH_PROVIDER`, default z-ai web_search, `none` = fully functional without), gap-driven query templates (§5.1-D), diminishing-returns gate with exploration ticks (§5.4) | ≤2 queries, ≤8 results each |
| **entity** (F/G) | `entity` | Derives funding-page URLs for published universities (rotating KV cursor) + provider-domain harvesting | ≤15 candidates |
| **domain-expansion** (H) | `domain-expansion` | Outbound links of approved sources, higher relevance threshold, depth ≤2 | ≤6 candidates |

Channels run round-robin ("least recently run first") in bounded batches
every 30 min (scheduler gate). Everything flows through
`enqueueCandidates()`: normalize → SSRF-safety (`isSafeUrl`) → spam
deny-list → relevance gate (multilingual terminology, ~30 languages,
`terminology.ts`) → URL dedup (unique index) → registered-domain duplicate.

## Candidate state machine (§5.3)

`discovered → queued → assessing → approved → registered → active → monitored`
with alternatives `duplicate | rejected | restricted | blocked |
needs_review | temporarily_unavailable | disabled`. Rejected candidates are
**not** re-considered every cycle: reassessment waits for
`reassessRejectedDays` (14 d default) or a material evidence change (a
tier-1 referral reopens a rejected URL). Transient failures retry after
`retryUnavailableHours` (24 h).

## Trust assessment + auto-onboarding (§6)

`assess.ts` scores evidence signals: country-controlled domain suffixes
(~40 entries: `.ac.uk`, `.go.jp`, `.edu.cn`, …), JSON-LD identity
(`GovernmentOrganization`, `CollegeOrUniversity`), university-ness of the
title, international-org list, referring-source tier corroboration,
content relevance, thin-content penalization. Policy (KV-configurable,
`DEFAULT_POLICY` in `stats.ts`): authority ≥ 0.6 **and** confidence ≥ 0.5 →
**auto-register** (source `auto.<domain>`, adapter by category,
`allowedDomains` envelope, first crawl enqueued — no redeploy, §6.4);
0.4–0.6 → restricted/needs_review; robots policy error → blocked; spam →
rejected. Registration budget: 5 per batch (flood guard).

## Self-expanding extraction (§7)

When generic extraction yields nothing for an eligible portal source, the
**parsers** maintenance stage (every 6 h, ≤1 generation/cycle):
1. generates a **declarative selector config** from a sample
   (`generateListingConfig` / `generateDetailConfig`; LLM assist is
   optional, daily-budget-capped, schema-validated, cache-keyed by sample
   hash — and there is NO executable-code path at all),
2. runs acceptance on the sample (≥1 item), stores it as `testing`,
3. promotes to `active` after two passing re-tests (bumps
   `PipelineSource.configVersion`; the portal adapter then prefers the
   config over heuristics),
4. **drift detection** (`detectDrift`: zero-drop, >50% count-drop) demotes
   to `testing` and stops publication from the suspect config —
   last-known-good data is never touched — with bounded repair and manual
   **rollback** via `/api/pipeline/parser-configs`.

Configs are validated by zod + a selector whitelist (tags, classes, ids,
attributes, descendant/child combinators — no pseudo-selectors, no code)
and executed by a hand-written mini-DOM matcher, never eval/querySelector.

## Operations

- **Cycles** (KV-gated scheduler branches): assess every 10 min, channels
  every 30 min, coverage + parsers every 6 h.
- **Saturation**: per-channel counters and per-search-template rolling
  yield live in the `discovery:stats` KV row; a template with 3 consecutive
  empty runs is skipped except every 4th attempt (exploration never stops,
  §5.4).
- **Coverage** (`discovery:coverage` KV): countries ranked by university
  count with zero scholarships drive search queries (§16.2); surfaced in
  the Data Hub.
- **Admin** (counselor/admin roles): `/api/pipeline/candidates`
  (GET list+counts, POST `approve|reject|register|disable|reopen` — every
  action audit-trailed into `reviewNote`), `/api/pipeline/parser-configs`
  (POST `promote|retire|rollback|reject`). The Data Hub **Discovery** tab
  renders the funnel (explicit zeros), channel yield, coverage gaps,
  candidate review table and parser-config lifecycle.
- **Supervision-cron pattern**: `bun scripts/pipeline-worker.ts` runs the
  continuous loop; on platforms without persistent processes run
  `bun scripts/pipeline/supervisor-pass.mjs` from a scheduler (one
  schedulerTick + one bounded runOnce per invocation) — the durable queue
  makes both equivalent.

## Live run evidence (2026-10-19, bounded batch)

- 3 sources auto-registered from the directory channel, all classified
  `gov-authority` tier-1 with 3 evidence signals each:
  `auto.gov.tr` (Türkiye Scholarships), `auto.go.jp` (Study in Japan/MEXT),
  `auto.state.gov` (EducationUSA).
- 15 search-channel candidates from 2 gap-driven queries (14 new domains).
- Verdicts: 1 duplicate (mext.go.jp covered by auto.go.jp), 3 **blocked**
  (britishcouncil.org, study.eu, oecd.org — robots disallow, no bypass),
  4 needs_review (e.g. stipendiumhungaricum.hu, fundingusstudy.org —
  authority in review band), 4 temporarily_unavailable (404/429/fetch —
  retries scheduled).
- Universities 68 → 3,960 during the same window (OpenAlex/ROR walks),
  FieldProvenance 0 → 18,332; scholarship extraction from the newly
  registered sources continues on their scheduled cycles.
