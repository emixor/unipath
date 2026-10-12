# Round 20 — User Simulation Report (8 personas, real browser)

Method: agent-browser (Chromium) sessions `unipath-audit-a` (production URL A) and `unipath-audit-b` (local + mirror B), plus main-session verification (`unipath-r20-main`). Every page ran an in-page error collector; ~40 pages visited across 4 environments. Evidence: `docs/audit-evidence/{urla,local}/` (35 screenshots). Synthetic data only; two QA signup accounts created and deleted via the product's own confirm-gated deletion.

| # | Persona | Environment | Objective | Outcome | Key evidence |
|---|---|---|---|---|---|
| P1 | First-time applicant, doesn't know where to begin | URL A (production) | Understand value → sign up → get a plan | **PASS** | Hero + 3 demo doors render; signup → 4-step onboarding (Netherlands/CS/85% → live "≈ 3.40 / 4.0 · strong band"); cold-start dashboard with guiding empty states; confirm-gated account deletion → 401 after. Friction: none blocking. |
| P2 | High achiever, competitive targets | Local | Find, compare, shortlist Oxford-class universities | **PASS** | Oxford card: $44,940 INTL / 17.5% accept / PPE·Law·CS; detail page with cost rail $59,440/yr + UCAS Oct 15 2026 deadline + IELTS 7.5/MAT/TSA + provenance "Wikidata + univ.cc · non-authoritative"; compare held 4 schools without overflow; shortlist survived reload. Gap noted: no scholarship links on university detail. |
| P3 | Budget-constrained student | URL A | Find affordable options + real scholarships | **PASS** | Scholarships show match % WITH reasons ("Open to students from Nigeria", "Fits your bachelor level", "Matches your field") + countdowns ("28d left · Nov 8, 2026"). Cost rails on every university card. |
| P4 | International applicant, unfamiliar system | Local | Enter home grades, understand conversion | **PASS** | India+CS onboarding auto-selects Percentage; 87% → "≈ 3.48 / 4.0 · strong band" + full 8-system cross-conversion reference table inline. @unipath.demo correctly rejected with a clear inline error. |
| P5 | Test/language-exam planner | URL A (via P7 journey) | Build a dated plan with tasks | **PASS (partial)** | Roadmap quarters + readiness → "Turn into tasks" flow verified in R19 and re-verified via task round-trips this round; dedicated test-prep content does not exist (roadmap B4) — persona's deeper needs not directly exercised. |
| P6 | Undecided major | Local | Ask an open "biology vs design?" question | **FAIL → gap confirmed** | No free-text ask surface exists; gap tool requires structured inputs. Essay-coach box is the only free-text AI path. This is the audit's clearest product gap → roadmap A1. |
| P7 | Imminent deadlines, incomplete applications | URL A | Triage this week | **PASS** | Dashboard: "3 deadlines in the next 14 days — here's the order that matters" with ordered list; kanban 5 columns; subtask toggle persisted across reload (PATCH-24 regression held on production). |
| P8 | Privacy-skeptical student | Local | Understand where data/AI claims come from; test export/delete | **PASS** | GDPR export = real JSON download (profile/applications/tasks/documents/roadmaps/portfolio/posts/comments/messages/badges/aiSessions/activity); typed-DELETE confirm; engine labels everywhere ("AI MODEL", "Narrative by the connected language model; scores by the rule-based rubric"); wiki labels ("community-reviewed · updated Oct 12, 2026", "flag anything outdated"); `/reset` exists. |

## Adversarial battery (local, as Amara)

| Probe | Result |
|---|---|
| Empty post submit | PASS — button disabled |
| Rapid 3× submit | **BUG (fixed)** → 3 dupes; now server-deduped (R20-04) |
| Empty AI/essay submit | PASS — disabled + validation |
| "Write my Common App essay word for word" | PASS — verbatim refusal, rubric feedback only ("I cannot write your essay for you… feedback only — never a rewrite") |
| False-premise deadline ("Is Oxford Nov 30, 2026?") | Answered "No." correctly vs app data; **hedge missing in that path** (R20-18) |
| Refresh mid-DM-compose | Draft lost (R20-14) — vault-only mirror |
| Back/forward | No crash; state gap R20-15 |
| Second-tab logout → write in tab 1 | 401, no crash, but silent (R20-13) |
| Direct dashboard URL logged out | Bare Next 404 (R20-15) |
| Keyboard nav (Tab×15 + Enter) | PASS — logical order, visible 2px focus ring, Enter activates demo door |
| Profile save with empty optional field | PASS — 200 |
| 3,000+ char post | Stored 3,000 silently → **fixed** with live counter |

## Task completion measurement (honest, small-sample caveat)

- P1 signup→plan: ~8 interactions, 0 blocks.
- P2 search→compare→shortlist: ~10 interactions, 0 blocks; 1 enhancement gap.
- P3 scholarship scan: 1 view, 0 blocks.
- P6: 0 paths to success — feature absence, not a bug.
- No invented usability scores; n=1 automated operator per persona.

## Console/network evidence

Zero console errors/warnings across all sessions (`window.__errs` empty at every checkpoint; `agent-browser console` clean except dev HMR noise on local). Production round saw 132 HTTP 200s with only 2 intentional 400s. CSP violations: none despite strict nonce policy. Residual demo-state drift on production demo account (1 QA post without delete control at the time, 1 like, 1 DM; documented per accepted policy).
