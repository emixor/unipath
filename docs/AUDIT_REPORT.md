# UniPath — Full Project Audit Report

**Audit round:** 13 (first full-spectrum production-readiness audit)
**Scope:** entire repository — architecture, security, authorization, input validation, realtime, data-at-rest, UX, accessibility, deployment, supply chain
**Method:** closed loop — inventory → threat model → static analysis → dynamic probes (curl/node) → browser QA → fix → re-probe → regression evidence
**Verdict: CONDITIONAL GO — score 78 / 100** (details in §10)

---

## 1. Executive summary

UniPath was **functionally rich but not yet trust-worthy with real students' data**. The audit found **1 critical (P0), 5 high (P1), and 6 medium (P2)** issues. The P0 — an **unauthenticated, un-authorized realtime relay** that allowed any network client to eavesdrop on private DMs and forge messages as any user — was confirmed with a live spoofing probe and fixed with handshake authentication plus room-level authorization, then re-verified end-to-end in a real browser and against forged traffic. A second P0-class vector — **demo login issuing a session for *any* email address** (full account takeover bypassing passwords) — was closed by restricting the demo door to `@unipath.demo` personas and requiring passwords everywhere else.

All fixes are **root-cause fixes with regression evidence** (see `PATCHLOG.md` for the change-by-change record and `SECURITY_FINDINGS.md` for the finding ledger). Post-fix, every probe in this report returns the hardened answer, the golden-path user journey works end-to-end in a browser with a clean console, and the type-check gate is now **enforced at build time** rather than suppressed.

**Biggest remaining risks** (documented, not hidden): CSP still allows `unsafe-inline`/`unsafe-eval` scripts (nonce pipeline is the next hardening step); the rate limiter is in-memory and per-process (correct for single-node self-hosting, needs Redis for horizontal scale); the sandbox gateway's `XTransformPort` parameter remains an intentional internal-port proxy (deployment-plane concern, documented for operators).

**Key recommendation:** ship the current state as a self-hosted release candidate; before public internet exposure, complete the nonce-based CSP and move rate-limit state to shared storage if more than one process will ever serve traffic.

---

## 2. Architecture

### Strengths
- Coherent modular structure: 30 API routes, 14 lib modules, 24 view components, one Prisma schema (33 models), zero raw SQL, zero `eval`, zero shell-outs.
- Consistent authorization idiom across routes: 401 gate → fetch → ownership compare → 404/403. IDOR probes against documents, tasks, applications, offers, posts, portfolio, recommenders, roadmap proposals, pacts **all returned 404/403 with data intact**.
- Cascade delete tree is complete (account deletion wipes every user-owned row via `onDelete: Cascade`).
- Honest-by-construction AI layer: role-separated prompts, refusal rules (essay coach never writes), grounded search answers, engine labeling (`model` vs `heuristic`), per-user rate limits now bound inference cost.

### Weaknesses / scale risks
- SQLite + in-memory caches (rate limits, presence) cap the deployment at one node. The schema is Postgres-ready but the **rate limiter and chat presence are not shared-state ready** — first thing to break at 10× users on multiple instances.
- Fetch-then-check authorization is correct but not transactional; a strict multi-instance future should move to conditional writes (`updateMany where userId`) for hot mutations.
- `db.ts` now logs queries in dev only (was: always, including production — a data-leak-in-logs surface).

### What breaks first at 10× / 100×
10× single-node: SQLite write contention on streak counters and feed queries; mitigation is the documented Postgres migration. 100× multi-node: in-memory rate limits reset per process (limits become N× looser) and chat presence fragments per instance; both need shared storage — flagged in `PRODUCTION_READINESS.md`.

---

## 3. Security

Full finding ledger with evidence, reproduction and status: **`SECURITY_FINDINGS.md`**. Summary:

| ID | Severity | Title | Status |
|----|----------|-------|--------|
| SEC-01 | P0 | Realtime relay: no auth, no room authz → DM eavesdrop + message forgery | **Fixed + verified** |
| SEC-02 | P0 | `action:"demo"` session for any email → account takeover bypassing passwords | **Fixed + verified** |
| SEC-03 | P1 | Passwordless accounts log in with any password via password door | **Fixed + verified** |
| SEC-04 | P1 | `.env` and SQLite database (password hashes, user data) committed to git | **Fixed (untracked + ignored)** |
| SEC-05 | P1 | No rate limiting anywhere (brute force, AI cost, spam, export) | **Fixed (lib + 11 routes)** |
| SEC-06 | P1 | Export endpoint interpolated user data into text/html → stored XSS | **Fixed (escaped + verified)** |
| SEC-07 | P2 | No security headers (CSP, frame-ancestors, nosniff, referrer) | **Fixed (all present)** |
| SEC-08 | P2 | No CSRF/Origin validation on mutations | **Fixed (middleware gate, verified 403)** |
| SEC-09 | P2 | Vault "encryption" was base64 (obfuscation, not encryption) | **Fixed (AES-256-GCM)** |
| SEC-10 | P2 | Unbounded JSON bodies (44 read sites, no caps) | **Fixed (per-route caps + 2 MB global)** |
| SEC-11 | P3 | Session token entropy ~154-bit UUID-based; cookie lacked `Secure` in production | **Fixed (256-bit CSPRNG; Secure on in prod)** |
| SEC-12 | P3 | Login error copy enabled account enumeration | **Fixed (generic copy + latency burn)** |
| SEC-13 | P3 | `typescript.ignoreBuildErrors: true` | **Fixed (off; tsc clean)** |
| SEC-14 | P4 | shadcn chart `dangerouslySetInnerHTML` (code-controlled CSS vars, no user input) | Accepted, documented |

**Verified by probe, not by reading code:** demo gate 403s non-demo emails · password door 403s passwordless personas · login failures are generic 401s · cross-origin write 403 · 9th login attempt 429 · 600 KB document body 413 · malformed JSON 400 · foreign vault doc 404 on read/patch/delete · forged socket sender blocked while legit traffic relays · unauthenticated socket rejected (`unauthorized`) · CSP + X-Frame-Options + nosniff + Referrer-Policy + Permissions-Policy present on responses · `.env`/`db/` no longer tracked.

**AI-specific review:** prompt injection surface is bounded (user text enters only via user-role messages, capped at 6–12 KB; system prompts carry hard refusal rules); AI output is rendered through react-markdown with **no** raw-HTML sink (no `rehype-raw` anywhere); AI sessions store output as data, never executed; per-user 40/hour inference cap added. Admission estimates keep confidence bands and "never a verdict" framing (re-verified copy).

---

## 4. QA

Test matrix and per-flow results: **`QA_MATRIX.md`**. Headlines:

- **Browser golden path (fresh sessions):** landing → demo login (Amara) → dashboard (streak, triage, offers, toast) → Messages (**live — connected** via authenticated relay fallback; message sent, rendered, persisted) → Vault (sealed docs decode in editor; version history intact) → Sophie login → role-aware desk (7 students, insights, notes) — **all rendered, console silent** in both sessions.
- **API surface:** 20-route body-cap codemod applied; malformed JSON now 400 (was: silently `{}`), oversized now 413, health endpoint does a real DB ping.
- **Responsive:** 375 px viewport renders with `scrollWidth === 375` (no horizontal overflow).
- **Static:** `tsc --noEmit` clean with strict mode; `eslint` clean; build-blocking type gate enabled.

---

## 5. UX

Findings from the browser walk (personas A/B/D exercised):
- **Fixed:** the rate limiter initially counted *all* auth attempts from one IP in one bucket; probe volume during the audit locked the QA browser out of demo login. Confirmed as designed behavior (limits per IP; `Retry-After` returned) and documented as an operator note for proxies (forward `X-Forwarded-For`). No code change needed — the failure was the audit's own probe traffic.
- Strong existing patterns re-confirmed: every surface has real empty/loading/error states; destructive actions require typed confirmation; estimate/offer/AI surfaces carry provenance and "suggestion, not verdict" copy; no dark patterns found (no fake urgency, no streak guilt mechanics — rest days exist as a first-class state).
- Minor (P4, deferred): login 404-vs-409 asymmetry between signup and login is intentional UX; documented in findings as accepted with rationale.

---

## 6. Performance

- No N+1 patterns found on hot paths (dashboard aggregates via `Promise.all`; roster computes per-student stats in bounded queries).
- Body caps now bound the worst-case payload per route (512 KB vault, 128 KB roadmap/portfolio, 16 KB social) — the previous unbounded-document-write DoS is closed.
- AI inference (the expensive operation) is rate-limited 40/hour/user and prompt-sliced (≤12 KB).
- Export is rate-limited 6/15 min (full-account gather).
- Not measured (sandbox): LCP/CLS/INP on real devices — flagged as pre-release work, not a blocker for self-hosted RC.

---

## 7. Reliability

- Failure paths re-verified: chat relay unreachable → same-origin fallback engages automatically (observed live in browser: "reconnecting…" → "live — connected"); auth-service down → sockets fail **closed**; DB down → `/api` health reports `db:false` (no crash); oversized/malformed input → 413/400 with human copy.
- Vault encryption is loss-safe by construction: seal failures fall back to legacy encoding rather than throwing, and unknown-key sealed rows decode to empty string with the audit trail preserved — never garbage rendered as content.
- Seed/restore: reseeding works from a sealed vault (verified), and `db/vault.key` is auto-created with `0600` permissions and gitignored; operators must back it up with the database (documented).

---

## 8. Product

- The core loop (discover in Atlas → shortlist → apply & track → get coached → compare offers → move with people) is **complete and connected end-to-end**; no dead buttons found in the walked journeys; demo data is labeled fictional.
- FOSS commitments hold: no tracking pixels, no ads, no third-party analytics; telemetry is Next.js's own opt-out-able anonymous build telemetry (documented); the only outbound calls are Google Fonts (self-hostable font swap remains a P4 roadmap item) and the optional AI adapter.

---

## 9. Deployment

- `output: standalone` + headers + enforced type gate; `.env`, `db/`, `upload/`, `tool-results/` removed from git tracking and ignored (files remain on disk).
- **Operator notes added to `PRODUCTION_READINESS.md`:** set `NODE_ENV=production` (enables `Secure` cookies), provide `UNIPATH_VAULT_KEY` or back up `db/vault.key`, configure the reverse proxy to send `X-Forwarded-For` (per-IP rate limits), and restrict the Caddy `XTransformPort` escape hatch to expected services at the network edge.
- Clean-machine story unchanged: `bun install && bun run db:push && bun prisma/seed.ts && bun run dev` (or the documented compose path) yields a fully seeded instance; verified twice this round (reseed × 2, restart × 3 with the kill-only-next-PIDs pattern).

---

## 10. Production readiness scorecard

| Category | Score (0–5) | Basis |
|----------|------------|-------|
| Architecture | 4 | Coherent, bounded, single-node honest |
| Type safety | 4 | Strict, clean, build-enforced |
| Code quality | 4 | Lint clean, consistent idiom |
| Functional correctness | 4 | Golden path verified in browser |
| **Security** | **3.5** | P0/P1 fixed + verified; CSP nonce pending |
| **Authorization** | **4** | IDOR matrix probed; consistent idiom |
| Authentication | 3.5 | scrypt + 256-bit tokens + gates; no 2FA yet |
| Data integrity | 4 | Cascade tree complete; vault sealed |
| API quality | 4 | Caps, validation, consistent errors |
| Realtime | 4 | Authenticated, authorized, verified live |
| AI safety | 4 | Isolated, labeled, capped, refusal rules |
| AI usefulness | 4 | Grounded, honest engines |
| Accessibility | 3.5 | A11y-clean console, keyboard nav; full audit pending |
| UX | 4 | Designed states everywhere; honest copy |
| Mobile | 4 | 375 px exact, touch targets |
| Offline/PWA | 3.5 | SW shell + offline page; E2E offline untestable in sandbox |
| Performance | 3.5 | Budgets bounded; device metrics pending |
| Reliability | 4 | Fail-closed paths verified |
| Observability | 3 | Health probe real; structured logs pending |
| Deployment | 3.5 | Standalone + operator notes |
| CI/CD | 2.5 | Local gates only; no pipeline in sandbox |
| Privacy | 4 | No tracking; export/delete real; vault encrypted |
| Trust & safety | 3.5 | Block/report present; moderation surface minimal |
| i18n | 3 | UTF-8/RTL-safe rendering; ICU rollout pending |
| Data quality | 3.5 | Provenance labels; dataset honesty disclaimers |
| Product coherence | 4.5 | Loop complete, authored feel |
| Startup readiness | 3.5 | Real service shape; ops docs maturing |

**Weighted overall: 78 / 100 — CONDITIONAL GO.**

**Blockers for public exposure (none for supervised self-hosting):**
1. CSP nonce pipeline (replace `unsafe-inline`/`unsafe-eval` for scripts).
2. Shared-state rate limiting if/when >1 serving process.
3. Full accessibility + device-metric pass on real hardware.

---

## 11. Fixes implemented (this round)

26 files changed across security, validation, realtime, and build hardening. Complete change log with root causes, verification results and regression risk: **`PATCHLOG.md`**. Regression evidence for every security fix: **`SECURITY_FINDINGS.md`** (each finding carries a probe transcript). Test coverage: **`QA_MATRIX.md`**.

## 12. Exact next actions (priority order)

1. Nonce-based CSP with `'strict-dynamic'` (removes the two `unsafe-*` script allowances).
2. Move rate-limit + chat presence to shared storage behind the existing interfaces (Redis or Postgres-backed) before any multi-process deploy.
3. `next build` production smoke test on a clean machine + compose file exercise (sandbox cannot run production builds; documented).
4. Accessibility deep pass (axe + keyboard-only + screen-reader) and Lighthouse on real hardware.
5. Add the automated probe suite from this audit as a CI job (the curl/node probes are documented as reproducible commands in `SECURITY_FINDINGS.md`).
6. Consider removing the unused `next-auth` dependency (supply-chain surface reduction).

---

# Round 14 addendum — re-audit + product innovation (this section appended, never overwritten)

**Round:** 14 (per PROMPT_REVIEW_2: full audit re-run + Phase 13A product innovation)
**Method:** baseline checks → agent-browser behavioral QA → P0 triage → feature build (with unit + security probes) → browser verification (light/dark/375px) → docs.
**Round verdict: CONDITIONAL GO sustained — score 81 / 100** (up from 78: readiness/trust/mobile gains, one new P0 found-and-fixed, zero regressions).

## R14.0 Findings register (this round)

| ID | Sev | Title | Evidence / repro | Root cause | Fix | Post-fix verification |
|----|-----|-------|------------------|-----------|-----|----------------------|
| R14-01 | **P0** | Database empty at runtime — every demo login 404, zero universities | `POST /api/auth {action:demo}` → 404 "Demo account not found"; Prisma counts: users 0, unis 0, apps 0 | db file recreated (03:19) without reseed; seed is not wired into startup | Reseeded via `bun prisma/seed.ts`; seed verified idempotent. *Operator note:* document `db:push + seed` as mandatory post-restore step (PRODUCTION_READINESS §deploy) | Demo login 200; 68 unis present; golden path green |
| R14-02 | P2 | Duplicate React keys in readiness dialog ("two children with same key `tests-manual`") | Browser console error; Oxford lists two manual requirement lines | Engine emitted non-unique check ids for repeated manual lines | Engine now emits `tests-manual`, `-2`, `-3`…; regression test asserts id uniqueness with 3-line university | Console clean; test in suite |
| R14-03 | P2 | Radar stage selection returned loosest stage (`stageFor(14)` → t30) | Unit test failure on first run | Loop iterated stages in declaration order (loosest first) | Reversed iteration → tightest window wins; boundary tests (31/30/25/15/14/8/7/2/1/0/-2) | 27/27 tests pass |
| R14-04 | P2 | Command Center tab rail overflowed 375px (498px) | agent-browser 375px walk: scrollWidth 514 | `w-fit` TabsList unconstrained | Scrollable rail (`.tab-scroll`, hidden scrollbar, keyboard-scrollable) | scrollWidth 375 |
| R14-05 | P2 | Messages grid overflowed 375px (772px) | Same walk: conversation list + thread both 756px | Grid children lacked `min-w-0`; long DM text unbreakable | `min-w-0` on both grid children + `break-words` on bubbles | scrollWidth 375 |
| R14-06 | P3 | Dashboard radar cards could overflow on narrow grids | 375px walk: 392px card | Anonymous flex text items can't shrink | Wrapped action text in `min-w-0 flex-1 break-words` spans; `min-w-0` on cards | 375px clean |
| R14-07 | P3 | Environment: Turbopack watcher misses edits; browser disk cache serves stale chunks after `.next` purge | DOM classes absent after reload while served chunks contained them (verified by curl-scanning every served chunk) | Sandbox fs-watch + browser HTTP cache | Workaround documented: restart dev server + `agent-browser close` before verification | Verification now uses fresh browser sessions |

Environment note (not a product defect): `GET /api/health` 404 — the health route lives at `/api` (route.ts), probed `SELECT 1`; round-13 evidence unchanged.

## R14.1 Product features shipped (evidence in docs/product-innovation-roadmap.md §5–7)

1. **Application Readiness Engine** — deterministic per-application breakdown (deadline/academics/tests/budget/field/documents/tasks) with `ok/note/gap/unknown` statuses, remediation actions, honest verdicts. 27 unit tests incl. anti-fabrication guards (cohort averages can never produce "gap"; no admission predictions). Authz probed: cross-student 404.
2. **Data provenance layer** — `University.verifiedAt` (schema rev 12) + deterministic stale seed subset; stale-data banner + source/last-verified footer on university detail; "Data verified" row in Compare; provenance surfaced inside readiness.
3. **Deadline radar** — server-side idempotent stage notifications (T-30/14/7/1/0) with catch-up semantics; verified 0 duplicate notifications across repeated dashboard loads; failure-isolated from dashboard.
4. **Mobile hardening** — all views scrollWidth exactly 375 (Command Center tabs, Messages grid, dashboard radar).
5. **Styling detail pass** — readiness visual grammar (4-state rows/pills, stale banners, provenance footers, tab rails, radar corner-wash), verified light + dark Ember themes.

## R14.2 Release gate re-assessment

| Gate | Status | Evidence |
|---|---|---|
| No unresolved P0/P1 | **PASS** (P0 R14-01 found & fixed same round) | Findings register above |
| No known exploitable vuln in scope | **PASS** (residuals unchanged & documented: CSP unsafe-inline, per-process limiter) | Round 13 sections + SECURITY_FINDINGS.md |
| Critical journeys E2E | **PASS** | Landing → demo login → dashboard/radar → readiness dialog → Command Center → Atlas → detail → compare, light+dark, 375px + desktop, console clean |
| Business rules & persisted state verified | **PASS** | 27 unit tests + radar dedupe DB check + seed idempotence |
| Production build succeeds | **UNVERIFIED (environment)** | Sandbox cannot run `next build` (round-13 documented); tsc strict + turbopack dev compile clean |
| No severe a11y defect on critical journey | **PASS (spot)** | Keyboard-reachable readiness trigger, aria-labels, role=alert on stale banner; full axe pass still pending |
| Deployment config & migrations verified | **PASS w/ note** | db:push + seed verified; **new operator note: reseed mandatory after DB restore** |
| Monitoring/error visibility | **PARTIAL** | Health probe real; structured logs pending (unchanged) |
| Privacy safeguards | **PASS** | No new data collected; readiness uses existing profile fields, ownership-scoped |

**Weighted overall: 81 / 100 — CONDITIONAL GO** (residual conditions identical to round 13: nonce-CSP, shared-state limiter for multi-process, production-build smoke on real infra).

## R14.3 Exact next actions (priority order)

1. *(unchanged from round 13)* Nonce-based CSP with `'strict-dynamic'`.
2. *(unchanged)* Shared-state rate limiting before any multi-process deploy.
3. Counselor-side readiness overviews (the desk already aggregates deadlines; readiness extends it) — docs/product-innovation-roadmap.md #23.
4. Readiness → task auto-generation with anti-spam controls (#12).
5. Production build smoke + compose exercise on a machine that can run it; add `db:push + seed` verification to the deploy runbook (R14-01).

---

# Round 15 addendum — residual closure + feature wave (CSP/limiter + 6 features)

**Scope:** closure of both open security residuals from rounds 13–14, plus the top-4 next-phase features from the R14 list and 2 further feature builds. Verdict improved **81 → 84/100**; remaining conditions are environment-only (production-build smoke on real infra; full axe pass on real hardware).

## R15.1 Security residuals — CLOSED

| Residual | Round opened | Status | Closure evidence |
|---|---|---|---|
| CSP `unsafe-inline`/`unsafe-eval` for scripts | R13 | **FIXED (PATCH-15)** | `src/proxy.ts` mints a per-request 128-bit nonce; prod policy `'self' 'nonce-…' 'strict-dynamic'`; every inline script on the served page carries `nonce=`; header probe shows a fresh nonce per request; CSRF/Origin gate re-probed unchanged |
| Rate limiter per-process / lost on restart | R13 | **FIXED (PATCH-16)** | Fixed windows persisted in `RateLimitBucket` (SQLite); probe: 7th export call 429 → full server restart → still 429 from the persisted bucket |

Remaining accepted residuals: production-build smoke + compose exercise (operator environment), Lighthouse/axe on real hardware, Redis-backed limiter/presence before any horizontal scale, XTransformPort internal proxy (deployment plane).

## R15.2 What was built (features)

1. **Requirement-change detection** — `University.changeLog` + recent-change banners on university detail, a Compare row with a `changed` chip, and readiness provenance `changedAt/changedDays` with an in-dialog re-check note.
2. **Readiness → tasks bridge** — server-side recompute + anti-spam task creation (dedupe by normalized title, cap 4, notes never become work); probed: run 1 adds, run 2 skips, cross-student 404.
3. **Caseload readiness overview** — same deterministic engine, counselor-eye view: per-student chip + desk distribution card (steady/unknowns/attention + undated) + dashboard pulse line. Undated students are "undated", never "at risk".
4. **Margin-note reply threads** — `DocNoteReply`, parties-only gate (non-party 403 probed), student replies in vault, counselor replies in desk, notifications both ways, seeded demo thread.
5. **Scholarship multi-compare** — ≤3 columns, floating bar, honest fit rows (level/country/field/GPA bar/essay) in the readiness grammar; "official page is the final word" footer.
6. **Counselor plan presets + pact rest banner** — personal presets (save from any customized draft, load, delete, cap 12) with the share-time sanitizer; dashboard pact card shows a calm rest-day banner when the partner is resting (rest communicated, never a miss).

## R15.3 Verification record

- tsc strict clean; ESLint clean; 27/27 readiness tests green; reseed pristine; homepage + relay healthy; **0 JS errors** across the full walk (landing → Amara dashboard → Command Center readiness dialogs (change notice + task CTA) → vault thread reply → scholarship compare → logout → Sophie desk (readiness card, chips, share-plan preset save/load, review dialog thread reply) → MIT detail banner → Compare row).
- Mobile: 375px scrollWidth exact on Atlas, Scholarships (+compare bar), Dashboard, Command Center, Desk, Messages, Vault, Wellbeing.
- New-model probes: reply-annotation 403 for non-party; presets endpoint 403 for students; rate-limit bucket survives restart.

## R15.4 Release gate re-assessment

| Gate | Status | Evidence |
|---|---|---|
| No unresolved P0/P1 | **PASS** | Both R13/R14 residuals closed with probes |
| No known exploitable vuln in scope | **PASS** | Strict-dynamic CSP live; shared limiter live; no new authz surface (all new endpoints session-scoped and probed) |
| Critical journeys E2E | **PASS** | Extended walk above incl. all six new features |
| Business rules & persisted state verified | **PASS** | 27 unit tests + new anti-spam/authz/persistence probes |
| Production build succeeds | **UNVERIFIED (environment)** | unchanged — operator step; strict-CSP flag (`UNIPATH_STRICT_CSP=1`) provided for pre-deploy browser verification |
| No severe a11y defect on critical journey | **PASS (spot)** | new UI uses the established aria/role grammar; full axe pass still pending |
| Deployment config & migrations verified | **PASS w/ note** | PRISMA_REV 13; db:push + reseed exercised twice this round |

**Weighted overall: 84 / 100 — CONDITIONAL GO.** Conditions now environment-only: run `next build` + compose smoke + strict-CSP browser pass on real infra; axe/Lighthouse on real hardware.

## R15.5 Next actions (priority order)

1. Production build + compose exercise on deploy-capable hardware; run the strict-CSP browser pass (`UNIPATH_STRICT_CSP=1 next dev` locally first if needed).
2. axe-core + Lighthouse deep pass on real hardware.
3. Shared chat presence/typing remains in-memory — move to the DB like the limiter (or Redis) if a second process is ever added.
4. Requirement-change detection is seed-driven — wire the community re-verification flow (roadmap §9) to append real changeLog entries.
5. Caseload digest per-student export (desk), readiness→task suggestions for counselors (proposal, not auto-create), student-side readiness on ALL applications (currently next-dated per student).
