# UniPath — Product Innovation Roadmap

*Round 14 deliverable per the production-readiness brief, Phase 13A ("Product Innovation, Strategic Thinking, and Feature Development"). Written after a full audit pass; every "implemented" claim below was verified live in the browser and by `bun test`.*

---

## 1. Critical assessment of UniPath's current value proposition

UniPath's core promise — a free, open, honest workspace for the entire university-application journey — is real and largely delivered: 68 seeded universities with cost/deadline/visa facts, an application command center, a document vault with encryption at rest, an AI counselor that refuses to write essays, a counselor desk, pacts and community.

The critical gap this round exposed: **the product told students what exists (universities, deadlines, costs) but not where *they* stood**. A student could track five applications and still have to answer, entirely on their own: "Am I actually ready for this one? What's missing? What do I do first?" That question — not university discovery — is the weekly-return moment, and it was unanswered. A related credibility gap: the Atlas asserted facts (tuition, deadlines) with no visible provenance or freshness, the exact failure mode that destroys trust the first time a student discovers a stale deadline.

**Post-round assessment:** the readiness engine (§5, F1) and provenance layer (§5, F2) close the two largest gaps. UniPath now answers "where do I stand, and what do I do Monday morning?" deterministically and honestly.

## 2. Principal user problems and unmet needs identified

1. **Readiness is invisible.** Students track applications but have no per-university view of what's satisfied, what's missing, and what's unknowable from their profile.
2. **Data trust is asserted, not shown.** Nothing displayed where a fact came from or when it was last checked; stale data was indistinguishable from fresh.
3. **Deadlines notify only if you look.** Reminders existed in the UI but were not generated server-side; a student who didn't log in during deadline week was silently unprotected.
4. **Cross-feature staleness (from §G of the brief):** a profile with no grades made every downstream comparison meaningless, and nothing told the student that adding grades would unlock value.
5. **Mobile brittleness:** tab rails and grid layouts on the Command Center and Messages overflowed 375px screens — the exact device class the product is built for ($50 Android + 3G).

## 3. Idea portfolio — 24 distinct ideas, prioritized

Scoring model: `Priority = (UserValue × Frequency × StrategicFit × Confidence) / (Cost × Risk)`, each factor 1–5, judged honestly (Confidence capped at 3 where no user data exists — hypotheses, not validated facts).

| # | Idea | V | F | Fit | Conf | Cost | Risk | Priority | Verdict |
|---|------|---|---|-----|------|------|------|----------|---------|
| 1 | **Per-application readiness engine** (deterministic gap/unknown/note breakdown + remediation) | 5 | 4 | 5 | 4 | 3 | 2 | **P0** | ✅ Implemented (F1) |
| 2 | **Data provenance layer** (verifiedAt, source display, stale warnings) | 4 | 4 | 5 | 5 | 1 | 1 | **P0** | ✅ Implemented (F2) |
| 3 | **Server-side deadline radar** (idempotent stage notifications + dashboard strip) | 4 | 5 | 5 | 4 | 2 | 2 | **P0** | ✅ Implemented (F3) |
| 4 | Mobile layout hardening (tab rails, grid min-width fixes) | 4 | 5 | 5 | 5 | 1 | 1 | **P0** | ✅ Implemented (F4) |
| 5 | Counselor-editable plan templates saved as personal presets (persistence beyond per-share customization) | 3 | 3 | 4 | 3 | 2 | 1 | P1 | Deferred — per-share customization shipped in round 12; presets need a storage model + review |
| 6 | Student-side annotation of counselor review letters (symmetry) | 3 | 3 | 4 | 3 | 2 | 1 | P1 | Deferred — requires DocReview status flow redesign |
| 7 | Multi-select scholarship compare mirroring the offer dialog | 3 | 3 | 3 | 3 | 2 | 1 | P1 | Deferred — offer comparator exists; scholarships need amount normalization first |
| 8 | Explainable eligibility explorer on university pages ("you satisfy 4 of 6 on-file requirements" pre-shortlist) | 4 | 3 | 5 | 3 | 3 | 2 | P1 | Deferred — readiness engine is the core; surfacing it pre-shortlist is a UI extension |
| 9 | Offer comparator with home-currency conversion at decision time | 2 | 2 | 4 | 4 | 2 | 2 | P2 | Already exists (Decision Desk, round 11) |
| 10 | Caseload digest email for counselors | 3 | 2 | 3 | 2 | 3 | 3 | P2 | Rejected for now — no email provider in self-hosted default; would violate zero-external-dependency principle |
| 11 | Requirement-change detection (diff Atlas data versions, notify affected students) | 4 | 2 | 5 | 2 | 4 | 3 | P1 (later) | Deferred — requires data versioning (needs verifiedAt history), the provenance layer is step 1 |
| 12 | Application-plan generator from readiness gaps ("turn these 6 gaps into sequenced tasks") | 4 | 3 | 5 | 3 | 3 | 2 | P1 | Partially delivered — readiness actions are hand-addable; auto-task-generation needs product decision on task-spam control |
| 13 | Budget scenario slider (what if I got a $10k scholarship / lived off-campus) | 3 | 2 | 3 | 3 | 2 | 1 | P2 | Deferred — cost planner exists in Tools; scenario version needs design pass |
| 14 | Timezone-aware study-partner matching for pact pacts across hemispheres | 2 | 2 | 4 | 3 | 2 | 1 | P3 | Deferred — matching exists; timezone display is polish |
| 15 | Interview question bank by program | 3 | 2 | 3 | 2 | 3 | 2 | P2 | Deferred — content problem, not engineering; needs sourced questions |
| 16 | Language-exchange matching | 2 | 2 | 3 | 2 | 2 | 2 | P3 | Rejected — adjacent to purpose; community features already cover connections |
| 17 | Gap-year planner | 2 | 1 | 2 | 2 | 3 | 2 | P3 | Rejected for now — roadmap system generalizes to it; no evidence of demand |
| 18 | Transfer-pathway mapping | 3 | 2 | 3 | 2 | 4 | 3 | P3 | Deferred — data model lacks transfer-credit relationships |
| 19 | Vault document readiness checklists per university | 3 | 3 | 4 | 3 | 2 | 2 | P1 (later) | Partially delivered — readiness checks doc kinds for progress-stage applications |
| 20 | Wellbeing pact-goal pause banner ("partner resting — hold the space") | 2 | 2 | 4 | 3 | 1 | 1 | P3 | Deferred — rest days shipped round 12; banner is a small addition |
| 21 | Service-worker background sync for the vault queue | 2 | 2 | 3 | 2 | 3 | 3 | P2 | Deferred — offline drafts already cached; background-sync needs a real offline API audit |
| 22 | Knowledge graph linking qualifications ↔ program requirements ↔ scholarships | 4 | 2 | 5 | 1 | 5 | 4 | P2 (ambitious) | Deferred — the readiness engine IS its deterministic v1; graph needs much richer program data |
| 23 | Counselor-side readiness overviews for the caseload | 3 | 3 | 4 | 3 | 2 | 2 | P1 | Deferred — natural next round; desk already aggregates deadlines/flags |
| 24 | Cohort anonymity-preserving stats ("42 students like you applied here last cycle" — only if data ever exists) | 4 | 2 | 4 | 1 | 5 | 5 | Rejected | Fabrication risk without real data; violates the honesty contract outright |

## 4. Three product directions compared

**Direction A — "The Trustworthy Atlas":** invest in data quality, provenance, verification workflows, change detection. *Bet:* students choose UniPath because its facts can be trusted more than aggregator sites. *Pros:* differentiating, defensible, compounding. *Cons:* slow, content-ops heavy, hard to demo. *Verdict:* necessary foundation but insufficient alone — data without personalization doesn't create a weekly-return habit.

**Direction B — "The Readiness Copilot":** invest in deterministic personalization — readiness, gap remediation, planning. *Bet:* students return weekly because the product knows where they stand and tells them what to do next. *Pros:* directly answers the #1 unmet need (§2.1), works entirely on already-collected data, zero fabrication risk when built on the honesty contract, compounds with Direction A (readiness is only as good as the facts beneath it). *Cons:* depends on profile completeness (mitigated by "unknown" states that *motivate* completion).

**Direction C — "The Application Social Network":** double down on community, matching, events, stories. *Bet:* network effects retain students. *Cons:* cold-start fragile, moderation cost, weakest link to the core job; the community layer already exists at the right weight.

**Selected: Direction B as the round's spine, built on top of A's foundation.** B is the highest-value, most-feasible, most-honest direction, and features 1–3 form a coherent workflow: *the radar tells you when, readiness tells you what, provenance tells you how much to trust it.* Direction A continues as the enabling layer (provenance shipped; change detection deferred to §3.11). C stays at its current, deliberately-light weight.

## 5. Selected features — reasoning, implementation, verification

### F1 — Application Readiness Engine (P0, differentiating core)
- **Problem/Outcome:** students couldn't see per-application standing → a deterministic, explainable breakdown of deadline / academics / tests / budget / field / documents / tasks with concrete actions.
- **Journey:** Dashboard radar card → Command Center card "readiness" → dialog with per-check status (`ok | note | gap | unknown`), detail with the student's actual numbers, actions, verdict, provenance banner.
- **Honesty contract (enforced by code + tests):** cohort averages can only produce `ok`/`note` — never `gap` (averages aren't cutoffs); missing profile data is always `unknown` paired with how to fix it; verdicts never predict admission (regex-scanned in tests); manual process steps ("Interviews") are surfaced as unknowable rather than scored.
- **Files:** `src/lib/readiness.ts` (pure engine, 380 lines, fully typed), `src/app/api/readiness/route.ts` (ownership-scoped), `src/components/views/applications.tsx` (dialog), `src/components/views/dashboard.tsx` (radar), `tests/readiness.test.ts` (27 tests).
- **Verification:** 27/27 bun tests; live browser walk as Amara (Oxford dialog renders all four statuses); security probes — unauth 401, bogus id 404, **cross-student id 404**; radar regression: duplicate React key bug found in QA, fixed, covered by an id-uniqueness test.

### F2 — Data Provenance Layer (P0, trust infrastructure)
- **Problem/Outcome:** facts carried no origin or freshness → every university now has `verifiedAt` (schema + deterministic seed: most fresh, 7 deliberately stale >365d so the warning is observable); university detail shows source + last-verified footer and a **stale-data warning banner**; Compare gained a "Data verified" row; readiness surfaces the same provenance.
- **Files:** `prisma/schema.prisma` (+`verifiedAt`, PRISMA_REV 12), `prisma/seed.ts`, `src/components/views/university-detail.tsx`, `compare.tsx`, `src/lib/types.ts`.
- **Verification:** live walk — Cambridge (506d) shows the stale banner + footer; fresh universities show source + date; compare row renders "168d ago / 477d ago (STALE)".

### F3 — Deadline Radar (P0, reliability)
- **Problem/Outcome:** reminders existed only in UI → server-side stage scan (T-30/14/7/1/0) with **catch-up semantics** (tightest applicable stage; earlier stages never backfill-spam) and **per-(application,stage) idempotence via dedupe refs** — timezone shifts, refreshes, and concurrent tabs cannot create duplicates.
- **Files:** `src/lib/deadline-radar.ts`, wired into `/api/dashboard` (failure-isolated: radar can never take the dashboard down).
- **Verification:** live probes — 3 dashboard calls → 4 unique deadline notifications, **0 duplicates**; stage unit tests (incl. boundary cases 8d→t14, 2d→t7).

### F4 — Mobile hardening (P0, access equity)
- **Problem/Outcome:** Command Center tab rail (498px) and Messages grid (772px) overflowed 375px screens; radar action lists could push width.
- **Fixes:** scrollable tab rail (`.tab-scroll`), `min-w-0` grid children + `break-words` in DM bubbles, wrapped radar action spans, radar card corner-wash polish.
- **Verification:** full-view walk at 375px — all views scrollWidth exactly 375.

### Definition of done & success criteria (hypotheses to validate with real usage)
- *Fewer steps to answer "what's missing?":* from 5+ manual cross-references to one dialog — **measured: 1 click from any kanban card**.
- *No duplicate reminders* — **measured: 0 across repeated calls**.
- *Stale data visible* — **measured: 7 universities demonstrably flagged**.
- *Readiness adoption* — hypothesis: students with ≥1 application open the readiness dialog ≥1×/week. Validate via anonymous interaction counters once privacy-preserving metrics land (none exist today — stated, not claimed).

## 6–7. Implementation summary & test evidence

Changed/added: `src/lib/readiness.ts`, `src/lib/deadline-radar.ts`, `src/app/api/readiness/route.ts`, `src/app/api/dashboard/route.ts`, `src/components/views/{applications,dashboard,university-detail,compare,messages}.tsx`, `src/lib/types.ts`, `prisma/schema.prisma` (rev 12), `prisma/seed.ts`, `src/app/globals.css` (readiness/provenance/tab-rail layers), `tsconfig.json` (tests excluded from app tsc gate), `tests/readiness.test.ts`.

| Check | Command/Method | Result |
|---|---|---|
| Unit tests (engine + radar) | `bun test tests/readiness.test.ts` | **27 pass / 0 fail** |
| Types (strict) | `bunx tsc --noEmit` | clean |
| Lint | `bun run lint` | clean |
| Readiness API authz | curl probes (unauth/own/bogus/cross-student) | 401 / 200 / 404 / **404** |
| Radar idempotence | 3× dashboard GET + DB groupBy | 4 unique refs, 0 dupes |
| Stale-data UI | agent-browser, Cambridge detail + Compare | banner + footer + "(STALE)" row |
| Readiness UI | agent-browser, Oxford dialog (Amara) | all 4 statuses render, provenance footer |
| Mobile 375px | agent-browser set viewport 375 812, 10-view walk | scrollWidth 375 everywhere |
| Dark mode | agent-browser `.dark` + screenshots | correct contrast |
| Browser console | error listener across 11 views | 0 errors (1 React key error found pre-fix, re-verified clean) |
| Regression test for every fixed bug | duplicate-key id-uniqueness; stage boundaries | both in suite |

## 8. Deferred or rejected (with reasons)

See verdicts column in §3. Notable rejections: #24 (cohort stats — fabrication risk without data), #10 (email digests — breaks zero-external-dependency default), #16 (language exchange — adjacent to purpose). Deferrals are sequenced, not dead: #8, #12, #19 are natural extensions of the readiness engine; #11 requires provenance history (now possible — `verifiedAt` exists); #23 extends the desk.

## 9. Dependencies, risks, costs, unresolved product decisions

- **Data freshness ops:** `verifiedAt` is set by the seed; a self-hosted instance needs a human/CI process to re-verify. *Unresolved decision:* who owns re-verification in a community deployment.
- **Test-line parsing is heuristic.** Free-text requirements ("IELTS 6.5–7.0") parse for common patterns; unknowns fall to `manual`/`unknown` states honestly. Cost: occasional over-caution. Risk: accepted and test-covered.
- **Radar timezone semantics:** day math uses the server's UTC day ceiling; a student 6+ timezones off may see a reminder hours early/late. Never duplicates; acceptable for v1, documented.
- **Profile completeness drives readiness value** — users who skip grades/budget see mostly `unknown` states (by design). *Unresolved decision:* whether onboarding should weight these fields more.
- **Rate-limit/presence remain per-process** (in-memory) — documented residual from round 13; unchanged.

## 10. Longer-term roadmap

- **Immediate (next round):** counselor-side readiness overviews (#23); readiness→task auto-generation with anti-spam (#12); scholarship-compare (#7); rest-day dashboard banner (#20).
- **Next stage:** requirement-change detection on provenance history (#11); readiness pre-shortlist surface (#8); per-university vault checklists (#19); counselor plan presets (#5).
- **Ambitious:** knowledge-graph readiness (#22) once program-level data deepens; offline-first vault sync (#21); data-quality dashboard for instance operators prioritizing stale universities.
- **Deliberately NOT building:** admission prediction of any kind; anything requiring external paid services; features that fabricate certainty the data can't support.
