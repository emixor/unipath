# Round 20 — Test Artifacts

## Automated suite (final state)

```
bun test   → 59 pass / 0 fail (142 expect calls, 4 files)   [was 52/0]
bunx tsc --noEmit (strict) → 0 errors
bun run lint (eslint) → clean
```

New this round: `tests/regression-r20.test.ts`
- `parseDateField` contract: parseable→Date, absent/""/null→null, garbage→"invalid" (incl. `17/17/2026`); `dateOr400` returns 400 Response for garbage, no-op for valid/cleared. *(Regression for AUD-01/R20-05.)*
- `requiredId` shapes that used to 500 (undefined/null/42/{}/""/"   ") → null. *(Regression for R20-03.)*
- Session hashing determinism: sha256(token) ≠ token, stable across calls. *(Pins AUD-02/R20-06 scheme.)*

Test-file conventions follow `tests/regression-r17/r18b` (pure-function contracts; route behavior covered by live probe batteries below since the app has no HTTP-mock harness).

## Live probe batteries (executed, results recorded)

**Remediation battery (local, post-fix, session `unipath-r20-main` + curl):**
| Probe | Expected | Result |
|---|---|---|
| Demo login (hashed-session path) | 200 + Set-Cookie | ✅ 200 |
| `DELETE /api/posts {}` | 400 (was 500) | ✅ 400 `A valid post id is required.` |
| `PATCH /api/posts {}` | 400 (was 500) | ✅ 400 |
| `POST /api/tasks {"due":"garbage-date"}` | 400 (was 500) | ✅ 400 `That date could not be read.` |
| `POST /api/offers {"decideBy":"nope"}` | 400 | ✅ 400 |
| `POST /api/recommenders {"due":"junk"}` | 400 | ✅ 400 |
| 3× rapid identical POST /api/posts | 1 row + `duplicate:true` (was 3 rows) | ✅ same id ×3 |
| DELETE own probe post via UI button | row removed, confirm gate | ✅ 3→2 buttons, `__errs:[]` |
| Socket chip after relay fix | "live — connected" | ✅ verified in Messages view |
| Relay route handshake | `0{"sid":…}` | ✅ via `/api/socket-relay?EIO=4…` |
| Session rows at rest | tokenHash only | ✅ columns `[id,tokenHash,userId,device,createdAt,expiresAt]` |
| Composer 2,850 chars | counter visible | ✅ `2850 / 3,000` |
| Onboarding country Select (20-a flake retest) | value registers | ✅ `Netherlands` in combobox |
| Console across all fixes pages | zero errors | ✅ `__errs:[]` everywhere |
| Post-fix dev.log | no errors | ✅ clean |

**Pre-remediation batteries** (evidence for the register): 20-a production suite (hydration/nonce/writes/AI-honesty/mobile), 20-b adversarial battery, 20-d 16-request security battery — all transcribed in `02-ISSUE-REGISTER.md` + `03-USER-SIMULATION.md`.

## Browser scenarios (reproducible)

Stored as ordered steps inside `03-USER-SIMULATION.md` (persona tables + adversarial table). Screenshots: `docs/audit-evidence/urla/` (11) and `docs/audit-evidence/local/` (24). Agent-browser sessions: `unipath-audit-a`, `unipath-audit-b`, `unipath-r20-main`.

## Not tested (honest gaps)

Lighthouse/CWV (no tooling this round) · full axe scan (scheduled S6) · cross-browser beyond Chromium · email webhook live-fire (no provider configured — adapter + log fallback verified in code) · 503-while-provisioning path (production DB already seeded; logic unit-covered by decideSeedAction tests).

## Regression protection going forward

Any change touching `lib/validate.ts`, session hashing, or the posts dedupe must run `bun test` + the curl battery above ( scripted in worklog R20 entry for the next agent).
