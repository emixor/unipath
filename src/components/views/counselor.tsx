"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, EmptyState } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Sparkles, Microscope, Gauge, PenTool, Mic2, Target, Route, Info, Bot, Cpu, FileLock2, CheckCircle2, PenLine } from "lucide-react";
import type { University } from "@/lib/types";
import { cn } from "@/lib/utils";

type AiResult = any;

/* ————————————————————————————————————————————————————————————————
 * CoachNarrative — the model's free-form coaching text, rendered as
 * structured blocks instead of a wall of italics. Understands the
 * prompt shape ("Honest read / What works / What to revise" with
 * "- Line n:" bullets) and degrades gracefully to prose paragraphs
 * for anything else. Pure client-side parsing — no second model call.
 * ————————————————————————————————————————————————————————————— */
function parseNarrative(raw: string): { lead: string | null; works: string[]; revise: string[]; prose: string[] } {
  const text = raw.replace(/\s+/g, " ").replace(/\*+/g, "").replace(/#{1,3}\s/g, "").trim();
  // Locate section labels by index; everything between them belongs to the
  // preceding section — index slicing, so no lossy rebuild / duplicated prose.
  const findLabel = (label: string) => {
    const i = text.search(new RegExp(label, "i"));
    return i < 0 ? -1 : i;
  };
  const afterColon = (idx: number) => {
    const c = text.indexOf(":", idx);
    return c < 0 ? idx : c + 1;
  };
  const worksIdx = findLabel("What works\\s*:");
  const reviseIdx = findLabel("What to revise\\s*:");
  const leadIdx = findLabel("Honest read\\s*:");
  const nextLabelAfter = (from: number) => {
    const candidates = [worksIdx, reviseIdx].filter((i) => i > from);
    return candidates.length ? Math.min(...candidates) : text.length;
  };
  const leadBody = leadIdx >= 0 ? text.slice(afterColon(leadIdx), nextLabelAfter(leadIdx)).trim() : null;
  const worksBody = worksIdx >= 0 ? text.slice(afterColon(worksIdx), reviseIdx > worksIdx ? reviseIdx : text.length).trim() : null;
  const reviseBody = reviseIdx >= 0 ? text.slice(afterColon(reviseIdx)).trim() : null;
  const bullets = (body: string | null) =>
    body
      ? body
          .split(/\s(?=-\s)|(?=Line \d+\s*:)/)
          .map((b) => b.replace(/^[-•*–]\s*/, "").replace(/[-•*–]\s*$/, "").trim())
          .filter((b) => b.length > 2)
      : [];
  const works = bullets(worksBody);
  const revise = bullets(reviseBody);
  // lead: the labeled honest read, or whatever came before the first label
  const labeled = [leadIdx, worksIdx, reviseIdx].filter((i) => i >= 0);
  const firstIdx = labeled.length ? Math.min(...labeled) : -1;
  const prelude = leadIdx < 0 && firstIdx > 0 ? text.slice(0, firstIdx).trim() : null;
  const lead = leadBody ?? (prelude && prelude.length > 8 ? prelude.replace(/^[-•*]\s*/, "") : null);
  const structured = !!(lead || works.length || revise.length);
  // Unparseable input degrades gracefully to plain prose.
  return structured ? { lead, works, revise, prose: [] } : { lead: null, works: [], revise: [], prose: [text] };
}

function CoachNarrative({ text, className }: { text: string; className?: string }) {
  const parsed = useMemo(() => parseNarrative(text), [text]);
  if (!parsed.lead && !parsed.works.length && !parsed.revise.length && !parsed.prose.length) return null;
  return (
    <div className={cn("mt-4 space-y-3.5", className)} data-testid="coach-narrative">
      {parsed.lead && (
        <div className="border-l-2 border-accent pl-4 font-display italic text-[15px] leading-relaxed">
          {parsed.lead}
        </div>
      )}
      {parsed.works.length > 0 && (
        <div className="rounded-lg border border-primary/20 bg-primary/[0.04] p-3.5">
          <div className="flex items-center gap-1.5 mb-2 text-[11px] uppercase tracking-[0.14em] font-semibold text-primary">
            <CheckCircle2 size={12} /> What works
          </div>
          <ul className="space-y-1.5 text-[13.5px] leading-relaxed">
            {parsed.works.map((w, i) => (
              <li key={i} className="flex gap-2"><span className="text-primary mt-0.5 shrink-0">✓</span><span>{w}</span></li>
            ))}
          </ul>
        </div>
      )}
      {parsed.revise.length > 0 && (
        <div className="rounded-lg border border-accent/25 bg-accent/[0.05] p-3.5">
          <div className="flex items-center gap-1.5 mb-2 text-[11px] uppercase tracking-[0.14em] font-semibold text-accent">
            <PenLine size={12} /> What to revise
          </div>
          <ul className="space-y-2 text-[13.5px] leading-relaxed">
            {parsed.revise.map((r, i) => {
              const m = r.match(/^(Line\s*\d+)\s*[:–—-]\s*(.*)$/i);
              return (
                <li key={i} className="flex gap-2">
                  <span className="text-accent mt-0.5 shrink-0">→</span>
                  <span>
                    {m ? (<><span className="font-semibold text-accent/90 mr-1.5">{m[1].replace(/\s+/, "\u00a0")}</span>{m[2]}</>) : r}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {parsed.prose.map((p, i) => (
        <p key={i} className="text-[13.5px] text-foreground/80 leading-relaxed">{p}</p>
      ))}
    </div>
  );
}

export function CounselorView() {
  const { user } = useApp();
  const [modelAvailable, setModelAvailable] = useState<boolean | null>(null);
  const [unis, setUnis] = useState<University[]>([]);

  useEffect(() => {
    api<{ modelAvailable: boolean }>("/api/ai").then((r) => setModelAvailable(r.modelAvailable)).catch(() => setModelAvailable(false));
    api<{ universities: University[] }>("/api/universities").then((r) => setUnis(r.universities)).catch(() => {});
  }, []);

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Path" title="AI Counselor — assists, never replaces"
        lede="Every tool below explains its reasoning. The coach critiques essays but refuses to write them. Chances are explained estimates with confidence bands, never verdicts. All sessions are saved and exportable." >
        <div className="mt-4 inline-flex items-center gap-2 rounded-full border hairline bg-card px-3.5 py-1.5 text-xs">
          {modelAvailable === null ? <Cpu size={13} className="animate-pulse" /> : modelAvailable ? <><Bot size={13} className="text-primary" /> Language model connected — richer narrative feedback enabled</> : <><Cpu size={13} className="text-accent" /> No model configured — running honest rule-based engine (pluggable adapter: add an OpenAI-compatible endpoint anytime)</>}
        </div>
      </PageBanner>

      <Tabs defaultValue="audit">
        <TabsList className="mb-6 flex-wrap h-auto">
          <TabsTrigger value="audit"><Microscope size={14} className="mr-1.5" /> Profile audit</TabsTrigger>
          <TabsTrigger value="estimate"><Gauge size={14} className="mr-1.5" /> Admission estimate</TabsTrigger>
          <TabsTrigger value="essay"><PenTool size={14} className="mr-1.5" /> Essay coach</TabsTrigger>
          <TabsTrigger value="interview"><Mic2 size={14} className="mr-1.5" /> Mock interview</TabsTrigger>
          <TabsTrigger value="gap"><Target size={14} className="mr-1.5" /> Gap analysis</TabsTrigger>
        </TabsList>

        <TabsContent value="audit"><AuditTool user={user} /></TabsContent>
        <TabsContent value="estimate"><EstimateTool unis={unis} /></TabsContent>
        <TabsContent value="essay"><EssayTool /></TabsContent>
        <TabsContent value="interview"><InterviewTool unis={unis} /></TabsContent>
        <TabsContent value="gap"><GapTool unis={unis} /></TabsContent>
      </Tabs>
    </div>
  );
}

function EngineTag({ engine }: { engine: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[10.5px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-full ${engine === "model" ? "bg-primary/10 text-primary" : "bg-secondary text-secondary-foreground"}`}>
      {engine === "model" ? <Bot size={10} /> : <Cpu size={10} />} {engine === "model" ? "AI model" : "rule-based"}
    </span>
  );
}

function AuditTool({ user }: { user: any }) {
  const { toast } = useApp();
  const [result, setResult] = useState<AiResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try { setResult(await api("/api/ai", { method: "POST", body: { action: "audit" } })); }
    catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <div className="rounded-xl border hairline bg-card p-6">
        <h3 className="font-display text-lg font-semibold mb-1.5">Profile-strength audit</h3>
        <p className="text-sm text-muted-foreground mb-4">Seven weighted factors across academics, portfolio and pipeline. Explains every gap with the weight it carries.</p>
        <Button onClick={run} disabled={busy}><Sparkles size={14} className="mr-1.5" />{busy ? "Auditing…" : result ? "Re-run audit" : "Run audit"}</Button>
      </div>

      {result && (
        <div className="mt-5 space-y-4 animate-rise">
          <div className="rounded-xl border hairline bg-card p-6">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Profile strength</span>
              <EngineTag engine={result.engine} />
            </div>
            <div className="font-display text-5xl font-semibold text-primary">{result.score}<span className="text-xl text-muted-foreground">/100</span></div>
            <div className="mt-4 space-y-2.5">
              {result.factors.map((f: any) => (
                <div key={f.name} className="flex items-center gap-3">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${f.ok ? "bg-primary" : "bg-accent"}`} />
                  <span className="text-sm w-40 shrink-0">{f.name}</span>
                  <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${f.weight}%`, opacity: f.ok ? 1 : 0.25 }} />
                  </div>
                  <span className="text-[11px] text-muted-foreground w-8 text-right">{f.weight}pt</span>
                </div>
              ))}
            </div>
            {result.narrative && <div className="mt-5 border-l-2 border-accent pl-4 font-display italic text-[15px] leading-relaxed">{result.narrative}</div>}
          </div>
          <div className="rounded-xl border hairline bg-card p-5">
            <h4 className="font-display font-semibold mb-3">90-day action plan</h4>
            <ol className="space-y-2.5">
              {result.ninetyDayPlan.map((a: any, i: number) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="text-[11px] font-semibold text-accent uppercase tracking-wide w-16 shrink-0 pt-0.5">{a.when}</span>
                  <span className="text-muted-foreground"><strong className="text-foreground">{a.factor}:</strong> {a.action}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

function EstimateTool({ unis }: { unis: University[] }) {
  const { toast } = useApp();
  const [uniId, setUniId] = useState("");
  const [result, setResult] = useState<AiResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!uniId) { toast({ title: "Pick a university first" }); return; }
    setBusy(true);
    try { setResult(await api("/api/ai", { method: "POST", body: { action: "estimate", universityId: uniId } })); }
    catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <div className="rounded-xl border hairline bg-card p-6">
        <h3 className="font-display text-lg font-semibold mb-1.5">Admission estimate — with explainability</h3>
        <p className="text-sm text-muted-foreground mb-4">Compares your normalized grades and tests with the target cohort, factors portfolio and essay readiness, and outputs a <strong>band</strong>, not a number. Because admissions are holistic.</p>
        <div className="flex gap-2 flex-wrap">
          <Select value={uniId} onValueChange={setUniId}>
            <SelectTrigger className="w-[280px]"><SelectValue placeholder="Choose target university…" /></SelectTrigger>
            <SelectContent className="max-h-64">{unis.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}</SelectContent>
          </Select>
          <Button onClick={run} disabled={busy}><Gauge size={14} className="mr-1.5" />{busy ? "Computing…" : "Estimate"}</Button>
        </div>
      </div>

      {result && (
        <div className="mt-5 space-y-4 animate-rise">
          <div className="rounded-xl border hairline bg-card p-6">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Confidence band</span>
              <EngineTag engine={result.engine} />
            </div>
            <div className="relative h-14">
              <div className="absolute inset-x-0 top-6 h-3 bg-secondary rounded-full" />
              <div className="absolute top-6 h-3 rounded-full bg-primary/70 transition-all" style={{ left: `${result.band.low}%`, right: `${100 - result.band.high}%` }} />
              <div className="absolute -top-1 text-center" style={{ left: `calc(${result.band.mid}% - 40px)`, width: 80 }}>
                <div className="font-display text-2xl font-semibold">{result.band.mid}%</div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">midpoint</div>
              </div>
              <div className="absolute top-9 text-xs text-muted-foreground" style={{ left: `calc(${result.band.low}% - 14px)` }}>{result.band.low}%</div>
              <div className="absolute top-9 text-xs text-muted-foreground" style={{ left: `calc(${result.band.high}% - 14px)` }}>{result.band.high}%</div>
            </div>
            <div className="mt-6 space-y-3">
              {result.factors.map((f: any) => (
                <div key={f.name} className="text-sm">
                  <div className="flex items-center gap-2">
                    <span className={`font-medium ${f.delta >= 0 ? "text-primary" : "text-destructive"}`}>{f.delta >= 0 ? "+" : ""}{f.delta.toFixed(0)}</span>
                    <span className="font-medium">{f.name}</span>
                  </div>
                  <p className="text-muted-foreground text-[13px] mt-0.5">{f.note}</p>
                </div>
              ))}
            </div>
            <p className="text-[13px] text-muted-foreground mt-5">{result.comparables}</p>
            {result.narrative && <div className="mt-4 border-l-2 border-accent pl-4 font-display italic text-[15px] leading-relaxed">{result.narrative}</div>}
          </div>
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 flex gap-3">
            <Info size={17} className="text-primary shrink-0 mt-0.5" />
            <p className="text-[13px] text-muted-foreground leading-relaxed">{result.disclaimer}</p>
          </div>
        </div>
      )}
    </div>
  );
}

type VaultDocLite = { id: string; name: string; kind: string; content: string; words?: number };

function EssayTool() {
  const { toast } = useApp();
  const [text, setText] = useState("");
  const [result, setResult] = useState<AiResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState<VaultDocLite[] | null>(null);
  const [docId, setDocId] = useState("none");
  const [loadedText, setLoadedText] = useState<string | null>(null);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  useEffect(() => {
    api<{ docs: VaultDocLite[] }>("/api/documents")
      .then((r) => setDocs(r.docs.filter((d) => (d.content ?? "").trim().length >= 120)))
      .catch(() => setDocs([]));
  }, []);

  const loadDoc = (id: string) => {
    setDocId(id);
    if (id === "none") { setLoadedText(null); return; }
    const doc = docs?.find((d) => d.id === id);
    if (doc) {
      setText(doc.content);
      setLoadedText(doc.content);
      toast({ title: `Loaded "${doc.name}" from your vault`, body: "The stored version is what the coach will read." });
    }
  };

  const run = async () => {
    setBusy(true); setResult(null);
    const fromVault = docId !== "none" && loadedText !== null && text === loadedText;
    try { setResult(await api("/api/ai", { method: "POST", body: { action: "essay", text, ...(fromVault ? { docId } : {}) } })); }
    catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="grid lg:grid-cols-2 gap-6 max-w-5xl">
      <div className="rounded-xl border hairline bg-card overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b hairline flex items-center justify-between gap-3">
          <h3 className="font-display font-semibold">Your draft</h3>
          <span className="text-[11px] text-muted-foreground">{words} words {words > 0 && words < 250 ? "· most prompts want 250–650" : ""}</span>
        </div>
        {docs && docs.length > 0 && (
          <div className="px-4 pt-3 pb-1 flex flex-wrap items-center gap-2">
            <Select value={docId} onValueChange={loadDoc}>
              <SelectTrigger className="h-8 w-[260px] text-[12.5px]"><SelectValue placeholder="Load from your vault…" /></SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="none">Paste text manually</SelectItem>
                {docs.map((d) => <SelectItem key={d.id} value={d.id}>{d.name} <span className="text-muted-foreground">· {d.kind}</span></SelectItem>)}
              </SelectContent>
            </Select>
            {docId !== "none" && (
              <span className={`text-[11px] px-2 py-1 rounded-full ${text === loadedText ? "bg-primary/10 text-primary" : "bg-accent/10 text-accent"}`}>
                {text === loadedText ? "reading the stored version from your vault" : "edited — the pasted copy will be analyzed"}
              </span>
            )}
          </div>
        )}
        <Textarea value={text} onChange={(e) => setText(e.target.value)} className="border-0 rounded-none min-h-[360px] resize-y text-[14px] leading-[1.8] focus-visible:ring-0"
          placeholder="Paste your essay draft here — or load one straight from your vault above. The coach reads for hook, structure, specificity, voice and grammar, and will refuse to write it for you. That's the point." />
        <div className="px-4 py-3 border-t hairline flex items-center gap-2">
          <Button size="sm" onClick={run} disabled={busy || text.trim().length < 120}><PenTool size={13} className="mr-1.5" />{busy ? "Reading…" : "Get rubric feedback"}</Button>
          <span className="text-[11px] text-muted-foreground">{text.trim().length < 120 ? "120+ characters needed" : "feedback only — never a rewrite"}</span>
        </div>
      </div>

      <div>
        {result ? (
          <div className="space-y-4 animate-rise">
            <div className="rounded-xl border hairline bg-card p-5">
              <div className="flex items-center justify-between mb-3">
                <h4 className="font-display font-semibold">Rubric scores</h4>
                <EngineTag engine={result.engine} />
              </div>
              {result.sourceDoc && (
                <div className="mb-3 -mt-1 text-[11px] text-muted-foreground inline-flex items-center gap-1.5">
                  <FileLock2 size={11} className="text-primary" /> read straight from your vault: <span className="font-medium text-foreground">{result.sourceDoc}</span>
                </div>
              )}
              <div className="space-y-2.5">
                {result.scores.map((s: any) => (
                  <div key={s.name} className="flex items-center gap-3 text-sm">
                    <span className="w-24 capitalize">{s.name}</span>
                    <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                      <div className="h-full bg-accent rounded-full" style={{ width: `${(s.score / 10) * 100}%` }} />
                    </div>
                    <span className="font-medium w-9 text-right">{s.score.toFixed(1)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 pt-4 border-t hairline flex items-baseline justify-between">
                <span className="text-sm text-muted-foreground">Overall</span>
                <span className="font-display text-2xl font-semibold text-primary">{result.overall.toFixed(1)}<span className="text-sm text-muted-foreground">/10</span></span>
              </div>
            </div>
            <div className="rounded-xl border hairline bg-card p-5">
              <h4 className="font-display font-semibold mb-2.5">Line-level suggestions</h4>
              <ul className="space-y-2 text-sm text-muted-foreground leading-relaxed">
                {result.suggestions.map((s: string, i: number) => <li key={i} className="flex gap-2"><span className="text-accent">→</span>{s}</li>)}
              </ul>
              {result.narrative && <CoachNarrative text={result.narrative} />}
            </div>
            <p className="text-[11px] text-muted-foreground px-1">
              {result.engine === "model"
                ? "Narrative by the connected language model; scores by the rule-based rubric. The essay must remain yours — the coach only reads and points."
                : result.disclaimers}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border hairline border-dashed p-8 text-center text-sm text-muted-foreground h-fit">
            <PenTool size={20} className="mx-auto mb-3 opacity-40" />
            The coach critiques — hook, structure, specificity, voice, grammar — and points to lines. It will never hand you sentences to paste. Your story stays yours.
          </div>
        )}
      </div>
    </div>
  );
}

function InterviewTool({ unis }: { unis: University[] }) {
  const { toast } = useApp();
  const [uniName, setUniName] = useState("General");
  const [question, setQuestion] = useState<string | null>(null);
  const [questionIdx, setQuestionIdx] = useState(0);
  const [bank, setBank] = useState<string[]>([]);
  const [specific, setSpecific] = useState(false);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    try {
      const r = await api<any>("/api/ai", { method: "POST", body: { action: "interview", universityName: uniName, questionIdx: 0 } });
      setBank(r.bank); setSpecific(r.specific); setQuestion(r.question); setQuestionIdx(0); setAnswer(""); setFeedback(null);
    } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!question) return;
    setBusy(true);
    try {
      const r = await api<any>("/api/ai", { method: "POST", body: { action: "interview", universityName: uniName, questionIdx, answer } });
      setFeedback(r.feedback ?? "Answer recorded — add a model to this instance for spoken-answer feedback.");
    } catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  const next = async () => {
    const idx = (questionIdx + 1) % bank.length;
    setQuestionIdx(idx); setQuestion(bank[idx]); setAnswer(""); setFeedback(null);
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div className="rounded-xl border hairline bg-card p-6">
        <h3 className="font-display text-lg font-semibold mb-1.5">Mock interview — spoken practice</h3>
        <p className="text-sm text-muted-foreground mb-4">Pick a university for a tailored question bank (Oxford, MIT, Cambridge, NYUAD, KAIST have specific ones), answer aloud, then get delivery feedback.</p>
        <div className="flex gap-2 flex-wrap">
          <Select value={uniName} onValueChange={setUniName}>
            <SelectTrigger className="w-[260px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="General">General admissions</SelectItem>
              {unis.slice(0, 60).map((u) => <SelectItem key={u.id} value={u.name}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button onClick={start} disabled={busy}><Mic2 size={14} className="mr-1.5" />{question ? "Restart" : "Start practice"}</Button>
        </div>
        {question && specific && <p className="mt-3 text-[11px] text-accent font-medium uppercase tracking-wider">Using {uniName}-specific question bank</p>}
      </div>

      {question && (
        <div className="rounded-xl border hairline bg-card p-6 animate-rise space-y-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-2">Interviewer asks · question {questionIdx + 1}/{bank.length}</div>
            <p className="font-display text-lg leading-snug">{question}</p>
          </div>
          <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={5}
            placeholder="Type what you'd say out loud — or literally answer aloud and type a summary. 60–120 words is the sweet spot."
            className="text-[14px] leading-[1.8]" />
          <div className="flex gap-2">
            <Button size="sm" onClick={submit} disabled={busy || answer.trim().length < 20}>{busy ? "Listening…" : "Get feedback"}</Button>
            <Button size="sm" variant="ghost" onClick={next}>Next question →</Button>
          </div>
          {feedback && (
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-4 text-sm leading-relaxed animate-fadein">
              <div className="text-[10.5px] uppercase tracking-wider font-semibold text-primary mb-1.5">Interviewer feedback</div>
              {feedback}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GapTool({ unis }: { unis: University[] }) {
  const { toast } = useApp();
  const [uniId, setUniId] = useState("");
  const [result, setResult] = useState<AiResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try { setResult(await api("/api/ai", { method: "POST", body: { action: "gap", universityId: uniId || undefined } })); }
    catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <div className="rounded-xl border hairline bg-card p-6">
        <h3 className="font-display text-lg font-semibold mb-1.5">Gap analysis vs. target cohort</h3>
        <p className="text-sm text-muted-foreground mb-4">Where you stand against a university's typical admits — and a 90-day plan to close each gap that's actually closable.</p>
        <div className="flex gap-2 flex-wrap">
          <Select value={uniId} onValueChange={setUniId}>
            <SelectTrigger className="w-[280px]"><SelectValue placeholder="Optional: target university" /></SelectTrigger>
            <SelectContent className="max-h-64"><SelectItem value="any">Overall readiness</SelectItem>{unis.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}</SelectContent>
          </Select>
          <Button onClick={run} disabled={busy}><Target size={14} className="mr-1.5" />{busy ? "Analyzing…" : "Analyze gaps"}</Button>
        </div>
      </div>
      {result && (
        <div className="mt-5 grid gap-4 animate-rise">
          <div className="rounded-xl border hairline bg-card p-5">
            <h4 className="font-display font-semibold mb-3">Gaps found</h4>
            <ul className="space-y-2.5 text-sm leading-relaxed">
              {result.gaps.map((g: string, i: number) => <li key={i} className="flex gap-2.5"><span className="text-accent font-bold">{i + 1}.</span><span className="text-muted-foreground">{g}</span></li>)}
            </ul>
            {result.narrative && <div className="mt-4 border-l-2 border-accent pl-4 font-display italic text-[15px] leading-relaxed">{result.narrative}</div>}
          </div>
          <div className="rounded-xl border hairline bg-card p-5">
            <h4 className="font-display font-semibold mb-3">Your 90-day plan</h4>
            <ol className="space-y-2.5">
              {result.plan.map((p: any, i: number) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="text-[11px] font-semibold text-accent uppercase tracking-wide w-20 shrink-0 pt-0.5">{p.when}</span>
                  <span className="text-muted-foreground">{p.action}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
