"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Users, Search, MessageCircle, UserPlus, Check, Compass, HandHeart, Handshake, BellRing, X, CircleDashed, BedDouble, Coffee } from "lucide-react";
import { cn } from "@/lib/utils";
import { RoommatesPanel } from "@/components/views/roommates-panel";

type Person = {
  id: string; name: string; role: string; avatarHue: number; bio: string; country: string;
  city: string; field: string; verified: string; mentor: boolean; followerCount: number;
  following: boolean; similar: string[]; targetCountries: string[]; stage?: string;
};

type Pact = {
  id: string; goal: string; active: boolean; weekStart: string; days: string[];
  other: { id: string; name: string; avatarHue: number; verified: string; country: string };
  role: "initiator" | "partner";
  myCheckIns: string[]; theirCheckIns: string[];
  myRestDays?: string[]; theirRestDays?: string[];
  checkedInToday: boolean;
  restingToday?: boolean;
};

const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function WeekDots({ days, filled, rest, label, hue }: { days: string[]; filled: string[]; rest?: string[]; label: string; hue?: number }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex items-center gap-2">
      <span className="text-[10.5px] text-muted-foreground w-12 shrink-0 truncate">{label}</span>
      <div className="flex gap-1.5" aria-label={`${label}: ${filled.length} of 7 days${rest?.length ? `, ${rest.length} rest day${rest.length === 1 ? "" : "s"}` : ""}`}>
        {days.map((d, i) => {
          const on = filled.includes(d);
          const isRest = !on && !!rest?.includes(d);
          const isToday = d === today;
          return (
            <span key={d} aria-hidden="true"
              title={`${DAY_LETTERS[i]} · ${d}${isRest ? " · rest day — chosen, not missed" : ""}`}
              className={cn(
                "w-4 h-4 rounded-full border inline-flex items-center justify-center text-[8px] font-semibold transition-colors",
                on ? "bg-primary border-primary text-primary-foreground" : "hairline bg-secondary/40 text-muted-foreground/50",
                isRest && "dot-rest bg-transparent border-dashed text-accent",
                isToday && !on && !isRest && "ring-2 ring-accent/50 border-accent/60")}>
              {on ? "✓" : isRest ? "☕" : DAY_LETTERS[i]}
            </span>
          );
        })}
      </div>
      <span className="text-[10.5px] text-muted-foreground tabular-nums ml-auto">{filled.length}/7</span>
    </div>
  );
}

export function PeopleView() {
  const { user, go, toast } = useApp();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [country, setCountry] = useState("");
  const [mentorsOnly, setMentorsOnly] = useState(false);
  const [tab, setTab] = useState<"similar" | "mentors" | "pacts" | "roommates">("similar");

  // pacts state
  const [pacts, setPacts] = useState<Pact[] | null>(null);
  const [busyPact, setBusyPact] = useState<string | null>(null);
  const [pactOpen, setPactOpen] = useState<Person | null>(null);
  const [pactGoal, setPactGoal] = useState("");
  const [pactSaving, setPactSaving] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  const load = () => {
    const sp = new URLSearchParams();
    if (debounced) sp.set("q", debounced);
    if (country) sp.set("country", country);
    if (mentorsOnly) sp.set("mentors", "1");
    api<{ people: Person[]; countries: string[] }>(`/api/people?${sp}`).then((r) => { setPeople(r.people); setCountries(r.countries); });
  };
  useEffect(load, [debounced, country, mentorsOnly]);

  const loadPacts = () => api<{ pacts: Pact[] }>("/api/pacts").then((r) => setPacts(r.pacts));
  useEffect(() => { if (tab === "pacts") loadPacts(); }, [tab]);

  const follow = async (p: Person) => {
    setPeople((ps) => ps?.map((x) => (x.id === p.id ? { ...x, following: !x.following, followerCount: x.followerCount + (x.following ? -1 : 1) } : x)) ?? null);
    const r = await api<{ following: boolean; mutual: boolean }>("/api/people", { method: "POST", body: { userId: p.id } });
    if (r.following) toast({ title: `Following ${p.name}`, body: r.mutual ? "They follow you back — mutual!" : undefined, variant: "success" });
  };

  const message = async (p: Person) => { go("messages", { with: p.id }); };

  const proposePact = async () => {
    if (!pactOpen || !pactGoal.trim()) return;
    setPactSaving(true);
    try {
      await api("/api/pacts", { method: "POST", body: { partnerId: pactOpen.id, goal: pactGoal } });
      toast({ title: `Pact proposed to ${pactOpen.name}`, body: "They'll see it in notifications. Check in daily, gently.", variant: "success" });
      setPactOpen(null); setPactGoal(""); setTab("pacts");
    } catch (e: any) {
      toast({ title: "Could not propose pact", body: e.message, variant: "error" });
    } finally { setPactSaving(false); }
  };

  const pactAction = async (p: Pact, action: "checkin" | "nudge" | "close" | "rest") => {
    setBusyPact(p.id + action);
    try {
      const r = await api<{ pact?: Pact }>('/api/pacts', { method: "PATCH", body: { id: p.id, action } });
      if (r.pact) setPacts((ps) => ps?.map((x) => (x.id === p.id ? r.pact! : x)) ?? null);
      if (action === "checkin") toast({ title: "Checked in", body: "Your partner can see today's dot.", variant: "success" });
      if (action === "nudge") toast({ title: `Nudged ${p.other.name}`, body: "One per day — the gentle rule.", variant: "success" });
      if (action === "close") toast({ title: "Pact closed", body: "You can start a new one anytime." });
      if (action === "rest") toast({ title: r.pact?.restingToday ? "Rest day marked" : "Rest day cleared", body: r.pact?.restingToday ? `${p.other.name} will see a rest marker — chosen, not missed. The pact keeps running.` : "Welcome back — today's dot is yours if you want it." });
    } catch (e: any) {
      toast({ title: action === "checkin" ? "Already checked in" : "Hmm", body: e.message, variant: "default" });
      if (action === "checkin") loadPacts();
    } finally { setBusyPact(null); }
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="People" title="Discover people on similar journeys"
        lede="Matched only on attributes you chose to share: country, field, targets, exam plans. Mentors are verified students and alumni with open slots." />

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, field, city…" className="pl-9 h-10" aria-label="Search people" />
        </div>
        <Select value={country} onValueChange={setCountry}>
          <SelectTrigger className="h-10 w-[170px]"><SelectValue placeholder="Country" /></SelectTrigger>
          <SelectContent className="max-h-64">{countries.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
        </Select>
        <div className="inline-flex rounded-lg border hairline overflow-hidden h-10">
          <button onClick={() => { setTab("similar"); setMentorsOnly(false); }} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "similar" && !mentorsOnly ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><Compass size={14} /> Similar journey</button>
          <button onClick={() => { setTab("mentors"); setMentorsOnly(true); }} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${mentorsOnly ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><HandHeart size={14} /> Mentors</button>
          <button onClick={() => setTab("pacts")} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "pacts" ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><Handshake size={14} /> Study pacts</button>
          <button onClick={() => setTab("roommates")} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "roommates" ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><BedDouble size={14} /> Roommates</button>
        </div>
      </div>

      {tab === "roommates" ? (
        /* ————— Roommate finder ————— */
        <RoommatesPanel />
      ) : tab === "pacts" ? (
        /* ————— Study pacts ————— */
        pacts === null ? <SkeletonList rows={3} /> :
        pacts.length === 0 ? (
          <EmptyState icon={Handshake} title="No pacts yet"
            body="A study pact is a weekly goal shared with one person — you both check in daily, see each other's dots, and nudge (gently, once a day). Find someone on the Similar journey tab and propose one."
            action={<Button onClick={() => setTab("similar")}><Users size={14} className="mr-1.5" /> Find a pact partner</Button>} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {pacts.map((p) => (
              <article key={p.id} className={`rounded-xl border p-5 bg-card transition-shadow hover:card-shadow ${p.active ? "border-primary/30" : "hairline opacity-75"}`}>
                <div className="flex items-start gap-3 mb-4">
                  <HueAvatar name={p.other.name} hue={p.other.avatarHue} size={40} verified={p.other.verified} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display font-semibold leading-snug">{p.goal}</h3>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      with {p.other.name}{p.other.country && ` · ${p.other.country}`} · you {p.role === "initiator" ? "proposed" : "joined"}
                    </div>
                  </div>
                  <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 ${p.active ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>
                    {p.active ? "active" : "closed"}
                  </span>
                </div>
                <div className="space-y-1.5 rounded-lg border hairline bg-secondary/25 p-3">
                  <WeekDots days={p.days} filled={p.myCheckIns} rest={p.myRestDays} label="You" />
                  <WeekDots days={p.days} filled={p.theirCheckIns} rest={p.theirRestDays} label={p.other.name.split(" ")[0]} />
                </div>
                {p.active && (
                  <div className="flex items-center gap-2 mt-4">
                    {p.restingToday ? (
                      <div className="flex-1 flex items-center gap-2">
                        <span className="flex-1 inline-flex items-center gap-1.5 text-[12px] font-medium text-accent bg-accent/8 border border-dashed border-accent/40 rounded-md px-2.5 py-1.5 rest-chip">
                          <Coffee size={13} className="shrink-0" /> Resting today — the pact is fine
                        </span>
                        <Button size="sm" variant="ghost" disabled={busyPact === p.id + "rest"} onClick={() => pactAction(p, "rest")}>
                          Undo rest
                        </Button>
                      </div>
                    ) : (
                      <>
                        <Button size="sm" className="flex-1" disabled={p.checkedInToday || busyPact === p.id + "checkin"}
                          onClick={() => pactAction(p, "checkin")}>
                          {p.checkedInToday ? <><Check size={13} className="mr-1" /> Checked in today</> : <><CircleDashed size={13} className="mr-1" /> Check in today</>}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busyPact !== null || p.checkedInToday}
                          onClick={() => pactAction(p, "rest")} title="Sitting today out — tells your partner honestly, no dot owed"
                          aria-label={`Take a rest day on the pact with ${p.other.name}`}>
                          <Coffee size={13} />
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="outline" disabled={busyPact !== null} onClick={() => pactAction(p, "nudge")} aria-label={`Gently nudge ${p.other.name}`}>
                      <BellRing size={13} className="mr-1" /> Nudge
                    </Button>
                    <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busyPact !== null} onClick={() => pactAction(p, "close")} aria-label="Close pact">
                      <X size={13} />
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )
      ) : (
        /* ————— People grid ————— */
        people === null ? <SkeletonList rows={6} /> :
        people.length === 0 ? (
          <EmptyState icon={Users} title="No one matches yet" body="Try fewer filters — or invite a friend; the journey is better together." />
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {people.map((p) => (
              <article key={p.id} className="rounded-xl border hairline bg-card p-5 hover:card-shadow transition-all motion-safe:hover:-translate-y-0.5">
                <div className="flex items-start gap-3">
                  <HueAvatar name={p.name} hue={p.avatarHue} size={44} verified={p.verified} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display font-semibold leading-snug">{p.name}</h3>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{p.role}{p.field && ` · ${p.field}`}{p.country && ` · ${p.country}`}</div>
                  </div>
                  {p.mentor && <span className="text-[10px] font-semibold uppercase tracking-wide text-accent border border-accent/40 rounded-full px-2 py-0.5 shrink-0">mentor</span>}
                </div>
                {p.bio && <p className="text-[13px] text-muted-foreground leading-relaxed mt-3 line-clamp-2">{p.bio}</p>}
                {p.similar.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {p.similar.slice(0, 2).map((s) => (
                      <span key={s} className="text-[10.5px] bg-primary/8 text-primary px-1.5 py-0.5 rounded-full font-medium">✦ {s}</span>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2 mt-4 pt-3 border-t hairline">
                  <Button size="sm" variant={p.following ? "outline" : "default"} onClick={() => follow(p)} className="h-8 text-xs flex-1">
                    {p.following ? <><Check size={13} className="mr-1" /> Following</> : <><UserPlus size={13} className="mr-1" /> Follow</>}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => message(p)} className="h-8 text-xs flex-1"><MessageCircle size={13} className="mr-1" /> Message</Button>
                  {p.id !== user?.id && (
                    <Button size="sm" variant="ghost" onClick={() => { setPactOpen(p); setPactGoal(""); }} className="h-8 text-xs px-2" aria-label={`Propose a study pact with ${p.name}`}>
                      <Handshake size={14} className="text-primary" />
                    </Button>
                  )}
                  <span className="text-[11px] text-muted-foreground ml-auto">{p.followerCount}</span>
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {/* propose-pact dialog */}
      {pactOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Propose a study pact" onClick={() => setPactOpen(null)}>
          <div className="bg-card rounded-xl border hairline p-6 w-full max-w-md space-y-4 card-shadow animate-rise" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <HueAvatar name={pactOpen.name} hue={pactOpen.avatarHue} size={42} verified={pactOpen.verified} />
              <div>
                <h3 className="font-display text-lg font-semibold leading-tight">Study pact with {pactOpen.name}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">One shared weekly goal. Daily check-ins, visible dots, gentle nudges — no leaderboards, no shame.</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pact-goal">This week's pact goal</Label>
              <Textarea id="pact-goal" value={pactGoal} onChange={(e) => setPactGoal(e.target.value)} autoFocus
                placeholder="e.g. 45 focused minutes of essay work every day"
                className="min-h-[72px]" />
              <p className="text-[11px] text-muted-foreground">Make it small enough to be honest about. You can renew or change it weekly.</p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setPactOpen(null)}>Cancel</Button>
              <Button size="sm" onClick={proposePact} disabled={pactSaving || !pactGoal.trim()}>
                {pactSaving ? "Proposing…" : "Propose pact"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
