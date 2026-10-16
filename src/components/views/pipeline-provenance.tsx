"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fmtDate } from "@/lib/api";
import { COMPLETENESS_WEIGHTS } from "@/lib/pipeline/types";
import { BadgeCheck, Database, HelpCircle, Landmark, ScanSearch, SearchX } from "lucide-react";

/**
 * Sources & verification panel (R23, Task 23-d).
 *
 * Renders the `pipeline` provenance block served by /api/universities?id=…
 * and /api/scholarships?id=… with STRICT honesty rules:
 *  - Machine verification is never styled or worded as human verification.
 *  - Missing evidence is stated, never papered over.
 *  - Evidence snippets are plain strings (React-escaped; no raw HTML).
 *  - Every external evidence link carries rel="noopener noreferrer nofollow".
 */

export interface PipelineProvenanceRow {
  field: string;
  value: string;
  rawValue: string;
  sourceKey: string;
  sourceUrl: string;
  evidence: string;
  method: string;
  confidence: string;
  cycle: string;
  lastVerifiedAt: string;
}

export interface PipelineSourceInfo {
  key: string;
  name: string;
  tier: number;
  license: string;
  domain: string;
}

export interface PipelineBlock {
  state: string; // unprocessed | machine-verified | provisional | needs_review
  completeness: number; // 0-100
  lastMachineCheckAt: string | null;
  provenance: PipelineProvenanceRow[];
  sources: PipelineSourceInfo[];
}

/* ————————————————————————————————————————————————
   Pure helpers (exported for tests/pipeline-ui.test.ts — no React needed)
———————————————————————————————————————————————— */

/** Human labels for provenance field ids. Unknown ids fall back to the raw id
 *  (the UI renders it in monospace so an unmapped field is never dressed up). */
export const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  altNames: "Alternative names",
  localName: "Original-script name",
  country: "Country",
  countryCode: "Country code (ISO 3166)",
  city: "City",
  region: "Region",
  location: "Location (lat/lng)",
  lat: "Latitude",
  lng: "Longitude",
  website: "Official website",
  founded: "Founded",
  instType: "Institution type",
  degrees: "Degrees offered",
  languages: "Instruction languages",
  fields: "Fields of study",
  size: "Student size",
  acceptanceRate: "Acceptance rate",
  ranking: "Ranking",
  tuition: "Tuition (USD/year)",
  tuitionIntl: "International tuition (USD/year)",
  tuitionLocal: "Domestic tuition (USD/year)",
  livingCost: "Living costs (USD/year)",
  currency: "Currency",
  applicationFee: "Application fee (USD)",
  deadlines: "Application deadlines",
  deadline: "Application deadline",
  tests: "Admission tests",
  visa: "Visa notes",
  provider: "Provider",
  url: "Official page",
  amount: "Award amount",
  amountRaw: "Award amount (as stated)",
  levels: "Study levels",
  eligibility: "Eligibility",
  countryEligibility: "Eligible countries",
  minGpa: "Minimum GPA (4.0 scale)",
  needsEssay: "Essay required",
  benefits: "Benefits",
  description: "Description",
  status: "Status",
  cycle: "Academic cycle",
  deadlineKind: "Deadline kind",
  entityKey: "Canonical entity key",
};

export function resolveFieldLabel(field: string): { label: string; known: boolean } {
  const f = (field ?? "").trim();
  if (!f) return { label: "—", known: false };
  const label = FIELD_LABELS[f] ?? FIELD_LABELS[f.toLowerCase()];
  return label ? { label, known: true } : { label: f, known: false };
}

export interface DeadlineCopy {
  chip: string | null;
  copy: string | null;
  /** true → the caller should also link to the official page for the date. */
  checkOfficial: boolean;
}

/** Deadline-kind honesty resolver. NEVER returns a fabricated date: "fixed"
 *  means the caller renders the recorded date; every other kind says plainly
 *  what is (and isn't) on record. */
export function deadlineKindCopy(kind: string | null | undefined, cycle?: string | null): DeadlineCopy {
  switch (kind) {
    case "fixed":
      return { chip: "Fixed deadline", copy: null, checkOfficial: false };
    case "rolling":
      return { chip: "Rolling", copy: "No fixed deadline — applications accepted on a rolling basis", checkOfficial: false };
    case "recurring":
      return {
        chip: "Recurring cycle",
        copy: cycle ? `Runs on a recurring cycle — current window: ${cycle}` : "Runs on a recurring cycle — check the official page for the current window",
        checkOfficial: !cycle,
      };
    default:
      // "unknown", "" (pre-pipeline rows), undefined, anything else.
      return { chip: null, copy: "No deadline on record — check the official page", checkOfficial: true };
  }
}

/** Completeness legend text, derived (never invented) from the published
 *  COMPLETENESS_WEIGHTS in src/lib/pipeline/types.ts. Fields are grouped into
 *  human phrases; group percentages are sums of the published weights. */
const WEIGHT_GROUPS: Record<"university" | "scholarship", { label: string; fields: string[] }[]> = {
  university: [
    { label: "identity & location", fields: ["name", "country", "city", "location", "founded"] },
    { label: "official website", fields: ["website"] },
    { label: "academics", fields: ["degrees", "languages", "fields"] },
    { label: "costs", fields: ["tuition"] },
    { label: "admissions", fields: ["deadlines", "tests"] },
  ],
  scholarship: [
    { label: "name, provider & official page", fields: ["name", "provider", "url"] },
    { label: "eligibility", fields: ["levels", "eligibility"] },
    { label: "deadline", fields: ["deadline"] },
    { label: "award", fields: ["amount", "benefits"] },
    { label: "description", fields: ["description"] },
  ],
};

export function completenessLegend(entityType: "university" | "scholarship"): string {
  const weights = COMPLETENESS_WEIGHTS[entityType] as Readonly<Record<string, number>>;
  const groups = WEIGHT_GROUPS[entityType];
  const grouped = new Set(groups.flatMap((g) => g.fields));
  const parts: string[] = groups.map((g) => {
    const sum = g.fields.reduce((acc, f) => acc + (weights[f] ?? 0), 0);
    return `${g.label} ${sum}%`;
  });
  // Any published weight not covered by a group still shows — nothing dropped.
  const rest = Object.entries(weights).filter(([f]) => !grouped.has(f));
  if (rest.length) parts.push(`other ${rest.reduce((a, [, w]) => a + w, 0)}%`);
  return `Completeness is scored out of 100 points — ${parts.join(", ")}.`;
}

/** Sort a provenance list newest-verified-first (defensive: serve.ts already
 *  orders, but the panel must not trust its input). Returns a new array. */
export function sortProvenanceRows(rows: PipelineProvenanceRow[] | null | undefined): PipelineProvenanceRow[] {
  if (!Array.isArray(rows)) return [];
  return [...rows].sort((a, b) => (b.lastVerifiedAt ?? "").localeCompare(a.lastVerifiedAt ?? ""));
}

/** Render cap: keep the DOM bounded, report what was hidden. */
export function capRows<T>(rows: T[] | null | undefined, max = 40): { rows: T[]; hidden: number; total: number } {
  if (!Array.isArray(rows)) return { rows: [], hidden: 0, total: 0 };
  const shown = rows.slice(0, Math.max(max, 0));
  return { rows: shown, hidden: Math.max(rows.length - shown.length, 0), total: rows.length };
}

export interface StateBadgeMeta {
  label: string;
  className: string;
  variant: "default" | "secondary" | "outline";
  /** Shown as a one-line explainer under the badge when non-null. */
  explainer: string | null;
}

/** Verification-state badge meta. Copy always distinguishes machine checks
 *  from human verification — "verified" alone is never shown. */
export function stateBadgeMeta(state: string | null | undefined): StateBadgeMeta {
  switch (state) {
    case "machine-verified":
      // teal = --primary in this design system; worded as MACHINE-verified.
      return { label: "Machine-verified", className: "border-primary/35 bg-primary/10 text-primary", variant: "outline", explainer: null };
    case "provisional":
      return { label: "Provisional — awaiting corroboration", className: "", variant: "outline", explainer: null };
    case "needs_review":
      // amber/care tone = --accent (terracotta) in this design system.
      return { label: "Conflicting evidence under review", className: "border-accent/45 bg-accent/8 text-accent", variant: "outline", explainer: null };
    default:
      return {
        label: "Not yet pipeline-verified",
        className: "",
        variant: "secondary",
        explainer: "This record predates the evidence pipeline; facts below are as originally curated.",
      };
  }
}

/* ————————————————————————————————————————————————
   Small internal display pieces
———————————————————————————————————————————————— */

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function methodChip(method: string) {
  const m = (method || "").trim();
  if (!m || m === "seed" || m === "manual") return null; // attribution, not machine evidence
  return (
    <span className="inline-flex items-center rounded border hairline bg-secondary/70 px-1.5 py-px font-mono text-[10px] uppercase tracking-wider text-secondary-foreground" title={`Extracted via ${m}`}>
      {m}
    </span>
  );
}

function confidenceChip(confidence: string) {
  switch (confidence) {
    case "high":
      return <span className="inline-flex items-center rounded border border-primary/30 bg-primary/8 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-primary" title="Machine confidence: high">high</span>;
    case "medium":
      return <span className="inline-flex items-center rounded border border-accent/35 bg-accent/8 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-accent" title="Machine confidence: medium">medium</span>;
    case "low":
      return <span className="inline-flex items-center rounded border border-dashed border-muted-foreground/50 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" title="Machine confidence: low">low</span>;
    default:
      return null;
  }
}

function EvidenceRow({ row, sourceByKey }: { row: PipelineProvenanceRow; sourceByKey: Map<string, PipelineSourceInfo> }) {
  const { label, known } = resolveFieldLabel(row.field);
  const value = row.value ?? "";
  const raw = (row.rawValue ?? "").trim();
  const rawDiffers = raw !== "" && raw !== value.trim();
  const source = sourceByKey.get(row.sourceKey);
  const domain = source?.domain || hostnameOf(row.sourceUrl) || row.sourceKey;
  const evidence = (row.evidence ?? "").trim().slice(0, 300);

  return (
    <li className="py-3 first:pt-0 last:pb-0 border-b hairline last:border-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-[13px] font-semibold">
          {label}
          {!known && <span className="sr-only"> (unmapped field id)</span>}
        </span>
        <span className="text-[13px] text-foreground/85 break-all">{value}</span>
        {confidenceChip(row.confidence)}
        {methodChip(row.method)}
        {row.cycle ? <span className="text-[10px] uppercase tracking-wider text-muted-foreground">cycle {row.cycle}</span> : null}
      </div>
      {rawDiffers && (
        <p className="text-[11.5px] text-muted-foreground mt-0.5 break-all">As stated at the source: “{raw}”</p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-muted-foreground">
        <span>via</span>
        {row.sourceUrl ? (
          <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 hover:text-foreground break-all">
            {domain} <span className="sr-only">(evidence source, opens in a new tab)</span>
          </a>
        ) : (
          <span className="break-all">{domain}</span>
        )}
        {source && <span aria-hidden="true">·</span>}
        {source && <span>{source.name}</span>}
        {row.lastVerifiedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span>machine-checked {fmtDate(row.lastVerifiedAt)}</span>
          </>
        )}
      </div>
      {evidence && (
        <p className="text-[11.5px] italic text-muted-foreground/85 leading-relaxed mt-1 break-words">“{evidence}”{row.evidence && row.evidence.length > 300 ? "…" : ""}</p>
      )}
    </li>
  );
}

function SkeletonRows() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading evidence">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-12 rounded-lg bg-secondary/50 animate-pulse-soft" />
      ))}
    </div>
  );
}

/* ————————————————————————————————————————————————
   The panel
———————————————————————————————————————————————— */

/**
 * Shared "Sources & verification" card.
 *  pipeline === undefined → skeleton rows (parent is still loading);
 *  pipeline === null      → honest "no machine evidence" variant.
 */
export function PipelineProvenancePanel({ pipeline, entityType }: { pipeline: PipelineBlock | null | undefined; entityType: "university" | "scholarship" }) {
  if (pipeline === undefined) {
    return (
      <Card className="rounded-2xl border hairline card-shadow py-5 gap-4">
        <CardHeader className="px-5 md:px-6">
          <CardTitle className="font-display text-lg font-semibold flex items-center gap-2"><ScanSearch size={17} className="text-primary" /> Sources &amp; verification</CardTitle>
        </CardHeader>
        <CardContent className="px-5 md:px-6">
          <SkeletonRows />
        </CardContent>
      </Card>
    );
  }

  // Null (fetch came back without a block) falls back to an all-empty block:
  // stateBadgeMeta("") renders the honest "Not yet pipeline-verified" variant
  // and the evidence box below renders "No machine evidence recorded yet".
  const block: PipelineBlock = pipeline ?? { state: "", completeness: 0, lastMachineCheckAt: null, provenance: [], sources: [] };
  const meta = stateBadgeMeta(block.state);
  const sorted = sortProvenanceRows(block.provenance);
  const capped = capRows(sorted, 40);
  const sources = Array.isArray(block.sources) ? block.sources : [];
  const sourceByKey = new Map(sources.map((s) => [s.key, s]));
  const completeness = Math.max(0, Math.min(100, Math.round(Number(block.completeness) || 0)));
  const hasEvidence = capped.total > 0;

  return (
    <Card className="rounded-2xl border hairline bg-card card-shadow py-5 gap-4">
      <CardHeader className="px-5 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="font-display text-lg font-semibold flex items-center gap-2"><ScanSearch size={17} className="text-primary" /> Sources &amp; verification</CardTitle>
          <Badge variant={meta.variant} className={`text-[11px] font-semibold ${meta.className}`}>{meta.label}</Badge>
        </div>
        <CardDescription className="text-[12.5px] leading-relaxed">
          Field-level evidence gathered by automated pipeline checks ({entityType === "university" ? "universities" : "scholarships"}) — machine verification is tracked separately from the human “last verified” dates shown elsewhere on this page.
        </CardDescription>
        {meta.explainer && <p className="text-[12.5px] leading-relaxed text-muted-foreground">{meta.explainer}</p>}
      </CardHeader>

      <CardContent className="px-5 md:px-6 space-y-5">
        {/* Completeness meter — honest scoring legend, derived from published weights */}
        <div>
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="text-[12.5px] text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-4 cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm" aria-label={`Completeness ${completeness}% of expected fields present. How this is scored: ${completenessLegend(entityType)}`}>
                  {completeness}% of expected fields present
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs bg-card text-card-foreground border hairline text-[11.5px] leading-relaxed">
                <span className="flex items-start gap-1.5"><HelpCircle size={13} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />{completenessLegend(entityType)}</span>
              </TooltipContent>
            </Tooltip>
            <span className="text-[11px] text-muted-foreground whitespace-nowrap inline-flex items-center gap-1">
              <Database size={11} aria-hidden="true" />
              {block.lastMachineCheckAt ? <>last machine check {fmtDate(block.lastMachineCheckAt)}</> : "Never machine-checked"}
            </span>
          </div>
          <Progress value={completeness} aria-label={`Completeness: ${completeness}% of expected fields present`} />
        </div>

        {/* Evidence list — newest first, DOM-capped, honest when empty */}
        {hasEvidence ? (
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Field-level evidence</h3>
            <ul className="max-h-96 overflow-y-auto readiness-scroll pr-2 -mr-2">
              {capped.rows.map((row, i) => (
                <EvidenceRow key={`${row.field}-${row.sourceKey}-${i}`} row={row} sourceByKey={sourceByKey} />
              ))}
            </ul>
            {capped.hidden > 0 && (
              <p className="text-[11.5px] text-muted-foreground mt-2">+{capped.hidden} more evidence row{capped.hidden === 1 ? "" : "s"} not shown (first {capped.rows.length} of {capped.total}).</p>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed hairline px-4 py-5 text-center">
            <SearchX size={20} className="mx-auto text-muted-foreground mb-2" aria-hidden="true" />
            <p className="text-sm font-medium">No machine evidence recorded yet</p>
            <p className="text-[12.5px] text-muted-foreground leading-relaxed mt-1 max-w-md mx-auto">
              The pipeline has not captured field-level evidence for this {entityType} so far. Nothing is invented to fill the gap — figures on this page come from the original curation, and the official site remains the final word.
            </p>
          </div>
        )}

        {/* Sources footnote — attribution is a visible requirement, not fine print */}
        {sources.length > 0 && (
          <div className="border-t hairline pt-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground mb-1.5 flex items-center gap-1.5"><Landmark size={11} aria-hidden="true" /> Sources</h3>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
              {sources.map((s) => (
                <li key={s.key} className="inline-flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground/75">{s.name}</span>
                  <Badge variant="secondary" className="text-[9.5px] px-1.5 py-0 font-semibold uppercase tracking-wider">Tier {s.tier}</Badge>
                  {s.license && <span className="font-mono text-[10.5px]">{s.license}</span>}
                  {s.domain && <span className="break-all">{s.domain}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Convenience export for views that want the machine-verified glyph only. */
export function MachineVerifiedMark({ label = "Machine-verified from Tier-1/2 sources" }: { label?: string }) {
  return (
    <span title={label} aria-label={label} className="inline-flex items-center gap-1 text-primary">
      <BadgeCheck size={12} aria-hidden="true" />
    </span>
  );
}
