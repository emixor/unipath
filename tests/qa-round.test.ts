/**
 * QA-round regression tests (bun test).
 *
 * Every case here exists because the QA mission found (or probed) a real
 * defect class. They fail if the defect is reintroduced:
 *
 *   QA-1  Task field bounds — the tasks route stored a 5000-char title raw
 *         (data-hygiene defect, found by the negative-input matrix).
 *   QA-2  Write throttles exist — 11 owner-scoped routes shipped with
 *         mutating handlers but no rate limit (878 rows in 8s under a
 *         bounded load probe). The limiter helper must exist and the
 *         patched routes must call it in every mutating handler.
 *   QA-3  Success Stories view sends ?stories=1 — the nav item used to
 *         render a byte-identical copy of Community (dead filter).
 *   QA-4  Proxy/middleware exclusivity — Next.js 16 hard-crashes when both
 *         src/middleware.ts and src/proxy.ts exist (P0 outage).
 */
import { describe, it, expect } from "bun:test";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const ROOT = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("QA-1 task field bounds", () => {
  const tasksRoute = read("src/app/api/tasks/route.ts");
  it("title is bounded at 200 and detail at 2000", () => {
    expect(tasksRoute).toContain("MAX_TITLE = 200");
    expect(tasksRoute).toContain("MAX_DETAIL = 2000");
  });
  it("both create and update paths enforce the bounds", () => {
    // fieldBounds must be called in POST and PATCH
    const postIdx = tasksRoute.indexOf("export async function POST");
    const patchIdx = tasksRoute.indexOf("export async function PATCH");
    expect(postIdx).toBeGreaterThan(-1);
    expect(patchIdx).toBeGreaterThan(-1);
    expect(tasksRoute.slice(postIdx).indexOf("fieldBounds(b)")).toBeGreaterThan(-1);
    expect(tasksRoute.slice(patchIdx, tasksRoute.indexOf("export async function DELETE")).indexOf("fieldBounds(b)")).toBeGreaterThan(-1);
  });
});

describe("QA-2 write throttles on owner-scoped routes", () => {
  it("userWriteLimit helper exists with a per-user scope", () => {
    const rl = read("src/lib/rate-limit.ts");
    expect(rl).toContain("export async function userWriteLimit");
    expect(rl).toContain("u:${userId}:w:${route}");
  });
  const ROUTES: [string, number][] = [
    ["applications", 3], ["portfolio", 4], ["roadmap", 1], ["offers", 4],
    ["recommenders", 3], ["doc-reviews", 4], ["roadmap-proposals", 3],
    ["roommates", 2], ["notifications", 2], ["profile", 2],
  ];
  for (const [route, minHandlers] of ROUTES) {
    it(`${route}: every mutating handler calls userWriteLimit (≥${minHandlers})`, () => {
      const src = read(`src/app/api/${route}/route.ts`);
      expect(src).toContain(`import { userWriteLimit } from "@/lib/rate-limit";`);
      // count mutating handler definitions and limiter calls
      const handlers = (src.match(/export async function (POST|PUT|PATCH|DELETE)\(/g) ?? []).length;
      const calls = (src.match(/userWriteLimit\(user\.id/g) ?? []).length;
      expect(handlers).toBeGreaterThanOrEqual(minHandlers);
      expect(calls).toBe(handlers); // no mutating handler left unthrottled
    });
  }
});

describe("QA-3 Success Stories view is a real stories surface", () => {
  it("community view accepts a stories prop and sends ?stories=1", () => {
    const community = read("src/components/views/community.tsx");
    expect(community).toContain("stories?: boolean");
    expect(community).toContain('if (stories) sp.set("stories", "1");');
  });
  it("router passes stories through and the API filters isStory", () => {
    const router = read("src/components/unipath.tsx");
    expect(router).toContain('<CommunityView saved={false} stories />');
    const postsApi = read("src/app/api/posts/route.ts");
    expect(postsApi).toContain('stories ? { isStory: true } : {}');
  });
  it("story composer in stories view always posts as a story", () => {
    const community = read("src/components/views/community.tsx");
    expect(community).toContain("const asStory = isStory || !!stories");
  });
});

describe("QA-4 proxy/middleware exclusivity (Next 16 hard requirement)", () => {
  it("src/middleware.ts does not exist alongside src/proxy.ts", () => {
    expect(existsSync(join(ROOT, "src/middleware.ts"))).toBe(false);
    expect(existsSync(join(ROOT, "src/proxy.ts"))).toBe(true);
  });
});
