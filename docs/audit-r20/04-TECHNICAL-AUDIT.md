# Round 20 — Technical Audit Report

Scope: 33 API routes, session/validate/rate-limit/email libs, Prisma schema (37 models), proxy, next.config, seed + boot hook, Docker stack, plus a 16-request safe probe battery and a live verification battery after remediation. Full findings with file:line live in `02-ISSUE-REGISTER.md` and `PATCHLOG.md` (PATCH-27). This file is the cross-cutting assessment.

## Security

- **Authentication:** cookie sessions, 256-bit CSPRNG tokens, HttpOnly+SameSite=Lax(+Secure in prod), 30-day TTL, logout revocation; **now SHA-256-hashed at rest** (AUD-02 closed — a DB-file read no longer yields replayable sessions; verified live: column list has `tokenHash`, login/roster/logout re-probed).
- **Authorization:** ownership discipline is uniform — every by-id mutation does findUnique → owner-equality → 404 (never 403/500, no existence leak); lists scope at the query level; roster/verification/moderation are role-gated. **No IDOR found** across 33 routes (AUD sweep).
- **CSRF:** two layers (Sec-Fetch-Site forbidden-header layer + legacy Origin↔Host for no-metadata clients). Re-probed matrix this round: cross-site → 403; same-origin-without-cookies → 401 (correct ordering: auth before body work); evil-origin-no-metadata → 403; survives Host-rewriting public gateways (verified on both public URLs).
- **Input validation:** `readBody` everywhere (no raw `req.json()` found), per-route caps + 2MB global ceiling (413 probed), `requiredId` now on every mutating by-id route (posts closed this round), `dateOr400` on every date field (6 sites closed). Remaining: per-route schema validation is convention-based (see Engineering).
- **XSS:** only accepted SEC-14 occurrence of `dangerouslySetInnerHTML` (chart theme config, non-user); export HTML escaped; no user-content injection surface found.
- **Abuse controls:** SQLite-persisted rate limiter (visible fail-open telemetry); AI 40/h, posts/DMs/comments 30/min, signup, export, events, verification covered; **pacts + wellbeing-share added this round** (AUD-03). Password hashing scrypt with dummy-work on unknown users (enumeration-safe, verified R18/R19, re-verified in code).
- **Secrets:** none hardcoded (scan script green on 189 files); `.env*` gitignored; reset/verify links hash-stored single-use (SEC-005); residual: no-provider email mode logs links to console (documented, accepted).

## Privacy & legal readiness

GDPR export (verified contents), correction via profile editing, deletion (typed-DELETE, cascade confirmed), retention = life of account + sessions. Third-party AI processing exists (the model adapter) — provider policy disclosure belongs in the privacy docs (roadmap E3); minors: the platform is aimed at secondary-school applicants — age-appropriate design review is flagged as requiring qualified legal input (not asserted compliant). No analytics/tracking; no cookies beyond session.

## Performance (measured, sandbox caveats)

- Local dev cold compile of `/` ≈ 7.2s (Turbopack, first hit only); subsequent renders ~270ms server time.
- Production homepage TTFB ~300–500ms from this sandbox; HTML ~1.5KB shell with 15 nonced chunks.
- Bundle: no single-chunk audit performed this round (tooling constraint — Lighthouse not run; **recorded as not tested** rather than estimated).
- DB: demo-scale queries fast; the AUD-05 index additions are preventive for growth (SQLite full-scans on tasks/notifications/messages were the hot paths).
- Known perf risk recorded: portfolio/wiki editor textareas unvirtualized at large document sizes.

## Reliability & ops

- Boot self-provisioning + data-loss tripwire (PATCH-26) **verified live on production this round** (demo door first-try 200).
- Single-process dev fragility: two environment-level outages this session (middleware conflict = code-fixed; relay deps = ops-fixed + documented as mandatory service in README/Docker).
- Health: no dedicated `/api/health` endpoint yet (roadmap E1); liveness currently observable via `/api/universities` 200.
- Backups: SQLite file + `.unipath-seeded` tripwire; restore procedure documented in PRODUCTION_READINESS; no automated backup scheduler (self-host scope).

## Accessibility

- Keyboard: logical tab order, visible focus (2px ring, verified computed + screenshot), Enter activation.
- Semantics: nav/main/sectionheader/headings hierarchy present; Radix primitives for dialogs/dropdowns/tabs (a11y-clean console since R3's Radix fixes).
- WCAG 2.2 AA: **automated full scan not run this round** (recorded as not tested; prior rounds' console-quiet + manual checks are the current evidence base). Contrast spot-checks in both themes legible; reduced-motion class exists.
- Plain language: wiki carries "community-reviewed · flag anything outdated" framing; AI outputs carry provenance lines.

## Engineering quality

- Strengths kept: uniform ownership pattern; honest-ops culture (structured reject logs, tripwire, secret-scan); layered deploy-resilient security; docs-as-handover (worklog/PATCHLOG/QA_MATRIX/execution-log all current through R20).
- Debt (documented, prioritized in roadmap F): `as any` body convention → per-route schemas; route boilerplate repetition (a `withAuth()` wrapper would have structurally prevented AUD-01/SEC-003 classes); JSON-string columns with ad-hoc parsers (tasks extracted a module; others haven't); money-as-Float (int-cents migration planned).
- Tests: **59 passing** (was 52) — this round added `tests/regression-r20.test.ts` pinning parseDateField/requiredId contracts + hashing determinism. Route-level behavior additionally probed live (curl battery in issue register).

## Open-source readiness

AGPL-3.0 + CONTRIBUTING + SECURITY.md + CoC + README quickstart verified against the actual code (demo credentials, self-provisioning env flags, relay service). `docker compose up` path exists (R17) with entrypoint aligned to PATCH-26. Optional AI keys: adapter falls back to deterministic heuristic twins — self-hosting without any paid service works. Dependency licenses compatible; no telemetry.
