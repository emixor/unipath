"use client";

import { useEffect, useState } from "react";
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
import { KanbanSquare, Plus, CalendarDays, GitCommitHorizontal, CheckCircle2, Circle, Trash2, BellRing, ChevronDown, AlertTriangle, UserCheck, ShieldCheck, Info, ListPlus } from "lucide-react";
import type { Application, Task } from "@/lib/types";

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
  const [apps, setApps] = useState<Application[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [recs, setRecs] = useState<any[]>([]);
  const [unis, setUnis] = useState<any[]>([]);
  const [tab, setTab] = useState("kanban");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const load = () => {
    Promise.all([
      api<{ applications: Application[] }>("/api/applications"),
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

  if (apps === null) return <div className="py-10"><SkeletonList rows={6} /></div>;

  const urgentOrder = apps.filter((a) => a.deadline && daysUntil(a.deadline) >= 0 && daysUntil(a.deadline) <= 21).sort((a, b) => a.deadline!.localeCompare(b.deadline!));

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Command Center" title="Applications, under command"
        lede="Kanban, calendar and timeline views of one cycle. Drag between columns; the prioritizer flags when deadlines stack. Everything timezone-aware and autosaved." />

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

function CalendarBoard({ apps, tasks }: { apps: Application[]; tasks: Task[] }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const year = month.getFullYear(); const mon = month.getMonth();
  const first = new Date(year, mon, 1);
  const startDay = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, mon + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(startDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, mon, i + 1))];

  const eventsFor = (d: Date) => {
    const appsOnDay = apps.filter((a) => a.deadline && new Date(a.deadline).toDateString() === d.toDateString());
    const tasksOnDay = tasks.filter((t) => t.due && !t.done && new Date(t.due).toDateString() === d.toDateString());
    return { appsOnDay, tasksOnDay };
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4 max-w-3xl">
        <h3 className="font-display text-lg font-semibold">{month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h3>
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setMonth(new Date(year, mon - 1, 1))}>←</Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(new Date(year, mon + 1, 1))}>→</Button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1.5 max-w-4xl">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="text-[10px] uppercase tracking-wider text-muted-foreground text-center pb-1">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const { appsOnDay, tasksOnDay } = eventsFor(d);
          const isToday = d.toDateString() === new Date().toDateString();
          return (
            <div key={i} className={`min-h-[76px] rounded-lg border hairline p-1.5 text-xs ${isToday ? "border-primary bg-primary/5" : "bg-card"}`}>
              <div className={`font-medium mb-1 ${isToday ? "text-primary" : ""}`}>{d.getDate()}</div>
              {appsOnDay.map((a) => (
                <div key={a.id} className="truncate rounded px-1 py-0.5 mb-0.5 bg-accent/12 text-accent text-[10px] font-medium" title={`${a.university.name} deadline`}>{a.university.name}</div>
              ))}
              {tasksOnDay.slice(0, 2).map((t) => (
                <div key={t.id} className="truncate rounded px-1 py-0.5 bg-secondary text-[10px]" title={t.title}>{t.title}</div>
              ))}
            </div>
          );
        })}
      </div>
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
