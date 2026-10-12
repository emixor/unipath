"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate, timeAgo } from "@/lib/api";
import { BadgeShelf } from "@/components/app-shell";
import { SectionHead, Stat, HueAvatar, SkeletonList, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { classifyList, balanceSummary, LIST_BALANCE_DISCLAIMER, type BalanceItem, type BalanceSummary } from "@/lib/list-balance";
import { toUS4 } from "@/lib/grades";
import type { View } from "@/lib/types";
import { CalendarDays, ArrowRight, Flame, CheckCircle2, Circle, AlertTriangle, Sparkles, Route, Globe2, Handshake, Users, HeartPulse, Sun, BatteryCharging, Layers, UserCheck, Radar, ShieldCheck, Clock, CheckSquare, FileLock, UserRound } from "lucide-react";

type RadarEntry = { applicationId: string; university: string; program: string; deadline: string; daysLeft: number; stage: string };
type ReadinessSummary = { applicationId: string; university: string; universityId: string; program: string; status: string; deadline: string | null; counts: { ok: number; note: number; gap: number; unknown: number }; verdict: string; topActions: string[]; provenance: { source: string; verifiedAt: string | null; stale: boolean; staleDays: number | null } };
type NextActionT = { kind: "deadline" | "task" | "document" | "profile"; title: string; detail: string; score: number; reason: string; ref: string; due?: string | null };
type BalanceUniRow = { id: string; slug: string; name: string; acceptanceRate?: number | null; avgGpa?: number | null; avgSat?: number | null };

const KIND_ICON: Record<NextActionT["kind"], typeof Clock> = { deadline: Clock, task: CheckSquare, document: FileLock, profile: UserRound };

type Dash = {
  stats: { applications: number; submitted: number; offers: number; portfolioCount: number; docsCount: number; storiesCount: number; connections: number; streak: number; badges: { code: string; earnedAt: string }[] };
  urgent: { id: string; name: string; program: string; deadline: string; days: number }[];
  deadlineAlert: { count: number; window: number; order: { name: string; deadline: string }[] } | null;
  offerNudge: { university: string; decideBy: string | null } | null;
  pact: { id: string; goal: string; days: string[]; other: { id: string; name: string; avatarHue: number }; checkedInToday: boolean; myCheckIns: string[]; theirCheckIns: string[]; otherRestToday?: boolean } | null;
  tasks: { open: { id: string; title: string; due: string | null; done: boolean; estimateMins: number; assignedBy?: string }[]; overdue: number; today: number; totalOpen: number };
  roadmap: { title: string; quarters: { q: string; label: string; items: { id: string; label: string; done: boolean; tag: string }[] }[]; targetDate: string; goal: string } | null;
  events: { id: string; title: string; startAt: string; kind: string; mode: string; host: { name: string; avatarHue: number }; joined: boolean }[];
  feed: { id: string; content: string; createdAt: string; isStory: boolean; likeCount: number; commentCount: number; author: { id: string; name: string; avatarHue: number; verified: string; role: string; country: string }; anonymous: boolean }[];
  activity: { day: string; points: number }[];
  radar: RadarEntry[];
  wellbeing: { today: { mood: number; energy: number; load: number; note: string } | null; last4: { day: string; mood: number; energy: number; load: number }[]; nudge: { days: number } | null };
  roster: { students: number; deadlinesSoon: number; flagged: number; notes: number; next: { name: string; university: string; days: number }[]; readiness?: { steady: number; unknowns: number; attention: number; undated: number } } | null;
};

export function DashboardView() {
  const { user, go, toast } = useApp();
  const [d, setD] = useState<Dash | null>(null);
  const [tasks, setTasks] = useState<Dash["tasks"]["open"]>([]);
  const [readiness, setReadiness] = useState<ReadinessSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [nextAction, setNextAction] = useState<{ action: NextActionT | null; note?: string } | null>(null);
  const [nextActionOk, setNextActionOk] = useState(true); // fetch error → the card hides entirely
  const [balance, setBalance] = useState<{ items: BalanceItem[]; summary: BalanceSummary } | null>(null);
  const [balanceOk, setBalanceOk] = useState(true); // fetch error → the card hides entirely

  const load = () => api<Dash>("/api/dashboard").then((r) => { setD(r); setTasks(r.tasks.open); }).finally(() => setLoading(false));
  useEffect(() => {
    load();
    api<{ summaries: ReadinessSummary[] }>("/api/readiness").then((r) => setReadiness(r.summaries)).catch(() => setReadiness([]));
    // Next-best action (Feature D). An API failure must never put an error box
    // on the dashboard — the card just stays out of the way.
    api<{ action: NextActionT | null; note?: string }>("/api/next-action")
      .then((r) => setNextAction({ action: r.action ?? null, note: r.note }))
      .catch(() => setNextActionOk(false));
  }, []);

  // List balance: /api/applications carries no admit figures, so they are
  // joined client-side from the Atlas list (by slug). Grades → US 4.0 via the
  // shared conversion table; SAT read from the profile's test record. Re-runs
  // when the user object changes (profile edits update grades/tests).
  useEffect(() => {
    if (!user) return;
    let alive = true;
    Promise.all([
      api<{ applications: { id: string; university: { name: string; slug: string } }[] }>("/api/applications"),
      api<{ universities: BalanceUniRow[] }>("/api/universities"),
    ])
      .then(([a, u]) => {
        if (!alive) return;
        const bySlug = new Map(u.universities.map((x) => [x.slug, x]));
        const g = user.grades;
        const gpa4 = g?.system && typeof g?.value === "number" ? toUS4(g.system, g.value) : null;
        const sat = user.tests?.find((t) => t.exam === "SAT")?.score ?? null;
        const unis = a.applications.map((app) => {
          const rec = bySlug.get(app.university.slug);
          return {
            id: rec?.id ?? app.id,
            name: app.university.name,
            slug: app.university.slug,
            acceptanceRate: rec?.acceptanceRate ?? null,
            avgGpa: rec?.avgGpa ?? null,
            avgSat: rec?.avgSat ?? null,
          };
        });
        const items = classifyList(unis, { gpa4, sat });
        setBalance({ items, summary: balanceSummary(items) });
      })
      .catch(() => { if (alive) setBalanceOk(false); });
    return () => { alive = false; };
  }, [user]);

  const toggleTask = async (id: string, done: boolean) => {
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, done } : t)));
    try {
      await api("/api/tasks", { method: "PATCH", body: { id, done } });
      if (done) { toast({ title: "Task cleared", variant: "success" }); setTimeout(load, 400); }
    } catch { setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, done: !done } : t))); }
  };

  if (loading || !d || !user) {
    return (
      <div className="py-8 space-y-6 animate-fadein">
        <div className="h-24 rounded-xl bg-secondary/60 animate-pulse-soft" />
        <SkeletonList rows={5} />
      </div>
    );
  }

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = user.name.split(" ")[0];
  const isCounselor = user.role === "counselor" || user.role === "admin";
  const stageLine = isCounselor
    ? "Your caseload is live below — deadlines, flags and everything in between."
    : { exploring: "You're in the exploring phase — the Atlas is your friend.", shortlisting: "Shortlisting phase — compare side-by-side before you commit.", testing: "Testing season — protect practice time like deadlines.", applying: "Application season — the Command Center has your back.", decided: "Decision season — weigh offers on what actually matters." }[user.stage ?? ""] ?? "Let's move your journey forward.";
  const na = nextAction?.action ?? null;
  const NextIcon = na ? KIND_ICON[na.kind] : CheckCircle2;

  return (
    <div className="py-8 space-y-10 animate-fadein">
      {/* ——— Editorial greeting ——— */}
      <section className="relative border-b hairline pb-7">
        <div className="absolute inset-0 texture-grid pointer-events-none" aria-hidden="true" />
        <div className="relative">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-accent font-semibold mb-2.5">
            <Flame size={12} /> {d.stats.streak > 0 ? `${d.stats.streak}-day streak` : "start your streak today"}
          </div>
          <h1 className="font-display text-3xl md:text-4xl font-semibold leading-[1.1] max-w-2xl">
            {greeting}, {firstName}. <span className="text-muted-foreground/70 font-normal italic">{stageLine}</span>
          </h1>
          <div className="flex gap-8 md:gap-12 mt-6 flex-wrap">
            {isCounselor ? (
              <>
                <Stat value={d.roster?.students ?? 0} label="Students" />
                <Stat value={d.roster?.deadlinesSoon ?? 0} label="Deadlines ≤ 14 d" accent={(d.roster?.deadlinesSoon ?? 0) > 0} />
                <Stat value={d.roster?.flagged ?? 0} label="Flagged" accent={(d.roster?.flagged ?? 0) > 0} />
                <Stat value={d.roster?.notes ?? 0} label="Session notes" />
                <Stat value={d.stats.connections} label="Connections" />
              </>
            ) : (
              <>
                <Stat value={d.stats.applications} label="Applications" />
                <Stat value={d.stats.submitted} label="Submitted" />
                <Stat value={d.stats.offers} label="Offers" accent={d.stats.offers > 0} />
                <Stat value={d.stats.portfolioCount} label="Portfolio entries" />
                <Stat value={d.stats.connections} label="Connections" />
              </>
            )}
          </div>
        </div>
      </section>

      {/* ——— Do this next (next-best action) ——— */}
      {nextActionOk && (
        <section aria-label="Do this next" className="rounded-xl border hairline bg-card p-5 animate-rise">
          {!nextAction ? (
            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="w-9 h-9 rounded-full bg-secondary/70 animate-pulse-soft shrink-0" />
              <span className="flex-1 space-y-2">
                <span className="block h-3.5 w-1/3 rounded bg-secondary/70 animate-pulse-soft" />
                <span className="block h-3 w-3/5 rounded bg-secondary/70 animate-pulse-soft" />
              </span>
            </div>
          ) : na ? (
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-full bg-accent/10 text-accent grid place-items-center shrink-0 mt-0.5" aria-hidden="true"><NextIcon size={17} /></span>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground font-semibold mb-1">Do this next</div>
                <h2 className="font-display font-semibold text-lg leading-snug">{na.title}</h2>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{na.detail}</p>
                <p className="text-[12.5px] text-muted-foreground mt-2.5 leading-relaxed">
                  <span className="inline-flex items-center rounded-full bg-secondary/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide mr-2 align-middle" aria-hidden="true">Why</span>
                  {na.reason}
                </p>
                <Button size="sm" className="mt-3.5" onClick={() => go(na.ref as View)}>Take me there <ArrowRight size={13} className="ml-1" /></Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-full bg-primary/10 text-primary grid place-items-center shrink-0 mt-0.5" aria-hidden="true"><NextIcon size={17} /></span>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground font-semibold mb-1">Do this next</div>
                <h2 className="font-display font-semibold text-lg">You're on top of it</h2>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{nextAction.note || "Nothing is overdue and nothing blocks your path."}</p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ——— Caseload pulse (counselor roles) ——— */}
      {d.roster && (
        <section className="rounded-xl border border-primary/25 bg-primary/5 p-5 animate-rise">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-full bg-primary/10 text-primary grid place-items-center shrink-0 mt-0.5" aria-hidden="true"><Users size={17} /></span>
            <div className="flex-1 min-w-0">
              <h2 className="font-display font-semibold text-lg">Caseload pulse — {d.roster.students} student{d.roster.students === 1 ? "" : "s"} on your desk</h2>
              {d.roster.next.length > 0 ? (
                <ol className="list-decimal ml-5 mt-2 space-y-1 text-sm">
                  {d.roster.next.map((n, i) => (
                    <li key={i}>
                      <b>{n.name}</b> — {n.university}, deadline in <b className="tabular-nums">{n.days} day{n.days === 1 ? "" : "s"}</b>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm mt-1">No deadlines in the next three weeks. A good window for the conversations you've been postponing.</p>
              )}
              {d.roster.readiness && (
                <p className="text-[12.5px] text-muted-foreground mt-2.5 leading-relaxed">
                  Readiness on next-dated applications: <b className="text-primary">{d.roster.readiness.steady} steady</b> · {d.roster.readiness.unknowns} with unknowns · <b className={d.roster.readiness.attention > 0 ? "text-accent" : "font-normal"}>{d.roster.readiness.attention} with gaps</b>
                  {d.roster.readiness.undated > 0 && <> · {d.roster.readiness.undated} with nothing dated</>}. Full breakdown on the desk.
                </p>
              )}
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => go("roster")}>Open Counselor Desk <ArrowRight size={13} className="ml-1" /></Button>
            </div>
          </div>
        </section>
      )}

      {/* ——— Deadline intelligence ——— */}
      {d.deadlineAlert && (
        <section className="rounded-xl border border-accent/40 bg-accent/5 p-5 animate-rise">
          <div className="flex items-start gap-3">
            <AlertTriangle size={19} className="text-accent mt-0.5 shrink-0" />
            <div>
              <h2 className="font-display font-semibold text-lg">{d.deadlineAlert.count} deadlines in the next {d.deadlineAlert.window} days — here's the order that matters</h2>
              <ol className="mt-3 divide-y hairline">
                {d.deadlineAlert.order.map((o, i) => (
                  <li key={o.name} className="flex items-baseline gap-3 py-2">
                    <span className="font-display text-xl font-semibold text-accent/90 leading-none tabular-nums w-6 text-right">{i + 1}</span>
                    <div className="min-w-0">
                      <span className="font-medium text-sm">{o.name}</span>
                      <span className="text-muted-foreground text-xs"> — {fmtDate(o.deadline)} · rank by reversibility, batch the essays</span>
                    </div>
                  </li>
                ))}
              </ol>
              <Button size="sm" variant="outline" className="mt-3.5" onClick={() => go("applications")}>Open Command Center <ArrowRight size={13} className="ml-1" /></Button>
            </div>
          </div>
        </section>
      )}

      {/* ——— Decision desk nudge ——— */}
      {d.offerNudge && (
        <section className="rounded-xl border border-primary/40 bg-primary/5 p-5 animate-rise">
          <div className="flex items-start gap-3">
            <Handshake size={19} className="text-primary mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <h2 className="font-display font-semibold text-lg">An offer from {d.offerNudge.university} is waiting on your decision{d.offerNudge.decideBy ? ` — by ${fmtDate(d.offerNudge.decideBy)}` : ""}</h2>
              <p className="text-sm text-muted-foreground mt-1">Put it next to the others on the Decision Desk — net costs, renewable money, and the funds you'd show a consulate, all in one table.</p>
              <Button size="sm" variant="outline" className="mt-3.5" onClick={() => go("offers")}>Open Decision Desk <ArrowRight size={13} className="ml-1" /></Button>
            </div>
          </div>
        </section>
      )}

      {/* ——— Readiness radar ——— */}
      {readiness && readiness.length > 0 && (() => {
        const watch = readiness.filter((s) => !["submitted", "decision"].includes(s.status));
        if (watch.length === 0) return null;
        return (
          <section className="animate-rise">
            <SectionHead
              kicker="Readiness radar"
              title="Where every application actually stands"
              action={<Button variant="ghost" size="sm" onClick={() => go("applications")}>Command Center <ArrowRight size={13} /></Button>}
            />
            <p className="text-[13px] text-muted-foreground -mt-2 mb-4 max-w-2xl">
              Deterministic checks against what the Atlas has on file — never a prediction. <b className="font-medium">Gaps</b> are yours to close, <b className="font-medium">unknowns</b> are honest "we can't tell yet".
            </p>
            <div className="grid md:grid-cols-2 gap-3">
              {watch.slice(0, 4).map((s) => (
                <div key={s.applicationId} className="readiness-card rounded-xl border hairline bg-card p-4 hover:bg-secondary/30 transition-colors cursor-pointer group min-w-0" onClick={() => go("applications")}>
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm truncate group-hover:underline underline-offset-2">{s.university}</div>
                      <div className="text-xs text-muted-foreground truncate">{s.program}{s.deadline ? ` · due ${fmtDate(s.deadline)}` : " · no deadline set"}</div>
                    </div>
                    <div className="flex gap-1 shrink-0" aria-label={`${s.counts.gap} gaps, ${s.counts.unknown} unknown`}>
                      {s.counts.gap > 0 && <span className="readiness-pill readiness-gap">{s.counts.gap} gap{s.counts.gap === 1 ? "" : "s"}</span>}
                      {s.counts.unknown > 0 && <span className="readiness-pill readiness-unknown">{s.counts.unknown} ?</span>}
                      {s.counts.gap === 0 && s.counts.unknown === 0 && <span className="readiness-pill readiness-ok"><ShieldCheck size={10} className="mr-0.5" /> clear</span>}
                    </div>
                  </div>
                  {s.topActions.length > 0 && (
                    <ul className="mt-2.5 space-y-1">
                      {s.topActions.map((a, i) => (
                        <li key={i} className="text-xs text-muted-foreground flex gap-1.5 leading-relaxed"><span className="text-accent shrink-0" aria-hidden="true">→</span><span className="min-w-0 flex-1 break-words">{a}</span></li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })()}

      {/* ——— Study pact card ——— */}
      {d.pact && (() => {
        const dayLetters = ["M", "T", "W", "T", "F", "S", "S"];
        const today = new Date().toISOString().slice(0, 10);
        const dots = (filled: string[], label: string) => (
          <div className="flex items-center gap-2">
            <span className="text-[10.5px] text-muted-foreground w-14 shrink-0 truncate">{label}</span>
            <div className="flex gap-1">
              {d.pact!.days.map((day, i) => {
                const on = filled.includes(day);
                return (
                  <span key={day} aria-hidden="true"
                    className={`w-3.5 h-3.5 rounded-full border inline-flex items-center justify-center text-[7px] font-semibold
                      ${on ? "bg-primary border-primary text-primary-foreground" : "hairline bg-secondary/40 text-muted-foreground/50"}
                      ${day === today && !on ? "ring-2 ring-accent/50 border-accent/60" : ""}`}>
                    {on ? "✓" : dayLetters[i]}
                  </span>
                );
              })}
            </div>
            <span className="text-[10.5px] text-muted-foreground tabular-nums ml-auto">{filled.length}/7</span>
          </div>
        );
        return (
          <section className="rounded-xl border hairline bg-card p-5 animate-rise">
            <div className="flex items-start gap-3">
              <HueAvatar name={d.pact.other.name} hue={d.pact.other.avatarHue} size={38} />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display font-semibold text-lg">Study pact</h2>
                  <span className="text-[11px] text-muted-foreground">with {d.pact.other.name}</span>
                </div>
                <p className="text-sm mt-1 mb-3">"{d.pact.goal}"</p>
                {d.pact.otherRestToday && (
                  <div role="status" className="rest-banner rounded-lg border border-primary/30 bg-primary/6 px-3.5 py-2.5 text-[12.5px] leading-relaxed mb-3">
                    <Sun size={13} className="inline text-primary mr-1.5 -mt-0.5" aria-hidden="true" />
                    <b>{d.pact.other.name.split(" ")[0]} is resting today.</b> Hold the space — rest is chosen, not missed. Showing up anyway is still allowed; it just clears the dot.
                  </div>
                )}
                <div className="space-y-1.5 rounded-lg border hairline bg-secondary/25 p-3 max-w-sm">
                  {dots(d.pact.myCheckIns, "You")}
                  {dots(d.pact.theirCheckIns, d.pact.other.name.split(" ")[0])}
                </div>
                <div className="flex items-center gap-2 mt-3">
                  {d.pact.checkedInToday ? (
                    <span className="text-xs text-primary font-medium inline-flex items-center gap-1.5"><CheckCircle2 size={14} /> Today's dot is in — see you tomorrow.</span>
                  ) : (
                    <Button size="sm" onClick={() => go("people")}>Check in today <ArrowRight size={13} className="ml-1" /></Button>
                  )}
                  <span className="text-[11px] text-muted-foreground ml-auto inline-flex items-center gap-1"><Users size={11} /> managed in People → Study pacts</span>
                </div>
              </div>
            </div>
          </section>
        );
      })()}

      {/* ——— Wellbeing strip ——— */}
      {(() => {
        const wb = d.wellbeing;
        if (!wb) return null;
        const scaleWords = { mood: ["Heavy", "Low", "Okay", "Good", "Bright"], energy: ["Drained", "Low", "Steady", "Charged", "Wired"], load: ["Quiet", "Light", "Manageable", "Heavy", "Buried"] };
        const rows: { key: "mood" | "energy" | "load"; label: string; icon: any }[] = [
          { key: "mood", label: "Mood", icon: Sun }, { key: "energy", label: "Energy", icon: BatteryCharging }, { key: "load", label: "Load", icon: Layers },
        ];
        return (
          <section className="rounded-xl border hairline bg-card p-5 animate-rise">
            <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
              <HeartPulse size={20} className="text-accent mt-1 shrink-0" />
              <div className="flex-1 min-w-[260px]">
                {wb.today ? (
                  <>
                    <h2 className="font-display font-semibold text-lg">Checked in today — {scaleWords.mood[wb.today.mood - 1].toLowerCase()} mood, {scaleWords.energy[wb.today.energy - 1].toLowerCase()} energy</h2>
                    {wb.today.note && <p className="text-[13px] text-muted-foreground mt-1 italic leading-relaxed">“{wb.today.note}”</p>}
                    <div className="flex gap-4 mt-2.5">
                      {rows.map((r) => (
                        <span key={r.key} className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground" title={`${r.label}: ${wb.today![r.key]}/5`}>
                          <r.icon size={11} /> {r.label}
                          <span className="flex gap-0.5" aria-hidden="true">
                            {[1, 2, 3, 4, 5].map((v) => (
                              <span key={v} className={`w-1.5 h-1.5 rounded-full ${v <= wb.today![r.key] ? "bg-primary" : "bg-secondary"}`} />
                            ))}
                          </span>
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <h2 className="font-display font-semibold text-lg">{wb.nudge ? `${wb.nudge.days} days since your last check-in` : "How is today treating you?"}</h2>
                    <p className="text-sm text-muted-foreground mt-1">Twenty seconds in the Wellbeing hub: mood, energy, load. No streak pressure — just an honest map of your own pace.</p>
                  </>
                )}
              </div>
              <Button size="sm" variant={wb.today ? "outline" : "default"} onClick={() => go("wellbeing")}>
                {wb.today ? "Open Wellbeing hub" : "Check in"} <ArrowRight size={13} className="ml-1" />
              </Button>
            </div>
          </section>
        );
      })()}

      <div className="grid lg:grid-cols-[1.5fr_1fr] gap-8">
        <div className="space-y-10 min-w-0">
          {/* ——— Deadlines ——— */}
          <section>
            <SectionHead kicker="Command Center" title="Next deadlines" action={<Button variant="ghost" size="sm" onClick={() => go("applications")}>All applications <ArrowRight size={13} /></Button>} />
            {d.urgent.length === 0 ? (
              <div className="rounded-xl border hairline border-dashed p-6 text-sm text-muted-foreground text-center">
                No deadlines tracked yet. Shortlist a university in the <button onClick={() => go("atlas")} className="underline underline-offset-2 text-primary">Atlas</button> to begin.
              </div>
            ) : (
              <div className="space-y-2.5">
                {d.urgent.map((a) => (
                  <div key={a.id} className="flex items-center gap-4 rounded-xl border hairline bg-card px-4 py-3.5 hover:bg-secondary/40 transition-colors">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm truncate">{a.name}</div>
                      <div className="text-xs text-muted-foreground">{a.program} · {fmtDate(a.deadline)}</div>
                    </div>
                    <DeadlineChip days={a.days} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ——— List balance ——— */}
          {balanceOk && (
            <section aria-label="List balance">
              <SectionHead kicker="Atlas" title="Is your list balanced?" />
              {!balance ? (
                <div className="rounded-xl border hairline bg-card p-4" aria-hidden="true">
                  <div className="h-2.5 w-full rounded-full bg-secondary/70 animate-pulse-soft" />
                  <div className="h-3 w-2/3 rounded bg-secondary/70 animate-pulse-soft mt-3" />
                  <div className="h-3 w-4/5 rounded bg-secondary/70 animate-pulse-soft mt-2" />
                </div>
              ) : (() => {
                const s = balance.summary;
                const segs: { key: string; label: string; count: number; cls: string; hatch?: boolean }[] = [
                  { key: "reach", label: "Reach", count: s.reach, cls: "bg-accent" },
                  { key: "target", label: "Target", count: s.target, cls: "bg-primary" },
                  { key: "likely", label: "Likely", count: s.likely, cls: "bg-emerald-700" },
                  { key: "unknown", label: "Ungauged", count: s.unknown, cls: "bg-muted-foreground/40", hatch: true },
                ];
                return (
                  <div className="rounded-xl border hairline bg-card p-4">
                    {s.total > 0 && (
                      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-secondary/60" role="img"
                        aria-label={`List balance: ${s.reach} reach, ${s.target} target, ${s.likely} likely, ${s.unknown} ungauged — ${s.total} schools`}>
                        {segs.filter((g) => g.count > 0).map((g) => (
                          <div key={g.key} className={`h-full ${g.cls}`}
                            style={{ flexGrow: g.count, flexBasis: 0, ...(g.hatch ? { backgroundImage: "repeating-linear-gradient(45deg, rgba(0,0,0,0.14) 0 2px, transparent 2px 5px)" } : {}) }} />
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
                      {segs.map((g) => (
                        <span key={g.key} className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className={`w-2 h-2 rounded-full ${g.cls}`} aria-hidden="true" /> {g.label} <b className="tabular-nums text-foreground/80">{g.count}</b>
                        </span>
                      ))}
                    </div>
                    <p className="font-medium text-sm mt-3">{s.sentence}</p>
                    {s.advice && <p className="text-[13px] leading-relaxed mt-2.5 border-l-2 border-accent pl-3 text-foreground/85">{s.advice}</p>}
                    <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">{LIST_BALANCE_DISCLAIMER}</p>
                    <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => go("shortlist")}>Open shortlist <ArrowRight size={13} /></Button>
                  </div>
                );
              })()}
            </section>
          )}

          {/* ——— Tasks ——— */}
          <section>
            <SectionHead kicker="Today" title={d.tasks.overdue > 0 ? `Tasks — ${d.tasks.overdue} overdue` : "Tasks"} action={<Button variant="ghost" size="sm" onClick={() => go("applications")}>All tasks <ArrowRight size={13} /></Button>} />
            <div className="rounded-xl border hairline bg-card divide-y hairline">
              {tasks.length === 0 ? (
                <div className="px-5 py-8 text-sm text-muted-foreground text-center">Nothing open. Small wins: add one task you're avoiding.</div>
              ) : tasks.map((t) => (
                <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                  <button onClick={() => toggleTask(t.id, !t.done)} aria-label={t.done ? "Mark undone" : "Mark done"} className="shrink-0">
                    {t.done ? <CheckCircle2 size={17} className="text-primary" /> : <Circle size={17} className="text-muted-foreground hover:text-primary transition-colors" />}
                  </button>
                  <span className={`text-sm flex-1 ${t.done ? "line-through text-muted-foreground" : ""}`}>{t.title}</span>
                  {t.assignedBy && (
                    <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-accent bg-accent/10 rounded-full px-1.5 py-0.5 shrink-0" title={`Assigned by ${t.assignedBy} — your call when it's done`}>
                      <UserCheck size={10} aria-hidden="true" /> {t.assignedBy.split(" ")[0]}
                    </span>
                  )}
                  {t.due && <DeadlineChip days={Math.ceil((new Date(t.due).getTime() - Date.now()) / 86400000)} />}
                  {t.estimateMins > 0 && <span className="text-[11px] text-muted-foreground hidden sm:inline">{t.estimateMins}m</span>}
                </div>
              ))}
            </div>
          </section>

          {/* ——— Roadmap preview ——— */}
          <section>
            <SectionHead kicker="Roadmap" title={d.roadmap?.title ?? "Your quarterly road"} action={<Button variant="ghost" size="sm" onClick={() => go("roadmap")}>Open <ArrowRight size={13} /></Button>} />
            {d.roadmap ? (() => {
              const rm = d.roadmap!;
              const all = rm.quarters.flatMap((q) => q.items);
              const overall = all.length > 0 ? Math.round((all.filter((i) => i.done).length / all.length) * 100) : null;
              return (
                <>
                  {overall !== null && (
                    <div className="flex items-center gap-3 mb-4" aria-label={`Journey progress: ${overall} percent`}>
                      <span className="text-[12.5px] text-muted-foreground whitespace-nowrap shrink-0">Journey progress: <b className="text-foreground tabular-nums">{overall}%</b></span>
                      <div className="h-1.5 flex-1 min-w-[80px] rounded-full bg-secondary overflow-hidden">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${overall}%` }} />
                      </div>
                    </div>
                  )}
                  <div className="grid sm:grid-cols-2 gap-3">
                    {rm.quarters.slice(0, 4).map((q) => {
                      const done = q.items.filter((i) => i.done).length;
                      const total = q.items.length;
                      const qpct = total > 0 ? Math.round((done / total) * 100) : 0;
                      return (
                        <div key={q.q} className="rounded-xl border hairline bg-card p-4">
                          <div className="flex items-baseline justify-between mb-2.5">
                            <div>
                              <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">{q.q}</span>
                              <div className="font-display font-semibold text-[15px]">{q.label}</div>
                            </div>
                            <span className={`text-xs font-medium ${done === q.items.length ? "text-primary" : "text-muted-foreground"}`}>{done}/{q.items.length}</span>
                          </div>
                          <ul className="space-y-1 text-xs">
                            {q.items.slice(0, 3).map((i) => (
                              <li key={i.id} className={`flex items-center gap-1.5 ${i.done ? "text-muted-foreground line-through" : ""}`}>
                                <span className={`w-1 h-1 rounded-full ${i.done ? "bg-primary" : "bg-accent"}`} /> {i.label}
                              </li>
                            ))}
                          </ul>
                          {total > 0 && (
                            <div className="flex items-center gap-2 mt-3">
                              <div className="h-1.5 flex-1 rounded-full bg-secondary overflow-hidden">
                                <div className="h-full rounded-full bg-primary" style={{ width: `${qpct}%` }} />
                              </div>
                              <span className="text-[10.5px] tabular-nums text-muted-foreground">{qpct}%</span>
                              <span className="sr-only">{done} of {total} items done in {q.label}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })() : (
              <div className="rounded-xl border hairline border-dashed p-6 text-center">
                <Route size={20} className="mx-auto mb-2 text-muted-foreground" />
                <p className="text-sm text-muted-foreground mb-3">No roadmap yet — generate one from your goals in seconds.</p>
                <Button size="sm" variant="outline" onClick={() => go("roadmap")}>Generate my roadmap</Button>
              </div>
            )}
          </section>
        </div>

        {/* ——— Right rail ——— */}
        <div className="space-y-10 min-w-0">
          <section>
            <SectionHead kicker="Community" title="From the feed" action={<Button variant="ghost" size="sm" onClick={() => go("community")}>Open <ArrowRight size={13} /></Button>} />
            <div className="space-y-3">
              {d.feed.slice(0, 4).map((p) => (
                <div key={p.id} className="rounded-xl border hairline bg-card p-4 hover:bg-secondary/30 transition-colors cursor-pointer" onClick={() => go("community")}>
                  <div className="flex items-center gap-2.5 mb-2">
                    <HueAvatar name={p.author.name} hue={p.author.avatarHue} size={26} verified={p.author.verified} />
                    <span className="text-xs font-medium">{p.author.name}</span>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{p.author.role}</span>
                    {p.isStory && <span className="text-[10px] bg-accent/10 text-accent px-1.5 py-0.5 rounded-full font-semibold uppercase tracking-wide">Story</span>}
                  </div>
                  <p className="text-[13px] leading-relaxed line-clamp-3">{p.content}</p>
                  <div className="text-[11px] text-muted-foreground mt-2">{p.likeCount} likes · {p.commentCount} comments · {timeAgo(p.createdAt)}</div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <SectionHead kicker="People" title="Upcoming events" action={<Button variant="ghost" size="sm" onClick={() => go("events")}>All <ArrowRight size={13} /></Button>} />
            <div className="space-y-2.5">
              {d.events.map((e) => (
                <div key={e.id} className="rounded-xl border hairline bg-card px-4 py-3 hover:bg-secondary/30 transition-colors cursor-pointer" onClick={() => go("events")}>
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground uppercase tracking-wider">
                    <CalendarDays size={11} /> {fmtDate(e.startAt, true)} {e.mode === "online" ? "· online" : ""}
                  </div>
                  <div className="text-sm font-medium mt-1 leading-snug">{e.title}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">hosted by {e.host.name}{e.joined ? " · you're going" : ""}</div>
                </div>
              ))}
              {d.events.length === 0 && <div className="text-sm text-muted-foreground text-center py-6">No upcoming events. Host one!</div>}
            </div>
          </section>

          <section>
            <SectionHead kicker="Gamification" title="Badge shelf" />
            <BadgeShelf earned={d.stats.badges} />
            <div className="mt-4 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => go("atlas")}><Globe2 size={13} className="mr-1.5" /> Explore Atlas</Button>
              <Button size="sm" variant="outline" onClick={() => go("counselor")}><Sparkles size={13} className="mr-1.5" /> Run audit</Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
