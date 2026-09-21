# Roadmap

Shipped (v1, this release) is the full spec floor: onboarding with 8 grading systems, the Atlas with natural-language search + compare + shortlists, scholarship matcher, Command Center (kanban/calendar/timeline/tasks/recommenders), document vault with versions, quarterly roadmaps, the AI counselor suite with graceful degradation, portfolio import/export, feed + stories + matching + real-time DMs + events, wiki, tools, gamification, notifications, settings with GDPR export/delete.

## Next

**Data scale-up (Q1)**
- [ ] `fetch:atlas` ingestion scripts: WHED/univ.cc full dump → 2,000+ institutions with provenance per row
- [ ] US College Scorecard connector (net price, completion rates) and UK HESA connector
- [ ] Meilisearch (or pgvector) adapter behind the existing search interface for instant faceting at scale

**PWA & offline (Q1)**
- [ ] Service worker: offline draft caching for essays, vault documents and the application board
- [ ] Low-bandwidth mode: text-first Atlas rendering under 3G throttling budgets
- [ ] Web Push with the quiet-hours engine already in Settings

**Trust & safety hardening (Q2)**
- [ ] Full moderation dashboard with audit trail UI and appeals flow (data model ready: notifications + audit log)
- [ ] University-email verification flow (badge scaffold exists) with domain allowlist per institution
- [ ] Anti-brigading: velocity checks on likes/comments per thread

**Internationalization (Q2)**
- [ ] ICU message extraction with `next-intl` (dependency already present), en → ar/he RTL pass
- [ ] Locale-aware currency display in the Atlas and cost planner

**Delight queue (from DELIGHT.md, community-nominated)**
- [ ] Decision-day offer comparison helper (multiple offers → side-by-side net cost, aid conditions, visa odds)
- [ ] Timezone-aware study-buddy matching (mutual exam dates + overlapping focus hours)
- [ ] Roommate matcher for committed students, transfer/community-college pathways, apprenticeship tracks
