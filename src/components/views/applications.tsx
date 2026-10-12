"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate, fmtMoney, fmtCompact, daysUntil, localIso } from "@/lib/api";
import { PageBanner, EmptyState, DeadlineChip, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KanbanSquare, Plus, CalendarDays, GitCommitHorizontal, CheckCircle2, Circle, Trash2, BellRing, ChevronDown, AlertTriangle, UserCheck, ShieldCheck, Info, ListPlus, Download, CircleDollarSign, BadgePercent, HandCoins } from "lucide-react";
import type { Application, Scholarship, Task } from "@/lib/types";
import { detectStacking, stackingSentence, sortItems, type CalItem } from "@/lib/calendar-utils";
import { buildIcs, downloadIcs, type IcsEvent } from "@/lib/ics";

// ————— Fee honesty (R21-g) —————
// The applications API now returns each university with a `fee` provenance
// block (same shape serializeUniversity emits) and each application with a
// `feeStatus`. null applicationFeeUSD = not in the record — rendered as
// "check the official page", NEVER as $0 or a guessed number.

type UniFeeBlock = { applicationFeeUSD?: number | null; waiverNote?: string; source?: string; verifiedAt?: string | null };
type AppRow = Application & {
  feeStatus?: string;
  university: Application["university"] & { deadlines?: { intake: string; date: string; note: string }[]; fee?: UniFeeBlock };
};

const FEE_STATUSES = ["unpaid", "paid", "waiver-requested", "waived"] as const;
const FEE_META: Record<string, { label: string; chip: string }> = {
  unpaid: { label: "unpaid", chip: "bg-secondary text-secondary-foreground" },
  paid: { label: "paid", chip: "bg-primary text-primary-foreground" },
  "waiver-requested": { label: "waiver requested", chip: "bg-accent/15 text-accent" },
  waived: { label: "waived", chip: "bg-transparent text-foreground/70 ring-1 ring-border" },
};
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

// Color-coded calendar chips — same semantic mapping as the Planner board.
const CAL_CHIP: Record<CalItem["kind"], string> = {
  application: "bg-primary/15 text-primary",
  scholarship: "bg-accent/15 text-accent",
  task: "bg-secondary text-foreground/75",
  event: "bg-foreground/10 text-foreground/75",
};
const CAL_LABEL: Record<CalItem["kind"], string> = { application: "Application", scholarship: "Scholarship", task: "Task", event: "Event" };

// ————— Readiness check (deterministic, explainable — never a prediction) —————

type ReadinessCheck = { id: string; label: string; status: "ok" | "note" | "gap" | "unknown"; detail: string; actions: string[] };
type ReadinessData = {
  checks: ReadinessCheck[];
  counts: { ok: number; note: number; gap: number; unknown: number };
  verdict: string;
  provenance: { source: string; verifiedAt: string | null; stale: boolean; staleDays: number | null; changedAt: string | null; changedDays: number | null };
};

const STATUS_META: Record<ReadinessCheck["status"], { icon: any; cls: string; word: string }> = {
  ok: { icon: CheckCircle2, cls: "readiness-ok", word: "on file & fine" },
  note: { icon: Info, cls: "readiness-note", word: "context" },
  gap: { icon: AlertTriangle, cls: "readiness-gap", word: "gap" },
  unknown: { icon: Info, cls: "readiness-unknown", word: "unknown" },
};

function ReadinessDialog({ a, onTasksChanged }: { a: Application; onTasksChanged?: () => void }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ReadinessData | null>(null);
  const [err, setErr] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ added: number; skipped: number } | null>(null);

  useEffect(() => {
    if (!open || data || err) return;
    api<{ readiness: ReadinessData }>(`/api/readiness?applicationId=${a.id}`)
      .then((r) => setData(r.readiness))
      .catch(() => setErr(true));
  }, [open, data, err, a.id]);

  const actionable = data ? data.checks.filter((c) => (c.status === "gap" || c.status === "unknown") && c.actions.length > 0).length : 0;

  const createTasks = async () => {
    setCreating(true);
    try {
      const r = await api<{ added: number; skipped: number; message: string }>("/api/readiness", { method: "POST", body: { applicationId: a.id, action: "create-tasks" } });
      setCreated({ added: r.added, skipped: r.skipped });
      toast({ title: r.message, body: r.added > 0 ? "They're in the Tasks tab, linked to this application." : "Nothing new to add — your list already covers it.", variant: "success" });
      onTasksChanged?.();
    } catch (e: any) {
      toast({ title: "Couldn't create tasks", body: e.message, variant: "error" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="mt-2 text-[11px] text-primary hover:underline underline-offset-2 inline-flex items-center gap-1 font-medium" aria-label={`Readiness check for ${a.university.name}`}>
          <ShieldCheck size={12} /> readiness
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="font-display flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Readiness — {a.university.name}</DialogTitle>
        </DialogHeader>
        {!data ? (
          <div className="space-y-2 py-2" role="status" aria-label="Checking readiness">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-10 rounded-lg bg-secondary/50 animate-pulse-soft" />)}
            {err && <p className="text-sm text-destructive">Couldn't load the check. Try closing and reopening.</p>}
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-[13px] leading-relaxed text-foreground/90">{data.verdict}</p>
            <div className="space-y-2.5 max-h-[46vh] overflow-y-auto pr-1 readiness-scroll">
              {data.checks.map((c) => {
                const meta = STATUS_META[c.status];
                const Icon = meta.icon;
                return (
                  <div key={c.id} className={`readiness-row readiness-${c.status}`}>
                    <div className="flex items-center gap-2 mb-1">
                      <Icon size={14} className="shrink-0" aria-hidden="true" />
                      <span className="text-[12px] font-semibold uppercase tracking-wider">{c.label}</span>
                      <span className={`readiness-pill ${meta.cls} ml-auto`}>{meta.word}</span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-foreground/85">{c.detail}</p>
                    {c.actions.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {c.actions.map((x, i) => <li key={i} className="text-[12px] text-muted-foreground flex gap-1.5"><span className="text-accent shrink-0" aria-hidden="true">→</span>{x}</li>)}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
            <div className={`rounded-lg px-3.5 py-2.5 text-[11.5px] leading-relaxed ${data.provenance.stale ? "readiness-stale-banner" : "bg-secondary/50 text-muted-foreground"}`}>
              {data.provenance.stale ? (
                <><b>Stale data warning:</b> this profile was last verified {data.provenance.staleDays} days ago ({fmtDate(data.provenance.verifiedAt)}). Confirm deadlines and fees on the official site before you rely on them.</>
              ) : (
                <>Checked against: {data.provenance.source} · last verified {fmtDate(data.provenance.verifiedAt)} · this is a map of what you control, never a prediction.</>
              )}
              {data.provenance.changedDays !== null && data.provenance.changedDays <= 120 && (
                <span className="block mt-1 text-primary font-medium">⟳ Requirements changed {fmtDate(data.provenance.changedAt)} ({data.provenance.changedDays}d ago) — this check already runs against the updated profile.</span>
              )}
            </div>
            {actionable > 0 && (
              <div className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3.5 py-2.5">
                <div className="flex-1 min-w-0 text-[12px] leading-relaxed text-foreground/85">
                  <b>{actionable} item{actionable === 1 ? "" : "s"} can become work.</b> Gaps and unknowns turn into tasks on this application — you stay the editor; nothing is invented.
                </div>
                <Button size="sm" onClick={createTasks} disabled={creating} className="shrink-0">
                  {creating ? "Adding…" : created ? (created.added > 0 ? `Added ${created.added}` : "All covered") : <><ListPlus size={13} className="mr-1.5" />Turn into tasks</>}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const COLUMNS = [
  { id: "shortlisted", label: "Shortlisted", hint: "flagged in the Atlas" },
  { id: "researching", label: "Researching", hint: "reading, comparing" },
  { id: "progress", label: "In progress", hint: "essays & forms underway" },
  { id: "submitted", label: "Submitted", hint: "out of your hands" },
  { id: "decision", label: "Decision", hint: "offers & outcomes" },
];

export function ApplicationsView() {
  const { go, toast } = useApp();
  const [apps, setApps] = useState<AppRow[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [recs, setRecs] = useState<any[]>([]);
  const [unis, setUnis] = useState<any[]>([]);
  const [tab, setTab] = useState("kanban");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const load = () => {
    Promise.all([
      api<{ applications: AppRow[] }>("/api/applications"),
      api<{ tasks: Task[] }>("/api/tasks"),
      api<{ recommenders: any[] }>("/api/recommenders"),
      api<{ universities: any[] }>("/api/universities"),
    ]).then(([a, t, r, u]) => { setApps(a.applications); setTasks(t.tasks); setRecs(r.recommenders); setUnis(u.universities.slice(0, 80)); });
  };
  useEffect(load, []);

  const move = async (id: string, status: string) => {
    const prev = apps;
    setApps((a) => a?.map((x) => (x.id === id ? { ...x, status } : x)) ?? null);
    try {
      await api("/api/applications", { method: "PATCH", body: { id, status } });
      if (status === "submitted") toast({ title: "Submitted 📮", body: "Badge earned if it's your first.", variant: "success" });
    } catch { if (prev) setApps(prev); toast({ title: "Could not move", variant: "error" }); }
  };

  const setDecision = async (id: string, decision: string) => {
    await api("/api/applications", { method: "PATCH", body: { id, decision } });
    load();
    if (decision === "offer") toast({ title: "OFFER recorded!", body: "Compare it against your other offers.", variant: "success" });
  };

  const patchApp = async (id: string, body: any) => { await api("/api/applications", { method: "PATCH", body: { id, ...body } }); load(); };
  const deleteApp = async (id: string) => { await api("/api/applications", { method: "DELETE", body: { id } }); load(); toast({ title: "Removed" }); };

  // Optimistic fee-status change — rolls back and explains itself on failure.
  const setFeeStatus = async (id: string, feeStatus: string) => {
    const prev = apps;
    setApps((a) => a?.map((x) => (x.id === id ? { ...x, feeStatus } : x)) ?? null);
    try {
      await api("/api/applications", { method: "PATCH", body: { id, feeStatus } });
      toast({ title: "Fee status updated", body: "The fee totals strip and this card now agree.", variant: "success" });
    } catch (e: any) {
      if (prev) setApps(prev);
      toast({ title: "Could not update fee status", body: e.message, variant: "error" });
    }
  };

  if (apps === null) return <div className="py-10"><SkeletonList rows={6} /></div>;

  const urgentOrder = apps.filter((a) => a.deadline && daysUntil(a.deadline) >= 0 && daysUntil(a.deadline) <= 21).sort((a, b) => a.deadline!.localeCompare(b.deadline!));

  // Fee totals — real recorded figures only. Universities without a fee in the
  // record (applicationFeeUSD null) are excluded from every dollar amount;
  // nothing is guessed. $0 is a legitimate recorded fee and shows as $0.
  // BUG-2 (R21 QA): status counts (waiver requests / waived) span ALL
  // applications regardless of whether the fee amount is recorded — the
  // dollar sums stay fee-known-only.
  const feeTotals = (() => {
    let paidUSD = 0, outstandingUSD = 0, waiverRequests = 0, waived = 0, knownFees = 0;
    for (const a of apps) {
      const feeUSD = a.university.fee?.applicationFeeUSD;
      if (a.feeStatus === "waiver-requested") waiverRequests += 1;
      if (a.feeStatus === "waived") waived += 1;
      if (feeUSD === null || feeUSD === undefined) continue;
      knownFees += 1;
      if (a.feeStatus === "paid") paidUSD += feeUSD;
      else if (a.feeStatus === "waiver-requested") outstandingUSD += feeUSD;
      else if (a.feeStatus !== "waived") outstandingUSD += feeUSD;
    }
    return { paidUSD, outstandingUSD, waiverRequests, waived, knownFees };
  })();

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Command Center" title="Applications, under command"
        lede="Kanban, calendar and timeline views of one cycle. Drag between columns; the prioritizer flags when deadlines stack. Everything timezone-aware and autosaved." />

      {/* Fee totals strip — computed from recorded fees only; never a guess. */}
      {feeTotals.knownFees === 0 ? (
        <div className="mb-6 rounded-xl border hairline bg-secondary/30 px-4 py-3 flex items-start gap-2.5" role="group" aria-label="Fee totals">
          <Info size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[13px] leading-relaxed text-muted-foreground"><strong className="text-foreground">Fees: not in the record for your schools yet.</strong> UniPath never guesses a fee — when the Atlas has a recorded figure for one of your universities, totals appear here. Until then, check each official admissions page.</p>
        </div>
      ) : (
        <div className="mb-6 rounded-xl border hairline bg-secondary/30 px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2" role="group" aria-label="Fee totals">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Fees</span>
          <span className="inline-flex items-center gap-1.5 text-sm" title="Sum of recorded application fees you've marked paid">
            <CircleDollarSign size={15} className="text-primary" aria-hidden="true" />
            <span className="text-[12.5px] text-muted-foreground">paid:</span>
            <strong className="tabular-nums">{usd.format(feeTotals.paidUSD)}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-sm" title="Applications with a fee-waiver request in progress">
            <BadgePercent size={15} className="text-accent" aria-hidden="true" />
            <span className="text-[12.5px] text-muted-foreground">waiver requests:</span>
            <strong className="tabular-nums">{feeTotals.waiverRequests}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-sm" title="Recorded fees not yet paid or waived. Universities with no fee in the record are never counted or guessed.">
            <HandCoins size={15} className="text-foreground/70" aria-hidden="true" />
            <span className="text-[12.5px] text-muted-foreground">outstanding (known fees):</span>
            <strong className="tabular-nums">{usd.format(feeTotals.outstandingUSD)}</strong>
          </span>
          {feeTotals.waived > 0 && <span className="text-[11.5px] text-muted-foreground">· {feeTotals.waived} waived</span>}
          <span className="ml-auto text-[11px] text-muted-foreground">from {feeTotals.knownFees} application{feeTotals.knownFees === 1 ? "" : "s"} with a recorded fee</span>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-6 max-w-full overflow-x-auto tab-scroll" role="tablist" aria-label="Command Center views">
          <TabsTrigger value="kanban"><KanbanSquare size={14} className="mr-1.5" /> Kanban</TabsTrigger>
          <TabsTrigger value="calendar"><CalendarDays size={14} className="mr-1.5" /> Calendar</TabsTrigger>
          <TabsTrigger value="timeline"><GitCommitHorizontal size={14} className="mr-1.5" /> Timeline</TabsTrigger>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="recommenders">Recommenders</TabsTrigger>
        </TabsList>

        {/* ————— KANBAN ————— */}
        <TabsContent value="kanban">
          {urgentOrder.length >= 3 && (
            <div className="mb-5 rounded-xl border border-accent/40 bg-accent/5 p-4 text-sm flex gap-2.5">
              <AlertTriangle size={17} className="text-accent shrink-0 mt-0.5" />
              <p><strong>{urgentOrder.length} deadlines within 21 days.</strong> Suggested order: {urgentOrder.map((a) => a.university.name).join(" → ")}. Batch the essay skeleton first.</p>
            </div>
          )}
          <div className="grid md:grid-cols-3 xl:grid-cols-5 gap-4">
            {COLUMNS.map((col) => {
              const items = apps.filter((a) => a.status === col.id);
              return (
                <div key={col.id}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(col.id); }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((c) => (c === col.id ? null : c)); }}
                  onDrop={() => { if (dragId) { move(dragId, col.id); setDragId(null); } setDragOver(null); }}
                  className={`rounded-xl border p-3 min-h-[180px] transition-colors ${dragOver === col.id && dragId ? "border-primary bg-primary/10 border-dashed" : "bg-secondary/40 hairline"}`}>
                  <div className="flex items-baseline justify-between mb-1">
                    <h3 className="text-[13px] font-semibold uppercase tracking-wider">{col.label}</h3>
                    <span className={`text-[10.5px] font-semibold tabular-nums rounded-full px-1.5 py-0.5 min-w-[20px] text-center transition-colors ${
                      dragOver === col.id && dragId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
                    }`}>{items.length}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mb-3">{col.hint}</p>
                  <div className="space-y-2.5">
                    {items.map((a) => (
                      <div key={a.id} draggable onDragStart={() => setDragId(a.id)}
                        className={`group relative rounded-lg border hairline bg-card p-3.5 pl-4 cursor-grab active:cursor-grabbing hover:card-shadow hover:-translate-y-px transition-all ${a.priority === 1 ? "border-l-2 border-l-accent" : ""} ${a.decision === "offer" ? "bg-primary/4 border-primary/30" : ""}`}>
                        {a.priority === 1 && (
                          <span className="absolute top-2.5 left-1 text-[8px] font-bold text-accent tracking-widest" aria-label="Top priority">★</span>
                        )}
                        <button className="text-[13px] font-medium leading-snug text-left hover:underline underline-offset-2" onClick={() => go("university", { id: a.universityId })}>{a.university.name}</button>
                        <div className="text-[11px] text-muted-foreground mt-0.5">{a.program}</div>
                        {a.deadline && (
                          <div className="mt-2"><DeadlineChip days={daysUntil(a.deadline)} /></div>
                        )}
                        <FeeControl a={a} onSetFee={setFeeStatus} />
                        <div className="flex items-center justify-between mt-2.5">
                          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{a.intake}</span>
                          {a.status === "decision" && (
                            <Select value={a.decision} onValueChange={(v) => setDecision(a.id, v)}>
                              <SelectTrigger className="h-6 w-[104px] text-[11px] px-2"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">no decision</SelectItem>
                                <SelectItem value="offer">OFFER</SelectItem>
                                <SelectItem value="waitlist">waitlist</SelectItem>
                                <SelectItem value="reject">rejected</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                        {a.decision !== "none" && (
                          <div className={`mt-2 text-[10.5px] font-bold uppercase tracking-wide ${a.decision === "offer" ? "text-primary" : a.decision === "reject" ? "text-destructive" : "text-muted-foreground"}`}>{a.decision === "offer" ? "◆ offer" : a.decision === "reject" ? "✕ rejected" : "… waitlist"}</div>
                        )}
                        <div className="flex items-center gap-3">
                          <ReadinessDialog a={a} onTasksChanged={load} />
                          <AppEdit a={a} unis={unis} onPatch={patchApp} onDelete={deleteApp} />
                        </div>
                      </div>
                    ))}
                  </div>
                  <NewAppDialog unis={unis} defaultStatus={col.id} onCreated={(app) => { setApps((x) => [...(x ?? []), app]); toast({ title: "Application added", variant: "success" }); }} />
                </div>
              );
            })}
          </div>
        </TabsContent>

        {/* ————— CALENDAR ————— */}
        <TabsContent value="calendar">
          <CalendarBoard apps={apps} tasks={tasks} />
        </TabsContent>

        {/* ————— TIMELINE ————— */}
        <TabsContent value="timeline">
          <div className="relative pl-6 border-l-2 border-border space-y-8 max-w-2xl">
            {apps.filter((a) => a.deadline).sort((a, b) => a.deadline!.localeCompare(b.deadline!)).map((a) => (
              <div key={a.id} className="relative">
                <span className={`absolute -left-[31px] w-3.5 h-3.5 rounded-full border-2 border-background ${daysUntil(a.deadline!) < 0 ? "bg-destructive" : daysUntil(a.deadline!) <= 14 ? "bg-accent" : "bg-primary"}`} />
                <div className="rounded-xl border hairline bg-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-sm">{a.university.name} — {a.program}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{fmtDate(a.deadline)} · {a.intake}</div>
                    </div>
                    <DeadlineChip days={daysUntil(a.deadline!)} />
                  </div>
                  <div className="mt-2.5 h-1.5 rounded-full bg-secondary overflow-hidden">
                    <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.max(6, Math.min(100, (1 - daysUntil(a.deadline!) / 120) * 100))}%` }} />
                  </div>
                </div>
              </div>
            ))}
            {apps.filter((a) => a.deadline).length === 0 && <div className="text-sm text-muted-foreground py-6">No dated applications yet.</div>}
          </div>
        </TabsContent>

        {/* ————— TASKS ————— */}
        <TabsContent value="tasks"><TasksBoard tasks={tasks} apps={apps} reload={load} /></TabsContent>

        {/* ————— RECOMMENDERS ————— */}
        <TabsContent value="recommenders"><RecommendersBoard recs={recs} reload={load} /></TabsContent>
      </Tabs>
    </div>
  );
}

// ————— Fee control on each application card —————
// Chip = current feeStatus (muted/primary/accent/outline), Select to change it.
// Next to it, the university's recorded fee — or the honest "not in the record"
// line. Waiver criteria from the Atlas shown when present.
function FeeControl({ a, onSetFee }: { a: AppRow; onSetFee: (id: string, feeStatus: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const status = a.feeStatus && FEE_META[a.feeStatus] ? a.feeStatus : "unpaid";
  const meta = FEE_META[status];
  const fee = a.university.fee;
  const feeUSD = fee?.applicationFeeUSD ?? null;
  const waiverNote = fee?.waiverNote ?? "";
  const feeTitle = `${fee?.source ? `Source: ${fee.source}` : "Source: not recorded"} · ${fee?.verifiedAt ? `fee verified ${fmtDate(fee.verifiedAt)}` : "not yet human-verified"}`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Select
        value={status}
        disabled={busy}
        onValueChange={async (v) => {
          if (v === status) return;
          setBusy(true);
          try { await onSetFee(a.id, v); } finally { setBusy(false); }
        }}
      >
        <SelectTrigger
          className={`h-5 w-auto gap-1 rounded-full border-0 px-2 text-[9.5px] font-semibold uppercase tracking-wide ${meta.chip} [&>svg]:size-3 [&>svg]:opacity-70`}
          aria-label={`Application fee status for ${a.university.name}: ${meta.label}. Change fee status.`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FEE_STATUSES.map((s) => (
            <SelectItem key={s} value={s}>{FEE_META[s].label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {feeUSD === null ? (
        <span className="text-[10.5px] italic text-muted-foreground" title="This application fee isn't in UniPath's record — never guessed. Check the official admissions page.">Fee: check official page</span>
      ) : (
        <span className="text-[10.5px] text-muted-foreground" title={feeTitle}>{usd.format(feeUSD)} fee</span>
      )}
      {waiverNote && (
        <span className="basis-full flex items-start gap-1 text-[10px] leading-snug text-muted-foreground" title={`Waiver criteria · ${feeTitle}`}>
          <Info size={10} className="text-accent shrink-0 mt-px" aria-hidden="true" />
          <span className="line-clamp-2">{waiverNote}</span>
        </span>
      )}
    </div>
  );
}

function AppEdit({ a, unis, onPatch, onDelete }: { a: Application; unis: any[]; onPatch: (id: string, body: any) => void; onDelete: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(a.notes);
  const [program, setProgram] = useState(a.program);
  const [deadline, setDeadline] = useState(a.deadline ? localIso(new Date(a.deadline)) : "");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="mt-2 text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2">edit details</button>
      </DialogTrigger>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle className="font-display">{a.university.name}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Program</Label>
            <Input value={program} onChange={(e) => setProgram(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Deadline</Label>
            <Input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="What's left? Who's waiting on you?" />
          </div>
          <div className="flex justify-between">
            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => { onDelete(a.id); setOpen(false); }}><Trash2 size={13} className="mr-1" /> Remove</Button>
            <Button size="sm" onClick={() => { onPatch(a.id, { notes, program, deadline: deadline || null }); setOpen(false); }}>Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewAppDialog({ unis, defaultStatus, onCreated }: { unis: any[]; defaultStatus: string; onCreated: (a: Application) => void }) {
  const [open, setOpen] = useState(false);
  const [uniId, setUniId] = useState("");
  const [program, setProgram] = useState("");
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useApp((s) => s.toast);

  const create = async () => {
    if (!uniId || !program.trim()) { toast({ title: "Pick a university and program", variant: "error" }); return; }
    setBusy(true);
    try {
      const r = await api<{ application: Application }>("/api/applications", { method: "POST", body: { universityId: uniId, program, status: defaultStatus, deadline: deadline || null } });
      onCreated(r.application); setOpen(false); setUniId(""); setProgram(""); setDeadline("");
    } catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="mt-3 w-full border border-dashed hairline rounded-lg py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors inline-flex items-center justify-center gap-1"><Plus size={13} /> add here</button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">Track an application</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>University</Label>
            <Select value={uniId} onValueChange={setUniId}>
              <SelectTrigger><SelectValue placeholder="Choose from the Atlas…" /></SelectTrigger>
              <SelectContent className="max-h-64">
                {unis.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Program</Label>
            <Input value={program} onChange={(e) => setProgram(e.target.value)} placeholder="e.g. Computer Science" />
          </div>
          <div className="space-y-1.5">
            <Label>Deadline</Label>
            <Input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </div>
          <Button onClick={create} disabled={busy} className="w-full">{busy ? "Adding…" : "Add application"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CalendarBoard({ apps, tasks }: { apps: AppRow[]; tasks: Task[] }) {
  const { toast } = useApp();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });

  // Scholarship deadlines come from the Atlas (GET /api/scholarships); task
  // dues are the same GET /api/tasks payload the parent already holds fresh.
  const [schols, setSchols] = useState<Scholarship[] | null>(null);
  const [scholErr, setScholErr] = useState(false);
  const loadSchols = () => {
    setSchols(null); setScholErr(false);
    api<{ scholarships: Scholarship[] }>("/api/scholarships")
      .then((r) => setSchols(r.scholarships))
      .catch(() => setScholErr(true));
  };
  useEffect(() => {
    // Initial load: fetch without touching state synchronously (the rule
    // against setState-in-effect). Retry button calls loadSchols instead.
    let alive = true;
    api<{ scholarships: Scholarship[] }>("/api/scholarships")
      .then((r) => { if (alive) setSchols(r.scholarships); })
      .catch(() => { if (alive) setScholErr(true); });
    return () => { alive = false; };
  }, []);

  // One honest board: application deadlines + scholarship deadlines + open
  // task dues (done tasks never appear). Invalid dates are skipped, never
  // invented.
  const allItems: CalItem[] = useMemo(() => {
    const items: CalItem[] = [];
    for (const a of apps) {
      if (!a.deadline) continue;
      const d = new Date(a.deadline);
      if (Number.isNaN(d.getTime())) continue;
      items.push({ id: `app-${a.id}`, kind: "application", title: `${a.university.name} — application deadline`, detail: a.program, date: d.toISOString(), ref: "applications", feeStatus: a.feeStatus });
    }
    for (const s of schols ?? []) {
      if (!s?.deadline) continue;
      const d = new Date(s.deadline);
      if (Number.isNaN(d.getTime())) continue;
      items.push({ id: `sch-${s.id}`, kind: "scholarship", title: s.name, detail: s.provider, date: d.toISOString(), ref: "scholarships" });
    }
    for (const t of tasks) {
      if (!t.due || t.done) continue;
      const d = new Date(t.due);
      if (Number.isNaN(d.getTime())) continue;
      items.push({ id: `task-${t.id}`, kind: "task", title: t.title, date: d.toISOString(), ref: "applications" });
    }
    return sortItems(items);
  }, [apps, schols, tasks]);

  const stacking = useMemo(() => detectStacking(allItems), [allItems]);

  const exportIcs = () => {
    if (allItems.length === 0) return;
    const events: IcsEvent[] = allItems.map((it) => {
      // Local calendar day — matches what the grid shows for each item.
      const d = new Date(it.date);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { uid: it.id, title: it.title, allDayDate: day, description: [CAL_LABEL[it.kind], it.detail].filter(Boolean).join(" · ") };
    });
    downloadIcs(buildIcs(events, "UniPath — applications calendar"), "unipath-applications.ics");
    toast({ title: "Calendar exported", body: `${events.length} dated item${events.length === 1 ? "" : "s"} written to unipath-applications.ics — drops into Google Calendar, Outlook or any ICS app.`, variant: "success" });
  };

  const year = month.getFullYear(); const mon = month.getMonth();
  const first = new Date(year, mon, 1);
  const startDay = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, mon + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(startDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, mon, i + 1))];

  const itemsFor = (d: Date) => allItems.filter((it) => new Date(it.date).toDateString() === d.toDateString());

  return (
    <div>
      {/* Stacking warning — accent-tinted, capped at 2 banners (same detector as the Planner). */}
      {stacking.length > 0 && (
        <div className="mb-4 space-y-2 max-w-4xl" role="status" aria-label="Deadline stacking warnings">
          {stacking.slice(0, 2).map((w) => (
            <div key={w.weekStart} className="flex items-start gap-2.5 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3">
              <AlertTriangle size={15} className="text-accent mt-0.5 shrink-0" aria-hidden="true" />
              <p className="text-[13px] leading-relaxed text-foreground/85">{stackingSentence(w)}</p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 max-w-4xl">
        <h3 className="font-display text-lg font-semibold">{month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h3>
        <div className="flex items-center gap-1.5">
          <div className="hidden sm:flex items-center gap-3 mr-3" aria-hidden="true">
            {(["application", "scholarship", "task"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className={`inline-block w-2 h-2 rounded-sm ${k === "application" ? "bg-primary/60" : k === "scholarship" ? "bg-accent/60" : "bg-foreground/30"}`} />
                {CAL_LABEL[k]}
              </span>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={exportIcs} disabled={allItems.length === 0}
            aria-label={`Export all ${allItems.length} dated items as unipath-applications.ics calendar file`}>
            <Download size={13} className="mr-1.5" /> Export .ics
          </Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(new Date(year, mon - 1, 1))} aria-label="Previous month">←</Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(new Date(year, mon + 1, 1))} aria-label="Next month">→</Button>
        </div>
      </div>
      {scholErr && (
        <div className="mb-3 text-[12px] text-muted-foreground flex items-center gap-1.5" role="status">
          <Info size={12} className="text-accent shrink-0" aria-hidden="true" />
          <span>Scholarship deadlines couldn't be loaded — the board still shows applications and tasks.</span>
          <button className="text-primary hover:underline underline-offset-2 font-medium" onClick={loadSchols} aria-label="Retry loading scholarship deadlines">retry</button>
        </div>
      )}
      {!scholErr && schols === null && <div className="mb-3 text-[12px] text-muted-foreground" role="status">Loading scholarship deadlines…</div>}
      <div className="grid grid-cols-7 gap-1.5 max-w-4xl">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="text-[10px] uppercase tracking-wider text-muted-foreground text-center pb-1">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const dayItems = itemsFor(d);
          const isToday = d.toDateString() === new Date().toDateString();
          return (
            <div key={i} className={`min-h-[76px] rounded-lg border hairline p-1.5 text-xs ${isToday ? "border-primary bg-primary/5" : "bg-card"}`}>
              <div className={`font-medium mb-1 ${isToday ? "text-primary" : ""}`}>{d.getDate()}</div>
              {dayItems.slice(0, 4).map((it) => (
                <div key={it.id} className={`truncate rounded px-1 py-0.5 mb-0.5 text-[10px] font-medium ${CAL_CHIP[it.kind]}`}
                  title={[it.title, it.detail, it.feeStatus ? `fee ${it.feeStatus}` : null].filter(Boolean).join(" · ")}
                  aria-label={`${CAL_LABEL[it.kind]}: ${it.title}${it.detail ? ` — ${it.detail}` : ""}${it.feeStatus ? `, fee ${it.feeStatus}` : ""}`}>
                  {it.title}
                </div>
              ))}
              {dayItems.length > 4 && <div className="text-[9.5px] text-muted-foreground px-1">+{dayItems.length - 4} more</div>}
            </div>
          );
        })}
      </div>
      {allItems.length === 0 && (
        <p className="mt-4 text-[12.5px] text-muted-foreground max-w-3xl">Nothing dated yet — application deadlines, scholarship deadlines and open task dues will land here as you add them.</p>
      )}
    </div>
  );
}

function TasksBoard({ tasks, apps, reload }: { tasks: Task[]; apps: Application[]; reload: () => void }) {
  const { toast } = useApp();
  const [title, setTitle] = useState("");
  const [appId, setAppId] = useState("");
  const [due, setDue] = useState("");
  const [est, setEst] = useState("");

  const add = async () => {
    if (!title.trim()) return;
    await api("/api/tasks", { method: "POST", body: { title, applicationId: appId || null, due: due || null, estimateMins: Number(est) || 0 } });
    setTitle(""); setDue(""); setEst(""); setAppId(""); reload(); toast({ title: "Task added", variant: "success" });
  };
  const toggle = async (t: Task) => { await api("/api/tasks", { method: "PATCH", body: { id: t.id, done: !t.done } }); reload(); };
  const toggleSub = async (t: Task, i: number) => {
    // Defensive: the API now always sends an array, but a malformed payload
    // must degrade to a no-op, never take the whole board down.
    const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
    const subtasks = subs.map((s, j) => (j === i ? { ...s, done: !s.done } : s));
    await api("/api/tasks", { method: "PATCH", body: { id: t.id, subtasks } }); reload();
  };
  const remove = async (id: string) => { await api("/api/tasks", { method: "DELETE", body: { id } }); reload(); };
  const remind = async (t: Task) => { await api("/api/tasks", { method: "PATCH", body: { id: t.id, done: t.done } }); toast({ title: "Noted", body: "This task stays pinned in your dashboard." }); };

  const open = tasks.filter((t) => !t.done);
  const totalEst = open.reduce((a, t) => a + (t.estimateMins ?? 0), 0);

  return (
    <div className="grid lg:grid-cols-[1fr_320px] gap-6">
      <div className="rounded-xl border hairline bg-card divide-y hairline overflow-hidden">
        {open.length === 0 && <div className="px-5 py-10 text-sm text-muted-foreground text-center">No open tasks — either you're a machine or you should add one below.</div>}
        {open.map((t) => {
          const appName = t.applicationId ? apps.find((a) => a.id === t.applicationId)?.university.name : null;
          return (
            <div key={t.id} className="px-4 py-3.5 group">
              <div className="flex items-center gap-3">
                <button onClick={() => toggle(t)} aria-label="Complete task"><Circle size={17} className="text-muted-foreground hover:text-primary transition-colors" /></button>
                <div className="flex-1 min-w-0">
                  <div className="text-sm flex items-center gap-2 flex-wrap">
                    <span>{t.title}</span>
                    {t.assignedBy && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-accent bg-accent/10 rounded-full px-1.5 py-0.5" title={`Assigned by ${t.assignedBy}${t.assignedAt ? ` on ${fmtDate(t.assignedAt)}` : ""} — your call when it's done`}>
                        <UserCheck size={10} aria-hidden="true" /> {t.assignedBy.split(" ")[0]}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap gap-x-3">
                    {appName && <span className="text-primary">{appName}</span>}
                    {t.due && <span>due {fmtDate(t.due)}</span>}
                    {t.estimateMins > 0 && <span>~{t.estimateMins}m</span>}
                  </div>
                </div>
                {t.due && <DeadlineChip days={daysUntil(t.due)} />}
                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => remind(t)} title="Pin to dashboard"><BellRing size={13} /></Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => remove(t.id)} title="Delete"><Trash2 size={13} /></Button>
                </div>
              </div>
              {Array.isArray(t.subtasks) && t.subtasks.length > 0 && (
                <div className="ml-9 mt-1.5 space-y-1">
                  {t.subtasks.map((s, i) => (
                    <button key={i} onClick={() => toggleSub(t, i)} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                      <span className={`w-3 h-3 rounded-sm border ${s.done ? "bg-primary border-primary" : "hairline"}`} aria-hidden="true" />
                      <span className={s.done ? "line-through" : ""}>{s.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {tasks.some((t) => t.done) && (
          <div className="px-4 py-2.5 text-[11px] text-muted-foreground">{tasks.filter((t) => t.done).length} completed — nice.</div>
        )}
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border hairline bg-card p-4 space-y-3">
          <h3 className="font-display font-semibold">Add task</h3>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" onKeyDown={(e) => e.key === "Enter" && add()} />
          <Select value={appId} onValueChange={setAppId}>
            <SelectTrigger className="h-9"><SelectValue placeholder="Link to application (optional)" /></SelectTrigger>
            <SelectContent>{apps.map((a) => <SelectItem key={a.id} value={a.id}>{a.university.name}</SelectItem>)}</SelectContent>
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="h-9" />
            <Input type="number" value={est} onChange={(e) => setEst(e.target.value)} placeholder="Est. minutes" className="h-9" />
          </div>
          <Button className="w-full" size="sm" onClick={add}><Plus size={14} className="mr-1" /> Add</Button>
        </div>
        <div className="rounded-xl border hairline bg-secondary/40 p-4 text-sm">
          <div className="font-display font-semibold mb-1.5">Streak tracking</div>
          <p className="text-muted-foreground text-[13px] leading-relaxed">Open work: <strong className="text-foreground">{open.length} tasks</strong>{totalEst > 0 && <> ≈ <strong className="text-foreground">{fmtCompact(totalEst)} min</strong> total</>}. Clearing everything due this week earns the <em>Deadline Hero</em> badge.</p>
        </div>
      </div>
    </div>
  );
}

function RecommendersBoard({ recs, reload }: { recs: any[]; reload: () => void }) {
  const { toast } = useApp();
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [rel, setRel] = useState(""); const [due, setDue] = useState("");

  const add = async () => {
    if (!name.trim()) return;
    await api("/api/recommenders", { method: "POST", body: { name, email, relationship: rel, due: due || null } });
    setName(""); setEmail(""); setRel(""); setDue(""); reload();
  };
  const setStatus = async (id: string, status: string) => { await api("/api/recommenders", { method: "PATCH", body: { id, status } }); reload(); };
  const nudge = async (r: any) => {
    const res = await api<{ message: string }>("/api/recommenders", { method: "PATCH", body: { id: r.id, remind: true } });
    toast({ title: "Reminder sent", body: res.message });
  };
  const remove = async (id: string) => { await api("/api/recommenders", { method: "DELETE", body: { id } }); reload(); };

  const STATUS_STYLE: Record<string, string> = { requested: "bg-secondary text-secondary-foreground", accepted: "bg-primary/10 text-primary", submitted: "bg-primary text-primary-foreground", declined: "bg-destructive/10 text-destructive" };

  return (
    <div className="grid lg:grid-cols-[1fr_320px] gap-6">
      <div className="space-y-3">
        {recs.length === 0 && (
          <div className="rounded-xl border hairline border-dashed p-8 text-center text-sm text-muted-foreground">
            No recommender requests yet. Teachers need <strong className="text-foreground">4+ weeks</strong> of lead time — ask early, ask politely.
          </div>
        )}
        {recs.map((r) => (
          <div key={r.id} className="rounded-xl border hairline bg-card p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[180px]">
              <div className="text-sm font-medium">{r.name}</div>
              <div className="text-xs text-muted-foreground">{r.relationship}{r.email ? ` · ${r.email}` : ""}{r.due ? ` · due ${fmtDate(r.due)}` : ""}</div>
              {r.note && <div className="text-xs italic text-muted-foreground mt-1">{r.note}</div>}
            </div>
            <span className={`text-[10.5px] uppercase tracking-wider font-semibold px-2 py-1 rounded-full ${STATUS_STYLE[r.status]}`}>{r.status}</span>
            <div className="flex gap-1.5">
              {r.status !== "submitted" && (
                <Button size="sm" variant="outline" onClick={() => nudge(r)}><BellRing size={13} className="mr-1" /> Nudge</Button>
              )}
              {r.status === "accepted" && <Button size="sm" variant="ghost" onClick={() => setStatus(r.id, "submitted")}>Mark submitted</Button>}
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => remove(r.id)} aria-label="Remove"><Trash2 size={13} /></Button>
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-xl border hairline bg-card p-4 space-y-3 h-fit">
        <h3 className="font-display font-semibold">Request a letter</h3>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Recommender name" />
        <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" />
        <Input value={rel} onChange={(e) => setRel(e.target.value)} placeholder="Relationship — e.g. Physics teacher" />
        <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        <Button className="w-full" size="sm" onClick={add}><Plus size={14} className="mr-1" /> Add request</Button>
        <p className="text-[11px] text-muted-foreground leading-relaxed">Nudges are gentle and capped at one per week — this is the polite-minder, not a spam cannon.</p>
      </div>
    </div>
  );
}
