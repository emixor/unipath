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
