"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList, Stat, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { buildIcs, downloadIcs } from "@/lib/ics";
import type { RosterData, RosterStudent } from "@/lib/types";
import {
  ClipboardList, CalendarDays, FileLock2, ListTodo, Flag, StickyNote, Pin,
  UserPlus, Search, ChevronDown, GraduationCap, Sparkle, HeartPulse, Inbox, MessageCircle, Printer,
  UserCheck, CalendarPlus, X as XIcon, MailOpen, PenLine, CheckCircle2, Hourglass,
} from "lucide-react";

/**
 * Counselor Desk — the caseload workspace (spec §3 counselor role).
 * Every number is computed live from the student's real workspace; signals
 * state why they fired; notes and flags are private to this counselor.
 */

const FLAGS: { id: string; label: string; chip: string; dot: string }[] = [
  { id: "none", label: "No flag", chip: "bg-secondary text-secondary-foreground", dot: "bg-muted-foreground/40" },
  { id: "watch", label: "Watch", chip: "bg-amber-500/12 text-amber-700 dark:text-amber-400", dot: "bg-amber-500" },
  { id: "risk", label: "At risk", chip: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
  { id: "celebrate", label: "Celebrate", chip: "bg-primary/10 text-primary", dot: "bg-primary" },
];

const STATUS_COLORS: Record<string, string> = {
  shortlisted: "bg-muted-foreground/30",
  researching: "bg-muted-foreground/50",
  progress: "bg-accent",
  submitted: "bg-primary",
  decision: "bg-foreground/70",
};
const STATUS_LABELS: Record<string, string> = {
  shortlisted: "Shortlisted", researching: "Researching", progress: "In progress",
  submitted: "Submitted", decision: "Decision",
};

function StatusBar({ byStatus, total }: { byStatus: Record<string, number>; total: number }) {
  if (!total) return <div className="h-1.5 rounded-full bg-secondary w-full" aria-hidden="true" />;
  const order = ["shortlisted", "researching", "progress", "submitted", "decision"];
  return (
    <div className="flex h-1.5 rounded-full overflow-hidden bg-secondary" role="img"
      aria-label={order.filter((s) => byStatus[s]).map((s) => `${byStatus[s]} ${STATUS_LABELS[s]}`).join(", ") || "no applications"}>
      {order.map((s) => byStatus[s] ? (
        <span key={s} className={cn(STATUS_COLORS[s], "h-full")} style={{ width: `${(byStatus[s] / total) * 100}%` }}
          title={`${byStatus[s]} ${STATUS_LABELS[s]}`} />
      ) : null)}
    </div>
  );
}

function PulseDots({ pulse }: { pulse: NonNullable<RosterStudent["pulse"]> }) {
  const moodWord = pulse.mood >= 4 ? "steady-bright" : pulse.mood >= 2.5 ? "level" : "heavy";
  const loadWord = pulse.load >= 4 ? "loaded" : pulse.load >= 2.5 ? "steady" : "light";
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground" title={`${pulse.days} check-ins in the last 7 days${pulse.lastNote ? ` — latest note: “${pulse.lastNote}”` : ""}`}>
      <HeartPulse size={13} className="text-accent shrink-0" aria-hidden="true" />
      <span>7-day pulse: mood <b className="text-foreground font-semibold tabular-nums">{pulse.mood}</b>/5 ({moodWord}), load <b className="text-foreground font-semibold tabular-nums">{pulse.load}</b>/5 ({loadWord})</span>
    </div>
  );
}

export type ReviewRound = NonNullable<RosterStudent["reviews"]>[number];

function StudentCard({ s, me, onFlag, onNote, onAssign, onRetract, onReview, expanded, onToggle }: {
  s: RosterStudent; me: { id: string; name: string }; onFlag: (flag: string) => void;
  onNote: () => void; onAssign: () => void; onRetract: (taskId: string, studentName: string) => void;
  onReview: (round: ReviewRound) => void;
  expanded: boolean; onToggle: () => void;
}) {
  const flag = FLAGS.find((f) => f.id === s.flag) ?? FLAGS[0];
  return (
    <div className={cn(
      "border hairline rounded-xl bg-card overflow-hidden transition-all hover:card-shadow motion-safe:hover:-translate-y-0.5",
      s.flag === "risk" && "border-destructive/30",
      s.flag === "celebrate" && "border-primary/35",
    )}>
      {/* header */}
      <button onClick={onToggle} aria-expanded={expanded}
        className="w-full text-left p-4 flex items-start gap-3 hover:bg-secondary/30 transition-colors">
        <HueAvatar name={s.student.name} hue={s.student.avatarHue} size={42} verified={s.student.verified} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-display font-semibold text-[15px] leading-tight">{s.student.name}</span>
            <span className={cn("inline-flex items-center gap-1 text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full", flag.chip)}>
              <span className={cn("w-1.5 h-1.5 rounded-full", flag.dot)} aria-hidden="true" />{flag.label}
            </span>
          </div>
          <div className="text-[12px] text-muted-foreground mt-0.5 truncate">
            {s.student.field || "Field undecided"} · {s.student.country}
            {s.student.grade ? ` · ${s.student.grade}` : ""} · {s.student.stage || "exploring"}
          </div>
          <div className="mt-2.5">
            <StatusBar byStatus={s.stats.byStatus} total={s.stats.apps} />
          </div>
        </div>
        <div className="text-right shrink-0 hidden sm:block">
          <div className="font-display text-xl font-semibold leading-none tabular-nums">{s.stats.apps}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">apps</div>
        </div>
        {s.reviews.some((r) => r.status === "requested") && (
          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-accent bg-accent/10 rounded-full px-2 py-1" title="A shared draft is waiting for your review">
            <MailOpen size={11} /> draft
          </span>
        )}
        <ChevronDown size={16} className={cn("text-muted-foreground shrink-0 transition-transform mt-1.5", expanded && "rotate-180")} aria-hidden="true" />
      </button>

      {/* measured rail */}
      <div className="px-4 pb-3 grid grid-cols-2 md:grid-cols-4 gap-2.5 text-[11.5px]">
        <div className="flex items-center gap-1.5 min-w-0" title="Next deadline (live from their Command Center)">
          <CalendarDays size={13} className="text-accent shrink-0" aria-hidden="true" />
          {s.nextDeadline ? (
            <span className="truncate">next: {s.nextDeadline.university.length > 22 ? s.nextDeadline.university.slice(0, 22) + "…" : s.nextDeadline.university} · <b className="tabular-nums">{s.nextDeadline.days}d</b></span>
          ) : <span className="text-muted-foreground">no deadlines set</span>}
        </div>
        <div className="flex items-center gap-1.5" title="Open tasks / overdue">
          <ListTodo size={13} className="text-primary shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{s.stats.openTasks} open{s.stats.overdueTasks ? `, ${s.stats.overdueTasks} overdue` : ""}</span>
        </div>
        <div className="flex items-center gap-1.5" title="Documents in their vault (count only — contents stay encrypted to them)">
          <FileLock2 size={13} className="text-primary shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{s.stats.docs} doc{s.stats.docs === 1 ? "" : "s"}</span>
        </div>
        <div className="flex items-center gap-1.5" title="Offers on their Decision Desk">
          <Sparkle size={13} className="text-accent shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{s.stats.offers} offer{s.stats.offers === 1 ? "" : "s"}</span>
        </div>
      </div>

      {/* signals — each states why it fired */}
      {s.signals.length > 0 && (
        <div className="px-4 pb-3 space-y-1">
          {s.signals.map((sig, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
              <Flag size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>Measured: {sig}</span>
            </div>
          ))}
        </div>
      )}

      {s.pulse && <div className="px-4 pb-3"><PulseDots pulse={s.pulse} /></div>}

      {expanded && (
        <div className="border-t hairline px-4 py-3.5 space-y-3 bg-secondary/20 animate-fadein">
          {/* applications */}
          {s.applications.length > 0 ? (
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2">Applications, live from their Command Center</div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto grabbing-scroll pr-1">
                {s.applications.map((a) => {
                  const days = a.deadline ? Math.ceil((+new Date(a.deadline) - Date.now()) / 86400000) : null;
                  return (
                    <div key={a.id} className="flex items-center gap-2 text-[12.5px] bg-card border hairline rounded-lg px-2.5 py-1.5">
                      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", STATUS_COLORS[a.status] ?? "bg-muted-foreground/40")} title={STATUS_LABELS[a.status] ?? a.status} aria-hidden="true" />
                      <span className="font-medium truncate">{a.university}</span>
                      <span className="text-muted-foreground truncate hidden md:inline">· {a.program}</span>
                      <span className="ml-auto flex items-center gap-2 shrink-0">
                        {a.decision !== "none" && <span className="text-[10.5px] font-semibold text-primary uppercase tracking-wide">{a.decision}</span>}
                        {days != null && <DeadlineChip days={days} />}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="text-[12.5px] text-muted-foreground">No applications yet — a good first conversation topic.</div>
          )}

          {/* open tasks — live from their workspace, with assignment provenance */}
          <div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2">Open tasks · live from their workspace</div>
            {s.tasks.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground mb-1">No open tasks — assign one below if you agreed on next steps.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto grabbing-scroll pr-1">
                {s.tasks.map((t) => (
                  <div key={t.id} className={cn("flex items-center gap-2 text-[12.5px] border hairline rounded-lg px-2.5 py-1.5 bg-card", t.assignedById === me.id && "border-accent/40 bg-accent/4")}>
                    {t.assignedBy ? <UserCheck size={12} className="text-accent shrink-0" aria-hidden="true" /> : <ListTodo size={12} className="text-muted-foreground shrink-0" aria-hidden="true" />}
                    <span className="font-medium truncate flex-1">{t.title}</span>
                    {t.due && <span className="text-[10.5px] text-muted-foreground shrink-0 tabular-nums">due {fmtDate(t.due, true)}</span>}
                    <span className={cn("text-[10px] shrink-0 uppercase tracking-wide", t.assignedById === me.id ? "text-accent font-semibold" : "text-muted-foreground")}>
                      {t.assignedById === me.id ? "you assigned" : t.assignedBy ? `by ${t.assignedBy.split(" ")[0]}` : "their own"}
                    </span>
                    {t.assignedById === me.id && (
                      <button onClick={() => onRetract(t.id, s.student.name)} className="shrink-0 text-muted-foreground/60 hover:text-destructive transition-colors" title="Retract this assignment" aria-label={`Retract task ${t.title}`}>
                        <XIcon size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* shared drafts — the review handoff (student-initiated, read-only) */}
          {s.reviews.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2">Shared drafts · they asked you to read</div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto grabbing-scroll pr-1">
                {s.reviews.map((r) => (
                  <div key={r.id} className={cn("flex items-center gap-2 text-[12.5px] border rounded-lg px-2.5 py-2 bg-card", r.status === "requested" ? "border-accent/45 bg-accent/4" : "hairline")}>
                    <MailOpen size={12} className={cn("shrink-0", r.status === "requested" ? "text-accent" : "text-muted-foreground")} aria-hidden="true" />
                    <span className="font-medium truncate flex-1" title={r.docName}>{r.docName}</span>
                    {r.status === "requested" ? (
                      <>
                        <span className="text-[10px] text-muted-foreground shrink-0 hidden md:inline">{r.requestNote ? "\u201C" + r.requestNote.slice(0, 40) + (r.requestNote.length > 40 ? "\u2026" : "") + "\u201D" : "no note"}</span>
                        <Button size="sm" variant="outline" className="h-6.5 px-2.5 text-[11px] shrink-0 border-accent/50 text-accent hover:bg-accent/10" onClick={() => onReview(r)}>
                          <PenLine size={11} className="mr-1" /> Review
                        </Button>
                      </>
                    ) : (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-primary shrink-0 inline-flex items-center gap-1">
                        <CheckCircle2 size={11} /> reviewed
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* notes */}
          <div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2">Your session notes · private to you</div>
            {s.notes.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground mb-2">No notes yet. Meeting notes, agreed next steps, context for next time.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto grabbing-scroll pr-1">
                {s.notes.map((n) => (
                  <div key={n.id} className={cn("text-[12.5px] border hairline rounded-lg px-2.5 py-2 leading-relaxed bg-card", n.pinned && "border-accent/40")}>
                    <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mb-0.5">
                      {n.pinned && <><Pin size={10} className="text-accent" aria-hidden="true" /><span className="text-accent font-semibold uppercase tracking-wide">pinned</span> ·</>}
                      <span>{fmtDate(n.createdAt, true)}</span>
                    </div>
                    {n.body}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* actions */}
      <div className="border-t hairline px-4 py-2.5 flex items-center gap-2 flex-wrap">
        <Select value={s.flag} onValueChange={onFlag}>
          <SelectTrigger size="sm" className="h-8 w-[132px] text-[12px]" aria-label={`Flag for ${s.student.name}`}>
            <Flag size={12} className="text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>{FLAGS.map((f) => <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant="secondary" className="h-8 text-[12px]" onClick={onNote}>
          <StickyNote size={13} /> Note
        </Button>
        <Button size="sm" variant="secondary" className="h-8 text-[12px]" onClick={onAssign}>
          <ListTodo size={13} /> Assign task
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-[12px] ml-auto" onClick={onToggle} aria-expanded={expanded}>
          {expanded ? "Collapse" : "Details"}
          <ChevronDown size={13} className={cn("transition-transform", expanded && "rotate-180")} />
        </Button>
      </div>
    </div>
  );
}

export function RosterView() {
  const { toast, go, user } = useApp();
  const [data, setData] = useState<RosterData | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [flagFilter, setFlagFilter] = useState("all");

  // note dialog
  const [noteFor, setNoteFor] = useState<RosterStudent | null>(null);
  const [noteBody, setNoteBody] = useState("");
  const [notePinned, setNotePinned] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  // assign task dialog
  const [assignFor, setAssignFor] = useState<RosterStudent | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDetail, setTaskDetail] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [taskEst, setTaskEst] = useState("");
  const [taskApp, setTaskApp] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  // review draft dialog — read the shared text, answer with a structured review
  const [reviewFor, setReviewFor] = useState<{ round: ReviewRound; student: RosterStudent } | null>(null);
  const [reviewText, setReviewText] = useState<string | null>(null);
  const [revStrengths, setRevStrengths] = useState("");
  const [revConsider, setRevConsider] = useState("");
  const [revVerdict, setRevVerdict] = useState("");
  const [savingReview, setSavingReview] = useState(false);

  // add student dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addQ, setAddQ] = useState("");

  const load = () => api<RosterData>("/api/roster")
    .then((r) => { setData(r); setError(""); })
    .catch((e: any) => setError(e?.message ?? "Could not load your caseload"));
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    let list = data.students;
    if (flagFilter !== "all") list = list.filter((s) => s.flag === flagFilter);
    if (q.trim()) {
      const t = q.toLowerCase();
      list = list.filter((s) =>
        s.student.name.toLowerCase().includes(t) ||
        s.student.country.toLowerCase().includes(t) ||
        s.student.field.toLowerCase().includes(t));
    }
    // Flagged first, then next deadline, then name — triage order.
    const rank: Record<string, number> = { risk: 0, watch: 1, none: 2, celebrate: 3 };
    return [...list].sort((a, b) =>
      (rank[a.flag] - rank[b.flag]) ||
      ((a.nextDeadline?.days ?? 999) - (b.nextDeadline?.days ?? 999)) ||
      a.student.name.localeCompare(b.student.name));
  }, [data, q, flagFilter]);

  const suggestable = useMemo(() => {
    if (!data || !addQ.trim()) return data?.suggestable ?? [];
    const t = addQ.toLowerCase();
    return data.suggestable.filter((p) => p.name.toLowerCase().includes(t) || p.country.toLowerCase().includes(t) || p.field.toLowerCase().includes(t));
  }, [data, addQ]);

  const setFlag = async (s: RosterStudent, flag: string) => {
    setData((d) => d ? { ...d, students: d.students.map((x) => (x.linkId === s.linkId ? { ...x, flag } : x)) } : d);
    try {
      await api("/api/roster", { method: "POST", body: { action: "flag", studentId: s.student.id, flag } });
      if (flag === "celebrate") toast({ title: `Celebrating ${s.student.name}`, body: "Deserved. Say it to their face too.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not set flag", body: e.message, variant: "error" });
      load();
    }
  };

  const saveNote = async () => {
    if (!noteFor || !noteBody.trim()) return;
    setSavingNote(true);
    try {
      await api("/api/roster", { method: "POST", body: { action: "note", studentId: noteFor.student.id, body: noteBody, pinned: notePinned } });
      setNoteFor(null); setNoteBody(""); setNotePinned(false);
      await load();
      toast({ title: "Note saved", body: "Only you can read your notes — students never see this panel.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not save note", body: e.message, variant: "error" });
    } finally { setSavingNote(false); }
  };

  const assignTask = async () => {
    if (!assignFor || !taskTitle.trim()) return;
    setSavingTask(true);
    try {
      await api("/api/roster", {
        method: "POST",
        body: {
          action: "task", studentId: assignFor.student.id, title: taskTitle, detail: taskDetail,
          due: taskDue || null, estimateMins: Number(taskEst) || 0, applicationId: taskApp || null,
        },
      });
      setAssignFor(null); setTaskTitle(""); setTaskDetail(""); setTaskDue(""); setTaskEst(""); setTaskApp("");
      await load();
      toast({ title: "Task assigned", body: `${assignFor.student.name} will see it in their Command Center — with your name on it.`, variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not assign task", body: e.message, variant: "error" });
    } finally { setSavingTask(false); }
  };

  const retractTask = async (taskId: string, studentName: string) => {
    try {
      await api("/api/roster", { method: "DELETE", body: { taskId } });
      await load();
      toast({ title: "Assignment retracted", body: `Removed from ${studentName}'s list before they started it.` });
    } catch (e: any) {
      toast({ title: "Could not retract", body: e.message, variant: "error" });
    }
  };

  const openReview = (round: ReviewRound, student: RosterStudent) => {
    setReviewFor({ round, student });
    setReviewText(null); setRevStrengths(""); setRevConsider(""); setRevVerdict("");
    // Read-only text lives server-side; the roster link is the permission.
    api<{ rounds: { id: string; content: string; docWords?: number }[] }>(`/api/doc-reviews?studentId=${student.student.id}`)
      .then((r) => setReviewText(r.rounds.find((x) => x.id === round.id)?.content ?? ""))
      .catch(() => setReviewText(""));
  };

  const submitReview = async () => {
    if (!reviewFor) return;
    setSavingReview(true);
    try {
      await api("/api/doc-reviews", {
        method: "PATCH",
        body: { id: reviewFor.round.id, strengths: revStrengths, consider: revConsider, verdict: revVerdict },
      });
      const name = reviewFor.student.student.name;
      setReviewFor(null);
      await load();
      toast({ title: "Review sent", body: `${name} will find it attached to the draft in their vault.`, variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not send review", body: e.message, variant: "error" });
    } finally { setSavingReview(false); }
  };

  const downloadDigest = () => {
    if (!data) return;
    const events = data.students.flatMap((s) =>
      s.applications
        .filter((a) => a.deadline && a.status !== "decision")
        .map((a) => ({
          uid: `roster-${a.id}@unipath`,
          title: `Deadline: ${s.student.name} — ${a.university}`,
          allDayDate: a.deadline!.slice(0, 10),
          description: `${a.program} · status: ${a.status.replace("progress", "in progress")} · student: ${s.student.name}${s.student.field ? ` (${s.student.field})` : ""}. Exported from your UniPath caseload.`,
          location: a.university,
        }))
    );
    if (events.length === 0) {
      toast({ title: "Nothing to export", body: "No dated application deadlines on your desk right now." });
      return;
    }
    downloadIcs(buildIcs(events, "UniPath caseload deadlines"), "unipath-caseload.ics");
    toast({ title: "Calendar downloaded", body: `${events.length} deadline${events.length === 1 ? "" : "s"} as .ics — drops into Google Calendar, Outlook or any ICS app.`, variant: "success" });
  };

  const addStudent = async (id: string, name: string) => {
    try {
      await api("/api/roster", { method: "POST", body: { action: "link", studentId: id } });
      await load();
      toast({ title: `${name} added to your caseload`, body: "Their stats fill in as they use UniPath.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not add student", body: e.message, variant: "error" });
    }
  };

  if (error) {
    return (
      <div className="py-8">
        <PageBanner kicker="Path · Counselor desk" title="Your caseload" lede="A quiet workspace for guiding students." />
        <EmptyState icon={ClipboardList} title="This desk is for counselor accounts"
          body={error} />
      </div>
    );
  }

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Desk · Counselor workspace" title="Every caseload is a small classroom."
        lede="Live stats from each student's real workspace — deadlines, tasks, documents, offers. Flags and notes are yours alone; students never see them.">
        <div className="flex items-center gap-2 mt-4">
          <Button size="sm" onClick={() => setAddOpen(true)}><UserPlus size={14} /> Add student</Button>
          <Button size="sm" variant="ghost" onClick={() => go("messages")}><MessageCircle size={14} /> Message a student</Button>
          <Button size="sm" variant="ghost" onClick={downloadDigest} title="Export every dated deadline on your caseload as an .ics file">
            <CalendarPlus size={14} /> Deadlines calendar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => window.print()} className="hidden lg:inline-flex">
            <Printer size={14} /> Print caseload digest
          </Button>
        </div>
      </PageBanner>

      {!data ? (
        <div className="space-y-3"><SkeletonList rows={5} /></div>
      ) : (
        <>
          {/* summary rail */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-x-8 gap-y-4 border hairline rounded-xl bg-card px-5 py-4 mb-6">
            <Stat value={data.summary.students} label="students" />
            <Stat value={data.summary.appsInFlight} label="apps in flight" />
            <Stat value={data.summary.deadlinesSoon} label="deadlines ≤ 14 d" accent={data.summary.deadlinesSoon > 0} />
            <Stat value={data.summary.flagged} label="flagged" accent={data.summary.flagged > 0} />
            <Stat value={data.summary.totalOffers} label="offers on desks" />
          </div>

          {/* filters */}
          <div className="flex flex-wrap items-center gap-3 mb-5">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your caseload…" className="pl-9 h-10" aria-label="Search caseload" />
            </div>
            <Select value={flagFilter} onValueChange={setFlagFilter}>
              <SelectTrigger className="h-10 w-[170px]" aria-label="Filter by flag"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All students</SelectItem>
                {FLAGS.slice(1).map((f) => <SelectItem key={f.id} value={f.id}>{f.label} only</SelectItem>)}
              </SelectContent>
            </Select>
            <span className="text-[12px] text-muted-foreground ml-auto tabular-nums">{filtered.length} of {data.students.length} shown</span>
          </div>

          {/* student cards */}
          {data.students.length === 0 ? (
            <EmptyState icon={Inbox} title="Your desk is waiting for its first student"
              body="Add students you advise. Their deadlines, tasks and documents count in — always live from their own workspace, never a copy."
              action={<Button onClick={() => setAddOpen(true)}><UserPlus size={14} /> Add your first student</Button>} />
          ) : filtered.length === 0 ? (
            <EmptyState compact icon={Search} title="Nobody matches that filter" body="Try a different flag or clear the search." />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2 items-start">
              {filtered.map((s) => (
                <StudentCard key={s.linkId} s={s}
                  me={{ id: user?.id ?? "", name: user?.name ?? "" }}
                  expanded={expanded === s.linkId}
                  onToggle={() => setExpanded(expanded === s.linkId ? null : s.linkId)}
                  onFlag={(flag) => setFlag(s, flag)}
                  onNote={() => { setNoteFor(s); setNoteBody(""); setNotePinned(false); }}
                  onAssign={() => { setAssignFor(s); setTaskTitle(""); setTaskDetail(""); setTaskDue(""); setTaskEst(""); setTaskApp(""); }}
                  onRetract={retractTask}
                  onReview={(round) => openReview(round, s)}
                />
              ))}
            </div>
          )}

          <p className="text-[11.5px] text-muted-foreground mt-6 max-w-2xl leading-relaxed">
            Privacy model: you see counts and dates, never document contents or private notes. Wellbeing pulse appears only
            for students who use the check-in themselves and haven't marked wellbeing private in their settings, averaged
            over seven days. Signals are computed by explicit rules and always state why they fired — nothing here is a
            hidden score.
          </p>
        </>
      )}

      {/* note dialog */}
      <Dialog open={!!noteFor} onOpenChange={(o) => !o && setNoteFor(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Session note — {noteFor?.student.name}</DialogTitle>
            <DialogDescription>Private to you. Students and other counselors never see these.</DialogDescription>
          </DialogHeader>
          <Textarea value={noteBody} onChange={(e) => setNoteBody(e.target.value)} rows={5}
            placeholder="What did you agree on? What should future-you remember before the next session?" aria-label="Note body" />
          <label className="flex items-center gap-2 text-[13px] text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={notePinned} onChange={(e) => setNotePinned(e.target.checked)}
              className="accent-[hsl(var(--primary))] w-4 h-4" />
            Pin to the top of their notes
          </label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNoteFor(null)}>Cancel</Button>
            <Button onClick={saveNote} disabled={!noteBody.trim() || savingNote}>
              {savingNote ? "Saving…" : "Save note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* assign task dialog */}
      <Dialog open={!!assignFor} onOpenChange={(o) => !o && setAssignFor(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Assign a task — {assignFor?.student.name}</DialogTitle>
            <DialogDescription>
              Lands in their Command Center with your name on it, plus a notification. They own the task — only they can tick it off.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="at-title">What needs doing</Label>
              <Input id="at-title" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="e.g. Send me a draft of the ASU scholarship essay before Friday" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="at-detail">Context (optional)</Label>
              <Textarea id="at-detail" value={taskDetail} onChange={(e) => setTaskDetail(e.target.value)} rows={2}
                placeholder="Why it matters, what good looks like, anything they should read first." />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="at-due">Due</Label>
                <Input id="at-due" type="datetime-local" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="at-est">Est. minutes</Label>
                <Input id="at-est" type="number" min={0} value={taskEst} onChange={(e) => setTaskEst(e.target.value)} placeholder="e.g. 45" />
              </div>
            </div>
            {assignFor && assignFor.applications.length > 0 && (
              <div className="space-y-1.5">
                <Label>Link to one of their applications (optional)</Label>
                <Select value={taskApp} onValueChange={setTaskApp}>
                  <SelectTrigger><SelectValue placeholder="No linked application" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No linked application</SelectItem>
                    {assignFor.applications.map((a) => <SelectItem key={a.id} value={a.id}>{a.university} — {a.program}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAssignFor(null)}>Cancel</Button>
            <Button onClick={assignTask} disabled={!taskTitle.trim() || savingTask}>
              {savingTask ? "Assigning…" : "Assign task"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* review draft dialog — read-only shared text + structured review */}
      <Dialog open={!!reviewFor} onOpenChange={(o) => !o && setReviewFor(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-display">Review “{reviewFor?.round.docName}”</DialogTitle>
            <DialogDescription>
              {reviewFor?.student.student.name} shared this draft read-only — you can read it, never edit their vault. Answer with what works, what to revise, and one honest sentence.
            </DialogDescription>
          </DialogHeader>
          {reviewFor?.round.requestNote && (
            <div className="rounded-lg border border-accent/35 bg-accent/6 px-3.5 py-2.5 text-[13px] leading-relaxed">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent block mb-0.5">They asked</span>
              “{reviewFor.round.requestNote}”
            </div>
          )}
          <div className="rounded-lg border hairline bg-secondary/25 max-h-52 overflow-y-auto grabbing-scroll p-3.5">
            {reviewText === null ? (
              <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-3.5 rounded bg-secondary/70 animate-pulse" style={{ width: `${94 - i * 11}%` }} />)}</div>
            ) : (
              <p className="font-serif text-[13px] leading-[1.8] whitespace-pre-wrap">{reviewText || "The draft is empty."}</p>
            )}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="rv-strengths">What already works</Label>
              <Textarea id="rv-strengths" value={revStrengths} onChange={(e) => setRevStrengths(e.target.value)} rows={2}
                placeholder="Name the moments that land — so they keep them." />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rv-consider">What to revise</Label>
              <Textarea id="rv-consider" value={revConsider} onChange={(e) => setRevConsider(e.target.value)} rows={2}
                placeholder="Be concrete: point at sentences, suggest directions. Never write it for them." />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rv-verdict" className="flex items-center gap-2">
                One honest sentence
                <span className="text-[10px] font-normal text-muted-foreground uppercase tracking-wide">no admission predictions</span>
              </Label>
              <Input id="rv-verdict" value={revVerdict} onChange={(e) => setRevVerdict(e.target.value)}
                placeholder="e.g. The generator story is yours — spend more of the word count inside it." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReviewFor(null)}>Cancel</Button>
            <Button onClick={submitReview} disabled={savingReview || (!revStrengths.trim() && !revConsider.trim() && !revVerdict.trim())}>
              {savingReview ? "Sending…" : "Send review"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* add student dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Add a student to your caseload</DialogTitle>
            <DialogDescription>They'll get a gentle notification. You'll only ever see counts and dates — never their vault contents.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={addQ} onChange={(e) => setAddQ(e.target.value)} placeholder="Search by name, country or field…" className="pl-9" aria-label="Search students" />
          </div>
          <div className="max-h-72 overflow-y-auto grabbing-scroll divide-y hairline -mx-2">
            {suggestable.length === 0 ? (
              <p className="text-[13px] text-muted-foreground px-2 py-6 text-center">No matches. Students appear here once they join UniPath.</p>
            ) : suggestable.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-2 py-2.5">
                <HueAvatar name={p.name} hue={p.avatarHue} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium truncate">{p.name}</div>
                  <div className="text-[11.5px] text-muted-foreground truncate">{p.field || "Undecided"} · {p.country} · {p.stage || "exploring"}</div>
                </div>
                <Button size="sm" variant="secondary" className="h-8" onClick={() => { addStudent(p.id, p.name); setAddOpen(false); }}>
                  <UserPlus size={13} /> Add
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
