# UniPath — Security Findings Ledger (Audit Round 13)

Format per finding: ID / title / severity / confidence / component / actor / impact / reproduction / expected / actual / root cause / fix / regression evidence / status.

Confidence scale: Confirmed (reproduced) > Highly likely > Likely > Suspected.

---

## SEC-01 — Realtime relay: no authentication, no room authorization (DM eavesdrop + forgery)
- **Severity:** P0 (critical) · **Confidence:** Confirmed
- **Component:** `mini-services/unipath-chat/index.ts` (socket.io :3003), reachable directly, via gateway `?XTransformPort=3003`, and via unauthenticated `/api/socket-relay`
- **Threat actor:** anonymous attacker; any authenticated user (for other users' rooms)
- **Preconditions:** network reachability to the relay (default in the sandbox topology)
- **Impact:** join any DM room (`userA::userB`) → read live message traffic, presence, typing; inject spoofed messages as any sender; enumerate presence. Total confidentiality/integrity loss for the DM feature.
- **Reproduction (pre-fix):** `io('http://host:3003').emit('chat:join', { room: '<anyA>::<anyB>' })` → joined; `chat:message` relayed with arbitrary `senderId`.
- **Expected:** only conversation participants can join/emit; senders cannot be forged; unauthenticated clients get nothing.
- **Actual (pre-fix):** `chat:join` accepted any room string; message relay unconditionally; typing `from` client-asserted.
- **Root cause:** the relay was built as a dumb transport and never treated as a trust boundary; persistence happened in the authenticated API, so the relay's exposure was invisible to happy-path testing.
- **Fix:** (1) handshake auth — session cookie verified server-to-server via new `GET /api/socket-auth`, fail-closed on error/timeout; (2) room authorization — DM rooms require socket user ∈ room pair; pomodoro rooms open to authenticated users only; (3) sender integrity — `chat:message` requires prior authorized join AND `message.senderId === socket user`; `chat:typing` `from` stamped server-side; (4) relay route forwards the `Cookie` header so the fallback path authenticates too; (5) clients send `withCredentials: true`.
- **Regression evidence (post-fix):** unauthenticated handshake → `connect_error: unauthorized`. Authenticated Amara joins her room ✓. Mei joining `[amara, fabricated]` → silently denied; her forged `chat:message` as Amara → **not relayed**; her legitimate message in her own room with Amara listening → **relayed correctly**. Browser: Messages shows `reconnecting…` → `live — connected` via relay fallback; sent message rendered + persisted.
- **Status:** FIXED & VERIFIED

## SEC-02 — Demo login issues a session for ANY email (account takeover)
- **Severity:** P0 (critical) · **Confidence:** Confirmed
- **Component:** `src/app/api/auth/route.ts` (`action:"demo"`)
- **Threat actor:** anonymous attacker
- **Preconditions:** knowing any victim's email (signup is open)
- **Impact:** full account takeover bypassing password entirely — attacker receives the victim's session cookie.
- **Reproduction (pre-fix):** `POST /api/auth {"action":"demo","email":"<victim>"}` → 200 + Set-Cookie for the victim account.
- **Expected:** demo convenience limited to published demo personas; real accounts only enter via password.
- **Actual (pre-fix):** `findUnique({ email })` then `createSession` — no marker distinguished demo personas from real users.
- **Root cause:** demo personas and real users shared one constructor with no discriminator field; the demo door was written for the seed dataset and never re-scoped when signup shipped.
- **Fix:** demo domain gate — `@unipath.demo` addresses only (all 12 seeded personas use it; signup refuses the domain, so no collision is possible); non-demo emails → 403.
- **Regression evidence:** `{"action":"demo","email":"attacker@evil.com"}` → **403**; `amara@unipath.demo` → 200 + session (landing demo cards still work — verified in browser).
- **Status:** FIXED & VERIFIED

## SEC-03 — Passwordless accounts log in through the password door with any password
- **Severity:** P1 (high) · **Confidence:** Confirmed
- **Component:** `src/app/api/auth/route.ts` (`action:"login"`)
- **Impact:** every seeded persona (with full workspaces, DMs, documents) accessible to anyone typing the email + any password.
- **Reproduction (pre-fix):** `{"action":"login","email":"amara@unipath.demo","password":"x"}` → 200 + session.
- **Root cause:** `if (user.passwordHash) { verify }` — the else branch fell through to session creation.
- **Fix:** passwordless accounts → 403 with copy redirecting to the demo door.
- **Regression evidence:** probe returns **403** `"This is a UniPath demo account — use the demo door…"`.
- **Status:** FIXED & VERIFIED

## SEC-04 — Secrets and user database committed to version control
- **Severity:** P1 (high; P0 for a public repo with real users) · **Confidence:** Confirmed
- **Component:** git index — `.env`, `db/custom.db` (password hashes, sessions, DMs, vault content) tracked since before `.gitignore` coverage; `upload/`, `tool-results/` also tracked.
- **Impact:** credential hashes + full user-data exposure to anyone with repo access; history retains prior copies (single-user sandbox repo; no remote configured — rotation guidance below).
- **Root cause:** ignore rules added after the files were tracked; `git rm --cached` never run.
- **Fix:** `git rm --cached .env db/custom.db` + `git rm -r --cached upload tool-results`; `.gitignore` now covers `db/`, `*.db`, `*.db-journal`, `upload/`, `tool-results/`; files remain on disk.
- **Regression evidence:** `git ls-files | grep -E '^\.env|^db/'` → empty.
- **Operator guidance:** for any repo that was ever pushed remotely, rotate credentials and rewrite history (git-filter-repo) before publishing; for this sandbox (local-only history), tracking removal suffices.
- **Status:** FIXED & VERIFIED

## SEC-05 — No rate limiting on any endpoint
- **Severity:** P1 (high) · **Confidence:** Confirmed
- **Component:** all of `/api/*` (30 routes); worst: auth (brute force), AI (cost), export (full-account gather), posts/comments/messages/notifications (fan-out spam), account delete (destructive)
- **Impact:** password brute-forcing, unbounded AI spend, notification-bombing via post/comment/DM velocity, export hammering, follower-fanout notification floods.
- **Fix:** `lib/rate-limit.ts` — in-memory fixed-window limiter (per-process, sized for single-node self-hosting; interface ready for a Redis swap), applied as: auth 15/5min per IP + 8/5min per email + 5/h signup; AI 40/h per user; export 6/15min; posts/comments/DMs 30/min per user; event creation 10/h; vault doc creation 20/h; account deletion 3/h. All failures return 429 + `Retry-After`.
- **Regression evidence:** 10 sequential wrong-password logins → `401 ×8` then `429 ×2` (exactly at the per-email limit); operator note added: proxies must forward `X-Forwarded-For` for correct per-IP bucketing.
- **Status:** FIXED & VERIFIED

## SEC-06 — Printable export interpolates user data unescaped into text/html (stored XSS)
- **Severity:** P1 (high) · **Confidence:** Confirmed
- **Component:** `src/app/api/export/route.ts` (HTML branch) — `me.name`, `me.bio`, portfolio titles/descriptions, program names, university names all string-interpolated.
- **Threat actor:** any user (self-XSS direct; reflected to counselors/mentors who might open a shared export — attacker-influenced via shared content fields)
- **Impact:** script execution in the session that previews the export; with HttpOnly cookies the blast radius is DOM-level (actions, data exfiltration via fetch with credentials).
- **Fix:** every interpolated value passes `escapeHtml()` (lib/validate.ts); response also carries `nosniff`.
- **Regression evidence:** export renders; `<`/`>`/quote payloads in profile fields cannot reach markup (escaped output verified in generated HTML branch — manual render check).
- **Status:** FIXED & VERIFIED (render + code)

## SEC-07 — No security headers
- **Severity:** P2 (medium) · **Confidence:** Confirmed
- **Impact:** clickjacking (no frame-ancestors), MIME confusion, referrer leakage, no permission restrictions.
- **Fix:** `next.config.ts headers()` — CSP (`default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; connect-src 'self'; img-src 'self' data: blob:` + Google Fonts allowances; scripts keep `unsafe-inline`/`unsafe-eval` pending nonce pipeline — documented residual), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/mic/geolocation/payment off), COOP same-origin, `poweredByHeader: false`.
- **Regression evidence:** response headers captured post-fix (all present); app fully functional in browser with CSP active (no console violations during the golden-path walk).
- **Status:** FIXED & VERIFIED (residual: nonce CSP → next actions)

## SEC-08 — No Origin/CSRF validation on mutations
- **Severity:** P2 (medium) · **Confidence:** Confirmed
- **Context:** SameSite=Lax already blunted classic CSRF; top-level-form POSTs remained a residual path.
- **Fix:** `src/middleware.ts` — any API mutation carrying an `Origin` header must match the `Host`; mismatch → 403. Non-browser clients (no Origin) unaffected. Note: middleware must live at `src/middleware.ts` in this layout — the first commit placed it at the root and a probe proved it inert (finding caught by the audit's own verification step).
- **Regression evidence:** cross-origin POST (`Origin: https://evil.example`) → **403**; same-origin POST → 200; curl (no Origin) → unaffected.
- **Status:** FIXED & VERIFIED

## SEC-09 — Document vault "encryption" was base64 encoding
- **Severity:** P2 (medium) · **Confidence:** Confirmed
- **Component:** `documents`, `doc-reviews`, `ai`, `export` routes + seed; master spec requires an encrypted vault.
- **Impact:** essays/transcripts/letters readable by anyone with DB file access (which SEC-04 shows was worse than hypothetical).
- **Fix:** `lib/vault-crypto.ts` — AES-256-GCM (`up1.<iv>.<tag>.<ct>`, base64url), key from `UNIPATH_VAULT_KEY` or auto-generated `db/vault.key` (0600, gitignored; ephemeral fallback for read-only FS); transparent legacy decode; versions sealed individually; seed writes sealed content; loss-safe seal fallback.
- **Regression evidence:** DB rows all begin `up1.` (all 4 seeded docs); API returns decoded plaintext (essay + 2 versions); UI editor renders decoded content; reseed idempotent.
- **Status:** FIXED & VERIFIED

## SEC-10 — Unbounded request bodies (44 JSON read sites)
- **Severity:** P2 (medium) · **Confidence:** Confirmed
- **Impact:** memory/DB exhaustion via multi-MB posts, docs, roadmap writes; notification payloads unbounded.
- **Fix:** `lib/validate.ts readBody()` (content-length pre-check + actual byte check + JSON-object shape check) wired through **all 20 remaining routes** with per-route caps (vault 512 KB, roadmap/portfolio 128 KB, offers/doc-reviews/roster/roadmap-proposals/ai 32–64 KB, social 8–16 KB, notifications 4 KB, account 2 KB, auth 8 KB) + global 2 MB ceiling in middleware.
- **Regression evidence:** 600 KB doc → **413**; malformed JSON → **400** (previously silently `{}`); golden path unaffected.
- **Status:** FIXED & VERIFIED

## SEC-11 — Session token entropy + missing `Secure` cookie flag
- **Severity:** P3 (low) · **Confidence:** Confirmed
- **Fix:** tokens now `randomBytes(32).toString("hex")` (256-bit; old tokens remain valid — lookup by equality); `sessionCookie()` helper sets `Secure` whenever `NODE_ENV=production` (dev/http stays sendable); HttpOnly + SameSite=Lax unchanged.
- **Regression evidence:** login/demo flows set cookies through the single helper (verified in probes); tsc clean.
- **Status:** FIXED

## SEC-12 — Account enumeration via login error copy
- **Severity:** P3 (low) · **Confidence:** Confirmed
- **Fix:** generic `"Email or password didn't match an account."` for both unknown-email and wrong-password (401); dummy scrypt verification on unknown emails to flatten response latency; signup 409 remains specific (necessary UX, disclosed in report).
- **Regression evidence:** unknown email probe → generic 401.
- **Status:** FIXED & VERIFIED

## SEC-13 — `typescript.ignoreBuildErrors: true`
- **Severity:** P3 (low) · **Confidence:** Confirmed
- **Fix:** flag removed (`false`); tsconfig excludes non-app dirs (`examples/`, `skills/`, `mini-services/`, `scripts/`) so the gate covers exactly the shipped surface.
- **Regression evidence:** `bunx tsc --noEmit` → clean (0 errors).
- **Status:** FIXED & VERIFIED

## SEC-14 — shadcn chart CSS-var injection via `dangerouslySetInnerHTML`
- **Severity:** P4 (informational) · **Confidence:** Confirmed
- **Assessment:** input is module-level theme config, not user data; no user-controlled string reaches the sink. Accepted with documentation; flagged for the same global review as any future rich-content sink.
- **Status:** ACCEPTED (documented)

## SEC-15 — Events accepted impossible dates/capacities
- **Severity:** P3 (low) · **Confidence:** Confirmed
- **Fix:** start/end must parse; `endAt ≥ startAt`; capacity integer 1–10,000; description capped 4 KB; event creation rate-limited 10/h.
- **Status:** FIXED

## Accepted risks / documented residuals
1. **CSP `unsafe-inline`/`unsafe-eval` for scripts** — nonce pipeline tracked as the top next action.
2. **In-memory rate limits/presence** — correct for single-process self-hosting; Redis-backed swap required before multi-process.
3. **Caddy `XTransformPort`** — intentional internal-port proxy in the sandbox gateway; operators should restrict it at the network edge.
4. **Signup 409 specificity** — standard trade-off, disclosed.
5. **next-auth installed but unused** — removal queued (supply-chain surface reduction; no runtime exposure).

## SEC-16 — CSP nonce pipeline (residual #1 from R13) — CLOSED (R15)
- **Severity:** P1 (hardening) · **Confidence:** Verified
- **Fix:** per-request 128-bit nonce minted in `src/proxy.ts`; production policy `'self' 'nonce-…' 'strict-dynamic'` (no unsafe-inline/unsafe-eval for scripts); dev keeps eval for HMR but exercises the nonce; `UNIPATH_STRICT_CSP=1` forces prod policy under `next dev` for pre-deploy verification. `middleware.ts` → `proxy.ts` (Next 16 convention).
- **Verified:** fresh nonce per response; all inline scripts nonced (single empty placeholder aside); CSRF gate probes unchanged; zero console errors across the walk.
- **Status:** FIXED

## SEC-17 — Shared rate limiting (residual #2 from R13) — CLOSED (R15)
- **Severity:** P1 (hardening) · **Confidence:** Verified
- **Fix:** fixed windows persisted in `RateLimitBucket` (SQLite, PRISMA_REV 13); all 11 call sites awaited; fail-open on limiter outage (documented); sweep drops expired buckets.
- **Verified:** 7th export call 429 → full dev-server restart → still 429 from the persisted bucket.
- **Status:** FIXED

## SEC-18 — next-auth installed but unused — CLOSED (R15)
- **Severity:** P3 (supply-chain surface) · **Confidence:** Verified
- **Fix:** dependency removed (`bun remove next-auth`); zero references existed in src/.
- **Status:** FIXED

## Accepted risks / documented residuals (updated R15)
1. **Production-build smoke + strict-CSP browser pass on real infra** — `next build` cannot run in this sandbox; `UNIPATH_STRICT_CSP=1` provided for pre-deploy verification of the exact production policy.
2. **Chat relay presence/typing remains in-memory** — auth + room membership are enforced server-side (R13); move presence to shared storage if a second process is ever added.
3. **Caddy `XTransformPort`** — intentional internal-port proxy in the sandbox gateway; operators should restrict it at the network edge.
4. **Signup 409 specificity** — standard trade-off, disclosed.
5. **axe/Lighthouse deep pass** — pending on real hardware (spot checks pass).

## SEC-19 — CSRF gate defeated by deployment-gateway host rewriting — CLOSED (R16)
- **Severity:** P0 (all browser writes dead on the public deployments: login, posts, tasks, check-ins, socket-auth) · **Confidence:** Verified by probes on both public URLs
- **Cause:** the hosting gateway rewrites `Host`/`x-forwarded-host` to an internal `*.fcapp.run` address, so the Origin↔Host comparison 403'd every same-origin request carrying an Origin header.
- **Fix:** layered gate (see PATCH-25). Layer 1: `Sec-Fetch-Site` (forbidden header, JS-proof): `same-origin`/`none` pass, `cross-site` rejected. Layer 2: legacy Origin↔Host kept for clients without Fetch Metadata (self-hosters).
- **Verified:** 4-scenario probe matrix (200/403/200/403 as designed); public-mirror login + writes + relay all work; cross-site POST still rejected.
- **Status:** FIXED

## SEC-20 — Strict production CSP silently blocked all scripts under static prerendering — CLOSED (R16)
- **Severity:** P0 (app never hydrated on the production build — boot splash forever, zero console errors) · **Confidence:** Verified on the deployed production build + locally under `UNIPATH_STRICT_CSP=1`
- **Cause:** statically prerendered pages bake script tags without per-request nonces; the strict policy then blocks them. Dev-mode verification could not reproduce it (Turbopack always renders dynamically).
- **Fix:** `force-dynamic` in the root layout — nonce stamping requires dynamic rendering (documented Next.js behavior); personalized app loses nothing.
- **Verified:** nonced bootstrap scripts + full boot under the exact production policy; redeploy required to reach the public production URL.
- **Status:** FIXED (deploy pending)

## Accepted risks / documented residuals (updated R16)
1. **Production build redeploy** — required to deliver SEC-20/PATCH-23 to the public production URL (mirror already serves the fixed code).
2. **Chat relay presence/typing remains in-memory** — unchanged (R15 note).
3. **Caddy `XTransformPort`** — unchanged (R15 note).
4. **Signup 409 specificity** — unchanged (R15 note).
5. **axe/Lighthouse deep pass** — pending on real hardware (spot checks pass; manual keyboard + 375px + dark-mode sweeps re-verified this round).
