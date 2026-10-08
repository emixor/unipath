/**
 * One-shot codemod (audit round 13): wire readBody caps into every remaining
 * API route that reads JSON. Run with: bun scripts/codemod-body-caps.ts
 * Idempotent — skips files already imported readBody.
 */
import { readFileSync, writeFileSync } from "fs";

const CAPS: Record<string, number> = {
  "src/app/api/account/route.ts": 2_000,
  "src/app/api/applications/route.ts": 16_000,
  "src/app/api/doc-reviews/route.ts": 64_000,
  "src/app/api/events/route.ts": 16_000,
  "src/app/api/messages/route.ts": 16_000,
  "src/app/api/notifications/route.ts": 4_000,
  "src/app/api/offers/route.ts": 32_000,
  "src/app/api/pacts/route.ts": 16_000,
  "src/app/api/people/route.ts": 4_000,
  "src/app/api/portfolio/route.ts": 128_000,
  "src/app/api/posts/route.ts": 16_000,
  "src/app/api/posts/comments/route.ts": 8_000,
  "src/app/api/profile/route.ts": 32_000,
  "src/app/api/recommenders/route.ts": 16_000,
  "src/app/api/roadmap-proposals/route.ts": 64_000,
  "src/app/api/roadmap/route.ts": 128_000,
  "src/app/api/roommates/route.ts": 16_000,
  "src/app/api/roster/route.ts": 64_000,
  "src/app/api/tasks/route.ts": 16_000,
  "src/app/api/wellbeing/route.ts": 16_000,
};

const OLD = "const b = await req.json().catch(() => ({}));";
const GUARD = (cap: number) =>
  `const _body = await readBody(req, ${cap});\n  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });\n  const b = _body.data as any;`;

for (const [file, cap] of Object.entries(CAPS)) {
  let src = readFileSync(file, "utf8");
  if (!src.includes(OLD)) {
    console.log(`skip (no plain json reads): ${file}`);
    continue;
  }
  if (!src.includes('from "@/lib/validate"')) {
    const lines = src.split("\n");
    let lastImport = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith("import ")) lastImport = i;
      if (lastImport && !lines[i + 1]?.startsWith("import ")) break;
    }
    lines.splice(lastImport + 1, 0, 'import { readBody } from "@/lib/validate";');
    src = lines.join("\n");
  }
  src = src.split(OLD).join(GUARD(cap));
  writeFileSync(file, src);
  console.log(`patched: ${file} (cap ${cap})`);
}
