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
