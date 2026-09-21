"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil } from "@/lib/api";
import { PageBanner, EmptyState, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Star, Landmark, ArrowRight, Info } from "lucide-react";
import type { Application } from "@/lib/types";

export function ShortlistView() {
  const { go, toast } = useApp();
  const [apps, setApps] = useState<Application[] | null>(null);

  const load = () => api<{ applications: Application[] }>("/api/applications").then((r) => setApps(r.applications));
  useEffect(() => { load(); }, []);

  const remove = async (id: string, name: string) => {
    setApps((a) => a?.filter((x) => x.id !== id) ?? null);
    try { await api("/api/applications", { method: "DELETE", body: { id } }); toast({ title: `${name} removed` }); }
    catch { load(); toast({ title: "Could not remove", variant: "error" }); }
  };

  if (apps === null) return <div className="py-16"><div className="h-24 rounded-xl bg-secondary/50 animate-pulse-soft" /></div>;

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="The Atlas" title="Your shortlist" lede="Everything you've flagged, with notes and deadlines. This is the working list the Command Center turns into applications." />

      {apps.length === 0 ? (
        <EmptyState icon={Star} title="No shortlist yet" body="Browse the Atlas and tap Shortlist on universities that interest you. Notes and deadlines appear here."
          action={<Button onClick={() => go("atlas")}>Browse the Atlas <ArrowRight size={14} className="ml-1.5" /></Button>} />
      ) : (
        <div className="rounded-xl border hairline bg-card divide-y hairline overflow-hidden">
          {apps.map((a) => (
            <div key={a.id} className="flex items-center gap-4 px-5 py-4 hover:bg-secondary/30 transition-colors">
              <div className="min-w-0 flex-1">
                <button className="font-medium text-sm hover:underline underline-offset-4" onClick={() => go("university", { id: a.universityId })}>{a.university.name}</button>
                <div className="text-xs text-muted-foreground mt-0.5">{a.program} · {a.intake} · {a.university.country}</div>
                {a.notes && <div className="text-xs text-muted-foreground/80 mt-1 italic line-clamp-1">{a.notes}</div>}
              </div>
              {a.deadline && <div className="hidden sm:block"><DeadlineChip days={daysUntil(a.deadline)} /></div>}
              <span className={`hidden md:inline text-[11px] uppercase tracking-wider px-2 py-1 rounded-full ${a.status === "shortlisted" ? "bg-secondary text-secondary-foreground" : "bg-primary/10 text-primary"}`}>{a.status}</span>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove ${a.university.name}`} onClick={() => remove(a.id, a.university.name)}><Star size={14} className="fill-current" /></Button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 rounded-xl border border-primary/25 bg-primary/5 p-4 flex gap-3">
        <Info size={17} className="text-primary mt-0.5 shrink-0" />
        <p className="text-sm text-muted-foreground leading-relaxed">
          Counselor wisdom: a list of 8 with 2 reach, 4 match, 2 safe beats a list of 20. Every school should have a <em>reason</em> — say it out loud, or cut it.
        </p>
      </div>
    </div>
  );
}
