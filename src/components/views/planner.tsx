"use client";

/**
 * Planner — the honest grid. Every date the student already has (application
 * deadlines, scholarship cutoffs, task dues, community events) lands on one
 * Monday-anchored month grid; reminders are REAL tasks (so they reappear on
 * this calendar); test-prep planning leans on a cadence-only registry that
 * never invents an official date and always links the official page.
 *
 * R21 (Task 21-a): full implementation — Calendar / Test prep / My exams.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate, fmtMoney } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  CalendarDays, ChevronLeft, ChevronRight, CalendarClock, Download, ExternalLink,
  GraduationCap, TriangleAlert, CalendarPlus, BellPlus, Trash2, RefreshCw, Sparkles,
} from "lucide-react";
import type { Task, Scholarship, EventItem, SessionUser, View } from "@/lib/types";
import type { CalItem } from "@/lib/calendar-utils";
import { sortItems, detectStacking, stackingSentence, monthGrid, isoDay, daysFromToday, REMINDER_OFFSETS } from "@/lib/calendar-utils";
import { TEST_REGISTRY, findTest, TEST_REGISTRY_DISCLAIMER, type TestInfo } from "@/lib/test-dates";
import { buildIcs, downloadIcs, type IcsEvent } from "@/lib/ics";

/* ————— Local shapes ————— */

type PlannerUniversity = {
  name: string;
  country?: string;
  city?: string;
  slug?: string;
  /** Deadline entries per intake — optional because the API enrichment is newer than the base route. */
  deadlines?: { intake: string; date: string; note?: string }[];
  fee?: { applicationFeeUSD?: number | null; waiverNote?: string; source?: string; verifiedAt?: string | null } | null;
};

type PlannerApplication = {
  id: string;
  program: string;
  degree?: string;
  intake?: string;
  status?: string;
  deadline?: string | null;
  university: PlannerUniversity;
};

type StudyPlanRow = { week: string; focus: string; checks: string };

type StudyPlanResult = {
  exam: string;
  target?: string;
  weeks: number;
  schedule: StudyPlanRow[];
  note?: string;
  narrative?: string | null;
  engine?: string;
  disclaimer?: string;
  /** client-added so the action buttons below the panel know the anchor date */
  examDate?: string;
  targetScore?: string;
};

/* ————— Kind styling (color-coded chips, house palette) ————— */

const KIND_TAG: Record<CalItem["kind"], { label: string; chip: string }> = {
  application: { label: "Application", chip: "text-primary bg-primary/10" },
  scholarship: { label: "Scholarship", chip: "text-accent bg-accent/12" },
  task: { label: "Task", chip: "text-muted-foreground bg-secondary" },
  event: { label: "Event", chip: "text-foreground/70 bg-foreground/8" },
};

const KIND_CELL_CHIP: Record<CalItem["kind"], string> = {
  application: "bg-primary/15 text-primary hover:bg-primary/25",
  scholarship: "bg-accent/15 text-accent hover:bg-accent/25",
  task: "bg-secondary text-foreground/75 hover:bg-secondary/70",
  event: "border hairline text-muted-foreground hover:bg-secondary/60",
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Local-time YYYY-MM-DD for the date input's min attribute. */
function todayLocalIso(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

function untilLabel(iso: string): string {
  const d = daysFromToday(iso);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  return `in ${d} days`;
}

/* ================================================================ */

export function PlannerView() {
  const { user, toast, go } = useApp();
  const [tab, setTab] = useState<"calendar" | "prep" | "exams">("calendar");

  const [apps, setApps] = useState<PlannerApplication[]>([]);
  const [schols, setSchols] = useState<Scholarship[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  const loadAll = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [a, s, t, e] = await Promise.all([
        api<{ applications: PlannerApplication[] }>("/api/applications"),
        api<{ scholarships: Scholarship[] }>("/api/scholarships"),
        api<{ tasks: Task[] }>("/api/tasks"),
        api<{ events: EventItem[] }>("/api/events?upcoming=0"),
      ]);
      setApps(a.applications ?? []);
      setSchols(s.scholarships ?? []);
      setTasks(t.tasks ?? []);
      setEvents(e.events ?? []);
      loadedOnce.current = true;
    } catch (err: any) {
      setError(err?.message ?? "Could not load your planner data.");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => { loadAll(); }, []);

  const refreshTasks = async () => {
    try {
      const r = await api<{ tasks: Task[] }>("/api/tasks");
      setTasks(r.tasks ?? []);
    } catch { /* silent — the task grid refreshes on next full load */ }
  };

  /* ————— Aggregation: everything the student already has, nothing invented ————— */

  const allItems: CalItem[] = useMemo(() => {
    const items: CalItem[] = [];

    for (const a of apps) {
      const uni = a.university;
      const feeStatus =
        uni?.fee && uni.fee.applicationFeeUSD != null
          ? `fee ${fmtMoney(uni.fee.applicationFeeUSD)}${uni.fee.waiverNote ? " · waiver note on file" : ""}`
          : undefined;
      // BUG-1 (R21 QA): the student's OWN tracked deadline is authoritative —
      // published intake deadlines from the Atlas record are the fallback, not
      // the headline (they inflated the board with 3 chips per application).
      if (a.deadline) {
        items.push({
          id: `${a.id}:dl`,
          kind: "application",
          title: `${uni?.name ?? "University"} — ${a.program}`,
          detail: `${a.intake || ""}${a.intake && a.status ? " · " : ""}${a.status ?? ""}`.trim() || undefined,
          date: a.deadline,
          ref: "applications",
          feeStatus,
        });
      } else {
        const entries = Array.isArray(uni?.deadlines) ? uni!.deadlines! : [];
        entries.forEach((dl, i) => {
          if (!dl?.date) return;
          items.push({
            id: `${a.id}:pdl:${i}`,
            kind: "application",
            title: `${uni?.name ?? "University"} — ${a.program}`,
            detail: `published ${dl.intake || "intake"}${dl.note ? ` · ${dl.note}` : ""} · set your own date`,
            date: dl.date,
            ref: "applications",
            feeStatus,
          });
        });
      }
    }

    for (const s of schols) {
      if (!s.deadline) continue;
      items.push({
        id: `sch:${s.id}`,
        kind: "scholarship",
        title: s.name,
        detail: `${s.provider ?? ""}${s.amount ? ` · ${fmtMoney(s.amount)}` : ""}`.trim() || undefined,
        date: s.deadline,
        ref: "scholarships",
      });
    }

    for (const t of tasks) {
      if (!t.due || t.done) continue;
      items.push({
        id: t.id,
        kind: "task",
        title: t.title,
        detail: t.detail || undefined,
        date: t.due,
        ref: "roadmap",
        done: t.done,
      });
    }

    for (const e of events) {
      items.push({
        id: e.id,
        kind: "event",
        title: e.title,
        detail: e.mode === "online" ? "Online event" : e.location || e.mode,
        date: e.startAt,
        ref: "events",
      });
    }

    return items;
  }, [apps, schols, tasks, events]);

  const upcoming = useMemo(
    () => sortItems(allItems.filter((it) => daysFromToday(it.date) >= 0)).slice(0, 10),
    [allItems]
  );

  const stacking = useMemo(() => detectStacking(allItems), [allItems]);

  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  const exportIcs = () => {
    if (allItems.length === 0) return;
    const icsEvents: IcsEvent[] = allItems.map((it) => {
      const uid = `${it.id}@unipath`;
      if (it.kind === "event") {
        const ev = evById.get(it.id);
        return {
          uid,
          title: it.title,
          start: ev?.startAt ?? it.date,
          end: ev?.endAt,
          description: ev?.description || it.detail,
          location: ev ? (ev.mode === "online" ? "Online" : ev.location || undefined) : undefined,
        };
      }
      return { uid, title: it.title, allDayDate: isoDay(new Date(it.date)), description: it.detail };
    });
    downloadIcs(buildIcs(icsEvents, "UniPath deadlines"), "unipath-deadlines.ics");
    toast({ title: "Calendar exported", body: `${allItems.length} dated items written to unipath-deadlines.ics.`, variant: "success" });
  };

  /* ————— Reminders (real tasks — they reappear on this calendar) ————— */

  const [remSel, setRemSel] = useState<Record<string, string>>({});
  const [reminding, setReminding] = useState<string | null>(null);

  const createReminder = async (item: CalItem, days: number) => {
    setReminding(item.id);
    try {
      const due = new Date(new Date(item.date).getTime() - days * 86_400_000).toISOString();
      await api("/api/tasks", {
        method: "POST",
        body: {
          title: `Reminder: ${item.title}`,
          detail: `Planner reminder — ${item.kind} · ${days} days ahead`,
          due,
          estimateMins: 15,
        },
      });
      await refreshTasks();
      toast({ title: `Reminder set — ${days} days ahead`, body: "It's a real task, so it shows on this calendar too.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not set the reminder", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setReminding(null);
    }
  };

  /* ————— Month grid state ————— */

  const [cursor, setCursor] = useState(() => {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() };
  });
  const navMonth = (delta: number) =>
    setCursor((c) => {
      const m = c.m + delta;
      return { y: c.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
    });
  const jumpToday = () => {
    const n = new Date();
    setCursor({ y: n.getFullYear(), m: n.getMonth() });
  };

  const cells = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor]);
  const todayKey = isoDay(new Date());
  const monthLabel = new Date(Date.UTC(cursor.y, cursor.m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const it of allItems) {
      const d = new Date(it.date);
      if (Number.isNaN(d.getTime())) continue;
      const k = isoDay(d);
      const arr = m.get(k) ?? [];
      arr.push(it);
      m.set(k, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.date.localeCompare(b.date));
    return m;
  }, [allItems]);

  /* ————— Test-prep plan dialog + result ————— */

  const [planExam, setPlanExam] = useState<TestInfo | null>(null);
  const [planForm, setPlanForm] = useState({ examDate: "", targetScore: "", weeks: "8", weakAreas: "", currentScore: "" });
  const [planBusy, setPlanBusy] = useState(false);
  const [planResult, setPlanResult] = useState<StudyPlanResult | null>(null);
  const [savedTimeline, setSavedTimeline] = useState(false);
  const [tlBusy, setTlBusy] = useState(false);
  const [remindersDone, setRemindersDone] = useState(false);
  const [remBusy, setRemBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const resultRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (planResult) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [planResult]);

  const openPlan = (t: TestInfo) => {
    setPlanExam(t);
    setPlanForm({ examDate: "", targetScore: "", weeks: "8", weakAreas: "", currentScore: "" });
  };

  const runPlan = async () => {
    if (!planExam || !planForm.examDate) return;
    setPlanBusy(true);
    try {
      const r = await api<StudyPlanResult>("/api/ai", {
        method: "POST",
        body: {
          action: "study-plan",
          exam: planExam.exam,
          targetScore: planForm.targetScore,
          examDate: planForm.examDate,
          weeks: Number(planForm.weeks) || 8,
          weakAreas: planForm.weakAreas.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 5),
          ...(planForm.currentScore ? { currentScore: planForm.currentScore } : {}),
        },
      });
      setPlanResult({ ...r, examDate: planForm.examDate, targetScore: planForm.targetScore });
      setPlanExam(null);
      setSavedTimeline(false);
      setRemindersDone(false);
      toast({ title: "Study plan ready", body: "A weekly skeleton — save it or set reminders below.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not build the plan", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setPlanBusy(false);
    }
  };

  const saveTimeline = async () => {
    const r = planResult;
    if (!r?.examDate || savedTimeline) return;
    setTlBusy(true);
    try {
      const cur = useApp.getState().user;
      const resp = await api<{ user: SessionUser }>("/api/profile", {
        method: "PATCH",
        body: {
          examTimeline: [
            ...(cur?.examTimeline ?? []),
            { exam: r.exam, date: r.examDate, note: r.targetScore ? `target ${r.targetScore}` : "planned via Planner" },
          ],
        },
      });
      useApp.getState().setUser(resp.user);
      setSavedTimeline(true);
      toast({ title: "Saved to your exam timeline", body: "It lives on your profile and in the My exams tab.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not save the exam", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setTlBusy(false);
    }
  };

  const addReminders = async () => {
    const r = planResult;
    if (!r?.examDate || remindersDone) return;
    setRemBusy(true);
    try {
      const base = new Date(`${r.examDate}T00:00:00Z`).getTime();
      const lead = findTest(r.exam)?.registrationLeadDays ?? 14;
      const at = (days: number) => new Date(base - days * 86_400_000).toISOString();
      const posts: { title: string; detail: string; due: string }[] = [
        {
          title: `Register: ${r.exam}`,
          detail: "Assumed lead — verify the official cutoff on the official page",
          due: at(lead),
        },
        {
          title: `Mid-prep checkpoint: ${r.exam}`,
          detail: "Halfway through the plan — review the error log, adjust the weekly load, and book any retake window now.",
          due: at(Math.max(1, Math.round(r.weeks * 7 * 0.6))),
        },
        {
          title: `Final week: full mock under real conditions — ${r.exam}`,
          detail: "One full timed mock, then light review and logistics (route, ID, sleep).",
          due: at(7),
        },
      ];
      await Promise.all(posts.map((p) => api("/api/tasks", { method: "POST", body: p })));
      await refreshTasks();
      setRemindersDone(true);
      toast({ title: "3 reminders added", body: "They're real tasks — they surface on the Calendar tab too.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not add reminders", body: e?.message ?? "Try again.", variant: "error" });
    } finally {
      setRemBusy(false);
    }
  };

  /* ————— My exams ————— */

  const timeline = user?.examTimeline ?? [];

  const removeExam = async (e: { exam: string; date: string }) => {
    const key = `${e.exam}|${e.date}`;
    setRemoving(key);
    try {
      const cur = useApp.getState().user;
      const resp = await api<{ user: SessionUser }>("/api/profile", {
        method: "PATCH",
        body: { examTimeline: (cur?.examTimeline ?? []).filter((x) => !(x.exam === e.exam && x.date === e.date)) },
      });
      useApp.getState().setUser(resp.user);
      toast({ title: "Exam removed", body: "Your timeline is updated." });
    } catch (err: any) {
      toast({ title: "Could not remove the exam", body: err?.message ?? "Try again.", variant: "error" });
    } finally {
      setRemoving(null);
    }
  };

  /* ————— Render ————— */

  if (loading) {
    return (
      <div className="py-8 animate-fadein" aria-busy="true">
        <PageBanner kicker="Path" title="Planner" lede="One honest grid for every date you already have." />
        <SkeletonList rows={6} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-8 animate-fadein">
        <PageBanner kicker="Path" title="Planner" lede="One honest grid for every date you already have." />
        <div className="rounded-xl border hairline bg-card p-8 text-center" role="alert">
          <h3 className="font-display text-lg font-semibold">The planner couldn't load</h3>
          <p className="text-sm text-muted-foreground mt-1.5">{error}</p>
          <Button className="mt-4" onClick={() => loadAll()}>
            <RefreshCw size={13} className="mr-1.5" /> Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="py-8 animate-fadein">
      <PageBanner
        kicker="Path"
        title="Planner — every date in one honest grid"
        lede="Application deadlines, scholarship cutoffs, task dues and community events on a Monday-anchored calendar. Reminders are real tasks; test dates are never invented — the registry links the official page instead."
      />

      <Tabs value={tab} onValueChange={(v) => { const next = v as typeof tab; setTab(next); if (next === "calendar" && loadedOnce.current) loadAll(true); }}>
        <TabsList className="mb-6" aria-label="Planner sections">
          <TabsTrigger value="calendar"><CalendarDays size={13} className="mr-1" /> Calendar</TabsTrigger>
          <TabsTrigger value="prep"><GraduationCap size={13} className="mr-1" /> Test prep</TabsTrigger>
          <TabsTrigger value="exams"><CalendarClock size={13} className="mr-1" /> My exams{timeline.length ? ` (${timeline.length})` : ""}</TabsTrigger>
        </TabsList>

        {/* ———————————— TAB 1 · CALENDAR ———————————— */}
        <TabsContent value="calendar" className="space-y-6">
          {/* Stacking warning — accent-tinted, capped at 2 banners */}
          {stacking.length > 0 && (
            <div className="space-y-2" role="status" aria-label="Deadline stacking warnings">
              {stacking.slice(0, 2).map((w) => (
                <div key={w.weekStart} className="flex items-start gap-2.5 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3">
                  <TriangleAlert size={15} className="text-accent mt-0.5 shrink-0" aria-hidden="true" />
                  <p className="text-[13px] leading-relaxed text-foreground/85">{stackingSentence(w)}</p>
                </div>
              ))}
            </div>
          )}

          {/* Month grid */}
          <section className="rounded-xl border hairline bg-card overflow-hidden" aria-label={`Month grid — ${monthLabel}`}>
            <header className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-3 border-b hairline">
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => navMonth(-1)} aria-label="Previous month">
                <ChevronLeft size={15} />
              </Button>
              <h2 className="font-display font-semibold text-[15px] min-w-[130px] text-center" aria-live="polite">{monthLabel}</h2>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => navMonth(1)} aria-label="Next month">
                <ChevronRight size={15} />
              </Button>
              <Button variant="outline" size="sm" className="h-8" onClick={jumpToday} aria-label="Jump to today">
                <CalendarClock size={13} className="mr-1" /> Today
              </Button>
              <Button variant="outline" size="sm" className="h-8 ml-auto" onClick={exportIcs} disabled={allItems.length === 0} aria-label="Export calendar as .ics file">
                <Download size={13} className="mr-1" /> Export calendar (.ics)
              </Button>
            </header>

            <div className="grid grid-cols-7 border-b hairline bg-secondary/40">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1.5 text-center text-[9.5px] uppercase tracking-[0.14em] text-muted-foreground font-semibold">{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7" role="grid" aria-label={`${monthLabel} dated items`}>
              {cells.map((cell, i) => {
                const key = isoDay(cell);
                const inMonth = cell.getUTCMonth() === cursor.m;
                const isToday = key === todayKey;
                const dayItems = byDay.get(key) ?? [];
                const visible = dayItems.slice(0, 3);
                const extra = dayItems.length - visible.length;
                return (
                  <div
                    key={i}
                    className={`min-h-[64px] sm:min-h-[96px] p-1 sm:p-1.5 border-r border-b hairline ${i % 7 === 6 ? "border-r-0" : ""} ${isToday ? "ring-1 ring-inset ring-primary bg-primary/[0.05]" : ""} ${inMonth ? "" : "opacity-45"}`}
                  >
                    <div className={`text-[10px] sm:text-[11px] leading-none mb-1 ${isToday ? "text-primary font-bold" : "text-muted-foreground"}`}>
                      {cell.getUTCDate()}
                    </div>
                    <div className="flex flex-wrap gap-0.5">
                      {visible.map((it) => (
                        <button
                          key={it.id}
                          onClick={() => it.ref && go(it.ref as View)}
                          title={`${it.title} — ${it.kind}${it.ref ? ` · open ${it.ref}` : ""}`}
                          aria-label={`${KIND_TAG[it.kind].label}: ${it.title}${it.ref ? ` — open ${it.ref}` : ""}`}
                          className={`max-w-full min-w-0 truncate text-[8.5px] sm:text-[9px] leading-tight rounded px-1 py-0.5 text-left transition-colors ${KIND_CELL_CHIP[it.kind]}`}
                        >
                          {it.title}
                        </button>
                      ))}
                      {extra > 0 && (
                        <span className="text-[8.5px] sm:text-[9px] text-muted-foreground px-1" aria-label={`${extra} more items on this day`}>
                          +{extra}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Upcoming list — next 10, with per-item reminders */}
          <section aria-label="Upcoming deadlines and events">
            <h3 className="font-display text-lg font-semibold mb-1">Upcoming</h3>
            <p className="text-[12.5px] text-muted-foreground mb-3">The next {upcoming.length === 1 ? "item" : `${Math.min(upcoming.length, 10)} items`} on the road. A reminder becomes a real task — it lands back on this calendar.</p>
            {upcoming.length === 0 ? (
              <EmptyState icon={CalendarDays} title="Nothing scheduled ahead" body="Deadlines, task dues and events will collect here as you add applications, tasks and RSVPs." compact />
            ) : (
              <ul className="rounded-xl border hairline bg-card divide-y hairline overflow-hidden">
                {upcoming.map((it) => (
                  <li key={it.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 px-3 sm:px-4 py-3">
                    <div className="w-12 shrink-0 text-center">
                      <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground">
                        {new Date(it.date).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}
                      </div>
                      <div className="font-display font-semibold leading-none text-[15px]">
                        {new Date(it.date).getUTCDate()}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`shrink-0 text-[9px] uppercase tracking-wider font-semibold rounded-sm px-1 py-px ${KIND_TAG[it.kind].chip}`}>{KIND_TAG[it.kind].label}</span>
                        <span className="text-[13px] font-medium truncate">{it.title}</span>
                      </div>
                      {(it.detail || it.feeStatus) && (
                        <div className="text-[11.5px] text-muted-foreground truncate mt-0.5">
                          {[it.detail, it.feeStatus].filter(Boolean).join(" · ")}
                        </div>
                      )}
                      <div className="text-[11px] text-muted-foreground mt-0.5">{untilLabel(it.date)}</div>
                    </div>
                    <div className="ml-auto shrink-0">
                      <Select
                        value={remSel[it.id] ?? ""}
                        onValueChange={(v) => {
                          setRemSel((s) => ({ ...s, [it.id]: "" }));
                          if (v) createReminder(it, Number(v));
                        }}
                      >
                        <SelectTrigger
                          className="h-8 w-[118px] text-xs"
                          disabled={reminding === it.id}
                          aria-label={`Set a reminder for ${it.title}`}
                        >
                          <SelectValue placeholder="Remind me" />
                        </SelectTrigger>
                        <SelectContent>
                          {REMINDER_OFFSETS.map((d) => (
                            <SelectItem key={d} value={String(d)}>{d} days ahead</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>

        {/* ———————————— TAB 2 · TEST PREP ———————————— */}
        <TabsContent value="prep" className="space-y-6">
          <div className="grid md:grid-cols-2 gap-4">
            {TEST_REGISTRY.map((t) => (
              <article key={t.exam} className="rounded-xl border hairline bg-card p-5 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-display text-lg font-semibold leading-tight">{t.exam}</h3>
                  <span className="shrink-0 text-[9px] uppercase tracking-wider border hairline rounded-sm px-1.5 py-0.5 text-muted-foreground" title="This cadence summary is community-maintained">
                    unverified
                  </span>
                </div>
                <p className="text-[13px] leading-relaxed text-foreground/85">{t.cadenceNote}</p>
                {t.typicalFeeUSD != null && (
                  <p className="text-[12.5px] text-muted-foreground">≈ {fmtMoney(t.typicalFeeUSD)} — typical, varies by country</p>
                )}
                <p className="text-[12px] text-muted-foreground leading-relaxed">{t.note}</p>
                <div className="mt-auto pt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <a
                    href={t.officialUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12.5px] text-primary underline underline-offset-2 hover:opacity-80"
                  >
                    <ExternalLink size={11} aria-hidden="true" /> {t.officialLabel}
                  </a>
                  <span className="text-[10.5px] text-muted-foreground">last checked {fmtDate(t.lastChecked)}</span>
                  <Button size="sm" className="ml-auto" onClick={() => openPlan(t)} aria-label={`Plan ${t.exam} prep`}>
                    <CalendarPlus size={13} className="mr-1" /> Plan this exam
                  </Button>
                </div>
              </article>
            ))}
          </div>

          <p className="text-[11.5px] text-muted-foreground max-w-2xl leading-relaxed">{TEST_REGISTRY_DISCLAIMER}</p>

          {/* Study-plan result panel */}
          {planResult && (
            <section ref={resultRef} className="rounded-xl border hairline bg-card overflow-hidden animate-rise" aria-label={`Study plan for ${planResult.exam}`}>
              <header className="px-5 py-4 border-b hairline flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold leading-tight">
                    {planResult.exam} — {planResult.weeks}-week plan
                  </h3>
                  <p className="text-[12px] text-muted-foreground">
                    Target: {planResult.target || "—"}{planResult.examDate ? ` · exam ${fmtDate(planResult.examDate)}` : ""}
                  </p>
                </div>
                <span
                  className={`ml-auto shrink-0 text-[9.5px] uppercase tracking-wider font-semibold rounded-sm px-1.5 py-1 ${planResult.engine === "model" ? "text-primary bg-primary/10" : "text-muted-foreground bg-secondary"}`}
                  title={planResult.engine === "model" ? "Coaching narrative written by the connected language model; the weekly skeleton is rule-based" : "No language model configured — the rule-based planner drew the skeleton"}
                >
                  {planResult.engine === "model" ? "AI model" : "Rule-based planner"}
                </span>
              </header>

              <div className="max-h-96 overflow-y-auto divide-y hairline" aria-label="Weekly schedule">
                {planResult.schedule.map((row, i) => (
                  <div key={i} className="flex flex-col sm:flex-row gap-1 sm:gap-4 px-5 py-3">
                    <div className="sm:w-40 shrink-0 text-[10.5px] uppercase tracking-wider font-semibold text-primary pt-0.5">{row.week}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] leading-snug">{row.focus}</p>
                      <p className="text-[11.5px] text-muted-foreground mt-0.5">{row.checks}</p>
                    </div>
                  </div>
                ))}
              </div>

              <footer className="px-5 py-4 border-t hairline space-y-3">
                {planResult.narrative && (
                  <blockquote className="font-serif italic text-[13px] text-foreground/80 leading-relaxed">“{planResult.narrative}”</blockquote>
                )}
                {planResult.note && <p className="text-[11.5px] text-muted-foreground leading-relaxed">{planResult.note}</p>}
                {planResult.disclaimer && <p className="text-[11px] text-muted-foreground/80 leading-relaxed">{planResult.disclaimer}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={saveTimeline} disabled={!planResult.examDate || savedTimeline || tlBusy} aria-label="Save this exam to your profile timeline">
                    <GraduationCap size={13} className="mr-1" /> {savedTimeline ? "Saved to timeline ✓" : tlBusy ? "Saving…" : "Save to my exam timeline"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={addReminders} disabled={!planResult.examDate || remindersDone || remBusy} aria-label="Add three prep reminder tasks">
                    <BellPlus size={13} className="mr-1" /> {remindersDone ? "Reminders added ✓" : remBusy ? "Adding…" : "Add reminders (3 tasks)"}
                  </Button>
                </div>
              </footer>
            </section>
          )}
        </TabsContent>

        {/* ———————————— TAB 3 · MY EXAMS ———————————— */}
        <TabsContent value="exams">
          {timeline.length === 0 ? (
            <EmptyState
              icon={GraduationCap}
              title="No exams planned yet"
              body="No exams planned yet — the Test prep tab has the official planning tools."
              action={<Button onClick={() => setTab("prep")}><Sparkles size={13} className="mr-1.5" /> Open Test prep</Button>}
            />
          ) : (
            <ul className="rounded-xl border hairline bg-card divide-y hairline overflow-hidden" aria-label="Your planned exams">
              {timeline.map((e) => {
                const d = daysFromToday(`${e.date}T00:00:00Z`);
                const key = `${e.exam}|${e.date}`;
                return (
                  <li key={key} className="flex items-center gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display font-semibold text-[15px]">{e.exam}</span>
                        <span className="text-[13px] text-muted-foreground">{fmtDate(e.date)}</span>
                        {d < 0 ? (
                          <span className="text-[9.5px] uppercase tracking-wider font-semibold rounded-sm px-1.5 py-0.5 bg-secondary text-muted-foreground">passed</span>
                        ) : (
                          <span className={`text-[9.5px] uppercase tracking-wider font-semibold rounded-sm px-1.5 py-0.5 ${d < 30 ? "bg-accent/12 text-accent" : "bg-secondary text-muted-foreground"}`}>
                            {d === 0 ? "today" : `${d}d left`}
                          </span>
                        )}
                      </div>
                      {e.note && <div className="text-[12px] text-muted-foreground mt-0.5">{e.note}</div>}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      onClick={() => removeExam(e)}
                      disabled={removing === key}
                      aria-label={`Remove ${e.exam} on ${fmtDate(e.date)} from your timeline`}
                    >
                      <Trash2 size={14} className="text-muted-foreground hover:text-destructive" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-[11.5px] text-muted-foreground mt-3 max-w-2xl">
            Exams land here when you save a study plan from the Test prep tab, or edit your timeline on the profile page. Dates are yours — UniPath never sets them for you.
          </p>
        </TabsContent>
      </Tabs>

      {/* ————— Plan-this-exam dialog ————— */}
      <Dialog open={!!planExam} onOpenChange={(o) => { if (!o) setPlanExam(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Plan this exam — {planExam?.exam}</DialogTitle>
            <DialogDescription>
              Pick your own date after confirming it on the official page — UniPath never invents test dates. The planner drafts a weekly skeleton you can adjust.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="planner-exam-name">Exam</Label>
              <Input id="planner-exam-name" value={planExam?.exam ?? ""} readOnly className="bg-secondary/50" aria-readonly="true" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="planner-exam-date">Exam date</Label>
                <Input
                  id="planner-exam-date"
                  type="date"
                  min={todayLocalIso()}
                  value={planForm.examDate}
                  onChange={(e) => setPlanForm({ ...planForm, examDate: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="planner-exam-weeks">Weeks of prep</Label>
                <Input
                  id="planner-exam-weeks"
                  type="number"
                  min={2}
                  max={24}
                  value={planForm.weeks}
                  onChange={(e) => setPlanForm({ ...planForm, weeks: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="planner-exam-target">Target score</Label>
                <Input
                  id="planner-exam-target"
                  value={planForm.targetScore}
                  onChange={(e) => setPlanForm({ ...planForm, targetScore: e.target.value })}
                  placeholder="e.g. 7.5 or 1500"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="planner-exam-current">Current score (optional)</Label>
                <Input
                  id="planner-exam-current"
                  value={planForm.currentScore}
                  onChange={(e) => setPlanForm({ ...planForm, currentScore: e.target.value })}
                  placeholder="last attempt"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-exam-weak">Weak areas (comma-separated)</Label>
              <Input
                id="planner-exam-weak"
                value={planForm.weakAreas}
                onChange={(e) => setPlanForm({ ...planForm, weakAreas: e.target.value })}
                placeholder="e.g. reading, data analysis"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setPlanExam(null)}>Cancel</Button>
            <Button size="sm" onClick={runPlan} disabled={!planForm.examDate || planBusy}>
              {planBusy ? "Planning…" : "Draft the plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
