"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { applyTheme } from "@/components/theme-boot";
import { PageBanner } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Moon, Sun, Palette, Rows3, BellRing, Download, Trash2, ShieldCheck, Save,
  Link2, Copy, Check, Plus, Ban, Info, Eye, AlertTriangle, Users,
} from "lucide-react";

const ACCENTS = [
  { id: "terracotta", color: "#C86B3C", label: "Terracotta" },
  { id: "moss", color: "#5E6B3C", label: "Moss" },
  { id: "ochre", color: "#B98A2F", label: "Ochre" },
  { id: "plum", color: "#7A3E52", label: "Plum" },
  { id: "slate", color: "#4E6E77", label: "Slate teal" },
];

type SharedLinkVM = {
  id: string;
  label: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  views: number;
  createdAt: string;
};

const SCOPES: { id: string; label: string; hint: string }[] = [
  { id: "applications", label: "Applications", hint: "universities, programs, statuses, decisions" },
  { id: "deadlines", label: "Upcoming deadlines", hint: "next six application + task dates" },
  { id: "roadmap", label: "Roadmap", hint: "quarters and progress" },
  { id: "badges", label: "Badges", hint: "milestones earned" },
];
const SCOPE_SHORT: Record<string, string> = { applications: "Applications", deadlines: "Deadlines", roadmap: "Roadmap", badges: "Badges" };

const VIS_SECTIONS: { key: string; label: string; hint: string }[] = [
  { key: "profile", label: "Profile basics", hint: "name, country, field, bio" },
  { key: "portfolio", label: "Portfolio", hint: "documented wins & artifacts" },
  { key: "roadmap", label: "Roadmap", hint: "your quarter plan" },
  { key: "wellbeing", label: "Wellbeing", hint: "check-in pulse" },
  { key: "contacts", label: "Contacts", hint: "how people reach you" },
  { key: "activity", label: "Activity", hint: "streaks & daily activity" },
];
const VIS_LEVELS = [
  { value: "public", label: "Public" },
  { value: "connections", label: "Connections" },
  { value: "private", label: "Private" },
];

const NOTIF_CATS: [string, string][] = [
  ["deadlines", "Deadline reminders"],
  ["social", "Likes & comments"],
  ["events", "Event reminders"],
  ["badges", "Badges & milestones"],
  ["messages", "Direct messages"],
];

const daysLeft = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);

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

  // --- Privacy dashboard state ---
  const [visibility, setVisibility] = useState<Record<string, string>>({});
  const [anonDefault, setAnonDefault] = useState(false);
  const [moodSharing, setMoodSharing] = useState(false);
  const [mentor, setMentor] = useState(false);

  // --- Family & mentor summary state ---
  const [links, setLinks] = useState<SharedLinkVM[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newScopes, setNewScopes] = useState<string[]>(["applications", "deadlines"]);
  const [newExpiry, setNewExpiry] = useState("30");
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
    setTheme(localStorage.getItem("unipath-theme") ?? "light");
    setAccent(localStorage.getItem("unipath-accent") ?? "terracotta");
    setDensity(localStorage.getItem("unipath-density") ?? "comfortable");
    setReduce(localStorage.getItem("unipath-reduce") === "1");
    if (user?.quietHours?.from) setQuietFrom(user.quietHours.from);
    if (user?.quietHours?.to) setQuietTo(user.quietHours.to);
    // Privacy dashboard hydration (server truth; schema defaults as fallback).
    const u = user as any;
    setVisibility(u?.visibility ?? {});
    setAnonDefault(!!u?.anonDefault);
    setMoodSharing(!!u?.moodSharing);
    setMentor(!!u?.mentor);
    setNotifCats({ deadlines: true, social: true, events: true, badges: true, messages: true, ...(u?.notifCats ?? {}) });
    });
  }, [user?.id]);

  // Load my share links once the view mounts.
  useEffect(() => {
    let alive = true;
    api<{ links: SharedLinkVM[] }>("/api/shared-links")
      .then((r) => { if (alive) setLinks(r.links ?? []); })
      .catch(() => { if (alive) setLinks([]); });
    return () => { alive = false; };
  }, []);

  const persist = (key: string, value: string) => localStorage.setItem(key, value);
  const applyAll = (t = theme, a = accent, d = density, r = reduce) => applyTheme(t, a, d, r);

  const saveAppearance = async () => {
    persist("unipath-theme", theme); persist("unipath-accent", accent); persist("unipath-density", density); persist("unipath-reduce", reduce ? "1" : "0");
    applyAll();
    await api("/api/profile", { method: "PATCH", body: { accent, density, reducedMotion: reduce, quietHours: { from: quietFrom, to: quietTo } } });
    toast({ title: "Appearance saved", body: "Applies across every device you log in on.", variant: "success" });
  };

  /**
   * Optimistic profile PATCH with rollback: state flips immediately, and a
   * failed request restores the previous value with a loud toast.
   */
  const patchProfile = async (body: Record<string, unknown>, rollback: () => void, okTitle: string, okBody?: string) => {
    try {
      const res = await api<{ user?: any }>("/api/profile", { method: "PATCH", body });
      if (user && res?.user) setUser({ ...user, ...res.user });
      toast({ title: okTitle, body: okBody, variant: "success" });
    } catch (e: any) {
      rollback();
      toast({ title: "Couldn't save — change reverted", body: e?.message, variant: "error" });
    }
  };

  const toggleNotifCat = (key: string, value: boolean) => {
    const prev = notifCats;
    const next = { ...prev, [key]: value };
    setNotifCats(next);
    patchProfile({ notifCats: next }, () => setNotifCats(prev), "Notification preferences saved");
  };

  const setSectionVis = (section: string, level: string) => {
    const prev = visibility;
    const next = { ...prev, [section]: level };
    setVisibility(next);
    const label = VIS_SECTIONS.find((s) => s.key === section)?.label ?? section;
    patchProfile({ visibility: next }, () => setVisibility(prev), "Visibility updated", `${label} is now ${level}.`);
  };

  // --- Family & mentor summary handlers ---

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true); setTimeout(() => setCopied(false), 2000);
      toast({ title: "Copied to clipboard", variant: "success" });
    } catch {
      // Fallback for non-secure contexts (plain-http self-hosting).
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        setCopied(true); setTimeout(() => setCopied(false), 2000);
        toast({ title: "Copied to clipboard", variant: "success" });
      } catch {
        toast({ title: "Copy failed — select the link and copy manually", variant: "error" });
      }
    }
  };

  const toggleScope = (id: string, checked: boolean | "indeterminate") => {
    setNewScopes((s) => (checked === true ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  };

  const createLink = async () => {
    setCreating(true);
    try {
      const r = await api<{ link: SharedLinkVM; url: string; tokenShownOnce: boolean }>("/api/shared-links", {
        method: "POST",
        body: { label: newLabel, scopes: newScopes, expiresInDays: Number(newExpiry) },
      });
      setLinks((ls) => [r.link, ...(ls ?? [])]);
      setCreatedUrl(window.location.origin + r.url);
      setCreateOpen(false);
      setNewLabel("");
      setNewScopes(["applications", "deadlines"]);
      setNewExpiry("30");
    } catch (e: any) {
      toast({ title: e?.message ?? "Couldn't create the link", variant: "error" });
    }
    setCreating(false);
  };

  const revokeLink = async (id: string) => {
    setLinkBusy(true);
    try {
      const r = await api<{ link: SharedLinkVM }>("/api/shared-links", { method: "PATCH", body: { id, op: "revoke" } });
      setLinks((ls) => (ls ?? []).map((l) => (l.id === id ? r.link : l)));
      toast({ title: "Link revoked", body: "Anyone holding the old URL now sees an invalid-link page.", variant: "success" });
    } catch (e: any) {
      toast({ title: e?.message ?? "Couldn't revoke the link", variant: "error" });
    }
    setLinkBusy(false);
    setConfirmRevokeId(null);
  };

  const deleteLink = async (id: string) => {
    setLinkBusy(true);
    try {
      await api("/api/shared-links", { method: "DELETE", body: { id } });
      setLinks((ls) => (ls ?? []).filter((l) => l.id !== id));
      toast({ title: "Link deleted", body: "The record was removed from your account.", variant: "success" });
    } catch (e: any) {
      toast({ title: e?.message ?? "Couldn't delete the link", variant: "error" });
    }
    setLinkBusy(false);
  };

  // Auto-cancel an armed revoke confirmation after a beat.
  useEffect(() => {
    if (!confirmRevokeId) return;
    const t = setTimeout(() => setConfirmRevokeId(null), 4000);
    return () => clearTimeout(t);
  }, [confirmRevokeId]);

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

  const scrollToDataSection = () =>
    document.getElementById("privacy-data")?.scrollIntoView({ behavior: "smooth", block: "start" });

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
          <p className="text-xs text-muted-foreground">Changes save the moment you flip a switch.</p>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
            {NOTIF_CATS.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm">{label}</span>
                <Switch checked={notifCats[k]} onCheckedChange={(v) => toggleNotifCat(k, v)} aria-label={`${label} notifications`} />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-3 flex-wrap pt-2 border-t hairline">
            <span className="text-sm">Quiet hours</span>
            <Input type="time" value={quietFrom} onChange={(e) => setQuietFrom(e.target.value)} className="w-[110px] h-8 text-xs" aria-label="Quiet hours start" />
            <span className="text-muted-foreground text-sm">to</span>
            <Input type="time" value={quietTo} onChange={(e) => setQuietTo(e.target.value)} className="w-[110px] h-8 text-xs" aria-label="Quiet hours end" />
            <span className="text-[11px] text-muted-foreground">no pings during these hours — focus mode</span>
          </div>
        </section>

        {/* Family & mentor summary */}
        <section className="rounded-xl border hairline bg-card p-5 space-y-4">
          <h3 className="font-display font-semibold flex items-center gap-2"><Link2 size={16} className="text-primary" /> Family &amp; mentor summary</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Generate a read-only link a parent or mentor can open — no login needed. It never includes messages, journal, wellbeing, or essay drafts.
          </p>
          <div>
            <Button size="sm" onClick={() => setCreateOpen(true)}><Plus size={13} className="mr-1.5" /> Create link</Button>
          </div>

          <div className="space-y-2.5">
            {links === null ? (
              <div className="text-sm text-muted-foreground py-2">Loading your links…</div>
            ) : links.length === 0 ? (
              <div className="rounded-lg border hairline border-dashed p-4 text-sm text-muted-foreground">
                No summary links yet. Create one and send it to someone who cares about your progress.
              </div>
            ) : (
              links.map((l) => {
                const expired = !l.revokedAt && daysLeft(l.expiresAt) <= 0;
                const active = !l.revokedAt && !expired;
                const soon = active && daysLeft(l.expiresAt) < 7;
                return (
                  <div key={l.id} className="rounded-lg border hairline p-3 flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">{l.label}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {l.views} view{l.views === 1 ? "" : "s"} · created {fmtDate(l.createdAt)}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {l.scopes.map((s) => (
                          <span key={s} className="text-[10px] px-1.5 py-0.5 rounded-full border hairline text-muted-foreground">{SCOPE_SHORT[s] ?? s}</span>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <span className={`text-[11px] font-medium ${l.revokedAt ? "text-muted-foreground" : soon ? "text-accent" : "text-muted-foreground"}`}>
                        {l.revokedAt ? "Revoked" : expired ? "Expired" : `Expires in ${daysLeft(l.expiresAt)}d`}
                      </span>
                      <div className="flex gap-1.5">
                        {active && (
                          confirmRevokeId === l.id ? (
                            <Button size="sm" variant="destructive" disabled={linkBusy} onClick={() => revokeLink(l.id)}>
                              <Ban size={12} className="mr-1" /> Confirm revoke
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" disabled={linkBusy} onClick={() => setConfirmRevokeId(l.id)}>
                              <Ban size={12} className="mr-1" /> Revoke
                            </Button>
                          )
                        )}
                        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={linkBusy} onClick={() => deleteLink(l.id)} aria-label={`Delete link ${l.label}`}>
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Privacy dashboard */}
        <section className="rounded-xl border hairline bg-card p-5 space-y-5">
          <h3 className="font-display font-semibold flex items-center gap-2"><Eye size={16} className="text-primary" /> Privacy dashboard</h3>

          {/* a. Profile sections visibility */}
          <div className="space-y-2.5">
            <div>
              <div className="text-sm font-medium">Profile sections visibility</div>
              <p className="text-xs text-muted-foreground">Decide who can see each section of your profile. Private hides it from everyone but you.</p>
            </div>
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {VIS_SECTIONS.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm">{s.label}</div>
                    <div className="text-[11px] text-muted-foreground truncate">{s.hint}</div>
                  </div>
                  <Select value={visibility[s.key] ?? "public"} onValueChange={(v) => setSectionVis(s.key, v)}>
                    <SelectTrigger className="w-[132px] h-8 text-xs shrink-0" aria-label={`${s.label} visibility`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {VIS_LEVELS.map((lv) => (
                        <SelectItem key={lv.value} value={lv.value}>{lv.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t hairline" />

          {/* b/c/d. Consent switches */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Post anonymously by default</div>
              <div className="text-xs text-muted-foreground">Community posts and comments start anonymous. You can still choose per post.</div>
            </div>
            <Switch checked={anonDefault} onCheckedChange={(v) => { setAnonDefault(v); patchProfile({ anonDefault: v }, () => setAnonDefault(!v), "Privacy preference saved"); }} aria-label="Post anonymously by default" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Share mood trend with pact partners</div>
              <div className="text-xs text-muted-foreground">Your 7-day mood &amp; energy trend only — never notes, never check-in text.</div>
            </div>
            <Switch checked={moodSharing} onCheckedChange={(v) => { setMoodSharing(v); patchProfile({ moodSharing: v }, () => setMoodSharing(!v), "Privacy preference saved"); }} aria-label="Share mood trend with pact partners" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">Offer mentorship</div>
              <div className="text-xs text-muted-foreground">You appear in Discover People as an open mentor students can reach out to.</div>
            </div>
            <Switch checked={mentor} onCheckedChange={(v) => { setMentor(v); patchProfile({ mentor: v }, () => setMentor(!v), "Mentorship preference saved"); }} aria-label="Offer mentorship" />
          </div>

          <div className="border-t hairline" />

          {/* f. Info rows (non-toggle) */}
          <div className="space-y-3.5">
            <div className="flex items-start gap-2.5">
              <Info size={14} className="text-muted-foreground mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-sm font-medium">What UniPath stores</div>
                <p className="text-xs text-muted-foreground leading-relaxed">Your profile, applications, tasks, and documents. Vault documents are encrypted at rest on your own server — not on ours.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Info size={14} className="text-muted-foreground mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-sm font-medium">AI disclosure</div>
                <p className="text-xs text-muted-foreground leading-relaxed">AI tools send the text you submit plus profile counts to the connected model provider. Essay content only leaves the vault when you explicitly run it through a coach. No analytics, no third-party scripts, no ads.</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2.5">
                <Download size={14} className="text-muted-foreground mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">Data export</div>
                  <p className="text-xs text-muted-foreground">Take everything with you — machine-readable JSON or printable HTML.</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={scrollToDataSection}>Go to export</Button>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2.5">
                <Users size={14} className="text-muted-foreground mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">Delete account</div>
                  <p className="text-xs text-muted-foreground">Permanent and complete — exports first, then erasure.</p>
                </div>
              </div>
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={scrollToDataSection}>Go to account deletion</Button>
            </div>
          </div>
        </section>

        {/* Privacy & data */}
        <section id="privacy-data" className="rounded-xl border hairline bg-card p-5 space-y-4 scroll-mt-6">
          <h3 className="font-display font-semibold flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Privacy &amp; your data</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">GDPR-style rights on a self-hostable app: export everything (JSON for machines, printable HTML for humans), then delete your account — permanent, complete, no "contact support".</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => exportData("json")}><Download size={13} className="mr-1.5" /> Export JSON</Button>
            <Button variant="outline" size="sm" onClick={() => exportData("pdf")}><Download size={13} className="mr-1.5" /> Export printable PDF</Button>
          </div>
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 space-y-2.5">
            <div className="text-sm font-medium text-destructive flex items-center gap-2"><Trash2 size={14} /> Delete account</div>
            <p className="text-xs text-muted-foreground">Exports first, then delete. Type <strong>DELETE</strong> to confirm. This erases your profile, applications, documents, posts and messages.</p>
            <div className="flex gap-2">
              <Input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder="DELETE" className="max-w-[140px] h-8 text-xs" aria-label="Type DELETE to confirm account deletion" />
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

      {/* Create link dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Create a summary link</DialogTitle>
            <DialogDescription>
              Pick what a parent or mentor can see. They open the link in a browser — no account, no login.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="share-label" className="text-xs">Label (just for you)</Label>
              <Input id="share-label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={60}
                placeholder="Family summary" aria-label="Link label" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">What can they see?</Label>
              {SCOPES.map((s) => (
                <label key={s.id} htmlFor={`scope-${s.id}`} className="flex items-start gap-2.5 rounded-lg border hairline p-2.5 cursor-pointer hover:bg-secondary/40">
                  <Checkbox id={`scope-${s.id}`} checked={newScopes.includes(s.id)} onCheckedChange={(v) => toggleScope(s.id, v)} className="mt-0.5" />
                  <span>
                    <span className="text-sm font-medium block">{s.label}</span>
                    <span className="text-[11px] text-muted-foreground">{s.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Link expires after</Label>
              <Select value={newExpiry} onValueChange={setNewExpiry}>
                <SelectTrigger className="w-full h-9" aria-label="Link expiry">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={createLink} disabled={creating || newScopes.length === 0}>
              {creating ? "Creating…" : "Create link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Link-shown-once success dialog */}
      <Dialog open={createdUrl !== null} onOpenChange={(open) => { if (!open) setCreatedUrl(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Link ready — copy it now</DialogTitle>
            <DialogDescription>
              Send this to your parent or mentor. Anyone with it can read the summary until it expires or you revoke it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="flex gap-2">
              <Input readOnly value={createdUrl ?? ""} className="text-xs" aria-label="Shareable link" onFocus={(e) => e.currentTarget.select()} />
              <Button size="sm" onClick={() => createdUrl && copyText(createdUrl)} aria-live="polite">
                {copied ? <><Check size={13} className="mr-1.5" /> Copied</> : <><Copy size={13} className="mr-1.5" /> Copy</>}
              </Button>
            </div>
            <div className="rounded-lg border border-accent/40 bg-accent/10 p-3 flex items-start gap-2">
              <AlertTriangle size={14} className="text-accent mt-0.5 shrink-0" aria-hidden="true" />
              <p className="text-xs leading-relaxed">
                <span className="font-medium">You won&rsquo;t see this link again — copy it now.</span>{" "}
                <span className="text-muted-foreground">Only a one-way hash is stored on the server, so it can&rsquo;t be recovered or re-shown.</span>
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setCreatedUrl(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
