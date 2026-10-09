# UniPath — Engineering Execution Log

Round-by-round record of what was actually executed, observed, and changed. Historical audit narratives live in `docs/AUDIT_REPORT.md` (rounds 1–15) and `docs/production-readiness-audit.md` (rounds 16–17 verdicts); this file tracks the work itself.

---

## Round 17 — 2026-10-09 — external-audit remediation + product features

### Input
- External offline review of snapshot `7c46719` delivered as `UniPath-reviewed-source.zip` with verdict NO-GO (8 findings: R16-DB-01, R16-SEC-01, R16-DEP-01, R16-OPS-01/02, R16-SEC-02/03, R16-VER-01).
- Round 16 (same day, this environment) had already fixed two deployment P0s + one P1 found by testing the public URLs (PATCH-23/24/25, SEC-19/20).

### Baseline (before changes)
- lint clean · tsc strict exit 0 · bun test 27/27 · dev :3000 → 200 · relay :3003 alive · standalone `output` already configured.
- Repository inspection: `.env` + `db/custom.db` blobs confirmed in git history (12 commits); historical snapshot = 12 demo users (0 password hashes), 2 sessions expiring 2026-10-30; **0/2 tokens and 0/12 user IDs present in the current DB** → historical tokens authenticate to nothing here. No real-key patterns in any historical `.env` (only a local SQLite path).

### Iteration 1 — ops remediation (external findings)
- `package.json`: `db:push` without `--accept-data-loss`; added `test`, `typecheck`, `scan:secrets`, `db:deploy`, `db:baseline`; `start` without tee.
- `scripts/dev.mjs` — dev wrapper preserving `dev.log` while propagating child exit codes and signals (R16-OPS-02). Verified: boots, tees, 200.
- `.env.example` adopted; `.gitignore` now tracks `.env.example` via `!.env.example`; `git check-ignore` verified for `.env`, `db/custom.db`, `db/vault.key`.
- `scripts/secret-scan.mjs` + `scan:secrets` — 12 credential-pattern families over git-tracked files; 169 files, 0 findings.
- **Migrations** (R16-OPS-01): `0_init` (597-line baseline) + `migration_lock.toml`; later `1_add_data_flags`. Proofs: fresh-DB deploy → 38 tables; drifted live-copy → resolve + deploy → "up to date"; seed determinism (2 runs, identical counts, 0 dupes); bare `db:push` exit 0.
- **Restore drill**: standalone bundle + restored DB/key copy → login 200, dashboard 200, 3/3 vault docs decrypt (838/1722/1380 chars). Strict CSP + nonced scripts verified on the production bundle itself.
- **Docker** (R16-DEP-01): `Dockerfile` (3-stage Bun, standalone, prisma CLI for `migrate deploy`), `docker/entrypoint.sh` (volume-symlinked db dir incl. vault key, migrations on boot, guarded seed skip when users exist), `compose.yml` (named volume, healthcheck), `.dockerignore`. Piecewise verification only — no daemon in sandbox (documented residual).
- `src/lib/rate-limit.ts`: fail-open kept, now emits throttled structured `storage_failure_fail_open` warnings (R16-SEC-03).
- README rewritten: Docker + Bun quickstarts, database-safety contract, doc links.
- Security probes re-run live: IDOR battery (foreign app/task/doc → 404; roster/digest authz → 403/404), unauth writes 401, malformed JSON 400, 2.1 MB body 413, export limiter 6×200→429, session revocation on logout + revoked token → `user:null`.

### Iteration 2 — product features (vertical slices)
- **Eligibility explorer** — `src/lib/readiness.ts` (`mode: "explorer"`: on-file deadline facts, tracker checks self-skip, pre-shortlist verdict), `/api/readiness?universityId=`, university-detail card + dialog in the established readiness grammar. Browser-verified at MIT (statuses, verdict, provenance) as Amara; 6 engine tests.
- **Community re-verification** — `DataFlag` model (PRISMA_REV 14, non-destructive db:push + migration), `/api/verification` (POST flag w/ field allowlist, 20–600 char rule, dupe 409, 5/h limiter; GET queue counselor-only; PUT resolve → changeLog append + verifiedAt refresh + reporter notification, transactional; dismiss), university-page "Report outdated info", desk verification queue card. End-to-end verified in browser + DB (verifiedAt refreshed, changeLog entry, flag resolved, notification row).
- **Caseload digest export** — `GET /api/roster?digest=<studentId>` (caseload-scoped 404, student 403), per-student Digest button. Verified: markdown headers, filename, live data; authz probes.

### Iteration 3 — regression tests
- `src/lib/task-serialize.ts` extracted from the tasks route for testability.
- `tests/regression-r17.test.ts` — 20 tests: subtask serialization ×8 (the TasksBoard-crash regression), explorer honesty contract ×6, CSRF gate matrix ×6 (same-origin pass, cross-site 403, legacy fallback 403/pass, non-browser pass, per-request nonce freshness).
- Suite: **47 pass / 0 fail** (from 27).

### Environment limitations encountered
- Dev server must be restarted after `prisma generate` with new models (documented gotcha) — hit once, fixed by restart.
- No Docker daemon → compose smoke BLOCKED (residual).
- The 5/hour flag limiter consumed later validation probes (429) — itself evidence the abuse control works.

### Final state
- Gates: lint 0 problems · tsc strict 0 · **47/47 tests** · secret-scan 0 findings · production build exit 0 · restore drill PASS · browser walks 0 JS errors (student + counselor) · 375px ×20 views no overflow.
- Committed: `8f92f9e` (all round-17 work).
- Verdict: **CONDITIONAL GO** — see `docs/production-readiness-audit.md` §9/§10 for accepted residuals (Docker smoke, axe/Lighthouse, git-history owner action, fail-open limiter, XFF trust, relay presence).

### Next actions
1. `docker compose up --build` smoke on a Docker host (closes §9.2).
2. axe + Lighthouse pass on real hardware (closes §9.3).
3. If ever pushed to a shared remote: history rewrite per §9.1 before/with the push.

## Round 19 — 2026-10-09 — deployed-URL verification round (redeployed URL A, mirror, local)

### Input
- User redeployed the production URL and requested the full deployed-version QA suite (URL A + preview mirror) plus local verification.

### Baseline
- lint 0 · tsc strict 0 · 47/47 tests · relay up · local 200. Worklog R17/R18 state read; R18 fixes confirmed in-tree (commit `0033ad7`).

### Executed
1. HTTP probes: URL A serves the R18 tree in production (nonce-CSP + **HSTS**, `/reset` live); mirror B unresponsive at TLS-connect-but-no-response level.
2. **Incident:** local dev server found wedged (92% CPU, 1.25 GB RSS, accepting-never-answering) — the mirror proxies to it, hence its outage. `kill -9` + clean restart recovered everything; both URLs green after. Dev-runtime fragility documented; standalone/Docker remains the supported serving path.
3. **P0 on URL A:** database empty (platform deploy has no seed step) → every demo door 404, Atlas empty. Signup path fully verified instead (account → 4-step onboarding → dashboard → delete account via confirm-gated `DELETE /api/account`; login then 401).
4. **PATCH-26:** seed dataset → importable module (`src/lib/seed.ts`), boot hook (`src/instrumentation.ts`), lazy demo-door provisioning fallback in `/api/auth` (503 while provisioning, operator hint on 404), `db/.unipath-seeded` data-loss tripwire wired into runtime + Docker entrypoint, README contract section.
5. **Data-loss incident:** `db/custom.db` discovered empty immediately before the first boot-seed (rows' createdAt proves full re-provision at 20:53). Cause undetermined — no repo code path can empty the DB; suspected external deploy-pipeline side effect. Loss bounded to QA-probe drift (readiness tasks/DM/like/check-in artifacts from earlier rounds); all 12 demo personas + datasets regenerated idempotently; vault key unrotated (4/4 docs decrypt). Motivated the tripwire above.
6. Local browser golden-path sweep (11 flows, zero console errors) + 375px ×7; mirror B public-gateway suite (hydration, login, writes, relay, cross-URL persistence); API negative battery (SEC-001/003, CSRF, unauth, IDOR, malformed, payload cap).

### Verification
- 52/52 tests (9 new gate tests) · lint 0 · tsc strict 0 · fresh-DB provisioning E2E ×2 · marker E2E · negative battery green · vault decrypt 4/4.

### Residuals / next
- **Redeploy URL A** to carry PATCH-23/24/25/26 (demo doors self-provision on first boot after redeploy).
- Dev-wedge root cause unknown (Turbopack dev); watch for recurrence, prefer production serving for any long-lived public URL.
