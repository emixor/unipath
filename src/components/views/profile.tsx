"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, Stat, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { BadgeShelf } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Save, Flame, GraduationCap, Target, ShieldCheck } from "lucide-react";
import { GRADE_SYSTEMS, toUS4 } from "@/lib/grades";

export function ProfileView() {
  const { user, setUser, toast } = useApp();
  const [badges, setBadges] = useState<{ code: string; earnedAt: string }[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [bio, setBio] = useState("");
  const [city, setCity] = useState("");
  const [field, setField] = useState("");
  const [level, setLevel] = useState("");
  const [stage, setStage] = useState("");
  const [visibility, setVisibility] = useState<Record<string, string>>({});
  const [slots, setSlots] = useState<any[]>([]);
  const [mentor, setMentor] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    setBio(user.bio); setCity(user.city); setField(user.field); setLevel(user.targetLevel ?? ""); setStage(user.stage ?? "");
    setVisibility(user.visibility); setMentor(false);
    api<{ stats: { badges: any } }>("/api/dashboard").then((r: any) => { setBadges(r.stats.badges); setStats(r.stats); });
    api<{ user: any }>("/api/auth").then((r) => { if (r.user) { setVisibility(r.user.visibility); } });
  }, [user?.id]);

  if (!user) return <div className="py-10"><SkeletonList rows={4} /></div>;

  const gpa = user.grades?.value ? toUS4(user.grades.system ?? "pct", user.grades.value) : null;

  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ user: any }>("/api/profile", { method: "PUT", body: { bio, city, field, targetLevel: level, stage, visibility, mentor } });
      setUser(r.user); setDirty(false); toast({ title: "Profile saved", variant: "success" });
    } catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  const setVis = (k: string, v: string) => { setVisibility((vv) => ({ ...vv, [k]: v })); setDirty(true); };

  const VIS_SECTIONS = [
    { id: "education", label: "Grades & education" },
    { id: "tests", label: "Test scores" },
    { id: "goals", label: "Target countries & stage" },
    { id: "portfolio", label: "Portfolio" },
    { id: "wellbeing", label: "Wellbeing pulse (shares 7-day averages with your counselor)" },
  ];

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="You" title={user.name} lede={user.email}>
        <div className="flex flex-wrap gap-2 mt-4">
          {user.verified !== "none" && (
            <span className="inline-flex items-center gap-1.5 text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-full font-medium">
              <ShieldCheck size={12} /> {user.verified === "rep" ? "Verified university rep" : user.verified === "alumni" ? "Verified alumni" : user.verified === "counselor" ? "Verified counselor" : "University-email verified"}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-xs bg-secondary px-2.5 py-1 rounded-full"><Flame size={12} className="text-accent" /> {user.streakCount}-day streak</span>
          {gpa !== null && <span className="text-xs bg-secondary px-2.5 py-1 rounded-full">≈ {gpa.toFixed(2)} GPA</span>}
        </div>
      </PageBanner>

      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-8">
        <div className="space-y-6 min-w-0">
          <section className="rounded-xl border hairline bg-card p-5 space-y-4">
            <h3 className="font-display font-semibold">About you</h3>
            <div className="space-y-1.5">
              <Label>Bio <span className="text-muted-foreground font-normal">— what should peers & mentors know?</span></Label>
              <Textarea value={bio} onChange={(e) => { setBio(e.target.value); setDirty(true); }} rows={3} placeholder="Two honest lines beat five polished ones." />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>City</Label><Input value={city} onChange={(e) => { setCity(e.target.value); setDirty(true); }} /></div>
              <div className="space-y-1.5">
                <Label>Field</Label>
                <Input value={field} onChange={(e) => { setField(e.target.value); setDirty(true); }} />
              </div>
              <div className="space-y-1.5">
                <Label>Level</Label>
                <Select value={level} onValueChange={(v) => { setLevel(v); setDirty(true); }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="bachelor">Bachelor's</SelectItem><SelectItem value="master">Master's</SelectItem><SelectItem value="phd">PhD</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Stage</Label>
                <Select value={stage} onValueChange={(v) => { setStage(v); setDirty(true); }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="exploring">Exploring</SelectItem><SelectItem value="shortlisting">Shortlisting</SelectItem>
                    <SelectItem value="testing">Testing</SelectItem><SelectItem value="applying">Applying</SelectItem><SelectItem value="decided">Decided</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </section>

          <section className="rounded-xl border hairline bg-card p-5 space-y-4">
            <div>
              <h3 className="font-display font-semibold">Profile visibility</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Per-section control. "Public" appears in Discover People; "Connections" only to people you follow or who follow you.</p>
            </div>
            {VIS_SECTIONS.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-4 py-1.5">
                <span className="text-sm">{s.label}</span>
                <Select value={visibility[s.id] ?? "public"} onValueChange={(v) => setVis(s.id, v)}>
                  <SelectTrigger className="w-[150px] h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="public">Public</SelectItem>
                    <SelectItem value="connections">Connections only</SelectItem>
                    <SelectItem value="private">Private</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ))}
            <div className="flex items-center justify-between gap-4 pt-2 border-t hairline">
              <div>
                <div className="text-sm font-medium">Offer mentorship</div>
                <div className="text-xs text-muted-foreground">Verified students & alumni only — appear in the Mentors tab with your slots.</div>
              </div>
              <Select value={mentor ? "yes" : "no"} onValueChange={(v) => { setMentor(v === "yes"); setDirty(true); }}>
                <SelectTrigger className="w-[100px] h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="no">Off</SelectItem><SelectItem value="yes">On</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="flex justify-end">
              <Button size="sm" onClick={save} disabled={!dirty || busy}><Save size={13} className="mr-1.5" /> {busy ? "Saving…" : "Save profile"}</Button>
            </div>
          </section>
        </div>

        <div className="space-y-6 min-w-0">
          <section className="rounded-xl border hairline bg-card p-5">
            <h3 className="font-display font-semibold mb-4">Journey in numbers</h3>
            {stats ? (
              <div className="grid grid-cols-3 gap-5">
                <Stat value={stats.applications} label="Apps" />
                <Stat value={stats.submitted} label="Sent" />
                <Stat value={stats.offers} label="Offers" accent />
                <Stat value={stats.portfolioCount} label="Portfolio" />
                <Stat value={stats.connections} label="Connections" />
                <Stat value={stats.streak} label="Streak" />
              </div>
            ) : <SkeletonList rows={2} />}
          </section>

          <section className="rounded-xl border hairline bg-card p-5">
            <h3 className="font-display font-semibold mb-3">Education & tests on file</h3>
            <div className="space-y-2.5 text-sm">
              {user.grades?.value ? (
                <div className="flex items-start gap-2.5"><GraduationCap size={15} className="text-primary mt-0.5" />
                  <div>{GRADE_SYSTEMS[user.grades.system as keyof typeof GRADE_SYSTEMS]?.label ?? user.grades.system}: <strong>{user.grades.value}</strong> <span className="text-muted-foreground">≈ {gpa?.toFixed(2)} GPA</span></div>
                </div>
              ) : <div className="text-muted-foreground text-[13px]">No grades on file — run onboarding again from Settings to add them.</div>}
              {user.tests.map((t: any, i: number) => (
                <div key={i} className="flex items-start gap-2.5"><Target size={15} className="text-primary mt-0.5" />
                  <div>{t.exam}: <strong>{t.score}{t.max ? `/${t.max}` : ""}</strong> {t.date && <span className="text-muted-foreground">· {fmtDate(t.date)}</span>}</div>
                </div>
              ))}
              {user.examTimeline?.length > 0 && (
                <div className="text-[12px] text-muted-foreground border-t hairline pt-2.5">Planned: {user.examTimeline.map((e: any) => `${e.exam} (${e.date || "date TBD"})`).join(" · ")}</div>
              )}
            </div>
          </section>

          <section className="rounded-xl border hairline bg-card p-5">
            <h3 className="font-display font-semibold mb-3.5">Badges</h3>
            <BadgeShelf earned={badges} />
            <p className="text-[11px] text-muted-foreground mt-3">Earned by doing, never by paying. No public leaderboards — your progress is your own.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
