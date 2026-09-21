"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { applyTheme } from "@/components/theme-boot";
import { PageBanner } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Moon, Sun, Palette, Rows3, EyeOff, BellRing, Download, Trash2, ShieldCheck, Save } from "lucide-react";

const ACCENTS = [
  { id: "terracotta", color: "#C86B3C", label: "Terracotta" },
  { id: "moss", color: "#5E6B3C", label: "Moss" },
  { id: "ochre", color: "#B98A2F", label: "Ochre" },
  { id: "plum", color: "#7A3E52", label: "Plum" },
  { id: "slate", color: "#4E6E77", label: "Slate teal" },
];

export function SettingsView() {
  const { user, setUser, toast } = useApp();
  const [theme, setTheme] = useState("light");
  const [accent, setAccent] = useState("terracotta");
  const [density, setDensity] = useState("comfortable");
  const [reduce, setReduce] = useState(false);
  const [quietFrom, setQuietFrom] = useState("22:00");
  const [quietTo, setQuietTo] = useState("07:00");
  const [notifCats, setNotifCats] = useState<Record<string, boolean>>({ deadlines: true, social: true, events: true, badges: true, messages: true });
  const [confirmDelete, setConfirmDelete] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
    setTheme(localStorage.getItem("unipath-theme") ?? "light");
    setAccent(localStorage.getItem("unipath-accent") ?? "terracotta");
    setDensity(localStorage.getItem("unipath-density") ?? "comfortable");
    setReduce(localStorage.getItem("unipath-reduce") === "1");
    if (user?.quietHours?.from) setQuietFrom(user.quietHours.from);
    if (user?.quietHours?.to) setQuietTo(user.quietHours.to);
    });
  }, [user?.id]);

  const persist = (key: string, value: string) => localStorage.setItem(key, value);
  const applyAll = (t = theme, a = accent, d = density, r = reduce) => applyTheme(t, a, d, r);

  const saveAppearance = async () => {
    persist("unipath-theme", theme); persist("unipath-accent", accent); persist("unipath-density", density); persist("unipath-reduce", reduce ? "1" : "0");
    applyAll();
    await api("/api/profile", { method: "PATCH", body: { accent, density, reducedMotion: reduce, quietHours: { from: quietFrom, to: quietTo } } });
    toast({ title: "Appearance saved", body: "Applies across every device you log in on.", variant: "success" });
  };

  const exportData = async (format: "json" | "pdf") => {
    if (format === "json") { location.href = "/api/export?format=json"; return; }
    window.open("/api/export?format=pdf", "_blank");
  };

  const deleteAccount = async () => {
    if (confirmDelete !== "DELETE") { toast({ title: "Type DELETE to confirm", variant: "error" }); return; }
    setBusy(true);
    try {
      await api("/api/account", { method: "DELETE", body: { confirm: "DELETE" } });
      location.reload();
    } catch (e: any) { toast({ title: e.message, variant: "error" }); setBusy(false); }
  };

  return (
    <div className="py-8 animate-fadein max-w-3xl">
      <PageBanner kicker="Settings" title="Make UniPath yours"
        lede="Progressive disclosure: everything here is optional. Defaults are chosen for readability and calm." />

      <div className="space-y-6">
        {/* Appearance */}
        <section className="rounded-xl border hairline bg-card p-5 space-y-5">
          <h3 className="font-display font-semibold flex items-center gap-2"><Palette size={16} className="text-primary" /> Appearance</h3>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Theme</div>
              <div className="text-xs text-muted-foreground">Paper (light) or Ember (warm charcoal — never pure black)</div>
            </div>
            <div className="inline-flex rounded-lg border hairline overflow-hidden">
              <button onClick={() => { setTheme("light"); applyAll("light"); }} className={`px-3 py-2 text-sm inline-flex items-center gap-1.5 ${theme === "light" ? "bg-primary text-primary-foreground" : ""}`}><Sun size={14} /> Paper</button>
              <button onClick={() => { setTheme("dark"); applyAll("dark"); }} className={`px-3 py-2 text-sm inline-flex items-center gap-1.5 ${theme === "dark" ? "bg-primary text-primary-foreground" : ""}`}><Moon size={14} /> Ember</button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <div className="text-sm font-medium">Accent color</div>
              <div className="text-xs text-muted-foreground">Used for highlights, deadlines and streaks</div>
            </div>
            <div className="flex gap-2">
              {ACCENTS.map((a) => (
                <button key={a.id} onClick={() => { setAccent(a.id); applyAll(theme, a.id); }} title={a.label}
                  className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-110 ${accent === a.id ? "border-foreground scale-110" : "border-transparent"}`}
                  style={{ background: a.color }} aria-label={a.label} />
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Density</div>
              <div className="text-xs text-muted-foreground">Compact fits more on small screens</div>
            </div>
            <div className="inline-flex rounded-lg border hairline overflow-hidden">
              {(["compact", "comfortable"] as const).map((d) => (
                <button key={d} onClick={() => { setDensity(d); applyAll(theme, accent, d); }} className={`px-3 py-2 text-sm capitalize ${density === d ? "bg-primary text-primary-foreground" : ""}`}><Rows3 size={13} className="inline mr-1" />{d}</button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Reduced motion</div>
              <div className="text-xs text-muted-foreground">Also respects your system <code className="text-[10px]">prefers-reduced-motion</code> automatically</div>
            </div>
            <Switch checked={reduce} onCheckedChange={(v) => { setReduce(v); applyAll(theme, accent, density, v); }} aria-label="Reduced motion" />
          </div>
          <div className="flex justify-end pt-1">
            <Button size="sm" onClick={saveAppearance}><Save size={13} className="mr-1.5" /> Save appearance</Button>
          </div>
        </section>

        {/* Notifications */}
        <section className="rounded-xl border hairline bg-card p-5 space-y-4">
          <h3 className="font-display font-semibold flex items-center gap-2"><BellRing size={16} className="text-primary" /> Notifications</h3>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
            {[["deadlines", "Deadline reminders"], ["social", "Likes & comments"], ["events", "Event reminders"], ["badges", "Badges & milestones"], ["messages", "Direct messages"]].map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm">{label}</span>
                <Switch checked={notifCats[k]} onCheckedChange={(v) => setNotifCats((c) => ({ ...c, [k]: v }))} />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-3 flex-wrap pt-2 border-t hairline">
            <span className="text-sm">Quiet hours</span>
            <Input type="time" value={quietFrom} onChange={(e) => setQuietFrom(e.target.value)} className="w-[110px] h-8 text-xs" />
            <span className="text-muted-foreground text-sm">to</span>
            <Input type="time" value={quietTo} onChange={(e) => setQuietTo(e.target.value)} className="w-[110px] h-8 text-xs" />
            <span className="text-[11px] text-muted-foreground">no pings during these hours — focus mode</span>
          </div>
        </section>

        {/* Privacy & data */}
        <section className="rounded-xl border hairline bg-card p-5 space-y-4">
          <h3 className="font-display font-semibold flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Privacy & your data</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">GDPR-style rights on a self-hostable app: export everything (JSON for machines, printable HTML for humans), then delete your account — permanent, complete, no "contact support".</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => exportData("json")}><Download size={13} className="mr-1.5" /> Export JSON</Button>
            <Button variant="outline" size="sm" onClick={() => exportData("pdf")}><Download size={13} className="mr-1.5" /> Export printable PDF</Button>
          </div>
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 space-y-2.5">
            <div className="text-sm font-medium text-destructive flex items-center gap-2"><Trash2 size={14} /> Delete account</div>
            <p className="text-xs text-muted-foreground">Exports first, then delete. Type <strong>DELETE</strong> to confirm. This erases your profile, applications, documents, posts and messages.</p>
            <div className="flex gap-2">
              <Input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder="DELETE" className="max-w-[140px] h-8 text-xs" />
              <Button size="sm" variant="destructive" onClick={deleteAccount} disabled={busy || confirmDelete !== "DELETE"}>Delete forever</Button>
            </div>
          </div>
        </section>

        {/* About */}
        <section className="rounded-xl border hairline bg-card p-5">
          <h3 className="font-display font-semibold mb-2">About UniPath</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Free and open source under AGPL-3.0. No ads, no tracking pixels, no data selling. Self-host with <code className="text-xs bg-secondary px-1 py-0.5 rounded">docker compose up</code>. The AI layer plugs into any OpenAI-compatible endpoint — or runs fully offline with the rule-based engine.
          </p>
        </section>
      </div>
    </div>
  );
}
