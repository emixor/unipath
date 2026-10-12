# UniPath — Production Readiness (Audit Round 15)

## Verdict: **CONDITIONAL GO — 84/100**

Safe today for: supervised self-hosted instances, demo/evaluation deployments, community previews with trusted cohorts.
Required before: open public exposure of a production domain (blockers below are narrow, concrete, and now **environment-only** — both code-level security residuals from R13/R14 are closed).

## Release gate

```
[x] Build passes            (dev verified; production build = operator step, sandbox cannot run it)
[x] Type checking passes    (tsc strict, 0 errors, build gate ENFORCED — was suppressed)
[x] Lint passes             (eslint clean)
[x] Core E2E passes         (browser golden path: login → dashboard → DM live → vault → desk; R15 adds all six new features)
[x] Critical security findings resolved   (SEC-01..02, SEC-15..18 fixed + probe-verified)
[x] Nonce CSP live          (strict-dynamic, per-request nonce — SEC-16; strict flag for pre-deploy browser pass)
[x] Shared rate limiting    (SQLite-persisted windows; survives restarts — SEC-17)
[x] Authorization matrix validated        (IDOR probes across 10 resource types; R15 adds readiness-tasks/replies/presets probes)
[x] Data deletion validated               (cascade tree; typed confirm; 3/h rate limit)
[ ] Backup/restore strategy verified      (vault.key + db backup documented; restore drill = operator step)
[ ] Production startup verified           (standalone config ready; needs a machine that can run next build)
[~] Realtime verified                     (authenticated, authorized, live in browser; production-TLS cookie flag = NODE_ENV-gated)
[x] File handling verified                (AES-256-GCM vault, caps, ownership probes)
[x] AI degradation verified               (heuristics label themselves; engine chips; caps)
[~] Offline sync verified                 (SW shell + honest fallback; E2E offline untestable in sandbox)
[~] Accessibility baseline verified       (console-clean walks, Radix semantics, keyboard nav; deep pass pending)
[~] Performance baseline verified         (payload/rate caps; device metrics pending)
[ ] Observability verified                (health probe real; structured logging = next phase)
[x] Deployment configuration verified     (headers incl. per-request CSP, gitignore hygiene, operator notes)
```

`[x]` verified this round · `[~]` partially verified (gap documented) · `[ ]` operator/next-phase work

## Operator notes (self-hosting checklist)

1. **Secrets:** set `NODE_ENV=production` (enables `Secure` session cookies + strict CSP). Provide `UNIPATH_VAULT_KEY` (64-hex or passphrase) OR back up `db/vault.key` with the database — losing it makes sealed documents undecryptable (they decode to empty, never garbage).
2. **CSP verification:** the production policy (`script-src 'self' 'nonce-…' 'strict-dynamic'`) is served whenever `NODE_ENV=production`. To verify it in a browser before deploying, run `UNIPATH_STRICT_CSP=1 bun run dev` and walk the app — dev HMR needs eval, so the flag exists specifically for this pre-deploy pass.
3. **Proxy:** terminate TLS upstream; forward `X-Forwarded-For` so per-IP rate limits bucket correctly; do not cache `/api/*`.
4. **Network edge:** the sandbox Caddy config exposes `?XTransformPort=` to any localhost port; production gateways should restrict that escape hatch to the chat service (3003) or drop it and route sockets directly.
5. **Scale:** rate limits now persist in the database and hold across restarts/multi-process; chat *presence* is still in-memory per process. One relay process is the current assumption — move presence to shared storage (or Redis) before adding more.
6. **Backups:** SQLite file + `db/vault.key` together; after any restore, run `db:push` + reseed check (see R14-01) before serving traffic.
7. **Repo hygiene:** if this repository was ever pushed anywhere, rotate all credentials and rewrite history before publishing (SEC-04 guidance).

## Blockers for public production (in priority order)

1. Production build smoke test on a clean machine + browser pass of the strict CSP (`UNIPATH_STRICT_CSP=1` locally, then the real production build).
2. Restore drill (SQLite + vault.key) on deploy-capable hardware.
3. Accessibility deep pass (axe) + real-device performance metrics.
4. Structured logging / basic observability.

## Residuals intentionally accepted (documented, not hidden)

- Chat relay presence/typing is in-memory (auth + room membership enforced server-side since R13).
- Caddy `XTransformPort` is an intentional internal-port proxy for the sandbox; restrict at the network edge in production.
- Signup 409 specificity (email enumeration trade-off, disclosed).
- Community re-verification of Atlas data is a roadmap product decision; `changeLog` entries are currently seed-driven.

---

# Round 16 update — first real deployment tested (2026-10-09)

The app was deployed to public URLs (production build + a dev-mode mirror) and re-tested end-to-end with agent-browser. **Two P0s were found that localhost testing could never surface, and both are fixed:**

1. **Static prerendering + strict nonce-CSP = app never hydrates.** The production build baked script tags without per-request nonces; the strict policy blocked every script (boot splash forever, zero console errors). Fix: `force-dynamic` in the root layout (PATCH-23 / SEC-20). **Verified locally under the exact production policy; requires redeploy to reach the public production URL.**
2. **The CSRF gate 403'd every browser write behind the deployment gateway** (login, posts, tasks, socket-auth) because the gateway rewrites `Host`. Fix: layered gate using the browser-stamped, JS-proof `Sec-Fetch-Site`, with the legacy Origin↔Host check retained for self-hosters (PATCH-25 / SEC-19). **Verified on the live mirror: login, 21-view walk, DM send, like, relay "live — connected".**
3. **Bonus catch (P1, latent):** the Tasks tab crashed for every user with tasks (`subtasks` reached the client as a JSON string). Fixed at the API + defensive client guards (PATCH-24). QA-escape documented in QA_MATRIX.

## Operator notes — additions

- **Reverse proxies MUST NOT rewrite `Host` without also setting a correct `X-Forwarded-Host`;** if both are rewritten to an internal address, the legacy CSRF fallback (clients without Fetch Metadata) cannot run — modern browsers remain fully protected by the `Sec-Fetch-Site` layer.
- **Dynamic rendering is now required** (root layout `force-dynamic`): the nonce pipeline cannot stamp statically prerendered output. Do not reintroduce `revalidate`/static exports.
- Deployment-gateway header behavior was verified empirically: browser-visible origin vs. forwarded host mismatch is the deployment default, not an operator error.

## Blockers for public production (updated)

1. ~~Production build smoke test~~ → **partially closed:** the production build ran on real infra (public URL) — and found SEC-20; fix is in-tree, redeploy pending.
2. Restore drill (SQLite + vault.key) on deploy-capable hardware.
3. Accessibility deep pass (axe) + real-device performance metrics.
4. Structured logging / basic observability.

## Round 19 — deployed-URL verification (redeployed URL A + mirror + local)

**Scope:** full QA of the redeployed production URL (`g1r1v8a69mu1-d.space-z.ai`), the public preview mirror, and localhost; fixes for everything found.

**Findings & status**
- ✅ URL A now serves the R18 tree in production: nonce-CSP with full hydration (15/15 scripts nonced, `window.next` live, zero console errors), HSTS present, `/reset` route live, signup → 4-step onboarding → dashboard works end-to-end on the empty DB, throwaway account created **and deleted** (`DELETE /api/account` confirm-gate verified in production).
- ❌→**fixed in-tree, redeploy required** — URL A's database was empty (platform deploy pipeline has no seed step): all demo doors 404. PATCH-26 adds self-provisioning demo data (boot hook + lazy demo-door fallback + strict empty-DB gate + `db/.unipath-seeded` data-loss tripwire). After redeploy, first boot self-provisions.
- ⚠️ Sandbox dev-server wedge (mid-round): the Turbopack dev process spun at ~92% CPU accepting but never answering requests — this took the public preview mirror down with it (the mirror proxies to this sandbox's dev server). `kill + restart` recovered it; both URLs healthy after. Dev-runtime-only fragility; the production standalone build (`next start` / Docker) is the supported serving path.
- ⚠️ Mirror B briefly unreachable was **this wedge**, not an app defect — re-verified fully green afterwards (hydration 39/39 nonced scripts, demo login, like toggle write over public HTTPS, relay `live — connected`, DM cross-URL persistence, Tasks tab, zero console errors).

**Verification evidence (this round)**
- Local golden-path sweep: demo login; TasksBoard subtask toggle round-trip (PATCH-24); readiness → Turn into tasks ("Added 3", DB 12→15 tasks, second run no dupes); profile-strength audit (LLM, 7 weighted factors + narrative); essay coach (LLM rubric 6.4/10, "feedback only — never a rewrite"); DM send via relay (`live — connected`); scholarship compare (honest rows); wellbeing check-in update persisted (mood 3→5, updatedAt verified); community like 112→113; Ember dark theme `rgb(21,21,26)`; 375 px × 7 views scrollWidth exactly 375; zero console errors throughout.
- API negative battery (local): SEC-001 `role` escalation 400 (PATCH+PUT), protected fields 400, invalid enum 400, legit `bio` PUT 200 (PATCH is settings-only by design — "Nothing to update" for wrong-verb probes is correct); CSRF matrix 400/403/400/403; SEC-003 `{}` guards 400 ×8; unauth 401 on private endpoints (posts/universities 200 unauth = public reads by design); student → roster/verification-queue 403; malformed JSON 400; 2.1 MB body 413.
- Fresh-DB provisioning E2E ×2 on throwaway databases (idempotent, no dupes); marker tripwire E2E; 52/52 tests; lint + tsc strict clean.

**Operator takeaways**
- Deployments *must* either ship a seeded database or allow the boot hook to provision one; `UNIPATH_BOOT_SEED=false` for real-data installs.
- If logs ever show `REFUSING to auto-seed`, treat it as a data-loss incident, not a bug.

## Round 20 (2026-10-12) — Master audit per QA_AUDIT_PROMPT.md · verdict **CONDITIONAL GO**

**Scope assessed:** production URL A (R19+PATCH-26 build, already serving the fixed deployment the user pushed), mirror B, local dev — via four parallel audit agents (URL-A browser suite, local+mirror persona/adversarial suite, 33-route static security audit, 16-probe security battery) plus main-session remediation and re-verification. Full dossier: `docs/audit-r20/` (12 deliverables: executive assessment, product map, issue register, user simulation, technical audit, competitive analysis, 32-concept innovation backlog, roadmap, test artifacts, implementation summary, remaining risks, 18 next actions).

**What changed this round (PATCH-27):** cold-start blocker fixed (resurrected `middleware.ts` deleted — Next 16 dual-file conflict had taken local+mirror down), relay restored + documented as mandatory service, posts guards + server-side duplicate-submit dedupe, shared date validation (6 routes, 500→400), **session tokens hashed at rest**, fan-out rate limits, 10 FK indexes, delete-own-post UI, post-length counter. 59/59 tests (was 52), tsc 0, lint 0, secret-scan 0.

**Verified on production this round:** PATCH-26 self-provisioning live (demo door first-try), nonce-CSP hydration, public write paths (post/like/DM), subtask persistence, AI honesty (refusal + engine labels), mobile 375px, zero console errors across ~40 pages.

**Conditions for GO:** (1) redeploy URL A to ship PATCH-27; (2) relay treated as mandatory runtime service in every deployment shape; (3) university/scholarship data continues to be presented as non-authoritative open-data with provenance labels. No P0/P1 remains open; all other findings are roadmap-tracked with owners and acceptance criteria.

**Operator takeaways (updated):**
- The relay (`mini-services/unipath-chat`) is not optional in any deployment shape — compose healthcheck recommended (roadmap I2).
- After any `prisma generate`, bump `PRISMA_REV` in `src/lib/db.ts` (now 18) or long-running dev servers serve stale clients.
- `bun run db:push` wipes sessions once on the tokenHash upgrade — users re-login; this is the intended one-time cost of hashed-at-rest sessions.
