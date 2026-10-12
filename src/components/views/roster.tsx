"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { PLAN_TEMPLATES } from "@/lib/plan-templates";
import type { RosterData, RosterStudent } from "@/lib/types";
import {
  ClipboardList, CalendarDays, FileLock2, ListTodo, Flag, StickyNote, Pin,
  UserPlus, Search, ChevronDown, GraduationCap, Sparkle, HeartPulse, Inbox, MessageCircle, Printer,
  UserCheck, CalendarPlus, X as XIcon, MailOpen, PenLine, CheckCircle2, Hourglass, Quote, RotateCcw, Route,
  SlidersHorizontal, Plus, ArrowUp, ArrowDown, Lightbulb, ShieldCheck, Save, Trash2 as TrashIcon,
  FileDown, BadgeCheck as BadgeCheckIcon, CircleCheck, X, Megaphone, Users, Download, MessageSquare,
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
type AnnReply = { id: string; body: string; createdAt: string; author?: { id: string; name: string; avatarHue: number } };
type Annotation = { id: string; quote: string; body: string; resolved: boolean; createdAt: string; author?: { id: string; name: string; avatarHue: number }; replies?: AnnReply[] };

/** GET /api/roster?cohort=1 — caseload aggregates, MIN-CELL suppressed below 5. */
type CohortData = {
  enough: boolean; n: number;
  stageDistribution?: Record<string, number>;
  submittedRate?: number; offers?: number; missedDeadlines?: number;
  openTasks?: number; overdueTasks?: number;
  flagCounts?: { watch: number; risk: number; celebrate: number };
  avgStreak?: number;
};

const READINESS_META: Record<"steady" | "unknowns" | "attention", { word: string; cls: string; title: string }> = {
  steady: { word: "steady", cls: "readiness-ok", title: "No gaps and nothing unknowable on their next-dated application" },
  unknowns: { word: "unknowns", cls: "readiness-unknown", title: "Missing profile or Atlas data on their next-dated application — a conversation, not a warning" },
  attention: { word: "gaps", cls: "readiness-gap", title: "Concrete gaps to close on their next-dated application" },
};

/** Split the draft into plain/highlighted segments so every margin note pins
 *  to its exact passage. Whitespace-collapsed matching mirrors the server. */
function annotatedSegments(text: string, annotations: Annotation[]) {
  const normMap: number[] = [];
  let normStr = "";
  let lastSpace = true; // leading whitespace collapses away, like .trim()
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!lastSpace) { normStr += " "; normMap.push(i); lastSpace = true; }
    } else { normStr += ch; normMap.push(i); lastSpace = false; }
  }
  const ranges: { start: number; end: number; ann: Annotation }[] = [];
  for (const ann of annotations) {
    const q = ann.quote.replace(/\s+/g, " ").trim();
    if (!q) continue;
    const idx = normStr.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) continue;
    const start = normMap[idx];
    const end = normMap[Math.min(idx + q.length - 1, normMap.length - 1)] + 1;
    ranges.push({ start, end, ann });
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const accepted: typeof ranges = [];
  let lastEnd = -1;
  for (const r of ranges) { if (r.start >= lastEnd) { accepted.push(r); lastEnd = r.end; } }
  return accepted;
}

// Same tag vocabulary the roadmap tints — a customized plan must land looking native.
const PLAN_TAGS = ["tests", "list", "essays", "apps", "money", "recs", "docs", "decisions", "visa", "move", "prep"];
type PlanDraftQuarter = { label: string; items: { label: string; tag: string }[] };
const draftFromTemplate = (id: string): { title: string; quarters: PlanDraftQuarter[] } | null => {
  const t = PLAN_TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  return { title: t.name, quarters: t.quarters.map((q) => ({ label: q.label, items: q.items.map(({ label, tag }) => ({ label, tag })) })) };
};

function StudentCard({ s, me, onFlag, onNote, onAssign, onPlan, onRetract, onReview, onDigest, expanded, onToggle }: {
  s: RosterStudent; me: { id: string; name: string }; onFlag: (flag: string) => void;
  onNote: () => void; onAssign: () => void; onPlan: () => void; onRetract: (taskId: string, studentName: string) => void;
  onReview: (round: ReviewRound) => void;
  onDigest: () => void;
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
        {s.plans?.some((p) => p.status === "pending") && (
          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-primary bg-primary/10 rounded-full px-2 py-1" title="A roadmap plan is waiting for their decision">
            <Route size={11} /> plan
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

      {/* readiness on their next-dated application — same engine the student sees */}
      {s.readiness && (() => {
        const meta = READINESS_META[s.readiness.status];
        return (
          <div className="px-4 pb-3" title={`${meta.title} — ${s.readiness.verdict}`}>
            <div className="flex items-center gap-1.5 text-[11.5px] flex-wrap min-w-0">
              <ShieldCheck size={13} className="text-primary shrink-0" aria-hidden="true" />
              <span className="text-muted-foreground shrink-0">readiness · {s.readiness.university.length > 26 ? s.readiness.university.slice(0, 26) + "…" : s.readiness.university}:</span>
              <span className={cn("readiness-pill", meta.cls)}>{meta.word}</span>
              {s.readiness.counts.gap > 0 && <span className="tabular-nums text-muted-foreground">{s.readiness.counts.gap} gap{s.readiness.counts.gap === 1 ? "" : "s"}</span>}
              {s.readiness.counts.unknown > 0 && <span className="tabular-nums text-muted-foreground">{s.readiness.counts.unknown} unknown{s.readiness.counts.unknown === 1 ? "" : "s"}</span>}
              {s.readiness.topActions.length > 0 && <span className="text-muted-foreground truncate hidden md:inline">— {s.readiness.topActions[0]}</span>}
            </div>
          </div>
        );
      })()}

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
                      <>
                        {r.openNotes ? (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-primary bg-primary/10 rounded-full px-2 py-0.5" title={`${r.openNotes} open margin note${r.openNotes === 1 ? "" : "s"} on this draft`}>
                            <Quote size={10} /> {r.openNotes}
                          </span>
                        ) : null}
                        <Button size="sm" variant="ghost" className="h-6.5 px-2.5 text-[11px] shrink-0" onClick={() => onReview(r)}>
                          View
                        </Button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* roadmap plans — proposed by you (or another counselor), pending their OK */}
          {s.plans && s.plans.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2">Roadmap plans · they decide</div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto grabbing-scroll pr-1">
                {s.plans.map((p) => (
                  <div key={p.id} className={cn("flex items-center gap-2 text-[12.5px] border rounded-lg px-2.5 py-2 bg-card", p.status === "pending" ? "border-primary/45 bg-primary/4" : "hairline opacity-75")}>
                    <Route size={12} className={cn("shrink-0", p.status === "pending" ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                    <span className="font-medium truncate flex-1" title={p.title}>{p.title}</span>
                    {!p.mine && <span className="text-[10px] text-muted-foreground shrink-0">by another counselor</span>}
                    <span className={cn("text-[10px] shrink-0 uppercase tracking-wide font-semibold",
                      p.status === "pending" ? "text-primary" : p.status === "accepted" ? "text-accent" : "text-muted-foreground")}>
                      {p.status === "pending" ? "awaiting their OK" : p.status}
                    </span>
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
        <Button size="sm" variant="secondary" className="h-8 text-[12px]" onClick={onPlan} title="Propose a structured quarter plan — they accept before anything touches their roadmap">
          <Route size={13} /> Share plan
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-[12px]" onClick={onDigest} title="Download a portable Markdown status digest for this student (status only — no essay or note content)">
          <FileDown size={13} /> Digest
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-[12px] ml-auto" onClick={onToggle} aria-expanded={expanded}>
          {expanded ? "Collapse" : "Details"}
          <ChevronDown size={13} className={cn("transition-transform", expanded && "rotate-180")} />
        </Button>
      </div>
    </div>
  );
}

type VerificationFlag = {
  id: string; field: string; message: string; createdAt: string;
  university: { id: string; name: string; country: string };
  user: { id: string; name: string; role: string; country: string };
};

/**
 * Community data re-verification queue — students flag stale Atlas facts,
 * the counselor verifies them against the official page, and a confirmation
 * records the change in the university's changeLog + refreshes verifiedAt.
 * This is the human step of the provenance chain; nothing auto-edits facts.
 */
function VerificationQueue() {
  const { toast } = useApp();
  const [flags, setFlags] = useState<VerificationFlag[] | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => api<{ flags: VerificationFlag[] }>("/api/verification")
    .then((r) => setFlags(r.flags))
    .catch(() => setFlags([]));
  useEffect(() => { load(); }, []);

  const close = async (f: VerificationFlag, action: "resolve" | "dismiss") => {
    setBusyId(f.id);
    try {
      await api("/api/verification", { method: "PUT", body: { action, flagId: f.id, note: note[f.id] ?? "" } });
      setFlags((cur) => (cur ?? []).filter((x) => x.id !== f.id));
      toast({
        title: action === "resolve" ? "Confirmed — profile updated" : "Dismissed",
        body: action === "resolve"
          ? `${f.university.name}'s verified date is refreshed and the change is in its history. The reporter will be notified.`
          : "No data change was made; the reporter will be notified.",
        variant: action === "resolve" ? "success" : "default",
      });
    } catch (e: any) {
      toast({ title: "Could not close the flag", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  if (flags === null) {
    return (
      <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4" role="status" aria-label="Loading verification queue">
        <div className="h-4 w-48 bg-secondary/50 rounded animate-pulse-soft" />
      </div>
    );
  }
  if (flags.length === 0) return null;

  return (
    <div className="border border-accent/35 rounded-xl bg-card px-5 py-4 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <BadgeCheckIcon size={14} className="text-accent shrink-0" aria-hidden="true" />
        <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Data verification queue · {flags.length} open</span>
        <span className="ml-auto text-[10.5px] text-muted-foreground hidden md:inline">students flag stale facts — you confirm them against the official page</span>
      </div>
      <div className="space-y-3">
        {flags.map((f) => (
          <div key={f.id} className="border hairline rounded-lg px-4 py-3 bg-secondary/25">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="text-[13px] font-semibold">{f.university.name}</span>
              <span className="readiness-pill readiness-gap">{f.field}</span>
              <span className="text-[11px] text-muted-foreground">reported by {f.user.name} ({f.user.role}) · {fmtDate(f.createdAt)}</span>
            </div>
            <p className="text-[12.5px] leading-relaxed text-foreground/85 break-words">“{f.message}”</p>
            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              <Input
                value={note[f.id] ?? ""}
                onChange={(e) => setNote((n) => ({ ...n, [f.id]: e.target.value.slice(0, 600) }))}
                placeholder="Resolution note (optional on dismiss; becomes the changeLog entry on confirm)"
                className="flex-1 min-w-[220px] h-8 text-[12px]"
                aria-label={`Resolution note for ${f.university.name} ${f.field} flag`}
              />
              <Button size="sm" className="h-8 text-[12px]" disabled={busyId === f.id} onClick={() => close(f, "resolve")}>
                <CircleCheck size={13} /> Confirm & refresh verified date
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-[12px]" disabled={busyId === f.id} onClick={() => close(f, "dismiss")}>
                <X size={13} /> Dismiss
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Community safety reports (UX-001) — students report/block each other; the
 *  reported person never sees this queue. Counselor or admin resolves or
 *  dismisses; both outcomes are recorded, and only "resolved" notifies anyone. */
type AbuseReport = {
  id: string;
  reason: string;
  context: string;
  status: string;
  createdAt: string;
  reporter: { id: string; name: string };
  reported: { id: string; name: string };
};

function ModerationQueue() {
  const { toast } = useApp();
  const [reports, setReports] = useState<AbuseReport[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => api<{ reports: AbuseReport[] }>("/api/roster?reports=1")
    .then((r) => setReports(r.reports.filter((x) => x.status === "open")))
    .catch(() => setReports([]));
  useEffect(() => { load(); }, []);

  const resolve = async (rep: AbuseReport, status: "resolved" | "dismissed") => {
    setBusyId(rep.id);
    try {
      await api("/api/roster", { method: "POST", body: { action: "resolve-report", reportId: rep.id, status } });
      setReports((cur) => (cur ?? []).filter((x) => x.id !== rep.id));
      toast({
        title: status === "resolved" ? "Report resolved" : "Report dismissed",
        body: status === "resolved"
          ? `Action recorded on the report about ${rep.reported.name}. ${rep.reporter.name} will be notified.`
          : `No action needed — ${rep.reporter.name} is not notified either way.`,
        variant: status === "resolved" ? "success" : "default",
      });
    } catch (e: any) {
      toast({ title: "Could not update the report", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  if (reports === null) {
    return (
      <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4" role="status" aria-label="Loading moderation queue">
        <div className="h-4 w-52 bg-secondary/50 rounded animate-pulse-soft" />
      </div>
    );
  }
  if (reports.length === 0) return null;

  return (
    <div className="border border-destructive/30 rounded-xl bg-card px-5 py-4 mb-4">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Flag size={14} className="text-destructive shrink-0" aria-hidden="true" />
        <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Moderation queue · {reports.length} open report{reports.length === 1 ? "" : "s"}</span>
        <span className="ml-auto text-[10.5px] text-muted-foreground hidden md:inline">the reported person never sees this queue</span>
      </div>
      <div className="space-y-3">
        {reports.map((r) => (
          <div key={r.id} className="border hairline rounded-lg px-4 py-3 bg-secondary/25">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="text-[13px] font-semibold">{r.reporter.name}</span>
              <span className="text-[11px] text-muted-foreground">reported</span>
              <span className="text-[13px] font-semibold">{r.reported.name}</span>
              {r.context.startsWith("post:") ? (
                <span className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-wider font-semibold text-accent bg-accent/10 border border-accent/30 rounded px-1.5 py-0.5" title="Report about a community post">
                  <MessageSquare size={10} aria-hidden="true" /> Community post
                </span>
              ) : (
                <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground border hairline rounded px-1.5 py-0.5">{r.context}</span>
              )}
              <span className="ml-auto text-[11px] text-muted-foreground">{fmtDate(r.createdAt)}</span>
            </div>
            <p className="text-[12.5px] leading-relaxed text-foreground/85 break-words">“{r.reason}”</p>
            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              <Button size="sm" className="h-11 text-[12px]" disabled={busyId === r.id} onClick={() => resolve(r, "resolved")}
                aria-label={`Resolve report by ${r.reporter.name} about ${r.reported.name}`}>
                <CircleCheck size={13} /> Resolve
              </Button>
              <Button size="sm" variant="ghost" className="h-11 text-[12px]" disabled={busyId === r.id} onClick={() => resolve(r, "dismissed")}
                aria-label={`Dismiss report by ${r.reporter.name} about ${r.reported.name}`}>
                <X size={13} /> Dismiss
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Caseload stage order — mirrors the student's Command Center kanban. */
const COHORT_ORDER = ["shortlisted", "researching", "progress", "submitted", "decision"];

/**
 * Cohort view — aggregates across the whole caseload, computed server-side
 * from real rows only. MIN-CELL RULE: the server refuses to compute anything
 * below 5 students, and the client renders the honest empty state — it never
 * receives numbers it has to hide.
 */
function CohortPanel() {
  const [cohort, setCohort] = useState<CohortData | null>(null);
  const [csvDone, setCsvDone] = useState(false);

  useEffect(() => {
    api<CohortData>("/api/roster?cohort=1")
      .then(setCohort)
      .catch(() => setCohort({ enough: false, n: 0 }));
  }, []);

  const totalApps = cohort?.stageDistribution ? Object.values(cohort.stageDistribution).reduce((a, b) => a + b, 0) : 0;

  const downloadCsv = () => {
    if (!cohort?.enough || !cohort.stageDistribution) return;
    const stage = cohort.stageDistribution;
    const esc = (v: string | number) => {
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [
      "students", "submittedRatePct", "offers", "missedDeadlines", "openTasks", "overdueTasks",
      "flagWatch", "flagRisk", "flagCelebrate", "avgStreak",
      ...COHORT_ORDER.map((s) => `stage_${s}`),
    ];
    const row = [
      cohort.n, cohort.submittedRate ?? 0, cohort.offers ?? 0, cohort.missedDeadlines ?? 0,
      cohort.openTasks ?? 0, cohort.overdueTasks ?? 0,
      cohort.flagCounts?.watch ?? 0, cohort.flagCounts?.risk ?? 0, cohort.flagCounts?.celebrate ?? 0,
      cohort.avgStreak ?? 0,
      ...COHORT_ORDER.map((s) => stage[s] ?? 0),
    ];
    const csv = [header, row].map((r) => r.map(esc).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "unipath-cohort.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setCsvDone(true);
  };

  if (cohort === null) {
    return (
      <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4" role="status" aria-label="Loading cohort aggregates">
        <div className="h-4 w-60 bg-secondary/50 rounded animate-pulse-soft" />
      </div>
    );
  }

  // MIN-CELL RULE, stated in plain words. The counselor sees only their own
  // caseload size (already on the summary rail) — never a suppressed average.
  if (!cohort.enough) {
    return (
      <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4">
        <div className="flex items-center gap-2 mb-2">
          <Users size={14} className="text-muted-foreground shrink-0" aria-hidden="true" />
          <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Cohort view</span>
        </div>
        <p className="text-[13px] text-foreground/85 leading-relaxed max-w-xl">
          Too small to report — with fewer than 5 students, averages could identify someone.
        </p>
        <p className="text-[11.5px] text-muted-foreground leading-relaxed mt-1.5 max-w-xl">
          {cohort.n === 0
            ? "Add students to your caseload and cohort aggregates appear here once the group is big enough."
            : `You have ${cohort.n} student${cohort.n === 1 ? "" : "s"} linked. The cohort view unlocks at 5 — per-student cards below stay available either way.`}
        </p>
      </div>
    );
  }

  const fc = cohort.flagCounts ?? { watch: 0, risk: 0, celebrate: 0 };
  return (
    <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <Users size={14} className="text-primary shrink-0" aria-hidden="true" />
        <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Cohort view · aggregates across your caseload</span>
        <Button size="sm" variant="ghost" className="h-8 text-[12px] ml-auto" onClick={downloadCsv}
          aria-label="Download cohort aggregates as CSV" title="One aggregate row — your caseload's numbers only, no student rows">
          <Download size={13} /> Download CSV
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground leading-relaxed mb-3.5">
        Aggregates only — n=<span className="tabular-nums">{cohort.n}</span> students. Cells are suppressed below 5.
        {csvDone && <span className="ml-1.5 text-primary font-semibold" role="status">unipath-cohort.csv downloaded</span>}
      </p>

      {/* submitted rate bar */}
      <div className="mb-3.5">
        <div className="flex items-baseline justify-between mb-1">
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground">Submitted rate</span>
          <span className="font-display text-lg font-semibold tabular-nums leading-none">{cohort.submittedRate ?? 0}%</span>
        </div>
        <div className="h-2 rounded-full bg-secondary overflow-hidden" role="img"
          aria-label={`${cohort.submittedRate ?? 0} percent of caseload applications submitted`}>
          <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(0, cohort.submittedRate ?? 0))}%` }} />
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-x-8 gap-y-4">
        {/* stage distribution mini-bars */}
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">Stage distribution · <span className="tabular-nums normal-case tracking-normal">{totalApps} application{totalApps === 1 ? "" : "s"}</span></div>
          <StatusBar byStatus={cohort.stageDistribution ?? {}} total={totalApps} />
          <div className="space-y-1.5 mt-2.5">
            {COHORT_ORDER.map((s) => {
              const count = (cohort.stageDistribution ?? {})[s] ?? 0;
              return (
                <div key={s} className="flex items-center gap-2 text-[11.5px]">
                  <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", STATUS_COLORS[s])} aria-hidden="true" />
                  <span className="text-muted-foreground w-20 shrink-0">{STATUS_LABELS[s]}</span>
                  <span className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden" aria-hidden="true">
                    <span className={cn("block h-full rounded-full", STATUS_COLORS[s])} style={{ width: totalApps ? `${(count / totalApps) * 100}%` : "0%" }} />
                  </span>
                  <span className="tabular-nums w-5 text-right font-semibold">{count}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* headline aggregates */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 content-start">
          <Stat value={cohort.offers ?? 0} label="offers" />
          <Stat value={cohort.missedDeadlines ?? 0} label="missed deadlines" accent={(cohort.missedDeadlines ?? 0) > 0} />
          <Stat value={cohort.openTasks ?? 0} label="open tasks" />
          <Stat value={cohort.overdueTasks ?? 0} label="overdue tasks" accent={(cohort.overdueTasks ?? 0) > 0} />
          <Stat value={`${fc.watch}/${fc.risk}/${fc.celebrate}`} label="watch / risk / celebrate" accent={(fc.watch + fc.risk) > 0} />
          <Stat value={cohort.avgStreak ?? 0} label="avg streak (days)" />
        </div>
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

  // share roadmap plan dialog — template catalog + customization + optional note
  const [planFor, setPlanFor] = useState<RosterStudent | null>(null);
  const [planTpl, setPlanTpl] = useState("");
  const [planMsg, setPlanMsg] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);
  const [planCustom, setPlanCustom] = useState(false);
  const [planDraft, setPlanDraft] = useState<{ title: string; quarters: PlanDraftQuarter[] } | null>(null);
  const [presets, setPresets] = useState<{ id: string; title: string; templateId: string; quarters: number; steps: number }[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);

  // review draft dialog — read the shared text, answer with a structured review
  const [reviewFor, setReviewFor] = useState<{ round: ReviewRound; student: RosterStudent } | null>(null);
  const [reviewText, setReviewText] = useState<string | null>(null);
  const [revStrengths, setRevStrengths] = useState("");
  const [revConsider, setRevConsider] = useState("");
  const [revVerdict, setRevVerdict] = useState("");
  const [savingReview, setSavingReview] = useState(false);

  // margin notes — select a passage in the shared draft, pin a comment to it
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selQuote, setSelQuote] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [composing, setComposing] = useState(false);
  const [savingAnn, setSavingAnn] = useState(false);
  const draftRef = useRef<HTMLDivElement | null>(null);

  // add student dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addQ, setAddQ] = useState("");

  // broadcast announcement — one notification to every linked student
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [announceTitle, setAnnounceTitle] = useState("");
  const [announceBody, setAnnounceBody] = useState("");
  const [sendingAnn, setSendingAnn] = useState(false);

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

  const sharePlan = async () => {
    if (!planFor || !planTpl || !planDraft) return;
    setSavingPlan(true);
    try {
      const tpl = PLAN_TEMPLATES.find((t) => t.id === planTpl)!;
      await api("/api/roadmap-proposals", {
        method: "POST",
        body: {
          studentId: planFor.student.id, templateId: planTpl, message: planMsg,
          title: planDraft.title.trim() || tpl.name,
          payload: planDraft.quarters.map((q) => ({ label: q.label, items: q.items.map(({ label, tag }) => ({ label: label.trim(), tag })) })),
        },
      });
      setPlanFor(null); setPlanTpl(""); setPlanMsg(""); setPlanCustom(false); setPlanDraft(null);
      await load();
      toast({ title: "Plan shared", body: `${planFor.student.name} will find “${planDraft.title.trim() || tpl.name}” on their Roadmap — their roadmap only changes if they accept it.`, variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not share plan", body: e.message, variant: "error" });
    } finally { setSavingPlan(false); }
  };

  /* Presets — a customized plan worth reusing. Save the current draft under a
     name; load it back as a starting point for the next student. Personal to
     this counselor by construction (server scopes to session user). */
  const savePreset = async () => {
    if (!planDraft) return;
    setSavingPreset(true);
    try {
      await api("/api/roadmap-proposals", {
        method: "POST",
        body: {
          action: "save-preset",
          title: planDraft.title.trim() || "Untitled preset",
          templateId: planTpl,
          payload: planDraft.quarters.map((q) => ({ label: q.label, items: q.items.map(({ label, tag }) => ({ label: label.trim(), tag })) })),
        },
      });
      const r = await api<{ presets: typeof presets }>("/api/roadmap-proposals?presets=1");
      setPresets(r.presets);
      toast({ title: "Preset saved", body: `\u201c${planDraft.title.trim()}\u201d is now yours to reuse — pick it from Your presets next time.`, variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not save preset", body: e.message, variant: "error" });
    } finally { setSavingPreset(false); }
  };

  const deletePreset = async (id: string, title: string) => {
    try {
      await api("/api/roadmap-proposals", { method: "DELETE", body: { presetId: id } });
      setPresets((list) => list.filter((p) => p.id !== id));
      toast({ title: "Preset removed", body: `\u201c${title}\u201d is gone. Shared plans already sent are not affected.` });
    } catch (e: any) {
      toast({ title: "Could not remove preset", body: e.message, variant: "error" });
    }
  };

  const loadPreset = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    api<{ presets: { id: string; title: string; templateId: string; payload: PlanDraftQuarter[] }[] }>("/api/roadmap-proposals?presets=1")
      .then((r) => {
        const found = r.presets.find((x) => x.id === id);
        if (!found || !found.payload?.length) return;
        setPlanTpl(PLAN_TEMPLATES.some((t) => t.id === found.templateId) ? found.templateId : PLAN_TEMPLATES[0].id);
        setPlanDraft({ title: found.title, quarters: found.payload.map((q) => ({ label: q.label, items: q.items.map((it) => ({ label: it.label, tag: it.tag })) })) });
        setPlanCustom(true);
      })
      .catch(() => toast({ title: "Could not load preset", variant: "error" }));
  };

  /* Plan-draft editing — bend the template, never break it. Empty steps are
     blocked at send time (the Share button disables) so the student never
     receives a hollow milestone. */
  const editDraft = (qi: number, patch: Partial<PlanDraftQuarter>) =>
    setPlanDraft((d) => (d ? { ...d, quarters: d.quarters.map((q, i) => (i === qi ? { ...q, ...patch } : q)) } : d));
  const editDraftItem = (qi: number, ii: number, patch: Partial<{ label: string; tag: string }>) =>
    editDraft(qi, { items: (planDraft?.quarters[qi].items ?? []).map((it, j) => (j === ii ? { ...it, ...patch } : it)) });
  const moveDraftItem = (qi: number, ii: number, dir: -1 | 1) =>
    editDraft(qi, { items: (() => {
      const items = [...(planDraft?.quarters[qi].items ?? [])];
      const to = ii + dir;
      if (to < 0 || to >= items.length) return items;
      [items[ii], items[to]] = [items[to], items[ii]];
      return items;
    })() });
  const removeDraftItem = (qi: number, ii: number) =>
    editDraft(qi, { items: (planDraft?.quarters[qi].items ?? []).filter((_, j) => j !== ii) });
  const addDraftItem = (qi: number) =>
    editDraft(qi, { items: [...(planDraft?.quarters[qi].items ?? []), { label: "", tag: "prep" }] });
  const draftHasEmpty = !!planDraft && planDraft.quarters.some((q) => q.items.some((it) => !it.label.trim()));

  const openReview = (round: ReviewRound, student: RosterStudent) => {
    setReviewFor({ round, student });
    setReviewText(null); setRevStrengths(""); setRevConsider(""); setRevVerdict("");
    setAnnotations([]); setSelQuote(""); setNoteDraft(""); setComposing(false);
    // Read-only text lives server-side; the roster link is the permission.
    api<{ rounds: { id: string; content: string; docWords?: number; annotations?: Annotation[] }[] }>(`/api/doc-reviews?studentId=${student.student.id}`)
      .then((r) => {
        const found = r.rounds.find((x) => x.id === round.id);
        setReviewText(found?.content ?? "");
        setAnnotations(found?.annotations ?? []);
      })
      .catch(() => { setReviewText(""); setAnnotations([]); });
  };

  /* Selection → margin note. Mouseup inside the shared draft; a real selection
     (3+ chars, ≤ 400) opens the composer pre-quoted. Clicks never clear a
     half-written note. */
  const onDraftMouseUp = () => {
    const s = typeof window !== "undefined" ? window.getSelection() : null;
    const text = s?.toString() ?? "";
    if (!s || s.isCollapsed || !text.trim()) return;
    if (draftRef.current && s.anchorNode && draftRef.current.contains(s.anchorNode)) {
      const t = text.trim().slice(0, 400);
      if (t.length >= 3) { setSelQuote(t); setNoteDraft(""); setComposing(true); }
    }
  };

  const saveAnnotation = async () => {
    if (!reviewFor || !selQuote) return;
    setSavingAnn(true);
    try {
      const r = await api<{ annotation: Annotation }>("/api/doc-reviews", {
        method: "PUT", body: { roundId: reviewFor.round.id, quote: selQuote, body: noteDraft },
      });
      setAnnotations((list) => [...list, r.annotation]);
      setComposing(false); setNoteDraft(""); setSelQuote("");
      toast({ title: "Margin note pinned", body: "It shows on the passage itself when the student opens this round.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not pin note", body: e.message, variant: "error" });
    } finally { setSavingAnn(false); }
  };

  const toggleAnnotation = async (a: Annotation) => {
    try {
      await api("/api/doc-reviews", {
        method: "PUT",
        body: { action: a.resolved ? "reopen-annotation" : "resolve-annotation", annotationId: a.id },
      });
      setAnnotations((list) => list.map((x) => (x.id === a.id ? { ...x, resolved: !x.resolved } : x)));
    } catch (e: any) {
      toast({ title: "Could not update note", body: e.message, variant: "error" });
    }
  };

  const removeAnnotation = async (a: Annotation) => {
    try {
      await api("/api/doc-reviews", { method: "DELETE", body: { annotationId: a.id } });
      setAnnotations((list) => list.filter((x) => x.id !== a.id));
    } catch (e: any) {
      toast({ title: "Could not remove note", body: e.message, variant: "error" });
    }
  };

  /* Reply threads on margin notes — the conversation continues. Both parties
     can reply; the counselor also reads the student's answers here. */
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [savingReply, setSavingReply] = useState(false);

  const saveReply = async (a: Annotation) => {
    const body = (replyDraft[a.id] ?? "").trim();
    if (!body) return;
    setSavingReply(true);
    try {
      const r = await api<{ reply: AnnReply }>("/api/doc-reviews", {
        method: "PUT", body: { action: "reply-annotation", annotationId: a.id, body },
      });
      setAnnotations((list) => list.map((x) => (x.id === a.id ? { ...x, replies: [...(x.replies ?? []), r.reply] } : x)));
      setReplyDraft((d) => ({ ...d, [a.id]: "" }));
      setReplyingTo(null);
      toast({ title: "Reply added", body: "The thread lives on the note — they'll see it next time they open this round.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not reply", body: e.message, variant: "error" });
    } finally { setSavingReply(false); }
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

  /* Broadcast announcement — validated client-side for fast feedback; the
     server re-validates (4–120 / 4–600) and rate-limits to 5/hour. */
  const caseloadSize = data?.summary.students ?? 0;
  const annTitleOk = announceTitle.trim().length >= 4;
  const annBodyOk = announceBody.trim().length >= 4;

  const sendAnnouncement = async () => {
    if (!annTitleOk || !annBodyOk) return;
    setSendingAnn(true);
    try {
      const r = await api<{ sent: number }>("/api/roster", {
        method: "POST",
        body: { action: "announce", title: announceTitle, body: announceBody },
      });
      setAnnounceOpen(false); setAnnounceTitle(""); setAnnounceBody("");
      toast({ title: `Announcement sent to ${r.sent} student${r.sent === 1 ? "" : "s"}`, body: "It's in their notifications — with a direct path back to their dashboard.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not send announcement", body: e?.message ?? "Try again.", variant: "error" });
    } finally { setSendingAnn(false); }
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
          <Button size="sm" variant="secondary" onClick={() => setAnnounceOpen(true)}
            title="One notification to every student on your caseload">
            <Megaphone size={14} /> Announce
          </Button>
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
          <div className="grid grid-cols-2 md:grid-cols-5 gap-x-8 gap-y-4 border hairline rounded-xl bg-card px-5 py-4 mb-4">
            <Stat value={data.summary.students} label="students" />
            <Stat value={data.summary.appsInFlight} label="apps in flight" />
            <Stat value={data.summary.deadlinesSoon} label="deadlines ≤ 14 d" accent={data.summary.deadlinesSoon > 0} />
            <Stat value={data.summary.flagged} label="flagged" accent={data.summary.flagged > 0} />
            <Stat value={data.summary.totalOffers} label="offers on desks" />
          </div>

          {/* cohort aggregates — MIN-CELL suppressed below 5 students, server-enforced */}
          <CohortPanel />

          {/* caseload readiness — honest buckets from the same engine the students see */}
          {data.readinessDistribution && (data.readinessDistribution.steady + data.readinessDistribution.unknowns + data.readinessDistribution.attention) > 0 && (
            <div className="border hairline rounded-xl bg-card px-5 py-4 mb-4">
              <div className="flex items-center gap-2 mb-2.5">
                <ShieldCheck size={14} className="text-primary shrink-0" aria-hidden="true" />
                <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Caseload readiness · next-dated application per student</span>
                <span className="ml-auto text-[10.5px] text-muted-foreground hidden md:inline">same engine students see — never a prediction</span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 mb-1">
                <span className="readiness-pill readiness-ok">{data.readinessDistribution.steady} steady</span>
                <span className="readiness-pill readiness-unknown">{data.readinessDistribution.unknowns} with unknowns</span>
                <span className="readiness-pill readiness-gap">{data.readinessDistribution.attention} with gaps</span>
                {data.readinessDistribution.undated > 0 && (
                  <span className="text-[11px] text-muted-foreground">· {data.readinessDistribution.undated} with nothing dated yet</span>
                )}
              </div>
              {data.readinessDistribution.attentionList.length > 0 && (
                <ul className="mt-2.5 space-y-1.5">
                  {data.readinessDistribution.attentionList.map((r, i) => (
                    <li key={i} className="text-[12px] leading-relaxed flex gap-2 flex-wrap">
                      <span className="font-medium">{r.name}</span>
                      <span className="text-muted-foreground">· {r.university} — {r.gaps} gap{r.gaps === 1 ? "" : "s"}{r.unknowns ? `, ${r.unknowns} unknown${r.unknowns === 1 ? "" : "s"}` : ""}</span>
                      {r.topAction && <span className="text-muted-foreground/90 min-w-0 basis-full md:basis-auto md:ml-auto md:max-w-[46%] truncate" title={r.topAction}>→ {r.topAction}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* data verification queue — community reports awaiting counselor review */}
          <VerificationQueue />

          {/* abuse reports — students keeping each other safe (counselor/admin) */}
          <ModerationQueue />

          {/* desk insights — reflection on your own margin-note history */}
          {(data.insights.notes.total > 0) && (
            <div className="desk-insights border hairline rounded-xl bg-card px-5 py-4 mb-6">
              <div className="flex items-center gap-2 mb-3">
                <Lightbulb size={14} className="text-accent shrink-0" aria-hidden="true" />
                <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Desk insights · your marking history</span>
                <span className="ml-auto text-[10.5px] text-muted-foreground hidden md:inline">only you can see this — patterns, not scores</span>
              </div>
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] text-muted-foreground mb-1.5">
                    <b className="text-foreground tabular-nums">{data.insights.notes.total}</b> margin note{data.insights.notes.total === 1 ? "" : "s"} pinned across your caseload
                    {data.insights.notes.open > 0 && <> · <b className="text-primary tabular-nums">{data.insights.notes.open}</b> still open</>}
                  </div>
                  {data.insights.docs.length > 0 && (
                    <ul className="space-y-1 mt-2">
                      {data.insights.docs.map((d, i) => (
                        <li key={i} className="flex items-baseline gap-2 text-[12px]">
                          <span className="font-medium truncate">{d.doc}</span>
                          <span className="text-muted-foreground truncate shrink-0">· {d.student}</span>
                          <span className="ml-auto shrink-0 tabular-nums text-[11px] font-semibold text-foreground/80">{d.count} note{d.count === 1 ? "" : "s"}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  {data.insights.passages.length > 0 ? (
                    <>
                      <div className="text-[11px] text-muted-foreground mb-1.5">Passages you marked more than once — worth a conversation:</div>
                      <ul className="space-y-1.5">
                        {data.insights.passages.map((p, i) => (
                          <li key={i} className="text-[12px] leading-relaxed">
                            <span className="font-display italic text-foreground/90">“{p.quote}{p.quote.length >= 90 ? "…" : ""}”</span>
                            <span className="ml-1.5 text-[10.5px] font-semibold text-accent whitespace-nowrap">×{p.count} · {p.students.join(", ")}{p.students.length < p.count ? "…" : ""}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <div className="text-[11.5px] text-muted-foreground leading-relaxed md:border-l hairline md:pl-4">
                      No repeated passages yet. When the same kind of sentence keeps getting marked across students, it shows up here — a signal for what to teach, not just what to fix.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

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
                  onPlan={() => {
                    setPlanFor(s); setPlanTpl(""); setPlanMsg(""); setPlanCustom(false); setPlanDraft(null);
                    // Presets are personal to this counselor — fetch fresh each open.
                    api<{ presets: { id: string; title: string; templateId: string; quarters: number; steps: number }[] }>("/api/roadmap-proposals?presets=1")
                      .then((r) => setPresets(r.presets))
                      .catch(() => setPresets([]));
                  }}
                  onRetract={retractTask}
                  onReview={(round) => openReview(round, s)}
                  onDigest={() => { window.location.href = `/api/roster?digest=${s.student.id}`; }}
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

      {/* share plan dialog — pick a template, bend it to fit, they decide */}
      <Dialog open={!!planFor} onOpenChange={(o) => !o && setPlanFor(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-display">Share a plan — {planFor?.student.name}</DialogTitle>
            <DialogDescription>
              A structured quarter plan from the catalog — edit it to fit their road. It lands on their Roadmap as a proposal; nothing touches their roadmap until they accept.
            </DialogDescription>
          </DialogHeader>
          {presets.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold flex items-center gap-1.5">
                <Save size={11} className="text-accent" aria-hidden="true" /> Your presets · pick one to start
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto grabbing-scroll pr-1">
                {presets.map((p) => (
                  <div key={p.id} className="preset-row group flex items-center gap-2 text-[12.5px] border hairline rounded-lg px-2.5 py-2 bg-secondary/25 hover:bg-primary/5 hover:border-primary/35 transition-colors">
                    <Route size={12} className="text-accent shrink-0" aria-hidden="true" />
                    <button onClick={() => loadPreset(p.id)} className="font-medium truncate flex-1 text-left hover:underline underline-offset-2" title="Load this preset into the editor">
                      {p.title}
                    </button>
                    <span className="text-[10px] text-muted-foreground shrink-0 tabular-nums">{p.quarters}q · {p.steps} steps</span>
                    <button onClick={() => deletePreset(p.id, p.title)} className="shrink-0 text-muted-foreground/50 hover:text-destructive transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100" title="Remove this preset" aria-label={`Remove preset ${p.title}`}>
                      <TrashIcon size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2" role="radiogroup" aria-label="Plan templates">
            {PLAN_TEMPLATES.map((t) => {
              const steps = t.quarters.reduce((n, q) => n + q.items.length, 0);
              const active = planTpl === t.id;
              return (
                <button key={t.id} role="radio" aria-checked={active}
                  onClick={() => { setPlanTpl(t.id); setPlanDraft(draftFromTemplate(t.id)); setPlanCustom(false); }}
                  className={cn("w-full text-left rounded-lg border p-3 transition-colors",
                    active ? "border-primary/60 bg-primary/5" : "hairline hover:bg-secondary/40")}>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className={cn("w-4 h-4 rounded-full border grid place-items-center shrink-0", active ? "border-primary" : "hairline")}>
                      {active && <span className="w-2 h-2 rounded-full bg-primary" />}
                    </span>
                    <span className="font-medium text-[13.5px]">{t.name}</span>
                    <span className="ml-auto text-[10px] uppercase tracking-wide text-muted-foreground shrink-0">{t.quarters.length} quarter{t.quarters.length === 1 ? "" : "s"} · {steps} steps</span>
                  </div>
                  <p className="text-[12px] text-muted-foreground leading-relaxed ml-6">{t.blurb}</p>
                  <p className="text-[10.5px] text-primary/80 ml-6 mt-0.5 uppercase tracking-wide font-semibold">best for: {t.bestFor}</p>
                </button>
              );
            })}
          </div>

          {planTpl && planDraft && (
            <div className="plan-editor-wrap">
              <button onClick={() => setPlanCustom((v) => !v)} aria-expanded={planCustom}
                className="w-full flex items-center gap-2 text-[12.5px] font-medium text-primary hover:text-primary/80 transition-colors">
                <SlidersHorizontal size={13} /> {planCustom ? "Hide editor" : "Customize before sharing"}
                <span className="ml-auto text-[10.5px] text-muted-foreground font-normal">
                  {planDraft.quarters.reduce((n, q) => n + q.items.length, 0)} step{planDraft.quarters.reduce((n, q) => n + q.items.length, 0) === 1 ? "" : "s"} · your edits travel with the plan
                </span>
              </button>
              {planCustom && (
                <Button size="sm" variant="outline" className="mt-1.5 h-7 text-[11.5px] text-primary border-primary/40 hover:bg-primary/10"
                  onClick={savePreset} disabled={savingPreset || draftHasEmpty || !planDraft.title.trim()}
                  title="Save this customized plan as your personal preset — reuse it for the next student">
                  <Save size={12} className="mr-1" /> {savingPreset ? "Saving…" : "Save as preset"}
                </Button>
              )}
              {planCustom && (
                <div className="mt-2.5 border hairline rounded-lg p-3 bg-secondary/25 space-y-3 max-h-[46vh] overflow-y-auto grabbing-scroll">
                  <div className="space-y-1.5">
                    <Label htmlFor="pl-title" className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Plan title</Label>
                    <Input id="pl-title" value={planDraft.title} onChange={(e) => setPlanDraft({ ...planDraft, title: e.target.value })}
                      maxLength={120} className="h-8 text-[13px] font-medium" />
                  </div>
                  {planDraft.quarters.map((q, qi) => (
                    <div key={qi} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Input value={q.label} onChange={(e) => editDraft(qi, { label: e.target.value })} maxLength={80}
                          className="h-7 text-[11.5px] font-semibold uppercase tracking-wide border-transparent bg-transparent hover:border-border focus:border-border px-2"
                          aria-label="Quarter label" />
                      </div>
                      <ol className="space-y-1.5">
                        {q.items.map((it, ii) => (
                          <li key={ii} className="plan-step-row flex items-center gap-1.5">
                            <span className="plan-step-num" aria-hidden="true">{ii + 1}</span>
                            <Input value={it.label} onChange={(e) => editDraftItem(qi, ii, { label: e.target.value })} maxLength={200}
                              placeholder="What happens this step?" aria-label={`Step ${ii + 1}`}
                              className={cn("h-8 text-[12.5px] flex-1", !it.label.trim() && "border-destructive/50")} />
                            <Select value={it.tag} onValueChange={(v) => editDraftItem(qi, ii, { tag: v })}>
                              <SelectTrigger className="h-8 w-[92px] text-[11px] shrink-0" aria-label={`Tag for step ${ii + 1}`}><SelectValue /></SelectTrigger>
                              <SelectContent className="max-h-56">
                                {PLAN_TAGS.map((tag) => <SelectItem key={tag} value={tag}>{tag}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <div className="flex flex-col shrink-0">
                              <button onClick={() => moveDraftItem(qi, ii, -1)} disabled={ii === 0}
                                className="text-muted-foreground/50 hover:text-foreground disabled:opacity-25 transition-colors leading-none py-px" aria-label={`Move step ${ii + 1} up`}><ArrowUp size={12} /></button>
                              <button onClick={() => moveDraftItem(qi, ii, 1)} disabled={ii === q.items.length - 1}
                                className="text-muted-foreground/50 hover:text-foreground disabled:opacity-25 transition-colors leading-none py-px" aria-label={`Move step ${ii + 1} down`}><ArrowDown size={12} /></button>
                            </div>
                            <button onClick={() => removeDraftItem(qi, ii)}
                              className="shrink-0 text-muted-foreground/50 hover:text-destructive transition-colors" aria-label={`Remove step ${ii + 1}`}>
                              <XIcon size={13} />
                            </button>
                          </li>
                        ))}
                      </ol>
                      <button onClick={() => addDraftItem(qi)} disabled={q.items.length >= 30}
                        className="text-[11.5px] text-primary/85 hover:text-primary inline-flex items-center gap-1 font-medium transition-colors">
                        <Plus size={12} /> Add step
                      </button>
                    </div>
                  ))}
                  <p className="text-[10.5px] text-muted-foreground leading-relaxed border-t hairline pt-2">
                    The student sees exactly these steps — numbered, tagged, in this order. Steps import as open work on their road; you can never pre-tick anything.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="pl-msg">Why this plan (optional)</Label>
            <Textarea id="pl-msg" value={planMsg} onChange={(e) => setPlanMsg(e.target.value)} rows={2}
              placeholder="One or two lines of context — e.g. “agreed in today's session: money first, then final list”." />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPlanFor(null)}>Cancel</Button>
            <Button onClick={sharePlan} disabled={!planTpl || !planDraft || draftHasEmpty || savingPlan}>
              {savingPlan ? "Sharing…" : draftHasEmpty ? "Fill every step first" : "Share plan"}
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
              {reviewFor?.student.student.name} shared this draft read-only — you can read it, never edit their vault. Answer with what works, what to revise, one honest sentence — and select any passage to pin a margin note to it.
            </DialogDescription>
          </DialogHeader>
          {reviewFor?.round.requestNote && (
            <div className="rounded-lg border border-accent/35 bg-accent/6 px-3.5 py-2.5 text-[13px] leading-relaxed">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent block mb-0.5">They asked</span>
              “{reviewFor.round.requestNote}”
            </div>
          )}
          <div className="space-y-2">
            <div className="rounded-lg border hairline bg-secondary/25 max-h-52 overflow-y-auto grabbing-scroll p-3.5">
              {reviewText === null ? (
                <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-3.5 rounded bg-secondary/70 animate-pulse" style={{ width: `${94 - i * 11}%` }} />)}</div>
              ) : (
                <div ref={draftRef} onMouseUp={onDraftMouseUp} aria-label="Shared draft — select a passage to annotate" className="font-serif text-[13px] leading-[1.8] whitespace-pre-wrap">
                  {(() => {
                    const marks = annotatedSegments(reviewText, annotations);
                    if (marks.length === 0) return reviewText || "The draft is empty.";
                    const out: ReactNode[] = [];
                    let cur = 0;
                    marks.forEach((m, i) => {
                      if (m.start > cur) out.push(<span key={`t${i}`}>{reviewText.slice(cur, m.start)}</span>);
                      out.push(
                        <mark key={`a${i}`} className={m.ann.resolved ? "doc-note doc-note-resolved" : "doc-note"} title={m.ann.body}>
                          {reviewText.slice(m.start, m.end)}
                          <sup className="doc-note-ref">{i + 1}</sup>
                        </mark>,
                      );
                      cur = m.end;
                    });
                    if (cur < reviewText.length) out.push(<span key="tail">{reviewText.slice(cur)}</span>);
                    return out;
                  })()}
                </div>
              )}
            </div>
            {composing && selQuote && (
              <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 animate-rise" aria-label="New margin note">
                <div className="flex items-center gap-1.5 mb-1.5">
                  <Quote size={12} className="text-primary" aria-hidden="true" />
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">New margin note</span>
                </div>
                <p className="text-[12px] font-serif italic text-muted-foreground border-l-2 border-primary/40 pl-2.5 mb-2 line-clamp-2">“{selQuote}”</p>
                <Textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} rows={2} autoFocus
                  placeholder="What should they hear about this exact passage? Point, don't rewrite." aria-label="Margin note body" />
                <div className="flex justify-end gap-2 mt-2">
                  <Button variant="ghost" size="sm" onClick={() => { setComposing(false); setSelQuote(""); }}>Cancel</Button>
                  <Button size="sm" onClick={saveAnnotation} disabled={!noteDraft.trim() || savingAnn}>{savingAnn ? "Pinning…" : "Pin note"}</Button>
                </div>
              </div>
            )}
            {annotations.length > 0 && (
              <div className="margin-rail space-y-1.5" aria-label="Margin notes">
                {annotations.map((a, i) => (
                  <div key={a.id} className={cn("rounded-lg border px-3 py-2.5 text-[12.5px]", a.resolved ? "hairline opacity-70" : "border-primary/35 bg-card")}>
                    <div className="flex items-start gap-2 mb-1">
                      <span className="shrink-0 w-4.5 h-4.5 grid place-items-center rounded-full bg-primary/10 text-primary text-[9.5px] font-bold mt-0.5">{i + 1}</span>
                      <p className="font-serif italic text-muted-foreground leading-snug line-clamp-2 flex-1">“{a.quote}”</p>
                    </div>
                    <p className="leading-relaxed mb-1.5">{a.body}</p>
                    <div className="flex items-center gap-2 text-[10.5px] text-muted-foreground">
                      <button onClick={() => toggleAnnotation(a)} className="inline-flex items-center gap-1 hover:text-primary transition-colors" title={a.resolved ? "Reopen — it still needs work" : "Mark addressed — the passage now works"}>
                        <CheckCircle2 size={11} className={a.resolved ? "text-primary" : ""} />
                        {a.resolved ? "resolved" : "mark addressed"}
                      </button>
                      <span>·</span>
                      <button onClick={() => removeAnnotation(a)} className="inline-flex items-center gap-1 hover:text-destructive transition-colors" title="Remove this note">
                        <XIcon size={11} /> remove
                      </button>
                      <span>·</span>
                      <button onClick={() => setReplyingTo(replyingTo === a.id ? null : a.id)}
                        className="inline-flex items-center gap-1 hover:text-primary transition-colors" title="Reply on this note" aria-expanded={replyingTo === a.id}>
                        <MessageCircle size={11} /> {a.replies?.length ? `thread (${a.replies.length})` : "reply"}
                      </button>
                    </div>
                    {(a.replies?.length ?? 0) > 0 && (
                      <div className="note-thread mt-2 space-y-1.5" aria-label="Replies">
                        {a.replies!.map((rep) => (
                          <div key={rep.id} className="note-reply rounded-md bg-secondary/40 px-2.5 py-1.5 text-[11.5px] leading-relaxed">
                            <span className="font-semibold">{rep.author?.name ?? "Unknown"}</span>
                            <span className="text-muted-foreground"> · {fmtDate(rep.createdAt, true)}</span>
                            <p className="mt-0.5">{rep.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {replyingTo === a.id && (
                      <div className="mt-2 space-y-1.5">
                        <Textarea value={replyDraft[a.id] ?? ""} onChange={(e) => setReplyDraft((d) => ({ ...d, [a.id]: e.target.value }))}
                          rows={2} maxLength={600} autoFocus aria-label="Reply body"
                          placeholder="Answer this note — context, agreements, next steps." />
                        <div className="flex justify-end gap-2">
                          <Button variant="ghost" size="sm" onClick={() => { setReplyingTo(null); setReplyDraft((d) => ({ ...d, [a.id]: "" })); }}>Cancel</Button>
                          <Button size="sm" className="h-7 text-[11.5px]" onClick={() => saveReply(a)} disabled={!(replyDraft[a.id] ?? "").trim() || savingReply}>
                            {savingReply ? "Sending…" : "Reply"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {reviewText !== null && annotations.length === 0 && !composing && (
              <p className="text-[11px] text-muted-foreground">Tip: select any passage above to pin a margin note to those exact words.</p>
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
              {savingReview ? "Sending…" : reviewFor?.round.status === "reviewed" ? "Update review" : "Send review"}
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

      {/* broadcast announcement dialog — one notification per linked student */}
      <Dialog open={announceOpen} onOpenChange={setAnnounceOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Announce to your caseload</DialogTitle>
            <DialogDescription>
              One notification to every student on your desk. Deadlines, workshops, encouragement — they can act on it from their dashboard.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground bg-secondary/50 rounded-full px-2.5 py-1" aria-live="polite">
              <Megaphone size={12} className="text-accent shrink-0" aria-hidden="true" />
              <span>Goes to <b className="text-foreground tabular-nums">{caseloadSize}</b> student{caseloadSize === 1 ? "" : "s"}</span>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="an-title">Title</Label>
              <Input id="an-title" value={announceTitle} maxLength={120}
                onChange={(e) => setAnnounceTitle(e.target.value)}
                placeholder="e.g. Scholarship essay clinic — Thursday 4pm"
                autoFocus aria-label="Announcement title" aria-invalid={announceTitle.length > 0 && !annTitleOk} />
              {announceTitle.length > 0 && !annTitleOk && (
                <p className="text-[11px] text-destructive" aria-live="polite">Title needs at least 4 characters (up to 120).</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="an-body" className="flex items-center justify-between">
                Message
                <span className="text-[10px] text-muted-foreground tabular-nums font-normal">{announceBody.length}/600</span>
              </Label>
              <Textarea id="an-body" value={announceBody} maxLength={600} rows={4}
                onChange={(e) => setAnnounceBody(e.target.value)}
                placeholder="What, when, and what they should do about it."
                aria-label="Announcement body" aria-invalid={announceBody.length > 0 && !annBodyOk} />
              {announceBody.length > 0 && !annBodyOk && (
                <p className="text-[11px] text-destructive" aria-live="polite">Message needs at least 4 characters (up to 600).</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAnnounceOpen(false)}>Cancel</Button>
            <Button onClick={sendAnnouncement} disabled={sendingAnn || !annTitleOk || !annBodyOk || caseloadSize === 0}
              title={caseloadSize === 0 ? "Add students to your caseload first" : undefined}>
              {sendingAnn ? "Sending…" : "Send announcement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
