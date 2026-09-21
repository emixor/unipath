# UniPath — Build Worklog

Shared handover document. Every agent: read this first, append your section when done (never overwrite).

---

Task ID: 1
Agent: Z.ai Code (main)
Task: One-shot build of UniPath per master spec — Path (roadmaps, AI counselor, command center, documents, portfolio), Atlas (universities, scholarships, compare, shortlists), People (feed, matching, DMs, events, wiki, tools), design system, auth, gamification, docs.

Work Log:
- Explored scaffold (Next.js 16 + Tailwind 4 + shadcn/ui + Prisma/SQLite on port 3000; websocket demo pattern noted).
- Designed "Scholarly Editorial" system in `src/app/globals.css`: Fraunces + Inter via Google Fonts runtime import, Paper (#FAF7F2) / Ember (#15151A) themes, teal #14524B primary, terracotta #C86B3C accent, hairline tokens, texture-grid, drop caps, density + reduced-motion classes, accent picker via CSS var.
- Prisma schema: 24 models (users w/ per-section visibility JSON, sessions, universities, scholarships, applications, tasks, vault docs w/ versions, recommenders, roadmaps, ai sessions, portfolio, posts/comments/likes/bookmarks, follows, conversations/messages, events/rsvps, badges, notifications, daily activity, wiki). `bun run db:push` OK.
- Seed (`prisma/seed.ts`): 68 universities across 25+ countries with real open-data-derived tuition/living/deadlines/visa/coords; 20 scholarships with eligibility rules; 12 rich demo personas (Amara's full workspace: 5 applications, 6 tasks, 3 docs, 2 recommenders, 4-quarter roadmap, 3 portfolio entries, streak 6, badges); 18 feed posts incl. 3 structured success stories; 8 events; 7 wiki guides; social graph + DMs + notifications. Seed run OK.
- Core libs: `lib/session.ts` (cookie sessions), `lib/grades.ts` (8-system conversion + reference table), `lib/store.ts` (zustand app store + view router), `lib/api.ts`, `lib/types.ts`, `lib/badges.ts` (16 badges), `lib/server-utils.ts` (streaks, badges, notifications), `lib/ai.ts` (pluggable adapter: tryLLM + heuristic twins for audit/estimate/essay/interview/gap + per-university interview banks).
- 20 API routes under `src/app/api/*`: auth (signup/login/demo/logout), profile, universities (NL search + facets), scholarships (explained matching), applications CRUD + kanban moves, tasks, documents (base64 at rest, versioning), recommenders (polite nudges), roadmap, ai (7 actions w/ engine labeling), portfolio (incl. JSON/LinkedIn-CSV/Europass import), posts + comments (like/bookmark/anonymous), people (similar-journey matching), messages (persistence; relay via socket), events (RSVP/waitlist), notifications, dashboard, export (GDPR JSON/printable), account delete, wiki.
- Frontend: landing (editorial split hero + 3 demo logins + signup/login), onboarding wizard (4 steps, live grade conversion + reference table), app shell (sidebar w/ Path/Atlas/People sections, ⌘K command palette, notifications drawer, custom toasts, theme toggle, streak in sidebar, sticky footer), and 18 views: dashboard (greeting, deadline-triage alert, tasks, roadmap preview, feed digest, badge shelf), atlas (search + facets + compare/shortlist hooks), university detail (magazine layout, cost rail, scholarships), compare (attribute table up to 4), shortlist, scholarships (match % + reasons + countdowns), applications (kanban w/ drag + calendar + timeline + tasks + recommenders), documents (autosave vault), roadmap (editable quarters + generate/share), counselor (5 AI tools w/ engine tags + confidence band viz), portfolio (import/export PDF/JSON/public link), community (feed w/ chrono/engagement toggle, anon, stories composer), people (similar journey/mentors), messages (socket.io realtime, typing, optimistic send), events (RSVP/waitlist/iCal/host), tools (GPA converter, cost planner w/ visa-proof math, pomodoro room w/ live presence), wiki (editorial reader), profile (visibility per-section, badges), settings (theme/accent/density/motion, quiet hours, GDPR export/delete).
- Real-time: `mini-services/unipath-chat` (socket.io :3003, rooms `userA::userB`, typing + relay; persistence via main API). Client uses `io('/?XTransformPort=3003')`.
- Fixed during build: lucide `Route2`/`ReportFlag` → `Route`/`Flag`; badges.ts unquoted dashed keys; documents.tsx JSX ternary; `me` shadowing in posts/events routes; scholarships matcher using raw JSON strings; missing opposite relation in schema; invalid-university 400 handling; audit plan empty-state; grounded `ask` handler (top-24 dataset context); lint errors (set-state-in-effect via queueMicrotask, unused imports/disables) — `bun run lint` clean.
- Docs: README (philosophy + quickstart + modules), docs/ARCHITECTURE.md, docs/ROADMAP.md, docs/DELIGHT.md (15 extras), CONTRIBUTING.md, SECURITY.md, CODE_OF_CONDUCT.md, LICENSE (AGPL-3.0), manifest + icon (PWA basics).

Stage Summary:
- App builds, lints clean, homepage 200. All GET APIs smoke-tested 200. AI live with model engine + honest heuristics fallback. Chat relay running on :3003.
- Key decisions: single user route w/ state-based views (per platform rules); SQLite in sandbox with Postgres-ready schema; cookie demo auth with clearly labeled demo accounts.
- Next: agent-browser end-to-end QA, then polish from findings.

---
Task ID: 2
Agent: Z.ai Code (main)
Task: End-to-end QA with agent-browser + fixes; docs; handover.

Work Log:
- Fixed stale seed dates (sandbox clock = Sep 2026): university deadlines now roll forward until future, Amara's application deadlines relative (+9/+11/+13/+58/+90 d) so the deadline-triage banner triggers, roadmap quarters computed from current quarter, exam timelines relative, streak lastActiveDay = today. Reseeded.
- Browser QA (agent-browser):
  * Landing: editorial hero renders; found & FIXED broken hero quote (lucide <Quote> icon used as container swallowed children → real <blockquote>).
  * Demo login (Amara) → dashboard: 6-day streak, 5 apps, "3 deadlines in the next 14 days" triage banner with ordered list; toast system works.
  * Atlas: 68 university cards, facets; university detail links OK.
  * Command Center: kanban 5 columns populated; drag-and-drop Oxford shortlisted→researching persisted to DB (verified via API).
  * AI Counselor: "Language model connected" chip; profile audit ran at 100/100 with 90-day plan; estimate/essay/interview APIs verified via curl with model engine.
  * Messages: socket "reconnecting" on :3000 direct (bypasses Caddy) but "live — connected" via gateway :81; sent message rendered + persisted (verified via API). Chat relay on :3003 healthy.
  * Dark Ember theme + mobile 360px layouts verified via screenshots.
  * New-user journey: signup → 4-step onboarding (Netherlands, CS, 87% → live "3.48 GPA strong band" conversion) → personalized dashboard.
- Recent dev.log: 0 errors. bun run lint: clean. Homepage 200.
- Docs written: README, docs/ARCHITECTURE.md, docs/ROADMAP.md, docs/DELIGHT.md (15 extras), CONTRIBUTING.md, SECURITY.md, CODE_OF_CONDUCT.md, LICENSE (AGPL-3.0), public/manifest.webmanifest + icon.svg.
- Created recurring webDevReview cron (every 15 min) per platform rule.

Stage Summary:
- Acceptance path verified in-browser: landing → login → dashboard triage → Atlas → kanban drag → AI audit → realtime DM → dark/mobile → signup+onboarding.
- Known notes: socket must go through gateway (preview panel path) — direct :3000 socket shows reconnecting, cosmetic only; scholarship/Atlas numbers are open-data approximations with source labels.
- Next-phase ideas: PWA offline drafts, offer-comparison helper, counselor roster workspace, Meilisearch at scale (see docs/ROADMAP.md).

---
Task ID: 3
Agent: Z.ai Code (main)
Task: Status assessment + agent-browser QA → fix found bugs, add Decision Desk (offer comparator) + offline draft mirror, styling detail pass, docs, handover.

Work Log:
- Status check: dev.log clean (all 200s), lint clean, landing healthy. No build failures.
- Browser QA (agent-browser) walked landing → login → dashboard → vault → portfolio → tools → events → wiki → settings → community; posted a real comment end-to-end; console quiet except one a11y warning pair.
- BUG FIXED — document versions were counted as JSON-string length ("69 versions" bug) and `versions.slice(-9)` sliced the *string*, which would corrupt stored version JSON. Rewrote `api/documents` route: safe parse, decode-then-archive, dedupe duplicate autosaves, cap 30, guard missing id (400 not 500).
- BUG FIXED — seed vault docs were stubs (violates zero-stub rule): wrote a full 3-paragraph Common App essay (Lagos/generator narrative), a complete certified WAEC transcript with score table + conversion notes, and a full 10-item activity list; seeded 2 real prior essay versions (draft-2 notes, draft-3 short).
- FEATURE — real version history: `GET /api/documents?id=` returns decoded versions with word counts; vault UI got a History panel (relative times, v-numbering newest-first) with one-click Restore (pre-restore text archived first). Verified via curl round-trip and in-browser.
- FEATURE — Decision Desk (offer comparator): new `Offer` Prisma model + `/api/offers` CRUD with computed honest metrics (gross/net year-1 USD, renewable-aware 4-year projection, visa seasoned-funds estimate, static published FX table); new `OffersView` (editorial cards with superlative ribbons, cost rails, accept/decline/hold, side-by-side table with best-value tinting, add-offer dialog that pre-fills from university data); wired into View union, router, sidebar, ⌘K palette; seeded 2 Amara offers (ASU renewable scholarship, Delft conditional one-time); dashboard `offerNudge` banner links to it.
- FEATURE — offline draft mirror in vault: unsaved text mirrored to localStorage as you type; if a reload catches an unsaved newer draft (3G drop), a recovery banner offers "Apply draft"; online/offline indicator in doc header. Verified: type → reload before autosave → banner → Apply → text back.
- BUG FIXED — Prisma client staleness in long-running dev server (new models undefined): db.ts now version-keys the global client cache (PRISMA_REV); required one dev-server restart (no supervisor → relaunched via `setsid` subshell).
- BUG FIXED — seed cleanup missing `offer.deleteMany()` broke reseeding with FK violation.
- A11Y FIXED — mobile nav Sheet had no SheetTitle; applications dialog missing description; notifications Sheet missing describedby. Console now 0 warnings (Radix requirements satisfied).
- STYLING PASS — editorial triage numerals with hairline separators on dashboard; kanban cards get priority ★ stripe (border-l-accent), offer-state teal tint, hover lift; `text-wrap: balance/pretty` for headings/prose; `html { scroll-behavior: smooth }`; tabular-nums utility. Dark Ember + 375px mobile verified via screenshots.
- Docs: DELIGHT.md +3 items (now 18); README module table updated (Decision Desk row, vault offline mirror).
- Final state: reseeded pristine (both offers pending), all 15 GET APIs 200 (profile 405 = PUT-only, expected), lint clean, dev.log clean, browser console clean.

Stage Summary:
- Acceptance journey still fully green; new Decision Desk completes the applications → decisions → compare loop (Amara's seeded roadmap literally references the "offer helper").
- Key decisions: labeled extremes instead of weighted offer scores (honesty rule); static published FX table (self-hostable); localStorage draft mirror instead of service-worker queue (simple, reliable, no cache invalidation risk).
- Known notes: FX rates are approximations (labeled in UI); dev server now runs as a detached setsid process started manually this session — if the sandbox restarts it, PRISMA_REV prevents stale-client issues; long-run: consider bumping PRISMA_REV to 3 after any future `prisma generate` if a new model 500s in dev.
- Next-phase ideas: essay draft side-by-side diff in counselor, accountability partners, roommate matching, PWA service worker for full offline shell, counselor roster workspace (docs/ROADMAP.md).
