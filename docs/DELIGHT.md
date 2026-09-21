# DELIGHT.md — beyond the spec

A running log of features shipped that go beyond the master build spec. The spec asked for at least 10. Count along:

1. **Deadline triage with suggested order** — when 3+ deadlines land within 14/21 days, the dashboard doesn't just warn, it *orders* them ("rank by reversibility") and links straight to the Command Center.
2. **Honest AI engine labeling** — every AI output carries an `AI model` / `rule-based` tag, so a 17-year-old knows exactly what produced the advice. The heuristic engine is a real rubric engine, not a stub.
3. **The essay coach refuses** — hard-prompted (and the heuristic engine too) never to write sentences you could paste. "Your story stays yours" is a feature.
4. **Visa-proof math in the cost planner** — computes the "seasoned funds" number consulates want to see (year-one cost + 10%), because that's the number that actually decides visas.
5. **Per-university interview banks** — MIT, Oxford, Cambridge, NYUAD and KAIST get their own question sets; the interviewer detects the school and tells you it's using the specific bank.
6. **Badge "Deadline Hero"** — auto-awarded the moment you clear every task due this week. Tiny, specific, actually motivating.
7. **The cross-conversion reference table everywhere** — onboarding shows "how admissions will read it" live as you type your grade, in your own system.
8. **Success stories with structured Profile → Outcome data** — searchable case studies with grades, tests, the award, and a reflection quote — not just "I got in!!!" posts.
9. **Polite recommender nudges** — capped at one per week, with honest copy about what "sending" means. The anti-spam cannon.
10. **The Atlas search reads intent** — "cheap engineering in Germany", "free tuition", "English-taught" all boost the right rows; the "Ask UniPath" assistant is grounded on the top-24 dataset matches and forbidden from inventing universities.
11. **Streaks without shame** — the greeting celebrates streaks, never scolds their absence ("start your streak today"), and there are no public leaderboards anywhere.
12. **Chronological feed is a first-class toggle** — labeled "no algorithmic dark patterns", because it should be.
13. **Shared pomodoro rooms with live presence** — silent accountability over the same socket relay that powers DMs.
14. **GDPR export as printable magazine** — the PDF export renders your profile as an editorial one-pager (serif, drop caps, teal rules), because a data export you're proud of is a feature.
15. **Designed empty states with next actions everywhere** — every empty view tells you exactly what to do next and links there. No dead ends, no dead buttons.
16. **The Decision Desk does honest arithmetic** — offers are compared by *labeled extremes* ("lowest 4-year net", "largest award"), never an opaque score. Renewable vs one-time money is kept apart, the visa "seasoned funds" number is computed for you, and the FX table is published on the page.
17. **Offline draft mirror in the vault** — unsaved essay text is mirrored to your device as you type; if the connection drops mid-sentence (3G realities), a reload offers the draft back instead of losing it. The vault shows an offline indicator, and restored versions archive the current text first — nothing is ever silently overwritten.
18. **Real version history you can act on** — every vault save archives the previous text with word counts and relative times, any version can be restored in one click (the pre-restore text is archived too), and **Compare** renders a word-level diff (additions/Removals counted, computed on-device — deterministic, no AI needed).
19. **Study pacts with gentle mechanics** — a weekly goal shared with one person: daily check-in dots for both sides, a "Pact Keeper" badge for a perfect 7/7 week, and nudges rate-limited to one per day ("the gentle rule"). No leaderboards, no public shame.
20. **Realtime DMs that survive deployment shapes** — the chat client dials the gateway first and silently falls back to a same-origin polling relay, so typing indicators and live messages work whether you're behind the reverse gateway or a bare port.
21. **The Wellbeing hub reads your real workload, not vibes** — a 20-second daily check-in (mood / energy / load, 1–5) feeds an insight engine that also counts your actual overdue and open tasks. Every insight carries a "MEASURED:" line showing exactly which numbers produced it, rest suggestions fire when energy dips under heavy load, and the copy never diagnoses — it triages and points to humans.
22. **The essay coach reads straight from your vault** — pick any saved document and the coach analyzes the *stored* version server-side (what's analyzed is exactly what's saved — no paste drift), with the source document labeled on the result. Edit the text and the label honestly flips to "edited — the pasted copy will be analyzed".
23. **A 14-day rhythm strip that treats gaps as data** — the wellbeing view renders three intensity rows (mood/energy/load) for the last two weeks; missing days are dashed outlines, not zeroes, and the legend says "gaps are just gaps — rest counts as data." No streak pressure anywhere in the hub.

24. **The Counselor Desk sees workspaces, not students** — a caseload view for the counselor role where every stat (deadlines, open tasks, document counts, offers) is computed *live* from each student's real workspace — never a copy. Attention signals state why they fired ("Measured: 1 overdue task", "deadline in 6 days — application not submitted yet"), flags and session notes are private to the counselor, and the whole desk prints as a clean digest (print stylesheet strips the chrome).
25. **The wellbeing pulse obeys the student's own visibility setting** — counselors see only a 7-day average, only for students who check in themselves, and the student can mark wellbeing *private* in their profile visibility controls at any time. The control is real, wired end-to-end, and stated in plain words on the desk.
26. **A roommate finder that explains itself** — opt-in housing profiles for admitted students; compatibility is a trait-by-trait table ("you: night owl · them: night owl ✓", "cleanliness within ±1 counts"), same-campus matches sorted by alignment, and the copy tells you to demand a video call and a real contract before money moves.

## The one we're proudest of

The **estimate, not verdict** pattern: admission chances render as a confidence *band* on a visual scale, with every factor's signed contribution shown (`-18 Academic record`), comparable cohort data, and a disclaimer that explains what you still control. The model narrative is instructed never to promise admission. If a student in Lagos reads it at midnight, it should feel like a map, not a judgment.
