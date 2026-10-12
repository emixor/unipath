# Round 20 — Prioritized Roadmap

Ordered to minimize rework; dependencies noted. Complexity: S/M/L/XL.

## Immediate (0–1 week): blockers & safety

| # | Initiative | Solves | Complexity | Acceptance criteria | Tests |
|---|---|---|---|---|---|
| I1 | **Redeploy URL A with R20** | Ships PATCH-27 (session hashing, posts guards, dates, UI fixes) | S | Production serves hashed sessions; probes green; demo doors 200 | Post-deploy probe battery (re-run R20 matrix) |
| I2 | **Relay hardening** — healthcheck + auto-restart in compose; README "mandatory service" note verified | R20-02 class outages | S | `docker compose up` brings relay up; compose healthcheck fails loudly | Compose up/down drill |
| I3 | **A1 Ask-the-Counselor MVP** (from backlog) | Persona P6 gap — the audit's clearest product failure | M | Free-text box grounded in Atlas rows; engine label; honesty suffix; P6 persona re-run PASSES | API test: ask action returns grounded + hedged output; adversarial: false-premise + out-of-scope |
| I4 | C3/C4/C5 quick closes (401 toast, DM draft mirror, hash routes) | R20-13/14/15 | S–M | Each verified in browser; zero console errors | Regression per item |
| I5 | Rollout/rollback | Safe revert path | S | `git revert a8c4fd9` + redeploy documented in PATCHLOG; db push reversal documented (tokenHash column drop safe, sessions re-created on login) | Documented drill |

## Short term (1–4 weeks): core experience

| # | Initiative | Why | Complexity |
|---|---|---|---|
| S1 | C1 dependency-aware deadline graph | Turns planning from lists into reasoning; uses existing requirement data | M |
| S2 | C2 document completeness checks | Direct student-value; vault already structured | M |
| S3 | B2 freshness chips + lastVerified on all dataset records | Trust infrastructure; feeds E2 corrections | M |
| S4 | D1 funding-gap calculator | Completes affordability story started by Decision Desk | S |
| S5 | A2 fit explainers | Personalization becomes visible + explainable | S |
| S6 | WCAG 2.2 AA automated audit (axe) + fixes | Mission requirement; closes the "not tested" gap honestly | M |
| S7 | E1 `/api/health` + doctor | Ops maturity, self-host confidence | S |
| S8 | Lighthouse baseline + bundle audit | Establishes real perf numbers (currently honestly unmeasured) | S |

## Medium term (1–2 months): differentiation

| # | Initiative | Why | Complexity |
|---|---|---|---|
| M1 | D3 money-as-int-cents migration + FX provenance ledger | Data integrity before scale | M |
| M2 | A3 portfolio resilience planner + A4 scenario sliders | The "decision intelligence" leap | L |
| M3 | B1 diagnostics + B3 spaced repetition + B4 test-prep index | Academic preparation pillar (today the weakest journey stage) | L |
| M4 | E2 community corrections with public change log | Data public good flywheel | L |
| M5 | F2 collaborative mode (counselor/mentor grants) | Unlocks the B2B-adjacent wedge research identified | L |
| M6 | F6 post-admission planner | Completes the journey's last mile | M |

## Long term (quarter+): strategic

L1 — F1 plan-recalculating dependency engine (XL) · L2 — F3 full offline PWA shell (L) · L3 — F5 evidence ledger (M) · L4 — B5 multilingual (XL) · L5 — F4 local-inference mode (L) · L6 — E5 contributor evidence scores (L).

## Sequencing logic

I-batch ships safety + the failed persona immediately. S1/S2 ride existing data structures (requirements, vault) before M-batch schema changes (M1) so migrations happen once. Accessibility (S6) and perf baseline (S8) are scheduled *before* feature-differentiation so the floor is verified, not assumed. M2+ depends on A1/A2 having primed the counselor stack. F-class items wait for the community (E-batch) to exist.
