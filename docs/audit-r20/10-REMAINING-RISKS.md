# Round 20 — Remaining Risks & Limitations

## Unresolved defects / gaps (tracked, not blocking GO)

1. **R20-12 · No free-text ask tool** — persona P6 cannot succeed today. Highest-priority roadmap item (I3). Until shipped, the essay-coach free-text box is the only open-question surface.
2. **R20-13/14/15 · UX polish debt** — silent 401 writes, DM drafts lost on reload, no deep links/back-button story. All scoped as quick closes (I4).
3. **R20-16 · Money as Float** — rounding drift possible through FX math. Cosmetic at demo scale; int-cents migration planned (M1) before any real-money feature grows.
4. **R20-17 · Portfolio visibility default** — public-unless-optimized is a product decision, not a bug; needs an explicit owner decision with the community ethos in mind.
5. **R20-18 · Honesty hedge inconsistency** — one adversarial path answered without "verify officially". Global suffix planned (B2).

## Operational dependencies (will recur if ignored)

6. **Chat relay is a mandatory service.** Two outages this round trace to environment lifecycle, not code. Compose healthcheck + restart policy (I2) is the structural fix; until then, any broad process kill can silently take DMs offline (UI degrades gracefully — "reconnecting…", no data loss; messages persist via the main API).
7. **Dev-server Prisma client staleness** — PRISMA_REV keyed-cache works but requires a bump after every `prisma generate` (now 18). Documented in worklog; next agent must remember.
8. **Demo-account drift on the hosted instance** — QA probes leave small, documented residue on shared demo personas; only self-hosters can reseed. Bounded and accepted per R16/R19/R20 policy.

## Data credibility (mission-critical caveat)

9. **University/scholarship data is open-data-derived and NOT official.** Provenance labels exist in-product ("Wikidata + univ.cc · non-authoritative"), but no automated freshness pipeline exists yet (S3/M4). Deadlines especially: one seeded deadline was verified correct this round (Oxford Oct 15 2026, UCAS), but coverage is spot-check, not audit-grade. **UniPath must never be presented as an authoritative admissions source.**
10. **External verification is snippet-level for several competitor claims** (labeled ⚠️ in 05-COMPETITIVE-ANALYSIS.md); only Slate/UCAS/Khanmigo/Fastweb/Common-App-partner claims were primary-source verified.

## Not verified / not testable this round

11. Lighthouse/CWV numbers, full axe scan, cross-browser, email webhook live-fire, 503-while-provisioning on production (see 08-TEST-ARTIFACTS "Not tested").
12. **Legal review** — privacy policy exists as product copy; GDPR/FERPA/minors compliance requires qualified legal review before institutional partnerships. The audit asserts engineering readiness only.
13. **AI provider terms** — what the hosted instance sends to the model provider is not yet disclosed on a dedicated page (E3); self-hosters control this themselves.

## Assumptions needing real student feedback

14. Personas were executed by an automated operator — competent, fast, and unsatisfied by exactly the things real students may tolerate (or blocked by things they'd never hit). The P6 failure is robust; the friction ratings are not a substitute for 5–10 real moderated sessions.
15. Scholarship matching reasons derive from seeded eligibility rules; whether *real* award committees' rules match the seed model is unvalidated.
