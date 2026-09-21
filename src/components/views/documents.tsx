"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileLock2, Plus, History, Save, Trash2, FileText, GraduationCap, ScrollText, MailOpen, Award, File, Pencil } from "lucide-react";

type Doc = { id: string; name: string; kind: string; content: string; versions: number; updatedAt: string };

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

  const load = () => api<{ docs: Doc[] }>("/api/documents").then((r) => setDocs(r.docs));
  useEffect(() => { load(); }, []);

  // autosave every 4s when dirty
  useEffect(() => {
    if (!dirty || !active) return;
    const t = setTimeout(async () => {
      try {
        await api("/api/documents", { method: "PATCH", body: { id: active.id, content } });
        setDirty(false); setSavedAt(new Date().toLocaleTimeString());
      } catch { /* retried on next keystroke */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [content, dirty, active]);

  const openDoc = (d: Doc) => { setActive(d); setContent(d.content); setDirty(false); };
  const create = async () => {
    if (!newName.trim()) return;
    const r = await api<{ doc: Doc }>("/api/documents", { method: "POST", body: { name: newName, kind: newKind, content: "" } });
    setNewOpen(false); setNewName(""); await load(); openDoc(r.doc);
    toast({ title: "Document created", body: "Autosave runs as you type.", variant: "success" });
  };
  const remove = async (id: string) => {
    await api("/api/documents", { method: "DELETE", body: { id } });
    if (active?.id === id) setActive(null);
    load(); toast({ title: "Document deleted" });
  };
  const saveNow = async () => {
    if (!active) return;
    await api("/api/documents", { method: "PATCH", body: { id: active.id, content } });
    setDirty(false); setSavedAt(new Date().toLocaleTimeString());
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
                  {dirty ? (<><span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" /> unsaved — autosaving…</>) : savedAt ? (<>saved {savedAt}</>) : (<><History size={12} /> {active.versions} versions</>)}
                </span>
                <Button size="sm" variant="ghost" onClick={saveNow}><Save size={13} className="mr-1" /> Save version</Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(active.id)}><Trash2 size={13} /></Button>
              </div>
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
