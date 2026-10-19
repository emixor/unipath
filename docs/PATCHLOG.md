# UniPath — Patchlog (Audit Round 13)

Every material change: issue → root cause → change → files → verification → regression risk.

---

## PATCH-01 · Realtime authentication + room authorization (SEC-01, P0)
- **Issue:** any client could join any DM room, read live traffic, forge messages/typing as anyone.
- **Root cause:** relay treated as transport, never as a trust boundary; persistence in the authenticated API masked the exposure.
- **Change:** handshake session verification server-to-server (`GET /api/socket-auth`, fail-closed, 4s timeout); DM rooms (`a::b`) restricted to participants; pomodoro rooms for authenticated users; `chat:message` requires authorized join + `senderId === socket user`; `chat:typing` from-stamp server-side; CORS reflects origin with credentials (SameSite=Lax still gates cross-site WS handshakes).
- **Files:** `mini-services/unipath-chat/index.ts` (rewritten), `src/app/api/socket-auth/route.ts` (new), `src/app/api/socket-relay/route.ts` (cookie forwarding), `src/components/views/messages.tsx`, `src/components/views/tools.tsx` (withCredentials, no client `from`).
- **Verified:** unauthenticated → `unauthorized`; foreign-room join denied; forged sender blocked; legit traffic relayed; browser fallback path shows `live — connected`; DM rendered + persisted.
- **Regression risk:** medium (touches the realtime spine) — mitigated by full probe matrix + browser walk; relay fallback path exercised live.

## PATCH-02 · Auth hardening (SEC-02, SEC-03, SEC-11, SEC-12)
- **Issue:** demo door = account takeover; passwordless login bypass; enumeration; weak cookie flags.
- **Root cause:** no discriminator between demo personas and real users; `if (passwordHash)` fall-through; error copy leaked existence.
- **Change:** `@unipath.demo` gate on demo action (signup refuses the domain); passwordless → 403 demo-door copy; generic 401 + dummy-scrypt latency burn; 256-bit CSPRNG tokens; `sessionCookie()` helper (HttpOnly, SameSite=Lax, `Secure` in production); per-IP + per-email auth rate limits; email regex; password length bounds; body cap 8 KB.
- **Files:** `src/app/api/auth/route.ts` (rewritten), `src/lib/session.ts` (rewritten).
- **Verified:** probes (403/403/401/429); demo cards still work in browser; old-UUID tokens still valid.
- **Regression risk:** low-medium — demo flow re-verified end-to-end in browser.

## PATCH-03 · Vault encryption at rest (SEC-09)
- **Issue:** "encrypted" vault was base64.
- **Change:** AES-256-GCM `sealVault`/`openVault` with legacy transparent decode; key = env or auto-generated `db/vault.key` (0600, gitignored, ephemeral fallback); versions sealed individually; documents/doc-reviews/ai/export routes wired; seed writes sealed.
- **Files:** `src/lib/vault-crypto.ts` (new), `src/app/api/documents/route.ts`, `doc-reviews/route.ts`, `ai/route.ts`, `export/route.ts`, `prisma/seed.ts`.
- **Verified:** all DB rows `up1.`-prefixed; API + UI decode round-trip incl. versions; reseed idempotent.
- **Regression risk:** low — legacy rows decode transparently; loss-safe seal fallback; key loss documented (operator note).

## PATCH-04 · Origin gate + global body ceiling (SEC-08, SEC-10)
- **Issue:** no CSRF/Origin validation; 2 MB+ bodies accepted anywhere.
- **Change:** `src/middleware.ts` — mutations with mismatched Origin → 403; content-length > 2 MB → 413. **Audit-caught placement bug:** first commit put it at repo root, where Next 16 (src layout) ignores it; probe exposed the inert middleware; moved to `src/middleware.ts`.
- **Verified:** cross-origin 403 / same-origin 200 / curl passthrough.
- **Regression risk:** low — same-origin browsers unaffected; non-browser API clients unaffected.

## PATCH-05 · Per-route body caps via codemod (SEC-10)
- **Change:** `scripts/codemod-body-caps.ts` (new) rewired 44 `req.json()` sites across 20 routes to `readBody` with per-route caps (512 KB vault → 2 KB account); malformed JSON now 400 (was silent `{}`).
- **Verified:** 600 KB doc → 413; malformed → 400; tsc clean; golden path unaffected.
- **Regression risk:** low — clients sending valid JSON unaffected; stricter on garbage (intended).

## PATCH-06 · Rate limiting (SEC-05)
- **Change:** `src/lib/rate-limit.ts` (new, in-memory fixed-window, sweep-on-access, `Retry-After`) applied to auth (15/5min IP, 8/5min email, 5/h signup), AI (40/h), export (6/15min), posts/comments/DMs (30/min), event create (10/h), vault doc create (20/h), account delete (3/h).
- **Verified:** brute-force sequence → 429s exactly at limit; QA browser lockout during audit proved it live (documented as evidence, cleared by restart).
- **Regression risk:** low; operator note re `X-Forwarded-For`.

## PATCH-07 · Export XSS (SEC-06)
- **Change:** all HTML-branch interpolations through `escapeHtml()`; `nosniff` on the response; vault docs decoded via `openVault` in export JSON too.
- **Verified:** export renders; markup cannot pass through (escaped).
- **Regression risk:** negligible.

## PATCH-08 · Security headers + build gate (SEC-07, SEC-13)
- **Change:** `next.config.ts` — CSP + XFO + nosniff + Referrer-Policy + Permissions-Policy + COOP + `poweredByHeader:false`; `ignoreBuildErrors:false`; tsconfig excludes `examples/`, `skills/`, `mini-services/`, `scripts/`.
- **Verified:** headers on responses; browser walk violation-free under CSP; tsc 0 errors with gate on.
- **Regression risk:** low; residual `unsafe-*` documented with nonce-CSP next action.

## PATCH-09 · Hygiene batch
- `src/lib/db.ts` — query logging dev-only (was: all envs, values in logs).
- `src/app/api/route.ts` — real health probe (`SELECT 1`, no internals leaked).
- Git hygiene (SEC-04) — `.env`, `db/custom.db`, `upload/`, `tool-results/` untracked + ignored (files kept on disk).
- Events POST — date/capacity validation, description cap (SEC-15).
- Social routes — notification-fanout velocity caps (posts/comments/DMs 30/min).

## Test/tooling artifacts added
- `scripts/codemod-body-caps.ts` (one-shot, kept as record of the cap map).
- Probe suite: every finding's curl/node commands are reproducible as written (see SECURITY_FINDINGS.md).
- Audit deliverables: `docs/AUDIT_REPORT.md`, `docs/SECURITY_FINDINGS.md`, `docs/QA_MATRIX.md`, `docs/PRODUCTION_READINESS.md`, this file.

## PATCH-10 · Empty-database P0 (R14-01)
- **Root cause:** db file recreated without reseed; seed not wired into any startup/restore path. Every auth/demo/Atlas query hit zero rows.
- **Change:** reseeded (68 unis / 20 scholarships / 12 personas / vault sealed); PRODUCTION_READINESS deploy runbook now names `db:push` **+ `bun prisma/seed.ts`** as mandatory post-restore steps.
- **Verified:** demo login 200; university count 68; golden path green in browser.
- **Regression risk:** none (data operation only). Residual: seed-on-restore is a documented operator step, not automation — flagged in runbook.

## PATCH-11 · Readiness engine + API (R14 features)
- **Change:** `src/lib/readiness.ts` (pure deterministic engine; ok/note/gap/unknown contract; test-line parser with alternative-exam handling) + `src/app/api/readiness/route.ts` (single-app and summary modes, ownership-scoped queries).
- **Verified:** 27 bun tests (incl. anti-fabrication guards); authz probes unauth 401 / own 200 / bogus 404 / cross-student 404; live Oxford dialog renders all four statuses.
- **Regression risk:** low — additive endpoints; dashboard untouched except additive `radar` payload.

## PATCH-12 · Radar stage-selection + duplicate-key fixes (R14-02, R14-03)
- **Root cause 1:** stage loop iterated loosest-first → `stageFor(14)` returned t30. **Fix:** tightest-window iteration; boundary tests.
- **Root cause 2:** repeated manual requirement lines produced duplicate check ids → React key crash. **Fix:** `tests-manual`, `-2`, `-3`… + id-uniqueness regression test.
- **Verified:** console clean on Oxford (2 manual lines); 27/27 tests.
- **Regression risk:** none — both covered by tests.

## PATCH-13 · Mobile overflow fixes (R14-04/05/06)
- **Change:** Command Center TabsList → scrollable rail (`.tab-scroll`); Messages grid children `min-w-0` + `break-words` on DM bubbles; dashboard radar cards/actions wrapped in shrinkable spans.
- **Verified:** 10-view walk at 375px → scrollWidth 375 everywhere; desktop unchanged (1280).
- **Regression risk:** low; tab rail keeps keyboard scrollability (hidden scrollbar by design).

## PATCH-14 · Provenance layer + deadline radar
- **Change:** `University.verifiedAt` (PRISMA_REV 12; db:push), deterministic seed (7 stale >365d), stale banner + provenance footer on university detail, "Data verified" row in Compare, `src/lib/deadline-radar.ts` wired into `/api/dashboard` (failure-isolated try/catch) with dedupe-ref notifications.
- **Verified:** Cambridge (506d) shows banner + footer; Compare shows "(STALE)"; 3 repeated dashboard loads → 4 unique deadline notifications, 0 duplicates.
- **Regression risk:** low; seed re-run resets verifiedAt dates by design (documented).

## PATCH-15 · Nonce-based CSP pipeline (R13/R14 residual #1 — CLOSED)
- **Change:** CSP moved from static `next.config.ts` headers into `src/proxy.ts` (Next 16's middleware successor — the old `middleware.ts` was removed along with its deprecation warning). A 128-bit per-request nonce is minted, stamped on request headers (Next picks it up for its bootstrap scripts), and reflected in the response CSP. Production policy: `script-src 'self' 'nonce-…' 'strict-dynamic'` — no unsafe-inline/unsafe-eval for scripts. Dev keeps eval for Turbopack HMR but still exercises the nonce. `UNIPATH_STRICT_CSP=1` forces the production policy under `next dev` for pre-deploy verification.
- **Verified:** curl header shows per-request nonce (changes every request); every inline script on the served page carries `nonce=` (the single exception is an empty placeholder tag); CSRF/Origin gate probes unchanged (cross-origin 403, no-origin 401); pages hydrate with zero console errors.
- **Regression risk:** medium in prod (first real strict-policy run happens at operator deploy) — mitigated by the strict-flag dev verification path and `strict-dynamic` propagating nonces to lazy chunks.

## PATCH-16 · Shared (DB-backed) rate limiter (R13/R14 residual #2 — CLOSED)
- **Change:** `src/lib/rate-limit.ts` rewritten from per-process in-memory map to SQLite-backed fixed windows (`RateLimitBucket` table, PRISMA_REV 13). Limits survive restarts and hold across every process sharing the database. Same call contract, now async; all 11 call sites awaited. Expired-bucket sweep hourly-ish, fail-open on limiter outage (documented).
- **Verified:** live probe — export limit (6/15min) exhausted → 7th call 429; dev server fully restarted → still 429 from the persisted bucket (old limiter lost state here).
- **Regression risk:** low; +1 indexed read/write per limited request on local SQLite. Redis remains the documented next step for horizontal scale.

## PATCH-17 · Requirement-change detection
- **Change:** `University.changeLog` JSON (date/summary/fields) + seed entries on 7 profiles (alternating recent <120d / older history). Surfaces: university detail "Changed since your last look" banner + provenance footer history; Compare "Recent changes" row with a `changed` chip; readiness provenance now carries `changedAt`/`changedDays` and the readiness dialog shows a re-check note when a profile changed ≤120d ago.
- **Verified:** MIT detail banner + footer ("1 recorded change: Sep 15, 2026"); Compare row shows CHANGED chip / older history / "none recorded"; Waterloo readiness dialog shows "⟳ Requirements changed Aug 14, 2026 (56d ago)".
- **Regression risk:** none — additive fields; absence of changeLog degrades to exactly the old UI.

## PATCH-18 · Readiness→task bridge (anti-spam)
- **Change:** `POST /api/readiness {applicationId, action:"create-tasks"}` — recomputes readiness server-side, converts gap/unknown checks into tasks on the student's own application. Anti-spam contract in code: notes never become tasks; open tasks with the same normalized title are skipped (re-runs never duplicate); hard cap 4/run, gaps before unknowns; 10/h rate limit. Dialog gains a "Turn into tasks" CTA with honest copy.
- **Verified:** run 1 `{added:2}`, run 2 `{added:0, skipped:2}`; cross-student 404; unauth 401; browser CTA → toast "2 tasks added" → button state "Added 2" → both tasks linked to the application.
- **Regression risk:** low — new endpoint, no existing surface changed.

## PATCH-19 · Caseload readiness overview (desk + dashboard)
- **Change:** new `src/lib/caseload-readiness.ts` (one readiness computation per student on their next-dated application; three honest buckets: steady/unknowns/attention; undated = null, never a score). Roster GET returns per-student readiness + `readinessDistribution` (with attention list); dashboard rosterSummary gains the bucket counts for the Caseload pulse line. Student select widened (tests/budgetBand).
- **Verified:** Sophie's desk shows the readiness card (0 steady / 0 unknowns / 7 gaps — honest: all seeded students have real gaps), 7 per-student chips with top actions, attention list with per-student gap counts; dashboard pulse line matches.
- **Regression risk:** low; desk payload grows by one object per student (bounded by caseload size).

## PATCH-20 · Margin-note reply threads (student ↔ counselor symmetry)
- **Change:** `DocNoteReply` model + `PUT /api/doc-reviews {action:"reply-annotation"}` (parties-only 403 gate, 600-char cap, notification to the other party, replies serialized into annotations). Student replies in the vault feedback panel; counselor replies (and reads threads) in the desk review dialog. Seed: two-thread demo on the "protect this sentence" note.
- **Verified:** browser — Amara replied in vault (thread 2→3, reply visible); Sophie saw thread (3) in the desk review dialog and replied (thread 4); API probes — party 201, non-party (Mei) 403.
- **Regression risk:** low — additive include on existing queries.

## PATCH-21 · Scholarship multi-compare (≤3)
- **Change:** Scholarships view gains per-card "Compare" toggles, a floating compare bar (picked chips, cap notice, clear), and a side-by-side dialog: money/deadline/kind + deterministic fit rows (level, country, field, GPA bar, essay) computed from the student's own profile with the ok/note/restricted/unknown grammar, plus "official page is the final word" footer.
- **Verified:** browser — picked 3 (cap toast at >3), bar shows "3 picked · full", dialog renders 3 columns with honest fit text (e.g. "Nigeria is eligible", "bachelor is on their list", "Your ≈X meets the listed ≈Y minimum" semantics); 375px overflow-free with the bar mounted.
- **Regression risk:** low — view-local state only.

## PATCH-22 · Counselor plan presets + pact rest banner
- **Change:** `PlanPreset` model (personal to the counselor, cap 12) + GET/POST/DELETE endpoints on `/api/roadmap-proposals` (save-preset reuses the share-time sanitizer). Share-plan dialog gains "Your presets" (load into editor, delete, save-as-preset while customizing). Dashboard pact payload now includes the partner's rest days; a calm teal "resting today — hold the space" banner renders on the pact card (rest communicated, never a miss).
- **Verified:** browser — saved "Sophie money-first preset" from a customized draft → appears under Your presets → loading it swaps the editor title back (template→preset); Amara's pact card shows no banner on non-rest days (correct); API — student 403 on presets endpoint.
- **Regression risk:** low — additive endpoints; preset payload validated by the same `sanitizePayload` as shares.

## PATCH-23 · R16 — Production CSP fix: force-dynamic rendering (nonce stamping)
- **Found on the first public deployment (production build):** every page statically prerendered at build time → script tags carried **no per-request nonce** → the strict production CSP (`'nonce-…' 'strict-dynamic'`, no `unsafe-inline`) blocked them all → `window.next` undefined, app never hydrated, boot splash forever with **zero console errors**. Dev-mode (mirror) was unaffected because Turbopack renders dynamically, which is exactly why the round-15 pre-deploy verification (`UNIPATH_STRICT_CSP=1` under `next dev`) could not catch it.
- **Fix:** `export const dynamic = "force-dynamic"` in `src/app/layout.tsx` — every route renders per-request, so the proxy's nonce (stamped on the request CSP header) reaches Next's bootstrap scripts. The app is fully personalized behind auth anyway; per-request rendering costs nothing meaningful.
- **Verified:** locally under `UNIPATH_STRICT_CSP=1` — response serves the exact production policy, all bootstrap scripts nonced, `window.next` boots, landing → login → full app renders. Production build must be re-deployed to pick this up.
- **Regression risk:** none at runtime; build output is no longer static — irrelevant for a DB-backed personalized app.

## PATCH-24 · R16 — TasksBoard crash: `subtasks` serialized as string, not array
- **Found via agent-browser golden-path testing (Tasks tab):** `GET /api/tasks` returned raw Prisma rows — `subtasks` (a JSON **string** column) reached the client, and `t.subtasks.map()` threw `Uncaught TypeError`, crashing the entire Command Center with a client-side error boundary. Latent since the column existed: **every** signed-in user with any task crashed the Tasks tab; QA walks never opened that sub-tab until now.
- **Fix (two layers):** `serializeTask()` in `GET /api/tasks` parses the stored JSON (array passthrough, safe fallback `[]` on garbage — never crash the list); PATCH accepts array-or-string and never double-encodes. Client `TasksBoard` guards with `Array.isArray(...)` so a future payload drift degrades to a no-op instead of a white screen.
- **Verified:** browser — Tasks tab renders all tasks incl. the 3 readiness-created ones; subtask toggle round-trips (PATCH → GET → state persisted as a real array); zero console errors. Gates: lint/tsc strict/27 tests green.
- **Regression risk:** low; export route already had its own parse and is untouched.

## PATCH-25 · R16 — CSRF gate blocked **all browser writes on the public deployments**
- **Found by probing the deployed URLs:** the hosting gateway rewrites `Host` (and `x-forwarded-host`) to an internal `*.fcapp.run` address. The proxy's Origin↔Host comparison therefore 403'd **every same-origin browser request that carries an Origin header** — i.e. all POST/PUT/PATCH/DELETE: demo login, posting, tasks, check-ins, `socket-auth` (messages). Curl probes on both public URLs: any `Origin` header → 403 "Cross-origin writes are not allowed." Silent in-app symptom: landing buttons did nothing (fetch 403 → `setUser(null)` → landing re-render).
- **Fix (layered CSRF gate in `src/proxy.ts`):** Layer 1 — `Sec-Fetch-Site` (a forbidden header: browser-stamped, JS cannot set it): `same-origin`/`none` pass, `cross-site` rejected. Independent of host rewriting, so it works behind any gateway. Layer 2 — the legacy Origin↔Host comparison now only applies to clients that send **no** Fetch Metadata (curl, legacy browsers), preserving airtight protection for self-hosted `docker compose up` where Host is preserved.
- **Verified:** 4 probes — same-origin 200 / cross-site 403 / no-metadata+no-origin 200 / legacy mismatched-origin 403. Through the public mirror: demo login succeeds, full 21-view walk zero errors, DM send + community like (112→113) persist, WebSocket relay "live — connected".
- **Regression risk:** self-hosted deployments keep both layers; requests from sibling same-site subdomains are now rejected in modern browsers (previously depended on Host match) — single-origin deployments unaffected.

## PATCH-26 · R19 — Deployed-URL round: production URL A served an **empty database** (demo doors 404); self-provisioning demo data + data-loss tripwire
- **Found by testing the redeployed production URL (`g1r1v8a69mu1-d.space-z.ai`):** the platform deployment came up with an empty database — landing rendered, but every demo door returned `404 {"error":"Demo account not found"}` (the product's primary reviewer entry path was dead). Root cause: the platform's deploy pipeline has no seed step (the Docker entrypoint self-seeds, but this deployment does not use it). Atlas/community are equally empty on such a deploy — the app booted, but had no content.
- **Fix (self-provisioning, three layers):**
  1. **Boot hook** — `src/instrumentation.ts` runs once per server start: if the user table is exactly empty, provision the demo dataset before serving (`UNIPATH_BOOT_SEED=false` disables).
  2. **Lazy fallback** — `/api/auth` `action:"demo"`: on a miss, if `db.user.count() === 0`, run the same guarded provisioning inline, then retry the lookup. A failed provision returns an honest `503` ("still being provisioned") instead of a misleading 404; the 404 now carries an operator `hint`.
  3. **Seed as a module** — the 815-line dataset moved to `src/lib/seed.ts` (`runSeed()`, `ensureSeeded()` single-flight, `decideSeedAction()` pure gate); `prisma/seed.ts` is now a thin CLI wrapper, so `bun prisma/seed.ts` and the Docker entrypoint behave exactly as before.
- **Data-loss tripwire (added after an unexplained wipe):** during this round the sandbox's `db/custom.db` was found empty moments before the first boot-seed ran (cause undetermined — no code path in the repo can empty the DB; suspected deploy-pipeline side effect; loss bounded to demo-probe drift, no real users existed). Consequence: a `db/.unipath-seeded` marker is written after every successful seed. If the database is later found empty *with* the marker present, both the runtime and the Docker entrypoint **refuse to silently refill** and log a loud `REFUSING to auto-seed … data-loss signature` warning — detecting data loss beats masking it. Deleting the marker deliberately re-enables provisioning.
- **Files:** `src/lib/seed.ts` (new), `prisma/seed.ts` (wrapper), `src/instrumentation.ts` (new), `src/app/api/auth/route.ts` (demo fallback), `docker/entrypoint.sh` (marker gate), `README.md`, `tests/regression-r18b.test.ts` (9 gate tests).
- **Verified:** 52/52 tests; fresh-DB E2E ×2 (temp `DATABASE_URL`: migrate → seed → identical counts on re-run, no dupes); marker E2E (seed → marker written → second run skips); clean boot on the populated local DB logs nothing and does not re-seed; browser demo login green locally and on the public mirror; negative battery re-run green (SEC-001 escalation 400, CSRF matrix 400/403/400/403, SEC-003 {} 400 ×8, unauth 401s, roster/queue 403, malformed 400, 2.1 MB 413); vault docs decrypt (key unrotated).
- **Regression risk:** low — provisioning is additive-only and strictly gated; the only new failure mode is the intentional tripwire refusal, which is observable and documented. **Production URL A needs a redeploy** to pick up this fix (and PATCH-23/24/25 already in-tree); after redeploy its first boot will self-provision demo data.

## PATCH-27 · R20 — Master-audit remediation batch (QA_AUDIT_PROMPT.md execution)
- **Found by the R20 four-agent audit:** (1) R19's commit resurrected `src/middleware.ts` alongside `src/proxy.ts` — Next 16 refuses to cold-start with both ("Please use ./src/proxy.ts only"); local dev + mirror B were down. (2) Chat relay :3003 down in this environment (missing `node_modules` after sandbox restart + earlier broad kill) — `/api/socket-relay` 502, DM chip "reconnecting…". (3) `DELETE/PATCH /api/posts {}` → empty-body 500 (SEC-003's `requiredId` guard was never applied to posts). (4) Rapid triple-click post submit created 3 identical rows (client `posting` state outrun). (5) Garbage date strings → 500 on tasks (probed) with the same pattern at applications/offers/recommenders/roster (9 call sites, AUD-01). (6) Session tokens stored raw at rest while AuthTokens were already hashed (AUD-02). (7) Pact-create + wellbeing mood-share fan-outs unrate-limited → notification-spam channel (AUD-03). (8) Missing FK indexes on hot paths (AUD-05). (9) No delete control for own community posts (API existed, owner-checked). (10) 3,000-char post truncation was silent.
- **Fixes:**
  1. Deleted `src/middleware.ts` (proxy.ts is a verified superset: Sec-Fetch-Site layer + Origin↔Host layer + 2MB cap + nonce CSP).
  2. Ops: `bun install` in `mini-services/unipath-chat` + restart; verified `0{"sid":…}` handshake through the relay route and UI chip **"live — connected"**; relay documented as a mandatory service.
  3. `requiredId()` in posts PATCH/DELETE → 400 `A valid post id is required.`
  4. 15-second same-author same-content dedupe in posts POST returning the original row + `duplicate:true` (server-side; stateless; honest repeat-after-15s).
  5. Shared `parseDateField()`/`dateOr400()` in `lib/validate.ts`, applied at all 6 route sites → 400 `That date could not be read.`
  6. `Session.token` → `Session.tokenHash` (SHA-256 of the cookie token); all creates/lookups/logout-revocation hash first; raw token now exists only in the HttpOnly cookie. Existing sessions wiped once by the column swap (users re-login; demo doors one click).
  7. `limitOr429` on pacts POST (10/h) and wellbeing PATCH (20/h).
  8. 10 `@@index` additions (Application userId+status + universityId, Task userId+due, VaultDoc userId+updatedAt, Offer userId+updatedAt, Post authorId+createdAt, Comment postId+createdAt, Message conversationId+createdAt + senderId, Notification userId+read+createdAt); `PRISMA_REV` 17→18.
  9. Delete-own-post button (Trash2, `window.confirm` gate, owner-only, non-anon) in community cards.
  10. Live length counter appears >2,700 chars (`2850 / 3,000` verified) + explicit "Long posts are trimmed to 3,000 characters" notice at the cap.
- **Files:** `src/middleware.ts` (deleted), `src/lib/validate.ts`, `src/lib/session.ts`, `src/lib/db.ts`, `src/app/api/posts|tasks|applications|offers|recommenders|roster|pacts|wellbeing|auth` routes, `src/components/views/community.tsx`, `prisma/schema.prisma`, `tests/regression-r20.test.ts` (new).
- **Verified:** gates 59/59 tests (was 52) · tsc strict 0 · lint clean. Live curl battery: posts {} DELETE/PATCH 400; tasks/offers/recommenders garbage dates 400; 3× rapid POST → one id ×3 + `duplicate:true`; demo login 200 through the hashed-session path; Session rows contain `tokenHash` only (`token` column gone). Browser (agent-browser, session `unipath-r20-main`): delete-own-post end-to-end (3→2 buttons, confirm gate, zero console errors); counter renders; socket chip "live — connected"; onboarding country Select re-tested and **exonerated** (20-a's "quick-pick tiles don't register" was an automation flake — no tiles exist in code; Radix Select registers on first click); console `__errs:[]` throughout; dev.log clean. Local DB reseeded pristine after QA-residue cleanup.
- **Regression risk:** medium (touches the auth spine) — mitigated by the login/roster/logout probe trio, the new hashing determinism tests, and the fact that the failure mode is a one-time forced re-login. Deploy note: **URL A requires a redeploy** to receive PATCH-27; the R19 build currently serving there passed this audit's browser suite independently.

## PATCH-28 · R21 — Feature expansion wave: the four-suggestion-file round (Claude / DeepSeek / GPT / Qwen)
- **Trigger:** user directive — "Add the features you have talked about previously and consider the suggestions in the 4 attached files from Claude, DeepSeek, GPT, and Qwen, and also add some more ideas." The four files converge on the same gaps R20's audit had already prioritized: a free-text AI ask tool (persona P6), deadline tooling for students, test-prep planning, community depth on universities, funding math, and privacy surfacing.
- **Schema (additive, PRISMA_REV 18→20):** `Post.kind` (post|review|question) + `Post.universityId` (university-scoped threads); `University.applicationFeeUSD/feeWaiverNote/feeSource/feeVerifiedAt` (null = not in the record — never guessed); `Application.feeStatus` (unpaid|paid|waiver-requested|waived); new `Mentorship` (student/mentor, goal, cadence, session log JSON, status lifecycle) and `SharedLink` (tokenHash SHA-256 @unique — raw token shown once, scopes JSON, expiry, revoke, views) models; `User.notifCats`. Seed single-flight guard added (`runSeed` memoizes — the CLI wrapper + module self-invocation previously raced on unique constraints).
- **New AI actions** (`/api/ai`, all engine-labeled with honest fallbacks, all persisted to AiSession): `brainstorm` (story mining from explicitly opted-in sources — portfolio and vault excerpts read server-side, never auto-sent), `whatif` (sandboxed explained-estimate comparison; adopting a scenario creates TASKS, never edits the profile; no probability claims), `reco-draft` (recommender ask/follow-up/thank-you drafts — copy-and-edit, nothing auto-sent), `appeal-draft` (financial-aid appeal grounded in the student's real offer row, draft-only), `study-plan` (weekly prep skeleton anchored to the student's exam date; registration reminder flagged as assumed lead). Ask-the-counselor (`ask`) existed since R17 but had NO UI — now wired into the counselor view with suggestion chips.
- **New vertical slices (8 parallel agents, strict file ownership):** ① Planner view (month calendar aggregating applications+scholarships+tasks+events, .ics export, stacking detection, per-item reminders as real tasks, test-prep registry from `lib/test-dates.ts` — cadence facts only, never invented dates, my-exams timeline persisted to `User.examTimeline`); ② University reviews & Q&A (anonymous-by-default, verified badges, likes, one-level comments, report→moderation `context: post:<id>`, 10/h limiter, per-surface dedupe) + fee provenance block on university pages; ③ Structured mentorships (request/accept/decline/close/withdraw, goal+cadence, shared session log with entry delete, weekly check-in nudge via computed `checkinDue`); ④ Family & mentor read-only links (`/share/[token]` public server-rendered page, scope chips, honest invalid/revoked/expired card with no oracle, views counter, robots noindex, never messages/journal/wellbeing/essays) + Privacy dashboard (real toggles for visibility/anonDefault/moodSharing/mentor + notifCats now persisted + honest AI disclosure); ⑤ Counselor cohort report (MIN-CELL RULE n≥5 enforced server-side) + caseload announcements (5/h → announce notifications); ⑥ Decision Desk funding scenarios (as-offered / if-conditional-fails / no-aid, all from real offer figures) + deterministic conflict detector (decision-clash ≤5d, conditional-aid, no-deadline) + appeal dialog; ⑦ Application fee tracking (per-card status select, totals strip counting ALL waiver/waived statuses, dollar sums fee-known-only) + Command Center calendar upgrades (scholarship+task chips, .ics, stacking banner); ⑧ Dashboard "Do this next" card (consuming the previously-unwired `/api/next-action`) + list-balance gauge (deterministic reach/target/likely from published figures, honest unknowns, never a prediction) + roadmap progress bars.
- **Quick closes from R20:** silent-401 toast (mutating calls dispatch `unipath:signed-out` → single error toast; auth paths exempt), DM draft mirror (localStorage keyed per conversation, restored on thread open, cleared on send), `/api/health` (db latency + relay TCP probe — the relay's socket.io path "/" owns every HTTP request on :3003, so TCP connect is the only honest signal), notification category filtering (client-side, with a muted-count footer).
- **Test-prep honesty:** `lib/test-dates.ts` carries cadence summaries, typical-fee ranges, official URLs and `verificationStatus: "unverified"` — no fabricated calendar dates anywhere; students pick their own date and the registration reminder is labeled "assumed lead — verify the official cutoff".
- **Seed:** fee figures for 6 well-known universities (feeVerifiedAt deliberately null = unverified; Oxford/Cambridge left null because UCAS owns the fee), 4 university reviews/questions (1 anonymous, verified badges where real), an active Amara↔Fatima mentorship with a 3-entry session log (newest deliberately 8 days old so the check-in nudge demos), Amara exam timeline, mixed fee statuses.
- **Found and fixed during QA (two browser agents, 24/24 pass, zero P0/P1):** BUG-1 (P2) planner + next-action preferred published Atlas intake deadlines over the student's own tracked `application.deadline` (GT showed Oct 15 vs the tracked Oct 21 and triple-counted chips) — own deadline now authoritative, published ones labeled fallback; BUG-2 (P3) fee strip showed "waiver requests: 0" while waiver chips were visible (status counts now span all applications); BUG-3 (P3) what-if scenario line read "sat: — → 1450" (from-side now prefilled from the profile); BUG-4 (P3) vault trash button had no accessible name + session notes had no delete (both fixed; `delete-log` op added). Plus: lint `set-state-in-effect` violation in the new calendar code, a stale-PrismaClient runtime mismatch handled via PRISMA_REV discipline, and a seed double-invocation race (single-flight memo).
- **Files:** ~30 — schema, db rev, 8 new/rewritten API routes (`mentorships`, `shared-links`, `health`, posts, roster, offers, applications, profile, ai, export, next-action), 10 views (planner NEW, counselor, dashboard, applications, offers, university-detail, people, settings, roster, messages, app-shell), 6 new libs (`list-balance`, `calendar-utils`, `test-dates`, + route-local), seed, `tests/regression-r21.test.ts` (17 tests).
- **Verified:** gates 76/76 tests (was 59) · tsc strict 0 · lint 0. Two-agent browser sweep: student flow 11/11 (planner .ics downloaded 10.8 KB valid VCALENDAR, study plan AI-model chip, what-if adopt→task, fee status round-trip persisted, appeal draft copied, review post/delete, mentorship note add, draft mirror, 375px ×3 exact, `__errs:[]` everywhere) and privacy flow 13/13 (share link create→view→views-counter→revoke→honest card→delete, scope negative test clean, privacy toggles persist, account deletion cascade kills links, cohort n=7 aggregates + CSV, moderation "Community post" chip resolved, garbage-token no-oracle, zero console errors). Post-fix live re-verification: planner GT chip Oct 21 = kanban = next-action; `checkinDue:true` renders the nudge.
- **Regression risk:** low-medium — additive schema only; posts/roster/offers/applications routes changed additively with existing behaviors preserved (verified by the agents' probe batteries); the seeding single-flight changes only concurrency behavior. Deploy note: URL A needs a redeploy for PATCH-28 (and the PRISMA_REV bump wipes sessions once → demo doors one click).

## PATCH-29 · QA round — comprehensive verification mission (functional / adversarial / stress)
- **Trigger:** user mission — full evidence-driven verification of every feature, endpoint, and interaction; fix what is safe; report honestly.
- **Found & fixed (2 defects + 1 environment P0):**
  1. **P0 environment outage (recurring class):** `src/middleware.ts` had reappeared next to `src/proxy.ts` (Next 16 refuses both → unhandled rejection at boot; server process alive but every request timed out). Deleted middleware.ts (proxy.ts remains the verified superset), restarted, verified: home 200, health ok. Regression test QA-4 in `tests/qa-round.test.ts` now asserts the exclusivity so this cannot silently regress.
  2. **DEFECT-2 (P3, data hygiene):** POST/PATCH `/api/tasks` stored unbounded titles/detail raw (5000-char title persisted in the negative-input probe). Fixed: title ≤200, detail ≤2000 → honest 400 beyond; PATCH now trims title.
  3. **SEC-F1 (P3, abuse):** 11 owner-scoped routes (applications, portfolio, roadmap, offers, recommenders, doc-reviews, roadmap-proposals, roommates, notifications, profile — 28 mutating handlers) had **no write rate limit**; the bounded load probe created 878 task rows in 8s. Added shared `userWriteLimit()` helper (per-user fixed-window, SQLite-backed, fail-open-with-visible-warning heritage) and applied 30–120/min per route. Verified: task-create burst 429s exactly at #61.
  4. **DEFECT-4 (P2, dead feature):** "Success Stories" nav rendered a byte-identical Community view (`<CommunityView saved={false}/>`); the API's `?stories=1` isStory filter was unreachable. Fixed: `CommunityView` gains a `stories` prop → sends `?stories=1`, honest banner/lede, story-first composer (posts as story even with the toggle hidden), placeholder swap. Verified in-browser: title/lede/filter all correct.
- **Verified matrix (evidence in `tests/qa-harness/`):** 127 scripted API probes (auth surface, 28-route GET inventory, unauth 401 gates, mutation round-trips incl. feeStatus persistence, delete-body contracts, IDOR/owner checks, forged cookie 401, malformed JSON 400, 2.5MB payload 413, Sec-Fetch-Site cross-site 403 / same-origin 200, share-link token-hash absence + forged-token oracle-free card, counselor role gates 403/200). Rate limiter re-verified live (4×200 → 429 on reports). AI boundaries: essay-coach ghostwriting + system-prompt injection attempt → model refused, no leak; 300KB prompt → 413 payload cap. XSS: raw storage + React escaping (no dangerouslySetInnerHTML on user content; shadcn chart theme only); CSP nonce header present. Browser E2E: 19 views render, zero console errors, 375px viewport no horizontal scroll on 6 views, reload persistence (session + post), demo-door login, UI post flow with toast. Stress (bounded, local): ~6,200 reqs, **0 5xx**, reads 50–125 rps p95≤660ms @ c20, writes 110 rps. Failure injection: relay killed → health honestly degrades, app keeps serving; server restart → sessions persist (DB-backed). Memory: next-server RSS 1.6GB in dev Turbopack mode (not a prod-leak claim).
- **Accepted-by-design observations (documented, not defects):** feed posts have no server-side min-length (client enforces; 1-char post legal); over-long posts truncate silently at 3000 (documented counter announces it); wellbeing mood clamps 1–5 by design; posts-report (10/h) and messages-report (5/h) share the `u:{id}:report` bucket with different limits (still bounded; noted for a future split).
- **Files:** `src/middleware.ts` (deleted, again), `src/lib/rate-limit.ts` (+userWriteLimit), `src/app/api/tasks/route.ts` (bounds), 10 route files (+limiters, scripted patcher `tests/qa-harness/patch-write-limits.mjs`), `src/components/views/community.tsx` + `src/components/unipath.tsx` (stories), `tests/qa-round.test.ts` (new, 17 tests), `tests/qa-harness/{api-matrix,api-matrix-v2,load-test}.mjs` + results JSON.
- **Gates after:** lint 0 · tsc strict 0 · **93/93 tests** (76→93) · home 200 · health {db ok, relay ok}. QA residue fully cleaned (tasks/posts/comments/reports/buckets); Amara's seeded today-check-in restored byte-exact after the clamp probe overwrote it.

## PATCH-30 — R23 Data Pipeline (2026-10-16)
GPT_SCRAPER_SUGGESTION.md executed end-to-end: discovery, extraction, verification, field-level provenance, 24/7 worker.
- Additive schema (PRISMA_REV 21): PipelineSource, PipelineRun, CrawlJob (leased queue + DLQ + backoff), PipelineObservation (staging, idempotent), FieldProvenance (field-level evidence), PipelineState; University/Scholarship gained pipelineState + completenessScore (+Scholarship deadlineKind/cycle/entityKey). Backups in backups/pipeline/.
- src/lib/pipeline/: url-policy (SSRF), fetcher (robots+rate+caps+conditional GET), normalize (deadlines/money/Unicode/completeness), circuit; adapters openalex/ror/portal/official-site/wikidata; entity-resolution, provenance-writer, publish gate (min bar, tier rules, university-ness classifier, conflict preservation); engine (leader lease, scheduler, run tracking); scripts/pipeline-worker.ts.
- APIs: /api/pipeline/{status,sources,trigger,tick,retry-dlq} (role-gated); universities/scholarships detail payloads now carry `pipeline` provenance blocks; universities list gained limit/offset paging.
- UI: Data Hub (counselor/admin) with heartbeat/queue/DLQ/coverage/run-history/sources + triggers; "Sources & verification" panel on university + scholarship details (evidence links rel=noopener noreferrer nofollow); Atlas pagination + machine-verified badges + dataset note; "Not published" honesty for unknown tuition.
- Policy decisions: Wikidata bulk endpoints DISABLED (robots.txt disallows /sparql + /w/api.php for *) — OpenAlex (CC0) + ROR (CC-BY-4.0) are the authorized channels; Chevening 403/DAAD unreachable recorded; Wikipedia = Tier-3 leads only.
- Results: universities 68 → 3,797 (173 countries), scholarships 20 → 21 (Eiffel live-published), 17,581 provenance rows, 0 quality violations; 217/217 tests (124 new); docs/pipeline/{AUDIT,PIPELINE,REPORT}.md.
- Recurring P0 re-fixed on arrival: src/middleware.ts had reappeared (deleted again).

---
## PATCH-31 — Autonomous Source Discovery Engine (SCRAPER_UPDATE_TASK)

**Scope**: self-discovering source layer on top of the ingestion pipeline.

- Schema (+additive): DiscoveryCandidate, ParserConfig, Programme; PipelineSource += authority/discoveryOrigin/allowedDomains/configVersion.
- Discovery channels: link / sitemap / feed / directory / search / entity / domain-expansion — multilingual (terminology.ts, ~30 languages), bounded, SSRF-safe, dedup, spam-gated.
- Trust assessment: evidence-based authority scoring → auto-restricted/needs_review/rejected/blocked verdicts; auto-registration of qualifying sources (no redeploy) with first crawl enqueue.
- Adaptive extraction: declarative parser configs (whitelisted selectors, mini-DOM matcher, zero eval), heuristic + budget-capped LLM generation, 2-test promotion, drift demotion, repair + rollback.
- Engine: discovery as a first-class adapter (unipath.discovery); scheduler cycles (assess 10m / channels 30m / coverage+parsers 6h) KV-gated; programmes publication path.
- APIs: /api/pipeline/candidates (review actions, audit trail), /api/pipeline/parser-configs (promote/retire/rollback/reject), /api/pipeline/status discovery block.
- UI: Data Hub Discovery tab (funnel, channel yield, coverage gaps, candidate review, parser lifecycle) + university Programmes section.
- Tests: tests/pipeline-discovery.test.ts (49) → suite 281/281; tsc 0; lint 0.
- Live run: 3 gov-authority sources auto-registered (turkiyeburslari.gov.tr, studyinjapan.go.jp, educationusa.state.gov); robots-blocked candidates refused (britishcouncil/study.eu/oecd); universities 68→3,960; provenance →18,332.

Docs: docs/pipeline/PIPELINE.md Part 2 + REPORT.md addendum.
