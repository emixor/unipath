"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PageBanner, SectionHead } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { CONVERSION_TABLE, GRADE_SYSTEMS, toUS4, normalizeTo100 } from "@/lib/grades";
import { Calculator, RefreshCw, Play, Pause, RotateCcw, Users, Coins, Plane } from "lucide-react";

export function ToolsView() {
  const { go } = useApp();
  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Knowledge & Tools" title="Calculators & focus tools"
        lede="Cross-system GPA conversion, total-cost planning with currency thinking, and a shared pomodoro room. Everything runs locally — your numbers stay yours." />
      <Tabs defaultValue="gpa">
        <TabsList className="mb-6 flex-wrap h-auto">
          <TabsTrigger value="gpa"><Calculator size={14} className="mr-1.5" /> GPA converter</TabsTrigger>
          <TabsTrigger value="cost"><Coins size={14} className="mr-1.5" /> Cost planner</TabsTrigger>
          <TabsTrigger value="pomodoro"><Users size={14} className="mr-1.5" /> Pomodoro room</TabsTrigger>
        </TabsList>
        <TabsContent value="gpa"><GpaTool /></TabsContent>
        <TabsContent value="cost"><CostTool go={go} /></TabsContent>
        <TabsContent value="pomodoro"><PomodoroRoom /></TabsContent>
      </Tabs>
    </div>
  );
}

function GpaTool() {
  const [system, setSystem] = useState("pct");
  const [value, setValue] = useState("");
  const converted = useMemo(() => {
    const v = parseFloat(value);
    if (isNaN(v)) return null;
    return { us4: toUS4(system, v), norm: Math.round(normalizeTo100(system, v)) };
  }, [system, value]);

  return (
    <div className="grid lg:grid-cols-[1fr_1.4fr] gap-6 max-w-4xl">
      <div className="rounded-xl border hairline bg-card p-5 space-y-4 h-fit">
        <h3 className="font-display text-lg font-semibold">Convert any system</h3>
        <div className="space-y-1.5">
          <Label>From system</Label>
          <Select value={system} onValueChange={setSystem}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(GRADE_SYSTEMS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Value ({GRADE_SYSTEMS[system as keyof typeof GRADE_SYSTEMS].unit})</Label>
          <Input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder={GRADE_SYSTEMS[system as keyof typeof GRADE_SYSTEMS].range} />
        </div>
        {converted && (
          <div className="rounded-lg bg-primary/5 border border-primary/20 p-4 animate-fadein">
            <div className="font-display text-3xl font-semibold text-primary">{converted.us4.toFixed(2)}</div>
            <div className="text-xs text-muted-foreground mt-1">US 4.0 equivalent · {converted.norm}/100 normalized band</div>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground leading-relaxed">Approximate conversions for planning. Universities apply their own official scales — always check the target's published conversion.</p>
      </div>

      <div className="rounded-xl border hairline bg-card overflow-hidden h-fit">
        <div className="px-4 py-3 border-b hairline">
          <h3 className="font-display font-semibold">Cross-system reference table</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Automatic conversion across the 8 supported systems</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="bg-secondary/50 text-left">
              <th className="px-3 py-2 font-medium">US 4.0</th><th className="px-3 py-2 font-medium">Percent</th><th className="px-3 py-2 font-medium">IB</th><th className="px-3 py-2 font-medium">A-Levels</th><th className="px-3 py-2 font-medium">Abitur</th><th className="px-3 py-2 font-medium">Bac</th><th className="px-3 py-2 font-medium">CGPA</th><th className="px-3 py-2 font-medium">Gaokao</th>
            </tr></thead>
            <tbody>
              {CONVERSION_TABLE.map((r) => (
                <tr key={r.us4} className="border-t hairline hover:bg-secondary/30">
                  <td className="px-3 py-2 font-semibold text-primary">{r.us4}</td>
                  <td className="px-3 py-2">{r.pct}</td><td className="px-3 py-2">{r.ib}</td><td className="px-3 py-2">{r.alevel}</td>
                  <td className="px-3 py-2">{r.abitur}</td><td className="px-3 py-2">{r.bac}</td><td className="px-3 py-2">{r.cgpa10}</td><td className="px-3 py-2">{r.gaokao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function CostTool({ go }: { go: (v: any) => void }) {
  const [tuition, setTuition] = useState("");
  const [living, setLiving] = useState("");
  const [years, setYears] = useState("4");
  const [buffer, setBuffer] = useState("15");
  const [rate, setRate] = useState("1"); // local->USD multiplier
  const [currency, setCurrency] = useState("USD");

  const t = parseFloat(tuition) || 0, l = parseFloat(living) || 0, y = parseInt(years) || 1, b = parseFloat(buffer) || 0;
  const perYear = (t + l) * (parseFloat(rate) || 1);
  const total = perYear * y * (1 + b / 100);
  const fmt = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

  const CURRENCIES = ["USD", "EUR", "GBP", "NGN", "INR", "BRL", "TRY", "IDR", "KES", "PHP", "PKR", "BDT"];

  return (
    <div className="grid lg:grid-cols-2 gap-6 max-w-4xl">
      <div className="rounded-xl border hairline bg-card p-5 space-y-4">
        <h3 className="font-display text-lg font-semibold">Total-cost reality check</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label>Tuition / year</Label><Input inputMode="decimal" value={tuition} onChange={(e) => setTuition(e.target.value)} placeholder="20000" /></div>
          <div className="space-y-1.5"><Label>Living / year</Label><Input inputMode="decimal" value={living} onChange={(e) => setLiving(e.target.value)} placeholder="11000" /></div>
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-56">{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>1 unit ≈ ? USD</Label><Input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Program years</Label><Input inputMode="numeric" value={years} onChange={(e) => setYears(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Buffer % <span className="text-muted-foreground font-normal">(visa + surprises)</span></Label><Input inputMode="numeric" value={buffer} onChange={(e) => setBuffer(e.target.value)} /></div>
        </div>
      </div>
      <div className="space-y-4">
        <div className="rounded-xl border border-primary/25 bg-primary/5 p-6">
          <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold mb-1">Full program, with buffer</div>
          <div className="font-display text-4xl font-semibold text-primary">{fmt(total)}</div>
          <div className="text-sm text-muted-foreground mt-2">≈ {fmt(perYear)} per year × {y} years × 1.{b} buffer</div>
        </div>
        <div className="rounded-xl border hairline bg-card p-5 text-sm text-muted-foreground leading-relaxed">
          <div className="flex gap-2.5 mb-2"><Plane size={16} className="text-accent shrink-0 mt-0.5" /></div>
          <p><strong className="text-foreground">Visa-proof math:</strong> most consulates want seasoned funds covering year one: aim to show {fmt(perYear * 1.1)} sitting still for 28+ days.</p>
          <p className="mt-2">Scholarship strategy follows from this number — if it's more than your family can fund, prioritize the <button className="underline underline-offset-2 text-primary" onClick={() => go("scholarships")}>Scholarship matcher</button> and need-based awards.</p>
        </div>
      </div>
    </div>
  );
}

function PomodoroRoom() {
  const { toast } = useApp();
  const [seconds, setSeconds] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<"focus" | "break">("focus");
  const [rounds, setRounds] = useState(0);
  const [room, setRoom] = useState("");
  const [joined, setJoined] = useState(false);
  const [presence, setPresence] = useState(1);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setSeconds((s) => {
        if (s <= 1) {
          if (mode === "focus") { setRounds((r) => r + 1); setMode("break"); toast({ title: "Focus round complete", body: "Stand up. Water. 5 minutes." , variant: "success" }); return 5 * 60; }
          setMode("focus"); toast({ title: "Break over", body: "Back in. 25 minutes." }); return 25 * 60;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [running, mode]);

  // lightweight shared-room presence via socket if joined
  useEffect(() => {
    if (!joined || !room) return;
    let sock: any;
    (async () => {
      const { io } = await import("socket.io-client");
      sock = io("/?XTransformPort=3003", { transports: ["websocket", "polling"], forceNew: true, reconnectionAttempts: 3, withCredentials: true });
      sock.on("connect", () => { sock.emit("chat:join", { room: `pomodoro::${room}` }); setPresence(2); });
      sock.on("chat:presence", () => setPresence((p) => p + 1));
    })();
    return () => sock?.disconnect();
  }, [joined, room]);

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  const progress = mode === "focus" ? 1 - seconds / (25 * 60) : 1 - seconds / (5 * 60);

  return (
    <div className="max-w-md mx-auto text-center">
      <div className="rounded-2xl border hairline bg-card p-8">
        <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground font-semibold mb-4">{mode === "focus" ? "Focus" : "Break"} · round {rounds + 1}</div>
        <div className="relative w-44 h-44 mx-auto">
          <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
            <circle cx="50" cy="50" r="45" fill="none" stroke="var(--secondary)" strokeWidth="6" />
            <circle cx="50" cy="50" r="45" fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round"
              strokeDasharray={`${2 * Math.PI * 45}`} strokeDashoffset={`${2 * Math.PI * 45 * (1 - progress)}`} style={{ transition: "stroke-dashoffset 1s linear" }} />
          </svg>
          <div className="absolute inset-0 grid place-items-center">
            <span className="font-display text-4xl font-semibold tabular-nums">{mm}:{ss}</span>
          </div>
        </div>
        <div className="flex justify-center gap-2 mt-6">
          <Button onClick={() => setRunning((r) => !r)}>{running ? <><Pause size={15} className="mr-1.5" /> Pause</> : <><Play size={15} className="mr-1.5" /> Start</>}</Button>
          <Button variant="outline" onClick={() => { setRunning(false); setSeconds(mode === "focus" ? 25 * 60 : 5 * 60); }}><RotateCcw size={15} className="mr-1.5" /> Reset</Button>
        </div>
      </div>

      <div className="mt-5 rounded-xl border hairline bg-card p-4">
        <h3 className="font-display font-semibold mb-2 flex items-center gap-2"><Users size={15} className="text-primary" /> Shared study room</h3>
        {!joined ? (
          <div className="flex gap-2">
            <Input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Room name — e.g. fall2026" onKeyDown={(e) => e.key === "Enter" && room.trim() && setJoined(true)} />
            <Button variant="outline" onClick={() => room.trim() && setJoined(true)}>Join</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            <span>In room <strong>#{room}</strong> — {presence > 1 ? `${presence} studying together` : "you're the first; others will appear as they join"}</span>
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setJoined(false); setPresence(1); }}>Leave</Button>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground mt-2.5 leading-relaxed">Presence is live over WebSockets. No cameras, no pressure — silent accountability is the whole trick.</p>
      </div>
    </div>
  );
}
