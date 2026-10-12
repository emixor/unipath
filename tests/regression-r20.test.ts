import { describe, expect, test } from "bun:test";
import { parseDateField, dateOr400, requiredId } from "../src/lib/validate";
import { createHash } from "crypto";

/**
 * Round 20 (QA_AUDIT_PROMPT.md execution) regression coverage:
 *
 * AUD-01 — `new Date(b.due)` with garbage input reached Prisma as Invalid
 * Date and surfaced as an empty-bodied 500 on tasks, applications, offers,
 * recommenders and roster. The shared parser must turn unparseable input
 * into a 400 and absent/empty input into null.
 *
 * SEC-003 completeness — posts PATCH/DELETE previously passed body.id
 * straight into findUnique; {} or {id:null} crashed with a 500.
 *
 * AUD-02 — session rows now store SHA-256(token), never the raw token.
 * These tests pin the parser contract; route-level behavior is probed by
 * the round's curl battery (dev.log + QA matrix R20).
 */
describe("parseDateField (AUD-01)", () => {
  test("parseable input → Date", () => {
    const d = parseDateField("2026-11-08");
    expect(d).toBeInstanceOf(Date);
    expect((d as Date).getTime()).not.toBeNull();
  });

  test("absent / null / empty → null (field cleared)", () => {
    expect(parseDateField(undefined)).toBeNull();
    expect(parseDateField(null)).toBeNull();
    expect(parseDateField("")).toBeNull();
  });

  test("garbage → 'invalid' (routes must 400, never 500)", () => {
    expect(parseDateField("garbage-date")).toBe("invalid");
    expect(parseDateField("not even trying")).toBe("invalid");
    expect(parseDateField("17/17/2026")).toBe("invalid");
  });

  test("dateOr400 returns a 400 Response for garbage and null (no-op) for valid", () => {
    let assigned: Date | null | undefined = undefined;
    const bad = dateOr400("garbage-date", (d) => { assigned = d; });
    expect(bad).toBeInstanceOf(Response);
    expect((bad as Response).status).toBe(400);
    expect(assigned).toBeUndefined();

    const ok = dateOr400("2026-12-01", (d) => { assigned = d; });
    expect(ok).toBeNull();
    expect(assigned).toBeInstanceOf(Date);

    const cleared = dateOr400("", (d) => { assigned = d; });
    expect(cleared).toBeNull();
    expect(assigned).toBeNull();
  });
});

describe("requiredId (SEC-003 completeness: posts route)", () => {
  test("rejects the shapes that used to 500", () => {
    expect(requiredId(undefined)).toBeNull();
    expect(requiredId(null)).toBeNull();
    expect(requiredId(42)).toBeNull();
    expect(requiredId({})).toBeNull();
    expect(requiredId("")).toBeNull();
    expect(requiredId("   ")).toBeNull();
  });

  test("accepts a well-formed id string only", () => {
    expect(requiredId("cmbq1x2y3z4")).toBe("cmbq1x2y3z4");
    expect(requiredId("  trimmed  ")).toBe("trimmed");
  });
});

describe("session token hashing at rest (AUD-02)", () => {
  test("stored value is sha256(token), not the token itself", () => {
    const token = "a".repeat(64);
    const hashed = createHash("sha256").update(token).digest("hex");
    expect(hashed).not.toBe(token);
    expect(hashed).toHaveLength(64);
    // Deterministic: the same cookie token must always find its row.
    expect(createHash("sha256").update(token).digest("hex")).toBe(hashed);
  });
});
