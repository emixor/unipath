"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PageBanner, EmptyState } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Briefcase, Plus, Download, Upload, Trash2, Trophy, FlaskConical, HeartHandshake, Code2, GraduationCap, Building2, Globe, Copy } from "lucide-react";

type Entry = { id: string; kind: string; title: string; org: string; period: string; description: string; highlights: string[]; url: string };

const KINDS = [
  { id: "project", label: "Project", icon: Code2 },
  { id: "award", label: "Award", icon: Trophy },
  { id: "activity", label: "Extracurricular", icon: HeartHandshake },
  { id: "research", label: "Research", icon: FlaskConical },
  { id: "work", label: "Work", icon: Building2 },
  { id: "volunteering", label: "Volunteering", icon: HeartHandshake },
];

export function PortfolioView() {
  const { user, toast, go } = useApp();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState("json");
  const [importText, setImportText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api<{ entries: Entry[] }>("/api/portfolio").then((r) => setEntries(r.entries));
  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!editing) return;
    if (editing.id) await api("/api/portfolio", { method: "PATCH", body: editing });
    else await api("/api/portfolio", { method: "POST", body: editing });
    setEditing(null); load(); toast({ title: "Portfolio updated", variant: "success" });
  };
  const remove = async (id: string) => { await api("/api/portfolio", { method: "DELETE", body: { id } }); load(); };
  const runImport = async () => {
    try {
      const r = await api<{ imported: number }>("/api/portfolio", { method: "PUT", body: { format: importFormat, text: importText } });
      setImportOpen(false); setImportText(""); load();
      toast({ title: `Imported ${r.imported} entries`, variant: "success" });
    } catch (e: any) { toast({ title: "Import failed", body: e.message, variant: "error" }); }
  };
  const onFile = (f: File) => {
    const reader = new FileReader();
    reader.onload = () => { setImportText(String(reader.result ?? "")); };
    reader.readAsText(f);
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "unipath-portfolio.json"; a.click();
  };
  const exportPdf = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    w.document.write(`<!doctype html><html><head><title>${user?.name} — UniPath Portfolio</title><style>body{font-family:Georgia,serif;max-width:760px;margin:40px auto;color:#1C1B22;line-height:1.65}h1{font-size:2rem;border-bottom:2px solid #14524B;padding-bottom:8px}h2{color:#14524B;font-size:1rem;text-transform:uppercase;letter-spacing:.1em;margin-top:1.6rem}.e{margin:1rem 0;padding-left:1rem;border-left:2px solid #C86B3C}.muted{color:#777;font-size:.85rem}li{margin:.2rem 0}</style></head><body>
    <h1>${esc(user?.name ?? "")}</h1><p class="muted">${esc(user?.field ?? "")} · ${esc(user?.country ?? "")} · ${new Date().toDateString()}</p>
    ${entries?.map((e) => `<div class="e"><strong>${esc(e.title)}</strong> — ${esc(e.org)} <span class="muted">(${esc(e.period)})</span><p>${esc(e.description)}</p><ul>${e.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>`).join("")}
    </body></html>`);
    w.document.close(); setTimeout(() => w.print(), 300);
  };
  const copyPublicLink = () => { navigator.clipboard?.writeText(`${location.origin}/?portfolio=${user?.id ?? ""}`); toast({ title: "Public link copied", body: "Anyone with the link can view your portfolio page." }); };

  if (entries === null) return <div className="py-10"><div className="h-40 rounded-xl bg-secondary/50 animate-pulse-soft" /></div>;

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Path" title="Portfolio / CV hub"
        lede="Structured entries aligned with Common App activity categories — import from JSON, LinkedIn CSV or Europass XML, export as polished PDF, JSON or a public link." />

      <div className="flex flex-wrap gap-2 mb-6">
        <Button variant="outline" size="sm" onClick={() => { setEditing({ id: "", kind: "project", title: "", org: "", period: "", description: "", highlights: [], url: "" }); }}><Plus size={14} className="mr-1" /> Add entry</Button>
        <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}><Upload size={14} className="mr-1" /> Import</Button>
        <Button variant="outline" size="sm" onClick={exportPdf}><Download size={14} className="mr-1" /> PDF</Button>
        <Button variant="outline" size="sm" onClick={exportJson}><Download size={14} className="mr-1" /> JSON</Button>
        <Button variant="outline" size="sm" onClick={copyPublicLink}><Globe size={14} className="mr-1" /> Copy public link</Button>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => go("settings")}><Copy size={13} className="mr-1" /> GDPR export in Settings</Button>
      </div>

      {entries.length === 0 ? (
        <EmptyState icon={Briefcase} title="Your portfolio starts with one honest entry" body="Depth beats breadth: one project with three real outcomes reads stronger than ten memberships. Import or add your first."
          action={<Button onClick={() => setEditing({ id: "", kind: "project", title: "", org: "", period: "", description: "", highlights: [], url: "" })}><Plus size={14} className="mr-1.5" /> Add first entry</Button>} />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {entries.map((e) => {
            const Icon = KINDS.find((k) => k.id === e.kind)?.icon ?? Briefcase;
            return (
              <article key={e.id} className="rounded-xl border hairline bg-card p-5 group hover:card-shadow transition-shadow">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-secondary grid place-items-center shrink-0"><Icon size={16} className="text-primary" /></div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display font-semibold leading-snug">{e.title}</h3>
                    <div className="text-xs text-muted-foreground mt-0.5">{e.org}{e.period && ` · ${e.period}`}</div>
                    {e.description && <p className="text-[13px] text-muted-foreground leading-relaxed mt-2">{e.description}</p>}
                    {e.highlights.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {e.highlights.map((h, i) => <li key={i} className="text-[13px] flex gap-1.5"><span className="text-accent">◆</span>{h}</li>)}
                      </ul>
                    )}
                    {e.url && <a href={e.url} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline underline-offset-2 mt-2 inline-block">{e.url}</a>}
                  </div>
                  <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditing(e)} aria-label="Edit"><Upload size={0} className="hidden" /><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => remove(e.id)} aria-label="Delete"><Trash2 size={13} /></Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* edit dialog */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4 overflow-y-auto" role="dialog" aria-modal="true" onClick={() => setEditing(null)}>
          <div className="bg-card rounded-xl border hairline p-5 w-full max-w-lg space-y-3.5 card-shadow animate-rise my-8" onClick={(ev) => ev.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">{editing.id ? "Edit entry" : "Add entry"}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={editing.kind} onValueChange={(v) => setEditing({ ...editing, kind: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{KINDS.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Period</Label>
                <Input value={editing.period} onChange={(e) => setEditing({ ...editing, period: e.target.value })} placeholder="2024 — present" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="e.g. Founded a peer-advising community" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>Organization</Label>
              <Input value={editing.org} onChange={(e) => setEditing({ ...editing, org: e.target.value })} placeholder="School, club, self-founded…" />
            </div>
            <div className="space-y-1.5">
              <Label>Description <span className="font-normal text-muted-foreground">— Common App hint: role, size, impact</span></Label>
              <Textarea value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} rows={3} />
            </div>
            <div className="space-y-1.5">
              <Label>Highlights <span className="font-normal text-muted-foreground">(one per line — numbers help)</span></Label>
              <Textarea value={editing.highlights.join("\n")} onChange={(e) => setEditing({ ...editing, highlights: e.target.value.split("\n").filter(Boolean) })} rows={3} placeholder={"3,000 members\n40 volunteer mentors"} />
            </div>
            <div className="space-y-1.5">
              <Label>Link</Label>
              <Input value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} placeholder="https://…" />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
              <Button size="sm" onClick={save} disabled={!editing.title.trim()}>Save entry</Button>
            </div>
          </div>
        </div>
      )}

      {/* import dialog */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" onClick={() => setImportOpen(false)}>
          <div className="bg-card rounded-xl border hairline p-5 w-full max-w-md space-y-3.5 card-shadow animate-rise" onClick={(ev) => ev.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">Import portfolio</h3>
            <Select value={importFormat} onValueChange={setImportFormat}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="json">JSON (UniPath / generic)</SelectItem>
                <SelectItem value="linkedin">LinkedIn CSV export (positions.csv)</SelectItem>
                <SelectItem value="europass">Europass XML</SelectItem>
              </SelectContent>
            </Select>
            <input ref={fileRef} type="file" accept=".json,.csv,.xml,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
            <Button variant="outline" size="sm" className="w-full" onClick={() => fileRef.current?.click()}>Upload file</Button>
            <Textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={6} placeholder="…or paste content here" className="text-xs font-mono" />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setImportOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={runImport} disabled={!importText.trim()}>Import</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
