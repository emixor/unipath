"use client";

import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CONVERSION_TABLE, GRADE_SYSTEMS, toUS4 } from "@/lib/grades";
import type { GradeSystem } from "@/lib/grades";
import type { SessionUser } from "@/lib/types";
import { Compass, ArrowLeft, ArrowRight, Check, Plus, X, Info } from "lucide-react";

const FIELDS = ["Computer Science", "Engineering", "Medicine", "Economics", "Business", "Law", "Natural Sciences", "Arts & Humanities", "Social Sciences", "Architecture & Design", "Agriculture", "Education", "Other"];
const COUNTRIES = ["United States", "United Kingdom", "Canada", "Germany", "Netherlands", "Switzerland", "France", "Italy", "Sweden", "Finland", "Ireland", "Spain", "Australia", "New Zealand", "Singapore", "Japan", "South Korea", "China", "Hong Kong SAR", "India", "United Arab Emirates", "Turkey", "South Africa", "Ghana", "Nigeria", "Kenya", "Egypt", "Brazil", "Mexico", "Argentina", "Chile", "Belgium", "Norway", "Denmark", "Other"];
const EXAMS = ["SAT", "ACT", "IELTS", "TOEFL", "DET", "GRE", "GMAT", "AP", "IB", "A-Level", "JEE", "Gaokao", "Other"];

export function Onboarding({ user }: { user: SessionUser }) {
  const { setUser, toast } = useApp();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [home, setHome] = useState(user.country || "");
  const [city, setCity] = useState(user.city || "");
  const [level, setLevel] = useState(user.targetLevel || "bachelor");
  const [targets, setTargets] = useState<string[]>(user.targetCountries ?? []);
  const [field, setField] = useState(user.field || "");
  const [budget, setBudget] = useState(user.budgetBand || "");
  const [stage, setStage] = useState(user.stage || "exploring");
  const [system, setSystem] = useState<GradeSystem>((user.grades?.system as GradeSystem) || "pct");
  const [gradeValue, setGradeValue] = useState(user.grades?.value?.toString() ?? "");
  const [tests, setTests] = useState<{ exam: string; score: string; max: string; date: string }[]>(user.tests?.map((t: any) => ({ exam: t.exam, score: String(t.score), max: String(t.max ?? ""), date: t.date ?? "" })) ?? []);
  const [planned, setPlanned] = useState<{ exam: string; date: string }[]>(user.examTimeline ?? []);
  const [anon, setAnon] = useState(user.anonDefault);

  const converted = useMemo(() => {
    const v = parseFloat(gradeValue);
    if (isNaN(v)) return null;
    return toUS4(system, v);
  }, [system, gradeValue]);

  const steps = ["Your goal", "Where you stand", "Tests & timeline", "Done"];
  const canNext = [home && field && level, true, true, true][step];

  const finish = async () => {
    setBusy(true);
    try {
      const res = await api<{ user: SessionUser }>("/api/profile", {
        method: "PUT",
        body: {
          onboarded: true, country: home, city, targetLevel: level,
          targetCountries: targets, field, budgetBand: budget, stage, anonDefault: anon,
          grades: gradeValue ? { system, value: parseFloat(gradeValue), max: GRADE_SYSTEMS[system].max } : {},
          tests: tests.filter((t) => t.exam && t.score).map((t) => ({ exam: t.exam, score: parseFloat(t.score), max: t.max ? parseFloat(t.max) : undefined, date: t.date || undefined })),
          examTimeline: planned,
          languages: user.languages?.length ? user.languages : [],
        },
      });
      setUser(res.user);
      toast({ title: "Your map is drawn", body: "The Atlas, Command Center and counselor now adapt to you.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not save", body: e.message, variant: "error" });
    } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col" role="main">
      <header className="border-b hairline px-6 md:px-10 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Compass size={19} strokeWidth={1.5} className="text-primary" />
          <span className="font-display text-lg font-semibold">UniPath</span>
        </div>
        <div className="text-xs text-muted-foreground">Step {step + 1} of {steps.length} — {steps[step]}</div>
      </header>

      <div className="flex-1 grid place-items-center px-5 py-10">
        <div className="w-full max-w-xl animate-rise">
          {/* progress */}
          <div className="flex gap-1.5 mb-8" aria-hidden="true">
            {steps.map((_, i) => (
              <div key={i} className={`h-1 flex-1 rounded-full transition-colors ${i <= step ? "bg-primary" : "bg-border"}`} />
            ))}
          </div>

          {step === 0 && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-[26px] font-semibold leading-tight mb-1.5">Where are you headed?</h1>
                <p className="text-sm text-muted-foreground">Everything in UniPath adapts to this — the Atlas filters, your roadmap, scholarship matching.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Home country</Label>
                  <Select value={home} onValueChange={setHome}>
                    <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                    <SelectContent className="max-h-64">{COUNTRIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>City</Label>
                  <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Lagos" />
                </div>
                <div className="space-y-1.5">
                  <Label>Level applying for</Label>
                  <Select value={level} onValueChange={setLevel}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bachelor">Bachelor's</SelectItem>
                      <SelectItem value="master">Master's</SelectItem>
                      <SelectItem value="phd">PhD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Field</Label>
                  <Select value={field} onValueChange={setField}>
                    <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                    <SelectContent className="max-h-64">{FIELDS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Where do you want to study? <span className="font-normal text-muted-foreground">(pick up to 3)</span></Label>
                <div className="flex flex-wrap gap-1.5">
                  {COUNTRIES.slice(0, 30).map((c) => (
                    <button key={c} type="button"
                      onClick={() => setTargets((t) => t.includes(c) ? t.filter((x) => x !== c) : t.length < 3 ? [...t, c] : t)}
                      className={`text-xs px-2.5 py-1.5 rounded-full border transition-colors ${targets.includes(c) ? "bg-primary text-primary-foreground border-primary" : "hairline hover:bg-secondary"}`}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Funding reality</Label>
                <Select value={budget} onValueChange={setBudget}>
                  <SelectTrigger><SelectValue placeholder="How much can your family contribute per year?" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Under $5,000 / year — scholarships are essential</SelectItem>
                    <SelectItem value="medium">$5,000–25,000 / year</SelectItem>
                    <SelectItem value="high">$25,000+ / year</SelectItem>
                    <SelectItem value="full-ride">I need a full ride</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-[26px] font-semibold leading-tight mb-1.5">Your grades, your system</h1>
                <p className="text-sm text-muted-foreground">Enter results in <em>your</em> national system — UniPath converts and reads them the way admissions officers will.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Grading system</Label>
                  <Select value={system} onValueChange={(v) => setSystem(v as GradeSystem)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(GRADE_SYSTEMS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>{v.label} <span className="text-muted-foreground">({v.range})</span></SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Your result <span className="text-muted-foreground font-normal">({GRADE_SYSTEMS[system].unit})</span></Label>
                  {system === "alevel" ? (
                    <Select value={gradeValue} onValueChange={setGradeValue}>
                      <SelectTrigger><SelectValue placeholder="e.g. A" /></SelectTrigger>
                      <SelectContent>{["A*", "A", "B", "C", "D", "E", "U"].map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : (
                    <Input type="number" inputMode="decimal" value={gradeValue} onChange={(e) => setGradeValue(e.target.value)} placeholder={system === "ib" ? "42" : system === "abitur" ? "1.4" : system === "bac" ? "16" : system === "cgpa10" ? "8.7" : system === "gaokao" ? "660" : system === "us4" ? "3.8" : "92"} />
                  )}
                </div>
              </div>
              {converted !== null && (
                <div className="rounded-lg border hairline bg-card p-4 text-sm animate-fadein">
                  <div className="flex items-center gap-2 font-medium mb-1"><Info size={14} className="text-primary" /> How admissions will read it</div>
                  <p className="text-muted-foreground">
                    ≈ <strong className="text-foreground">{converted.toFixed(2)} / 4.0 GPA</strong> equivalent
                    {" "}· {converted >= 3.8 ? "top band" : converted >= 3.4 ? "strong band" : converted >= 3.0 ? "solid band" : "developing band"}
                  </p>
                </div>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground select-none">Open the cross-conversion reference table</summary>
                <div className="overflow-x-auto mt-3 border hairline rounded-lg">
                  <table className="w-full text-xs">
                    <thead><tr className="bg-secondary/60 text-left">
                      <th className="px-3 py-2 font-medium">US 4.0</th><th className="px-3 py-2 font-medium">%</th><th className="px-3 py-2 font-medium">IB</th><th className="px-3 py-2 font-medium">A-Lvl</th><th className="px-3 py-2 font-medium">Abitur</th><th className="px-3 py-2 font-medium">Bac</th><th className="px-3 py-2 font-medium">CGPA</th><th className="px-3 py-2 font-medium">Gaokao</th>
                    </tr></thead>
                    <tbody>
                      {CONVERSION_TABLE.map((r) => (
                        <tr key={r.us4} className="border-t hairline">
                          <td className="px-3 py-1.5 font-medium">{r.us4}</td><td className="px-3 py-1.5">{r.pct}</td><td className="px-3 py-1.5">{r.ib}</td><td className="px-3 py-1.5">{r.alevel}</td><td className="px-3 py-1.5">{r.abitur}</td><td className="px-3 py-1.5">{r.bac}</td><td className="px-3 py-1.5">{r.cgpa10}</td><td className="px-3 py-1.5">{r.gaokao}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              <div className="space-y-1.5">
                <Label>Current stage</Label>
                <Select value={stage} onValueChange={setStage}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="exploring">Exploring — I don't have a list yet</SelectItem>
                    <SelectItem value="shortlisting">Shortlisting — comparing universities</SelectItem>
                    <SelectItem value="testing">Testing — SAT/IELTS/etc. scheduled</SelectItem>
                    <SelectItem value="applying">Applying — essays and deadlines</SelectItem>
                    <SelectItem value="decided">Decided — choosing between offers</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-[26px] font-semibold leading-tight mb-1.5">Tests: taken & planned</h1>
                <p className="text-sm text-muted-foreground">Log scores you have; schedule what's coming. Planned exams feed your roadmap and deadline triage.</p>
              </div>
              <div className="space-y-2.5">
                {tests.map((t, i) => (
                  <div key={i} className="grid grid-cols-[1fr_0.8fr_0.8fr_1fr_auto] gap-2 items-center">
                    <Select value={t.exam} onValueChange={(v) => setTests((arr) => arr.map((x, j) => j === i ? { ...x, exam: v } : x))}>
                      <SelectTrigger className="h-9"><SelectValue placeholder="Exam" /></SelectTrigger>
                      <SelectContent>{EXAMS.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input className="h-9" type="number" placeholder="Score" value={t.score} onChange={(e) => setTests((arr) => arr.map((x, j) => j === i ? { ...x, score: e.target.value } : x))} />
                    <Input className="h-9" type="number" placeholder="Out of" value={t.max} onChange={(e) => setTests((arr) => arr.map((x, j) => j === i ? { ...x, max: e.target.value } : x))} />
                    <Input className="h-9" type="date" value={t.date} onChange={(e) => setTests((arr) => arr.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} />
                    <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Remove test" onClick={() => setTests((arr) => arr.filter((_, j) => j !== i))}><X size={15} /></Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setTests((arr) => [...arr, { exam: "", score: "", max: "", date: "" }])}><Plus size={14} className="mr-1" /> Add test score</Button>
              </div>
              <div className="space-y-2.5">
                <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Planned exams</Label>
                {planned.map((p, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                    <Select value={p.exam} onValueChange={(v) => setPlanned((arr) => arr.map((x, j) => j === i ? { ...x, exam: v } : x))}>
                      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>{EXAMS.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input className="h-9" type="date" value={p.date} onChange={(e) => setPlanned((arr) => arr.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} />
                    <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Remove plan" onClick={() => setPlanned((arr) => arr.filter((_, j) => j !== i))}><X size={15} /></Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setPlanned((arr) => [...arr, { exam: "SAT", date: "" }])}><Plus size={14} className="mr-1" /> Add planned exam</Button>
              </div>
              <div className="flex items-center justify-between rounded-lg border hairline p-4">
                <div>
                  <div className="text-sm font-medium">Post anonymously by default</div>
                  <div className="text-xs text-muted-foreground">You can override per post. Your name is never attached when on.</div>
                </div>
                <Switch checked={anon} onCheckedChange={setAnon} aria-label="Anonymous by default" />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="text-center space-y-4 py-6">
              <div className="mx-auto w-14 h-14 rounded-full bg-primary text-primary-foreground grid place-items-center"><Check size={26} /></div>
              <h1 className="font-display text-[26px] font-semibold">Welcome aboard, {user.name.split(" ")[0]}</h1>
              <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
                Your profile now powers the Atlas, scholarship matcher and AI counselor.
                Next: explore the <strong>Atlas</strong>, or open the <strong>Command Center</strong> and add your first application.
              </p>
              <Button onClick={finish} disabled={busy} size="lg" className="mt-2">{busy ? "Setting up…" : "Enter UniPath"}</Button>
            </div>
          )}

          {step < 3 && (
            <div className="flex justify-between mt-8">
              <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}><ArrowLeft size={15} className="mr-1.5" /> Back</Button>
              <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext}>Continue <ArrowRight size={15} className="ml-1.5" /></Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
