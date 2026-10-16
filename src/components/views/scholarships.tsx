"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { PipelineProvenancePanel, deadlineKindCopy, type PipelineBlock } from "@/components/views/pipeline-provenance";
import { buildIcs, downloadIcs } from "@/lib/ics";
import { toUS4 } from "@/lib/grades";
import { Landmark, ExternalLink, Search, PenLine, CalendarPlus, Scale, X, CheckCircle2, Info, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Scholarship } from "@/lib/types";

/**
 * Scholarship matcher with a ≤3 multi-compare.
 *
 * Fit rows are the same deterministic, honest grammar as readiness: every cell
 * is one of ok / note / restricted / unknown, computed against the student's
 * own profile data. Nothing is a prediction — "restricted" means the listed
 * eligibility text doesn't cover you, and the footer says so plainly.
 */

const MAX_COMPARE = 3;

/** List rows carry the R23 pipeline columns (the route spreads the raw row).
 *  Local extension only — src/lib/types.ts is not this task's file. */
type PipelineScholarship = Scholarship & { deadlineKind?: string; cycle?: string };

/** Detail record from GET /api/scholarships?id= — the raw db row plus pipeline
 *  fields. NOTE: in this shape the array fields (levels, fields,
 *  countryEligibility) arrive as JSON strings, so the detail view only
 *  renders scalar fields from it. */
type ScholarshipDetail = Scholarship & {
  deadlineKind?: string;
  cycle?: string;
  entityKey?: string;
  pipelineState?: string;
  completenessScore?: number;
  university?: { name: string; country: string; slug: string } | null;
};

/** Amount honesty: 0 has always meant "not stated" in this dataset — never
 *  render "$0" for an unknown award. */
function amountCopy(s: { amount: number; recurring: boolean }): string {
  return s.amount > 0 ? `${fmtMoney(s.amount)}${s.recurring ? " / yr" : " one-time"}` : "Amount not stated";
}

/** Deadline honesty: chips for rolling/recurring, an explicit "no deadline on
 *  record" line otherwise — and never a fabricated date. */
function DeadlineHonesty({ s, compact }: { s: { deadline: string | null; deadlineKind?: string; cycle?: string; url?: string }; compact?: boolean }) {
  const kind = s.deadlineKind ?? "";
  const copy = deadlineKindCopy(kind, s.cycle);
  const chipCls = "inline-flex items-center rounded-full border border-primary/30 bg-primary/8 text-primary text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5";

  if (kind === "rolling") {
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <span className={chipCls}>{copy.chip}</span>
        <span className="text-xs text-muted-foreground">{copy.copy}</span>
      </div>
    );
  }
  if (s.deadline) {
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <DeadlineChip days={daysUntil(s.deadline)} />
        <span className="text-xs text-muted-foreground">{fmtDate(s.deadline)}</span>
        {kind === "recurring" && (
          <span className={chipCls}>{copy.chip}{s.cycle ? ` · ${s.cycle}` : ""}</span>
        )}
      </div>
    );
  }
  if (kind === "recurring") {
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <span className={chipCls}>{copy.chip}</span>
        <span className="text-xs text-muted-foreground">{copy.copy}</span>
        {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline underline-offset-2">official page</a>}
      </div>
    );
  }
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${compact ? "" : "mt-2.5"}`}>
      <span className="text-xs text-muted-foreground">{copy.copy}</span>
      {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline underline-offset-2">official page</a>}
    </div>
  );
}

type FitState = "ok" | "note" | "restricted" | "unknown";
type FitRow = { label: string; state: FitState; text: string };

function fitRows(s: Scholarship, me: { grades: { system?: string; value?: number }; targetLevel?: string; country?: string; field?: string } | null): FitRow[] {
  const levels = s.levels ?? [];
  const countries = s.countryEligibility ?? [];
  const fields = s.fields ?? [];
  const rows: FitRow[] = [];

  // Level
  if (levels.length === 0) rows.push({ label: "Level", state: "ok", text: "Open to any level" });
  else if (!me?.targetLevel) rows.push({ label: "Level", state: "unknown", text: `Listed: ${levels.join(", ")} — set your target level in Profile to check` });
  else if (levels.includes(me.targetLevel)) rows.push({ label: "Level", state: "ok", text: `${me.targetLevel} is on their list` });
  else rows.push({ label: "Level", state: "restricted", text: `Listed: ${levels.join(", ")} — yours (${me.targetLevel}) isn't` });

  // Country
  if (countries.length === 0) rows.push({ label: "Country", state: "ok", text: "Open to any country" });
  else if (!me?.country) rows.push({ label: "Country", state: "unknown", text: `Listed: ${countries.slice(0, 3).join(", ")}${countries.length > 3 ? "…" : ""} — add your country in Profile to check` });
  else if (countries.includes(me.country)) rows.push({ label: "Country", state: "ok", text: `${me.country} is eligible` });
  else rows.push({ label: "Country", state: "restricted", text: `Listed: ${countries.slice(0, 3).join(", ")}${countries.length > 3 ? "…" : ""} — yours (${me.country}) isn't` });

  // Field
  if (fields.length === 0) rows.push({ label: "Field", state: "ok", text: "Open to any field" });
  else if (!me?.field?.trim()) rows.push({ label: "Field", state: "unknown", text: `Listed: ${fields.slice(0, 3).join(", ")}${fields.length > 3 ? "…" : ""} — set your field in Profile to check` });
  else if (fields.some((f) => f.toLowerCase().includes(me.field!.trim().toLowerCase()) || me.field!.trim().toLowerCase().includes(f.toLowerCase()))) rows.push({ label: "Field", state: "ok", text: `${me.field} fits their list` });
  else rows.push({ label: "Field", state: "restricted", text: `Listed: ${fields.slice(0, 3).join(", ")}${fields.length > 3 ? "…" : ""} — check if yours counts` });

  // GPA bar — cohort-style honesty: listed minimums are what's on file,
  // not a verdict on your chances.
  if (s.minGpa > 0) {
    const g = me?.grades;
    if (!g || typeof g.value !== "number" || !g.system) {
      rows.push({ label: "GPA bar", state: "unknown", text: `Listed minimum ≈ ${s.minGpa.toFixed(2)}/4.0 — add grades in Profile to compare` });
    } else {
      const mine = toUS4(g.system, g.value);
      if (mine >= s.minGpa) rows.push({ label: "GPA bar", state: "ok", text: `Your ≈${mine.toFixed(2)} meets the listed ≈${s.minGpa.toFixed(2)} minimum` });
      else rows.push({ label: "GPA bar", state: "note", text: `Your ≈${mine.toFixed(2)} is below the listed ≈${s.minGpa.toFixed(2)} — listed bars aren't always hard cutoffs; read their rules` });
    }
  }

  // Essay load
  rows.push({
    label: "Essay",
    state: s.needsEssay ? "note" : "ok",
    text: s.needsEssay ? "Requires an essay — draft it in the vault, share it for review" : "No essay on file as required",
  });

  return rows;
}

const FIT_ICON: Record<FitState, typeof CheckCircle2> = { ok: CheckCircle2, note: Info, restricted: AlertTriangle, unknown: Info };
const FIT_CLS: Record<FitState, string> = { ok: "text-primary", note: "text-foreground/75", restricted: "text-destructive", unknown: "text-muted-foreground" };

export function ScholarshipsView() {
  const { go, toast, user } = useApp();
  const [items, setItems] = useState<Scholarship[] | null>(null);
  const [matchedOnly, setMatchedOnly] = useState(true);
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScholarshipDetail | null>(null);
  const [detailPipeline, setDetailPipeline] = useState<PipelineBlock | null>(null);
  const [detailErr, setDetailErr] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  const load = () => {
    const sp = new URLSearchParams();
    if (matchedOnly) sp.set("matched", "1");
    if (kind) sp.set("kind", kind);
    if (debounced) sp.set("q", debounced);
    api<{ scholarships: Scholarship[] }>(`/api/scholarships?${sp}`).then((r) => setItems(r.scholarships));
  };
  useEffect(load, [matchedOnly, kind, debounced]);

  // Detail fetch (additive, R23): one extra GET when a detail is opened — the
  // list fetch above is untouched. Includes the pipeline provenance block.
  // Loading is DERIVED (id set, nothing back yet, no error) so the effect body
  // never calls setState synchronously.
  useEffect(() => {
    if (!detailId) return;
    let alive = true;
    api<{ scholarship: ScholarshipDetail; pipeline: PipelineBlock }>(`/api/scholarships?id=${detailId}`)
      .then((r) => { if (alive) { setDetail(r.scholarship); setDetailPipeline(r.pipeline ?? null); } })
      .catch(() => { if (alive) setDetailErr(true); });
    return () => { alive = false; };
  }, [detailId]);

  // Open/close own the resets (event handlers may setState freely); the effect
  // above only handles the network.
  const openDetail = (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailPipeline(null);
    setDetailErr(false);
  };
  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    setDetailPipeline(null);
    setDetailErr(false);
  };
  const detailLoading = detailId !== null && detail === null && !detailErr;

  const toggleCompare = (s: Scholarship) => {
    setCompareIds((ids) => {
      if (ids.includes(s.id)) return ids.filter((x) => x !== s.id);
      if (ids.length >= MAX_COMPARE) {
        toast({ title: "Three is the ceiling", body: "Take one out before adding another — decisions get worse past three columns." });
        return ids;
      }
      return [...ids, s.id];
    });
  };

  const compared = (items ?? []).filter((s) => compareIds.includes(s.id));

  /* Mirror of the counselor's caseload export — every dated deadline in the
     current (filtered) list drops into any calendar app. Exports exactly what
     you see: change the filters, change the file. */
  const downloadDeadlines = () => {
    const dated = (items ?? []).filter((s) => s.deadline);
    if (dated.length === 0) {
      toast({ title: "Nothing to export", body: "No deadlines in this list — widen the filters first." });
      return;
    }
    const events = dated.map((s) => ({
      uid: `sch-${s.id}@unipath`,
      title: `Scholarship deadline: ${s.name}`,
      allDayDate: s.deadline!.slice(0, 10),
      description: `${s.provider} · ${s.amount > 0 ? `${fmtMoney(s.amount)}${s.recurring ? " per year" : " one-time"}` : "amount not stated"}. Exported from your UniPath scholarship list.`,
      location: s.provider,
    }));
    downloadIcs(buildIcs(events, "UniPath scholarship deadlines"), "unipath-scholarships.ics");
    toast({ title: "Calendar downloaded", body: `${events.length} deadline${events.length === 1 ? "" : "s"} as .ics — drops into Google Calendar, Outlook or any ICS app.`, variant: "success" });
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="The Atlas" title="Scholarship matcher"
        lede="Ranked against your profile — grades, level, country, field — with honest reasons for every match and a deadline countdown. Matching is computed from data you control; nothing is sent anywhere." />

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search scholarships…" className="pl-9 h-10" aria-label="Search scholarships" />
        </div>
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="h-10 w-[160px]"><SelectValue placeholder="All types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="merit">Merit</SelectItem>
            <SelectItem value="need">Need-based</SelectItem>
            <SelectItem value="field">Field-specific</SelectItem>
            <SelectItem value="country">Country-specific</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2.5">
          <Switch id="matched" checked={matchedOnly} onCheckedChange={setMatchedOnly} />
          <Label htmlFor="matched" className="text-sm cursor-pointer">Eligible for me</Label>
        </div>
        <Button size="sm" variant="ghost" className="h-10" onClick={downloadDeadlines} title="Export every dated deadline in this list as an .ics file">
          <CalendarPlus size={14} className="mr-1.5" /> Deadlines calendar
        </Button>
      </div>

      {items === null ? <SkeletonList rows={5} /> :
        items.length === 0 ? (
          <EmptyState icon={Landmark} title="No matches with those filters" body="Try 'eligible for me' off, or widen the type filter. Many scholarships are less restrictive than they look."
            action={<Button variant="outline" onClick={() => { setMatchedOnly(false); setKind(""); }}>Show everything</Button>} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {items.map((s) => {
              const inCompare = compareIds.includes(s.id);
              return (
                <article key={s.id} className={cn(
                  "rounded-xl border bg-card p-5 flex flex-col hover:card-shadow transition-all",
                  inCompare ? "border-primary/50 bg-primary/4" : "hairline",
                )}>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <h3 className="font-display text-[17px] font-semibold leading-snug">
                      <button type="button" onClick={() => openDetail(s.id)} className="text-left w-full hover:underline underline-offset-4 decoration-accent/60" aria-label={`Open details for ${s.name}`}>{s.name}</button>
                    </h3>
                    <span className="shrink-0 text-[11px] font-bold text-primary bg-primary/8 rounded-full px-2 py-1">{s.matchScore}% match</span>
                  </div>
                  <div className="text-xs text-muted-foreground">{s.provider} · {s.kind} · {amountCopy(s)}</div>
                  {/* Deadline honesty (R23): rolling/recurring chips, never a fabricated date. */}
                  <DeadlineHonesty s={s} />
                  <p className="text-[13px] text-muted-foreground leading-relaxed mt-3 line-clamp-2">{s.description}</p>

                  {(s.matchReasons?.length ?? 0) > 0 && (
                    <ul className="mt-3 space-y-1">
                      {s.matchReasons!.slice(0, 3).map((r, i) => (
                        <li key={i} className={`text-xs flex gap-1.5 ${r.startsWith("Needs") || r.includes("restricted") ? "text-destructive" : "text-primary"}`}>
                          <span aria-hidden="true">{r.startsWith("Needs") || r.includes("restricted") ? "✕" : "✓"}</span> {r}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-auto flex gap-2 pt-4 flex-wrap">
                    <Button size="sm" variant="outline" onClick={() => openDetail(s.id)}><Info size={13} className="mr-1.5" /> Details</Button>
                    <Button size="sm" variant="outline" onClick={() => go("counselor")}><PenLine size={13} className="mr-1.5" />{s.needsEssay ? "Prep essay" : "Check fit"}</Button>
                    <Button size="sm" variant={inCompare ? "secondary" : "ghost"}
                      className={cn("h-8", inCompare && "text-primary border-primary/40")}
                      onClick={() => toggleCompare(s)}
                      aria-pressed={inCompare}
                      title={inCompare ? "Remove from comparison" : "Add to comparison (up to 3)"}>
                      <Scale size={13} className="mr-1.5" /> {inCompare ? "In compare" : "Compare"}
                    </Button>
                    {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener"><Button size="sm" variant="ghost"><ExternalLink size={13} className="mr-1.5" />Official page</Button></a>}
                  </div>
                </article>
              );
            })}
          </div>
        )}

      {/* floating compare bar — appears with the first pick, opens the dialog at 2+ */}
      {compareIds.length > 0 && (
        <div className="sch-compare-bar fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-full border hairline bg-card/95 backdrop-blur px-4 py-2.5 card-shadow max-w-[92vw]">
          <Scale size={15} className="text-primary shrink-0" aria-hidden="true" />
          <span className="text-[12.5px] font-medium whitespace-nowrap">{compareIds.length} picked{compareIds.length < MAX_COMPARE ? ` · ${MAX_COMPARE - compareIds.length} left` : " · full"}</span>
          <div className="hidden sm:flex items-center gap-1.5 min-w-0">
            {compared.map((s) => (
              <button key={s.id} onClick={() => toggleCompare(s)} className="compare-chip inline-flex items-center gap-1 text-[11px] rounded-full bg-secondary/70 px-2 py-0.5 hover:bg-destructive/10 hover:text-destructive transition-colors max-w-[140px]" title={`Remove ${s.name}`}>
                <span className="truncate">{s.name}</span> <X size={10} aria-hidden="true" />
              </button>
            ))}
          </div>
          <Button size="sm" className="h-8 shrink-0" disabled={compared.length < 2} onClick={() => setCompareOpen(true)} title={compared.length < 2 ? "Pick at least two to compare" : "Open side-by-side comparison"}>
            Compare
          </Button>
          <button onClick={() => setCompareIds([])} className="text-muted-foreground hover:text-destructive transition-colors shrink-0" aria-label="Clear comparison"><X size={14} /></button>
        </div>
      )}

      {/* scholarship compare dialog — ≤3 columns, honest fit rows */}
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[86vh] overflow-y-auto readiness-scroll">
          <DialogHeader>
            <DialogTitle className="font-display flex items-center gap-2"><Scale size={16} className="text-primary" /> Side by side</DialogTitle>
            <DialogDescription>
              Fit rows come from what the listing records vs. what your profile holds — nothing here predicts an outcome. "Restricted" means the listed rules don't cover you; their official page is the final word.
            </DialogDescription>
          </DialogHeader>
          {compared.length >= 2 && (
            <div className="overflow-x-auto grabbing-scroll -mx-1 px-1">
              <table className="w-full border-collapse min-w-[540px] text-[12.5px]" role="table" aria-label="Scholarship comparison">
                <thead>
                  <tr>
                    <th className="w-24 border-b hairline" />
                    {compared.map((s) => (
                      <th key={s.id} className="p-2.5 align-top border-b hairline text-left">
                        <div className="font-display text-[13.5px] font-semibold leading-snug">{s.name}</div>
                        <div className="text-[10.5px] text-muted-foreground font-normal mt-0.5">{s.provider}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-secondary/25">
                    <th scope="row" className="text-left text-[10.5px] uppercase tracking-wider text-muted-foreground px-2.5 py-2">Money</th>
                    {compared.map((s) => (
                      <td key={s.id} className="px-2.5 py-2 font-display font-semibold text-accent">
                        {/* Amount honesty: 0 means "not stated", never "$0". */}
                        {s.amount > 0 ? <>{fmtMoney(s.amount)}<span className="text-[10px] font-normal text-muted-foreground">{s.recurring ? " / yr" : " one-time"}</span></> : <span className="font-normal text-muted-foreground">Amount not stated</span>}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="text-left text-[10.5px] uppercase tracking-wider text-muted-foreground px-2.5 py-2">Deadline</th>
                    {compared.map((s) => (
                      <td key={s.id} className="px-2.5 py-2">
                        {/* Deadline honesty (R23): no fabricated dates. */}
                        {s.deadline && (s as PipelineScholarship).deadlineKind !== "rolling" ? (
                          <span className="inline-flex items-center gap-1.5"><DeadlineChip days={daysUntil(s.deadline)} /> <span className="text-[11px] text-muted-foreground">{fmtDate(s.deadline)}</span></span>
                        ) : (s as PipelineScholarship).deadlineKind === "rolling" ? (
                          <span className="text-[11px] text-muted-foreground">Rolling — no fixed deadline</span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">No deadline on record — check the official page</span>
                        )}
                      </td>
                    ))}
                  </tr>
                  <tr className="bg-secondary/25">
                    <th scope="row" className="text-left text-[10.5px] uppercase tracking-wider text-muted-foreground px-2.5 py-2">Kind</th>
                    {compared.map((s) => <td key={s.id} className="px-2.5 py-2 capitalize">{s.kind}</td>)}
                  </tr>
                  {(() => {
                    const rowsFor = compared.map((s) => fitRows(s, user));
                    const labels = rowsFor[0]?.map((r) => r.label) ?? [];
                    return labels.map((label, ri) => (
                      <tr key={label} className={ri % 2 === 0 ? "" : "bg-secondary/25"}>
                        <th scope="row" className="text-left text-[10.5px] uppercase tracking-wider text-muted-foreground px-2.5 py-2 align-top">{label}</th>
                        {rowsFor.map((rows, ci) => {
                          const row = rows[ri];
                          const Icon = FIT_ICON[row.state];
                          return (
                            <td key={ci} className={cn("px-2.5 py-2 align-top leading-relaxed", FIT_CLS[row.state])}>
                              <span className="inline-flex items-start gap-1.5"><Icon size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{row.text}</span></span>
                            </td>
                          );
                        })}
                      </tr>
                    ));
                  })()}
                  <tr>
                    <th scope="row" className="text-left text-[10.5px] uppercase tracking-wider text-muted-foreground px-2.5 py-2">Official</th>
                    {compared.map((s) => (
                      <td key={s.id} className="px-2.5 py-2">
                        {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-primary inline-flex items-center gap-1 hover:underline underline-offset-2">Rules & apply <ExternalLink size={11} /></a>}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground leading-relaxed border-t hairline pt-2.5">
            Eligibility text is what the Atlas has on file (community-maintained, non-authoritative). Confirm on the official page before you build a plan around any scholarship.
          </p>
        </DialogContent>
      </Dialog>

      {/* scholarship detail dialog (R23): single additive fetch on open, with
          the pipeline "Sources & verification" panel and honest amounts. */}
      <Dialog open={detailId !== null} onOpenChange={(v) => { if (!v) closeDetail(); }}>
        <DialogContent className="sm:max-w-2xl max-h-[86vh] overflow-y-auto readiness-scroll">
          <DialogHeader>
            <DialogTitle className="font-display flex items-center gap-2">
              <Landmark size={16} className="text-accent" /> {detail?.name ?? "Scholarship details"}
            </DialogTitle>
            <DialogDescription>
              {detail ? `${detail.provider}${detail.kind ? ` · ${detail.kind}` : ""}` : "Loading the record…"}
            </DialogDescription>
          </DialogHeader>

          {detailErr && (
            <p className="text-sm text-destructive" role="alert">Couldn't load the details. Close this and try again — nothing is shown half-loaded.</p>
          )}

          {detail && (
            <div className="space-y-4">
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3 rounded-xl border hairline bg-background px-4 py-3.5">
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Amount</dt>
                  <dd className="text-sm font-semibold mt-0.5">{amountCopy(detail)}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Deadline</dt>
                  <dd className="mt-0.5"><DeadlineHonesty s={detail} compact /></dd>
                </div>
                {detail.university?.name && (
                  <div>
                    <dt className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Linked university</dt>
                    <dd className="text-sm mt-0.5">{detail.university.name} <span className="text-muted-foreground">· {detail.university.country}</span></dd>
                  </div>
                )}
                {detail.entityKey && (
                  <div>
                    <dt className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Record key</dt>
                    <dd className="text-[12px] font-mono mt-0.5 break-all text-muted-foreground">{detail.entityKey}</dd>
                  </div>
                )}
              </dl>

              {detail.description && (
                <p className="text-[13.5px] leading-relaxed text-foreground/90">{detail.description}</p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {detail.url && (
                  <a href={detail.url} target="_blank" rel="noopener noreferrer nofollow">
                    <Button size="sm" variant="outline"><ExternalLink size={13} className="mr-1.5" /> Official page — the final word</Button>
                  </a>
                )}
              </div>

              {detailPipeline?.state === "needs_review" && (
                <Alert className="border-accent/45 bg-accent/8">
                  <AlertTriangle className="text-accent" />
                  <AlertTitle className="font-display text-[15px]">Conflicting evidence under review</AlertTitle>
                  <AlertDescription className="text-[13px] leading-relaxed">
                    Some facts have conflicting evidence between sources. The conflicting claims are preserved below — we don't silently pick one.
                  </AlertDescription>
                </Alert>
              )}

              <PipelineProvenancePanel pipeline={detailLoading ? undefined : detailPipeline} entityType="scholarship" />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
