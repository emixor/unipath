"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, EmptyState, SkeletonList, HueAvatar } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CalendarDays, Plus, MapPin, Globe2, Video, Users, Download, Check, X } from "lucide-react";
import type { EventItem } from "@/lib/types";

const KIND_LABEL: Record<string, string> = { study: "Study session", webinar: "Webinar", ama: "AMA", hackathon: "Hackathon", meetup: "Meetup", fair: "College fair" };

export function EventsView() {
  const { user, toast } = useApp();
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [kind, setKind] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: "", kind: "study", mode: "online", location: "", startAt: "", endAt: "", capacity: "50", description: "" });

  const load = () => {
    api<{ events: EventItem[] }>(`/api/events${kind ? `?kind=${kind}` : ""}`).then((r) => setEvents(r.events));
  };
  useEffect(load, [kind]);

  const rsvp = async (e: EventItem, status: string) => {
    setEvents((es) => es?.map((x) => (x.id === e.id ? { ...x, me: status, going: x.going + (status === "going" && x.me !== "going" ? 1 : 0), waitlisted: status === "waitlist" ? x.waitlisted + 1 : x.waitlisted } : x)) ?? null);
    const r = await api<{ status: string; waitlisted: boolean }>("/api/events", { method: "PATCH", body: { id: e.id, status } });
    if (r.waitlisted) toast({ title: "You're on the waitlist", body: "We'll move you up if a seat opens." });
    else if (status === "going") toast({ title: "You're going", body: "Add it to your calendar with the iCal link.", variant: "success" });
    load();
  };

  const create = async () => {
    if (!form.title.trim() || !form.startAt) { toast({ title: "Title and start time required", variant: "error" }); return; }
    await api("/api/events", { method: "POST", body: { ...form, capacity: Number(form.capacity) } });
    setCreateOpen(false); setForm({ title: "", kind: "study", mode: "online", location: "", startAt: "", endAt: "", capacity: "50", description: "" });
    load(); toast({ title: "Event published", body: "Anyone can RSVP — timezone-aware for every attendee.", variant: "success" });
  };

  const icalFor = (e: EventItem) => {
    const fmt = (d: string) => new Date(d).toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//UniPath//Events//EN", "BEGIN:VEVENT",
      `UID:${e.id}@unipath`, `DTSTART:${fmt(e.startAt)}`, `DTEND:${fmt(e.endAt)}`,
      `SUMMARY:${e.title}`, `DESCRIPTION:${e.description.replace(/\n/g, " ")}`, `LOCATION:${e.mode === "online" ? "Online" : e.location}`,
      "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const blob = new Blob([ics], { type: "text/calendar" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${e.title.slice(0, 30)}.ics`; a.click();
  };

  if (events === null) return <div className="py-10"><SkeletonList rows={5} /></div>;

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="People" title="Events — study rooms to college fairs"
        lede="Anyone can host. AMAs, silent pomodoro rooms, hackathons, hybrid meetups — every time shown in your timezone, every event exportable to your calendar." >
        <Button className="mt-4" onClick={() => setCreateOpen(true)}><Plus size={15} className="mr-1.5" /> Host an event</Button>
      </PageBanner>

      <div className="flex gap-2 mb-6 flex-wrap">
        <button onClick={() => setKind("")} className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${!kind ? "bg-primary text-primary-foreground border-primary" : "hairline hover:bg-secondary"}`}>All</button>
        {Object.entries(KIND_LABEL).map(([k, label]) => (
          <button key={k} onClick={() => setKind(k)} className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${kind === k ? "bg-primary text-primary-foreground border-primary" : "hairline hover:bg-secondary"}`}>{label}</button>
        ))}
      </div>

      {events.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No upcoming events" body="Host the first one — a silent study room needs nothing but a start time." action={<Button onClick={() => setCreateOpen(true)}>Host an event</Button>} />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {events.map((e) => {
            const full = e.going >= e.capacity;
            return (
              <article key={e.id} className="rounded-xl border hairline bg-card overflow-hidden hover:card-shadow transition-all motion-safe:hover:-translate-y-0.5">
                <div className="flex">
                  <div className="w-20 shrink-0 text-center py-4 border-r hairline" style={{ background: `hsl(${e.hue}, 30%, 95%)` }}>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{new Date(e.startAt).toLocaleDateString("en-US", { month: "short" })}</div>
                    <div className="font-display text-2xl font-semibold">{new Date(e.startAt).getDate()}</div>
                    <div className="text-[10px] text-muted-foreground">{new Date(e.startAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</div>
                  </div>
                  <div className="p-4 flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-wider text-muted-foreground">
                      <span className="font-semibold text-accent">{KIND_LABEL[e.kind] ?? e.kind}</span>·
                      <span className="inline-flex items-center gap-1">{e.mode === "online" ? <Globe2 size={11} /> : <MapPin size={11} />} {e.mode === "online" ? "online" : e.location || e.mode}</span>
                    </div>
                    <h3 className="font-display font-semibold leading-snug mt-1">{e.title}</h3>
                    <div className="flex items-center gap-2 mt-2">
                      <HueAvatar name={e.host.name} hue={e.host.avatarHue} size={20} verified={e.host.verified} />
                      <span className="text-[11px] text-muted-foreground">hosted by {e.host.name}</span>
                      <span className="text-[11px] text-muted-foreground ml-auto inline-flex items-center gap-1"><Users size={11} /> {e.going}/{e.capacity}</span>
                    </div>
                    <p className="text-[12.5px] text-muted-foreground leading-relaxed mt-2 line-clamp-2">{e.description}</p>
                    <div className="flex items-center gap-2 mt-3">
                      {e.me === "going" ? (
                        <Button size="sm" variant="outline" onClick={() => rsvp(e, "no")}><Check size={13} className="mr-1 text-primary" /> Going — tap to cancel</Button>
                      ) : e.me === "waitlist" ? (
                        <Button size="sm" variant="outline" onClick={() => rsvp(e, "no")}><X size={13} className="mr-1" /> Waitlisted — tap to leave</Button>
                      ) : (
                        <Button size="sm" onClick={() => rsvp(e, "going")} disabled={false}>{full ? "Join waitlist" : "RSVP"}</Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => icalFor(e)}><Download size={13} className="mr-1" /> iCal</Button>
                      <span className="ml-auto text-[10.5px] text-muted-foreground">{new Date(e.startAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} your time</span>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-50 bg-foreground/40 grid place-items-center p-4 overflow-y-auto" role="dialog" aria-modal="true" onClick={() => setCreateOpen(false)}>
          <div className="bg-card rounded-xl border hairline p-5 w-full max-w-md space-y-3.5 card-shadow animate-rise my-8" onClick={(ev) => ev.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">Host an event</h3>
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Silent pomodoro room" autoFocus />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(KIND_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Format</Label>
                <Select value={form.mode} onValueChange={(v) => setForm({ ...form, mode: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="online">Online</SelectItem>
                    <SelectItem value="offline">In person</SelectItem>
                    <SelectItem value="hybrid">Hybrid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {form.mode !== "online" && (
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Venue or city" />
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5 col-span-2">
                <Label>Starts</Label>
                <Input type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Capacity</Label>
                <Input type="number" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} placeholder="What should attendees expect and bring?" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button size="sm" onClick={create}>Publish event</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
