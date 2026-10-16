"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtCompact } from "@/lib/api";
import { PageBanner, EmptyState } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Scale, X, Plus, BadgeCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { University } from "@/lib/types";

function verifiedCell(u: University) {
  if (!u.verifiedAt) return <span className="text-muted-foreground">never — treat with care</span>;
  const days = Math.floor((Date.now() - new Date(u.verifiedAt).getTime()) / 86400000);
  const stale = days > 365;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", stale ? "text-accent" : "text-primary")}>
      <BadgeCheck size={13} aria-hidden="true" />
      {days}d ago{stale && <span className="text-[10px] uppercase tracking-wider font-semibold">(stale)</span>}
    </span>
  );
}

function changesCell(u: University) {
  const changes = u.changeLog ?? [];
  if (changes.length === 0) return <span className="text-muted-foreground">none recorded</span>;
  const latest = changes[0];
  const days = Math.floor((Date.now() - new Date(latest.date + "T12:00:00Z").getTime()) / 86400000);
  const recent = days <= 120;
  return (
    <span className={cn("text-xs leading-relaxed block", recent ? "text-primary font-medium" : "text-muted-foreground")}>
      {recent && <span className="change-chip" aria-label="changed recently">changed</span>}
      {latest.summary}{changes.length > 1 && <span className="text-muted-foreground"> +{changes.length - 1} earlier</span>}
    </span>
  );
}

export function CompareView() {
  const { compareIds, toggleCompare, go } = useApp();
  const [unis, setUnis] = useState<University[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const release = queueMicrotask(() => setLoading(true));
    // FUNC-001 fix: compare ids are *slugs* (mit, tum, nus). The old order
    // (?id= first, ?slug= fallback) fired a guaranteed 404 per school on every
    // visit. Slug-first resolves directly; the id fallback stays for safety.
    Promise.all(
      (compareIds.length ? compareIds : ["mit", "tum", "nus"]).map((idOrSlug) =>
        api<{ university: University }>(`/api/universities?slug=${idOrSlug}`).catch(() =>
          api<{ university: University }>(`/api/universities?id=${idOrSlug}`)
        )
      )
    ).then((rs) => setUnis(rs.map((r) => r.university).filter(Boolean))).finally(() => setLoading(false));
  }, [compareIds.join(",")]);

  const rows: { label: string; get: (u: University) => React.ReactNode }[] = [
    { label: "Country / city", get: (u) => `${u.country} · ${u.city}` },
    { label: "Ranking", get: (u) => (u.ranking ? `#${u.ranking}` : "—") },
    { label: "Acceptance", get: (u) => (u.acceptanceRate ? `${u.acceptanceRate}%` : "not public") },
    { label: "Intl tuition / yr", get: (u) => (u.tuitionIntl > 0 ? fmtMoney(u.tuitionIntl) : "Not published") },
    { label: "Local tuition / yr", get: (u) => (u.tuitionLocal > 0 ? fmtMoney(u.tuitionLocal) : "Not published") },
    { label: "Living / yr", get: (u) => (u.livingCost > 0 ? fmtMoney(u.livingCost) : "—") },
    { label: "Total cost / yr", get: (u) => (u.tuitionIntl > 0 ? <strong className="text-accent">{fmtMoney(u.tuitionIntl + u.livingCost)}</strong> : <span className="text-muted-foreground">Tuition not published</span>) },
    { label: "Languages", get: (u) => u.languages.join(", ") },
    { label: "Cohort GPA", get: (u) => (u.avgGpa ? u.avgGpa.toFixed(2) : "—") },
    { label: "Cohort SAT", get: (u) => (u.avgSat ? String(u.avgSat) : "—") },
    { label: "Tests", get: (u) => u.tests.join("; ") || "—" },
    { label: "Data verified", get: (u) => verifiedCell(u) },
    { label: "Recent changes", get: (u) => changesCell(u) },
    { label: "Visa notes", get: (u) => <span className="text-xs text-muted-foreground leading-relaxed">{u.visaNotes || "—"}</span> },
  ];

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="The Atlas" title="Side-by-side comparison" lede="Up to four universities across any attributes. Cheapest total cost is highlighted, but read the visa column before you celebrate." />

      {unis.length === 0 && !loading ? (
        <EmptyState icon={Scale} title="Nothing to compare yet" body="Add universities from the Atlas search — tap Compare on any card (up to 4)."
          action={<Button onClick={() => go("atlas")}>Browse the Atlas</Button>} />
      ) : (
        <>
          <div className="overflow-x-auto grabbing-scroll -mx-4 px-4 md:mx-0 md:px-0 rounded-xl">
            <table className="w-full border-collapse min-w-[640px] text-[13.5px]" role="table" aria-label="University comparison table">
              <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm">
                <tr>
                  <th className="w-40 border-b hairline" />
                  {unis.map((u) => (
                    <th key={u.id} className="p-3 align-top text-left border-b hairline">
                      <div className="h-1.5 w-12 rounded-full mb-2.5" style={{ background: `hsl(${(u.name.length * 37) % 360}, 35%, 45%)` }} />
                      <button onClick={() => go("university", { id: u.id })} className="font-display text-[15px] font-semibold leading-snug hover:underline underline-offset-4 text-left">{u.name}</button>
                      {compareIds.includes(u.id) && (
                        <button onClick={() => toggleCompare(u.id)} className="mt-1.5 text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1"><X size={11} /> remove</button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.label} className={cn("transition-colors hover:bg-accent/6", i % 2 === 0 ? "bg-secondary/25" : "")}>
                    <th scope="row" className="text-left font-medium text-xs uppercase tracking-wider text-muted-foreground px-3 py-3 whitespace-nowrap sticky left-0 bg-inherit">{row.label}</th>
                    {unis.map((u) => <td key={u.id} className="px-3 py-3 align-top">{row.get(u)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[11.5px] text-muted-foreground leading-relaxed">
            Compare figures are drawn from each university's cited sources — see detail pages for field-level evidence.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => go("atlas")}><Plus size={14} className="mr-1.5" /> Add more from Atlas</Button>
            {!compareIds.length && <span className="text-xs text-muted-foreground">Showing demo selection (MIT · TUM · NUS) — add your own from the Atlas.</span>}
          </div>
        </>
      )}
    </div>
  );
}
