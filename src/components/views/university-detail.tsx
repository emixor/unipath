"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil } from "@/lib/api";
import { PullQuote, Stat } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { MapPin, ExternalLink, Scale, Star, Landmark, Plane, CalendarDays, Languages, GraduationCap, ArrowLeft, BadgeCheck, AlertTriangle, History, ShieldCheck, CircleCheck, CircleHelp, CircleAlert, CircleDashed, Flag } from "lucide-react";
import type { University, Scholarship } from "@/lib/types";

const EXPLORER_STATUS_META: Record<string, { word: string; cls: string; icon: any }> = {
  ok: { word: "on file", cls: "bg-primary/12 text-primary border-primary/30", icon: CircleCheck },
  note: { word: "note", cls: "bg-accent/12 text-accent border-accent/30", icon: CircleAlert },
  gap: { word: "gap", cls: "bg-accent/18 text-accent border-accent/40", icon: CircleAlert },
  unknown: { word: "unknown", cls: "border-dashed text-muted-foreground", icon: CircleDashed },
};

const FLAG_FIELDS = [
  { value: "deadline", label: "Deadline" },
  { value: "tuition", label: "Tuition / costs" },
  { value: "tests", label: "Requirements" },
  { value: "visa", label: "Visa notes" },
  { value: "other", label: "Something else" },
];

/** Community re-verification entry point: report stale Atlas data. */
function ReportOutdated({ uni }: { uni: University }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState("deadline");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await api("/api/verification", { method: "POST", body: { universityId: uni.id, field, message } });
      toast({ title: "Flagged for review", body: "A counselor will verify it against the official page — you'll hear back either way.", variant: "success" });
      setOpen(false);
      setMessage("");
    } catch (e: any) {
      toast({ title: "Not sent", body: e?.message ?? "Try again in a moment." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">
          <Flag size={11} aria-hidden="true" /> Report outdated info
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="font-display flex items-center gap-2"><Flag size={15} className="text-accent" /> Report outdated info — {uni.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            The Atlas is community-maintained and can drift. Tell us what the official page says — a counselor verifies every report, and confirmed updates refresh the profile's verified date.
          </p>
          <div>
            <label htmlFor="flag-field" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">What's outdated?</label>
            <select
              id="flag-field"
              value={field}
              onChange={(e) => setField(e.target.value)}
              className="w-full rounded-lg border hairline bg-card px-3 py-2 text-sm"
            >
              {FLAG_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="flag-message" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">
              What does the official page say? <span className="normal-case font-normal">({message.trim().length}/600, min 20)</span>
            </label>
            <textarea
              id="flag-message"
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 600))}
              rows={4}
              placeholder={`e.g. The ${uni.website ? "official site" : "admissions page"} lists the Fall intake deadline as March 1, not January 15.`}
              className="w-full rounded-lg border hairline bg-card px-3 py-2 text-sm leading-relaxed"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={busy || message.trim().length < 20} onClick={submit}>
              {busy ? "Sending…" : "Send report"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Pre-shortlist eligibility check — deterministic, tracker-free, honest. */
function EligibilityExplorer({ uni }: { uni: University }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState(false);
  const [loading, setLoading] = useState(false);

  const run = () => {
    setLoading(true); setErr(false);
    api<{ readiness: any }>(`/api/readiness?universityId=${uni.id}`)
      .then((r) => setData(r.readiness))
      .catch(() => setErr(true))
      .finally(() => setLoading(false));
  };

  return (
    <div className="rounded-2xl border hairline bg-card p-5">
      <h2 className="font-display text-lg font-semibold mb-2 flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Eligibility explorer</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground mb-4">
        A deterministic check of what's on file — your profile against this university's recorded requirements. Statuses only, never predictions.
      </p>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v && !data && !loading) run(); }}>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline" className="w-full"><ShieldCheck size={14} className="mr-1.5" /> Check your fit</Button>
        </DialogTrigger>
        <DialogContent className="max-w-lg" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="font-display flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Your fit — {uni.name}</DialogTitle>
          </DialogHeader>
          {!data ? (
            <div className="space-y-2 py-2" role="status" aria-label="Checking your fit">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-10 rounded-lg bg-secondary/50 animate-pulse-soft" />)}
              {err && <p className="text-sm text-destructive">Couldn't load the check. Close and try again.</p>}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-[13px] leading-relaxed text-foreground/90">{data.verdict}</p>
              <div className="space-y-2.5 max-h-[46vh] overflow-y-auto pr-1 readiness-scroll">
                {data.checks.map((c: any) => {
                  const meta = EXPLORER_STATUS_META[c.status] ?? EXPLORER_STATUS_META.unknown;
                  const Icon = meta.icon;
                  return (
                    <div key={c.id} className={`readiness-row readiness-${c.status}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <Icon size={14} className="shrink-0" aria-hidden="true" />
                        <span className="text-[12px] font-semibold uppercase tracking-wider">{c.label}</span>
                        <span className={`readiness-pill ${meta.cls} ml-auto`}>{meta.word}</span>
                      </div>
                      <p className="text-[13px] leading-relaxed text-foreground/85">{c.detail}</p>
                      {c.actions.length > 0 && (
                        <ul className="mt-1.5 space-y-1">
                          {c.actions.map((x: string, i: number) => <li key={i} className="text-[12px] text-muted-foreground flex gap-1.5"><span className="text-accent shrink-0" aria-hidden="true">→</span>{x}</li>)}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className={`rounded-lg px-3.5 py-2.5 text-[11.5px] leading-relaxed ${data.provenance.stale ? "readiness-stale-banner" : "bg-secondary/50 text-muted-foreground"}`}>
                {data.provenance.stale ? (
                  <><b>Stale data warning:</b> this profile was last verified {data.provenance.staleDays} days ago. Confirm requirements on the official site before relying on them.</>
                ) : (
                  <>Checked against: {data.provenance.source} · last verified {fmtDate(data.provenance.verifiedAt)} · deterministic rules, no admission probability.</>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function UniversityDetail({ id }: { id: string }) {
  const { go, compareIds, toggleCompare, toast } = useApp();
  const [uni, setUni] = useState<University | null>(null);
  const [scholarships, setScholarships] = useState<Scholarship[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const release = queueMicrotask(() => setLoading(true));
    api<{ university: University; scholarships: Scholarship[] }>(`/api/universities?id=${id}`)
      .then((r) => { setUni(r.university); setScholarships(r.scholarships); })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading || !uni) return <div className="py-16"><div className="h-48 rounded-xl bg-secondary/50 animate-pulse-soft mb-4" /><div className="h-6 w-2/3 bg-secondary/50 rounded animate-pulse-soft" /></div>;

  const verifiedAt = uni.verifiedAt ? new Date(uni.verifiedAt) : null;
  const staleDays = verifiedAt ? Math.floor((Date.now() - verifiedAt.getTime()) / 86400000) : null;
  const stale = staleDays !== null && staleDays > 365;
  const changes = uni.changeLog ?? [];
  const recentChange = changes.find((c) => Date.now() - new Date(c.date + "T12:00:00Z").getTime() <= 120 * 86400000) ?? null;

  const hue = (uni.name.length * 37) % 360;
  const totalCost = uni.tuitionIntl + uni.livingCost;
  const localTotal = uni.tuitionLocal + uni.livingCost;

  const shortlist = async () => {
    try {
      await api("/api/applications", { method: "POST", body: { universityId: uni.id, program: uni.fields[0] ?? "Undecided program", status: "shortlisted" } });
      toast({ title: "Added to shortlist", body: "Track it in the Command Center.", variant: "success" });
    } catch (e: any) { toast({ title: "Note", body: "It may already be on your list — check the Command Center." }); }
  };

  return (
    <div className="py-8 animate-fadein max-w-5xl">
      <Button variant="ghost" size="sm" className="mb-5 -ml-2" onClick={() => go("atlas")}><ArrowLeft size={14} className="mr-1" /> Back to Atlas</Button>

      {/* ——— Magazine masthead ——— */}
      <header className="relative overflow-hidden rounded-2xl border hairline mb-8">
        <div className="h-36 md:h-48" style={{ background: `linear-gradient(120deg, hsl(${hue}, 38%, 32%), hsl(${(hue + 40) % 360}, 34%, 24%))` }} aria-hidden="true">
          <div className="h-full opacity-20" style={{ backgroundImage: "radial-gradient(circle at 30% 60%, white 1px, transparent 1.4px)", backgroundSize: "26px 26px" }} />
        </div>
        <div className="bg-card px-6 md:px-10 py-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-accent font-semibold mb-2">
                <MapPin size={12} /> {uni.city}, {uni.country} · {uni.region}
              </div>
              <h1 className="font-display text-3xl md:text-4xl font-semibold leading-tight">{uni.name}</h1>
              <p className="text-sm text-muted-foreground mt-2">Founded {uni.founded} · {uni.size} · {uni.website && <a href={uni.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">website <ExternalLink size={11} /></a>}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => { toggleCompare(uni.id); toast({ title: compareIds.includes(uni.id) ? "Removed from compare" : "Added to compare", body: "Open Compare to see it side-by-side." }); }}>
                <Scale size={14} className="mr-1.5" /> {compareIds.includes(uni.id) ? "In compare" : "Compare"}
              </Button>
              <Button size="sm" onClick={shortlist}><Star size={14} className="mr-1.5" /> Shortlist</Button>
            </div>
          </div>
        </div>
      </header>

      {/* ——— Data provenance: stale banner ——— */}
      {stale && (
        <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-accent/45 bg-accent/8 px-4 py-3.5 provenance-stale">
          <AlertTriangle size={17} className="text-accent mt-0.5 shrink-0" />
          <div className="text-[13px] leading-relaxed">
            <b>Stale data warning.</b> This profile was last verified {staleDays} days ago — over a year. Deadlines, tuition and requirements drift; confirm anything decision-critical on {uni.website ? <a href={uni.website} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">the official site</a> : "the official site"}.
          </div>
        </div>
      )}

      {/* ——— Requirement-change detection: what moved since you last looked ——— */}
      {recentChange && (
        <div role="status" className="mb-6 flex items-start gap-3 rounded-xl border border-primary/35 bg-primary/6 px-4 py-3.5 change-recent">
          <History size={17} className="text-primary mt-0.5 shrink-0" />
          <div className="text-[13px] leading-relaxed min-w-0">
            <b>Changed since your last look:</b> {recentChange.summary} <span className="text-muted-foreground whitespace-nowrap">({fmtDate(recentChange.date)})</span>
            {changes.length > 1 && <span className="block mt-1 text-muted-foreground">{changes.length - 1} earlier change{changes.length - 1 === 1 ? "" : "s"} in this profile's history, below.</span>}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-10">
        <div className="min-w-0">
          <p className="dropcap text-[15px] leading-[1.85] text-foreground/90">{uni.description}</p>

          {uni.avgGpa > 0 && (
            <PullQuote>
              Typical admitted cohort sits near a {uni.avgGpa.toFixed(2)} GPA{uni.avgSat ? ` and ${uni.avgSat} SAT` : ""} — run an estimate in the AI Counselor to see where you stand.
            </PullQuote>
          )}

          {/* programs */}
          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold mb-3.5">Fields of strength</h2>
            <div className="flex flex-wrap gap-2">
              {uni.fields.map((f) => <span key={f} className="rounded-full border border-primary/30 text-primary text-xs px-3 py-1.5">{f}</span>)}
            </div>
          </section>

          {/* deadlines */}
          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold mb-3.5 flex items-center gap-2"><CalendarDays size={17} className="text-primary" /> Deadlines by intake</h2>
            <div className="rounded-xl border hairline divide-y hairline overflow-hidden">
              {uni.deadlines.map((d) => {
                const days = daysUntil(d.date);
                return (
                  <div key={`${d.intake}-${d.date}`} className="flex items-center gap-4 px-4 py-3 bg-card">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">{d.intake}</div>
                      <div className="text-xs text-muted-foreground">{d.note}</div>
                    </div>
                    <div className="text-sm font-medium">{fmtDate(d.date)}</div>
                    {days > 0 && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">{days}d</span>}
                  </div>
                );
              })}
              {uni.deadlines.length === 0 && <div className="px-4 py-4 text-sm text-muted-foreground">No public deadlines on file — check the website.</div>}
            </div>
          </section>

          {/* requirements + visa */}
          <section className="mt-8 grid sm:grid-cols-2 gap-5">
            <div>
              <h2 className="font-display text-lg font-semibold mb-3 flex items-center gap-2"><GraduationCap size={16} className="text-primary" /> Requirements</h2>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                {uni.tests.map((t) => <li key={t} className="flex gap-2"><span className="text-accent">–</span>{t}</li>)}
              </ul>
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold mb-3 flex items-center gap-2"><Plane size={16} className="text-primary" /> Visa notes</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">{uni.visaNotes || "Standard student visa process — verify with the consulate."}</p>
            </div>
          </section>
        </div>

        {/* ——— Cost rail ——— */}
        <aside className="space-y-6">
          <EligibilityExplorer uni={uni} />

          <div className="rounded-2xl border hairline bg-card p-5 card-shadow">
            <h2 className="font-display text-lg font-semibold mb-4">Financial reality check</h2>
            <div className="space-y-3">
              <div className="flex justify-between text-sm"><span className="text-muted-foreground">Tuition (international)</span><strong>{fmtMoney(uni.tuitionIntl)}</strong></div>
              <div className="flex justify-between text-sm"><span className="text-muted-foreground">Living costs (est.)</span><strong>{fmtMoney(uni.livingCost)}</strong></div>
              <div className="flex justify-between text-sm border-t hairline pt-3"><span className="text-muted-foreground font-medium">Total / year</span><strong className="text-accent">{fmtMoney(totalCost)}</strong></div>
              {uni.tuitionLocal !== uni.tuitionIntl && (
                <div className="flex justify-between text-xs text-muted-foreground"><span>Domestic students pay</span><span>{fmtMoney(localTotal)} total</span></div>
              )}
            </div>
            <Button size="sm" variant="outline" className="w-full mt-4" onClick={() => go("tools")}>Open cost planner</Button>
          </div>

          <div className="rounded-2xl border hairline bg-card p-5">
            <h2 className="font-display text-lg font-semibold mb-4">At a glance</h2>
            <div className="grid grid-cols-2 gap-5">
              <Stat value={uni.ranking ? `#${uni.ranking}` : "—"} label="Ranking" />
              <Stat value={uni.acceptanceRate ? `${uni.acceptanceRate}%` : "N/A"} label="Acceptance" />
              <Stat value={uni.languages.join(", ")} label="Languages" />
              <Stat value={uni.size.split(" ")[0]} label="Students" />
            </div>
          </div>

          {scholarships.length > 0 && (
            <div className="rounded-2xl border hairline bg-card p-5">
              <h2 className="font-display text-lg font-semibold mb-3.5 flex items-center gap-2"><Landmark size={16} className="text-accent" /> Linked scholarships</h2>
              <div className="space-y-3">
                {scholarships.map((s) => (
                  <div key={s.id} className="border hairline rounded-lg p-3 hover:bg-secondary/40 transition-colors cursor-pointer" onClick={() => go("scholarships")}>
                    <div className="text-sm font-medium leading-snug">{s.name}</div>
                    <div className="text-xs text-muted-foreground mt-1">{fmtMoney(s.amount)}{s.recurring ? " / yr" : ""} · deadline {fmtDate(s.deadline)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* ——— Provenance footer ——— */}
      <footer className="mt-10 pt-5 border-t hairline flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
        <BadgeCheck size={12} className={stale ? "text-accent" : "text-primary"} aria-hidden="true" />
        <span>Data: {uni.source || "open data"}</span>
        <span aria-hidden="true">·</span>
        <span>Last verified {verifiedAt ? fmtDate(uni.verifiedAt) : "—"}{staleDays !== null ? ` (${staleDays}d ago)` : ""}</span>
        {changes.length > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1"><History size={11} aria-hidden="true" /> {changes.length} recorded change{changes.length === 1 ? "" : "s"}: {changes.map((c) => fmtDate(c.date)).join(", ")}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>Community-maintained, non-authoritative — always confirm with the university before acting.</span>
        <span aria-hidden="true">·</span>
        <ReportOutdated uni={uni} />
      </footer>
    </div>
  );
}
