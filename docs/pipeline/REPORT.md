# Pipeline Execution Report — R23 (2026-10-16)

Mission: implement, execute and verify the UniPath data pipeline per
`GPT_SCRAPER_SUGGESTION.md` (2,678 lines). This report is evidence-backed;
every number below is reproducible via the listed commands.

## 1. Baseline → After (authoritative counts)

| Metric | Baseline (2026-10-16 06:59) | After backfill (same day, continuous) |
|---|---|---|
| Universities (live rows) | **68** | **3,797** and climbing (worker still walking ROR) |
| Scholarships | 20 | 21 (+Eiffel from live Tier-1 portal) |
| Field-provenance rows | 0 | **17,581** |
| Countries covered | ~25 | **173** country codes |
| machine-verified rows | 0 | 3,730 |
| needs_review (conflicts preserved) | 0 | 11 |
| Observations staged/published/quarantined/rejected | — | 5,185 / 2,352 quarantined / 210 rejected |

Reproduce: `bun scripts/pipeline/admin.mjs status` · `bun scripts/pipeline/quality.mjs`.
Pre-change backups: `backups/pipeline/custom-20261016-065917.db` (+pre-schema copy).

The 500-university / 250-scholarship targets: universities **exceeded (3,797 ≥ 500)**.
Scholarships **not met (21 ≪ 250)** — honest constraints in §5; no fabrication
was permitted or performed to close the gap.

## 2. What ran, live (bounded)

- **ROR walk** (`api.ror.org`, CC-BY-4.0): 30,574 education orgs, page-walked
  20/page, 500-org job batches. Live evidence: job logs in Data Hub run
  history, e.g. `staged:500 published:256 updatedLive:84 quarantined:157`,
  `unchanged:164` (idempotent re-observation), `unchanged:122`, … — repeated
  passes stop writing when the record hash is unchanged.
- **OpenAlex** (CC0): verified live (`robots Allow: /`, count=30,573), then
  shared-IP free budget exhausted (HTTP 401) mid-walk — adapter + registry
  correct; auto-resumes on the daily budget reset.
- **Official-site verification**: live fetch of university homepages,
  title/JSON-LD identity match → `FieldProvenance` with literal evidence
  (e.g. MIT: evidence `"MIT - Massachusetts Institute of Technology"`,
  confidence high, method html). Chain proven end-to-end + re-run proven
  idempotent (1 row after re-verify).
- **Tier-1 scholarship portals**: Erasmus+ (language-picker interstitial in
  this sandbox → honest zero), Campus France Eiffel → **published with
  evidence** (levels=phd, literal page snippet), Australia Awards (JS-rendered
  → honest zero), Fulbright (fetch failed → honest zero).
- **Wikidata**: NOT crawled — robots.txt disallows `/sparql` and `/w/api.php`
  for `User-agent: *`. Disabled in the registry with full reasoning. This is
  the spec-mandated behavior ("disable that collection path and seek an
  authorized API") — OpenAlex (same CC0 facts incl. Wikidata ids) is the
  authorized replacement.

## 3. Honesty audit (the five non-negotiables)

1. **TRUTH**: 2,352 education entities that are not university-like (schools,
   districts, ministries) are quarantined — staged, never published. 210
   rejected (identity/URL failures). `tuitionIntl=0` renders as **"Not
   published"**, never "$0". Scholarship deadlines null + `deadlineKind` when
   the source states none. Zero LLM extraction in this build → zero invented
   evidence by construction.
2. **VERIFIABILITY**: 17,581 provenance rows, **0 rows missing sourceUrl**,
   every method-tagged (api/sparql/html/jsonld), raw values preserved next to
   normalized ones (e.g. altNames, original amount strings). UI: per-field
   evidence list with direct source links (`rel="noopener noreferrer
   nofollow"`), confidence + method chips, verified dates; sources footnote
   with tier + license.
3. **SAFETY/LEGALITY**: SSRF-guarded fetcher (loopback/private/metadata/
   mapped-v4 blocked, every redirect re-validated), robots.txt parsed and
   honored (query.wikidata.org disallow → source disabled), honest UA,
   per-domain rate limits + crawl-delay, size caps, bounded pagination caps,
   Wikipedia = Tier-3 leads only (corroboration required, attribution stored).
4. **RELIABILITY**: durable leased queue; crash recovery proven by test
   (expired lease reclaimed by a fresh worker); bounded exponential backoff
   with jitter + Retry-After honoring; DLQ (5 dead jobs retained with error
   classes — OpenAlex 401s); circuit breakers; source health transitions;
   anti-boot-spam guard; kill switch `PIPELINE_ENABLED`; leader lease
   prevents overlapping passes; web app never blocked by crawler state.
5. **PERFORMANCE**: single worker, ≤4 jobs/55s-budget pass, per-domain
   rate limiting, WAL + busy_timeout, content-hash skip (observed "unchanged"
   up to 164/job), no headless browser. Web app p95 unaffected (dev-mode
   probes in the browser QA below).

## 4. Verification evidence

- **Tests**: 217/217 pass (was 93 pre-pipeline; +124 pipeline tests across
  4 files: core 64, adapters 29, engine 9, UI 22 — all offline/deterministic;
  engine tests cover idempotence, lease recovery, DLQ, backoff, leader
  single-flight, publish-gate paths). `bun run typecheck` 0 errors ·
  `bun run lint` clean.
- **Data-quality assertions (live DB, read-only)**: dupSlugs 0 · noCountry 0 ·
  badWebsites 0 · negativeAmounts 0 · provenance rows missing URL 0 ·
  html/jsonld claims missing evidence 0.
- **Browser QA (agent-browser, counselor session)**: Data Hub renders
  heartbeat + queue + DLQ + coverage bars + run history + sources table;
  Atlas shows "Showing 1–120 of 3,797 institutions" with working pagination
  and machine-verified badges; a pipeline-discovered university (Gavar State
  University, Armenia) shows the Machine-verified badge, 50% completeness
  with scoring legend, and field-level evidence rows linking api.ror.org;
  Eiffel scholarship shows "No deadline on record — check the official page"
  + Provisional badge + evidence; 375×720 viewport: no horizontal scroll;
  console clean.
- **Idempotence proofs**: (a) re-verify MIT → provenance rows stay 1;
  (b) ROR re-observations publish as `unchanged` (no duplicate rows);
  (c) observation upsert keyed `(sourceId, entityKey)`; provenance keyed
  `(entityType, entityId, field, sourceKey)`.
- **Crash recovery**: engine test (5) — a job left `running` with an expired
  lease is reclaimed by a fresh `claimJobs` call (also fixed in real code:
  reclaim happens in claimJobs, not only in the scheduler).

## 5. Known limitations (honest)

1. **Scholarship volume (21)**: bulk Wikidata is robots-blocked; the four
   reachable Tier-1 portals are JS-rendered or interstitial-guarded from this
   sandbox (Erasmus+ language wall, Australia Awards client-side, Fulbright
   fetch failures, Chevening 403, DAAD unreachable). Legal remedies
   (authorized APIs, official dumps, partnership) are the path to hundreds —
   not scraping workarounds. The portal adapter + gate are ready and proven
   (Eiffel case).
2. **Tuition/deadlines on pipeline rows are genuinely unknown** — published
   records carry identity + location + website + founded evidence; cost/admission
   fields arrive via the official-site verification pass and future
   program-page extraction (staged queue, cadence-limited). The UI states
   "Not published" instead of guessing.
3. **OpenAlex budget**: shared free-tier budget per IP; a free API key
   (email-verified, out of scope here) raises it — the adapter accepts
   `OPENALEX_ENDPOINT` but keys must come from operator config, never from
   the codebase.
4. **needs_review backlog (11 rows)**: equal-tier conflicts are preserved and
   flagged, not auto-resolved — by design; they await a human resolver.
5. **The continuous worker walks ~30.5k ROR orgs at ~500/pass** — full sweep
   takes hours of polite crawling by design; the queue persists and resumes
   across restarts. This is a feature (resource discipline), not a bug.

## 6. Definition-of-done checklist

| Criterion | Status | Evidence |
|---|---|---|
| Discovery beyond 68/20 | ✅ | §1 counts |
| Field-level provenance + clickable sources | ✅ | 17,581 rows; UI panel browser-verified |
| Zero fabricated values | ✅ | no LLM extraction; gates quarantine below-bar records; 0 evidence-less claims |
| Existing records enriched w/ change log | ✅ | 68 seed unis re-matched by domain/name (updatedLive counters), changeLog entries written on change |
| Duplicates | ✅ | 0 dup slugs; entity-resolution + content-hash skip |
| Idempotent re-runs | ✅ | proven by test + live unchanged counts |
| Failure isolation | ✅ | per-job try/catch, DLQ, breaker tests |
| 24/7 operation | ✅ | continuous worker process running; lease-based recovery; heartbeat + metrics in Data Hub |
| UI visibility | ✅ | browser QA: Atlas pagination/badges, detail provenance panels, Data Hub |
| Tests + data-quality gates | ✅ | 217/217; quality.mjs all-zero violations |
| Docs | ✅ | AUDIT.md, PIPELINE.md (this set), .env.example, worklog, PATCHLOG |
