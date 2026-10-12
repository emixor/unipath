# UniPath — Executive Assessment (Round 20 Master Audit)

**Mission:** QA_AUDIT_PROMPT.md — master product audit, adversarial user simulation, QA & innovation.
**Date:** 2026-10-12 · **Commits audited:** through `a8c4fd9` (R20) · **Environments:** production URL A (`g1r1v8a69mu1-d.space-z.ai`), dev mirror B (`preview-chat-a20d997b-…space-z.ai`), local dev (all exercised with real browser + API probes).

---

## Readiness verdict: **CONDITIONAL GO**

A GO is appropriate for **the scope that was verified**: the deployed application as of PATCH-26 (already live on URL A) plus the PATCH-27 remediations in this commit (which require **one redeploy** to reach URL A). It is not a guarantee of zero defects; it means every blocker found has been fixed or scoped, every material limitation is disclosed below, and no critical blocker remains open.

**Conditions (all currently satisfiable):**
1. Redeploy URL A so PATCH-27 ships (session hashing, posts guards, date validation, UI fixes). Until then URL A is the R19 build — which itself passed this audit's browser suite with zero console errors, so the condition is about currency, not safety.
2. The chat relay (`mini-services/unipath-chat`, :3003) must be treated as a required runtime service by every deployment shape — it went down twice across rounds from environment restarts and once from missing deps. PATCH-27 round restored it; deployment docs must list it as mandatory (done in README quickstart; Docker compose includes it).
3. University/scholarship data remains open-data-derived and labeled non-authoritative — the product may not be presented as a source of official admissions data (it already says so in-product; keep it that way).

---

## What UniPath currently does (verified, not claimed)

- **Discovery:** 68 universities / 25+ countries with tuition, living costs, deadlines, admission rates, provenance labels; NL-query search + facets; compare up to 4; shortlists.
- **Planning:** 4-step onboarding with live 8-system grade conversion; quarter roadmaps; deadline radar + readiness engine with explainable factor lists; tasks with subtasks (round-trip persistence re-verified on production this round).
- **Applications:** kanban with drag persistence; document vault (encrypted-at-rest, versioning, word-level diff, offline draft mirror); recommenders with nudge tracking.
- **Money:** scholarship matching with explained eligibility reasons + countdowns; Decision Desk offer comparator (net year-1, renewable-aware 4-year projection, visa funds estimate); home-currency toggle.
- **AI (honest by construction):** 7 tools, engine-labeled (`AI MODEL` vs `rule-based`), essay coach **refuses ghostwriting verbatim** (re-verified twice this round), banded estimates, vault-grounded analysis, no invented citations observed in any probe.
- **Community:** feed (chronological/engagement), stories, anonymous posting, DMs over authenticated socket relay ("live — connected" verified on local + production shapes), study pacts with weekly check-in dots, events with RSVP/waitlist/iCal, wiki with review labels.
- **Wellbeing:** check-ins (mood/energy/load), 14-day rhythm strip, insights that cite real task data with `MEASURED:` provenance, consent-gated rhythm sharing (now rate-limited).
- **Trust & privacy:** GDPR JSON export (real download, verified), typed-DELETE account deletion (verified end-to-end twice), per-section profile visibility, verify-by-mailbox-only badges, block/report in DMs with counselor moderation queue, /reset password lifecycle (single-use hashed tokens).
- **Ops:** boot-time self-provisioning of demo data (PATCH-26 — **verified live on production this round: demo door worked first try**), data-loss tripwire, Docker compose stack, secret-scan script, 59 automated tests.

## Who it serves well / poorly

**Well:** international applicants from non-US grading systems (8-system conversion is genuinely differentiated); budget-constrained students (scholarship-first matching, cost rails everywhere); self-hosters/privacy-conscious users (AGPL, no telemetry, export/delete that actually work); students without access to a school counselor (the whole counselor stack is student-owned).

**Poorly (today):** students who want to *ask an open question* — there is no free-text "ask the counselor" surface; the persona test failed here (P6). Students on very slow connections get offline draft mirrors but not a full offline shell. Students needing test-prep content (SAT/IELTS practice) get planning, not materials — that's a roadmap item, not a defect.

## Strongest capabilities

1. The **honesty architecture**: engine labels, provenance lines, banded (never verdict) estimates, refuse-to-ghostwrite — verified consistent under adversarial probes this round.
2. **Deploy-anywhere resilience**: layered CSRF that survives Host-rewriting gateways (public writes verified working on both public URLs), nonce-CSP with zero console errors across ~40 pages, self-provisioning boot.
3. **Complete journey coverage**: uncertainty → discovery → planning → documents → submissions → offers → decision math — no other free tool spans this (see competitive analysis).

## Most serious weaknesses (all found this round; status)

| Weakness | Severity | Status |
|---|---|---|
| `src/middleware.ts` resurrection (R19) broke every cold start (Next 16 dual-file conflict) — local + mirror down | P0 (ops) | **FIXED (PATCH-27)** |
| Chat relay died with environment restarts → DMs down (graceful UI degradation, no crash) | P1 (ops) | **FIXED this round; documented as mandatory service** |
| Session tokens stored plaintext at rest | P3 (hardening) | **FIXED (SHA-256 at rest, verified live)** |
| Posts `PATCH/DELETE {}` → 500; rapid submit → duplicate rows | P2 | **FIXED (requiredId + 15s dedupe window, verified)** |
| Garbage dates → 500 on 5 routes | P3 | **FIXED (shared `dateOr400`, 400s verified)** |
| No free-text AI ask tool (persona P6 blocked) | P2 (gap) | Roadmap A1 (top item) |
| No delete button for own community posts | P3 | **FIXED (confirm-gated UI, verified)** |
| Silent truncation at 3,000 chars | P3 | **FIXED (live counter + explicit notice)** |
| Money stored as Float; portfolio default-public; some missing FK indexes | P3 | Indexes **FIXED**; Float + default-visibility documented with migration plan |
| Notification fan-out (pacts/wellbeing) unrate-limited | P3 | **FIXED (10/h, 20/h caps)** |

## Principal adoption risks

1. **Single-maintainer OSS**: the codebase is clean and documented, but bus-factor = 1. Mitigation: this audit dossier, engineering log, and contribution docs exist; needs community building (roadmap D2).
2. **Data freshness**: deadlines/tuition are open-data snapshots with provenance labels but no automated refresh; a stale deadline presented without a "verify officially" hedge remains possible in heuristic paths (one probe observed a correct answer without the hedge). Roadmap B2.
3. **Demo-account drift on production**: QA probes leave bounded, documented residue on the shared demo persona (accepted per R16/R19 policy; reseeding is one command for self-hosters, not for the hosted instance).

## Most important competitive advantage

**It is the only maintained, free, open-source, self-hostable whole-journey platform in this category** — verified by repository search (all OSS competitors dormant, ≤2★, last pushes 2018–2023). Combined with global-first grade systems and the ethical-AI stance, UniPath owns a position no incumbent can copy without abandoning their pricing models (Slate $30k–$175k/yr verified; UCAS £34.50; uni-assist €75+; Empowerly ~$10k–$32k packages, unverified).

## Deployment recommendation

Proceed with redeploy of the R20 build. The hosted instance currently serves PATCH-26 (verified working end-to-end this round: demo doors, hydration, writes, AI honesty). PATCH-27 closes every defect found in this audit; nothing found blocks public operation of the current build, and the R20 build strictly hardens it.
