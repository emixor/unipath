"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate, timeAgo } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Users, Search, MessageCircle, UserPlus, Check, Compass, HandHeart, Handshake, BellRing, X, CircleDashed, BedDouble, Coffee, GraduationCap, NotebookPen, PenLine, ChevronDown, RefreshCcw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { RoommatesPanel } from "@/components/views/roommates-panel";
import type { MentorshipT } from "@/lib/types";

type Person = {
  id: string; name: string; role: string; avatarHue: number; bio: string; country: string;
  city: string; field: string; verified: string; mentor: boolean; followerCount: number;
  following: boolean; similar: string[]; targetCountries: string[]; stage?: string;
};

type Pact = {
  id: string; goal: string; active: boolean; weekStart: string; days: string[];
  other: { id: string; name: string; avatarHue: number; verified: string; country: string };
  role: "initiator" | "partner";
  myCheckIns: string[]; theirCheckIns: string[];
  myRestDays?: string[]; theirRestDays?: string[];
  checkedInToday: boolean;
  restingToday?: boolean;
};

const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

const CADENCE_LABEL: Record<string, string> = {
  weekly: "Weekly sessions",
  biweekly: "Every two weeks",
  monthly: "Monthly sessions",
};
const cadenceLabel = (c: string) => CADENCE_LABEL[c] ?? c;

function WeekDots({ days, filled, rest, label, hue }: { days: string[]; filled: string[]; rest?: string[]; label: string; hue?: number }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex items-center gap-2">
      <span className="text-[10.5px] text-muted-foreground w-12 shrink-0 truncate">{label}</span>
      <div className="flex gap-1.5" aria-label={`${label}: ${filled.length} of 7 days${rest?.length ? `, ${rest.length} rest day${rest.length === 1 ? "" : "s"}` : ""}`}>
        {days.map((d, i) => {
          const on = filled.includes(d);
          const isRest = !on && !!rest?.includes(d);
          const isToday = d === today;
          return (
            <span key={d} aria-hidden="true"
              title={`${DAY_LETTERS[i]} · ${d}${isRest ? " · rest day — chosen, not missed" : ""}`}
              className={cn(
                "w-4 h-4 rounded-full border inline-flex items-center justify-center text-[8px] font-semibold transition-colors",
                on ? "bg-primary border-primary text-primary-foreground" : "hairline bg-secondary/40 text-muted-foreground/50",
                isRest && "dot-rest bg-transparent border-dashed text-accent",
                isToday && !on && !isRest && "ring-2 ring-accent/50 border-accent/60")}>
              {on ? "✓" : isRest ? "☕" : DAY_LETTERS[i]}
            </span>
          );
        })}
      </div>
      <span className="text-[10.5px] text-muted-foreground tabular-nums ml-auto">{filled.length}/7</span>
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
   Mentorships — one shared row per mentorship, both sides see it.
   ———————————————————————————————————————————————————————————————— */

function statusChipCls(status: MentorshipT["status"]) {
  if (status === "active") return "bg-primary/10 text-primary";
  if (status === "requested") return "border hairline text-muted-foreground"; // outline chip
  return "bg-secondary text-muted-foreground"; // closed · declined
}

function MentorshipRow({ m, onUpdated, onRemoved }: {
  m: MentorshipT;
  onUpdated: (m: MentorshipT) => void;
  onRemoved: (id: string) => void;
}) {
  const { toast } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState(m.goal);
  const [cadenceDraft, setCadenceDraft] = useState(m.cadence);

  const other = m.role === "student" ? m.mentor : m.student;
  const otherVerified = m.role === "student" ? m.mentor.verified : undefined;
  const roleLabel = m.role === "mentor" ? "You are the mentor" : "You are the student";
  // Newest first, carrying the original append-order index so "delete-log"
  // can address the exact entry (the API stores the log in append order).
  const logDesc = m.log.map((e, idx) => ({ ...e, idx })).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const timeline =
    m.status === "requested" ? `requested ${timeAgo(m.createdAt)}`
    : m.status === "active" ? `active since ${timeAgo(m.respondedAt ?? m.createdAt)}`
    : m.status === "closed" ? `closed ${m.closedAt ? fmtDate(m.closedAt) : ""}`
    : `declined ${m.respondedAt ? timeAgo(m.respondedAt) : ""}`;

  // Honest nudge wording: if there are no notes yet, don't claim "a week has passed".
  const nudgeText = m.log.length === 0
    ? "No session notes yet — add three lines while it's fresh."
    : m.cadence === "monthly" ? "A month has passed since your last session note — add three lines while it's fresh."
    : m.cadence === "biweekly" ? "Two weeks have passed since your last session note — add three lines while it's fresh."
    : "A week has passed since your last session note — add three lines while it's fresh.";

  const patch = async (op: string, extra?: Record<string, unknown>): Promise<MentorshipT | null> => {
    setBusy(op);
    try {
      const r = await api<{ mentorship: MentorshipT }>("/api/mentorships", { method: "PATCH", body: { id: m.id, op, ...extra } });
      onUpdated(r.mentorship);
      return r.mentorship;
    } catch (e: any) {
      toast({ title: "That didn't go through", body: e.message, variant: "error" });
      return null;
    } finally { setBusy(null); }
  };

  const accept = async () => {
    const r = await patch("accept");
    if (r) toast({ title: "Mentorship started", body: `Say hello to ${m.student.name} and plan your first session.`, variant: "success" });
  };
  const decline = async () => {
    const r = await patch("decline");
    if (r) toast({ title: "Request declined", body: `${m.student.name} will see it in their notifications.` });
  };
  const withdraw = async () => {
    setBusy("withdraw");
    try {
      await api("/api/mentorships", { method: "DELETE", body: { id: m.id } });
      onRemoved(m.id);
      toast({ title: "Request withdrawn", body: `${other.name} won't see a pending request from you.` });
    } catch (e: any) {
      toast({ title: "Could not withdraw", body: e.message, variant: "error" });
    } finally { setBusy(null); }
  };
  const saveNote = async () => {
    const r = await patch("log", { notes });
    if (r) {
      setNoteOpen(false); setNotes("");
      toast({ title: "Session note saved", body: "Your future self says thanks.", variant: "success" });
    }
  };
  const deleteNote = async (index: number) => {
    const r = await patch("delete-log", { index });
    if (r) toast({ title: "Session note removed", body: "Either of you can tidy the shared log." });
  };
  const saveGoal = async () => {
    const r = await patch("goal", { goal: goalDraft, cadence: cadenceDraft });
    if (r) {
      setEditOpen(false);
      toast({ title: "Mentorship updated", body: "Both of you see the same goal now.", variant: "success" });
    }
  };
  const closeMs = async () => {
    const r = await patch("close");
    if (r) toast({ title: "Mentorship closed", body: "Say thank you — and keep what you learned." });
  };

  return (
    <li>
      <article className={cn(
        "rounded-lg border p-4",
        m.status === "active" ? "border-primary/25 bg-primary/[0.03]" :
        m.status === "requested" ? "border-accent/30 bg-accent/[0.04]" :
        "hairline bg-card",
        (m.status === "closed" || m.status === "declined") && "opacity-80")}>
        {m.checkinDue && (
          <p role="status" className="flex items-start gap-1.5 text-[12px] font-medium text-accent bg-accent/8 border border-dashed border-accent/40 rounded-md px-2.5 py-1.5 mb-3">
            <BellRing size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{nudgeText}</span>
          </p>
        )}

        <div className="flex items-start gap-3">
          <HueAvatar name={other.name} hue={other.avatarHue} size={38} verified={otherVerified} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-display font-semibold text-[14.5px] leading-snug">{other.name}</h3>
              <span className={cn("text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0", statusChipCls(m.status))}>
                {m.status}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">
              {roleLabel}{other.field && ` · ${other.field}`}{other.country && ` · ${other.country}`}
            </div>
          </div>
          <span className="text-[10.5px] text-muted-foreground shrink-0 tabular-nums">{cadenceLabel(m.cadence)}</span>
        </div>

        <p className="text-[13px] leading-relaxed mt-2.5 text-foreground/90">
          <span className="text-muted-foreground">Goal — </span>{m.goal}
        </p>
        <p className="text-[11px] text-muted-foreground mt-1">{timeline}</p>

        {(m.status === "requested" || m.status === "active") && (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            {m.status === "requested" && m.role === "mentor" && (
              <>
                <Button size="sm" className="h-8 text-xs" disabled={busy !== null} onClick={accept} aria-label={`Accept ${m.student.name}'s mentorship request`}>
                  <Check size={13} className="mr-1" /> Accept
                </Button>
                <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={busy !== null} onClick={decline} aria-label={`Decline ${m.student.name}'s mentorship request`}>
                  Decline
                </Button>
              </>
            )}
            {m.status === "requested" && m.role === "student" && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={busy !== null} aria-label={`Withdraw your mentorship request to ${other.name}`}>
                    Withdraw
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle className="font-display">Withdraw this request?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {other.name} will no longer see a pending request from you. You can send a new one anytime.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction onClick={withdraw}>Withdraw request</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {m.status === "active" && (
              <>
                <Button size="sm" className="h-8 text-xs" disabled={busy !== null} onClick={() => { setNotes(""); setNoteOpen(true); }} aria-label={`Add a session note with ${other.name}`}>
                  <NotebookPen size={13} className="mr-1" /> Add session note
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" disabled={busy !== null} onClick={() => { setGoalDraft(m.goal); setCadenceDraft(m.cadence); setEditOpen(true); }} aria-label={`Edit the goal of your mentorship with ${other.name}`}>
                  <PenLine size={13} className="mr-1" /> Edit goal
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground" disabled={busy !== null} aria-label={`Close your mentorship with ${other.name}`}>
                      Close
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle className="font-display">Close this mentorship?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {other.name} will see it in their notifications. The session log stays visible for both of you — say thank you, and keep what you learned.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep it open</AlertDialogCancel>
                      <AlertDialogAction onClick={closeMs}>Close mentorship</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            )}
          </div>
        )}

        {(m.log.length > 0 || m.status === "active") && (
          <Collapsible open={expanded} onOpenChange={setExpanded} className="mt-3">
            <CollapsibleTrigger asChild>
              <button type="button" className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline underline-offset-2"
                aria-expanded={expanded} aria-label={`Session notes with ${other.name}, ${m.log.length} entr${m.log.length === 1 ? "y" : "ies"}`}>
                <ChevronDown size={13} className={cn("transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                Session notes{m.log.length > 0 ? ` (${m.log.length})` : ""}
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              {logDesc.length === 0 ? (
                <p className="text-[12px] text-muted-foreground mt-2">No notes yet — the first one is the hardest. Three lines is plenty.</p>
              ) : (
                <ul className="mt-2.5 space-y-2 max-h-56 overflow-y-auto grabbing-scroll pr-1" aria-label="Session notes, newest first">
                  {logDesc.map((e, i) => (
                    <li key={`${e.date}-${i}`} className="rounded-md border hairline bg-secondary/25 px-3 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[10.5px] text-muted-foreground">{timeAgo(e.date)} · {fmtDate(e.date, true)}</div>
                        {m.status === "active" && (
                          <button type="button" onClick={() => deleteNote(e.idx)} disabled={busy !== null}
                            className="text-muted-foreground/60 hover:text-destructive transition-colors"
                            aria-label={`Delete session note from ${fmtDate(e.date, true)}`}>
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="text-[12.5px] leading-relaxed mt-0.5 whitespace-pre-wrap">{e.notes}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CollapsibleContent>
          </Collapsible>
        )}
      </article>

      {/* add-session-note dialog */}
      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Session note — {other.name}</DialogTitle>
            <DialogDescription>Three lines while it's fresh: what you tried, what clicked, what's next.</DialogDescription>
          </DialogHeader>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} className="min-h-[96px]" aria-label="Session notes"
            placeholder="e.g. Drafted the why-this-program paragraph; she suggested anchoring it in the hospital project…" />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={() => setNoteOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={saveNote} disabled={busy !== null || notes.trim().length < 3}>
              {busy === "log" ? "Saving…" : "Save note"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* edit-goal dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Edit mentorship goal</DialogTitle>
            <DialogDescription>Both of you see the same goal — keep it specific enough to check in on.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`ms-goal-${m.id}`}>Goal</Label>
            <Textarea id={`ms-goal-${m.id}`} value={goalDraft} onChange={(e) => setGoalDraft(e.target.value)} maxLength={500} className="min-h-[80px]" aria-label="Mentorship goal" />
            <p className="text-[11px] text-muted-foreground">10–500 characters.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`ms-cadence-${m.id}`}>How often do you meet?</Label>
            <Select value={cadenceDraft} onValueChange={setCadenceDraft}>
              <SelectTrigger id={`ms-cadence-${m.id}`} aria-label="Session cadence"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="biweekly">Every two weeks</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={saveGoal} disabled={busy !== null || goalDraft.trim().length < 10}>
              {busy === "goal" ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}

export function PeopleView() {
  const { user, go, toast } = useApp();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [country, setCountry] = useState("");
  const [mentorsOnly, setMentorsOnly] = useState(false);
  const [tab, setTab] = useState<"similar" | "mentors" | "pacts" | "roommates">("similar");

  // pacts state
  const [pacts, setPacts] = useState<Pact[] | null>(null);
  const [busyPact, setBusyPact] = useState<string | null>(null);
  const [pactOpen, setPactOpen] = useState<Person | null>(null);
  const [pactGoal, setPactGoal] = useState("");
  const [pactSaving, setPactSaving] = useState(false);

  // mentorships state
  const [mentorships, setMentorships] = useState<MentorshipT[] | null>(null);
  const [msError, setMsError] = useState(false);
  const [reqOpen, setReqOpen] = useState<Person | null>(null);
  const [reqGoal, setReqGoal] = useState("");
  const [reqCadence, setReqCadence] = useState("weekly");
  const [reqSaving, setReqSaving] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);

  const load = () => {
    const sp = new URLSearchParams();
    if (debounced) sp.set("q", debounced);
    if (country) sp.set("country", country);
    if (mentorsOnly) sp.set("mentors", "1");
    api<{ people: Person[]; countries: string[] }>(`/api/people?${sp}`).then((r) => { setPeople(r.people); setCountries(r.countries); });
  };
  useEffect(load, [debounced, country, mentorsOnly]);

  const loadPacts = () => api<{ pacts: Pact[] }>("/api/pacts").then((r) => setPacts(r.pacts));
  useEffect(() => { if (tab === "pacts") loadPacts(); }, [tab]);

  const loadMentorships = () => {
    setMsError(false);
    api<{ mentorships: MentorshipT[] }>("/api/mentorships")
      .then((r) => setMentorships(r.mentorships))
      .catch(() => {
        setMentorships([]);
        setMsError(true);
        toast({ title: "Couldn't load your mentorships", body: "Check your connection and retry.", variant: "error" });
      });
  };
  useEffect(loadMentorships, []);

  const updateMentorship = (updated: MentorshipT) =>
    setMentorships((ms) => (ms ? ms.map((x) => (x.id === updated.id ? updated : x)) : [updated]));
  const removeMentorship = (id: string) => setMentorships((ms) => ms?.filter((x) => x.id !== id) ?? null);

  /** True when an open (requested/active) mentorship already links me and this person. */
  const openMentorshipWith = (pid: string) =>
    !!mentorships?.some((m) => (m.status === "requested" || m.status === "active") &&
      ((m.role === "student" && m.mentor.id === pid) || (m.role === "mentor" && m.student.id === pid)));

  const submitRequest = async () => {
    if (!reqOpen) return;
    setReqSaving(true);
    try {
      await api("/api/mentorships", { method: "POST", body: { mentorId: reqOpen.id, goal: reqGoal, cadence: reqCadence } });
      toast({ title: `Request sent — ${reqOpen.name} will see it in their notifications.`, body: "You'll find it under Mentorships.", variant: "success" });
      setReqOpen(null); setReqGoal(""); setReqCadence("weekly");
      loadMentorships();
    } catch (e: any) {
      toast({ title: "Could not send request", body: e.message, variant: "error" });
    } finally { setReqSaving(false); }
  };

  const follow = async (p: Person) => {
    setPeople((ps) => ps?.map((x) => (x.id === p.id ? { ...x, following: !x.following, followerCount: x.followerCount + (x.following ? -1 : 1) } : x)) ?? null);
    const r = await api<{ following: boolean; mutual: boolean }>("/api/people", { method: "POST", body: { userId: p.id } });
    if (r.following) toast({ title: `Following ${p.name}`, body: r.mutual ? "They follow you back — mutual!" : undefined, variant: "success" });
  };

  const message = async (p: Person) => { go("messages", { with: p.id }); };

  const proposePact = async () => {
    if (!pactOpen || !pactGoal.trim()) return;
    setPactSaving(true);
    try {
      await api("/api/pacts", { method: "POST", body: { partnerId: pactOpen.id, goal: pactGoal } });
      toast({ title: `Pact proposed to ${pactOpen.name}`, body: "They'll see it in notifications. Check in daily, gently.", variant: "success" });
      setPactOpen(null); setPactGoal(""); setTab("pacts");
    } catch (e: any) {
      toast({ title: "Could not propose pact", body: e.message, variant: "error" });
    } finally { setPactSaving(false); }
  };

  const pactAction = async (p: Pact, action: "checkin" | "nudge" | "close" | "rest") => {
    setBusyPact(p.id + action);
    try {
      const r = await api<{ pact?: Pact }>('/api/pacts', { method: "PATCH", body: { id: p.id, action } });
      if (r.pact) setPacts((ps) => ps?.map((x) => (x.id === p.id ? r.pact! : x)) ?? null);
      if (action === "checkin") toast({ title: "Checked in", body: "Your partner can see today's dot.", variant: "success" });
      if (action === "nudge") toast({ title: `Nudged ${p.other.name}`, body: "One per day — the gentle rule.", variant: "success" });
      if (action === "close") toast({ title: "Pact closed", body: "You can start a new one anytime." });
      if (action === "rest") toast({ title: r.pact?.restingToday ? "Rest day marked" : "Rest day cleared", body: r.pact?.restingToday ? `${p.other.name} will see a rest marker — chosen, not missed. The pact keeps running.` : "Welcome back — today's dot is yours if you want it." });
    } catch (e: any) {
      toast({ title: action === "checkin" ? "Already checked in" : "Hmm", body: e.message, variant: "default" });
      if (action === "checkin") loadPacts();
    } finally { setBusyPact(null); }
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="People" title="Discover people on similar journeys"
        lede="Matched only on attributes you chose to share: country, field, targets, exam plans. Mentors are verified students and alumni with open slots." />

      {/* ————— Mentorships ————— */}
      <section aria-label="My mentorships" className="mb-8 rounded-xl border hairline bg-card/60 p-5">
        <div className="flex items-center gap-2.5 mb-4">
          <GraduationCap size={16} className="text-primary" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold leading-none">Mentorships</h2>
          {mentorships && mentorships.length > 0 && (
            <span className="text-[11px] text-muted-foreground tabular-nums" aria-label={`${mentorships.length} mentorship${mentorships.length === 1 ? "" : "s"}`}>
              {mentorships.length}
            </span>
          )}
          <span className="ml-auto text-[11px] text-muted-foreground hidden sm:inline">sessions logged in threes — notes for both of you</span>
        </div>

        {mentorships === null ? (
          <SkeletonList rows={2} />
        ) : msError ? (
          <div className="rounded-lg border border-dashed hairline p-4 text-sm text-muted-foreground flex flex-wrap items-center justify-between gap-3">
            <span>Couldn't load your mentorships — nothing was changed.</span>
            <Button size="sm" variant="outline" onClick={loadMentorships} aria-label="Retry loading mentorships">
              <RefreshCcw size={13} className="mr-1.5" /> Retry
            </Button>
          </div>
        ) : mentorships.length === 0 ? (
          <EmptyState compact icon={GraduationCap} title="No mentorships yet"
            body="Mentors on this page have opened the Request mentorship button." />
        ) : (
          <ul className="space-y-3">
            {mentorships.map((m) => (
              <MentorshipRow key={m.id} m={m} onUpdated={updateMentorship} onRemoved={removeMentorship} />
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, field, city…" className="pl-9 h-10" aria-label="Search people" />
        </div>
        <Select value={country} onValueChange={setCountry}>
          <SelectTrigger className="h-10 w-[170px]"><SelectValue placeholder="Country" /></SelectTrigger>
          <SelectContent className="max-h-64">{countries.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
        </Select>
        <div className="inline-flex rounded-lg border hairline overflow-hidden h-10">
          <button onClick={() => { setTab("similar"); setMentorsOnly(false); }} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "similar" && !mentorsOnly ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><Compass size={14} /> Similar journey</button>
          <button onClick={() => { setTab("mentors"); setMentorsOnly(true); }} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${mentorsOnly ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><HandHeart size={14} /> Mentors</button>
          <button onClick={() => setTab("pacts")} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "pacts" ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><Handshake size={14} /> Study pacts</button>
          <button onClick={() => setTab("roommates")} className={`px-3.5 text-sm inline-flex items-center gap-1.5 ${tab === "roommates" ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}><BedDouble size={14} /> Roommates</button>
        </div>
      </div>

      {tab === "roommates" ? (
        /* ————— Roommate finder ————— */
        <RoommatesPanel />
      ) : tab === "pacts" ? (
        /* ————— Study pacts ————— */
        pacts === null ? <SkeletonList rows={3} /> :
        pacts.length === 0 ? (
          <EmptyState icon={Handshake} title="No pacts yet"
            body="A study pact is a weekly goal shared with one person — you both check in daily, see each other's dots, and nudge (gently, once a day). Find someone on the Similar journey tab and propose one."
            action={<Button onClick={() => setTab("similar")}><Users size={14} className="mr-1.5" /> Find a pact partner</Button>} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {pacts.map((p) => (
              <article key={p.id} className={`rounded-xl border p-5 bg-card transition-shadow hover:card-shadow ${p.active ? "border-primary/30" : "hairline opacity-75"}`}>
                <div className="flex items-start gap-3 mb-4">
                  <HueAvatar name={p.other.name} hue={p.other.avatarHue} size={40} verified={p.other.verified} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display font-semibold leading-snug">{p.goal}</h3>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      with {p.other.name}{p.other.country && ` · ${p.other.country}`} · you {p.role === "initiator" ? "proposed" : "joined"}
                    </div>
                  </div>
                  <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 ${p.active ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>
                    {p.active ? "active" : "closed"}
                  </span>
                </div>
                <div className="space-y-1.5 rounded-lg border hairline bg-secondary/25 p-3">
                  <WeekDots days={p.days} filled={p.myCheckIns} rest={p.myRestDays} label="You" />
                  <WeekDots days={p.days} filled={p.theirCheckIns} rest={p.theirRestDays} label={p.other.name.split(" ")[0]} />
                </div>
                {p.active && (
                  <div className="flex items-center gap-2 mt-4">
                    {p.restingToday ? (
                      <div className="flex-1 flex items-center gap-2">
                        <span className="flex-1 inline-flex items-center gap-1.5 text-[12px] font-medium text-accent bg-accent/8 border border-dashed border-accent/40 rounded-md px-2.5 py-1.5 rest-chip">
                          <Coffee size={13} className="shrink-0" /> Resting today — the pact is fine
                        </span>
                        <Button size="sm" variant="ghost" disabled={busyPact === p.id + "rest"} onClick={() => pactAction(p, "rest")}>
                          Undo rest
                        </Button>
                      </div>
                    ) : (
                      <>
                        <Button size="sm" className="flex-1" disabled={p.checkedInToday || busyPact === p.id + "checkin"}
                          onClick={() => pactAction(p, "checkin")}>
                          {p.checkedInToday ? <><Check size={13} className="mr-1" /> Checked in today</> : <><CircleDashed size={13} className="mr-1" /> Check in today</>}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busyPact !== null || p.checkedInToday}
                          onClick={() => pactAction(p, "rest")} title="Sitting today out — tells your partner honestly, no dot owed"
                          aria-label={`Take a rest day on the pact with ${p.other.name}`}>
                          <Coffee size={13} />
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="outline" disabled={busyPact !== null} onClick={() => pactAction(p, "nudge")} aria-label={`Gently nudge ${p.other.name}`}>
                      <BellRing size={13} className="mr-1" /> Nudge
                    </Button>
                    <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busyPact !== null} onClick={() => pactAction(p, "close")} aria-label="Close pact">
                      <X size={13} />
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )
      ) : (
        /* ————— People grid ————— */
        people === null ? <SkeletonList rows={6} /> :
        people.length === 0 ? (
          <EmptyState icon={Users} title="No one matches yet" body="Try fewer filters — or invite a friend; the journey is better together." />
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {people.map((p) => (
              <article key={p.id} className="rounded-xl border hairline bg-card p-5 hover:card-shadow transition-all motion-safe:hover:-translate-y-0.5">
                <div className="flex items-start gap-3">
                  <HueAvatar name={p.name} hue={p.avatarHue} size={44} verified={p.verified} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display font-semibold leading-snug">{p.name}</h3>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{p.role}{p.field && ` · ${p.field}`}{p.country && ` · ${p.country}`}</div>
                  </div>
                  {p.mentor && <span className="text-[10px] font-semibold uppercase tracking-wide text-accent border border-accent/40 rounded-full px-2 py-0.5 shrink-0">mentor</span>}
                </div>
                {p.bio && <p className="text-[13px] text-muted-foreground leading-relaxed mt-3 line-clamp-2">{p.bio}</p>}
                {p.similar.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {p.similar.slice(0, 2).map((s) => (
                      <span key={s} className="text-[10.5px] bg-primary/8 text-primary px-1.5 py-0.5 rounded-full font-medium">✦ {s}</span>
                    ))}
                  </div>
                )}
                {p.mentor && p.id !== user?.id && (
                  openMentorshipWith(p.id) ? (
                    <Button size="sm" variant="outline" disabled className="w-full h-8 text-xs mt-3" aria-label={`You already have an open mentorship with ${p.name}`}>
                      <HandHeart size={13} className="mr-1.5" /> Request pending
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" className="w-full h-8 text-xs mt-3 border-accent/50 text-accent hover:bg-accent/10 hover:text-accent"
                      onClick={() => { setReqOpen(p); setReqGoal(""); setReqCadence("weekly"); }}
                      aria-label={`Request mentorship from ${p.name}`}>
                      <HandHeart size={13} className="mr-1.5" /> Request mentorship
                    </Button>
                  )
                )}
                <div className="flex items-center gap-2 mt-4 pt-3 border-t hairline">
                  <Button size="sm" variant={p.following ? "outline" : "default"} onClick={() => follow(p)} className="h-8 text-xs flex-1">
                    {p.following ? <><Check size={13} className="mr-1" /> Following</> : <><UserPlus size={13} className="mr-1" /> Follow</>}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => message(p)} className="h-8 text-xs flex-1"><MessageCircle size={13} className="mr-1" /> Message</Button>
                  {p.id !== user?.id && (
                    <Button size="sm" variant="ghost" onClick={() => { setPactOpen(p); setPactGoal(""); }} className="h-8 text-xs px-2" aria-label={`Propose a study pact with ${p.name}`}>
                      <Handshake size={14} className="text-primary" />
                    </Button>
                  )}
                  <span className="text-[11px] text-muted-foreground ml-auto">{p.followerCount}</span>
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {/* request-mentorship dialog */}
      {reqOpen && (
        <Dialog open onOpenChange={(o) => { if (!o) setReqOpen(null); }}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="font-display">Request mentorship from {reqOpen.name}</DialogTitle>
              <DialogDescription>One honest goal, in your own words — mentors accept requests that are specific.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="req-goal">What would you like to work on together?</Label>
              <Textarea id="req-goal" value={reqGoal} onChange={(e) => setReqGoal(e.target.value)} maxLength={500} autoFocus className="min-h-[88px]"
                aria-label="Mentorship goal"
                placeholder="e.g. Turn my draft statement of purpose into something Oxford-shortlist worthy by March" />
              <p className="text-[11px] text-muted-foreground">10–500 characters. You can change the goal later, together.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="req-cadence">How often would you like to meet?</Label>
              <Select value={reqCadence} onValueChange={setReqCadence}>
                <SelectTrigger id="req-cadence" aria-label="Preferred session cadence"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="biweekly">Every two weeks</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setReqOpen(null)}>Cancel</Button>
              <Button size="sm" onClick={submitRequest} disabled={reqSaving || reqGoal.trim().length < 10}>
                {reqSaving ? "Sending…" : "Send request"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* propose-pact dialog */}
      {pactOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Propose a study pact" onClick={() => setPactOpen(null)}>
          <div className="bg-card rounded-xl border hairline p-6 w-full max-w-md space-y-4 card-shadow animate-rise" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <HueAvatar name={pactOpen.name} hue={pactOpen.avatarHue} size={42} verified={pactOpen.verified} />
              <div>
                <h3 className="font-display text-lg font-semibold leading-tight">Study pact with {pactOpen.name}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">One shared weekly goal. Daily check-ins, visible dots, gentle nudges — no leaderboards, no shame.</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pact-goal">This week's pact goal</Label>
              <Textarea id="pact-goal" value={pactGoal} onChange={(e) => setPactGoal(e.target.value)} autoFocus
                placeholder="e.g. 45 focused minutes of essay work every day"
                className="min-h-[72px]" />
              <p className="text-[11px] text-muted-foreground">Make it small enough to be honest about. You can renew or change it weekly.</p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setPactOpen(null)}>Cancel</Button>
              <Button size="sm" onClick={proposePact} disabled={pactSaving || !pactGoal.trim()}>
                {pactSaving ? "Proposing…" : "Propose pact"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
