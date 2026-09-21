"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { initials } from "@/lib/api";
import { BadgeCheck } from "lucide-react";

export function HueAvatar({ name, hue, size = 38, verified }: { name: string; hue: number; size?: number; verified?: string }) {
  const light = `hsl(${hue}, 42%, 90%)`;
  const dark = `hsl(${hue}, 38%, 34%)`;
  return (
    <div className="relative inline-flex shrink-0" title={verified && verified !== "none" ? verifiedLabel(verified) : undefined}>
      <div
        className="rounded-full grid place-items-center font-semibold select-none"
        style={{ width: size, height: size, background: light, color: dark, fontSize: size * 0.36 }}
        aria-hidden="true"
      >
        {initials(name)}
      </div>
      {verified && verified !== "none" && (
        <span className="absolute -bottom-0.5 -right-0.5 bg-background rounded-full" title={verifiedLabel(verified)}>
          <BadgeCheck size={13} className="text-primary" aria-label={verifiedLabel(verified)} />
        </span>
      )}
      <span className="sr-only">{name}</span>
    </div>
  );
}

export function verifiedLabel(v: string) {
  return { "student-email": "University-email verified student", "alumni": "Verified alumni", "rep": "Verified university representative", "counselor": "Verified counselor" }[v] ?? "Verified";
}

export function SectionHead({ kicker, title, action }: { kicker?: string; title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-5">
      <div>
        {kicker && <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground font-semibold mb-1">{kicker}</div>}
        <h2 className="text-[22px] leading-tight font-semibold">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function PullQuote({ children }: { children: React.ReactNode }) {
  return (
    <blockquote className="border-l-2 border-accent pl-4 my-4 font-display text-lg italic leading-relaxed text-foreground/85">
      {children}
    </blockquote>
  );
}

export function EmptyState({ icon: Icon, title, body, action, compact }: { icon: any; title: string; body: string; action?: React.ReactNode; compact?: boolean }) {
  return (
    <div className={`text-center ${compact ? "py-8" : "py-16"} animate-fadein`}>
      <div className="mx-auto w-12 h-12 rounded-full bg-secondary grid place-items-center mb-4">
        <Icon size={22} className="text-muted-foreground" />
      </div>
      <h3 className="font-display text-lg font-semibold mb-1.5">{title}</h3>
      <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed mb-4">{body}</p>
      {action}
    </div>
  );
}

export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-3 items-center">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Stat({ value, label, accent }: { value: React.ReactNode; label: string; accent?: boolean }) {
  return (
    <div>
      <div className={`font-display text-[26px] leading-none font-semibold ${accent ? "text-accent" : ""}`}>{value}</div>
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground mt-1.5">{label}</div>
    </div>
  );
}

export function DeadlineChip({ days }: { days: number }) {
  const style = days < 0
    ? "bg-destructive/10 text-destructive"
    : days <= 3
      ? "bg-destructive/8 text-accent ring-1 ring-inset ring-accent/30"
      : days <= 7
        ? "bg-accent/12 text-accent"
        : days <= 30
          ? "bg-primary/10 text-primary"
          : "bg-secondary text-secondary-foreground";
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${style}`}>
      {days >= -3 && days <= 3 && (
        <span className="w-1.5 h-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden="true" />
      )}
      {days < 0 ? `${-days}d overdue` : days === 0 ? "due today" : `${days}d left`}
    </span>
  );
}

export function KindIcon({ kind }: { kind: string }) {
  const map: Record<string, string> = {
    study: "studying", webinar: "webinar", ama: "ask-me-anything",
    hackathon: "hackathon", meetup: "meetup", fair: "college fair",
  };
  return <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{map[kind] ?? kind}</span>;
}

/** Editorial banner used across pages */
export function PageBanner({ kicker, title, lede, children }: { kicker: string; title: string; lede?: string; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden border-b hairline -mx-4 md:-mx-8 px-4 md:px-8 pt-8 pb-7 mb-7">
      <div className="absolute inset-0 texture-grid pointer-events-none" aria-hidden="true" />
      <div className="relative max-w-3xl animate-rise">
        <div className="text-[11px] uppercase tracking-[0.2em] text-accent font-semibold mb-2">{kicker}</div>
        <h1 className="font-display text-3xl md:text-[34px] font-semibold leading-[1.1] mb-2.5">{title}</h1>
        {lede && <p className="text-[15px] text-muted-foreground leading-relaxed max-w-2xl">{lede}</p>}
        {children}
      </div>
    </div>
  );
}
