# Architecture

UniPath is a modular monolith: one Next.js 16 (App Router) application with a clear internal layering, plus one small socket.io relay service. This sandbox deployment runs SQLite for portability; the schema is intentionally relational so it lifts to PostgreSQL unchanged.

```
┌────────────────────────────────────────────────────────┐
│ apps/web (this repo)                                   │
│                                                        │
│  src/app/                    routes + API handlers     │
│    page.tsx                  the single user route     │
│    api/*                     20 REST endpoints         │
│  src/components/             design system + views     │
│    views/*                   18 feature views          │
│  src/lib/                    domain logic              │
│    ai.ts                     pluggable AI adapter      │
│    grades.ts                 8-system grade conversion │
│    server-utils.ts           sessions, badges, streaks │
│  prisma/                     schema + seed (open data) │
└──────────────┬─────────────────────────────────────────┘
               │ socket.io over gateway (XTransformPort)
┌──────────────▼─────────────────────────────────────────┐
│ mini-services/unipath-chat   realtime relay :3003      │
│  rooms per conversation, typing + presence only;      │
│  all message persistence goes through the main API    │
└────────────────────────────────────────────────────────┘
```

## Key decisions

**Single user route.** The product is a stateful workspace; views switch client-side through a Zustand store (`src/lib/store.ts`) with a `go(view, params)` navigation primitive. This keeps the app feeling instant and lets the shell own the command palette, notifications and toasts.

**Sessions.** Cookie-backed opaque tokens (`Session` table, httpOnly, SameSite=Lax). Passwords hashed with scrypt (argon2-compatible verifier kept for self-hosters who swap it in). Demo accounts skip passwords by design and are clearly labeled.

**Data model.** 24 Prisma models: users with granular per-section visibility JSON, universities/scholarships (open-data-derived), applications (5-stage pipeline), tasks, vault docs (base64 at rest + version history), recommenders, roadmaps (quarterly JSON), AI sessions (stored/diffable), portfolio, posts/comments/likes/bookmarks, follows, conversations/messages, events/RSVPs, badges, notifications, daily activity (streaks), wiki.

**AI adapter.** `tryLLM()` tries the configured model; every feature has a deterministic heuristic twin (`essayRubric`, `admissionEstimate`, `profileAudit`, `gapAnalysis`, `interviewBank`). Responses carry `engine: "model" | "heuristic"` and the UI labels them honestly. AI sessions persist for diffing and export.

**Search.** The Atlas search is a scoring engine over the dataset: token matching across name/country/fields/languages plus intent heuristics ("cheap/affordable" boosts low tuition, "english" boosts language, "free" boosts sub-$2k tuition). Facets (country, region, field, language, tuition bands, scholarship availability) compose with the query. The `ask` AI action is grounded: it ranks the dataset by the question's tokens and hands only the top-24 to the model with strict anti-invention instructions.

**Real-time.** The Next API owns persistence; the socket relay owns delivery. Rooms are `userA::userB` (sorted). The client emits optimistic sends, reconciles on ack, and shows typing/presence from relay events. The pomodoro shared rooms reuse the same relay.

**Streaks & badges.** `touchStreak()` runs on session boot: consecutive-day tracking via `DailyActivity`, badges awarded transactionally with a notification. 16 badges, all earned by doing; no leaderboards by design.

**Seed pipeline.** `prisma/seed.ts` loads curated open-data rows (Wikidata/univ.cc/Scorecard/HESA-derived) for 68 universities across 25+ countries and 20 scholarships with realistic eligibility rules. To scale to the full 2,000+: `npm run fetch:atlas` (documented roadmap item) ingests WHED + Scorecard CSVs into the same shape; the schema already carries `source` per row for provenance.

## Refresh pipeline (design)

```
WHED/univ.cc ──┐
Scorecard ─────┤→ normalize (slug, currency→USD, fields→taxonomy) → upsert by slug
HESA ──────────┘        │
                  verified human-review queue → publish
```

## Security posture

httpOnly session cookies, per-user authorization checks on every mutation, input size caps, validated university references, honest error messages (no user enumeration beyond signup), rate-limiting hook point documented in SECURITY.md, secrets via environment. GDPR-style export (`/api/export?format=json|pdf`) and permanent deletion (`DELETE /api/account` with typed confirmation).
