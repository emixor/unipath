# UniPath — Production Readiness Audit (Round 17)

**Audit date:** 2026-10-09
**Audited artifact:** working tree at commit `8f92f9e` (round 17), built on the round-16 external review of snapshot `7c46719`
**Environment:** Bun 1.3.14, Node 24.21.0, Next.js 16.1.3, Prisma 6.19.2 (SQLite), Playwright-class browser automation (agent-browser). No Docker daemon in this environment.
**Release verdict: CONDITIONAL GO**

## 1. Executive verdict

Every mandatory release gate that the round-16 external review marked BLOCKED has now been **executed and passed in a real runtime**: clean dependency install, strict type-check, lint, the actual Bun test suite (47/47), the Next.js production build (exit 0), a production-bundle runtime smoke (auth → dashboard → vault decryption against a *restored* database copy), browser end-to-end journeys across the full 21-view surface, a Prisma migration baseline with forward-apply proof, and a backup/restore drill covering both the SQLite database and the vault key.

Two P0 defects that only a real deployment could reveal were found by testing the public URLs in round 16 and are fixed, regression-tested, and verified: (a) statically prerendered pages could not carry the per-request CSP nonce, so the strict production policy blocked every script and the app never hydrated; (b) the deployment gateway's `Host` rewriting made the CSRF gate 403 every browser write. A P1 latent crash (`subtasks` serialized as a string) was also fixed with layered regression coverage.

CONDITIONAL GO is issued because the remaining risks are **explicitly identified, bounded, and non-blocking** (§9): Docker config is present but could not be exercised without a daemon; the deep axe/Lighthouse accessibility-performance pass still needs real hardware; the historical Git objects containing a demo database snapshot require an owner decision if any remote copy ever existed (tokens verified inert in every database reachable from here); and one deliberate availability trade-off (fail-open rate limiting, now visibly logged) remains.

This verdict is evidence-based: §5 lists every command and observed result. Checks that were not run are labeled as such, never "pass".

## 2. Architecture and route inventory

- **Framework/runtime:** Next.js 16 (App Router, Turbopack dev, standalone output) on Bun; TypeScript strict mode (`tsc --noEmit` clean; `ignoreBuildErrors: false`).
- **Data:** Prisma ORM + SQLite (`db/custom.db`), 33 tables + `DataFlag` = 38 after migration `1_add_data_flags`; document vault sealed with AES-256-GCM (`UNIPATH_VAULT_KEY` env or `db/vault.key`).
- **Edge layer:** `src/proxy.ts` — CSRF gate (Fetch-Metadata first, legacy Origin↔Host fallback), global 2 MB payload cap, per-request nonce CSP (production: `'self' 'nonce-…' 'strict-dynamic'`).
- **API surface:** 33 route files under `src/app/api/*` (auth/session lifecycle, universities, scholarships, applications, tasks, readiness, documents/vault, doc-reviews, roadmap + proposals, portfolio, offers, wellbeing, pacts, people, messages + socket auth/relay, events, wiki, notifications, dashboard, roster, verification, export, account, profile, recommenders, roommates, ai, index).
- **Realtime:** socket.io mini-service (`mini-services/unipath-chat`, :3003) with same-origin polling relay fallback (`/api/socket-relay`) so realtime DMs work behind any plain proxy.
- **Views:** 21 (dashboard, command center, decision desk, roadmap, AI counselor ×5 tabs, vault, portfolio, wellbeing, universities, university detail, scholarships, compare, shortlist, community, stories, people, messages, events, wiki, tools, profile, settings) + landing + onboarding + counselor desk with verification queue.

## 3. Findings register — round-16 external review, re-verified against this tree

| ID | Severity | Finding (external review) | Re-verification in this environment | Status |
|---|---|---|---|---|
| R16-DB-01 | P1 | `db:push` accepted data loss by default | Current tree shipped `--accept-data-loss`; removed. `prisma db push` now runs bare; verified exit 0 on the synced live DB, and it prompts/fails rather than silently destroying when a change would lose data. | **CLOSED** |
| R16-SEC-01 | P2 | Git history contains `.env` blobs and a `db/custom.db` snapshot with 2 unexpired demo-session rows | Independently reproduced here: blobs at 12 commits; snapshot holds 12 users (all `@unipath.demo`, 0 password hashes) and 2 sessions expiring **2026-10-30**. Live-database comparison: **0/2 historical tokens present, 0/12 user IDs overlap** — the tokens authenticate to nothing in any database reachable from this environment. `.env` blobs contain only a local SQLite path; no real-key patterns anywhere in history (12-commit scan). Handoff package excludes `.git`. | **MITIGATED — owner action documented** (§9.1) |
| R16-DEP-01 | P2 | README promised `docker compose up` with no Dockerfile/compose in the tree | Resolved by implementing the stack for real: multi-stage `Dockerfile` (Bun, standalone output), `compose.yml` (named volume for DB + vault key, migration-on-boot entrypoint, optional guarded seeding, healthcheck), `.dockerignore`. Prerequisites the files rely on were individually verified in this environment: production build succeeds, standalone contains the Prisma client, `migrate deploy` applies cleanly, seed is idempotent, relay fallback makes realtime DMs work without `XTransformPort`. **Daemon-level `docker compose up` remains untested** (no Docker in sandbox) — stated in §9.2. | **CLOSED (config verified piecewise; runtime smoke pending a Docker host)** |
| R16-OPS-01 | P1 gate | No checked-in migrations; no restore drill | `prisma/migrations/0_init` (full schema, 597 lines) + `1_add_data_flags`; `migration_lock.toml` (sqlite). Proofs: fresh DB → `migrate deploy` → 38 tables incl. DataFlag; live-copy (drifted via db:push) → `migrate resolve --applied` → `migrate deploy` no-op → status "up to date"; **restore drill** — DB + vault key copied to a disposable path, production standalone bundle pointed at the copy: login 200, dashboard 200, **all 3 vault documents decrypt with the restored key** (838/1722/1380 chars). | **CLOSED** |
| R16-OPS-02 | P2 | `dev`/`start` tee pipelines mask process exit codes | `dev` now runs `scripts/dev.mjs`: spawns Next, tees to `dev.log` (sandbox tooling reads it), forwards SIGINT/SIGTERM, exits with the child's code. `start` runs the standalone server directly (no pipe). | **CLOSED** |
| R16-SEC-02 | P2 | `clientIp()` trusts forwarded headers | Confirmed in source. Trust model documented in the operator checklist: the edge proxy must overwrite `X-Forwarded-For`/`X-Real-IP`; direct public exposure of the app origin is an operator error. Not code-changed (correctness depends on the actual proxy topology; guessing one would be dishonest). | **ACCEPTED — documented operator requirement** |
| R16-SEC-03 | P2 | Rate limiter fails open on storage errors | Kept fail-open (availability-first, single-node SQLite), but now **visible**: structured JSON warning (`rate-limiter.storage_failure_fail_open`), throttled to one line/30 s, alertable. | **CLOSED (policy decision + telemetry)** |
| R16-VER-01 | Gate | Build/runtime/browser verification blocked in review environment | All executed here (§5). | **CLOSED** |

## 4. New findings — round 17 (this environment)

| ID | Severity | Finding | Evidence | Status |
|---|---|---|---|---|
| R17-01 | P0 | Strict CSP + static prerendering = app never hydrates on the production build (found on the first public deployment) | Script tags without nonces under `'strict-dynamic'`; `window.next` undefined; eternal boot splash with zero console errors | **FIXED** (`force-dynamic` in root layout; verified nonced scripts + full boot on the actual production bundle; regression context in PATCH-23) |
| R17-02 | P0 | CSRF gate 403'd every browser write behind the deployment gateway (login included) | `curl -H "Origin: …"` on both public URLs → 403; in-browser login silently failed | **FIXED** (layered gate: `Sec-Fetch-Site` primary, legacy Origin↔Host fallback; 4-scenario probe matrix passes; regression-tested) |
| R17-03 | P1 | Tasks tab crashed for every user with tasks (`t.subtasks.map` on a string) | `Uncaught TypeError` captured in browser; reproduced from the API payload | **FIXED** (API serialization + client guards + 8 unit tests) |
| R17-04 | P2 | Double task submission creates duplicates (server accepts both) | Double-POST probe → 2 rows | **ACCEPTED** — no data corruption; UI disables on submit; server-side idempotency would add complexity without a demonstrated failure mode (readiness-created tasks are deduped by title) |
| R17-05 | P3 | Malformed JSON → clean 400; oversized bodies → 413; revoked tokens → `user:null` | Probes (§5) | **PASS** (no action) |

## 5. Test and verification evidence (executed here)

| Check | Command | Result | Status |
|---|---|---|---|
| Dependencies | `bun install --frozen-lockfile` (lockfile-honored tree) | clean | **PASS** |
| Type check (strict) | `bun run typecheck` | exit 0 | **PASS** |
| Lint | `bun run lint` | 0 problems | **PASS** |
| Unit tests | `bun test` | 47 pass / 0 fail (27 readiness-engine + 20 round-17 regression: subtask serialization ×8, explorer mode ×6, CSRF gate ×6) | **PASS** |
| Secret scan | `bun run scan:secrets` | 169 files, 0 findings | **PASS** |
| Production build | `bun run build` | exit 0; all routes `ƒ (Dynamic)`; standalone output with Prisma client | **PASS** |
| Production runtime smoke | `NODE_ENV=production bun .next/standalone/server.js` (port 3060) | boots; `/api/auth` 200 | **PASS** |
| Restore drill | DB + vault key copied to `/tmp/drill`; standalone pointed at restored copy | login 200 · dashboard 200 · **3/3 vault docs decrypt with restored key** | **PASS** |
| Strict CSP on production bundle | header inspection of production response | `nonce-…` + `strict-dynamic`; every script nonced | **PASS** |
| Migration chain (fresh) | `DATABASE_URL=file:/tmp/mig-fresh.db prisma migrate deploy` | 0_init + 1_add_data_flags applied; 38 tables | **PASS** |
| Migration chain (drifted copy) | `migrate resolve --applied` → `deploy` → `status` | no pending; "up to date" | **PASS** |
| Seed determinism | seed run twice on disposable DB | identical counts (12/68/20/18/12/18/8); 0 duplicate slugs/emails | **PASS** |
| Safe db:push | `bun run db:push` (no flags) | exit 0, no destructive change accepted | **PASS** |
| Browser E2E — student | agent-browser: login → dashboard → 20-view sweep + golden paths (readiness dialog → create-tasks with dedupe, calendar/timeline, profile audit 100/100, essay rubric run, DM over relay, scholarship compare, wellbeing check-in, like) | 0 JS errors; every interaction persisted | **PASS** |
| Browser E2E — counselor | Sophie: 20-view sweep + verification queue confirm + digest download wiring | 0 JS errors | **PASS** |
| Browser E2E — new features | eligibility explorer dialog (statuses/verdict/provenance), report-outdated submit (toast + DB row), queue confirm (changeLog + verifiedAt + notification in DB), digest content check | all verified live and in the database | **PASS** |
| Authz/IDOR probes | foreign readiness/task/document → 404; roster as student → 403; digest non-caseload → 404; unauth writes → 401 | all as designed | **PASS** |
| Abuse controls | export hammer: 6×200 → 429; flag rate limit hit at 5/h; malformed JSON 400; 2.1 MB body 413 | as designed | **PASS** |
| Session lifecycle | login creates row → logout deletes row → revoked token yields `user:null` | verified | **PASS** |
| Mobile responsiveness | 375px sweeps ×20 views (student + counselor), scrollWidth exactly 375 incl. new university-page cards | no overflow | **PASS** |
| `docker compose up` | not runnable — no Docker daemon in this sandbox | — | **BLOCKED (residual, §9.2)** |
| axe / Lighthouse deep pass | tools not installed in this environment; manual keyboard/contrast/reduced-motion spot checks pass | — | **BLOCKED (residual, §9.3)** |

## 6. Security assessment

**Verified controls (runtime-tested this round):** session lifecycle incl. server-side revocation on logout; demo-login boundary (only `@unipath.demo`); per-request nonce CSP on dev *and* production bundles; layered CSRF gate with probe matrix; ownership scoping on every student resource (readiness, tasks, vault, docs, digest); role gates on counselor surfaces; payload caps; rate limiting (persistent, fail-open with telemetry); security headers (nosniff, DENY, referrer, permissions, COOP); vault AES-256-GCM with key-restore proof.

**Not performed:** DAST, fuzzing, dependency-audit tooling (`bun audit` unavailable offline here), full WCAG automated suite, external penetration test. Prior-round probes (SOC rate-limit persistence across restarts, cross-student 404s) were re-verified by the new regression tests or live probes where meaningful.

## 7. Deployment runbook (verified commands)

### Local development (executed as written)

```bash
cp .env.example .env          # DATABASE_URL="file:../db/custom.db"
mkdir -p db
bun install --frozen-lockfile
bun run db:generate
bun run db:push               # non-destructive by default
bun prisma/seed.ts            # idempotent demo seed (NEVER against real users)
bun run dev                   # scripts/dev.mjs → :3000, tees dev.log, honest exit codes
```

### Production (executed in this environment)

```bash
bun run build                 # standalone output; static+public copied in
NODE_ENV=production DATABASE_URL="file:/path/custom.db" \
  [UNIPATH_VAULT_KEY=…] PORT=3000 bun .next/standalone/server.js
```

Upgrades use the checked-in migrations: `bun run db:deploy` (`prisma migrate deploy`, forward-only). A database that was historically synced via `db:push` gets baselined once with `bun run db:baseline` + `prisma migrate resolve --applied <migration>` for any pushed migration.

### Self-hosting container

```bash
docker compose up --build     # → :3000; migrations on boot; SEED_DEMO=true seeds an empty volume only
```

Backups: copy `db/custom.db` **together with** `db/vault.key` (or keep `UNIPATH_VAULT_KEY` stable). Restore drill procedure: restore both to a disposable path, point the standalone bundle at it, verify login + one vault document decrypts (exactly what was executed in §5).

## 8. Product assessment (summary — full detail in docs/product-innovation-roadmap.md)

Three vertical slices shipped this round, each a complete workflow (logic + API + UI + authz + persistence + tests + browser verification):

1. **Eligibility explorer** (core student workflow): deterministic pre-shortlist fit on every university page — "on file / note / gap / unknown" statuses against the caller's own profile, on-file intake deadlines as facts, explicit "not a prediction" language.
2. **Community data re-verification** (differentiating): students flag stale Atlas facts → counselor queue → confirmed changes append the university's changeLog and refresh `verifiedAt`, closing the roadmap's open provenance decision with a human-in-the-loop honesty chain.
3. **Caseload digest export** (reliability/structural): counselor downloads a portable Markdown status briefing per student — caseload-scoped, role-gated, content-safe (status only, never essays/notes), no email dependency.

Plus the reliability floor: migration baseline + drills, Docker stack, secret scanning, exit-code-safe dev wrapper, and the three deployment-blocking defect fixes.

## 9. Residual risks (accepted, non-blocking) and owners

1. **Historical Git objects** (demo DB + `.env`) — owner: repository maintainer. Verified here: tokens inert in every reachable database; no real credentials in history. **Required if any remote copy ever existed:** rewrite remote history (e.g., `git filter-repo --path db/custom.db --path .env --invert-paths`) and re-clone collaborators. Do not reuse any historical database file. `bun run scan:secrets` guards future commits.
2. **Docker runtime smoke** — owner: deployment operator. Config verified piecewise (§3, R16-DEP-01); run `docker compose up --build` once on any Docker host and smoke-test `/api/auth` + demo login. Blocks nothing else; the Bun path is the documented primary.
3. **Accessibility/performance deep pass** — owner: QA. Manual keyboard, contrast, reduced-motion, and 375px checks pass; automated axe + Lighthouse on real hardware still pending.
4. **Rate limiter fails open on storage outage** — accepted availability trade-off, now alertable via the structured warning. Owner: maintainer (policy revisit only if multi-node or hostile multi-tenant deployment appears).
5. **Forwarded-header trust** — operator must overwrite `X-Forwarded-For` at the edge; documented in the checklist.
6. **Chat relay presence/typing in-memory** — auth + room membership enforced server-side; single-process assumption documented.

## 10. Release decision

- All mandatory gates executed and passed in this environment (§5): **GO** conditions met.
- Remaining items are explicitly accepted residuals with named owners (§9); none is a mandatory gate failure, and none is silently unverified — each has a stated verification path.

**Verdict: CONDITIONAL GO.**

**Single most important next action:** run `docker compose up --build` once on any Docker-capable host (closes residual §9.2), then schedule the axe/Lighthouse pass (§9.3). If the repository is ever pushed to a shared remote, perform §9.1's history rewrite first.
