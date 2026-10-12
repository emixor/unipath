"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useApp, type Toast } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil } from "@/lib/api";
import { FX_TO_USD, fromUSD, rateLine } from "@/lib/fx";
import { PageBanner, EmptyState, SkeletonList, DeadlineChip } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Stat } from "@/components/ui-extra";
import { cn } from "@/lib/utils";
import {
  GraduationCap, Plus, Trash2, Landmark, Check, X as XIcon, Hourglass,
  ShieldCheck, Table2, Handshake, AlertCircle, GitCompareArrows, X, Coins,
  Scale, CalendarClock, CalendarX2, ShieldAlert, PenLine, Copy, Loader2,
} from "lucide-react";

type Offer = {
  id: string; universityId: string;
  university: { id: string; name: string; country: string; city: string; slug: string } | null;
  program: string; degree: string; intake: string;
  tuition: number; living: number; currency: string;
  scholarshipName: string; scholarshipAmount: number; scholarshipRenewable: boolean;
  conditional: boolean; decision: string; decideBy: string | null; notes: string;
  computed: {
    grossYear1USD: number; netYear1USD: number; netFourYearUSD: number; visaFundsUSD: number;
    aidUSD: number; gapYear1USD: number; gapNoAidYear1USD: number; gapIfConditionalFailsUSD: number;
    aidConditional: boolean; aidRenewable: boolean;
  };
};
type Conflict = { kind: "decision-clash" | "conditional-aid" | "no-deadline"; offerIds: string[]; detail: string };
type Summary = { cheapestId: string | null; richestId: string | null; nextDecisionId: string | null; conflicts: Conflict[] };
type AppealResult = { draft: string; engine: string; note: string };
type UniOption = { id: string; name: string; country: string; currency: string; tuitionIntl: number; livingCost: number };
type ParsedOffer = { parsed: Record<string, any>; found: string[]; missing: string[]; engine: string; note: string };

const CURRENCIES = Object.keys(FX_TO_USD);

const DECISIONS: { id: string; label: string; style: string }[] = [
  { id: "pending", label: "Holding", style: "bg-secondary text-secondary-foreground" },
  { id: "accepted", label: "Accepted", style: "bg-primary text-primary-foreground" },
  { id: "declined", label: "Declined", style: "bg-destructive/10 text-destructive" },
  { id: "waitlist", label: "Waitlist", style: "bg-accent/12 text-accent" },
];

export function OffersView() {
  const { go, toast } = useApp();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [summary, setSummary] = useState<Summary>({ cheapestId: null, richestId: null, nextDecisionId: null, conflicts: [] });
  const [addOpen, setAddOpen] = useState(false);
  const [unis, setUnis] = useState<UniOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // home-currency display — "" = USD as computed; set = convert for display
  const [homeCur, setHomeCur] = useState<string>("");
  const [curBusy, setCurBusy] = useState(false);

  // letter-import tab — paste, parse, confirm; the student stays the judge
  const [tab, setTab] = useState<"manual" | "letter">("manual");
  const [letter, setLetter] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parsed, setParsed] = useState<ParsedOffer | null>(null);

  // head-to-head compare — pick 2–3 offers, see every number next to each other
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  // aid appeal — draft only, the student sends it themselves
  const [appealOffer, setAppealOffer] = useState<Offer | null>(null);

  // scroll target for "Review offers" when a conflict can't open the compare dialog
  const offersGridRef = useRef<HTMLDivElement>(null);

  const empty = {
    universityId: "", program: "", degree: "bachelor", intake: "Fall 2027",
    tuition: "", living: "", currency: "USD", scholarshipName: "",
    scholarshipAmount: "", scholarshipRenewable: true, conditional: false,
    decideBy: "", notes: "",
  };
  const [form, setForm] = useState(empty);

  const load = () => api<{ offers: Offer[]; summary: Summary; homeCurrency?: string }>("/api/offers").then((r) => {
    setOffers(r.offers);
    setSummary({ ...r.summary, conflicts: r.summary.conflicts ?? [] });
    if (r.homeCurrency !== undefined) setHomeCur(r.homeCurrency);
    setCompareIds((ids) => ids.filter((id) => r.offers.some((o) => o.id === id))); // prune removed offers
    setCompareOpen((open) => open && r.offers.length >= 2);
  });
  useEffect(() => { load(); }, []);

  const setHomeCurrency = async (cur: string) => {
    setCurBusy(true);
    const prev = homeCur;
    setHomeCur(cur); // optimistic
    try {
      await api("/api/offers", { method: "PUT", body: { homeCurrency: cur } });
      toast({
        title: cur ? `Totals now read in ${cur}` : "Totals back in USD",
        body: cur ? `${rateLine(cur)} — the published static rate, so treat it as a ballpark. Your university's invoice is the truth.` : undefined,
        variant: "success",
      });
    } catch (e: any) {
      setHomeCur(prev);
      toast({ title: "Could not change currency", body: e.message, variant: "error" });
    } finally { setCurBusy(false); }
  };

  /** USD → display currency. Returns null when no conversion is active. */
  const conv = (usd: number): number | null => (homeCur && homeCur !== "USD" ? fromUSD(usd, homeCur) : null);
  /** USD → display string in the home currency (or plain USD when no conversion). */
  const show = (usd: number) => (conv(usd) !== null ? fmtMoney(conv(usd)!, homeCur) : fmtMoney(usd));

  const openAdd = () => {
    setForm(empty); setAddOpen(true); setTab("manual"); setLetter(""); setParsed(null);
    api<{ universities: UniOption[] }>("/api/universities?limit=200").then((r) => setUnis(r.universities)).catch(() => setUnis([]));
  };

  const parseLetter = async () => {
    if (letter.trim().length < 40) {
      toast({ title: "A little more text, please", body: "Paste the letter body — at least a few sentences.", variant: "error" });
      return;
    }
    setParsing(true); setParsed(null);
    try {
      const r = await api<ParsedOffer>("/api/ai", { method: "POST", body: { action: "parse-offer", text: letter } });
      setParsed(r);
    } catch (e: any) {
      toast({ title: "Could not read the letter", body: e.message, variant: "error" });
    } finally { setParsing(false); }
  };

  const useParsed = () => {
    if (!parsed) return;
    const p = parsed.parsed;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
    const uni = p.universityName
      ? unis.find((u) => norm(u.name) === norm(p.universityName)) ?? unis.find((u) => norm(u.name).includes(norm(p.universityName)) || norm(p.universityName).includes(norm(u.name)))
      : undefined;
    const degree = typeof p.degree === "string" && /master|phd|bachelor/.test(p.degree) ? (p.degree.includes("phd") ? "phd" : p.degree) : "bachelor";
    setForm((f) => ({
      ...f,
      ...(uni ? { universityId: uni.id, currency: uni.currency } : {}),
      currency: p.currency ?? (uni?.currency ?? f.currency),
      program: typeof p.program === "string" ? p.program : f.program,
      degree,
      intake: typeof p.intake === "string" ? p.intake : f.intake,
      tuition: p.tuition != null ? String(p.tuition) : f.tuition,
      living: p.living != null ? String(p.living) : f.living,
      scholarshipName: typeof p.scholarshipName === "string" ? p.scholarshipName : f.scholarshipName,
      scholarshipAmount: p.scholarshipAmount != null ? String(p.scholarshipAmount) : f.scholarshipAmount,
      scholarshipRenewable: p.scholarshipRenewable != null ? !!p.scholarshipRenewable : f.scholarshipRenewable,
      conditional: p.conditional != null ? !!p.conditional : f.conditional,
      decideBy: typeof p.decideBy === "string" ? p.decideBy : f.decideBy,
      notes: f.notes + (f.notes ? "\n" : "") + `Imported from your offer letter (${parsed.engine === "model" ? "AI read" : "pattern read"}) — verify against the official invoice.`,
    }));
    if (!uni && p.universityName) {
      toast({ title: `Couldn't match “${p.universityName}” in Atlas`, body: "Pick the university from the list yourself — the numbers carried over.", variant: "error" });
    }
    setTab("manual");
  };

  const pickUni = (id: string) => {
    const u = unis.find((x) => x.id === id);
    setForm((f) => ({
      ...f, universityId: id, currency: u?.currency ?? f.currency,
      tuition: u?.tuitionIntl ? String(u.tuitionIntl) : f.tuition,
      living: u?.livingCost ? String(u.livingCost) : f.living,
    }));
  };

  const create = async () => {
    if (!form.universityId || !form.program.trim()) {
      toast({ title: "A little more, please", body: "Choose a university and name the program.", variant: "error" });
      return;
    }
    setSaving(true);
    try {
      await api("/api/offers", {
        method: "POST",
        body: {
          ...form,
          tuition: Number(form.tuition) || 0,
          living: Number(form.living) || 0,
          scholarshipAmount: Number(form.scholarshipAmount) || 0,
          decideBy: form.decideBy || null,
        },
      });
      setAddOpen(false); await load();
      toast({ title: "Offer added", body: "Net costs computed — compare before you decide.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not add offer", body: e.message, variant: "error" });
    } finally { setSaving(false); }
  };

  const setDecision = async (o: Offer, decision: string) => {
    setBusyId(o.id);
    try {
      await api("/api/offers", { method: "PATCH", body: { id: o.id, decision } });
      await load();
      if (decision === "accepted") {
        toast({ title: `Accepted — ${o.university?.name}`, body: "Tell the community? Update your Command Center status too.", variant: "success" });
      }
    } finally { setBusyId(null); }
  };

  const remove = async (o: Offer) => {
    setBusyId(o.id);
    try {
      await api("/api/offers", { method: "DELETE", body: { id: o.id } });
      await load();
      toast({ title: "Offer removed" });
    } finally { setBusyId(null); }
  };

  const cheapest = useMemo(() => offers?.find((o) => o.id === summary.cheapestId) ?? null, [offers, summary]);
  const richest = useMemo(() => offers?.find((o) => o.id === summary.richestId) ?? null, [offers, summary]);
  const nextDec = useMemo(() => offers?.find((o) => o.id === summary.nextDecisionId) ?? null, [offers, summary]);

  const toggleCompare = (o: Offer) => {
    setCompareIds((ids) => {
      if (ids.includes(o.id)) return ids.filter((x) => x !== o.id);
      if (ids.length >= 3) {
        toast({ title: "Three offers is a honest head-to-head", body: "Unselect one first — more columns than that stop being readable.", variant: "error" });
        return ids;
      }
      return [...ids, o.id];
    });
  };
  const compareOffers = useMemo(
    () => (offers ?? []).filter((o) => compareIds.includes(o.id)),
    [offers, compareIds],
  );

  // Funding scenarios order: decisions you still owe (pending) and commitments
  // (accepted) surface first; waitlist/declined stay visible but sink. Stable
  // sort keeps the desk's own order inside each group.
  const scenarioOffers = useMemo(() => {
    const rank = (d: string) => (d === "pending" ? 0 : d === "accepted" ? 1 : 2);
    return [...(offers ?? [])].sort((a, b) => rank(a.decision) - rank(b.decision));
  }, [offers]);

  const reviewConflict = (c: Conflict) => {
    const ids = c.offerIds.filter((id) => (offers ?? []).some((o) => o.id === id));
    if (ids.length >= 2) {
      setCompareIds(ids.slice(0, 3));
      setCompareOpen(true);
    } else {
      offersGridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  useEffect(() => {
    if (!compareOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCompareOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compareOpen]);

  if (offers === null) return <div className="py-10"><SkeletonList rows={5} /></div>;

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Command Center" title="Decision desk"
        lede="Every offer on one table — year-one costs, renewable money, and the funds you'd need to show a consulate. Numbers are converted to USD with a published rate table; the labels tell you which offer wins on what, not an opaque score." >
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Button onClick={openAdd}><Plus size={14} className="mr-1.5" /> Add an offer</Button>
          {offers.length > 0 && (
            <div className="flex items-center gap-2">
              <Select value={homeCur || "USD"} onValueChange={(v) => setHomeCurrency(v === "USD" ? "" : v)} disabled={curBusy}>
                <SelectTrigger className="h-9 w-[210px] text-[12.5px]" aria-label="Show net totals in">
                  <Coins size={13} className="text-muted-foreground shrink-0" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USD">Totals in USD (as computed)</SelectItem>
                  {CURRENCIES.filter((c) => c !== "USD").map((c) => (
                    <SelectItem key={c} value={c}>Convert totals to {c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                <AlertCircle size={11} /> FX rates are approximations — always confirm with the university's own invoice.
              </span>
            </div>
          )}
        </div>
      </PageBanner>

      {offers.length === 0 ? (
        <EmptyState
          icon={Handshake}
          title="No offers on the desk yet"
          body="When an acceptance lands — scholarship or not — add it here. UniPath turns the letter's numbers into a four-year picture so you can decide with your family, not against the clock."
          action={<Button onClick={openAdd}><Plus size={14} className="mr-1.5" /> Add your first offer</Button>}
        />
      ) : (
        <>
          {/* summary strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <Stat value={offers.length} label={offers.length === 1 ? "offer on the desk" : "offers on the desk"} />
            <Stat value={cheapest ? (conv(cheapest.computed.netFourYearUSD) !== null ? fmtMoney(conv(cheapest.computed.netFourYearUSD)!, homeCur) : fmtMoney(cheapest.computed.netFourYearUSD)) : "—"}
              label={cheapest ? `lowest 4-yr net · ${cheapest.university?.name}` : "lowest 4-yr net"} accent={!!cheapest} />
            <Stat value={richest ? fmtMoney(Math.max(0, richest.computed.grossYear1USD - richest.computed.netYear1USD)) : "—"}
              label={richest ? `largest award · ${richest.university?.name}` : "largest award"} />
            <Stat value={nextDec ? `${daysUntil(nextDec.decideBy!)}d` : "—"}
              label={nextDec ? `decide ${nextDec.university?.name} by ${fmtDate(nextDec.decideBy)}` : "no decision deadlines"} accent={!!nextDec} />
          </div>

          {/* funding scenarios — year one, priced three ways, straight from the letters */}
          <section aria-label="Funding scenarios"
            className={cn("rounded-xl border hairline bg-card overflow-hidden", summary.conflicts.length > 0 ? "mb-6" : "mb-10")}>
            <div className="px-5 pt-5 pb-2">
              <h2 className="font-display text-xl font-semibold flex items-center gap-2"><Scale size={18} className="text-primary" /> Funding scenarios</h2>
              <p className="text-xs text-muted-foreground mt-1 max-w-3xl">
                The same year priced three ways — what the letter promises, what survives if conditional aid fails, and the no-aid ceiling.
                {homeCur && homeCur !== "USD" && <> All figures read in {homeCur}, converted at the published static rate ({rateLine(homeCur)}).</>}
              </p>
            </div>
            {/* desktop: the honest table */}
            <div className="hidden md:block overflow-x-auto mt-1">
              <table className="w-full text-[13px] min-w-[720px]">
                <thead>
                  <tr className="border-b hairline">
                    <th className="text-left px-5 py-3 w-[250px] font-medium text-muted-foreground align-top">Offer</th>
                    <th className="text-left px-4 py-3 w-44 font-medium text-muted-foreground align-top">
                      As offered{homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}
                      <div className="text-[10.5px] font-sans font-normal text-muted-foreground/80 mt-0.5 max-w-[190px]">Net year 1 after the award in the letter.</div>
                    </th>
                    <th className="text-left px-4 py-3 w-52 font-medium text-muted-foreground align-top">
                      If conditional aid fails{homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}
                      <div className="text-[10.5px] font-sans font-normal text-accent/80 mt-0.5 max-w-[210px]">Conditional money is not money yet — plan for it failing.</div>
                    </th>
                    <th className="text-left px-4 py-3 w-44 font-medium text-muted-foreground align-top">
                      No aid at all{homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}
                      <div className="text-[10.5px] font-sans font-normal text-muted-foreground/80 mt-0.5 max-w-[190px]">Tuition + living with zero aid — the honest ceiling.</div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y hairline">
                  {scenarioOffers.map((o) => (
                    <tr key={o.id}>
                      <td className="px-5 py-3">
                        <div className="font-medium truncate max-w-[230px]">{o.university?.name ?? "Unknown university"}</div>
                        <div className="text-[11px] text-muted-foreground truncate max-w-[230px]">{o.program}</div>
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {o.conditional && (
                            <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-accent/12 text-accent">conditional</span>
                          )}
                          {o.computed.aidRenewable && o.scholarshipAmount > 0 && (
                            <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">renewable</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{show(o.computed.netYear1USD)}</td>
                      <td className={cn("px-4 py-3 tabular-nums", o.computed.aidConditional && "text-accent font-semibold")}>
                        {show(o.computed.gapIfConditionalFailsUSD)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">{show(o.computed.gapNoAidYear1USD)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* mobile: same data, stacked cards */}
            <div className="md:hidden divide-y hairline">
              {scenarioOffers.map((o) => (
                <div key={o.id} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-[13.5px] truncate">{o.university?.name ?? "Unknown university"}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{o.program}</div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1 shrink-0 max-w-[45%]">
                      {o.conditional && (
                        <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-accent/12 text-accent">conditional</span>
                      )}
                      {o.computed.aidRenewable && o.scholarshipAmount > 0 && (
                        <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">renewable</span>
                      )}
                    </div>
                  </div>
                  <dl className="space-y-1 text-[13px]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">As offered</dt>
                      <dd className="font-medium tabular-nums">{show(o.computed.netYear1USD)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">If conditional aid fails</dt>
                      <dd className={cn("tabular-nums", o.computed.aidConditional && "text-accent font-semibold")}>{show(o.computed.gapIfConditionalFailsUSD)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">No aid at all</dt>
                      <dd className="tabular-nums text-muted-foreground">{show(o.computed.gapNoAidYear1USD)}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t hairline bg-secondary/30 text-[11px] text-muted-foreground flex items-start gap-1.5">
              <AlertCircle size={11} className="mt-0.5 shrink-0" />
              <span>Scenarios use only figures from your offer letters. Renewal terms live in the letter — read it before betting a year on conditional aid.</span>
            </div>
          </section>

          {/* conflicts — what the desk noticed; hidden entirely when the desk is clean */}
          {summary.conflicts.length > 0 && (
            <section aria-label="Conflicts to resolve" className="rounded-xl border border-accent/30 bg-accent/[0.06] p-5 mb-10">
              <div className="flex items-start gap-2.5">
                <ShieldAlert size={18} className="text-accent mt-0.5 shrink-0" />
                <div>
                  <h2 className="font-display text-lg font-semibold">Before you commit</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">What the desk noticed — each one is fixed with a date, a letter, or a phone call.</p>
                </div>
              </div>
              <ul className="mt-4 space-y-3">
                {summary.conflicts.map((c) => {
                  const Icon = c.kind === "decision-clash" ? CalendarClock : c.kind === "conditional-aid" ? ShieldAlert : CalendarX2;
                  const kindLabel = c.kind === "decision-clash" ? "Deadline clash" : c.kind === "conditional-aid" ? "Conditional aid" : "No deadline";
                  const involved = c.offerIds
                    .map((id) => (offers ?? []).find((o) => o.id === id))
                    .filter((o): o is Offer => !!o);
                  const names = involved.map((o) => o.university?.name ?? "an offer").join(" + ");
                  return (
                    <li key={`${c.kind}-${c.offerIds.join("-")}`} className="flex flex-wrap items-start gap-x-3 gap-y-2 text-[13px] leading-relaxed">
                      <span className="mt-0.5 shrink-0 rounded-full bg-accent/12 p-1.5 text-accent" aria-hidden="true"><Icon size={13} /></span>
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-accent">{kindLabel}</span>
                        <p>{c.detail}</p>
                        {names && <p className="text-[11px] text-muted-foreground mt-0.5">{names}</p>}
                      </div>
                      <Button size="sm" variant="outline"
                        className="h-7 text-[12px] border-accent/40 hover:bg-accent/10 hover:text-accent"
                        aria-label={`Review offers involved in: ${kindLabel}`}
                        onClick={() => reviewConflict(c)}>
                        Review offers
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* offer cards */}
          <div ref={offersGridRef} className="grid md:grid-cols-2 xl:grid-cols-3 gap-5 mb-10 scroll-mt-6">
            {offers.map((o) => {
              const isCheapest = o.id === summary.cheapestId && offers.length > 1;
              const isRichest = o.id === summary.richestId && offers.length > 1;
              const dec = DECISIONS.find((d) => d.id === o.decision) ?? DECISIONS[0];
              const days = o.decideBy ? daysUntil(o.decideBy) : null;
              return (
                <article key={o.id}
                  className={cn(
                    "relative rounded-xl border bg-card overflow-hidden transition-shadow hover:card-shadow",
                    isCheapest ? "border-primary/50" : "hairline",
                  )}>
                  {(isCheapest || isRichest) && (
                    <div className={cn("px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em]",
                      isCheapest ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground" /* falls through when both, cheapest wins */)}>
                      {isCheapest ? "Lowest 4-year net cost" : "Largest award"}
                    </div>
                  )}
                  <div className="p-5">
                    <div className="flex items-start gap-3 mb-1">
                      <GraduationCap size={18} className="text-primary mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <button onClick={() => go("university", { id: o.universityId })}
                          className="font-display text-lg font-semibold leading-tight text-left hover:text-primary transition-colors">
                          {o.university?.name ?? "Unknown university"}
                        </button>
                        <div className="text-xs text-muted-foreground">{o.university?.country} · {o.intake} · {o.degree}</div>
                      </div>
                      <span className={cn("ml-auto shrink-0 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full", dec.style)}>
                        {dec.label}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground mb-4 ml-[30px]">{o.program}{o.conditional && <span className="ml-2 text-accent font-medium">· conditional</span>}</p>

                    {/* cost rail */}
                    <div className="rounded-lg border hairline bg-secondary/30 divide-y hairline text-[13px] mb-4">
                      <div className="flex justify-between px-3.5 py-2">
                        <span className="text-muted-foreground">Tuition (yr 1)</span>
                        <span className="font-medium tabular-nums">{fmtMoney(o.tuition, o.currency)}</span>
                      </div>
                      <div className="flex justify-between px-3.5 py-2">
                        <span className="text-muted-foreground">Living (yr 1)</span>
                        <span className="font-medium tabular-nums">{fmtMoney(o.living, o.currency)}</span>
                      </div>
                      <div className="flex justify-between px-3.5 py-2">
                        <span className="text-muted-foreground inline-flex items-center gap-1">
                          <Landmark size={12} /> {o.scholarshipName || "Scholarship"}
                        </span>
                        <span className={cn("font-medium tabular-nums", o.scholarshipAmount > 0 && "text-accent")}>
                          {o.scholarshipAmount > 0 ? `−${fmtMoney(o.scholarshipAmount, o.currency)}` : "—"}
                          {o.scholarshipAmount > 0 && (
                            <span className="ml-1 text-[10px] text-muted-foreground font-normal">{o.scholarshipRenewable ? "/yr renewable" : "one-time"}</span>
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between px-3.5 py-2 bg-primary/5">
                        <span className="font-medium">Net yr 1{homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}</span>
                        <span className="text-right">
                          <span className="font-semibold tabular-nums text-primary block">
                            {conv(o.computed.netYear1USD) !== null ? fmtMoney(conv(o.computed.netYear1USD)!, homeCur) : fmtMoney(o.computed.netYear1USD)}
                          </span>
                          {conv(o.computed.netYear1USD) !== null && (
                            <span className="text-[10.5px] text-muted-foreground tabular-nums">≈ {fmtMoney(o.computed.netYear1USD)} original</span>
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between px-3.5 py-2">
                        <span className="text-muted-foreground">4-year net{homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}</span>
                        <span className="text-right">
                          <span className="font-semibold tabular-nums block">
                            {conv(o.computed.netFourYearUSD) !== null ? fmtMoney(conv(o.computed.netFourYearUSD)!, homeCur) : fmtMoney(o.computed.netFourYearUSD)}
                          </span>
                          {conv(o.computed.netFourYearUSD) !== null && (
                            <span className="text-[10.5px] text-muted-foreground tabular-nums">≈ {fmtMoney(o.computed.netFourYearUSD)} original</span>
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between px-3.5 py-2">
                        <span className="text-muted-foreground inline-flex items-center gap-1 whitespace-nowrap"><ShieldCheck size={12} /> visa funds to show</span>
                        <span className="text-right">
                          <span className="font-medium tabular-nums block">≈ {conv(o.computed.visaFundsUSD) !== null ? fmtMoney(conv(o.computed.visaFundsUSD)!, homeCur) : fmtMoney(o.computed.visaFundsUSD)}</span>
                          {conv(o.computed.visaFundsUSD) !== null && (
                            <span className="text-[10.5px] text-muted-foreground tabular-nums">≈ {fmtMoney(o.computed.visaFundsUSD)} original</span>
                          )}
                        </span>
                      </div>
                    </div>

                    {o.notes && <p className="text-xs text-muted-foreground mb-4 leading-relaxed">{o.notes}</p>}

                    <div className="flex items-center gap-2 flex-wrap">
                      {days !== null && o.decision === "pending" && <DeadlineChip days={days} />}
                      <div className="ml-auto flex items-center gap-1.5">
                        <Button size="sm" variant="outline"
                          aria-pressed={compareIds.includes(o.id)}
                          className={cn(compareIds.includes(o.id) && "border-primary/60 text-primary bg-primary/5")}
                          onClick={() => toggleCompare(o)}>
                          <GitCompareArrows size={13} className="mr-1" />
                          {compareIds.includes(o.id) ? "Comparing" : "Compare"}
                        </Button>
                        {o.decision !== "accepted" && (
                          <Button size="sm" disabled={busyId === o.id} onClick={() => setDecision(o, "accepted")}>
                            <Check size={13} className="mr-1" /> Accept
                          </Button>
                        )}
                        {o.decision !== "declined" && (
                          <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => setDecision(o, "declined")}>
                            <XIcon size={13} className="mr-1" /> Decline
                          </Button>
                        )}
                        {o.decision !== "pending" && (
                          <Button size="sm" variant="ghost" disabled={busyId === o.id} onClick={() => setDecision(o, "pending")}>
                            <Hourglass size={13} className="mr-1" /> Hold
                          </Button>
                        )}
                        {(o.decision === "accepted" || o.decision === "pending") && (
                          <Button size="sm" variant="ghost" disabled={busyId === o.id}
                            onClick={() => setAppealOffer(o)}
                            aria-label={`Draft aid appeal for ${o.university?.name ?? "this offer"}`}>
                            <PenLine size={13} className="mr-1" /> Draft aid appeal
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="text-destructive px-2" disabled={busyId === o.id} onClick={() => remove(o)} aria-label="Remove offer">
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* comparison table */}
          {offers.length >= 2 && (
            <section aria-label="Side-by-side comparison" className="mb-10">
              <h2 className="font-display text-xl font-semibold mb-1 flex items-center gap-2"><Table2 size={17} className="text-primary" /> Side by side</h2>
              <p className="text-xs text-muted-foreground mb-4">
                Best value in each row is tinted — it means lowest cost, not best school.
                {homeCur && homeCur !== "USD" && <> Converted at the published static rate ({rateLine(homeCur)}); min/max tints are identical in any currency.</>}
              </p>
              <div className="rounded-xl border hairline bg-card overflow-x-auto">
                <table className="w-full text-[13px] min-w-[560px]">
                  <thead>
                    <tr className="border-b hairline">
                      <th className="text-left px-4 py-3 font-medium text-muted-foreground w-44">Row</th>
                      {offers.map((o) => (
                        <th key={o.id} className="text-left px-4 py-3 font-display font-semibold">
                          <button onClick={() => go("university", { id: o.universityId })} className="hover:text-primary transition-colors">{o.university?.name}</button>
                          <div className="text-[11px] font-sans font-normal text-muted-foreground">{o.program}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y hairline">
                    {([
                      { label: `Net yr 1${homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}`, get: (o: Offer) => o.computed.netYear1USD, fmt: (v: number) => (conv(v) !== null ? fmtMoney(conv(v)!, homeCur) : fmtMoney(v)), best: "min" },
                      { label: `4-year net${homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}`, get: (o: Offer) => o.computed.netFourYearUSD, fmt: (v: number) => (conv(v) !== null ? fmtMoney(conv(v)!, homeCur) : fmtMoney(v)), best: "min" },
                      { label: `Award (yr 1${homeCur && homeCur !== "USD" ? `, ${homeCur}` : ", USD"})`, get: (o: Offer) => Math.round(o.computed.grossYear1USD - o.computed.netYear1USD), fmt: (v: number) => (v > 0 ? (conv(v) !== null ? fmtMoney(conv(v)!, homeCur) : fmtMoney(v)) : "—"), best: "max" },
                      { label: `Visa funds${homeCur && homeCur !== "USD" ? ` (${homeCur})` : " (USD)"}`, get: (o: Offer) => o.computed.visaFundsUSD, fmt: (v: number) => `≈ ${conv(v) !== null ? fmtMoney(conv(v)!, homeCur) : fmtMoney(v)}`, best: "min" },
                      { label: "Renewable money", get: (o: Offer) => (o.scholarshipRenewable && o.scholarshipAmount > 0 ? 1 : 0), fmt: (v: number) => (v ? "yes" : "no"), best: "max" },
                      { label: "Conditional", get: (o: Offer) => (o.conditional ? 1 : 0), fmt: (v: number) => (v ? "yes" : "no"), best: "min" },
                    ] as const).map((row) => {
                      const vals = offers.map(row.get);
                      const best = row.best === "min" ? Math.min(...vals) : Math.max(...vals);
                      const tie = vals.every((v) => v === best);
                      return (
                        <tr key={row.label}>
                          <td className="px-4 py-2.5 text-muted-foreground">{row.label}</td>
                          {offers.map((o, i) => (
                            <td key={o.id} className={cn("px-4 py-2.5 tabular-nums",
                              !tie && vals[i] === best && (row.best === "min" ? "bg-primary/8 text-primary font-semibold" : "bg-accent/10 text-accent font-semibold"))}>
                              {row.fmt(vals[i])}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* decision guidance */}
          <div className="rounded-xl border hairline bg-secondary/30 p-5 text-[13px] leading-relaxed max-w-3xl">
            <p className="font-medium mb-1.5">How to choose — UniPath's honest take</p>
            <p className="text-muted-foreground">
              Cost matters, but so do: whether the money renews (keep that GPA threshold in writing), visa proof arithmetic,
              housing reality in the city, and whether the department teaches the thing you actually want to build.
              Run the gap analysis in the <button onClick={() => go("counselor")} className="text-primary underline underline-offset-2 hover:text-primary/80">AI Counselor</button>,
              and talk it through with a mentor in <button onClick={() => go("people")} className="text-primary underline underline-offset-2 hover:text-primary/80">Discover People</button> before you accept.
            </p>
          </div>
        </>
      )}

      {/* floating compare bar */}
      {compareIds.length > 0 && !compareOpen && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 animate-rise">
          <div className="flex items-center gap-3 rounded-full border hairline bg-card pl-5 pr-2 py-2 card-shadow">
            <span className="text-[12.5px] text-muted-foreground whitespace-nowrap">
              <span className="font-semibold text-foreground tabular-nums">{compareIds.length}</span> selected
              {compareIds.length === 1 && " — pick one more"}
            </span>
            <Button size="sm" disabled={compareIds.length < 2} onClick={() => setCompareOpen(true)}>
              <GitCompareArrows size={13} className="mr-1.5" /> Compare side by side
            </Button>
            <Button size="sm" variant="ghost" aria-label="Clear comparison" className="px-2" onClick={() => setCompareIds([])}>
              <X size={14} />
            </Button>
          </div>
        </div>
      )}

      {/* head-to-head compare dialog */}
      {compareOpen && compareOffers.length >= 2 && (
        <CompareDialog offers={compareOffers} onClose={() => setCompareOpen(false)} go={go} homeCur={homeCur} />
      )}

      {/* aid appeal draft dialog — draft only, nothing is ever sent */}
      {appealOffer && (
        <AppealDialog key={appealOffer.id} offer={appealOffer} toast={toast} onClose={() => setAppealOffer(null)} />
      )}

      {/* add-offer dialog */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Add an offer" onClick={() => setAddOpen(false)}>
          <div className="bg-card rounded-xl border hairline p-6 w-full max-w-lg space-y-4 card-shadow animate-rise my-8" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="font-display text-xl font-semibold">Add an offer</h3>
              <p className="text-xs text-muted-foreground mt-1">Numbers come from the letter — leave scholarship at zero if there isn't one. Nothing is wrong.</p>
            </div>
            <div className="flex rounded-lg border hairline p-0.5 bg-secondary/40" role="tablist" aria-label="How to add the offer">
              {([
                { id: "manual", label: "Fill manually" },
                { id: "letter", label: "Paste the letter" },
              ] as const).map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                  className={cn("flex-1 text-[12.5px] font-medium py-1.5 rounded-md transition-colors", tab === t.id ? "bg-card card-shadow text-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {t.label}
                </button>
              ))}
            </div>
            {tab === "letter" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="of-letter">The offer letter, pasted as text</Label>
                  <Textarea id="of-letter" value={letter} onChange={(e) => setLetter(e.target.value)}
                    className="min-h-[180px] font-serif text-[13.5px] leading-[1.8] bg-secondary/20"
                    placeholder={`Dear Amara Okafor,\n\nCongratulations! Arizona State University is pleased to offer you admission to the Computer Science program for Fall 2027. Annual tuition is $35,280 and estimated living costs are $14,000 per year. You have been awarded the New American University Scholarship of $14,500 per year, renewable with a 3.0 GPA. Please confirm your decision by May 1, 2027…`} />
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={parseLetter} disabled={parsing}>
                    {parsing ? "Reading…" : "Read the letter"}
                  </Button>
                  <span className="text-[11px] text-muted-foreground">Nothing is saved from here until you confirm.</span>
                </div>
                {parsed && (
                  <div className="rounded-lg border hairline bg-card p-3.5 animate-rise space-y-2.5">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className={cn("font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full", parsed.engine === "model" ? "bg-primary/10 text-primary" : "bg-secondary text-secondary-foreground")}>
                        {parsed.engine === "model" ? "AI read" : "pattern read"}
                      </span>
                      <span className="text-muted-foreground">{parsed.found.length} of {parsed.found.length + parsed.missing.length} fields found</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px]">
                      {[
                        ["University", parsed.parsed.universityName], ["Program", parsed.parsed.program],
                        ["Intake", parsed.parsed.intake], ["Currency", parsed.parsed.currency],
                        ["Tuition/yr", parsed.parsed.tuition], ["Living/yr", parsed.parsed.living],
                        ["Scholarship", parsed.parsed.scholarshipName], ["Award/yr", parsed.parsed.scholarshipAmount],
                        ["Conditional", parsed.parsed.conditional ? "yes" : undefined], ["Decide by", parsed.parsed.decideBy],
                      ].map(([k, v]) => (
                        <div key={k as string} className="flex justify-between gap-2 border-b hairline pb-1">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className={cn("text-right truncate", v == null ? "text-muted-foreground/50" : "font-medium tabular-nums")}>{v == null ? "—" : String(v)}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">{parsed.note}</p>
                    <Button size="sm" onClick={useParsed}>Use these values — check before saving</Button>
                  </div>
                )}
              </div>
            ) : (
            <div className="space-y-4">
              <Label>University</Label>
              <Select value={form.universityId || undefined} onValueChange={pickUni}>
                <SelectTrigger aria-label="University"><SelectValue placeholder={unis.length ? "Search and select…" : "Loading universities…"} /></SelectTrigger>
                <SelectContent className="max-h-64">
                  {unis.map((u) => <SelectItem key={u.id} value={u.id}>{u.name} · {u.country}</SelectItem>)}
                </SelectContent>
              </Select>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="of-program">Program</Label>
                <Input id="of-program" value={form.program} onChange={(e) => setForm({ ...form, program: e.target.value })} placeholder="Computer Science" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="of-intake">Intake</Label>
                <Input id="of-intake" value={form.intake} onChange={(e) => setForm({ ...form, intake: e.target.value })} placeholder="Fall 2027" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="of-tuition">Tuition / yr</Label>
                <Input id="of-tuition" type="number" min="0" value={form.tuition} onChange={(e) => setForm({ ...form, tuition: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="of-living">Living / yr</Label>
                <Input id="of-living" type="number" min="0" value={form.living} onChange={(e) => setForm({ ...form, living: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="of-cur">Currency</Label>
                <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v })}>
                  <SelectTrigger id="of-cur"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-56">{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="of-sch-name">Scholarship name</Label>
                <Input id="of-sch-name" value={form.scholarshipName} onChange={(e) => setForm({ ...form, scholarshipName: e.target.value })} placeholder="e.g. New American University" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="of-sch-amt">Award / yr</Label>
                <Input id="of-sch-amt" type="number" min="0" value={form.scholarshipAmount} onChange={(e) => setForm({ ...form, scholarshipAmount: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-5 text-[13px]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <Checkbox checked={form.scholarshipRenewable} onCheckedChange={(v) => setForm({ ...form, scholarshipRenewable: !!v })} />
                Renewable each year
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <Checkbox checked={form.conditional} onCheckedChange={(v) => setForm({ ...form, conditional: !!v })} />
                Conditional offer
              </label>
              <div className="ml-auto space-y-1.5">
                <Label htmlFor="of-by" className="text-xs text-muted-foreground">Decide by</Label>
                <Input id="of-by" type="date" value={form.decideBy} onChange={(e) => setForm({ ...form, decideBy: e.target.value })} className="h-8" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="of-notes">Notes</Label>
              <Textarea id="of-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Housing deadline, GPA renewal threshold, who you asked about it…" className="min-h-[64px]" />
            </div>
            </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={create} disabled={saving}>{saving ? "Adding…" : "Add offer"}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ————— Head-to-head compare —————
 * 2–3 offers the student picked themselves, every field on one table.
 * Number rows highlight the best value with the same tint language as the
 * static side-by-side table (primary = lowest cost, accent = largest award).
 */
function CompareDialog({ offers, onClose, go, homeCur }: { offers: Offer[]; onClose: () => void; go: (view: any, params?: Record<string, string>) => void; homeCur: string }) {
  const active = homeCur && homeCur !== "USD";
  const conv = (usd: number): number | null => (active ? fromUSD(usd, homeCur) : null);
  const show = (usd: number) => (conv(usd) !== null ? fmtMoney(conv(usd)!, homeCur) : fmtMoney(usd));
  const rows: {
    label: string;
    get: (o: Offer) => string;
    num?: { get: (o: Offer) => number; best: "min" | "max" };
    sub?: (o: Offer) => string | null;
  }[] = [
    { label: "Status", get: (o) => DECISIONS.find((d) => d.id === o.decision)?.label ?? "Holding" },
    { label: "Program", get: (o) => o.program, sub: (o) => `${o.degree} · ${o.intake}` },
    { label: "Decide by", get: (o) => (o.decideBy ? fmtDate(o.decideBy) : "no date set"), sub: (o) => (o.decideBy ? `${daysUntil(o.decideBy)} days from now` : null) },
    // tuition & living stay in the offer's own currency — never highlighted,
    // because cross-currency "best" would be dishonest (the honesty rule).
    { label: "Tuition / yr", get: (o) => fmtMoney(o.tuition, o.currency) },
    { label: "Living / yr", get: (o) => fmtMoney(o.living, o.currency) },
    {
      label: "Scholarship",
      get: (o) => (o.scholarshipAmount > 0 ? `−${fmtMoney(o.scholarshipAmount, o.currency)}` : "—"),
      sub: (o) => (o.scholarshipAmount > 0 ? `${o.scholarshipName || "Award"} · ${o.scholarshipRenewable ? "renewable / yr" : "one-time"}` : null),
      num: { get: (o) => Math.round(o.computed.grossYear1USD - o.computed.netYear1USD), best: "max" },
    },
    { label: active ? `Net year 1 (${homeCur})` : "Net year 1 (USD)", get: (o) => show(o.computed.netYear1USD), sub: (o) => (conv(o.computed.netYear1USD) !== null ? `≈ ${fmtMoney(o.computed.netYear1USD)} original` : null), num: { get: (o) => o.computed.netYear1USD, best: "min" } },
    { label: active ? `4-year net (${homeCur})` : "4-year net (USD)", get: (o) => show(o.computed.netFourYearUSD), sub: (o) => (conv(o.computed.netFourYearUSD) !== null ? `≈ ${fmtMoney(o.computed.netFourYearUSD)} original` : null), num: { get: (o) => o.computed.netFourYearUSD, best: "min" } },
    { label: "Visa funds to show", get: (o) => `≈ ${show(o.computed.visaFundsUSD)}`, num: { get: (o) => o.computed.visaFundsUSD, best: "min" } },
    { label: "Conditional", get: (o) => (o.conditional ? "yes — read the letter carefully" : "unconditional") },
    { label: "Notes", get: (o) => (o.notes ? o.notes.split("\n")[0] : "—") },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Compare offers side by side" onClick={onClose}>
      <div className="bg-card rounded-xl border hairline w-full max-w-4xl card-shadow animate-rise my-8" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b hairline flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-semibold">Head to head</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Tinted cells win the row — lowest cost or largest award, never a verdict on the school.
            </p>
          </div>
          <Button size="sm" variant="ghost" aria-label="Close comparison" onClick={onClose} className="px-2"><X size={16} /></Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px] table-editorial" style={{ minWidth: Math.max(560, 200 + offers.length * 190) }}>
            <thead>
              <tr className="border-b hairline">
                <th className="text-left px-4 py-3 w-40 th-micro">Field</th>
                {offers.map((o) => (
                  <th key={o.id} className="text-left px-4 py-3 font-display font-semibold align-top">
                    <button onClick={() => go("university", { id: o.universityId })} className="hover:text-primary transition-colors leading-tight">
                      {o.university?.name ?? "Unknown university"}
                    </button>
                    <div className="text-[11px] font-sans font-normal text-muted-foreground mt-0.5">{o.university?.country}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y hairline">
              {rows.map((row) => {
                let best: number | null = null;
                if (row.num) {
                  const vals = offers.map(row.num.get);
                  best = row.num.best === "min" ? Math.min(...vals) : Math.max(...vals);
                }
                const tie = row.num && best !== null && offers.map(row.num.get).every((v) => v === best);
                return (
                  <tr key={row.label} className="align-top">
                    <td className="px-4 py-2.5 text-muted-foreground whitespace-nowrap">{row.label}</td>
                    {offers.map((o, i) => {
                      const wins = row.num && !tie && best !== null && row.num!.get(o) === best;
                      return (
                        <td key={o.id} className={cn("px-4 py-2.5",
                          wins && (row.num!.best === "min" ? "bg-primary/[0.07] text-primary font-semibold" : "bg-accent/10 text-accent font-semibold"),
                          row.num && "tabular-nums")}>
                          <div>{row.get(o)}</div>
                          {row.sub?.(o) && <div className="text-[11px] text-muted-foreground font-normal mt-0.5">{row.sub!(o)}</div>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-6 py-3.5 border-t hairline flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><AlertCircle size={11} /> {active ? `Conversions use the published static rate (${rateLine(homeCur)}) — confirm with each university's own invoice.` : "FX conversions are approximations from the published rate table — confirm with each university's own invoice."}</span>
          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={11} /> visa funds = the number a consulate wants to see, not what you'll spend.</span>
        </div>
      </div>
    </div>
  );
}

/* ————— Aid appeal draft —————
 * Grounded in the offer's stored figures — the same numbers the desk computed
 * from. The model (or its rule-based fallback) writes a starting draft; the
 * student edits it and sends it themselves. There is no send button here by
 * design: UniPath never contacts an aid office on anyone's behalf.
 */
function AppealDialog({ offer, toast, onClose }: { offer: Offer; toast: (t: Omit<Toast, "id">) => void; onClose: () => void }) {
  const [changed, setChanged] = useState("");
  const [tone, setTone] = useState<"warm" | "factual">("warm");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AppealResult | null>(null);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chars = changed.trim().length;
  const ready = chars >= 20;

  const draftIt = async () => {
    if (!ready || loading) return;
    setLoading(true); setCopied(false);
    try {
      const r = await api<AppealResult>("/api/ai", {
        method: "POST",
        body: { action: "appeal-draft", offerId: offer.id, newInformation: changed.trim(), tone },
      });
      setResult(r); setDraft(r.draft);
    } catch (e: any) {
      toast({ title: "Could not draft the appeal", body: e.message, variant: "error" });
    } finally { setLoading(false); }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      toast({ title: "Draft copied", body: "Paste it into your own email — after checking every figure against the official invoice.", variant: "success" });
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      toast({ title: "Clipboard unavailable", body: "Select the draft text and copy it manually.", variant: "error" });
    }
  };

  const aidLine = offer.scholarshipAmount > 0
    ? `${offer.scholarshipName || "Scholarship"} ${fmtMoney(offer.scholarshipAmount, offer.currency)}${offer.scholarshipRenewable ? " / yr renewable" : " one-time"}`
    : "no scholarship recorded";

  return (
    <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Draft an aid appeal" onClick={onClose}>
      <div className="bg-card rounded-xl border hairline p-6 w-full max-w-lg space-y-4 card-shadow animate-rise my-8" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-semibold">Draft an aid appeal</h3>
            <p className="text-xs text-muted-foreground mt-1">For the aid office at {offer.university?.name ?? "the university"}. UniPath writes nothing into your outbox — you copy, edit, and send.</p>
          </div>
          <Button size="sm" variant="ghost" aria-label="Close appeal draft" onClick={onClose} className="px-2 shrink-0"><X size={16} /></Button>
        </div>

        {/* the offer as stored — no invented figures, ever */}
        <div className="rounded-lg border hairline bg-secondary/30 px-3.5 py-3 text-[12.5px] leading-relaxed">
          <div className="font-medium">{offer.program} · {offer.degree} · {offer.intake}</div>
          <div className="text-muted-foreground">
            Tuition {fmtMoney(offer.tuition, offer.currency)} / yr · {aidLine}
            {offer.conditional && <span className="text-accent font-medium"> · conditional</span>}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="ap-changed">What has changed?</Label>
            <span className={cn("text-[11px] tabular-nums", ready ? "text-primary" : "text-muted-foreground")} aria-live="polite">{chars}/20 min</span>
          </div>
          <Textarea id="ap-changed" value={changed} onChange={(e) => setChanged(e.target.value)} disabled={loading}
            className="min-h-[100px]" aria-label="What has changed"
            placeholder="e.g. My father's workplace closed in March and our household income dropped by about 40% — I can send documentation." />
          <p className="text-[11px] text-muted-foreground">One concrete, documentable change beats three vague ones — aid offices respond to specifics.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ap-tone">Tone</Label>
          <Select value={tone} onValueChange={(v) => setTone(v === "factual" ? "factual" : "warm")}>
            <SelectTrigger id="ap-tone" aria-label="Appeal tone"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="warm">Warm — human first, facts close behind</SelectItem>
              <SelectItem value="factual">Factual — numbers and dates, plainly</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button onClick={draftIt} disabled={!ready || loading} className="w-full">
          {loading ? (<><Loader2 size={13} className="mr-1.5 animate-spin" /> Drafting…</>) : result ? "Redraft with this information" : "Draft the appeal"}
        </Button>
        {!ready && (
          <p className="text-[11px] text-muted-foreground text-center">Describe the change in at least 20 characters to unlock drafting.</p>
        )}

        {result && (
          <div className="rounded-lg border hairline bg-card p-3.5 space-y-2.5 animate-rise" aria-live="polite">
            <div className="flex items-center gap-2">
              <span className={cn("text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full", result.engine === "model" ? "bg-primary/10 text-primary" : "bg-secondary text-secondary-foreground")}>
                {result.engine === "model" ? "AI model" : "Rule-based draft"}
              </span>
              <Button size="sm" variant="outline" className="ml-auto h-7 text-[12px]" onClick={copy} aria-label="Copy draft to clipboard">
                <Copy size={12} className="mr-1" /> {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Editable appeal draft"
              className="min-h-[200px] font-serif text-[13px] leading-[1.75] bg-secondary/20" />
            <p className="text-[11px] text-muted-foreground flex items-start gap-1.5">
              <AlertCircle size={11} className="mt-0.5 shrink-0" />
              <span>Draft only — you send it yourself. Check every figure against the official invoice.</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
