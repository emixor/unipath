/**
 * Round-17 regression tests — bugs found by deployed-URL QA and the fixes
 * that closed them. Each block maps to a finding that has a story:
 *
 *   1. parseSubtasks/stringifySubtasks — the TasksBoard crash: the API shipped
 *      the JSON string column raw and `t.subtasks.map()` took the whole
 *      Command Center down for every user with tasks.
 *   2. Explorer mode — new pre-shortlist eligibility check must keep the
 *      honesty contract: tracker checks absent, deadlines are facts not
 *      tasks, verdicts never predict admission.
 *   3. CSRF gate (Sec-Fetch-Site) — the deployment-gateway Host rewrite
 *      403'd every browser write on the public URLs; the gate now trusts the
 *      browser-stamped Fetch Metadata first.
 */
import { describe, it, expect } from "bun:test";
import { parseSubtasks, stringifySubtasks } from "../src/lib/task-serialize";
import { computeReadiness, type ReadinessStudent, type ReadinessUniversity, type ReadinessContext } from "../src/lib/readiness";
import { proxy } from "../src/proxy";
import { NextRequest } from "next/server";

// ————————————————————————————— 1. subtask serialization ——————————————————

describe("subtask serialization (TasksBoard crash regression)", () => {
  it("parses the stored JSON string into a real array", () => {
    const raw = '[{"label":"Cut the third paragraph","done":false}]';
    const out = parseSubtasks(raw);
    expect(Array.isArray(out)).toBe(true);
    expect(out.length).toBe(1);
    expect(out[0].label).toBe("Cut the third paragraph");
    expect(out[0].done).toBe(false);
  });

  it('treats the empty-array string "[]" as an empty array (not a 2-char string)', () => {
    const out = parseSubtasks("[]");
    expect(Array.isArray(out)).toBe(true);
    expect(out.length).toBe(0);
  });

  it("passes through arrays untouched (already-serialized rows)", () => {
    const arr = [{ label: "x", done: true }];
    expect(parseSubtasks(arr)).toEqual(arr);
  });

  it("never crashes on stored garbage — returns [] instead", () => {
    expect(parseSubtasks("not json at all {")).toEqual([]);
    expect(parseSubtasks('{"label":"an object, not an array"}')).toEqual([]);
    expect(parseSubtasks(null)).toEqual([]);
    expect(parseSubtasks(undefined)).toEqual([]);
    expect(parseSubtasks(42)).toEqual([]);
  });

  it("stringify round-trips an array without double-encoding", () => {
    const arr = [{ label: "book TOEFL", done: false }];
    const stored = stringifySubtasks(arr);
    expect(stored).toBe('[{"label":"book TOEFL","done":false}]');
    expect(parseSubtasks(stored)).toEqual(arr);
  });

  it("stringify accepts legacy double-encoded strings and never nests them", () => {
    const once = stringifySubtasks([{ label: "a", done: false }]);
    const twice = stringifySubtasks(once);
    expect(twice).toBe(once); // string input is normalized, not re-encoded
  });

  it("stringify falls back to [] on garbage", () => {
    expect(stringifySubtasks("garbage {")).toBe("[]");
    expect(stringifySubtasks(123)).toBe("[]");
    expect(stringifySubtasks(undefined)).toBe("[]");
  });
});

// ————————————————————————————— 2. explorer mode ——————————————————————————

const NOW = new Date("2025-10-09T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString();

const student: ReadinessStudent = {
  grades: JSON.stringify({ system: "us4", value: 3.7 }),
  tests: JSON.stringify([{ exam: "TOEFL", score: 105 }]),
  budgetBand: "medium",
  field: "computer science",
};

const uni: ReadinessUniversity = {
  name: "Test University",
  tuitionIntl: 20000,
  livingCost: 8000,
  avgGpa: 3.5,
  avgSat: 0,
  tests: ["TOEFL 100+ / IELTS 7+"],
  fields: ["Computer Science"],
  languages: ["English"],
  source: "test",
  verifiedAt: day(-10),
  scholarshipCount: 1,
  deadlines: [
    { intake: "Fall 2026", date: day(30), note: "Regular Decision" },
    { intake: "Fall 2026", date: day(10), note: "Early Action" },
  ],
};

const exploringApp = { program: "", degree: "bachelor", status: "exploring", deadline: null };

function explorerCtx(): ReadinessContext {
  return { docKinds: [], openTasks: [], now: NOW, mode: "explorer" };
}

describe("readiness explorer mode (pre-shortlist eligibility)", () => {
  it("surfaces the next on-file deadline as an informational fact", () => {
    const r = computeReadiness(student, uni, exploringApp, explorerCtx());
    const deadline = r.checks.find((c) => c.id === "deadline");
    expect(deadline).toBeDefined();
    expect(deadline!.status).toBe("ok");
    expect(deadline!.detail).toContain("Early Action");
    expect(deadline!.actions.length).toBe(0); // facts don't nag
  });

  it("marks all-past deadlines as a note, never a gap (no tracker exists to fix)", () => {
    const pastOnly = { ...uni, deadlines: [{ intake: "Fall 2025", date: day(-400), note: "Regular" }] };
    const r = computeReadiness(student, pastOnly, exploringApp, explorerCtx());
    const deadline = r.checks.find((c) => c.id === "deadline");
    expect(deadline!.status).toBe("note");
    expect(deadline!.detail).toContain("passed");
  });

  it("is honest when no deadlines are on file", () => {
    const none = { ...uni, deadlines: [] };
    const r = computeReadiness(student, none, exploringApp, explorerCtx());
    const deadline = r.checks.find((c) => c.id === "deadline");
    expect(deadline!.status).toBe("unknown");
  });

  it("omits tracker-specific checks: no tracked-deadline, vault docs or task momentum", () => {
    const r = computeReadiness(student, uni, exploringApp, explorerCtx());
    expect(r.checks.find((c) => c.id === "docs" || c.id === "docs-transcript" || c.id === "docs-essay")).toBeUndefined();
    expect(r.checks.find((c) => c.id === "tasks")).toBeUndefined();
    // the label must not speak of a tracked application
    expect(r.checks.find((c) => c.label === "Application deadline")).toBeUndefined();
  });

  it("verdict says pre-shortlist and never predicts admission", () => {
    const r = computeReadiness(student, uni, exploringApp, explorerCtx());
    expect(r.verdict).toContain("pre-shortlist");
    expect(/admi(ssion)?s?s? (is|are) (likely|guaranteed|probable)/i.test(r.verdict)).toBe(false);
  });

  it("application mode is unchanged: docs and task checks still fire", () => {
    const app = { program: "CS", degree: "bachelor", status: "progress", deadline: day(20) };
    const ctx: ReadinessContext = { docKinds: [], openTasks: [{ title: "book test" }], now: NOW };
    const r = computeReadiness(student, uni, app, ctx);
    expect(r.checks.find((c) => c.id === "docs-transcript")).toBeDefined();
    expect(r.checks.find((c) => c.id === "tasks")).toBeDefined();
  });
});

// ————————————————————————————— 3. CSRF gate ———————————————————————————————

const BASE = "http://localhost:3000";

function req(method: string, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE}/api/auth`, {
    method,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("CSRF gate (Sec-Fetch-Site first, legacy Origin↔Host second)", () => {
  it("allows same-origin POST via Sec-Fetch-Site even when Host was rewritten", () => {
    // Simulates the deployment gateway: browser origin is public, but the
    // request that reaches the app carries an internal Host. The modern layer
    // must not depend on knowing the public origin at all.
    const r = proxy(req("POST", {
      origin: "https://unipath.example.org",
      "sec-fetch-site": "same-origin",
      host: "internal.fcapp.run",
    }));
    expect(r.status).not.toBe(403);
  });

  it("allows browser navigations (sec-fetch-site: none)", () => {
    const r = proxy(req("GET", { "sec-fetch-site": "none" }));
    expect(r.status).not.toBe(403);
  });

  it("blocks cross-site POSTs (the classic CSRF vector)", () => {
    const r = proxy(req("POST", {
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    }));
    expect(r.status).toBe(403);
  });

  it("legacy fallback: mismatched Origin↔Host without Fetch Metadata is blocked", () => {
    const r = proxy(req("POST", { origin: "https://evil.example", host: "localhost:3000" }));
    expect(r.status).toBe(403);
  });

  it("legacy fallback: matching Origin↔Host without Fetch Metadata passes", () => {
    const r = proxy(req("POST", { origin: BASE, host: "localhost:3000" }));
    expect(r.status).not.toBe(403);
  });

  it("non-browser clients (no Origin, no Fetch Metadata) pass", () => {
    const r = proxy(req("POST"));
    expect(r.status).not.toBe(403);
  });

  it("stamps a per-request CSP with a fresh nonce on every response", () => {
    const a = proxy(req("GET", { "sec-fetch-site": "none" }));
    const b = proxy(req("GET", { "sec-fetch-site": "none" }));
    const cspA = a.headers.get("content-security-policy") ?? "";
    const cspB = b.headers.get("content-security-policy") ?? "";
    // Both dev and production policies carry the nonce; which script grammar
    // surrounds it (strict-dynamic vs unsafe-eval) is deployment-mode, not
    // per-request — so test the invariant: fresh nonce per response.
    const nonceA = cspA.match(/'nonce-([^']+)'/)?.[1] ?? "";
    const nonceB = cspB.match(/'nonce-([^']+)'/)?.[1] ?? "";
    expect(cspA).toContain("'nonce-");
    expect(nonceA).not.toBe("");
    expect(nonceA).not.toBe(nonceB); // per-request, never reusable
  });
});
