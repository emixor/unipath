"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { buildIcs, downloadIcs } from "@/lib/ics";
import { Landmark, ExternalLink, Search, Filter, PenLine, CalendarPlus } from "lucide-react";
import type { Scholarship } from "@/lib/types";

export function ScholarshipsView() {
  const { go, toast } = useApp();
  const [items, setItems] = useState<Scholarship[] | null>(null);
  const [matchedOnly, setMatchedOnly] = useState(true);
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  const load = () => {
    const sp = new URLSearchParams();
    if (matchedOnly) sp.set("matched", "1");
    if (kind) sp.set("kind", kind);
    if (debounced) sp.set("q", debounced);
    api<{ scholarships: Scholarship[] }>(`/api/scholarships?${sp}`).then((r) => setItems(r.scholarships));
  };
  useEffect(load, [matchedOnly, kind, debounced]);

  /* Mirror of the counselor's caseload export — every dated deadline in the
     current (filtered) list drops into any calendar app. Exports exactly what
     you see: change the filters, change the file. */
  const downloadDeadlines = () => {
    const dated = (items ?? []).filter((s) => s.deadline);
    if (dated.length === 0) {
      toast({ title: "Nothing to export", body: "No deadlines in this list — widen the filters first." });
      return;
    }
    const events = dated.map((s) => ({
      uid: `sch-${s.id}@unipath`,
      title: `Scholarship deadline: ${s.name}`,
      allDayDate: s.deadline!.slice(0, 10),
      description: `${s.provider} · ${fmtMoney(s.amount)}${s.recurring ? " per year" : " one-time"}. Exported from your UniPath scholarship list.`,
      location: s.provider,
    }));
    downloadIcs(buildIcs(events, "UniPath scholarship deadlines"), "unipath-scholarships.ics");
    toast({ title: "Calendar downloaded", body: `${events.length} deadline${events.length === 1 ? "" : "s"} as .ics — drops into Google Calendar, Outlook or any ICS app.`, variant: "success" });
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="The Atlas" title="Scholarship matcher"
        lede="Ranked against your profile — grades, level, country, field — with honest reasons for every match and a deadline countdown. Matching is computed from data you control; nothing is sent anywhere." />

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search scholarships…" className="pl-9 h-10" aria-label="Search scholarships" />
        </div>
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="h-10 w-[160px]"><SelectValue placeholder="All types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="merit">Merit</SelectItem>
            <SelectItem value="need">Need-based</SelectItem>
            <SelectItem value="field">Field-specific</SelectItem>
            <SelectItem value="country">Country-specific</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2.5">
          <Switch id="matched" checked={matchedOnly} onCheckedChange={setMatchedOnly} />
          <Label htmlFor="matched" className="text-sm cursor-pointer">Eligible for me</Label>
        </div>
        <Button size="sm" variant="ghost" className="h-10" onClick={downloadDeadlines} title="Export every dated deadline in this list as an .ics file">
          <CalendarPlus size={14} className="mr-1.5" /> Deadlines calendar
        </Button>
      </div>

      {items === null ? <SkeletonList rows={5} /> :
        items.length === 0 ? (
          <EmptyState icon={Landmark} title="No matches with those filters" body="Try 'eligible for me' off, or widen the type filter. Many scholarships are less restrictive than they look."
            action={<Button variant="outline" onClick={() => { setMatchedOnly(false); setKind(""); }}>Show everything</Button>} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {items.map((s) => (
              <article key={s.id} className="rounded-xl border hairline bg-card p-5 flex flex-col hover:card-shadow transition-shadow">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <h3 className="font-display text-[17px] font-semibold leading-snug">{s.name}</h3>
                  <span className="shrink-0 text-[11px] font-bold text-primary bg-primary/8 rounded-full px-2 py-1">{s.matchScore}% match</span>
                </div>
                <div className="text-xs text-muted-foreground">{s.provider} · {s.kind} · {fmtMoney(s.amount)}{s.recurring ? " / yr" : " one-time"}</div>
                {s.deadline && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <DeadlineChip days={daysUntil(s.deadline)} />
                    <span className="text-xs text-muted-foreground">{fmtDate(s.deadline)}</span>
                  </div>
                )}
                <p className="text-[13px] text-muted-foreground leading-relaxed mt-3 line-clamp-2">{s.description}</p>

                {(s.matchReasons?.length ?? 0) > 0 && (
                  <ul className="mt-3 space-y-1">
                    {s.matchReasons!.slice(0, 3).map((r, i) => (
                      <li key={i} className={`text-xs flex gap-1.5 ${r.startsWith("Needs") || r.includes("restricted") ? "text-destructive" : "text-primary"}`}>
                        <span aria-hidden="true">{r.startsWith("Needs") || r.includes("restricted") ? "✕" : "✓"}</span> {r}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-auto flex gap-2 pt-4">
                  <Button size="sm" variant="outline" onClick={() => go("counselor")}><PenLine size={13} className="mr-1.5" />{s.needsEssay ? "Prep essay" : "Check fit"}</Button>
                  {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener"><Button size="sm" variant="ghost"><ExternalLink size={13} className="mr-1.5" />Official page</Button></a>}
                </div>
              </article>
            ))}
          </div>
        )}
    </div>
  );
}
