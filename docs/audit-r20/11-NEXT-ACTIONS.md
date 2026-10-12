# Round 20 — Recommended Next Actions (18, in execution order)

1. **Redeploy URL A from `a8c4fd9`** — ships PATCH-27; then re-run the R20 probe battery against production (30 min, zero-risk rollback documented). *Why first: everything else builds on a current deployment.*
2. **Build the Ask-the-Counselor MVP (I3/A1)** — the audit's only failed persona; restores the grounded-ask capability the early builds had, now with provenance + honesty suffix. Highest student-value-per-effort in the entire backlog.
3. **Ship the quick closes (I4: C3 401-toast, C4 DM draft mirror, C5 hash routes)** — three small fixes that eliminate every "silent failure" finding from the adversarial battery.
4. **Compose healthcheck + auto-restart for the relay (I2)** — converts the round's most annoying operational dependency into a self-healing one; add `/api/health` (E1) in the same pass.
5. **Dataset freshness pass (S3/B2)** — add `lastVerified` to all university/scholarship records, render freshness chips, and put the global "verify with official sources" suffix on every AI answer. Trust is the moat; this is its infrastructure.
6. **Run a real WCAG 2.2 AA automated audit (axe) and fix findings (S6)** — the mission demands it and the honest answer today is "console-quiet + manual checks"; upgrade to evidence.
7. **Lighthouse + bundle baseline (S8)** — produce the first real performance numbers (currently honestly unmeasured); gate future UI work on them.
8. **Dependency-aware deadline graph (S1/C1)** — the first "thinks like a counselor" feature; uses requirement data that already exists in the seed.
9. **Document completeness checks (S2/C2)** — vault + requirements already structured; per-application "what's missing" is a weekend of work and a daily-use feature.
10. **Funding-gap calculator (S4/D1)** — completes the affordability loop (Atlas cost rails → scholarships → Decision Desk) with honest "gap too large" warnings.
11. **Announce the FOSS position (D-branch of the differentiation research)** — post the project with the verified pricing contrast ("Slate $30k+/yr — UniPath is free and yours") in the README hero and any launch channels; the category is unowned (verified) and first-mover framing compounds.
12. **Community corrections workflow (M4/E2)** — extend the re-verification queue into a public change log per record; the data-public-good flywheel starts with 12 seeded personas but needs real contributors.
13. **Money-as-cents migration (M1/D3)** — before any growth in offer/vault usage; schema-breaking changes get harder every month.
14. **Recruit 5–10 real moderated student sessions** — replace the automated-operator persona evidence with human signal, prioritizing the segments the research identified (Nigeria/India/DE-bound; the P6 undecided-major profile).
15. **Collaborative counselor mode with explicit grants (M5/F2)** — the research's B2B wedge (small schools/NGOs priced out of $30k CRMs); requires the audit-log groundwork from #12.
16. **Post-admission transition planner (M6/F6)** — completes the journey's last mile and manufactures the alumni stories the community pillar needs.
17. **Multilingual shell (L4/B5)** — after core UX debt clears; start with the top-6 applicant origin languages identified in the Atlas data.
18. **Local-inference adapter (L5/F4) + AI disclosure page (E3)** — the data-sovereignty endgame for self-hosters; ship the disclosure page first (it's a trust feature even for the hosted instance).
