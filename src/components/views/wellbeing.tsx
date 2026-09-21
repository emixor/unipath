"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PageBanner, SectionHead, EmptyState, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Sun, BatteryCharging, Layers, HeartPulse, NotebookPen, Scale, TrendingUp,
  Wind, Compass, Info, CheckCircle2, ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

type CheckIn = { day: string; mood: number; energy: number; load: number; note: string };
type Insight = { kind: "pace" | "rebalance" | "rest" | "momentum" | "drift" | "note"; title: string; body: string; measured: string };
type Wellbeing = {
  today: string;
  todays: CheckIn | null;
  checkIns: CheckIn[];
  totals: { count: number };
  workload: { doneThisWeek: number; doneLastWeek: number; openTasks: number; overdue: number; dueNext7: number };
  insights: Insight[];
};

const SCALES = {
  mood: { icon: Sun, label: "Mood", tint: "text-accent", words: ["Heavy", "Low", "Okay", "Good", "Bright"] },
  energy: { icon: BatteryCharging, label: "Energy", tint: "text-primary", words: ["Drained", "Low", "Steady", "Charged", "Wired"] },
  load: { icon: Layers, label: "Load", tint: "text-foreground/70", words: ["Quiet", "Light", "Manageable", "Heavy", "Buried"] },
} as const;
type ScaleKey = keyof typeof SCALES;

const INSIGHT_STYLE: Record<Insight["kind"], { icon: any; ring: string; chip: string }> = {
  rest: { icon: Wind, ring: "border-accent/45 bg-accent/5", chip: "bg-accent/12 text-accent" },
  rebalance: { icon: Scale, ring: "border-primary/35 bg-primary/5", chip: "bg-primary/10 text-primary" },
  momentum: { icon: TrendingUp, ring: "border-primary/35 bg-primary/5", chip: "bg-primary/10 text-primary" },
  note: { icon: HeartPulse, ring: "border-accent/35 bg-accent/5", chip: "bg-accent/10 text-accent" },
  pace: { icon: Compass, ring: "border hairline bg-card", chip: "bg-secondary text-secondary-foreground" },
  drift: { icon: Info, ring: "border hairline bg-card", chip: "bg-secondary text-secondary-foreground" },
};

const dayLetter = (iso: string) => ["S", "M", "T", "W", "T", "F", "S"][new Date(iso + "T12:00:00Z").getDay()];
const dayNum = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDate();
const prettyDay = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function WellbeingView() {
  const { toast, go } = useApp();
  const [data, setData] = useState<Wellbeing | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<{ mood: number; energy: number; load: number; note: string }>({ mood: 0, energy: 0, load: 0, note: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Wellbeing>("/api/wellbeing")
      .then((r) => {
        setData(r);
        if (r.todays) setDraft({ mood: r.todays.mood, energy: r.todays.energy, load: r.todays.load, note: r.todays.note });
      })
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    if (!draft.mood || !draft.energy || !draft.load) {
      toast({ title: "Three taps, that's all", body: "Set mood, energy and load — notes are optional.", variant: "error" });
      return;
    }
    setSaving(true);
    try {
      const r = await api<Wellbeing & { entry?: CheckIn }>("/api/wellbeing", { method: "POST", body: draft });
      // POST returns `entry` (not `todays`) — normalize into the GET shape.
      setData({ ...r, todays: r.entry ?? r.todays ?? null });
      toast({ title: "Checked in — 20 seconds well spent", variant: "success" });
    } catch (e: any) {
      toast({ title: e.message, variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  const last14 = useMemo(() => {
    if (!data) return [];
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(data.today + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() - i);
      days.push(d.toISOString().slice(0, 10));
    }
    return days;
  }, [data]);

  const weekAvgs = useMemo(() => {
    if (!data) return null;
    const avg = (keys: ScaleKey, subset: CheckIn[]) =>
      subset.length ? subset.reduce((s, c) => s + c[keys], 0) / subset.length : null;
    const last7 = data.checkIns.filter((c) => last14.slice(7).includes(c.day));
    const prev7 = data.checkIns.filter((c) => last14.slice(0, 7).includes(c.day));
    return {
      thisWeek: { mood: avg("mood", last7), energy: avg("energy", last7), load: avg("load", last7) },
      lastWeek: { mood: avg("mood", prev7), energy: avg("energy", prev7), load: avg("load", prev7) },
    };
  }, [data, last14]);

  if (loading) {
    return (
      <div className="py-8 space-y-6 animate-fadein">
        <div className="h-28 rounded-xl bg-secondary/60 animate-pulse-soft" />
        <SkeletonList rows={4} />
      </div>
    );
  }
  if (!data) return null;

  const checkedIn = !!data.todays;

  return (
    <div className="animate-fadein">
      <PageBanner
        kicker="Path · Wellbeing hub"
        title="The long road needs rest stops."
        lede="Twenty seconds a day: how's your mood, your energy, your load? UniPath turns the record into gentle, honest insights — and never judges a slow week."
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-4 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><NotebookPen size={13} className="text-primary" /> {data.totals.count} check-in{data.totals.count === 1 ? "" : "s"} recorded</span>
          <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={13} className="text-primary" /> {data.workload.doneThisWeek} tasks cleared this week</span>
          <span className="inline-flex items-center gap-1.5"><Info size={13} /> a pacing tool, not a medical one</span>
        </div>
      </PageBanner>

      <div className="grid lg:grid-cols-[1.35fr_1fr] gap-8 items-start">
        {/* ——— Today's check-in ——— */}
        <section className="rounded-xl border hairline bg-card p-6 card-shadow">
          <div className="flex items-baseline justify-between mb-1">
            <h2 className="font-display text-xl font-semibold">{checkedIn ? "Today's check-in" : "How is today treating you?"}</h2>
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{prettyDay(data.today)}</span>
          </div>
          <p className="text-[13px] text-muted-foreground mb-5">
            {checkedIn ? "You've checked in today — adjust anything and save again if the day changed shape." : "Three scales, one optional line. There are no wrong answers and no streak pressure here."}
          </p>

          <div className="space-y-5">
            {(Object.keys(SCALES) as ScaleKey[]).map((key) => {
              const s = SCALES[key];
              return (
                <div key={key} role="radiogroup" aria-label={s.label} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-2 w-28 shrink-0">
                    <s.icon size={15} className={s.tint} />
                    <span className="text-sm font-medium">{s.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((v) => {
                      const active = draft[key] === v;
                      return (
                        <button
                          key={v}
                          role="radio"
                          aria-checked={active}
                          aria-label={`${s.label}: ${s.words[v - 1]}`}
                          title={`${v} — ${s.words[v - 1]}`}
                          onClick={() => setDraft((d) => ({ ...d, [key]: active && !checkedIn ? 0 : v }))}
                          className={cn(
                            "w-8 h-8 sm:w-9 sm:h-9 rounded-full border text-[11px] font-semibold tabular-nums transition-all duration-150 active:scale-[0.94]",
                            active
                              ? "bg-primary text-primary-foreground border-primary shadow-sm"
                              : "hairline bg-secondary/40 text-muted-foreground hover:border-primary/50 hover:text-foreground",
                            draft[key] && !active && "opacity-60",
                          )}
                        >
                          {v}
                        </button>
                      );
                    })}
                  </div>
                  <span className={cn("text-[12px] min-w-20", draft[key] ? "text-foreground font-medium" : "text-muted-foreground/70")}>
                    {draft[key] ? s.words[draft[key] - 1] : "tap one"}
                  </span>
                </div>
              );
            })}

            <div>
              <label htmlFor="wb-note" className="text-[13px] font-medium flex items-center gap-1.5 mb-1.5"><NotebookPen size={13} className="text-muted-foreground" /> One line about today <span className="text-muted-foreground/60 font-normal">(optional)</span></label>
              <Textarea id="wb-note" value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
                placeholder="e.g. Slept properly for once; the Delft essay finally moved."
                className="min-h-[64px] text-[13.5px] leading-relaxed bg-secondary/30" maxLength={280} />
            </div>

            <div className="flex items-center gap-3">
              <Button onClick={save} disabled={saving} className="active:scale-[0.98]">
                {saving ? "Saving…" : checkedIn ? "Update today's entry" : "Check in"}
              </Button>
              <span className="text-[11px] text-muted-foreground">stays in your account · exportable from Settings</span>
            </div>
          </div>
        </section>

        {/* ——— 14-day rhythm strip ——— */}
        <section className="rounded-xl border hairline bg-card p-6">
          <h2 className="font-display text-xl font-semibold mb-1">Your rhythm, last 14 days</h2>
          <p className="text-[13px] text-muted-foreground mb-5">Each column is a day. Darker dots mean a higher reading. Gaps are just gaps — rest counts as data.</p>

          <div className="overflow-x-auto pb-1 grabbing-scroll">
            <div className="min-w-[420px]">
              {/* day headers */}
              <div className="flex gap-[7px] mb-2">
                <span className="w-14 shrink-0" aria-hidden="true" />
                {last14.map((d) => (
                  <div key={d} className={cn("flex-1 text-center", d === data.today && "font-semibold text-primary")}>
                    <div className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{dayLetter(d)}</div>
                    <div className="text-[10.5px] tabular-nums">{dayNum(d)}</div>
                  </div>
                ))}
              </div>
              {(Object.keys(SCALES) as ScaleKey[]).map((key) => {
                const RowIcon = SCALES[key].icon;
                return (
                <div key={key} className="flex items-center gap-[7px] mb-1.5">
                  <span className="w-14 shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <RowIcon size={10} /> {SCALES[key].label}
                  </span>
                  {last14.map((d) => {
                    const c = data.checkIns.find((x) => x.day === d);
                    const v = c ? c[key] : 0;
                    // Theme-aware tints: mix the design tokens so both Paper and Ember render.
                    const bg = v === 0 ? "transparent"
                      : key === "mood" ? `color-mix(in oklab, var(--accent) ${22 + v * 15}%, transparent)`
                      : key === "energy" ? `color-mix(in oklab, var(--primary) ${20 + v * 15}%, transparent)`
                      : `color-mix(in oklab, var(--foreground) ${9 + v * 14}%, transparent)`;
                    return (
                      <div key={d} title={c ? `${prettyDay(d)} — ${SCALES[key].label}: ${v}/5 (${SCALES[key].words[v - 1]})` : `${prettyDay(d)} — no check-in`}
                        className={cn("flex-1 h-5 rounded-[5px] border",
                          v === 0 && "hairline border-dashed",
                          d === data.today && "ring-1 ring-accent/60")}
                        style={v === 0 ? undefined : { backgroundColor: bg, borderColor: "transparent" }} />
                    );
                  })}
                </div>
                );
              })}
            </div>
          </div>

          {weekAvgs && (weekAvgs.thisWeek.mood !== null || weekAvgs.lastWeek.mood !== null) && (
            <div className="mt-5 pt-4 border-t hairline space-y-1.5">
              {(["mood", "energy", "load"] as ScaleKey[]).map((k) => {
                const a = weekAvgs!.thisWeek[k], b = weekAvgs!.lastWeek[k];
                if (a === null && b === null) return null;
                const arrow = a !== null && b !== null ? (a > b ? "↑" : a < b ? "↓" : "·") : "";
                return (
                  <div key={k} className="flex items-baseline gap-2 text-[12.5px]">
                    <span className="text-muted-foreground w-14">{SCALES[k].label}</span>
                    <span className="font-semibold tabular-nums">{a !== null ? a.toFixed(1) : "—"}</span>
                    <span className="text-muted-foreground">this week</span>
                    <span className="text-muted-foreground tabular-nums ml-auto">{b !== null ? b.toFixed(1) : "—"}</span>
                    <span className="text-muted-foreground">last week</span>
                    <span className={cn("w-4 text-center font-semibold", arrow === "↑" ? "text-primary" : arrow === "↓" ? "text-accent" : "text-muted-foreground")}>{arrow}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* ——— Insights ——— */}
      <section className="mt-10">
        <SectionHead kicker="Honest readings" title="What the record says" />
        {data.insights.length === 0 ? (
          <EmptyState icon={Compass} title="All quiet" body="Nothing needs attention right now — keep the record going and the readings will sharpen." compact />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {data.insights.map((ins) => {
              const st = INSIGHT_STYLE[ins.kind];
              return (
                <div key={ins.title} className={cn("rounded-xl border p-5 animate-rise", st.ring)}>
                  <div className="flex items-center gap-2 mb-2">
                    <span className={cn("w-7 h-7 rounded-full grid place-items-center", st.chip)}>
                      <st.icon size={14} />
                    </span>
                    <h3 className="font-display font-semibold text-[15px] leading-snug flex-1">{ins.title}</h3>
                  </div>
                  <p className="text-[13.5px] text-foreground/80 leading-relaxed">{ins.body}</p>
                  <p className="text-[11px] text-muted-foreground mt-3 pt-2.5 border-t hairline font-medium tracking-wide">
                    MEASURED: {ins.measured}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ——— Notes journal + workload ——— */}
      <div className="grid lg:grid-cols-[1.35fr_1fr] gap-8 mt-10 items-start">
        <section>
          <SectionHead kicker="Journal" title="Lines you've left behind" />
          {data.checkIns.filter((c) => c.note).length === 0 ? (
            <div className="rounded-xl border hairline border-dashed p-6 text-sm text-muted-foreground text-center">
              No notes yet. A single sentence a day becomes a surprising thing to reread in a month.
            </div>
          ) : (
            <div className="rounded-xl border hairline bg-card divide-y hairline max-h-96 overflow-y-auto grabbing-scroll">
              {[...data.checkIns].filter((c) => c.note).reverse().map((c) => (
                <div key={c.day} className="px-5 py-3.5">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">{prettyDay(c.day)}</span>
                    <span className="text-[10.5px] text-muted-foreground/70 tabular-nums ml-auto">mood {c.mood} · energy {c.energy} · load {c.load}</span>
                  </div>
                  <p className="text-[13.5px] leading-relaxed">{c.note}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHead kicker="Workload" title="The measurable side" />
          <div className="rounded-xl border hairline bg-card p-5 grid grid-cols-2 gap-y-5 gap-x-4">
            {[
              { label: "Open tasks", value: data.workload.openTasks, accent: data.workload.openTasks > 10 },
              { label: "Overdue", value: data.workload.overdue, accent: data.workload.overdue > 0 },
              { label: "Due in 7 days", value: data.workload.dueNext7 },
              { label: "Cleared this week", value: data.workload.doneThisWeek, accent: data.workload.doneThisWeek > 0 },
            ].map((s) => (
              <div key={s.label}>
                <div className={cn("font-display text-3xl font-semibold tabular-nums", s.accent ? "text-accent" : "")}>{s.value}</div>
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground mt-1">{s.label}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl border border-primary/25 bg-primary/5 p-4 flex gap-3">
            <Info size={16} className="text-primary shrink-0 mt-0.5" />
            <p className="text-[12.5px] text-muted-foreground leading-relaxed">
              These are counts straight from your Command Center. If the numbers and your check-ins disagree, trust your check-ins — and if the weight feels heavy for more than a few weeks, talk to someone you trust. That's not weakness; that's triage.
            </p>
          </div>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => go("applications")}>
            Open Command Center <ArrowRight size={13} className="ml-1.5" />
          </Button>
        </section>
      </div>
    </div>
  );
}
