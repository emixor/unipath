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
