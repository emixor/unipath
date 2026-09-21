"use client";

import { useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SessionUser } from "@/lib/types";
import { Compass, ArrowRight, ShieldCheck, BookOpen, Users, Sparkles } from "lucide-react";

const DEMOS = [
  { email: "amara@unipath.demo", name: "Amara Okafor", note: "Full journey — applications, roadmap, stories", hue: 24 },
  { email: "yusuf@unipath.demo", name: "Yusuf Rahimov", note: "New member, mid-onboarding journey", hue: 200 },
  { email: "fatima@unipath.demo", name: "Fatima Al-Rashid", note: "Alumni mentor — essay reviews", hue: 45 },
  { email: "sophie@unipath.demo", name: "Sophie Laurent", note: "Counselor — caseload desk with 7 students", hue: 260 },
];

export function Landing() {
  const { setUser, toast } = useApp();
  const [mode, setMode] = useState<"choose" | "login" | "signup">("choose");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (action: string, payload?: any) => {
    setBusy(true); setError("");
    try {
      const res = await api<{ user: SessionUser }>("/api/auth", { method: "POST", body: payload ?? { action, email, name, password } });
      setUser(res.user);
      toast({ title: action === "demo" ? `Welcome back, ${res.user.name}` : `Welcome to UniPath, ${res.user.name}`, variant: "success" });
    } catch (e: any) {
      setError(e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* ——— Editorial left panel ——— */}
      <div className="relative lg:w-[46%] bg-primary text-primary-foreground overflow-hidden">
        <div className="absolute inset-0 opacity-[0.07]" aria-hidden="true"
          style={{ backgroundImage: "radial-gradient(circle at 25% 20%, white 1.2px, transparent 1.2px)", backgroundSize: "34px 34px" }} />
        <div className="relative h-full flex flex-col px-8 md:px-14 py-10">
          <div className="flex items-center gap-2.5 mb-14">
            <Compass size={22} strokeWidth={1.5} />
            <span className="font-display text-xl font-semibold tracking-tight">UniPath</span>
            <span className="ml-2 text-[10px] uppercase tracking-[0.2em] opacity-70 border border-primary-foreground/30 rounded-full px-2 py-0.5">AGPL-3.0 · Free forever</span>
          </div>

          <h1 className="font-display text-4xl md:text-[44px] leading-[1.08] font-semibold max-w-md">
            Every student's road to university.
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed opacity-85 max-w-md">
            Roadmaps, an Atlas of {""}
            <strong>universities and scholarships</strong>, AI coaching that knows
            its limits, and people who walk the road with you. Built for the student
            on a $50 phone over 3G — then for everyone else.
          </p>

          <blockquote className="mt-10 max-w-md border-l-2 border-accent pl-4 font-display italic text-lg leading-relaxed opacity-95">
            The odds are real, but so is the possibility.
            <footer className="not-italic text-xs mt-2 opacity-70 tracking-wide">— the UniPath philosophy</footer>
          </blockquote>

          <div className="mt-auto grid grid-cols-3 gap-6 pt-12 max-w-md">
            {[
              { icon: BookOpen, label: "Atlas", sub: "universities & scholarships, searchable" },
              { icon: Users, label: "People", sub: "pacts, mentors, peers, real stories" },
              { icon: Sparkles, label: "Coaching", sub: "AI that assists, never replaces" },
            ].map((f) => (
              <div key={f.label}>
                <f.icon size={18} strokeWidth={1.5} className="opacity-80 mb-2" />
                <div className="font-display text-sm font-semibold">{f.label}</div>
                <div className="text-[11px] opacity-65 leading-snug mt-1">{f.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ——— Right panel: auth ——— */}
      <div className="flex-1 flex items-center justify-center px-6 py-14 bg-background">
        <div className="w-full max-w-md animate-rise">
          {mode === "choose" ? (
            <>
              <h2 className="font-display text-2xl font-semibold mb-1.5">Start where you are</h2>
              <p className="text-sm text-muted-foreground mb-8 leading-relaxed">
                No tracking, no paywall. Create an account or walk the journey with our demo students.
              </p>

              <div className="space-y-2.5 mb-8">
                <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground font-semibold">Explore with demo accounts</p>
                {DEMOS.map((d) => (
                  <button key={d.email} disabled={busy}
                    onClick={() => submit("demo", { action: "demo", email: d.email })}
                    className="w-full text-left border hairline rounded-lg px-4 py-3 hover:bg-secondary/60 transition-colors flex items-center gap-3 group">
                    <span className="w-9 h-9 rounded-full grid place-items-center font-semibold text-xs"
                      style={{ background: `hsl(${d.hue}, 42%, 90%)`, color: `hsl(${d.hue}, 38%, 34%)` }}>
                      {d.name.split(" ").map((p) => p[0]).join("")}
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-medium">{d.name}</span>
                      <span className="block text-xs text-muted-foreground">{d.note}</span>
                    </span>
                    <ArrowRight size={15} className="text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Button variant="outline" onClick={() => setMode("signup")} className="h-11">Create account</Button>
                <Button variant="ghost" onClick={() => setMode("login")} className="h-11">Log in</Button>
              </div>

              <div className="flex items-start gap-2.5 mt-10 text-xs text-muted-foreground leading-relaxed">
                <ShieldCheck size={15} className="shrink-0 mt-0.5 text-primary" />
                <p>Self-hostable with one command. No ads, no trackers, no data selling — read the <span className="underline underline-offset-2">AGPL-3.0 license</span> before you trust us, that's the point.</p>
              </div>
            </>
          ) : (
            <>
              <button onClick={() => setMode("choose")} className="text-xs text-muted-foreground hover:text-foreground mb-6">← All ways in</button>
              <h2 className="font-display text-2xl font-semibold mb-6">{mode === "signup" ? "Create your UniPath account" : "Welcome back"}</h2>
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(mode); }}>
                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Your name</Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ngozi Adeyemi" autoComplete="name" required />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@school.edu" autoComplete="email" required />
                  <p className="text-[11px] text-muted-foreground">{mode === "signup" ? "A university email unlocks the verified-student badge later." : ""}</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="6+ characters" autoComplete={mode === "signup" ? "new-password" : "current-password"} required />
                </div>
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
                <Button type="submit" disabled={busy} className="w-full h-11">
                  {busy ? "One moment…" : mode === "signup" ? "Create account" : "Log in"}
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
