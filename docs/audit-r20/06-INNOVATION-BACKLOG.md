# Round 20 — Feature Innovation Backlog (32 concepts)

Categories per mission §6; every concept lists: problem → experience → MVI (minimum viable implementation) → impact/failure-modes → demand validation. Classification: **QW** quick win · **HI** high-impact · **DF** differentiating · **LT** long-term bet · **EX** experimental/high-risk. Top 12 marked ★ = recommended next builds (ranked).

## 6.1 Personalized decision intelligence

1. ★ **A1 · Free-text "Ask the Counselor"** (QW/HI) — *Problem:* persona P6 failed; no surface for ambiguous questions ("biology vs design?"). *Experience:* one free-text box in Counselor; answers grounded in the Atlas dataset top-24 rows + profile, engine-labeled, ends with "verify with official sources" hedge. *MVI:* new `ask` action in `/api/ai` + one tool card (the grounded ask handler existed in early builds; restore + ground). *Validation:* P6 persona re-run; counselor-tool usage mix. *Failure:* overconfident answers → mitigate with the honesty suffix + retrieval-only data.
2. **A2 · Transparent fit explainers on every university card** (HI) — why this school appears for *you*: 3 factor chips (budget band, field match, level) computed from profile, deterministic and explainable, no probability theater.
3. **A3 · Reach/target/likely portfolio planner** (DF) — application-set resilience score (diversity of selectivity, geography, funding) instead of prestige ranking; warns on all-reach sets. Never guarantees admission.
4. **A4 · Scenario sliders** (HI) — "what if budget drops $5k / GPA +0.2 / add IELTS 7.0" → live re-rank of shortlist with diff highlighting.
5. **A5 · Trade-off radar** (QW) — 2-university overlay (cost/acceptance/field strength/location) as an accessible table+radar pair, not a chart alone.

## 6.2 Adaptive academic preparation

6. **B1 · Diagnostic quizzes per field** (HI) — 10-question placement per subject → weakness map feeding the roadmap quarters. *MVI:* static curated banks per field (open-licensed items), score locally.
7. ★ **B2 · Global honesty suffix + source-refresh discipline** (QW) — every AI answer ends with "verify with official sources"; every dataset record gets `lastVerified` + freshness chip (infrastructure for community re-verification already exists).
8. **B3 · Spaced-repetition exam planner** (HI) — converts roadmap exam tasks into a lightweight review schedule (SM-2-lite, local-only).
9. **B4 · Test-prep resource index** (HI) — curated, license-checked links (official IELTS/SAT/Duolingo pages) per exam with what-to-expect summaries; addresses P5's unmet need.
10. **B5 · Multilingual explanations** (LT) — i18n shell + AI answers in user language; start with the 6 biggest applicant origin languages.

## 6.3 Application operations and reliability

11. ★ **C1 · Dependency-aware deadline graph** (HI) — transcript→readiness→submit chains; auto-detects "your Oxford shortlist needs MAT by Oct 15 but you have no test plan". *MVI:* requirement prerequisites already exist in seed data — render the graph + blockers list.
12. **C2 · Document completeness checks** (QW) — per-application checklist comparing selected university requirements vs vault contents ("TOEFL score doc missing").
13. ★ **C3 · Global 401 interceptor + session re-entry** (QW) — toast "You were signed out" + one-click re-login; closes R20-13's silent failures.
14. ★ **C4 · DM draft mirror** (QW) — reuse the vault localStorage pattern; closes R20-14.
15. ★ **C5 · Deep links + hash routes** (HI) — `/atlas/oxford`, `/offers`, shareable view links; closes R20-15; also enables SEO for university pages later.
16. **C6 · Time-zone-aware deadline radar** (HI) — deadlines rendered in the university's timezone with "closes in 3h your time" urgency; calendar .ics already exists — extend with timezone metadata.
17. **C7 · Recovery plans after rejection** (DF) — "decision: reject" opens a structured next-steps flow (gap year, foundation year, re-application, alternate countries) — the journey stage every competitor ignores.

## 6.4 Scholarship and affordability intelligence

18. **D1 · Funding-gap calculator** (HI) — per university: total cost − matched scholarships − family budget = gap, with "gap too large" honesty warnings and alternative list.
19. **D2 · Scholarship stacking constraints** (QW) — flag when two matched scholarships declare exclusivity (data field + UI note).
20. ★ **D3 · Money as integer cents + FX provenance ledger** (HI, tech) — closes R20-16; every displayed conversion carries its FX source + date (already partially true; finish the migration).
21. **D4 · Affordability-first Atlas mode** (DF) — toggle that re-ranks everything by net cost for *your* budget; the $50-phone user's default view.

## 6.5 Open-source and community features

22. **E1 · `/api/health` + self-host doctor command** (QW) — one JSON (db ok, relay ok, seed state, marker state, version); `bun run doctor` for self-hosters.
23. **E2 · Community data corrections with provenance** (DF) — extends the R17 re-verification queue: any user flags a record → counselor/admin resolves → change log public per record.
24. **E3 · AI-provider disclosure page + self-host adapter registry** (QW) — what leaves the instance, which providers, how to swap; registry of community adapters (Ollama etc.).
25. **E4 · Country guide templates** (HI) — wiki scaffold per country (timeline, terminology, common pitfalls) that communities localize; 7 seeded guides prove the shape.
26. **E5 · Contributor quality via evidence** (LT) — re-verification streaks + citation quality scoring for data editors, not popularity metrics.

## 6.6 Ambitious / unconventional (with honest risks)

27. **F1 · Plan-recalculating dependency engine** (LT) — change one task (e.g., "IELTS moved to Dec") → dependent roadmap quarters, scholarship eligibility, and application checklists recalc with a visible diff. *Risk:* cascading wrong updates — mitigate with preview-then-apply.
28. **F2 · Collaborative counselor/parent/mentor mode with explicit grants** (DF/LT) — extends roster: time-boxed, revocable, per-section read grants; audit log of who saw what. *Risk:* privacy surface growth; strict grants + logging are the mitigation.
29. **F3 · Full offline PWA shell** (HI/LT) — service worker exists (sw.js, offline.html) for vault drafts; extend to read-mostly offline Atlas + dashboard cache. *Risk:* cache invalidation complexity; read-only scope keeps it safe.
30. **F4 · Local-inference AI mode** (EX) — adapter endpoint for Ollama/llama.cpp so a self-hosted instance can run with zero external data flow. *Risk:* quality variance; label honestly as "local model — lower quality, zero data egress".
31. **F5 · Evidence ledger for recommendations** (DF) — every counselor output links the exact dataset rows + profile fields used (retrieval citations), machine-checkable. *Risk:* UX noise; fold behind a "why am I seeing this?" toggle.
32. **F6 · Post-admission transition planner** (DF) — visa checklist, housing, packing, first-90-days tasks after an offer is accepted; completes the journey's missing last mile and naturally feeds alumni stories.

## Anti-bloat guardrails applied

Concepts 2, 5, 13, 14, 15, 22 are shippable in hours-days and close audit gaps. 1, 3, 11, 18, 20, 27, 29, 30 differentiate. Explicitly rejected: social-gamification vanity (streak leaderboards — conflicts with wellbeing ethos), ML admission-probability scores (dishonest precision), scraping official sites without provenance (trust hazard), anything requiring paid infrastructure (mission violation).
