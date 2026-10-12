# UniPath FEATURES — R21 expansion status

Mapping of the four suggestion files (CLAUDE_SUGGESTIONS.md, DEEPSEEK_SUGGESTIONS.txt,
GPT_SUGGESTIONS.md, QWEN_SUGGESTIONS.md) plus our own ideas onto the current build.
Classification: **Verified** (working + browser-verified) · **Implemented-not-verified** ·
**Deferred** (documented reason) · **Pre-existing** (already in the product before R21).

The four files agree on far more than they disagree; where they conflicted, the
privacy-preserving / honest-data option won (e.g. no numeric "Chance Me" score —
banded explained estimates only; no invented test dates — cadence registry only).

## R21 — shipped this round (all Verified by two-agent browser QA)

| # | Feature | Source | Where |
|---|---------|--------|-------|
| 1 | **Ask the Counselor** (free-text, grounded in the Atlas dataset, honest no-model fallback) | GPT §12 unified assistant · DeepSeek "Explain my path" · R20 audit P6 gap | AI Counselor → Ask |
| 2 | **Essay story-mining** (brainstorm 4 angles from opted-in portfolio/vault sources; save to Vault; never drafts) | Qwen 4.1 · GPT §11 | AI Counselor → Story mining |
| 3 | **What-if simulator** (sandbox explained-estimate deltas; adopt = tasks; no probability claims) | GPT §9 | AI Counselor → What-if |
| 4 | **Recommender-request drafts** (ask / follow-up / thank-you; copy-and-edit; nothing auto-sent; follow-up task support) | Qwen 4.2 · GPT §17 | Recommenders (draft API `reco-draft`) |
| 5 | **Financial-aid appeal drafts** (grounded in the real offer row; draft-only) | DeepSeek | Decision Desk → Draft aid appeal |
| 6 | **Study-plan engine** (weekly skeleton anchored to exam date; no question bank) | Qwen 2.4 · Claude P8 · DeepSeek | Planner → Test prep |
| 7 | **Test-date registry** (8 exams, cadence + typical fees + official links, all `unverified`; registration reminders labeled assumed-lead) | Qwen 2.4 · Claude P8 | Planner → Test prep |
| 8 | **Planner calendar** (applications + scholarships + tasks + events; .ics export; stacking detection; per-item reminders as real tasks) | Claude P2 · DeepSeek · Qwen 2.4 | Planner |
| 9 | **My exams timeline** (persisted, countdowns, remove) | Claude P8 | Planner → My exams |
| 10 | **University reviews & Q&A** (anonymous-by-default, verified badges, likes, comments, report→moderation, 10/h limiter, per-surface dedupe) | Qwen 3.2 | University detail |
| 11 | **Application-fee provenance block** (null = "check official page", never guessed; waiver notes) | Qwen 2.1 · Claude P1 provenance rules | University detail |
| 12 | **Fee tracker + totals strip** (fee status per application: unpaid/paid/waiver-requested/waived; dollar sums from recorded fees only) | Qwen 2.1 | Command Center |
| 13 | **Funding-gap scenarios** (as-offered / if-conditional-fails / no-aid; conditional aid never counted as money) | Claude P3 · GPT §7/§16 · DeepSeek | Decision Desk |
| 14 | **Offer-conflict detector** (decision-clash ≤5 days, conditional-aid, missing decide-by — deterministic) | GPT §29 "hidden-cost / offer-conflict" | Decision Desk |
| 15 | **List-balance gauge** (deterministic reach/target/likely from published figures; honest `unknown`; "not a prediction") | Qwen 4.4 · Claude P5 | Dashboard + Shortlist-ready lib |
| 16 | **Do-this-next card** (deterministic next-best-action engine, previously unwired) | GPT §29 · R20 backlog | Dashboard |
| 17 | **Roadmap progress visualization** (journey % + per-quarter bars) | DeepSeek | Dashboard |
| 18 | **Structured mentorships** (request/accept/decline/close/withdraw, goal + cadence, shared session log with per-entry delete, weekly check-in nudge) | Qwen 5.2 · Claude P9 | People |
| 19 | **Family & mentor read-only link** (tokenized, scoped, expiring, revocable, view-counted; never messages/journal/wellbeing/essays) | Claude P10 · Qwen 6.1 | Settings → Family & mentor summary; /share/[token] |
| 20 | **Privacy dashboard** (every shared surface + real toggles + what-we-collect + AI disclosure) | DeepSeek · Qwen 6.3 · GPT §18 | Settings |
| 21 | **Cohort report with min-cell rule** (aggregates only when n≥5, server-enforced) | Qwen 6.2 | Counselor Desk |
| 22 | **Caseload announcements** (5/h, kind "announce") | Qwen 6.2 | Counselor Desk |
| 23 | **Notification categories** (persisted opt-outs; drawer filter + muted-count footer) | Qwen 1.1 (partial: in-app only) | Settings + drawer |
| 24 | **Silent-401 toast** (R20-14 quick close) | R20 audit | app-shell + lib/api |
| 25 | **DM draft mirror** (R20-17 quick close; localStorage per conversation) | R20 audit | Messages |
| 26 | **/api/health** (db latency + chat-relay TCP probe) | R20 audit | ops |
| 27 | **Data-export v2** (adds mentorships, shared-link metadata, offers, recommenders) | Qwen 6.4 (partial) | /api/export |
| 28 | **Seed single-flight fix** (CLI wrapper vs module self-invocation race) | found in-house | src/lib/seed.ts |

## Pre-existing (requested by the files; already shipped in earlier rounds)

- Roadmap + tasks + applications workspace, subtasks, counselor task handoff (Claude P2 core)
- Scholarships with eligibility fields + match reasons + .ics (Claude P2/P3; DeepSeek)
- Banded admission estimate with factor explanations ("Chance Me" done honestly — no single number; Claude P5 rule)
- Essay coach with rubric + ghostwriting refusal (Claude P6 · GPT §11 hard rules)
- Mock interview with per-university banks (Claude P6)
- Gap analysis + profile audit + readiness engine + "turn into tasks" (Claude P4)
- Atlas compare (up to 4) + shortlist + saved data provenance/trust engine (Claude P1/P7; GPT §5)
- Offer parse + Decision Desk + FX + visa-funds figure (GPT §16 core)
- Community feed, anonymous-by-default, stories, DMs over WebSocket relay, events, wiki (Qwen 5 · Claude P9 base)
- Reports/blocks/moderation queue (Claude P9 safeguards · GPT §15)
- Data-flag (stale-data) reporting + verification queue (Claude P1 · Qwen 3.3 foundation)
- Document vault: AES-256-GCM at rest, version history, offline draft queue (GPT §6/§18)
- PWA service worker + offline shell; API responses never cached (DeepSeek · Qwen 1.2 principles)
- Data export (JSON/CSV/print), confirm-gated account deletion (Qwen 6.4 partial · Claude privacy rules)
- Badges/streaks/pacts/focus timer/roommate matcher (DeepSeek gamification)
- Counselor desk: roster, caseload readiness, session notes, digest export (Qwen 6.2 base)
- Docker self-hosting + boot self-provisioning + data-loss tripwire (GPT §20 spirit)

## Deferred — with reasons (revisit queue)

| Feature | Source | Why deferred here |
|---------|--------|-------------------|
| Web Push (VAPID) + quiet-hours enforcement | Qwen 1.1 | Needs VAPID key infra + a scheduler; in-app categories + deadlines radar already cover the loop. Env-dependent, additive later. |
| Offline Atlas packs (SW cache namespace) | Qwen 1.2 | SW currently never caches APIs by design; packs need a size budget + LRU + staleness UI. Next candidate. |
| Full i18n + RTL | Qwen 1.3 · Claude P10 | Entire UI is inline English; externalizing every string is a dedicated round. Architecture notes: dictionary module + `<html lang/dir>`; do NOT half-ship. |
| Reminder bridges (email/Telegram/WhatsApp/SMS) | Qwen 1.5 | Email webhook adapter exists (lib/email.ts); channel adapters are additive but need per-channel verification flows. |
| Visa checklist generator / arrival planner | Qwen 2.2/2.3 | Need country-pack data with sources; the honest fallback is generic advice — deferred until country packs land. |
| Alumni outcomes block | Qwen 3.1 | Requires sourced outcome data (College Scorecard/HESA); "Not in the record" is the only honest state today. |
| Data-guardian proposed edits (structured field patches + attribution) | Qwen 3.3 | Report→verify loop exists; structured edit-approval workflow is next. `data-guardian` badge already defined. |
| Live FX rates with fallback table | Qwen 3.4 | Current FX uses a static published table already labeled; server fetch + cache is additive. |
| Spoken interview practice (Web Speech) | Qwen 4.3 | Browser-dependent; typed mode already exists — adding speech needs UX for permissions + transcripts. |
| Corridor groups / peer essay-swap circles / co-presence study rooms | Qwen 5.1/5.3/5.4 | Community surface just gained reviews + mentorships; circles need review-round reciprocity design. |
| Passkeys/TOTP + session manager | Qwen 6.4 | WebAuthn needs HTTPS + credentials infra; sessions are hashed-at-rest already; recovery path must precede 2FA. |
| ActivityPub federation | Qwen 6.5 | Flagged-by-design; lowest value per risk this round. |
| Career path explorer | DeepSeek | Salary/outcome data must be sourced; without it the feature would violate the no-fabrication rule. |
| Opt-in outcome tracking + aggregates | Claude P11 | Requires consent UX + anonymization pipeline; design done, build deferred. |
| Program-level entities (below university) | GPT §4/§5 | Schema-level rework; current university records + program strings cover the demo data honestly. |
| Plugin/provider architecture docs | GPT §20 | Partially real (AI adapter, email adapter, FX table, ICS builder); formal extension-point docs deferred. |

## Ideas added beyond the four files

1. Deterministic offer-conflict detector (decision-clash / conditional-aid / no-deadline).
2. List-balance gauge with hatch-styled `unknown` share (honest "cannot gauge" as a first-class state).
3. Mentorship check-in nudge computed from the session log (`checkinDue`), demoed by seed data.
4. Fee strip counts statuses across ALL applications while dollar sums stay fee-known-only (the two honesty layers kept separate).
5. Test-prep registration reminders explicitly labeled "assumed lead — verify the official cutoff".
6. Share-link `views` counter surfaced to the owner (you can see who looked).
7. `data-guardian` badge pre-registered for the upcoming proposed-edit workflow.
8. Seed single-flight guard (double-invocation race found and fixed during the round).
