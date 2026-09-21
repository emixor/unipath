"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { diffWords, diffStats, type DiffOp } from "@/lib/diff";
import { PageBanner, EmptyState, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileLock2, Plus, History, Save, Trash2, FileText, GraduationCap, ScrollText, MailOpen, Award, File, RotateCcw, ChevronDown, ChevronUp, WifiOff, Undo2, PenLine, CheckCircle2, Hourglass } from "lucide-react";

type Doc = { id: string; name: string; kind: string; content: string; versions: number; updatedAt: string };
type DocVersion = { content: string; savedAt: string; words: number };
type ReviewRound = {
  id: string; docId: string; docName: string;
  counselor?: { id: string; name: string; avatarHue: number } | null;
  requestNote: string; status: string;
  strengths: string; consider: string; verdict: string;
  reviewedAt: string | null; createdAt: string;
};

// Offline draft mirror — the $50-phone guarantee: if the connection drops
// mid-sentence, the unsaved text survives a reload and is offered back.
const DRAFT_KEY = "unipath.vault.drafts.v1";
type DraftMirror = Record<string, { content: string; ts: number }>;
const readDrafts = (): DraftMirror => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}"); } catch { return {}; } };
const writeDraft = (id: string, content: string) => {
  try { const all = readDrafts(); all[id] = { content, ts: Date.now() }; localStorage.setItem(DRAFT_KEY, JSON.stringify(all)); } catch { /* storage full — autosave still applies */ } };
const clearDraft = (id: string) => {
  try { const all = readDrafts(); delete all[id]; localStorage.setItem(DRAFT_KEY, JSON.stringify(all)); } catch { /* noop */ } };

const ago = (iso: string) => {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `just now`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const KINDS = [
  { id: "essay", label: "Essay", icon: FileText },
  { id: "transcript", label: "Transcript", icon: GraduationCap },
  { id: "cv", label: "CV / Résumé", icon: ScrollText },
  { id: "loi", label: "Letter of intent", icon: MailOpen },
  { id: "recommendation", label: "Recommendation", icon: Award },
  { id: "certificate", label: "Certificate", icon: File },
  { id: "other", label: "Other", icon: File },
];

export function DocumentsView() {
  const { toast } = useApp();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [active, setActive] = useState<Doc | null>(null);
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string>("");
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState(""); const [newKind, setNewKind] = useState("essay");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<DocVersion[] | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [comparing, setComparing] = useState<number | null>(null);
  const [recovered, setRecovered] = useState<{ content: string; minutes: number } | null>(null);
  const [offline, setOffline] = useState(false);

  // draft review handoff — rounds on the active doc + who reviews them
  const [rounds, setRounds] = useState<ReviewRound[] | null>(null);
  const [counselor, setCounselor] = useState<{ id: string; name: string } | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareNote, setShareNote] = useState("");
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    const upd = () => setOffline(!navigator.onLine);
    upd();
    window.addEventListener("online", upd);
    window.addEventListener("offline", upd);
    return () => { window.removeEventListener("online", upd); window.removeEventListener("offline", upd); };
  }, []);

  const loadHistory = (doc: Doc) => {
    setVersions(null); setHistoryOpen(true); setComparing(null);
    api<{ versions: DocVersion[] }>(`/api/documents?id=${doc.id}`).then((r) => setVersions(r.versions));
  };
  const restore = async (idx: number) => {
    if (!active || versions?.[idx] === undefined) return;
    setRestoring(idx);
    try {
      const r = await api<{ doc: Doc }>("/api/documents", { method: "PATCH", body: { id: active.id, restoreVersion: idx } });
      setActive({ ...active, content: r.doc.content, versions: r.doc.versions });
      setContent(r.doc.content); setDirty(false);
      toast({ title: "Version restored", body: "Your previous text was kept in history too.", variant: "success" });
      loadHistory(active);
    } catch {
      toast({ title: "Restore failed", body: "Please try again.", variant: "error" });
    } finally { setRestoring(null); }
  };

  const load = () => api<{ docs: Doc[] }>("/api/documents").then((r) => setDocs(r.docs));
  useEffect(() => { load(); }, []);

  const loadRounds = (docId: string) => {
    setRounds(null);
    api<{ rounds: ReviewRound[]; counselor: { id: string; name: string } | null }>(`/api/doc-reviews?docId=${docId}`)
      .then((r) => { setRounds(r.rounds); setCounselor(r.counselor); })
      .catch(() => { setRounds([]); setCounselor(null); });
  };

  const share = async () => {
    if (!active) return;
    setSharing(true);
    try {
      await api("/api/doc-reviews", { method: "POST", body: { docId: active.id, requestNote: shareNote } });
      setShareOpen(false); setShareNote(""); setFeedbackOpen(true);
      loadRounds(active.id);
      toast({ title: "Draft shared", body: counselor ? `${counselor.name} will read it and answer here.` : "Your counselor will read it here.", variant: "success" });
    } catch (e: any) {
      toast({ title: "Could not share", body: e.message, variant: "error" });
    } finally { setSharing(false); }
  };

  // autosave every 4s when dirty
  useEffect(() => {
    if (!dirty || !active) return;
    const t = setTimeout(async () => {
      try {
        await api("/api/documents", { method: "PATCH", body: { id: active.id, content } });
        setDirty(false); setSavedAt(new Date().toLocaleTimeString()); clearDraft(active.id);
      } catch { /* offline — the local mirror keeps the text safe */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [content, dirty, active]);

  // mirror to localStorage as the user types (cheap, sync, survives reload)
  useEffect(() => {
    if (!dirty || !active) return;
    writeDraft(active.id, content);
  }, [content, dirty, active]);

  const openDoc = (d: Doc) => {
    setActive(d); setContent(d.content); setDirty(false); setHistoryOpen(false); setVersions(null); setRecovered(null); setComparing(null);
    loadRounds(d.id);
    const mirror = readDrafts()[d.id];
    if (mirror && mirror.content.trim() && mirror.content !== d.content && mirror.ts > new Date(d.updatedAt).getTime()) {
      setRecovered({ content: mirror.content, minutes: Math.max(1, Math.round((Date.now() - mirror.ts) / 60000)) });
    }
  };
  const applyRecovered = () => {
    if (!recovered || !active) return;
    setContent(recovered.content); setDirty(true); setRecovered(null);
    toast({ title: "Recovered draft applied", body: "It will autosave when you're back online.", variant: "success" });
  };
  const create = async () => {
    if (!newName.trim()) return;
    const r = await api<{ doc: Doc }>("/api/documents", { method: "POST", body: { name: newName, kind: newKind, content: "" } });
    setNewOpen(false); setNewName(""); await load(); openDoc(r.doc);
    toast({ title: "Document created", body: "Autosave runs as you type.", variant: "success" });
  };
  const remove = async (id: string) => {
    await api("/api/documents", { method: "DELETE", body: { id } });
    if (active?.id === id) setActive(null);
    clearDraft(id);
    load(); toast({ title: "Document deleted" });
  };
  const saveNow = async () => {
    if (!active) return;
    await api("/api/documents", { method: "PATCH", body: { id: active.id, content } });
    setDirty(false); setSavedAt(new Date().toLocaleTimeString()); clearDraft(active.id);
    toast({ title: "Saved — new version stored", body: "Previous text kept in history.", variant: "success" });
  };

  if (docs === null) return <div className="py-10"><SkeletonList rows={5} /></div>;

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Command Center" title="Document vault"
        lede="Essays, transcripts and everything in between — encoded at rest, versioned automatically, reusable across applications. Drafts autosave; nothing is ever sent to third parties." />

      <div className="grid lg:grid-cols-[300px_1fr] gap-6">
        <div className="space-y-2.5">
          <Button className="w-full" variant="outline" onClick={() => setNewOpen(true)}><Plus size={14} className="mr-1.5" /> New document</Button>
          {docs.length === 0 && (
            <div className="rounded-xl border hairline border-dashed p-6 text-center">
              <FileLock2 size={20} className="mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Empty vault. Start with your Common App essay draft.</p>
            </div>
          )}
          {docs.map((d) => {
            const Icon = KINDS.find((k) => k.id === d.kind)?.icon ?? File;
            return (
              <button key={d.id} onClick={() => openDoc(d)}
                className={`w-full text-left rounded-xl border p-3.5 transition-colors ${active?.id === d.id ? "border-primary bg-primary/5" : "hairline bg-card hover:bg-secondary/40"}`}>
                <div className="flex items-center gap-2.5">
                  <Icon size={15} className="text-primary shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{d.name}</div>
                    <div className="text-[11px] text-muted-foreground">{KINDS.find((k) => k.id === d.kind)?.label ?? d.kind} · {d.versions} versions · {fmtDate(d.updatedAt)}</div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="min-w-0">
          {active ? (
            <div className="rounded-xl border hairline bg-card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b hairline">
                <Input value={active.name} onChange={(e) => setActive({ ...active, name: e.target.value })}
                  onBlur={async () => { await api("/api/documents", { method: "PATCH", body: { id: active.id, name: active.name } }); load(); }}
                  className="border-0 px-0 h-8 font-medium text-sm focus-visible:ring-0 max-w-[280px]" aria-label="Document name" />
                <span className="text-[11px] text-muted-foreground ml-auto flex items-center gap-1.5">
                  {offline && (
                    <span className="inline-flex items-center gap-1 text-accent font-medium" role="status">
                      <WifiOff size={12} /> offline — drafts stay on this device
                    </span>
                  )}
                  {dirty ? (<><span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" /> unsaved — autosaving…</>) : savedAt ? (<>saved {savedAt}</>) : (<><History size={12} /> {active.versions} {active.versions === 1 ? "version" : "versions"}</>)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => historyOpen ? setHistoryOpen(false) : loadHistory(active)} aria-expanded={historyOpen}>
                  <History size={13} className="mr-1" /> History {historyOpen ? <ChevronUp size={12} className="ml-1" /> : <ChevronDown size={12} className="ml-1" />}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFeedbackOpen(!feedbackOpen)} aria-expanded={feedbackOpen}
                  title={counselor ? `Share this draft with ${counselor.name} for a human review` : "Counselor feedback on this draft"}>
                  <MailOpen size={13} className="mr-1" /> Feedback
                  {rounds?.some((r) => r.status === "requested") && <span className="ml-1 w-1.5 h-1.5 rounded-full bg-accent animate-pulse" aria-label="review pending" />}
                  {feedbackOpen ? <ChevronUp size={12} className="ml-1" /> : <ChevronDown size={12} className="ml-1" />}
                </Button>
                <Button size="sm" variant="ghost" onClick={saveNow}><Save size={13} className="mr-1" /> Save version</Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(active.id)}><Trash2 size={13} /></Button>
              </div>
              {recovered && (
                <div className="border-b hairline bg-accent/8 px-4 py-3 flex flex-wrap items-center gap-3 animate-rise" role="alert">
                  <Undo2 size={15} className="text-accent shrink-0" />
                  <div className="text-xs flex-1 min-w-40">
                    <p className="font-medium">Unsaved draft from ~{recovered.minutes} min ago is still here</p>
                    <p className="text-muted-foreground">Saved on this device before it could reach the server — nothing was lost.</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={applyRecovered}>Apply draft</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRecovered(null)}>Discard</Button>
                </div>
              )}
              {historyOpen && (
                <div className="border-b hairline bg-secondary/30 px-4 py-3 animate-rise" aria-label="Version history">
                  {versions === null ? (
                    <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-8 rounded-md bg-secondary/60 animate-pulse" />)}</div>
                  ) : versions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No earlier versions yet — every save or autosave change will be archived here.</p>
                  ) : (
                    <>
                    <ol className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {[...versions].reverse().map((v, i) => {
                        const idx = versions.length - 1 - i;
                        return (
                        <li key={i} className="flex items-center gap-3 rounded-lg border hairline bg-card px-3 py-2 text-xs">
                          <span className="font-mono text-[10px] text-muted-foreground w-10 shrink-0">v{idx + 1}</span>
                          <span className="flex-1 min-w-0 truncate text-muted-foreground">{v.words} words · saved {ago(v.savedAt)}</span>
                          <Button size="sm" variant={comparing === idx ? "secondary" : "ghost"} className="h-6 px-2 text-[11px]" onClick={() => setComparing(comparing === idx ? null : idx)}>
                            {comparing === idx ? "Close diff" : "Compare"}
                          </Button>
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={restoring !== null} onClick={() => restore(idx)}>
                            <RotateCcw size={11} className="mr-1" /> {restoring === idx ? "Restoring…" : "Restore"}
                          </Button>
                        </li>
                        );
                      })}
                    </ol>
                    {comparing !== null && versions[comparing] && (
                      <div className="mt-2.5 rounded-lg border hairline bg-card p-3.5 animate-rise" aria-label="Version comparison">
                        {(() => {
                          const ops: DiffOp[] = diffWords(versions[comparing].content, content);
                          const stats = diffStats(ops);
                          return (
                            <>
                              <div className="flex items-center gap-2 mb-2 text-[11px]">
                                <span className="font-semibold">v{comparing + 1} → current</span>
                                <span className="text-primary">+{stats.added} words</span>
                                <span className="text-destructive">−{stats.removed} words</span>
                                <span className="text-muted-foreground ml-auto">word-level · computed on your device</span>
                              </div>
                              <div className="max-h-48 overflow-y-auto rounded-md bg-secondary/30 p-3 text-[12.5px] leading-[1.75] whitespace-pre-wrap font-serif">
                                {ops.map((op, k) => op.type === "same"
                                  ? <span key={k}>{op.text}</span>
                                  : op.type === "add"
                                    ? <span key={k} className="bg-primary/15 text-primary rounded-sm">{op.text}</span>
                                    : <span key={k} className="bg-destructive/10 text-destructive line-through rounded-sm">{op.text}</span>)}
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    )}
                    </>
                  )}
                </div>
              )}
              {feedbackOpen && (
                <div className="border-b hairline bg-secondary/30 px-4 py-3 animate-rise" aria-label="Draft feedback rounds">
                  {rounds === null ? (
                    <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="h-10 rounded-md bg-secondary/60 animate-pulse" />)}</div>
                  ) : (
                    <>
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Human review rounds</span>
                      {counselor && (
                        <Button size="sm" variant="outline" className="h-6.5 px-2.5 text-[11px] ml-auto border-accent/50 text-accent hover:bg-accent/10" onClick={() => setShareOpen(true)} disabled={rounds.some((r) => r.status === "requested")}>
                          <MailOpen size={11} className="mr-1" />
                          {rounds.some((r) => r.status === "requested") ? "With " + counselor.name.split(" ")[0] + " now" : `Ask ${counselor.name.split(" ")[0]} to review`}
                        </Button>
                      )}
                    </div>
                    {!counselor && rounds.length === 0 ? (
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        When a counselor adds you to their caseload, you can share a draft here — read-only — and get a human review back: what works, what to revise, one honest sentence. The AI coach is instant; a counselor knows your whole story.
                      </p>
                    ) : rounds.length === 0 ? (
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        No rounds yet on this draft. Share it with {counselor?.name.split(" ")[0]} for a read — your text stays yours; they can read it, never edit your vault.
                      </p>
                    ) : (
                      <ol className="space-y-2.5 max-h-72 overflow-y-auto grabbing-scroll pr-1 review-timeline">
                        {rounds.map((r, i) => {
                          const n = rounds.length - i;
                          return (
                            <li key={r.id} className="rounded-lg border hairline bg-card p-3.5">
                              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                                <span className="font-mono text-[10px] text-muted-foreground">ROUND {n}</span>
                                <span className="text-xs font-medium">{r.counselor?.name ?? "Counselor"}</span>
                                {r.status === "requested" ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-accent bg-accent/10 rounded-full px-2 py-0.5">
                                    <Hourglass size={10} /> awaiting review
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-primary bg-primary/10 rounded-full px-2 py-0.5">
                                    <CheckCircle2 size={10} /> reviewed
                                  </span>
                                )}
                                <span className="ml-auto text-[10.5px] text-muted-foreground">{r.status === "reviewed" && r.reviewedAt ? `answered ${ago(r.reviewedAt)}` : `shared ${ago(r.createdAt)}`}</span>
                              </div>
                              {r.requestNote && (
                                <p className="text-xs text-muted-foreground italic mb-2">“{r.requestNote}”</p>
                              )}
                              {r.status === "reviewed" && (
                                <div className="space-y-2 mt-2">
                                  {r.strengths && (
                                    <div className="flex gap-2 text-[12.5px] leading-relaxed">
                                      <CheckCircle2 size={13} className="text-primary shrink-0 mt-0.5" aria-hidden="true" />
                                      <div><span className="text-[10px] font-semibold uppercase tracking-wider text-primary block">What works</span>{r.strengths}</div>
                                    </div>
                                  )}
                                  {r.consider && (
                                    <div className="flex gap-2 text-[12.5px] leading-relaxed">
                                      <PenLine size={13} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                                      <div><span className="text-[10px] font-semibold uppercase tracking-wider text-accent block">Revise</span>{r.consider}</div>
                                    </div>
                                  )}
                                  {r.verdict && (
                                    <blockquote className="border-l-2 border-primary/50 pl-3 font-serif text-[13.5px] leading-relaxed italic">{r.verdict}</blockquote>
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    </>
                  )}
                </div>
              )}
              <Textarea value={content} onChange={(e) => { setContent(e.target.value); setDirty(true); }}
                className="border-0 rounded-none min-h-[420px] resize-y text-[14px] leading-[1.8] focus-visible:ring-0 font-serif"
                placeholder="Paste or write here. Version history keeps every saved draft…" aria-label="Document content" />
              <div className="px-4 py-2.5 border-t hairline text-[11px] text-muted-foreground flex items-center justify-between">
                <span>{content.trim() ? content.trim().split(/\s+/).length : 0} words</span>
                <span>Encoded at rest · self-hostable · exportable with your data</span>
              </div>
            </div>
          ) : (
            <EmptyState icon={FileLock2} title="Select or create a document" body="The vault keeps version history for every save — reuse your essays and transcripts across applications without re-uploading." />
          )}
        </div>
      </div>

      {shareOpen && active && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" onClick={() => setShareOpen(false)}>
          <div className="bg-card rounded-xl border hairline p-5 w-full max-w-md space-y-4 card-shadow animate-rise" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">Share “{active.name}”</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {counselor?.name} gets read-only access to <b>this draft as it is saved right now</b> — they can read and review it, never edit your vault. Save the latest version first if you've been typing.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="share-note">Where should they look? (optional)</Label>
              <Textarea id="share-note" value={shareNote} onChange={(e) => setShareNote(e.target.value)} rows={3}
                placeholder="e.g. Does the generator story land, or should I switch to the WAEC paragraph?" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShareOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={share} disabled={sharing}>{sharing ? "Sharing…" : counselor ? `Share with ${counselor.name.split(" ")[0]}` : "Share"}</Button>
            </div>
          </div>
        </div>
      )}

      {newOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" onClick={() => setNewOpen(false)}>
          <div className="bg-card rounded-xl border hairline p-5 w-full max-w-sm space-y-4 card-shadow animate-rise" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">New document</h3>
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Common App essay — draft 1" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={newKind} onValueChange={setNewKind}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{KINDS.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setNewOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={create}>Create</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
