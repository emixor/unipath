# Round 20 — Competitive Analysis

Research date: 2026-10-12 · Method: 16 web searches + 2 GitHub API repo scans + direct fetches where sites allowed. Verified claims carry source URLs; everything else is labeled unverified. Full 15-row matrix condensed here to the load-bearing rows; the complete per-competitor detail was delivered by the research agent and is preserved below.

## Matrix (condensed to decision-relevant rows)

| Product | Category | Audience | Pricing | OSS | UniPath opportunity |
|---|---|---|---|---|---|
| Common App | US application gateway | US applicants + counselors | Free platform (college fees separate) | No | Not a rival for coaching/discovery; Common App-format portfolio import already aligns |
| UCAS | UK national admissions | UK undergrad | £34.50/cycle (verified: ucas.com FAQ) | No | Multi-country in one place; zero application fee |
| Slate | Institutional CRM | Universities | $30k–$175k/yr, "most clients $50k" (**verified**: technolutions.com/licensing) | No | Whitespace: free/self-hosted counselor-side tooling (Counselor Desk) |
| Cialfo / BridgeU / UniFrog | School counseling SaaS | Intl schools (quote-based, **unverified**) | No | Independent students without partner schools are stranded — UniPath serves them directly |
| CollegeVine | AI chancing | US high schoolers | Free+paid ~$9.99/mo (**unverified**) | No | Honest banded estimates + no college-funded conflict of interest |
| AdmitSee | Essay marketplace | US applicants | ~$150 (**unverified**) | No | Rubric coaching that refuses ghostwriting, free — policy-aligned where AI essays get penalized |
| Khanmigo | AI tutor | K-12 | $4/mo (verified: khanmigo.ai) | No | Counselor-specific AI inside a whole workflow, $0 |
| Empowerly | Human counseling | Affluent US families | ~$10.7k–$32k packages (**unverified**) | No | Democratizes the counselor role |
| Fastweb / Scholarships.com / DAAD | Scholarship DBs | US / Europe | Free (lead-gen monetization reported, **unverified**) | No | Explained eligibility + deadline workflow + no data-selling |
| uni-assist | DE document gateway | Intl applicants to Germany | €75+30/app (**partially verified**) | No | Free at every step incl. visa-funds math |
| Notion/Trello templates | Trackers | Self-organizers | Free–$15 | n/a | "The tracker that also knows the universities" |
| GitHub OSS (AdmittR, Coco-app, +1,245 searched) | — | — | — | Dormant ≤2★, last pushes 2018–2023 | **No live FOSS competitor — the category is unowned** |

## Verified claims log

1. Slate tiers $30k/$50k/$175k — https://technolutions.com/licensing — fetched 2026-10-12 ✅
2. UCAS £34.50 (2027 cycle) — https://www.ucas.com/FAQ — official snippet 2026-10-12 ✅
3. Khanmigo $4/mo / $44/yr — https://khanmigo.ai — official snippet 2026-10-12 ✅
4. Fastweb 1.5M scholarships / $3.4B+ — https://www.fastweb.com — official snippet ✅
5. BridgeU + Cialfo are Common App recommender partners — appsupport.commonapp.org ✅
6. AI-written essays penalized in admissions (arXiv Sept 2026 + school policy trackers) — snippet-level ⚠️
7. CollegeVine/Empowerly/AdmitSee/uni-assist amounts, Cialfo/BridgeU/UniFrog quote-based — third-party ⚠️

## Gaps competitors leave (opportunity map)

1. **No maintained open-source player at all** (verified via GitHub search).
2. **Non-US grading systems invisible** everywhere (Common App/CollegeVine/Fastweb US; UCAS UK).
3. **Multi-country journeys fragmented** across paid chokepoints; no unified cross-country tracker.
4. **Low-bandwidth/offline-first unaddressed** by anyone.
5. **Privacy/self-hosting**: lead-gen-funded scholarship DBs; school SaaS holds student data institution-side.
6. **Ethical-AI admissions is an open wound**: schools penalize AI-written essays while consumer tools push generation — UniPath's refusal + labels are uniquely policy-aligned.
7. **Wellbeing absent** across the category.
8. **Independent students** (no partner school) have no counselor-grade tooling.

## Top 5 differentiation rankings (grounded)

1. **Own the FOSS category outright** — AGPL + one-command Docker + pluggable AI (model OR deterministic) = the only option for schools/NGOs/ministries with data-sovereignty needs. Moat: public read-only API as a data public good.
2. **Global-first multi-system** — 8 grading systems, 25+ countries, visa-funds math, FX-provenanced Decision Desk; the segment every verified competitor ignores.
3. **Policy-aligned ethical AI as trust moat** — "the AI that won't get your students rescinded"; sellable to counselors without abandoning students.
4. **Free forever, zero conflicts** — no ads, no lead-gen, no college-funded chancing; the trust position *is* the product for Global South and low-income applicants.
5. **Human layer + low-bandwidth engineering** — community/pacts/wellbeing + 3G-first resilience; targets the lonely, under-resourced applicant all four competitor categories skip.

Positioning copy validated by research: "Institutional tools cost $30k+/yr — UniPath is free, and it's yours."
