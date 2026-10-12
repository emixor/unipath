# Round 20 — Implementation Summary

## Files changed (commit `a8c4fd9`)

**Removed**
- `src/middleware.ts` — R19-resurrected legacy gate; Next 16 dual-file conflict blocked every cold start (R20-01).

**Shared infrastructure**
- `src/lib/validate.ts` — added `parseDateField()` + `dateOr400()` (AUD-01).
- `prisma/schema.prisma` — `Session.token` → `Session.tokenHash` (AUD-02); 10 new `@@index` blocks on Application, Task, VaultDoc, Offer, Post, Comment, Message, Notification (AUD-05).
- `src/lib/db.ts` — `PRISMA_REV` 17 → 18 (long-running dev client freshness).
- `tests/regression-r20.test.ts` — new regression suite (see 08-TEST-ARTIFACTS).

**API routes**
- `src/app/api/posts/route.ts` — `requiredId` in PATCH/DELETE (R20-03); 15s same-content dedupe in POST returning the original row + `duplicate:true` (R20-04).
- `src/app/api/tasks/route.ts`, `applications/route.ts`, `offers/route.ts`, `recommenders/route.ts`, `roster/route.ts` — all `new Date(b.*)` call sites → `dateOr400` (6 sites, 500→400).
- `src/app/api/pacts/route.ts` — POST rate limit 10/h (AUD-03).
- `src/app/api/wellbeing/route.ts` — PATCH rate limit 20/h (AUD-03).
- `src/lib/session.ts` + `src/app/api/auth/route.ts` — SHA-256 token hashing end-to-end (create/lookup/logout-revoke); `hashSessionToken` export.

**UI**
- `src/components/views/community.tsx` — delete-own-post button (Trash2, confirm-gated, owner-only, non-anon) + live length counter >2,700 chars with trim notice (R20-09/10).

## Design decisions

1. **Deletion over merge** for middleware.ts: proxy.ts is a verified superset; keeping both is a startup error by definition.
2. **Server-side dedupe over client-only guard**: the client `posting` state was already correct and still lost the race under automation taps; the 15s window is honest (repeat posts allowed later) and stateless.
3. **Hashed sessions with column replacement** (not dual-write): existing sessions are disposable (re-login is one click; demo doors one click); dual-write would keep the raw-token attack window alive for a transition nobody needs.
4. **Rate limits sized by fan-out**, not paranoia: pact-create notifies a human (10/h); wellbeing-share notifies multiple humans (20/h); both far above legitimate usage.
5. **Index selection by query shape** (e.g., `Notification(userId, read, createdAt)` matches the unread-first drawer query; `Task(userId, due)` matches the dashboard triage).

## Verification results (actual)

- `bun test` 59/59 · `bunx tsc --noEmit` 0 · `bun run lint` clean · secret-scan clean.
- Live curl battery: all converted 500s now 400 with consistent JSON; dedupe verified (3 POSTs → 1 id ×3, `duplicate:true`); hashed sessions verified in DB and through login/roster/logout.
- Browser: delete button end-to-end; counter renders; socket chip "live — connected"; onboarding Select exonerated; console zero errors; dev.log clean.
- Local DB reseeded pristine after QA residue cleanup (probe post deleted via the new API path; one seeded Amara post was consumed by the delete-button test — restored by reseed).

## Configuration / migration requirements

- `bun run db:push` executed (Session column replaced; indexes added); **existing sessions across the upgrade are wiped once** — users re-authenticate.
- `UNIPATH_BOOT_SEED=false` remains the operator opt-out; marker semantics unchanged.
- No new environment variables.

## Deployment

1. Redeploy from `a8c4fd9` (or later).
2. First boot after deploy: boot hook seeds only if DB empty (unchanged PATCH-26 behavior); sessions table migration happens via the deploy pipeline's `db:push`.
3. Rollback: `git revert a8c4fd9` + redeploy; the tokenHash→token column revert also wipes sessions (acceptable, same re-login story).

## Remaining failures

None blocking. Open items are roadmap-tracked: R20-12 (ask tool → I3), R20-13/14/15 (→ I4), R20-16 (→ M1), R20-17 (decision pending), R20-18 (→ B2 suffix; partially mitigated today).
