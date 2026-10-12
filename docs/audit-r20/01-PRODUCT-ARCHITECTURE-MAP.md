# Round 20 — Product & Architecture Map (verified current-state)

## Stack (verified in tree)

- **Next.js 16 App Router** (Turbopack dev), TypeScript strict, Tailwind 4 + shadcn/ui (New York) + Lucide; "Scholarly Editorial" design system (Paper/Ember themes, teal #14524B / terracotta accent, density + reduced-motion tokens).
- **Prisma + SQLite** (`db/custom.db`), 37 models, 10 indexes added R20, cascade discipline uniform; `PRISMA_REV`-keyed client cache for long-running dev.
- **Auth**: custom cookie sessions (256-bit CSPRNG, HttpOnly/SameSite=Lax/Secure-in-prod, SHA-256-hashed at rest), scrypt passwords, single-use hashed reset/verify tokens, breached-password screen, generic enumeration-safe responses.
- **Edge**: `src/proxy.ts` — Layer-1 Sec-Fetch-Site + Layer-2 Origin↔Host CSRF, 2MB API ceiling, per-request nonce CSP (prod: strict-dynamic, no unsafe-inline); non-CSP security headers (HSTS, COOP, XFO DENY, nosniff, Referrer-Policy, Permissions-Policy) in next.config.ts.
- **AI**: pluggable adapter (`lib/ai.ts`) — LLM when configured, deterministic heuristic twins otherwise; 7 actions; engine labels + provenance lines are part of the response contract.
- **Realtime**: `mini-services/unipath-chat` (socket.io :3003) — handshake auth against `/api/socket-auth`, sorted-id DM rooms, sender-integrity stamping; same-origin polling relay route (`/api/socket-relay`) for gateway-less shapes; client dials `io('/?XTransformPort=3003')` then falls back.
- **Ops**: `src/instrumentation.ts` boot seed (additive-only, gated, tripwire), Docker compose stack, secret-scan script, 59 bun tests.

## Verified feature inventory (statuses per mission §1.1)

**Implemented & verified (browser, this round unless noted):** landing + demo doors + signup → 4-step onboarding (live grade conversion + reference table) · dashboard (triage banner, tasks, pact card, wellbeing strip, offer nudge) · Atlas search/facets/university detail (provenance labels) · compare ×4 · shortlist (persists) · scholarships (match % + reasons + countdowns) · applications kanban (drag persists) + tasks with subtask round-trip (production) + recommenders · vault (versions, diff, offline draft mirror, encrypted at rest) · roadmap (quarters, presets, proposals) · counselor 6 tools (engine labels; essay coach refuses ghostwriting) · Decision Desk (offer CRUD, net/projection math, currency toggle) · community (feed modes, stories, anon, comments, likes, bookmarks, delete-own-post R20) · people (similar journey, mentors) · pacts (week dots, check-in, nudges, rest-day) · messages (live chip, persistence, block/report) · events (RSVP/waitlist/iCal) · wiki (review labels) · tools (GPA converter, cost planner w/ visa math, pomodoro presence) · wellbeing (check-ins, rhythm strip, MEASURED insights, consent-gated sharing) · settings (themes/accents/density/motion, quiet hours, GDPR export, typed-DELETE) · roster (counselor caseload, readiness digest, task assignment, moderation queue) · /reset lifecycle · PWA basics (manifest, sw.js offline shell for vault).

**Backend implemented, UI-limited:** none outstanding (earlier-round findings all wired).

**Mocked/hardcoded:** none. Seed data is open-data-derived with provenance labels and idempotent self-provisioning — labeled approximations, not stubs.

**Missing (roadmap):** free-text ask tool (A1/I3), test-prep content (B4), offline full shell (F3), multilingual (B5), community corrections change-log (M4).

**Data flows:** UI (client store `lib/store.ts` + `lib/api.ts`) → 33 route handlers under `src/app/api/*` (validate → authz → Prisma; notification/badge/streak side-effects via `lib/server-utils.ts`) → SQLite. Realtime bypasses persistence (relay) but every message POSTs through the main API. AI requests flow UI → `/api/ai` → adapter → provider|heuristic → labeled response. Export → client JSON/CSV/printable. Relay auth: socket handshake → server-to-server `/api/socket-auth` verification.

## Product scope (evidence-based)

- **Primary users:** self-directed applicants (16–26) across 25+ countries, especially non-US systems and budget-constrained; secondary: independent counselors/small schools (roster).
- **Undergrad-dominant today** (seed skew bachelor); master/PhD represented in Atlas but matching depth is bachelor-first.
- **"Fully free" operationally:** no paywall, no ads, no lead-gen, no telemetry; AI costs borne by the deployer (hosted instance included; self-hosters can run zero-cost heuristics).
- **"Open source" operationally:** AGPL-3.0, full source in repo, no mandatory API keys, `docker compose up` self-host, data export/delete — reproducible setup verified by two fresh-DB provisioning E2E drills (R19) plus this round's boot-seed observation.
