"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, timeAgo } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList, HueAvatar } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Route, Plus, Wand2, Trash2, Check, Share2, Save, X, Route as RouteIcon } from "lucide-react";

type Quarter = { q: string; label: string; items: { id: string; label: string; done: boolean; tag: string }[] };
type Roadmap = { id?: string; title: string; goal: string; targetDate: string; quarters: Quarter[] };
type PlanProposal = {
  id: string; templateId: string; title: string; message: string; status: string;
  createdAt: string; respondedAt: string | null;
  counselor: { id: string; name: string; avatarHue: number };
  payload: { q: string; label: string; items: { label: string; tag: string }[] }[];
};

const TAGS = ["tests", "list", "essays", "apps", "money", "recs", "docs", "decisions", "visa", "move", "prep"];

// Per-tag chip tints — each milestone type gets its own quiet voice instead
// of one uniform accent. All tints are color-mixed from theme tokens so
// Paper and Ember both read correctly.
const TAG_STYLE: Record<string, string> = {
  tests: "text-primary bg-primary/10",
  list: "text-muted-foreground bg-secondary",
  essays: "text-accent bg-accent/10",
  apps: "text-primary bg-primary/8",
  money: "text-accent bg-accent/12",
  recs: "text-primary bg-primary/8",
  docs: "text-muted-foreground bg-secondary",
  decisions: "text-foreground bg-foreground/8",
  visa: "text-accent bg-accent/10",
  move: "text-primary bg-primary/10",
  prep: "text-muted-foreground bg-secondary",
};

export function RoadmapView() {
  const { user, toast } = useApp();
  const [rm, setRm] = useState<Roadmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  // counselor-shared plans — pending ones render as a decision banner
  const [plans, setPlans] = useState<PlanProposal[] | null>(null);
  const [openPlan, setOpenPlan] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);

  const loadPlans = () =>
    api<{ plans: PlanProposal[] }>("/api/roadmap-proposals")
      .then((r) => setPlans(r.plans))
      .catch(() => setPlans([]));

  useEffect(() => {
    api<{ roadmap: Roadmap | null }>("/api/roadmap").then((r) => setRm(r.roadmap)).finally(() => setLoading(false));
    loadPlans();
  }, []);

  const respondPlan = async (p: PlanProposal, action: "accept" | "decline") => {
    setPlanBusy(true);
    try {
      const r = await api<{ added?: number }>("/api/roadmap-proposals", { method: "PATCH", body: { id: p.id, action } });
      await loadPlans();
      if (action === "accept") {
        const fresh = await api<{ roadmap: Roadmap | null }>("/api/roadmap");
        setRm(fresh.roadmap);
        toast({ title: "Plan added to your road", body: `${r.added ?? 0} milestones imported as open items — every line stays yours to edit.`, variant: "success" });
      } else {
        toast({ title: "Plan passed", body: "No reason needed. Your counselor can propose a different one anytime." });
      }
    } catch (e: any) {
      toast({ title: "Could not update the plan", body: e.message, variant: "error" });
    } finally { setPlanBusy(false); }
  };

  const save = async () => {
    if (!rm) return;
    const r = await api<{ roadmap: Roadmap }>("/api/roadmap", { method: "PUT", body: rm });
    setRm(r.roadmap); setDirty(false);
    toast({ title: "Roadmap saved", variant: "success" });
  };

  const generate = async () => {
    const r = await api<{ quarters: Quarter[] }>("/api/ai", { method: "POST", body: { action: "plan" } });
    setRm((prev) => ({
      title: prev?.title ?? "My road",
      goal: prev?.goal ?? "",
      targetDate: prev?.targetDate ?? "",
      quarters: r.quarters,
    }));
    setDirty(true); setGenOpen(false);
    toast({ title: "Roadmap drafted", body: "Edit every line — it's yours, not the algorithm's.", variant: "success" });
  };

  if (loading) return <div className="py-10"><SkeletonList rows={4} /></div>;

  if (!rm) {
    const pending = (plans ?? []).filter((p) => p.status === "pending");
    return (
      <div className="py-8 animate-fadein">
        <PageBanner kicker="Path" title="Your quarterly roadmap" lede="A visual plan from today to move-in day — generated from your goal and timeline, then fully editable and shareable." />
        {pending.length > 0 && <div className="space-y-3 mb-6">{pending.map((p) => <PlanBanner key={p.id} p={p} open={openPlan === p.id} onToggle={() => setOpenPlan(openPlan === p.id ? null : p.id)} onRespond={respondPlan} busy={planBusy} />)}</div>}
        <EmptyState icon={Route} title="No roadmap yet" body="Generate one from your profile (level, stage, exam timeline), then edit anything. A plan you can change beats a perfect plan you can't."
          action={<div className="flex gap-2 justify-center">
            <Button onClick={() => setGenOpen(true)}><Wand2 size={14} className="mr-1.5" /> Generate roadmap</Button>
            <Button variant="outline" onClick={() => setRm({ title: "My road", goal: "", targetDate: "", quarters: [] })}>Start blank</Button>
          </div>} />
        {genOpen && <ConfirmGen onConfirm={generate} onCancel={() => setGenOpen(false)} />}
      </div>
    );
  }

  const toggle = (qi: number, iid: string) => {
    setRm((prev) => {
      if (!prev) return prev;
      const quarters = prev.quarters.map((q, i) => i === qi ? { ...q, items: q.items.map((it) => it.id === iid ? { ...it, done: !it.done } : it) } : q);
      return { ...prev, quarters };
    });
    setDirty(true);
  };
  const addItem = (qi: number) => {
    setRm((prev) => {
      if (!prev) return prev;
      const label = prompt("What's the milestone?");
      if (!label?.trim()) return prev;
      const quarters = prev.quarters.map((q, i) => i === qi ? { ...q, items: [...q.items, { id: `m${Date.now()}`, label: label.trim(), done: false, tag: "apps" }] } : q);
      return { ...prev, quarters };
    });
    setDirty(true);
  };
  const removeItem = (qi: number, iid: string) => {
    setRm((prev) => prev ? ({ ...prev, quarters: prev.quarters.map((q, i) => i === qi ? { ...q, items: q.items.filter((it) => it.id !== iid) } : q) }) : prev);
    setDirty(true);
  };
  const addQuarter = () => {
    setRm((prev) => {
      if (!prev) return prev;
      const d = new Date(); d.setMonth(d.getMonth() + prev.quarters.length * 3);
      return { ...prev, quarters: [...prev.quarters, { q: `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`, label: "New quarter", items: [] }] };
    });
    setDirty(true);
  };

  const totalItems = rm.quarters.reduce((a, q) => a + q.items.length, 0);
  const doneItems = rm.quarters.reduce((a, q) => a + q.items.filter((i) => i.done).length, 0);

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Path" title={rm.title} lede={`${doneItems} of ${totalItems} milestones cleared${rm.targetDate ? ` · target: ${rm.targetDate}` : ""}. Everything is editable — this is a living document.`} />

      <div className="flex flex-wrap items-center gap-2.5 mb-6">
        <Input value={rm.title} onChange={(e) => { setRm({ ...rm, title: e.target.value }); setDirty(true); }} className="h-9 max-w-[220px] font-medium" aria-label="Roadmap title" />
        <Input value={rm.goal} onChange={(e) => { setRm({ ...rm, goal: e.target.value }); setDirty(true); }} placeholder="Goal — e.g. CS with full-ride funding" className="h-9 max-w-[300px]" aria-label="Goal" />
        <Input type="date" value={rm.targetDate} onChange={(e) => { setRm({ ...rm, targetDate: e.target.value }); setDirty(true); }} className="h-9 w-[160px]" aria-label="Target date" />
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setGenOpen(true)}><Wand2 size={13} className="mr-1" /> Regenerate</Button>
          <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(location.href); toast({ title: "Link copied", body: "Anyone you share it with can view this roadmap." }); }}><Share2 size={13} className="mr-1" /> Share</Button>
          <Button size="sm" onClick={save} disabled={!dirty}><Save size={13} className="mr-1" /> {dirty ? "Save" : "Saved"}</Button>
        </div>
      </div>

      {(plans ?? []).filter((p) => p.status === "pending").length > 0 && (
        <div className="space-y-3 mb-6">
          {(plans ?? []).filter((p) => p.status === "pending").map((p) => (
            <PlanBanner key={p.id} p={p} open={openPlan === p.id} onToggle={() => setOpenPlan(openPlan === p.id ? null : p.id)} onRespond={respondPlan} busy={planBusy} />
          ))}
        </div>
      )}

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
        {rm.quarters.map((q, qi) => {
          const done = q.items.filter((i) => i.done).length;
          return (
            <section key={q.q} className="rounded-xl border hairline bg-card overflow-hidden">
              <header className="px-4 py-3 border-b hairline bg-secondary/40">
                <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground font-semibold">{q.q}</div>
                <div className="flex items-center justify-between">
                  <input value={q.label} onChange={(e) => { setRm((prev) => prev ? ({ ...prev, quarters: prev.quarters.map((qq, i) => i === qi ? { ...qq, label: e.target.value } : qq) }) : prev); setDirty(true); }}
                    className="font-display font-semibold text-[15px] bg-transparent outline-none w-full" aria-label="Quarter label" />
                  <span className={`text-xs font-medium shrink-0 ml-2 ${done === q.items.length && q.items.length ? "text-primary" : "text-muted-foreground"}`}>{done}/{q.items.length}</span>
                </div>
                <div className="quarter-progress mt-2" role="img" aria-label={`${done} of ${q.items.length} milestones done`}>
                  <span style={{ width: q.items.length ? `${(done / q.items.length) * 100}%` : "0%" }} />
                </div>
              </header>
              <div className="p-3 space-y-1.5 min-h-[80px]">
                {q.items.map((it) => (
                  <div key={it.id} className="group flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary/50 transition-colors">
                    <button onClick={() => toggle(qi, it.id)} aria-label="Toggle done"
                      className={`mt-0.5 w-4 h-4 rounded-sm border shrink-0 grid place-items-center transition-colors ${it.done ? "bg-primary border-primary" : "hairline"}`}>
                      {it.done && <Check size={10} className="text-primary-foreground" />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className={`text-[13px] leading-snug ${it.done ? "line-through text-muted-foreground" : ""}`}>{it.label}</div>
                      <span className={`inline-block text-[9px] uppercase tracking-wider font-semibold rounded-sm px-1 py-px ${TAG_STYLE[it.tag] ?? "text-accent"}`}>{it.tag}</span>
                    </div>
                    <button onClick={() => removeItem(qi, it.id)} className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-opacity" aria-label="Remove milestone"><Trash2 size={12} /></button>
                  </div>
                ))}
                <button onClick={() => addItem(qi)} className="w-full text-[11px] text-muted-foreground hover:text-foreground py-1.5 inline-flex items-center justify-center gap-1"><Plus size={11} /> add milestone</button>
              </div>
            </section>
          );
        })}
        <button onClick={addQuarter} className="rounded-xl border border-dashed hairline grid place-items-center text-sm text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors min-h-[140px]">
          <span className="inline-flex items-center gap-1.5"><Plus size={14} /> add quarter</span>
        </button>
      </div>
      {genOpen && <ConfirmGen onConfirm={generate} onCancel={() => setGenOpen(false)} replacing />}
    </div>
  );
}

function ConfirmGen({ onConfirm, onCancel, replacing }: { onConfirm: () => void; onCancel: () => void; replacing?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" onClick={onCancel}>
      <div className="bg-card rounded-xl border hairline p-5 w-full max-w-sm space-y-3 card-shadow animate-rise" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-display text-lg font-semibold">{replacing ? "Replace current roadmap?" : "Generate roadmap?"}</h3>
        <p className="text-sm text-muted-foreground leading-relaxed">
          {replacing
            ? "A fresh plan will be drafted from your profile (stage, exams, target level). Your current milestones will be replaced — copy anything precious first."
            : "A draft plan based on your stage and exam timeline. Every line stays editable — the AI proposes, you dispose."}
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" onClick={onConfirm}>{replacing ? "Replace" : "Generate"}</Button>
        </div>
      </div>
    </div>
  );
}

/* ————— Counselor-shared plan banner —————
 * A proposal, not a change: the counselor's plan reads as an editorial
 * callout with its full step list on demand. Accept imports the steps as
 * OPEN items (never pre-done) into the student's quarters; decline passes
 * with no reason required. Either way the student stays editor-in-chief.
 */
function PlanBanner({ p, open, onToggle, onRespond, busy }: {
  p: PlanProposal; open: boolean; onToggle: () => void;
  onRespond: (p: PlanProposal, action: "accept" | "decline") => void; busy: boolean;
}) {
  const steps = p.payload.reduce((n, q) => n + q.items.length, 0);
  return (
    <section className="plan-proposal rounded-xl border border-primary/40 bg-primary/[0.045] overflow-hidden animate-rise" aria-label={`Plan proposal: ${p.title}`}>
      <div className="p-5 pb-4">
        <div className="flex items-start gap-3.5">
          <span className="w-9 h-9 rounded-full bg-primary/12 grid place-items-center shrink-0 mt-0.5" aria-hidden="true">
            <RouteIcon size={16} className="text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] uppercase tracking-[0.18em] text-primary font-semibold mb-1">Plan shared by {p.counselor.name} · {timeAgo(p.createdAt)}</div>
            <h3 className="font-display text-lg font-semibold leading-snug">{p.title}</h3>
            <p className="text-[12.5px] text-muted-foreground mt-0.5">{p.payload.length} quarter{p.payload.length === 1 ? "" : "s"} · {steps} step{steps === 1 ? "" : "s"} — nothing touches your road until you say yes.</p>
            {p.message && (
              <blockquote className="plan-quote mt-2.5 font-serif italic text-[13px] text-foreground/80 leading-relaxed">
                “{p.message}”
              </blockquote>
            )}
          </div>
          <HueAvatar name={p.counselor.name} hue={p.counselor.avatarHue} size={36} />
        </div>

        {open && (
          <div className="plan-steps mt-4 pt-4 border-t hairline space-y-3 animate-fadein">
            {p.payload.map((q, i) => (
              <div key={i}>
                <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-1.5">{q.label}</div>
                <ul className="space-y-1">
                  {q.items.map((it, j) => (
                    <li key={j} className="flex items-start gap-2 text-[13px] leading-snug">
                      <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-primary/50 shrink-0" aria-hidden="true" />
                      <span className="flex-1">{it.label}</span>
                      <span className="text-[9px] uppercase tracking-wider text-accent font-semibold shrink-0 mt-0.5">{it.tag}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Button size="sm" onClick={() => onRespond(p, "accept")} disabled={busy}>
            <Check size={13} className="mr-1" /> Add to my road
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onRespond(p, "decline")} disabled={busy}>
            <X size={13} className="mr-1" /> Not now
          </Button>
          <Button size="sm" variant="outline" className="ml-auto" onClick={onToggle} aria-expanded={open}>
            {open ? "Hide steps" : `Read the ${steps} steps`}
          </Button>
        </div>
      </div>
    </section>
  );
}
