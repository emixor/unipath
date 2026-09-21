"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Users, Search, MessageCircle, UserPlus, Check, Compass, HandHeart } from "lucide-react";

type Person = {
  id: string; name: string; role: string; avatarHue: number; bio: string; country: string;
  city: string; field: string; verified: string; mentor: boolean; followerCount: number;
  following: boolean; similar: string[]; targetCountries: string[]; stage?: string;
};

export function PeopleView() {
  const { user, go, toast } = useApp();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [country, setCountry] = useState("");
  const [mentorsOnly, setMentorsOnly] = useState(false);
  const [tab, setTab] = useState<"similar" | "mentors">("similar");

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  const load = () => {
    const sp = new URLSearchParams();
    if (debounced) sp.set("q", debounced);
    if (country) sp.set("country", country);
    if (mentorsOnly) sp.set("mentors", "1");
    api<{ people: Person[]; countries: string[] }>(`/api/people?${sp}`).then((r) => { setPeople(r.people); setCountries(r.countries); });
  };
  useEffect(load, [debounced, country, mentorsOnly]);

  const follow = async (p: Person) => {
    setPeople((ps) => ps?.map((x) => (x.id === p.id ? { ...x, following: !x.following, followerCount: x.followerCount + (x.following ? -1 : 1) } : x)) ?? null);
    const r = await api<{ following: boolean; mutual: boolean }>("/api/people", { method: "POST", body: { userId: p.id } });
    if (r.following) toast({ title: `Following ${p.name}`, body: r.mutual ? "They follow you back — mutual!" : undefined, variant: "success" });
  };

  const message = async (p: Person) => { go("messages", { with: p.id }); };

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
        </div>
      </div>

      {people === null ? <SkeletonList rows={6} /> :
        people.length === 0 ? (
          <EmptyState icon={Users} title="No one matches yet" body="Try fewer filters — or invite a friend; the journey is better together." />
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {people.map((p) => (
              <article key={p.id} className="rounded-xl border hairline bg-card p-5 hover:card-shadow transition-shadow">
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
                  <span className="text-[11px] text-muted-foreground ml-auto">{p.followerCount}</span>
                </div>
              </article>
            ))}
          </div>
        )}
    </div>
  );
}
