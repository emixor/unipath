# UniPath

> Every student's road to university. Free, open-source, and built for the student on a $50 phone over 3G — then for everyone else.

UniPath increases every student's odds of university admission and scholarships — and turns a lonely journey into a social, supported one. Three pillars:

1. **Path** — roadmaps, AI coaching, an application command center, a document vault, portfolio tools
2. **Atlas** — the world's universities and scholarships, searchable and comparable
3. **People** — communities, matching, real-time DMs, events, mentorship, success stories

## Philosophy

- **FOSS forever.** AGPL-3.0. No proprietary dependencies in the core, self-hostable with one command.
- **Free.** No paywalls, no ads, no tracking pixels, no data selling. Telemetry is opt-in and anonymous only (and currently: none at all).
- **Global by default.** Design first for a student in Lagos, Dushanbe or Lima on a $50 phone over 3G.
- **No dark patterns.** A chronological feed option, granular notifications, honest AI labeling.
- **AI assists, never replaces.** It coaches essays but refuses to write them. Admission chances are explained estimates with confidence bands — never verdicts.

## Demo

- **Vercel**: https://unipath-demo.vercel.app/
- **Mirror**: https://g1r1v8a69mu1-d.space-z.ai/
- **Preview Mirror**: https://preview-chat-a20d997b-adf2-4d25-b19c-542efbf49402.space-z.ai/

## Quickstart

Prerequisites: [Bun](https://bun.com/docs/installation) (1.2+). Docker Compose is optional and ships as a working stack (see below).

```bash
# with Docker (recommended for self-hosting — migrations run, demo data seeds on first boot)
docker compose up --build   # → http://localhost:3000

# locally
cp .env.example .env        # sets DATABASE_URL to the local SQLite file
mkdir -p db
bun install --frozen-lockfile
bun run db:generate         # generate the Prisma client
bun run db:push             # sync the schema — non-destructive by default
bun prisma/seed.ts          # seed 68 universities, 20 scholarships, demo people & feed
bun run dev                 # → http://localhost:3000
```

> **Self-provisioning demo data.** A deployment that boots with an *empty* database
> provisions the demo dataset automatically (boot hook + on-demand fallback behind the
> demo doors), so the front door never 404s. Safety rails: it fires only when the user
> table is exactly empty; it never touches a populated database; `UNIPATH_BOOT_SEED=false`
> disables it entirely; and after the first successful seed a `db/.unipath-seeded` marker
> is written — if the database is ever found empty *with* the marker present, the runtime
> and the Docker entrypoint **refuse to silently refill** and log a loud data-loss warning
> instead (delete the marker deliberately to re-provision).

For real-time DMs in local development, start the chat relay in a second terminal:

```bash
cd mini-services/unipath-chat
bun install --frozen-lockfile
bun run dev                 # chat service on its configured port (3003 by default)
```

> **Database safety.** `db:push` intentionally does *not* pass Prisma's `--accept-data-loss`. If Prisma reports a potentially destructive schema change, stop, back up `db/custom.db` **together with** `db/vault.key`, inspect the change, and validate it against a disposable database first. For production upgrades use the checked-in migrations (`bun run db:deploy` → `prisma migrate deploy` — forward-only). `bun run db:reset` is destructive and for local development only. Never seed demo data into a database containing real users. Realtime DMs also work without the relay service — the client falls back to UniPath's same-origin relay automatically (useful in Docker/plain-proxy deployments).

More: [production-readiness audit](docs/production-readiness-audit.md) · [product innovation roadmap](docs/product-innovation-roadmap.md) · [architecture](docs/ARCHITECTURE.md) · [security policy](SECURITY.md)

Sign in with a demo account to explore instantly:

- **amara@unipath.demo** — the full journey: applications, roadmap, stories, streaks
- **yusuf@unipath.demo** — a new member mid-onboarding
- **fatima@unipath.demo** — a verified alumni mentor

## What's inside

| Module | Highlights |
| --- | --- |
| Onboarding | Adaptive wizard, 8 grading systems (US 4.0, %, IB, A-Levels, Abitur, Bac, CGPA-10, Gaokao) with live cross-conversion, test timeline |
| Atlas | Natural-language search ("affordable CS in Europe taught in English"), faceted filters, magazine-style university profiles, side-by-side comparison (up to 4), shortlists, **data-provenance layer** (source + last-verified dates, stale-data warnings after 365 days) |
| Scholarships | Eligibility matching with explained reasons, deadline countdowns, per-profile ranking, one-click .ics export, and a ≤3 side-by-side compare with honest per-row fit (level/country/field/GPA bar/essay) computed from your own profile |
| Command Center | Kanban + calendar + timeline views, deadline triage ("3 deadlines in 10 days — here's the order"), task lists with subtasks, recommender tracker with polite nudges, **per-application readiness checks** (deterministic gap/unknown/note breakdown with remediation actions — never a prediction), **server-side deadline radar** with idempotent stage reminders |
| Decision Desk | Offers compared by labeled extremes (lowest 4-yr net, largest award), renewable-vs-one-time scholarship math, visa funds estimate, side-by-side table, decision countdowns, paste-an-offer-letter import (AI read with pattern fallback — parsed values only prefill after you confirm), pick-2–3 head-to-head dialog with honest per-row winner tints, home-currency display toggle using the published FX table (every converted figure carries its "≈ $X original" provenance) |
| Document vault | Autosave, offline draft mirror, restorable version history with word counts, encoded at rest, reusable across applications, offline sync queue that auto-flushes drafts when the connection returns, draft review handoff (share read-only with your counselor, numbered review rounds with strengths / revisions / one honest sentence, counselor margin notes pinned to exact passages with resolve-by-student, reply threads on every note so reviews read as conversations) |
| Roadmap | Quarterly visual plan, generated from your profile, fully editable and shareable; counselor-shared plan templates — customizable by the counselor before sharing — land as a proposal you accept or decline (accept imports the exact steps as open items you own — nothing touches your roadmap without your say-so) |
| AI Counselor | Profile audit (7 weighted factors), admission estimate with confidence band + factor explanations, essay coach with rubric feedback that refuses to write (reads vault docs directly, server-side), mock interviews with per-university question banks, gap analysis with 90-day plans |
| Wellbeing hub | 20-second daily pace check-in (mood/energy/load), 14-day rhythm strip, honest insights with "MEASURED" provenance, rest-first burnout guardrails, notes journal, consented 7-day rhythm sharing with pact partners (numbers only, notes never, revoke anytime) with a rest-first "say hello" nudge when a partner's shared strip reads heavy — a pacing tool, not a medical one |
| Counselor Desk | Role-aware workspace for counselors: caseload stats computed live from each student's workspace, rule-based attention signals that state why they fired, private session notes and flags, task assignment into student workspaces (with name-provenance and student-owned completion), shareable roadmap plan templates with a full customize-before-sharing editor (retitle, rewrite/reorder/remove steps, retag; student accepts before anything changes), desk insights aggregating your own margin-note history (most-annotated drafts + repeated passages), one-click .ics export of all caseload deadlines, wellbeing pulse gated by the student's own visibility setting, shared-draft review queue with read-only student text, line-anchored margin notes with two-way reply threads (server-verified anchors, student-side resolve), per-student caseload readiness chips + honest distribution card (steady/unknowns/attention from the same engine students see), personal plan presets (save any customized draft, reuse with one click), printable digest |
| Portfolio | Structured entries (Common App aligned), import from JSON/LinkedIn CSV/Europass XML, export to PDF/JSON/public link |
| Community | Feed with chronological/engagement toggle, anonymous posting, threaded comments, bookmarks, structured success stories |
| People | "Similar journey" matching on shared attributes only, verified mentors with slots, study pacts with daily check-in dots, rest-day markers the partner sees (dashed ☕ dot, "the pact keeps running"), and once-a-day gentle nudges, roommate finder with explained trait-by-trait compatibility and pre-drafted intro DMs built from your aligned traits |
| Messages | Real-time DMs over WebSockets: typing indicators, read receipts, report/block |
| Events | Anyone can host — study rooms, AMAs, hackathons, fairs; RSVP + waitlists, iCal export, timezone-aware |
| Tools | Cross-system GPA converter, total-cost planner with visa-proof math, shared pomodoro rooms |
| Trust & safety | Report/block/mute, verified badges, mod audit trail, community guidelines, wellbeing-first copy |
| Gamification | Streaks and milestone badges — never public leaderboards |

## The AI layer (pluggable adapter)

UniPath's AI features run behind an adapter in `src/lib/ai.ts`:

- **Model engine** — any OpenAI-compatible endpoint (the bundled `z-ai-web-dev-sdk` works out of the box; point it at Ollama or an on-prem gateway in a self-hosted deployment).
- **Heuristic engine** — a deterministic, honest rule-based fallback that powers every feature with zero model configured. The UI always labels which engine produced what you're reading (`AI model` vs `rule-based`).

Every AI session is stored, diffable, user-editable and exportable. The essay coach critiques on five rubric axes (hook, structure, specificity, voice, grammar) and hard-refuses to produce prose.

## Design system — "Scholarly Editorial"

Fraunces (display serif) + Inter (UI), warm paper `#FAF7F2`, ink `#1C1B22`, botanical teal `#14524B`, terracotta `#C86B3C`. Dark theme is warm charcoal `#15151A` — never pure black. User customization: accent picker, density, reduced motion. Motion is 150–250ms ease-out, purposeful only, and respects `prefers-reduced-motion`. No purple-gradient heroes, no glassmorphism, no lorem ipsum, no dead buttons.

## Data sources

University and scholarship data is seeded from **open data only**: Wikidata, univ.cc (WHED), US College Scorecard, UK HESA, public fee pages. Figures are annual USD approximations for planning. The bundled dataset covers 68 institutions across 25+ countries; the refresh pipeline (see `docs/ARCHITECTURE.md`) scales to the 2,000+ launch target. The public read-only API (`/api/universities`, `/api/scholarships`, `/api/wiki`) is open by design — the dataset is a public good.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Delight log — features beyond spec](docs/DELIGHT.md)
- [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)

## License

AGPL-3.0 — see [LICENSE](LICENSE). Free forever, like education should be :)
