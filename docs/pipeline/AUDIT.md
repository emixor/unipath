# Pipeline Audit — Phase I Baseline (authoritative)

Established 2026-10-16 against the live SQLite DB (`db/custom.db`), backed up first at
`backups/pipeline/custom-20261016-065917.db`.

## Authoritative baseline counts

| Metric | Value |
|---|---|
| Unique universities (canonical rows) | **68** |
| Unique scholarships (canonical rows) | **20** |
| Users / applications | 12 / 18 (operator data — pipeline must never touch) |
| Universities with `applicationFeeUSD` recorded | 5 (rest = honest "check official page") |
| Universities with `verifiedAt` set | 68 (seed-era `Wikidata + univ.cc (WHED)` attribution) |
| Scholarships with `url` | 20 |
| Field-level provenance rows | **0** (no evidence table existed) |
| Source registry rows | **0** (no registry existed) |

## Existing architecture (what the pipeline must respect)

- Next.js 16 App Router, single page app under `/`; views in `src/components/views/*`.
- API routes in `src/app/api/*` (auth-gated; `src/proxy.ts` middleware superset; **never create
  `src/middleware.ts`** — coexistence with proxy.ts is a known P0 crash).
- Prisma + SQLite (`db/custom.db`), `PRISMA_REV` in `src/lib/db.ts` must be bumped after
  `prisma generate` (session cache invalidation).
- `University` model: identity (slug/name/country/countryCode/city), costs (tuitionIntl/
  tuitionLocal/livingCost/currency/applicationFeeUSD+fee block), admissions (deadlines JSON,
  tests JSON, languages, fields), enrichment (founded, size, ranking, lat/lng, acceptanceRate,
  avgGpa/avgSat), `source` + `verifiedAt` + `changeLog`.
- `Scholarship` model: name, provider, kind, amount (USD), recurring, deadline, eligibility
  (countryEligibility/fields/levels/minGpa), needsEssay, description, url, optional universityId.
- JSON-in-string columns are the codebase convention (SQLite) — pipeline tables follow it.
- Background infra: mini-service pattern exists (`mini-services/unipath-chat`, socket.io, :3003).
  Pipeline worker runs as a **separate process** (`bun scripts/pipeline-worker.ts`) with no port;
  control/status via DB + `/api/pipeline/*` routes. Single-writer discipline + WAL to avoid
  SQLite lock contention with the web app.
- Tests: `bun test` (`tests/*.test.ts`, 93 passing pre-pipeline).
- Data honesty invariants already enforced in the app: `verifiedAt` = human-checked semantics;
  fee block has explicit source/verifiedAt; "check official page" for unknown fees. The pipeline
  must NOT claim human verification — machine provenance lives in the new evidence table.

## Data-dependency map (features that read University/Scholarship)

Atlas list/detail, Compare, Shortlist, scholarships view, applications (UNI_SELECT block),
dashboard next-action/list-balance, funding scenarios, university reviews, counselor cohort
report. All read the two live tables only — so the pipeline publishes into those tables
transactionally and idempotently, and keeps raw/staging state in new pipeline-only tables.

## Environment capability probe (2026-10-16, UA "UniPathBot/1.0 …")

| Endpoint | Result | Use |
|---|---|---|
| api.ror.org (REST) | 200 · 14,690 orgs | Tier-2 enrichment + identity corroboration (CC-BY 4.0) |
| query.wikidata.org (SPARQL) | 200 · ~0.6s | Tier-2 primary discovery (CC0) |
| en.wikipedia.org | 200 | Discovery-lead pages only (CC BY-SA, attribution) |
| erasmus-plus.ec.europa.eu | 200 | Tier-1 scholarship portal |
| campusfrance.org | 200 | Tier-1 scholarship portal (Eiffel) |
| australiaawards.org.au | 200 | Tier-1 scholarship portal |
| foreign.fulbrightonline.org | 200 | Tier-1 scholarship portal |
| chevening.org | 403 | Blocked — record honestly, no workaround |
| daad.de | 000 (unreachable) | Blocked — record honestly |
| topuniversities.com | 200 (robots) | Rankings are proprietary — link-only policy, never store numbers |

## Conclusions

- Discovery engine: **Wikidata SPARQL (CC0)** for universities + scholarships primary discovery,
  **ROR (CC-BY 4.0)** for identity enrichment/corroboration, **Tier-1 official portals** for
  scholarship detail/verification where reachable, **Wikipedia lists** as discovery leads only.
- 500+ universities target: Wikidata Q3918-subclass query paginated in batches is the engine.
- Scholarships: official portals that respond + Wikidata scholarship entities; every failure
  (403/000) is recorded in the source registry with health state, never silently dropped.
- Safety: SSRF-guarded fetcher, robots.txt honored, honest UA, per-domain rate limits,
  content-type + size caps, no JS execution on server, no anti-bot bypass.
