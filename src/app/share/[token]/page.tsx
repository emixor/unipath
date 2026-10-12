import { createHash } from "crypto";
import Link from "next/link";
import { db } from "@/lib/db";
import { parse } from "@/lib/server-utils";
import { BADGES } from "@/lib/badges";
import { Button } from "@/components/ui/button";
import { PrintButton } from "./print-button";
import { Compass, Lock } from "lucide-react";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Shared progress — UniPath",
  robots: { index: false, follow: false },
};

/**
 * Public, token-keyed read-only summary for parents & mentors (Task 21-d).
 *
 * Everything here is resolved server-side from the one-time link token —
 * there is no client fetching, no app shell, no session. Content is scoped
 * EXACTLY to the scopes the student ticked; VaultDocs, wellbeing check-ins
 * and messages are never queried on this page, for any scope.
 */

const SCOPES = ["applications", "deadlines", "roadmap", "badges"] as const;
type Scope = (typeof SCOPES)[number];

const SCOPE_LABELS: Record<Scope, string> = {
  applications: "Applications",
  deadlines: "Upcoming deadlines",
  roadmap: "Roadmap",
  badges: "Badges",
};

const STATUS_LABELS: Record<string, string> = {
  researching: "Researching",
  shortlisted: "Shortlisted",
  progress: "In progress",
  submitted: "Submitted",
  decision: "Decided",
};

type QuarterItem = { id: string; label: string; done: boolean; tag?: string };
type Quarter = { q: string; label: string; items: QuarterItem[] };

const fmtDay = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function InvalidCard() {
  // Deliberately non-specific: invalid, expired and revoked are indistinguishable.
  return (
    <main className="min-h-screen grid place-items-center px-4 bg-background">
      <div className="w-full max-w-md rounded-xl border hairline bg-card p-8 text-center space-y-4" role="main">
        <div className="mx-auto w-11 h-11 rounded-full grid place-items-center border hairline bg-secondary" aria-hidden="true">
          <Lock size={18} className="text-muted-foreground" />
        </div>
        <h1 className="font-display text-2xl font-semibold">This link isn&rsquo;t available</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          This link is invalid, expired, or was revoked by the student.
        </p>
        <Button asChild>
          <Link href="/" aria-label="Go to the UniPath home page">Go to UniPath</Link>
        </Button>
      </div>
    </main>
  );
}

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border hairline bg-card p-5 space-y-3" aria-label={title}>
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function NotIncluded() {
  return <p className="text-sm text-muted-foreground italic">Not included in this link.</p>;
}

function Chip({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "primary" | "accent" }) {
  const tones = {
    muted: "border hairline text-muted-foreground",
    primary: "border border-primary/30 text-primary",
    accent: "border border-accent/40 text-accent",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${tones[tone]}`}>
      {children}
    </span>
  );
}

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // Same hashing scheme as sessions (lib/session.ts): SHA-256 hex of the raw token.
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const link = await db.sharedLink.findUnique({
    where: { tokenHash },
    include: { user: { select: { name: true, avatarHue: true } } },
  });

  if (!link || link.revokedAt || link.expiresAt.getTime() < Date.now()) {
    return <InvalidCard />;
  }

  // Fire-and-forget view counter — a failed count must never fail the page.
  db.sharedLink.update({ where: { id: link.id }, data: { views: { increment: 1 } } }).catch(() => {});

  const scopes = parse<string[]>(link.scopes, []).filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
  const has = (s: Scope) => scopes.includes(s);
  const userId = link.userId;

  // --- Scoped data loads. Nothing outside these four models is ever read. ---
  const apps = has("applications")
    ? await db.application.findMany({
        where: { userId },
        include: { university: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      })
    : [];

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  let deadlines: { title: string; kind: "deadline" | "task"; date: Date }[] = [];
  if (has("deadlines")) {
    const [datedApps, openTasks] = await Promise.all([
      db.application.findMany({
        where: { userId, deadline: { gte: startOfToday } },
        include: { university: { select: { name: true } } },
      }),
      db.task.findMany({
        where: { userId, done: false, due: { gte: startOfToday } },
        orderBy: { due: "asc" },
      }),
    ]);
    deadlines = [
      ...datedApps.map((a) => ({
        title: `${a.university.name} — application deadline`,
        kind: "deadline" as const,
        date: a.deadline as Date,
      })),
      ...openTasks.filter((t) => t.due).map((t) => ({
        title: t.title,
        kind: "task" as const,
        date: t.due as Date,
      })),
    ]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .slice(0, 6);
  }

  const roadmaps = has("roadmap")
    ? await db.roadmap.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } })
    : [];

  const badges = has("badges")
    ? await db.badge.findMany({ where: { userId }, orderBy: { earnedAt: "asc" } })
    : [];

  const byStatus: Record<string, number> = {};
  for (const a of apps) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
  const offers = apps.filter((a) => a.decision === "offer").length;

  const daysUntil = (d: Date) => Math.max(0, Math.round((d.getTime() - startOfToday.getTime()) / 86400000));
  const firstName = link.user.name.split(" ")[0];
  const hue = link.user.avatarHue;

  return (
    <main className="min-h-screen flex flex-col bg-background text-foreground">
      <div className="flex-1 w-full max-w-2xl mx-auto px-4 py-8 md:py-12 space-y-5">
        {/* Header */}
        <header className="space-y-3">
          <div className="flex items-center gap-2 text-primary" aria-hidden="true">
            <Compass size={18} strokeWidth={1.5} />
            <span className="font-display text-lg font-semibold tracking-tight">UniPath</span>
          </div>
          <div className="flex items-center gap-3.5">
            <div
              className="w-12 h-12 rounded-full grid place-items-center font-semibold shrink-0"
              style={{ background: `hsl(${hue}, 42%, 90%)`, color: `hsl(${hue}, 38%, 34%)` }}
              aria-hidden="true"
            >
              {firstName.slice(0, 1).toUpperCase()}
            </div>
            <div>
              <h1 className="font-display text-2xl md:text-3xl font-semibold leading-tight">Shared by {firstName}</h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                Read-only summary · generated {fmtDay(new Date())} · expires {fmtDay(link.expiresAt)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Sections included in this link">
            {(SCOPES as readonly Scope[]).map((s) =>
              has(s) ? (
                <Chip key={s} tone="primary">{SCOPE_LABELS[s]}</Chip>
              ) : (
                <Chip key={s}>{`${SCOPE_LABELS[s]} — not included`}</Chip>
              ),
            )}
          </div>
        </header>

        {/* Applications */}
        <SectionCard title="Applications">
          {has("applications") ? (
            apps.length === 0 ? (
              <p className="text-sm text-muted-foreground italic">No applications yet.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(byStatus).map(([status, n]) => (
                    <Chip key={status}>{n} {STATUS_LABELS[status] ?? status}</Chip>
                  ))}
                  {offers > 0 && <Chip tone="primary">{offers} offer{offers > 1 ? "s" : ""}</Chip>}
                </div>
                <ul className="divide-y hairline">
                  {apps.map((a) => (
                    <li key={a.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{a.university.name}</div>
                        <div className="text-xs text-muted-foreground truncate">{a.program}</div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          <Chip>{STATUS_LABELS[a.status] ?? a.status}</Chip>
                          {a.decision !== "none" && (
                            a.decision === "offer" ? <Chip tone="primary">Offer</Chip>
                            : a.decision === "waitlist" ? <Chip tone="accent">Waitlist</Chip>
                            : <Chip>Not admitted</Chip>
                          )}
                        </div>
                      </div>
                      <div className="text-xs text-muted-foreground shrink-0 text-right pt-0.5">
                        {a.deadline ? <>due {fmtDay(a.deadline)}</> : "—"}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )
          ) : (
            <NotIncluded />
          )}
        </SectionCard>

        {/* Deadlines */}
        <SectionCard title="Upcoming deadlines">
          {has("deadlines") ? (
            deadlines.length === 0 ? (
              <p className="text-sm text-muted-foreground italic">No upcoming dated items.</p>
            ) : (
              <ul className="divide-y hairline">
                {deadlines.map((d, i) => (
                  <li key={i} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{d.title}</div>
                      <div className="text-xs text-muted-foreground">{fmtDay(d.date)}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {d.kind === "deadline" ? <Chip tone="accent">Deadline</Chip> : <Chip>Task</Chip>}
                      <span className="text-xs font-medium text-muted-foreground w-14 text-right">
                        {daysUntil(d.date) === 0 ? "today" : `in ${daysUntil(d.date)}d`}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <NotIncluded />
          )}
        </SectionCard>

        {/* Roadmap */}
        <SectionCard title="Roadmap">
          {has("roadmap") ? (
            roadmaps.length === 0 ? (
              <p className="text-sm text-muted-foreground italic">No roadmap yet.</p>
            ) : (
              <div className="space-y-4">
                {roadmaps.map((r) => {
                  const quarters = parse<Quarter[]>(r.quarters, []);
                  return (
                    <div key={r.id} className="space-y-2.5">
                      <div className="text-sm font-medium">{r.title}</div>
                      {quarters.length === 0 ? (
                        <p className="text-sm text-muted-foreground italic">No quarters planned yet.</p>
                      ) : (
                        quarters.map((q, qi) => {
                          const total = q.items?.length ?? 0;
                          const done = q.items?.filter((it) => it.done).length ?? 0;
                          const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                          return (
                            <div key={q.items ? `q-${qi}` : `e-${qi}`} className="space-y-1">
                              <div className="flex items-center justify-between gap-3 text-xs">
                                <span className="font-medium">
                                  {q.label || `Quarter ${q.q ?? qi + 1}`}
                                </span>
                                <span className="text-muted-foreground">{done}/{total} done</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-secondary overflow-hidden" role="img" aria-label={`${q.label || `Quarter ${qi + 1}`}: ${pct}% complete`}>
                                <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <NotIncluded />
          )}
        </SectionCard>

        {/* Badges */}
        <SectionCard title="Badges">
          {has("badges") ? (
            badges.length === 0 ? (
              <p className="text-sm text-muted-foreground italic">No badges earned yet.</p>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-muted-foreground">
                  {badges.length} badge{badges.length > 1 ? "s" : ""} earned
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {badges.map((b) => (
                    <Chip key={b.id} tone="primary">{BADGES[b.code]?.label ?? b.code}</Chip>
                  ))}
                </div>
              </div>
            )
          ) : (
            <NotIncluded />
          )}
        </SectionCard>
      </div>

      <footer className="mt-auto border-t hairline bg-card/60">
        <div className="max-w-2xl mx-auto px-4 py-5 space-y-2.5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            This is a read-only summary. It never includes messages, journals, wellbeing notes, or essay drafts.
          </p>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-xs text-muted-foreground">
              Generated by UniPath — <span className="font-medium">unipath self-hosted</span>.
            </p>
            <div className="print:hidden">
              <PrintButton />
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
}
