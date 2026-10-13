/**
 * One-shot patcher: insert userWriteLimit into every mutating handler of the
 * 10 owner-scoped routes that shipped without a write limiter (QA SEC-F1).
 * Idempotent: skips handlers that already call userWriteLimit.
 */
import { readFileSync, writeFileSync } from "fs";

// route → limit/min
const ROUTES = {
  applications: 60,
  portfolio: 60,
  roadmap: 30,
  offers: 60,
  recommenders: 30,
  "doc-reviews": 60,
  "roadmap-proposals": 30,
  roommates: 30,
  notifications: 120,
  profile: 30,
};
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

for (const [route, limit] of Object.entries(ROUTES)) {
  const path = `/home/z/my-project/src/app/api/${route}/route.ts`;
  let src = readFileSync(path, "utf8");
  const lines = src.split("\n");
  let inserted = 0;
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(/export async function (POST|PUT|PATCH|DELETE)\(/);
    if (m && MUTATING.has(m[1])) {
      // find the first `if (!user) return ... 401` line within the next 8 lines
      for (let j = i; j < Math.min(i + 8, lines.length); j++) {
        if (/if \(!user\) return Response\.json\(\{ error: "Not signed in" \}, \{ status: 401 \}\);/.test(lines[j])) {
          const next = lines[j + 1] ?? "";
          if (next.includes("userWriteLimit")) { i = j; break; } // already patched
          const indent = lines[j].match(/^\s*/)[0];
          lines.splice(j + 1, 0,
            `${indent}const limited = await userWriteLimit(user.id, "${route}", ${limit});`,
            `${indent}if (limited) return limited;`,
          );
          inserted++;
          i = j + 2;
          break;
        }
      }
    }
    i++;
  }
  if (inserted > 0 && !src.includes(`import { userWriteLimit }`)) {
    // add import after the last existing @/lib import
    let lastImport = 0;
    lines.forEach((l, idx) => { if (/^import .* from "@\/lib\//.test(l)) lastImport = idx; });
    lines.splice(lastImport + 1, 0, `import { userWriteLimit } from "@/lib/rate-limit";`);
  }
  writeFileSync(path, lines.join("\n"));
  console.log(`${route}: ${inserted} handlers patched`);
}
console.log("done");
