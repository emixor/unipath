/**
 * UniPath seed — CLI wrapper.
 *
 * The dataset lives in `src/lib/seed.ts` so the server can self-provision a
 * fresh deployment (see `ensureSeeded()` and the boot hook in
 * `src/instrumentation.ts`). This file keeps `bun prisma/seed.ts` and the
 * Docker entrypoint working exactly as before.
 *
 * Sources: Wikidata / univ.cc (WHED), US College Scorecard, UK HESA,
 * public university fee pages (2024–25 cycles). Figures are annual USD
 * approximations for planning, refreshed by scripts (see ARCHITECTURE.md).
 * Demo people, posts and events are fictional but realistic.
 */
import { runSeed, db } from "../src/lib/seed";

runSeed()
  .then(() => db.$disconnect())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
