"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney } from "@/lib/api";
import { EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { RoommateProfileT, University } from "@/lib/types";
import {
  BedDouble, Check, X as XIcon, MessageCircle, Pencil, Home, ShieldCheck,
} from "lucide-react";

/**
 * Roommate finder — opt-in, explained compatibility for students heading to
 * the same campus. You write a profile; we line it up next to other people's,
 * trait by trait. No opaque scores, no matching you didn't ask for.
 */

const SLEEP = [{ v: "early", l: "Early bird" }, { v: "late", l: "Night owl" }, { v: "flexible", l: "Flexible" }];
const GUESTS = [{ v: "rarely", l: "Rarely host" }, { v: "sometimes", l: "Sometimes host" }, { v: "often", l: "Often host" }];
const NOISE = [{ v: "quiet", l: "Quiet" }, { v: "moderate", l: "Moderate" }, { v: "social", l: "Social" }];
const STUDY = [{ v: "in-room", l: "In my room" }, { v: "library", l: "Library" }, { v: "mixed", l: "Mix of both" }];
const CLEAN_WORDS = ["", "Lived-in", "Relaxed", "Balanced", "Tidy", "Spotless"];

/**
 * Intro template for a roommate hello — built ONLY from the traits you can
 * actually see (aligned rows, campus, budget gap). Editable before sending;
 * it seeds the composer, it never auto-sends.
 */
function roommateIntro(p: RoommateProfileT, myBudget: number): string {
  const aligned = (p.prefsVsMine ?? []).filter((t) => t.ok).map((t) => t.label.toLowerCase());
  const campus = p.university?.name ?? "the same campus";
  const parts: string[] = [];
  parts.push(`Hi ${p.user.name.split(" ")[0]}! I saw your housing profile — we're both heading to ${campus.split(",")[0]} (${p.intake}).`);
  if (aligned.length) {
    const list = aligned.length === 1 ? aligned[0] : aligned.length === 2 ? `${aligned[0]} and ${aligned[1]}` : `${aligned.slice(0, -1).join(", ")}, and ${aligned[aligned.length - 1]}`;
    parts.push(`We line up on ${list}, which feels like a good start.`);
  }
  const gap = Math.abs(p.budget - myBudget);
  if (gap <= 150) parts.push(`Our budgets are close (you ~${Math.round(p.budget)}, me ~${Math.round(myBudget)} a month), so a shared place might work.`);
  parts.push(`Would you be up for comparing notes on housing — dorm lottery, flat listings, or group chats worth joining? No pressure either way.`);
  return parts.join(" ");
}

type Form = {
  universityId: string; intake: string; budget: number; sleep: string;
  cleanliness: number; guests: string; smoking: boolean; noise: string; study: string; bio: string;
};

const DEFAULTS: Form = {
  universityId: "", intake: "Fall 2027", budget: 700, sleep: "flexible",
  cleanliness: 3, guests: "sometimes", smoking: false, noise: "moderate", study: "mixed", bio: "",
};

function toForm(p: RoommateProfileT): Form {
  return {
    universityId: p.universityId ?? "", intake: p.intake, budget: p.budget,
    sleep: p.prefs.sleep, cleanliness: p.prefs.cleanliness, guests: p.prefs.guests,
    smoking: p.prefs.smoking, noise: p.prefs.noise, study: p.prefs.study, bio: p.bio,
  };
}

function ProfileForm({ initial, unis, onDone, onCancel }: {
  initial: Form; unis: University[]; onDone: () => void; onCancel?: () => void;
}) {
  const { toast } = useApp();
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      await api("/api/roommates", { method: "POST", body: form });
      toast({ title: "Profile saved", body: "Only people who opt in can see it — and only what you wrote here.", variant: "success" });
      onDone();
    } catch (e: any) {
      toast({ title: "Could not save profile", body: e.message, variant: "error" });
    } finally { setSaving(false); }
  };

  return (
    <div className="border hairline rounded-xl bg-card p-5 md:p-6">
      <div className="grid md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="rm-uni">Campus you're heading to</Label>
          <Select value={form.universityId} onValueChange={(v) => set("universityId", v)}>
            <SelectTrigger id="rm-uni" className="w-full"><SelectValue placeholder="Pick a university…" /></SelectTrigger>
            <SelectContent className="max-h-64">
              {unis.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rm-intake">Intake</Label>
          <Select value={form.intake} onValueChange={(v) => set("intake", v)}>
            <SelectTrigger id="rm-intake" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {["Fall 2027", "Spring 2028", "Fall 2028"].map((i) => <SelectItem key={i} value={i}>{i}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rm-budget">Rent budget · {fmtMoney(form.budget)}/month</Label>
          <input id="rm-budget" type="range" min={200} max={2500} step={50} value={form.budget}
            onChange={(e) => set("budget", Number(e.target.value))} className="w-full accent-[hsl(var(--primary))]" />
          <p className="text-[11px] text-muted-foreground">Your share of rent. Shown as a range on your card.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rm-clean">Cleanliness · {CLEAN_WORDS[form.cleanliness]}</Label>
          <input id="rm-clean" type="range" min={1} max={5} step={1} value={form.cleanliness}
            onChange={(e) => set("cleanliness", Number(e.target.value))} className="w-full accent-[hsl(var(--primary))]" />
          <p className="text-[11px] text-muted-foreground">1 = lived-in … 5 = spotless. Matches within ±1 count as compatible.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Sleep schedule</Label>
          <Select value={form.sleep} onValueChange={(v) => set("sleep", v)}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{SLEEP.map((o) => <SelectItem key={o.v} value={o.v}>{o.l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Guests</Label>
          <Select value={form.guests} onValueChange={(v) => set("guests", v)}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{GUESTS.map((o) => <SelectItem key={o.v} value={o.v}>{o.l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Noise level</Label>
          <Select value={form.noise} onValueChange={(v) => set("noise", v)}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{NOISE.map((o) => <SelectItem key={o.v} value={o.v}>{o.l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Study spot</Label>
          <Select value={form.study} onValueChange={(v) => set("study", v)}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{STUDY.map((o) => <SelectItem key={o.v} value={o.v}>{o.l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <div className="mt-4 space-y-1.5">
        <Label htmlFor="rm-bio">A line about living with you</Label>
        <Textarea id="rm-bio" value={form.bio} onChange={(e) => set("bio", e.target.value)} rows={2} maxLength={500}
          placeholder="e.g. I cook late, clean on Sundays, and will absolutely adopt the floor plant." />
      </div>
      <label className="flex items-center gap-2 text-[13px] mt-4 cursor-pointer select-none">
        <input type="checkbox" checked={form.smoking} onChange={(e) => set("smoking", e.target.checked)}
          className="accent-[hsl(var(--primary))] w-4 h-4" />
        I smoke
      </label>
      <div className="flex items-center gap-2 mt-5">
        <Button onClick={save} disabled={saving || !form.universityId}>{saving ? "Saving…" : "Save profile"}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        {!form.universityId && <span className="text-[12px] text-muted-foreground">Pick a campus to continue</span>}
      </div>
    </div>
  );
}

function MatchCard({ p, onMessage }: { p: RoommateProfileT; onMessage: () => void }) {
  const m = p.match!;
  const allGood = m.matches === m.total;
  return (
    <article className={cn(
      "border rounded-xl bg-card p-5 transition-all hover:card-shadow motion-safe:hover:-translate-y-0.5",
      allGood ? "border-primary/35" : m.matches >= 4 ? "border-primary/20" : "hairline",
    )}>
      <div className="flex items-start gap-3 mb-3">
        <HueAvatar name={p.user.name} hue={p.user.avatarHue} size={42} verified={p.user.verified} />
        <div className="flex-1 min-w-0">
          <h3 className="font-display font-semibold leading-snug">{p.user.name}</h3>
          <div className="text-[11.5px] text-muted-foreground mt-0.5 truncate">
            {p.university?.name ?? "Campus unset"} · {p.intake}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className={cn("font-display text-lg font-semibold leading-none tabular-nums", allGood ? "text-primary" : "")}>
            {m.matches}/{m.total}
          </div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">align</div>
        </div>
      </div>
      {p.bio && <p className="text-[13px] leading-relaxed text-foreground/85 mb-3">“{p.bio}”</p>}
      <div className="space-y-1 mb-3">
        {p.prefsVsMine?.map((t) => (
          <div key={t.label} className="flex items-center gap-2 text-[12px]">
            {t.ok
              ? <Check size={13} className="text-primary shrink-0" aria-label="aligned" />
              : <XIcon size={13} className="text-muted-foreground/70 shrink-0" aria-label="differs" />}
            <span className={cn("w-24 shrink-0", !t.ok && "text-muted-foreground")}>{t.label}</span>
            <span className="text-muted-foreground">you: {t.mine}</span>
            <span className="text-muted-foreground/60">·</span>
            <span className={cn(!t.ok && "text-muted-foreground")}>them: {t.theirs}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" onClick={onMessage} title="Opens a DM with a draft intro built from your aligned preferences — you edit it before sending">
          <MessageCircle size={13} className="mr-1" /> Say hello
        </Button>
        <span className="text-[11px] text-muted-foreground ml-auto">budget ≈ {fmtMoney(p.budget)}/mo</span>
      </div>
    </article>
  );
}

export function RoommatesPanel() {
  const { user, go } = useApp();
  const [data, setData] = useState<{ mine: RoommateProfileT | null; profiles: RoommateProfileT[] } | null>(null);
  const [unis, setUnis] = useState<University[]>([]);
  const [editing, setEditing] = useState(false);

  const load = () => api<{ mine: RoommateProfileT | null; profiles: RoommateProfileT[]; sameUniversity: string[] }>("/api/roommates")
    .then((r) => { setData({ mine: r.mine, profiles: r.profiles }); setEditing(false); });
  useEffect(() => { load(); api<{ universities: University[] }>("/api/universities?limit=200").then((r) => setUnis(r.universities)).catch(() => setUnis([])); }, []);

  const matches = useMemo(() => {
    if (!data?.mine) return [];
    const mineId = data.mine.user.id;
    const mineUni = data.mine.universityId;
    return data.profiles
      .filter((p) => p.user.id !== mineId && p.match)
      .sort((a, b) => {
        const aSame = a.universityId && a.universityId === mineUni ? 1 : 0;
        const bSame = b.universityId && b.universityId === mineUni ? 1 : 0;
        return (bSame - aSame) || ((b.match?.matches ?? 0) - (a.match?.matches ?? 0));
      });
  }, [data]);

  const myCampusMates = useMemo(() => matches.filter((p) => p.universityId && data?.mine && p.universityId === data.mine.universityId), [matches, data]);
  const others = useMemo(() => matches.filter((p) => !myCampusMates.includes(p)), [matches, myCampusMates]);

  if (!data) return <SkeletonList rows={4} />;

  if (!data.mine && !editing) {
    return (
      <div className="space-y-6">
        <EmptyState icon={BedDouble} title="Looking for someone to share a flat — or at least a kitchen rota — with?"
          body="Write a short housing profile: campus, budget, sleep schedule, cleanliness, guests, noise, study spot. We line it up next to other people heading to the same campus, trait by trait. Opt-in only: your card exists only if you create one, and shows only what you write."
          action={<Button onClick={() => setEditing(true)}><Home size={14} className="mr-1.5" /> Create your housing profile</Button>} />
        {data.profiles.length > 0 && (
          <div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-3">
              {data.profiles.length} student{data.profiles.length === 1 ? " has" : "s have"} already opted in
            </div>
            <div className="flex flex-wrap gap-2">
              {data.profiles.slice(0, 8).map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1.5 text-[12px] border hairline rounded-full pl-1 pr-3 py-1 bg-secondary/40">
                  <HueAvatar name={p.user.name} hue={p.user.avatarHue} size={20} />
                  {p.user.name.split(" ")[0]} → {p.university?.name.split(",")[0] ?? "somewhere"}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {editing ? (
        <div>
          <h2 className="font-display text-lg font-semibold mb-3">{data.mine ? "Edit your housing profile" : "Your housing profile"}</h2>
          <ProfileForm initial={data.mine ? toForm(data.mine) : DEFAULTS} unis={unis} onDone={load} onCancel={data.mine ? () => setEditing(false) : undefined} />
        </div>
      ) : data.mine && (
        <div className="border hairline rounded-xl bg-card p-5 flex flex-wrap items-center gap-4">
          <div className="w-9 h-9 rounded-full bg-primary/10 text-primary grid place-items-center shrink-0" aria-hidden="true"><Home size={17} /></div>
          <div className="min-w-0 flex-1">
            <div className="font-display font-semibold text-[15px]">
              {data.mine.university?.name ?? "No campus picked"} · {data.mine.intake}
            </div>
            <div className="text-[12px] text-muted-foreground mt-0.5">
              {fmtMoney(data.mine.budget)}/mo · {SLEEP.find((s) => s.v === data.mine!.prefs.sleep)?.l} ·
              cleanliness {data.mine.prefs.cleanliness}/5 · {GUESTS.find((g) => g.v === data.mine!.prefs.guests)?.l} ·
              {data.mine.prefs.smoking ? " smokes" : " smoke-free"} · {NOISE.find((n) => n.v === data.mine!.prefs.noise)?.l} ·
              {STUDY.find((s) => s.v === data.mine!.prefs.study)?.l}
            </div>
            {data.mine.bio && <p className="text-[12.5px] text-muted-foreground mt-1 italic">“{data.mine.bio}”</p>}
          </div>
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}><Pencil size={13} className="mr-1" /> Edit</Button>
        </div>
      )}

      {data.mine && matches.length === 0 && (
        <EmptyState icon={BedDouble} title="No housing profiles yet besides yours"
          body="As more students opt in with the same campus, their profiles appear here with a trait-by-trait comparison. Share UniPath with your cohort — the more profiles, the better the odds." />
      )}

      {myCampusMates.length > 0 && (
        <div>
          <h2 className="font-display text-lg font-semibold mb-1">Heading to {data.mine?.university?.name.split(",")[0] ?? "your campus"} too</h2>
          <p className="text-[12.5px] text-muted-foreground mb-4">Same campus, same intake window — sorted by how many preferences align with yours.</p>
          <div className="grid md:grid-cols-2 gap-4">
            {myCampusMates.map((p) => <MatchCard key={p.id} p={p} onMessage={() => go("messages", { with: p.user.id, draft: roommateIntro(p, data.mine!.budget) })} />)}
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div>
          <h2 className="font-display text-lg font-semibold mb-1">Other campuses</h2>
          <p className="text-[12.5px] text-muted-foreground mb-4">Different destination, similar living style — useful for exchange terms or second thoughts.</p>
          <div className="grid md:grid-cols-2 gap-4">
            {others.slice(0, 6).map((p) => <MatchCard key={p.id} p={p} onMessage={() => go("messages", { with: p.user.id, draft: roommateIntro(p, data.mine!.budget) })} />)}
          </div>
        </div>
      )}

      {data.mine && (
        <p className="flex items-start gap-1.5 text-[11.5px] text-muted-foreground max-w-2xl leading-relaxed">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          Opt-in and honest by design: profiles show only what you write, comparisons are computed on the server from your
          saved answers, and “aligned within ±1” is stated rather than hidden in a score. Never send money before a
          video call and a real contract — see the housing guide in the wiki.
        </p>
      )}
    </div>
  );
}
