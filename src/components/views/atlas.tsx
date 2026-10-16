"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtCompact } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList, Stat } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { BadgeCheck } from "lucide-react";
import { Search, MapPin, Scale, Star, Globe2, Languages, GraduationCap, Filter } from "lucide-react";
import type { University } from "@/lib/types";

/** List rows carry the R23 pipeline columns (serializeUniversity spreads the
 *  raw db row). Local extension only — src/lib/types.ts is not this task's. */
type AtlasUni = University & { pipelineState?: string; completenessScore?: number };

type Resp = { universities: AtlasUni[]; total: number; countries: string[]; regions: string[]; languages: string[]; offset: number; limit: number };

/** Page size for the Atlas grid — matches the API's historic default of 120,
 *  so existing behavior is preserved until total exceeds it. */
const PAGE_SIZE = 120;

export function AtlasView() {
  const { go, compareIds, toggleCompare, shortlistIds, setShortlist, toast } = useApp();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [country, setCountry] = useState("");
  const [field, setField] = useState("");
  const [language, setLanguage] = useState("");
  const [region, setRegion] = useState("");
  const [tuitionMax, setTuitionMax] = useState(0);
  const [wantScholarship, setWantScholarship] = useState(false);
  const [sort, setSort] = useState("rank");
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [offset, setOffset] = useState(0);

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  // R23 paging: filters form a query key; a changed key restarts from page 0
  // (a stale offset would show a half-empty page after the result set shrank).
  const queryKey = [debounced, country, field, language, region, tuitionMax, wantScholarship, sort].join("\u0000");
  const lastQueryRef = useRef<string | null>(null);

  const load = () => {
    queueMicrotask(() => setLoading(true));
    const isNewQuery = lastQueryRef.current !== queryKey;
    lastQueryRef.current = queryKey;
    const effOffset = isNewQuery ? 0 : offset;
    if (isNewQuery && offset !== 0) queueMicrotask(() => setOffset(0));
    const sp = new URLSearchParams();
    if (debounced) sp.set("q", debounced);
    if (country) sp.set("country", country);
    if (field) sp.set("field", field);
    if (language) sp.set("language", language);
    if (region) sp.set("region", region);
    if (tuitionMax) sp.set("tuitionMax", String(tuitionMax));
    if (wantScholarship) sp.set("scholarship", "1");
    sp.set("sort", sort);
    // R23 paging contract: limit/offset (defaults preserve the old 120 rows).
    sp.set("limit", String(PAGE_SIZE));
    sp.set("offset", String(effOffset));
    api<Resp>(`/api/universities?${sp}`).then((r) => { setData(r); if (r.universities.length === 0 && shortlistIds.length === 0) { /* noop */ } }).finally(() => setLoading(false));
  };
  useEffect(load, [queryKey, offset]);

  const addShortlist = async (u: AtlasUni) => {
    try {
      const app = await api("/api/applications", { method: "POST", body: { universityId: u.id, program: u.fields[0] ?? "Undecided program", status: "shortlisted", priority: 9 } });
      setShortlist([...shortlistIds, u.id]);
      toast({ title: `${u.name} shortlisted`, body: "Find it in the Command Center.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Already on your list", body: e.message.includes("required") ? e.message : "Open the Command Center to manage it.", variant: "default" });
    }
  };

  const fields = useMemo(() => {
    const all = new Set<string>();
    data?.universities.forEach((u) => u.fields.forEach((f) => all.add(f)));
    return [...all].sort();
  }, [data]);

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="The Atlas" title="Every university, honestly priced"
        lede="Open-data institutions (Wikidata · univ.cc · College Scorecard · HESA) with tuition, living costs, deadlines and visa notes — now also continuously discovered by the evidence pipeline. Search in plain language: 'affordable CS in Europe taught in English' works." />

      {/* ——— Search bar ——— */}
      <div className="relative z-20 -mt-1 mb-6">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try: cheap engineering in Germany, English-taught masters in Asia…"
              className="h-12 pl-10 text-[15px] card-shadow" aria-label="Search universities" />
          </div>
          <Button variant="outline" className="h-12 px-4" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
            <Filter size={15} className="mr-1.5" /> Filters
          </Button>
        </div>

        {showFilters && (
          <div className="mt-3 rounded-xl border hairline bg-card p-4 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 animate-rise">
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Country" /></SelectTrigger>
              <SelectContent className="max-h-64">{data?.countries.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={region} onValueChange={setRegion}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Region" /></SelectTrigger>
              <SelectContent>{data?.regions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={field} onValueChange={setField}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Field of study" /></SelectTrigger>
              <SelectContent className="max-h-64">{fields.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Language" /></SelectTrigger>
              <SelectContent>{data?.languages.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={String(tuitionMax)} onValueChange={(v) => setTuitionMax(Number(v))}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Max intl tuition" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Any tuition</SelectItem>
                <SelectItem value="5000">≤ $5,000/yr</SelectItem>
                <SelectItem value="15000">≤ $15,000/yr</SelectItem>
                <SelectItem value="30000">≤ $30,000/yr</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-5 flex-wrap">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <Checkbox checked={wantScholarship} onCheckedChange={(v) => setWantScholarship(!!v)} /> Has linked scholarships
              </label>
              <Select value={sort} onValueChange={setSort}>
                <SelectTrigger className="h-9 w-[180px] ml-auto"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="rank">Sort: ranking</SelectItem>
                  <SelectItem value="tuition-asc">Sort: tuition ↑</SelectItem>
                  <SelectItem value="tuition-desc">Sort: tuition ↓</SelectItem>
                  <SelectItem value="name">Sort: name</SelectItem>
                </SelectContent>
              </Select>
              {(country || field || language || region || tuitionMax > 0 || wantScholarship) && (
                <Button variant="ghost" size="sm" onClick={() => { setCountry(""); setField(""); setLanguage(""); setRegion(""); setTuitionMax(0); setWantScholarship(false); }}>Clear all</Button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-baseline justify-between gap-3 mb-1">
        <p className="text-sm text-muted-foreground">{loading ? "Searching…" : `${data?.total ?? 0} institutions match`}</p>
        {compareIds.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => go("compare")}><Scale size={14} className="mr-1.5" /> Compare {compareIds.length}/4</Button>
        )}
      </div>
      <p className="text-[11.5px] text-muted-foreground leading-relaxed mb-4 max-w-3xl">
        About this dataset: universities are continuously discovered from open registries (Wikidata CC0, ROR CC-BY 4.0) and official sources. Every fact on a detail page carries its own evidence link.
      </p>

      {loading && !data ? <SkeletonList rows={6} /> :
        data?.universities.length === 0 ? (
          <EmptyState icon={Globe2} title="Nothing matches those filters" body="Loosen a filter or rephrase — the search reads plain language like 'free tuition' or 'English-taught'." />
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {data?.universities.map((u) => (
              <article key={u.id} className="group rounded-xl border hairline bg-card overflow-hidden hover:card-shadow transition-all motion-safe:hover:-translate-y-0.5 flex flex-col">
                <button className="text-left" onClick={() => go("university", { id: u.id })} aria-label={`Open ${u.name}`}>
                  <div className="h-1.5" style={{ background: `hsl(${(u.name.length * 37) % 360}, 35%, 45%)` }} aria-hidden="true" />
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-[17px] font-semibold leading-snug group-hover:underline underline-offset-4 decoration-accent/60">{u.name}</h3>
                      {u.ranking > 0 && <span className="shrink-0 text-[11px] font-semibold text-primary border border-primary/30 rounded px-1.5 py-0.5">#{u.ranking}</span>}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1.5">
                      <MapPin size={12} /> {u.city}, {u.country}
                    </div>
                    <p className="text-[13px] text-muted-foreground leading-relaxed mt-2.5 line-clamp-2">{u.description}</p>
                    <div className="grid grid-cols-3 gap-2 mt-4 pt-3.5 border-t hairline text-center">
                      <div>
                        <div className="text-[13px] font-semibold">{fmtMoney(u.tuitionIntl)}</div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">intl / yr</div>
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold">{fmtMoney(u.livingCost)}</div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">living / yr</div>
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold">{u.acceptanceRate ? `${u.acceptanceRate}%` : "—"}</div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">acceptance</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      {u.fields.slice(0, 3).map((f) => (
                        <span key={f} className="text-[10.5px] bg-secondary px-1.5 py-0.5 rounded">{f}</span>
                      ))}
                      {u.languages.some((l) => /english/i.test(l)) && (
                        <span className="text-[10.5px] text-primary border border-primary/30 px-1.5 py-0.5 rounded inline-flex items-center gap-1"><Languages size={9} /> English OK</span>
                      )}
                      {/* Verification badges (R23) — subtle: machine-verified gets
                          a teal check, provisional a muted dot, unprocessed
                          seed-era records stay clean. */}
                      {u.pipelineState === "machine-verified" && (
                        <span className="text-[10.5px] text-primary border border-primary/30 px-1.5 py-0.5 rounded inline-flex items-center gap-1" title="Machine-verified from Tier-1/2 sources — see the detail page for field-level evidence" aria-label="Machine-verified from Tier-1/2 sources">
                          <BadgeCheck size={9} aria-hidden="true" /> machine-verified
                        </span>
                      )}
                      {u.pipelineState === "provisional" && (
                        <span className="text-[10.5px] text-muted-foreground border border-dashed border-muted-foreground/40 px-1.5 py-0.5 rounded inline-flex items-center gap-1" title="Provisional — machine findings awaiting corroboration" aria-label="Provisional — machine findings awaiting corroboration">
                          <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/60" aria-hidden="true" /> Provisional
                        </span>
                      )}
                      {(u.scholarshipCount ?? 0) > 0 && (
                        <span className="text-[10.5px] text-accent border border-accent/40 px-1.5 py-0.5 rounded">★ scholarships</span>
                      )}
                    </div>
                  </div>
                </button>
                <div className="mt-auto flex border-t hairline divide-x hairline">
                  <button className="flex-1 py-2.5 text-xs font-medium hover:bg-secondary/50 transition-colors inline-flex items-center justify-center gap-1.5"
                    onClick={() => toggleCompare(u.id)} disabled={!compareIds.includes(u.id) && compareIds.length >= 4}>
                    <Scale size={13} /> {compareIds.includes(u.id) ? "In compare" : "Compare"}
                  </button>
                  <button className="flex-1 py-2.5 text-xs font-medium hover:bg-secondary/50 transition-colors inline-flex items-center justify-center gap-1.5"
                    onClick={() => addShortlist(u)}>
                    <Star size={13} /> Shortlist
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

      {/* ——— Pagination (R23): page, don't append — keeps the DOM bounded ——— */}
      {(() => {
        const total = data?.total ?? 0;
        const shown = data?.universities.length ?? 0;
        if (!data || (total <= shown && offset === 0)) return null;
        return (
          <nav className="mt-6 flex flex-wrap items-center justify-between gap-3" aria-label="Atlas pagination">
            <Button variant="outline" className="h-11 px-5" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} aria-label="Previous page of universities">
              ← Previous
            </Button>
            <p className="text-[12.5px] text-muted-foreground" aria-live="polite">
              Showing {total === 0 ? 0 : offset + 1}–{offset + shown} of {total} institutions
            </p>
            <Button variant="outline" className="h-11 px-5" disabled={offset + shown >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)} aria-label="Next page of universities">
              Next →
            </Button>
          </nav>
        );
      })()}
    </div>
  );
}
