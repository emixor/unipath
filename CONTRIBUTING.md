# Contributing to UniPath

Thanks for wanting to make the road to university less lonely. This project survives on people who remember what applying felt like.

## Ground rules

1. **No dark patterns.** No engagement traps, no streak-shaming, no manufactured urgency. If a growth tactic needs justification, it's already wrong.
2. **AI assists, never replaces.** New AI features must (a) label which engine produced the output, (b) degrade gracefully with the heuristic engine when no model is configured, (c) never fabricate data.
3. **Design for the $50 Android phone first.** Test at 360px before you test at 4K. If it needs a fast connection to work, it doesn't work.
4. **Zero lorem ipsum, zero dead buttons.** Every empty state teaches; every action lands somewhere real.
5. **Accessibility is not a phase.** WCAG 2.2 AA: keyboard-complete flows, visible focus, labeled errors, contrast ≥ 4.5:1.

## Workflow

```bash
bun install
bun run db:push && bun prisma/seed.ts
bun run dev          # http://localhost:3000
bun run lint         # must pass clean
```

- Small PRs with one intent. Explain the *why* in the description; the diff shows the what.
- Data changes: update `prisma/seed.ts` and note the open-data source in `ARCHITECTURE.md`.
- New views go in `src/components/views/` and register in `src/components/unipath.tsx`.
- Shared editorial primitives belong in `src/components/ui-extra.tsx` — reuse before you reinvent.

## Reporting bugs

Open an issue with: what you did, what you expected, what happened, and your viewport width. Screenshots welcome. Security issues: see SECURITY.md — do not open a public issue.

## Licensing

By contributing you agree your work is licensed under AGPL-3.0. No CLA, no copyright transfer — this is a commons.
