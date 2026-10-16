/**
 * Pipeline UI honesty tests (Task 23-d) — pure-function tests only.
 *
 * The provenance panel is the trust surface of the R23 pipeline UI. These
 * tests pin the honesty invariants of its helpers:
 *   1. Field labels map known ids to human phrases; unknown ids fall back to
 *      the raw id (never dressed up as something we didn't record).
 *   2. Deadline-kind copy NEVER contains a fabricated date — "fixed" defers
 *      to the recorded date, everything else says what's on record.
 *   3. Completeness legends are DERIVED from the published
 *      COMPLETENESS_WEIGHTS (grouped sums total exactly 100 — no invented
 *      numbers).
 *   4. The render cap bounds the DOM and reports exactly what was hidden.
 *   5. Verification-state copy always distinguishes machine verification
 *      from human verification — never a bare "verified".
 */
import { describe, it, expect } from "bun:test";
import {
  resolveFieldLabel,
  deadlineKindCopy,
  completenessLegend,
  capRows,
  sortProvenanceRows,
  stateBadgeMeta,
  FIELD_LABELS,
  type PipelineProvenanceRow,
} from "../src/components/views/pipeline-provenance";
import { COMPLETENESS_WEIGHTS } from "../src/lib/pipeline/types";

const sumPercentages = (legend: string): number =>
  (legend.match(/(\d+)%/g) ?? []).reduce((acc, m) => acc + Number(m.slice(0, -1)), 0);

describe("resolveFieldLabel", () => {
  it("maps provenance field ids to human labels", () => {
    expect(resolveFieldLabel("website")).toEqual({ label: "Official website", known: true });
    expect(resolveFieldLabel("tuitionIntl")).toEqual({ label: "International tuition (USD/year)", known: true });
    expect(resolveFieldLabel("founded")).toEqual({ label: "Founded", known: true });
    expect(resolveFieldLabel("deadline")).toEqual({ label: "Application deadline", known: true });
    expect(resolveFieldLabel("amount")).toEqual({ label: "Award amount", known: true });
  });

  it("falls back to the raw field id for unknown fields (never invents a name)", () => {
    const r = resolveFieldLabel("mysteryFieldXyz");
    expect(r.known).toBe(false);
    expect(r.label).toBe("mysteryFieldXyz");
  });

  it("handles empty/missing ids defensively", () => {
    expect(resolveFieldLabel("")).toEqual({ label: "—", known: false });
    // @ts-expect-error defensive path
    expect(resolveFieldLabel(undefined).known).toBe(false);
  });

  it("covers the fields the pipeline actually publishes", () => {
    // The shared contract names these as the canonical claim fields.
    for (const f of ["website", "tuitionIntl", "founded", "deadline", "amount", "name", "country"]) {
      expect(FIELD_LABELS[f]).toBeTruthy();
    }
  });
});

describe("deadlineKindCopy", () => {
  it("rolling: chip + explicit rolling copy, no date", () => {
    const c = deadlineKindCopy("rolling");
    expect(c.chip).toBe("Rolling");
    expect(c.copy).toBe("No fixed deadline — applications accepted on a rolling basis");
    expect(c.copy).not.toMatch(/\d{4}/); // no fabricated year/date
  });

  it("recurring: chip + cycle when the source states one", () => {
    const c = deadlineKindCopy("recurring", "2026-27");
    expect(c.chip).toBe("Recurring cycle");
    expect(c.copy).toContain("2026-27");
    expect(c.checkOfficial).toBe(false);
  });

  it("recurring without a cycle defers to the official page", () => {
    const c = deadlineKindCopy("recurring", null);
    expect(c.chip).toBe("Recurring cycle");
    expect(c.copy).toContain("official page");
    expect(c.checkOfficial).toBe(true);
  });

  it("unknown/missing kinds say 'no deadline on record' — never a fabricated date", () => {
    for (const kind of ["unknown", "", null, undefined]) {
      const c = deadlineKindCopy(kind as string | null | undefined);
      expect(c.copy).toBe("No deadline on record — check the official page");
      expect(c.checkOfficial).toBe(true);
    }
  });

  it("fixed defers entirely to the recorded date (no copy, no invention)", () => {
    const c = deadlineKindCopy("fixed");
    expect(c.copy).toBeNull();
    expect(c.checkOfficial).toBe(false);
  });
});

describe("completenessLegend", () => {
  it("derives university group weights from COMPLETENESS_WEIGHTS, totaling 100", () => {
    const legend = completenessLegend("university");
    expect(legend).toContain("out of 100");
    expect(legend).toContain("official website 15%"); // website: 15
    expect(legend).toContain("costs 15%");           // tuition: 15
    expect(legend).toContain("admissions 10%");      // deadlines 5 + tests 5
    expect(sumPercentages(legend)).toBe(100);
  });

  it("derives scholarship group weights, totaling 100", () => {
    const legend = completenessLegend("scholarship");
    expect(sumPercentages(legend)).toBe(100);
  });

  it("group sums always equal the sum of the published weights (nothing invented or dropped)", () => {
    for (const entityType of ["university", "scholarship"] as const) {
      const published = Object.values(COMPLETENESS_WEIGHTS[entityType]).reduce((a, b) => a + b, 0);
      expect(sumPercentages(completenessLegend(entityType))).toBe(published);
    }
  });
});

describe("capRows", () => {
  const rows = Array.from({ length: 53 }, (_, i) => ({ i }));

  it("caps at 40 and reports the hidden remainder", () => {
    const r = capRows(rows);
    expect(r.rows.length).toBe(40);
    expect(r.hidden).toBe(13);
    expect(r.total).toBe(53);
  });

  it("passes through lists under the cap untouched", () => {
    const small = rows.slice(0, 7);
    const r = capRows(small, 40);
    expect(r.rows.length).toBe(7);
    expect(r.hidden).toBe(0);
    expect(r.total).toBe(7);
  });

  it("honors a custom cap", () => {
    const r = capRows(rows, 5);
    expect(r.rows.length).toBe(5);
    expect(r.hidden).toBe(48);
  });

  it("is defensive against null/undefined/non-arrays", () => {
    expect(capRows(null)).toEqual({ rows: [], hidden: 0, total: 0 });
    expect(capRows(undefined)).toEqual({ rows: [], hidden: 0, total: 0 });
    // @ts-expect-error defensive path
    expect(capRows("nope")).toEqual({ rows: [], hidden: 0, total: 0 });
  });
});

describe("sortProvenanceRows", () => {
  const row = (field: string, at: string): PipelineProvenanceRow => ({
    field, value: "v", rawValue: "v", sourceKey: "s", sourceUrl: "https://example.org/a",
    evidence: "", method: "html", confidence: "high", cycle: "", lastVerifiedAt: at,
  });

  it("sorts newest-verified-first without mutating the input", () => {
    const input = [row("a", "2026-01-01T00:00:00Z"), row("b", "2026-03-01T00:00:00Z"), row("c", "2025-06-01T00:00:00Z")];
    const out = sortProvenanceRows(input);
    expect(out.map((r) => r.field)).toEqual(["b", "a", "c"]);
    expect(input.map((r) => r.field)).toEqual(["a", "b", "c"]); // input untouched
  });

  it("is defensive against null/undefined", () => {
    expect(sortProvenanceRows(null)).toEqual([]);
    expect(sortProvenanceRows(undefined)).toEqual([]);
  });
});

describe("stateBadgeMeta", () => {
  it("machine-verified is worded as MACHINE verification (never a bare 'verified')", () => {
    const m = stateBadgeMeta("machine-verified");
    expect(m.label).toBe("Machine-verified");
    expect(m.label.toLowerCase().startsWith("machine")).toBe(true);
  });

  it("provisional says it is awaiting corroboration", () => {
    expect(stateBadgeMeta("provisional").label).toContain("awaiting corroboration");
  });

  it("needs_review names the conflict without alarmism", () => {
    const m = stateBadgeMeta("needs_review");
    expect(m.label).toBe("Conflicting evidence under review");
  });

  it("unprocessed/undefined states get the honest pre-pipeline explainer", () => {
    for (const s of ["unprocessed", "", null, undefined]) {
      const m = stateBadgeMeta(s as string | null | undefined);
      expect(m.label).toBe("Not yet pipeline-verified");
      expect(m.explainer).toBe("This record predates the evidence pipeline; facts below are as originally curated.");
    }
  });
});
