# UniPath — QA Matrix (Audit Round 13)

Environments, roles, flows, results. Skips are explicit with reasons.

## Environments tested

| Dimension | Values exercised | Notes |
|---|---|---|
| Runtime | Next.js 16.1.1 dev server (port 3000), socket.io mini-service (3003), Bun | production build **not runnable in sandbox** (documented skip) |
| Browser | Chromium (agent-browser), desktop 1280×720 + mobile 375×720 | Firefox/WebKit not available in sandbox (skip) |
| Sessions | Amara (student), Mei (student, cross-user probes), Sophie (counselor), anonymous | fresh browser sessions per persona |
| Network | online only | offline emulation for SW targets not supported by sandbox CDP (documented skip; offline page render-verified in round 7) |

## Role × flow results

| # | Role | Flow | Result | Evidence |
|---|------|------|--------|----------|
| 1 | Anonymous | Landing render, CSP headers present | PASS | screenshot + header capture |
| 2 | Anonymous | Demo gate: `demo` with non-demo email | PASS — 403 | curl probe |
| 3 | Anonymous | Password door on passwordless persona | PASS — 403 with demo-door copy | curl probe |
| 4 | Anonymous | Login (unknown email) generic failure | PASS — 401, no enumeration | curl probe |
| 5 | Anonymous | Login brute force (10 attempts) | PASS — 429 after limit | curl sequence |
| 6 | Anonymous | Unauthenticated socket handshake | PASS — rejected `unauthorized` | node probe |
| 7 | Student (Amara) | Demo login → dashboard (streak/triage/offers/toast) | PASS | browser screenshots |
| 8 | Student | Messages: authenticated relay fallback connects | PASS — `live — connected` | browser |
| 9 | Student | Send DM → rendered live + persisted | PASS | browser + API |
| 10 | Student | Vault: sealed docs decode in editor; 2 versions listed | PASS | browser |
| 11 | Student | Oversized document write (600 KB) | PASS — 413 | curl probe |
| 12 | Student | Malformed JSON body | PASS — 400 | curl probe |
| 13 | Student | Vault creation/mutation after hardening | PASS | browser + curl |
| 14 | Student (Mei) | IDOR: read/PATCH/DELETE Amara's vault doc | PASS — 404 ×3, data intact | curl probes |
| 15 | Student (Mei) | Socket: join foreign DM room | PASS — silently denied | node probe |
| 16 | Student (Mei) | Socket: forge `senderId` as Amara | PASS — not relayed | node probe |
| 17 | Student (Mei) | Socket: legitimate message in own room | PASS — relayed to Amara | node probe |
| 18 | Any | Cross-origin API write (`Origin: evil.example`) | PASS — 403 | curl probe |
| 19 | Any | Same-origin API write | PASS — 200 | curl probe |
| 20 | Counselor (Sophie) | Demo login → role-aware shell + caseload pulse | PASS | browser screenshot |
| 21 | Counselor | Desk: 7 students, insights, actions render | PASS | browser screenshot |
| 22 | Counselor | Console across full walk | PASS — silent | agent-browser console |
| 23 | Operator | `/api` health: real DB ping | PASS — `{ok,db:true}` | curl |
| 24 | Operator | Reseed with sealed vault | PASS — all rows `up1.` | bun probe |
| 25 | Operator | Vault key auto-creation + gitignore | PASS | fs + git ls-files |
| 26 | Ops hygiene | `.env`/`db`/`upload`/`tool-results` untracked | PASS | `git ls-files` |
| 27 | Build | `tsc --noEmit` (strict, app-only include) | PASS — 0 errors | bunx tsc |
| 28 | Build | `eslint .` | PASS — clean | bun run lint |
| 29 | Responsive | 375 px viewport, no horizontal overflow | PASS — scrollWidth 375 | browser eval |
| 30 | Security headers | CSP/XFO/nosniff/Referrer/Permissions on responses | PASS | header capture |

## Explicit skips (with reasons)

| Skip | Reason | Compensating control |
|---|---|---|
| `next build` production smoke test | Sandbox cannot run production builds (platform rule) | type gate enabled; standalone config reviewed; operator checklist in PRODUCTION_READINESS.md |
| Real offline end-to-end (SW fallback navigation) | CDP offline emulation does not propagate to service-worker targets in this Chromium | offline.html render-verified (round 7); SW code conservative, API never cached |
| Firefox/WebKit | Not installed in sandbox | No known engine-specific code paths (no `-webkit-` hacks; standard React 19) |
| Lighthouse/LCP/CLS/INP on real hardware | No real device/network shaping in sandbox | Payload caps added; flagged as pre-release work |
| Screen-reader deep pass | No SR in sandbox | Semantic HTML + Radix primitives + prior a11y fixes (titles/descriptions) in place |

## Regression coverage added this round

Every security fix carries a reproducible probe (commands inline in `SECURITY_FINDINGS.md`). The probe suite is deliberately curl/node-based so it can be lifted into CI verbatim (next action #5 in the audit report).

---

## Round 14 test matrix

| # | Check | Method | Result |
|---|-------|--------|--------|
| R14-1 | Readiness engine unit suite | `bun test tests/readiness.test.ts` | 27 pass / 0 fail (parser, all 4 statuses, anti-fabrication guards, id uniqueness, radar stages) |
| R14-2 | TypeScript strict gate | `bunx tsc --noEmit` | clean |
| R14-3 | ESLint | `bun run lint` | clean |
| R14-4 | Readiness API authz | curl: no-cookie / own-app / bogus-id / cross-student-cookie | 401 / 200 / 404 / **404** |
| R14-5 | Radar notification idempotence | 3× sequential `/api/dashboard` + Prisma groupBy on refs | 4 unique refs, 0 duplicates |
| R14-6 | Radar failure isolation | code path (try/catch around scanDeadlines) | dashboard cannot fail from radar |
| R14-7 | Readiness UI — full status grammar | agent-browser as Amara, Oxford dialog (ok/note/gap/unknown all present) | renders, scrollable, provenance footer |
| R14-8 | Readiness UI — unique keys | console scan on Oxford (2 manual lines) | 0 React key errors |
| R14-9 | Stale banner + provenance footer | Cambridge detail (506d) | role=alert banner + footer w/ date + age |
| R14-10 | Compare "Data verified" row | compare table walk | "168d ago / 477d ago (STALE) / 213d ago" |
| R14-11 | Dashboard readiness radar | agent-browser, desktop + 375px | renders 4 cards w/ gap pills + top actions |
| R14-12 | Mobile 375px — 10-view walk | agent-browser set viewport 375 812 | scrollWidth 375 on every view (post R14-04/05/06 fixes) |
| R14-13 | Dark theme correctness | `.dark` class + screenshots (radar, dialog) | tokens correct, contrast holds |
| R14-14 | Browser console errors | error listener + console capture across 11 views | 0 errors after fixes (1 key-error found pre-fix — regression-tested) |
| R14-15 | Seed idempotence + provenance dates | reseed run, 7 stale entries verified in DB | deterministic; stale subset present |
| R14-16 | Production build | **SKIPPED — sandbox cannot run `next build`** (documented round 13) | unverified in-sandbox; tsc+turbopack clean |
| R14-17 | axe/Lighthouse deep pass | **NOT RUN — no Lighthouse-capable tooling in sandbox** | pending on real hardware (unchanged) |

## Round 15 (residual closure + feature wave)

| # | Check | Method | Result |
|---|---|---|---|
| R15-01 | CSP nonce per request | curl -I (repeat) | fresh `nonce-…` each response; prod policy present in code path (`UNIPATH_STRICT_CSP=1` flag) |
| R15-02 | Inline scripts nonced | DOM eval on served page | all inline scripts carry nonce (1 empty placeholder without — no execution surface) |
| R15-03 | CSRF/Origin gate survives proxy rename | curl probes | cross-origin POST 403; no-origin 401 (auth, not blocked) |
| R15-04 | Rate limit persists across restart | 7× export probe → restart → 3× probe | 429 after restart from persisted bucket |
| R15-05 | Readiness→tasks anti-spam | POST ×2 same app | `{added:2}` then `{added:0, skipped:2}` |
| R15-06 | Readiness→tasks authz | cross-student / unauth | 404 / 401 |
| R15-07 | Change notice in readiness dialog | agent-browser, Waterloo | "⟳ Requirements changed Aug 14, 2026 (56d ago)" |
| R15-08 | Turn-into-tasks CTA | agent-browser | toast "2 tasks added"; button → "Added 2"; tasks linked to application |
| R15-09 | Change banner + footer on uni detail | agent-browser, MIT | banner + "1 recorded change: Sep 15, 2026" |
| R15-10 | Compare recent-changes row | agent-browser | CHANGED chip / older history / "none recorded" per column |
| R15-11 | Desk readiness card + chips | agent-browser (Sophie) | distribution 0/0/7 + undated, 7 chips, attention list w/ top actions |
| R15-12 | Dashboard caseload pulse readiness line | agent-browser (Sophie) | "0 steady · 0 with unknowns · 7 with gaps" |
| R15-13 | Reply thread — student side | agent-browser (Amara, vault) | thread (2) → reply → thread (3), reply visible |
| R15-14 | Reply thread — counselor side | agent-browser (Sophie, desk) | thread (3) visible → reply → thread (4) |
| R15-15 | Reply-annotation authz | API probe (Mei) | 403 |
| R15-16 | Scholarship compare ≤3 | agent-browser | cap toast, bar "3 picked · full", 3-column dialog w/ fit rows |
| R15-17 | Compare fit rows honesty | agent-browser | "Nigeria is eligible" / "bachelor is on their list" / essay row; official-page footer |
| R15-18 | Plan preset save/load/delete UI | agent-browser (Sophie) | save → appears under Your presets → load swaps editor title |
| R15-19 | Presets endpoint authz | API probe (Amara) | 403 |
| R15-20 | Pact rest banner (absent case) | agent-browser (Amara) | no banner on non-rest day; field typed; banner code exercised |
| R15-21 | Mobile 375px sweep (8 views) | agent-browser set viewport | scrollWidth 375 everywhere incl. scholarships w/ compare bar |
| R15-22 | Console errors | in-page error listener, full walk | 0 errors |
| R15-23 | lint / tsc / tests / reseed | bun run lint; tsc --noEmit; bun test; seed | all clean; 27/27; seed idempotent |
| R15-24 | Production build | **SKIPPED — sandbox limitation (unchanged)** | operator step; strict-CSP flag provided |

## Round 16 — deployed-URL testing (production build + public mirror)

| ID | Check | Result |
|----|-------|--------|
| R16-01 | Production URL A: HTTP 200, strict nonce-CSP + all security headers served | PASS (headers) |
| R16-02 | Production URL A: app hydration | **FAIL → SEC-20** (scripts non-`nonce`d under strict CSP; boot splash forever, 0 console errors) — fixed via force-dynamic, redeploy pending |
| R16-03 | Mirror B: landing, demo login, full 21-view walk with error listener | **FAIL → SEC-19** (login 403) → FIXED; walk now 0 JS errors |
| R16-04 | Mirror B: Tasks tab | **FAIL → PATCH-24** (`t.subtasks.map` crash for every user with tasks) — fixed at API + client; re-verified (3 readiness tasks render, zero errors) |
| R16-05 | CSRF gate 4-scenario probe matrix (same-origin/cross-site/no-metadata/legacy-mismatch) | 200 / 403 / 200 / 403 as designed |
| R16-06 | Readiness dialog → Turn into tasks; dedupe on 2nd run ("Added 3" stays) | PASS |
| R16-07 | Subtask toggle round-trip (PATCH → GET → persisted as array) | PASS |
| R16-08 | Command Center Calendar + Timeline tabs render | PASS |
| R16-09 | Profile audit runs (LLM, 100/100 + narrative) | PASS |
| R16-10 | Essay coach rubric run (scores + line-level feedback, refuses rewrite) | PASS |
| R16-11 | Messages: relay "live — connected" on localhost AND public mirror; DM send renders + persists across both access paths | PASS |
| R16-12 | Scholarship compare: 3 picked, dialog honest fit rows | PASS |
| R16-13 | Wellbeing check-in update saves; partner-radar toast; dark Ember theme applies (#15151A) | PASS |
| R16-14 | 375px sweep ×7 key views: scrollWidth exactly 375 | PASS |
| R16-15 | Gates: ESLint clean, tsc strict clean, 27/27 tests | PASS |

## Round 19 — redeployed URL A + mirror + local (full sweep)

| # | Check | Result |
|---|-------|--------|
| R19-01 | URL A headers (redeployed): nonce-CSP, HSTS, nosniff, DENY, Referrer-Policy | PASS (HSTS = R18 SEC-004 confirmed in production) |
| R19-02 | URL A hydration: `window.next` live, 15/15 scripts nonced, no boot splash, zero console errors | PASS (PATCH-23 confirmed in production) |
| R19-03 | URL A demo doors | **FAIL → PATCH-26** — `404 Demo account not found`; root cause: platform deploy has no seed step; self-provisioning fix in-tree, **redeploy required** |
| R19-04 | URL A signup → 4-step onboarding → dashboard (real account on empty DB) | PASS, zero console errors |
| R19-05 | URL A account deletion (`DELETE /api/account` + confirm gate) + login rejected after (401) | PASS |
| R19-06 | Mirror B hydration + headers over public gateway | PASS (39/39 nonced scripts) |
| R19-07 | Mirror B demo login (public HTTPS, gateway-hosted) | PASS |
| R19-08 | Mirror B write ops: like toggle over public origin | PASS (113→112 toggle-off, shared DB) |
| R19-09 | Mirror B relay status + DM sent on localhost visible cross-URL | PASS (`live — connected`) |
| R19-10 | Mirror B Command Center Tasks tab (no crash, real content) | PASS |
| R19-11 | Local golden path: login, subtask toggle round-trip, readiness→tasks (12→15, no dupes), audit LLM, essay coach rubric (6.4/10, refuses rewrite), DM, compare, check-in persist (mood 3→5), like, Ember #15151A | PASS all |
| R19-12 | 375px sweep ×7 views (Dashboard/Command Center/Roadmap/Universities/Scholarships/Community/Messages) | PASS (scrollWidth exactly 375) |
| R19-13 | API negatives: SEC-001 escalation (PATCH+PUT) 400; protected fields 400; enum 400; CSRF matrix 400/403/400/403; SEC-003 `{}` 400 ×8; unauth 401; roster/queue 403; malformed 400; 2.1MB 413 | PASS all |
| R19-14 | Fresh-DB provisioning E2E ×2 (idempotent, no dupes) + marker tripwire E2E | PASS |
| R19-15 | Gates: ESLint clean, tsc strict clean, 52/52 tests | PASS |
| R19-16 | Sandbox dev wedge incident (92% CPU, took mirror B down; kill+restart recovered) | DOCUMENTED — dev-runtime fragility; production path is standalone/Docker |

## Round 20 — Master audit execution (QA_AUDIT_PROMPT.md)

Environments: production URL A (redeployed R19+PATCH-26 build), mirror B (public HTTPS over local dev), local dev. Four agents: URL-A browser, local+mirror browser, competitive research (web), static security audit. Main-session remediation verification. Date 2026-10-12.

| # | Check | Result |
|---|---|---|
| R20-01 | URL A cold load: hydration (`window.next`), 15 nonced scripts, hero + 3 doors, zero console errors | PASS |
| R20-02 | PATCH-26 on production: Amara demo door first-try 200 (no 404/503), full seeded workspace | PASS — self-provisioning live |
| R20-03 | P1 persona (production): signup → 4-step onboarding → live grade conversion → cold-start dashboard → typed-DELETE → 401 | PASS |
| R20-04 | P3 persona: scholarships match % + explained reasons + countdowns | PASS |
| R20-05 | P7 persona: deadline triage banner; subtask toggle round-trip on production (PATCH-24 regression) | PASS |
| R20-06 | Public writes: post create+render, like 112→113, DM render, chip "live — connected" | PASS |
| R20-07 | AI honesty on production: audit 100/100 engine-labeled; essay coach verbatim refusal + provenance | PASS |
| R20-08 | Mobile 375×812 production: scrollWidth===innerWidth (dashboard, atlas) | PASS |
| R20-09 | P2 persona (local): Oxford detail cost rail, compare ×4 no overflow, shortlist persists | PASS |
| R20-10 | P4 persona: India 87% → "≈3.48/4.0 strong band" + 8-system table; @unipath.demo inline rejection | PASS |
| R20-11 | P6 persona: free-text ambiguous question | **FAIL — no ask tool** (gap → roadmap A1/I3) |
| R20-12 | P8 persona: GDPR export contents, typed-DELETE, engine labels, wiki honesty labels, /reset | PASS |
| R20-13 | Adversarial: empty post/AI submit, essay ghostwrite refusal, false-premise deadline | PASS (hedge gap noted R20-18) |
| R20-14 | Adversarial: 3× rapid post | **FAIL (3 dupes) → FIXED (server dedupe, 1 row verified)** |
| R20-15 | Adversarial: mid-DM refresh, cross-tab logout 401, back/forward, deep-link 404, keyboard nav | PARTIAL — gaps R20-13/14/15 logged → roadmap I4 |
| R20-16 | Responsive 375/768/1920 ×3 views (7 checks) + dark Ember legibility | PASS |
| R20-17 | Mirror B write path over public HTTPS (login + like persist) | PASS |
| R20-18 | Security battery (20-d): CSRF matrix, 401 ordering, 413, roster role gate, SEC-001 allowlist, no IDOR in 33 routes | PASS — all R13–R19 fixes verified holding |
| R20-19 | R20 cold-start incident: middleware+proxy conflict (local+mirror down) | **FOUND → FIXED (middleware.ts deleted)** |
| R20-20 | Relay outage: socket-relay 502 → install deps + restart → handshake + "live — connected" | FOUND → FIXED (ops) |
| R20-21 | Remediation battery: posts {} 400 ×2, garbage dates 400 ×3 routes, dedupe 1-row, hashed sessions in DB, login/roster/logout 200 | PASS (post-fix) |
| R20-22 | UI fixes: delete-own-post (confirm gate) + char counter | PASS in browser |
| R20-23 | Onboarding country Select re-test (20-a flake) | PASS — value registers; finding closed as automation flake |
| R20-24 | Gates: lint 0 · tsc strict 0 · 59/59 tests · secret-scan 0 | PASS |
| R20-25 | Console across ~40 pages / 4 environments | PASS — zero errors/warnings everywhere |

## Round R21 — Feature expansion (PATCH-28), four-suggestion-file round
| # | Check | Result |
|---|-------|--------|
| R21-01 | Foundation: additive schema push (Mentorship, SharedLink, Post.kind/universityId, University fee block, Application.feeStatus, User.notifCats) + PRISMA_REV 19→20 + seed single-flight race fixed | PASS |
| R21-02 | AI actions: brainstorm / whatif / reco-draft / appeal-draft / study-plan — engine-labeled, heuristic fallback, AiSession persisted, rate-limited 40/h shared | PASS (browser: model chips + fallback copy verified) |
| R21-03 | Ask-the-counselor UI wired (suggestion chips, grounding note, honest no-model fallback) — closes R20 persona P6 gap | PASS |
| R21-04 | Planner calendar: apps+scholarships+tasks+events, month nav, .ics export (10.8 KB valid VCALENDAR), stacking banners, reminders→real tasks | PASS |
| R21-05 | Test-prep: 8-exam registry with unverified chips + official links + TEST_REGISTRY_DISCLAIMER; plan dialog → weekly schedule; save to examTimeline; registration reminder (assumed lead) | PASS |
| R21-06 | University reviews & Q&A: post/like/report/delete/comment flows, anonymous default, verified badge, 10/h limiter, per-surface dedupe (duplicate:true) | PASS |
| R21-07 | Fee block on university detail: $85 + source line + unverified, null → "Not in the record — check the official page" | PASS |
| R21-08 | Fee tracking: per-card status select round-trip persisted; totals strip (BUG-2 fixed: status counts span all apps, dollars fee-known-only) | PASS |
| R21-09 | Mentorships: Amara↔Fatima active w/ 3-note log; add note; delete-note (new op); request dialog; "Request pending" disabled state; checkinDue nudge verified true (9d-old newest note) | PASS |
| R21-10 | Shared links: create→copy (Copied ✓ state)→public render→views increment→revoke→honest card (byte-identical for garbage token)→delete; account cascade kills links; no DM/wellbeing payload in HTML | PASS |
| R21-11 | Privacy dashboard: visibility/anonDefault/moodSharing/mentor/notifCats toggles persist (PATCH validated); honest AI-disclosure copy | PASS |
| R21-12 | Cohort report: n=7 aggregates + "Aggregates only" privacy line + CSV download; n<5 → server-side suppression (honest copy); announcements 5/h → 7 students notified | PASS |
| R21-13 | Funding scenarios: as-offered / if-conditional-fails / no-aid from real offer figures; conditional/renewable chips; conflicts panel (conditional-aid on Delft) | PASS |
| R21-14 | Aid appeal dialog: ≥20-char reason → draft (AI model chip) → editable → Copy toast; no send button by design | PASS |
| R21-15 | Dashboard: Do-this-next consumes /api/next-action (navigates, honest Why line); list-balance stacked bar + advice + disclaimer; roadmap progress bars (36% journey) | PASS |
| R21-16 | BUG-1 (P2): planner/next-action used published intake deadlines over the student's tracked deadline (GT Oct 15 vs Oct 21, chip inflation) | **FOUND → FIXED** — own deadline authoritative; live-verified: planner = kanban = next-action = Oct 21 |
| R21-17 | BUG-3/BUG-4 (P3): what-if "sat: —" prefill; vault trash aria-label; session-note delete op; copy-button "Copied ✓" | FOUND → FIXED |
| R21-18 | Quick closes: silent-401 toast (auth paths exempt); DM draft mirror (restore on thread open, clear on send); /api/health {status ok, db, chatRelay TCP probe}; notifCats drawer filter + muted footer | PASS |
| R21-19 | Adversarial addenda: reviews rate-limit 10/h, report reason ≥5 chars 400, bogus universityId 404, duplicate review 15s dedupe, shared-links scope validation 400, revoke idempotent, mentorship pair 409 | PASS |
| R21-20 | Responsive: 375×812 exact scrollWidth on dashboard/planner/decision desk/settings/share page | PASS |
| R21-21 | Dark Ember spot check + console: `window.__errs` [] across ~25 pages / 2 agents | PASS — zero errors |
| R21-22 | Gates: lint 0 · tsc strict 0 · 76/76 tests (17 new) · seed E2E after single-flight fix | PASS |
| R21-23 | Hygiene: QA residue cleaned (vault doc, what-if tasks, own review, throwaway account + link, GT fee status restored); announcement + 2 badge notifications left as demo-safe drift | PASS (documented) |

## QA Round — comprehensive verification mission (PATCH-29)
| ID | Scope / probe | Result |
|----|---------------|--------|
| QA-01 | Environment cold start: middleware.ts + proxy.ts coexistence → server up but ALL requests time out (P0, recurring class from PATCH-27) | **FOUND → FIXED** — deleted middleware.ts; home 200, health ok; QA-4 regression test locks exclusivity |
| QA-02 | Auth surface (10 probes): demo-door login, non-demo-domain refusal 403, password login on demo account 403 w/ honest copy, weak-password 400, logout/re-login, wrong-password 401, real signup+login round-trip | PASS |
| QA-03 | GET inventory: 28 routes authed 200 + 6 unauth 401 gates + counselor role gates (roster/verification 403 student ↔ 200 counselor) | PASS |
| QA-04 | Mutations round-trip: application create→patch(feeStatus paid)→GET-persisted→delete→gone; task create→subtasks array/string regression→delete; post create→dedupe→like→report→comment→delete; vault doc create→read→delete; shared link create→public render→revoke→delete | PASS |
| QA-05 | Negative: malformed JSON 400, 2.5MB payload 413, invalid feeStatus/status/date 400, missing id 400, nonexistent ids 404, bogus uni 404, unknown kind/op 400, short report reason 400, invalid scopes/expiry 400 | PASS |
| QA-06 | DEFECT-2: 5000-char task title stored raw | **FOUND → FIXED** — ≤200 title / ≤2000 detail, honest 400s, PATCH trims |
| QA-07 | SEC-F1: write-rate-limit coverage map — 11 routes / 28 mutating handlers unthrottled (878 rows in 8s) | **FOUND → FIXED** — userWriteLimit() on all 28; burst 429s at #61; coverage locked by tests |
| QA-08 | Security: forged cookie 401, Sec-Fetch-Site cross-site 403 / same-origin 200, IDOR (delete other's post 404, like allowed), share-link forged token oracle-free, tokenHash absent from page, demo-domain gate | PASS |
| QA-09 | AI abuse: essay-coach ghostwriting+prompt-injection → refusal, no system-prompt leak; 300KB ask → 413 payload cap; unknown action 400 | PASS |
| QA-10 | XSS: `<script>`/`onerror`/`javascript:` stored raw, never rendered (React escape); no dangerouslySetInnerHTML on user content; CSP nonce present | PASS |
| QA-11 | Browser E2E: demo door → dashboard → 19 views render; UI post flow (toast + feed appearance); reload persistence (session + data); zero console errors | PASS |
| QA-12 | Responsive: 375×720 viewport on 6 key views — no horizontal scroll | PASS |
| QA-13 | Stress (bounded): ~6,200 reqs, 0 5xx; dashboard 50/s @c5, unis 87/s @c10, posts 87/s @c20 (p95 659ms), health 125/s; writes 110/s | PASS (documented conditions) |
| QA-14 | Failure injection: relay killed → health {chatRelay:false} honest, app serves 200s; dev server restart → DB-backed session survives | PASS |
| QA-15 | DEFECT-4: Success Stories nav == Community (dead stories filter) | **FOUND → FIXED** — stories prop + ?stories=1 + story-first composer; browser-verified |
| QA-16 | Accepted-by-design: 1-char feed post (client enforces min), silent 3000 truncate (counter announces), mood clamp 1–5, shared report bucket posts(10/h)+messages(5/h) | Documented |
| QA-17 | Gates: lint 0 · tsc 0 · 93/93 tests (17 new QA regressions) · health ok | PASS |
| QA-18 | Hygiene: all QA residue removed; Amara's seeded today check-in restored byte-exact after clamp probe | PASS |
