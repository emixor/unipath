"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { BADGES } from "@/lib/badges";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { HueAvatar, SkeletonList } from "@/components/ui-extra";
import type { NotificationItem, University } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  Compass, LayoutDashboard, Globe2, Scale, Star, Landmark, KanbanSquare, FileLock2,
  Route, Sparkles, Briefcase, Users, Rss, MessageCircle, CalendarDays, BookOpen,
  CalendarClock, Megaphone, Database,
  Calculator, Settings2, Bell, Search, Flame, Moon, Sun, Menu, LogOut, UserRound, X, Handshake, HeartPulse,
  Heart, MessageSquare, UserPlus, Mail, Hourglass, Award, Sparkle, ClipboardList, Flag, UserCheck, PenLine,
} from "lucide-react";

const NAV: { section: string; items: { view: string; label: string; icon: any }[] }[] = [
  { section: "Path", items: [
    { view: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { view: "applications", label: "Command Center", icon: KanbanSquare },
    { view: "offers", label: "Decision Desk", icon: Handshake },
    { view: "roadmap", label: "Roadmap", icon: Route },
    { view: "planner", label: "Planner", icon: CalendarClock },
    { view: "counselor", label: "AI Counselor", icon: Sparkles },
    { view: "documents", label: "Document Vault", icon: FileLock2 },
    { view: "portfolio", label: "Portfolio", icon: Briefcase },
    { view: "wellbeing", label: "Wellbeing", icon: HeartPulse },
  ]},
  { section: "Atlas", items: [
    { view: "atlas", label: "Universities", icon: Globe2 },
    { view: "scholarships", label: "Scholarships", icon: Landmark },
    { view: "compare", label: "Compare", icon: Scale },
    { view: "shortlist", label: "Shortlist", icon: Star },
  ]},
  { section: "People", items: [
    { view: "community", label: "Community", icon: Rss },
    { view: "stories", label: "Success Stories", icon: BookOpen },
    { view: "people", label: "Discover People", icon: Users },
    { view: "messages", label: "Messages", icon: MessageCircle },
    { view: "events", label: "Events", icon: CalendarDays },
  ]},
  { section: "More", items: [
    { view: "wiki", label: "Guides & Wiki", icon: BookOpen },
    { view: "tools", label: "Tools", icon: Calculator },
    { view: "profile", label: "My Profile", icon: UserRound },
    { view: "settings", label: "Settings", icon: Settings2 },
  ]},
];

// Role-aware nav: counselors and admins get their own desk section at the top.
function navFor(role?: string) {
  if (role === "counselor" || role === "admin") {
    return [
      { section: "Desk", items: [
        { view: "roster", label: "Counselor Desk", icon: ClipboardList },
        { view: "datahub", label: "Data Hub", icon: Database },
      ] },
      ...NAV,
    ];
  }
  return NAV;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, view, go, commandOpen, setCommandOpen, notifOpen, setNotifOpen, toast } = useApp();
  const [mobileNav, setMobileNav] = useState(false);
  const [dark, setDark] = useState(false);
  const NAV_USER = navFor(user?.role);

  useEffect(() => {
    queueMicrotask(() => setDark(document.documentElement.classList.contains("dark")));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCommandOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    // Silent-failure fix (R20-14): lib/api dispatches this when a mutating
    // call returns 401 (e.g. another tab signed out). Say it out loud once.
    let signedOutShown = false;
    const onSignedOut = () => {
      if (signedOutShown) return;
      signedOutShown = true;
      toast({ title: "You've been signed out", body: "Your last change didn't go through. Sign in again to keep editing — nothing was lost that was already saved.", variant: "error" });
    };
    window.addEventListener("unipath:signed-out", onSignedOut);
    const cleanupSignedOut = () => window.removeEventListener("unipath:signed-out", onSignedOut);
    // Offline safety net: register the service worker once. It caches the
    // offline fallback page + static assets, and serves the last good copy of
    // pages when a 3G connection drops mid-session. API calls are never cached.
    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* offline shell is a progressive enhancement — never block the app */
      });
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      cleanupSignedOut();
    };
  }, [setCommandOpen]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem("unipath-theme", next ? "dark" : "light");
    document.documentElement.classList.toggle("dark", next);
  };

  const logout = async () => {
    await api("/api/auth", { method: "POST", body: { action: "logout" } });
    location.reload();
  };

  const navBody = (
    <nav className="flex flex-col h-full" aria-label="Primary">
      <button onClick={() => go("dashboard")} className="flex items-center gap-2 px-5 h-16 border-b hairline text-left">
        <Compass size={19} strokeWidth={1.5} className="text-primary" />
        <span className="font-display text-lg font-semibold tracking-tight">UniPath</span>
      </button>
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5 grabbing-scroll">
        {NAV_USER.map((group) => (
          <div key={group.section}>
            <div className="px-2 mb-1.5 text-[10px] uppercase tracking-[0.18em] text-muted-foreground/80 font-semibold">{group.section}</div>
            {group.items.map((item) => {
              const active = view === item.view || (view === "university" && item.view === "atlas");
              return (
                <button key={item.view} onClick={() => { go(item.view as any); setMobileNav(false); }}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13.5px] transition-colors text-left",
                    active ? "bg-primary text-primary-foreground font-medium" : "text-foreground/80 hover:bg-secondary"
                  )}>
                  <item.icon size={16} strokeWidth={1.6} className={active ? "" : "text-muted-foreground"} />
                  {item.label}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="border-t hairline p-3 flex items-center gap-2.5">
        <HueAvatar name={user?.name ?? "?"} hue={user?.avatarHue ?? 0} size={32} verified={user?.verified} />
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-medium truncate">{user?.name}</div>
          <div className="text-[11px] text-muted-foreground flex items-center gap-1">
            <Flame size={11} className="text-accent" /> {user?.streakCount ?? 0}-day streak
          </div>
        </div>
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={logout} aria-label="Log out" title="Log out"><LogOut size={14} /></Button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-background">
      {/* desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r hairline bg-sidebar sticky top-0 h-screen">
        {navBody}
      </aside>

      {/* mobile nav */}
      <Sheet open={mobileNav} onOpenChange={setMobileNav}>
        <SheetContent side="left" className="p-0 w-64 [&>button]:hidden" aria-describedby={undefined}>
          <SheetHeader className="sr-only">
            <SheetTitle>UniPath navigation</SheetTitle>
          </SheetHeader>
          {navBody}
        </SheetContent>
      </Sheet>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-background/90 backdrop-blur border-b hairline h-14 flex items-center gap-3 px-4 md:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu size={18} /></Button>
          <button onClick={() => setCommandOpen(true)}
            className="flex items-center gap-2 text-sm text-muted-foreground border hairline rounded-md px-3 h-9 hover:bg-secondary/70 transition-colors min-w-0 flex-1 max-w-md">
            <Search size={14} />
            <span className="truncate">Search universities, people, actions…</span>
            <kbd className="ml-auto hidden md:inline-flex text-[10px] border hairline rounded px-1.5 py-0.5 bg-secondary/60">⌘K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </Button>
            <Button variant="ghost" size="icon" onClick={() => setNotifOpen(true)} aria-label="Notifications" className="relative">
              <Bell size={17} />
            </Button>
          </div>
        </header>

        <main className="flex-1 px-4 md:px-8 pb-16 max-w-[1500px] w-full mx-auto" id="main">
          {children}
        </main>

        <footer className="border-t hairline px-4 md:px-8 py-3.5 mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-muted-foreground">
          <span className="font-display italic">UniPath</span>
          <span>AGPL-3.0 · free forever · no trackers</span>
          <button onClick={() => go("wiki")} className="hover:text-foreground underline-offset-2 hover:underline">Community guides</button>
          <span className="ml-auto">Built for students from Lagos to Dushanbe to Lima</span>
        </footer>
      </div>

      <CommandPalette />
      <NotificationsDrawer />
      <Toasts />
    </div>
  );
}

/* ————— ⌘K command palette ————— */
function CommandPalette() {
  const { commandOpen, setCommandOpen, go, toggleCompare, user } = useApp();
  const [unis, setUnis] = useState<University[]>([]);

  useEffect(() => {
    if (!commandOpen || unis.length) return;
    api<{ universities: University[] }>("/api/universities").then((r) => setUnis(r.universities)).catch(() => {});
  }, [commandOpen, unis.length]);

  return (
    <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
      <CommandInput placeholder="Ask UniPath — try 'affordable CS in Europe' or jump anywhere…" />
      <CommandList className="max-h-[420px]">
        <CommandEmpty>Nothing matched. Try the Atlas search — it handles natural language.</CommandEmpty>
        <CommandGroup heading="Go to">
          {navFor(user?.role).flatMap((g) => g.items).map((item) => (
            <CommandItem key={item.view} onSelect={() => go(item.view as any)}>
              <item.icon className="mr-2 h-4 w-4 text-muted-foreground" /> {item.label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Universities">
          {unis.slice(0, 14).map((u) => (
            <CommandItem key={u.id} value={`${u.name} ${u.country}`} onSelect={() => go("university", { id: u.id })}>
              <Globe2 className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>{u.name}</span>
              <span className="ml-auto text-xs text-muted-foreground">{u.country}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

/* ————— Notifications drawer ————— */
// Kind → opt-out category. Kinds without a mapping (system, pact, roster,
// flag, plan, announce, mentorship) are always delivered — they are the
// platform talking to you, not social noise.
const NOTIF_CAT_OF: Record<string, "deadlines" | "social" | "events" | "badges" | "messages"> = {
  like: "social", comment: "social", follow: "social", review: "social",
  message: "messages", event: "events", badge: "badges",
  deadline: "deadlines", task: "deadlines", offer: "deadlines",
};

function NotificationsDrawer() {
  const { notifOpen, setNotifOpen, go, toast, user } = useApp();
  const [items, setItems] = useState<NotificationItem[] | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const t = queueMicrotask(() => setItems(null));
    api<{ notifications: NotificationItem[] }>("/api/notifications").then((r) => setItems(r.notifications)).catch(() => setItems([]));
  }, [notifOpen]);

  const openRef = (ref: string) => {
    setNotifOpen(false);
    const [view] = ref.split(":");
    if (view) go(view as any);
  };

  const markAll = async () => {
    await api("/api/notifications", { method: "PATCH", body: {} });
    setItems((it) => it?.map((n) => ({ ...n, read: true })) ?? null);
    toast({ title: "All caught up" });
  };

  const icons: Record<string, { icon: any; tint: string }> = {
    like: { icon: Heart, tint: "text-accent" },
    comment: { icon: MessageSquare, tint: "text-primary" },
    follow: { icon: UserPlus, tint: "text-primary" },
    message: { icon: Mail, tint: "text-primary" },
    deadline: { icon: Hourglass, tint: "text-accent" },
    badge: { icon: Award, tint: "text-accent" },
    event: { icon: CalendarDays, tint: "text-primary" },
    pact: { icon: Handshake, tint: "text-primary" },
    roster: { icon: ClipboardList, tint: "text-primary" },
    task: { icon: UserCheck, tint: "text-accent" },
    flag: { icon: Flag, tint: "text-accent" },
    review: { icon: PenLine, tint: "text-accent" },
    plan: { icon: Route, tint: "text-primary" },
    offer: { icon: Handshake, tint: "text-primary" },
    mentorship: { icon: Users, tint: "text-primary" },
    announce: { icon: Megaphone, tint: "text-accent" },
    system: { icon: Sparkle, tint: "text-muted-foreground" },
  };

  // Client-side category opt-out (R21): user's notifCats (Settings → Privacy
  // dashboard) mute social noise; platform kinds always come through.
  const visible = (items ?? []).filter((n) => {
    const cat = NOTIF_CAT_OF[n.kind];
    return !cat || user?.notifCats?.[cat] !== false;
  });
  const mutedCount = (items?.length ?? 0) - visible.length;

  return (
    <Sheet open={notifOpen} onOpenChange={setNotifOpen}>
      <SheetContent side="right" className="w-full sm:w-[400px] p-0 flex flex-col" aria-describedby={undefined}>
        <SheetHeader className="p-4 border-b hairline flex-row items-center justify-between space-y-0">
          <SheetTitle className="font-display text-lg">Notifications</SheetTitle>
          <div className="flex gap-1.5">
            <Button variant="ghost" size="sm" onClick={markAll}>Mark all read</Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setNotifOpen(false)} aria-label="Close"><X size={15} /></Button>
          </div>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4 space-y-2 grabbing-scroll">
          {items === null ? <SkeletonList rows={5} /> :
            visible.length === 0 ? (
              <div className="text-center py-16 text-sm text-muted-foreground">
                <Bell size={22} className="mx-auto mb-3 opacity-40" />
                Quiet for now. Deadlines, replies and badges will land here.
              </div>
            ) : visible.map((n) => {
              const ic = icons[n.kind] ?? icons.system;
              const IconCmp = ic.icon;
              return (
                <button key={n.id} onClick={() => openRef(n.ref)}
                  className={`w-full text-left rounded-lg border hairline p-3 hover:bg-secondary/50 transition-colors ${n.read ? "opacity-65" : "bg-card"}`}>
                  <div className="flex items-start gap-2.5">
                    <span className={cn("w-7 h-7 rounded-full bg-secondary/70 grid place-items-center shrink-0 mt-0.5", ic.tint)} aria-hidden="true">
                      <IconCmp size={13} strokeWidth={1.7} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium leading-snug">{n.title}</div>
                      {n.body && <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed line-clamp-2">{n.body}</div>}
                      <div className="text-[10px] text-muted-foreground mt-1">{new Date(n.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
                    </div>
                    {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-accent mt-1.5 shrink-0" aria-label="unread" />}
                  </div>
                </button>
              );
            })}
        </div>
        {mutedCount > 0 && (
          <div className="border-t hairline px-4 py-2.5 text-[11px] text-muted-foreground">
            {mutedCount} item{mutedCount === 1 ? "" : "s"} hidden by your notification categories — adjust in Settings → Privacy dashboard.
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ————— Toasts (editorial style) ————— */
function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="fixed bottom-4 right-4 z-[100] space-y-2 w-[320px]" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id}
          className={cn(
            "animate-rise border hairline rounded-lg card-shadow bg-card px-4 py-3 flex items-start gap-2.5",
            t.variant === "error" && "border-destructive/40",
          )}>
          <span className={cn("w-1 self-stretch rounded-full", t.variant === "error" ? "bg-destructive" : t.variant === "success" ? "bg-primary" : "bg-accent")} />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-medium">{t.title}</div>
            {t.body && <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{t.body}</div>}
          </div>
          <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X size={13} /></button>
        </div>
      ))}
    </div>
  );
}

export function BadgeShelf({ earned }: { earned: { code: string; earnedAt: string }[] }) {
  const earnedCodes = new Set(earned.map((e) => e.code));
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(BADGES).map(([code, meta]) => {
        const has = earnedCodes.has(code);
        return (
          <div key={code} title={meta.description}
            className={cn("rounded-lg border px-2.5 py-1.5 text-xs flex items-center gap-1.5 transition-colors",
              has ? "border-primary/40 bg-primary/5 text-primary font-medium" : "hairline text-muted-foreground/60")}>
            {has ? "◆" : "◇"} {meta.label}
          </div>
        );
      })}
    </div>
  );
}

export { NAV };
