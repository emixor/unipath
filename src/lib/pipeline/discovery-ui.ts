/**
 * Discovery UI helpers (Task 24-b) — pure, framework-free formatting for the
 * Data Hub "Discovery" tab and the university Programmes section.
 *
 * No React, no db, no network: these are bun-testable honesty invariants.
 * The badge-class maps mirror the OBS_STATUS_CLS / QUEUE_CHIPS pattern in
 * data-hub.tsx — tinted, muted tones per severity, never a bare color word.
 */

/** The full candidate state machine in funnel order — statuses missing from a
 * counts map still render with an explicit 0 (a zero is information). */
export const CANDIDATE_STATUSES = [
  "discovered", "queued", "assessing",
  "approved", "registered", "active", "monitored",
  "needs_review", "restricted", "temporarily_unavailable",
  "duplicate", "rejected", "blocked", "disabled",
] as const;

/** Badge classes per candidate status — same visual grammar as OBS_STATUS_CLS. */
export function candidateStatusCls(status: string): string {
  switch (status) {
    case "discovered":
    case "queued":
    case "assessing":
      return "bg-secondary text-secondary-foreground";
    case "approved":
    case "registered":
    case "active":
    case "monitored":
      return "bg-primary/10 text-primary";
    case "needs_review":
    case "restricted":
    case "temporarily_unavailable":
      return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "rejected":
    case "blocked":
    case "disabled":
      return "bg-destructive/10 text-destructive";
    case "duplicate":
      return "bg-muted text-muted-foreground";
    default:
      // Unknown status: neutral chip — visible and honest, never dropped.
      return "bg-secondary text-secondary-foreground";
  }
}

/** Funnel chips with an explicit 0 for every status absent from the counts map. */
export function funnelChips(
  counts: Record<string, number> | null | undefined,
): { status: string; count: number }[] {
  const c = counts ?? {};
  return CANDIDATE_STATUSES.map((status) => ({ status, count: c[status] ?? 0 }));
}

/** Canonical discovery channel order (link/sitemap/feed/directory/search/entity/domain-expansion). */
export const DISCOVERY_CHANNELS = [
  "link", "sitemap", "feed", "directory", "search", "entity", "domain-expansion",
] as const;

/** Channels in canonical order; unknown future channels are appended, never dropped. */
export function orderedChannels(
  channels: Record<string, unknown> | null | undefined,
): string[] {
  const keys = Object.keys(channels ?? {});
  const known = DISCOVERY_CHANNELS.filter((c) => keys.includes(c));
  const extra = keys.filter((k) => !(DISCOVERY_CHANNELS as readonly string[]).includes(k)).sort();
  return [...known, ...extra];
}

/** Parser config lifecycle badge classes (candidate → testing → active → retired/rolled_back/rejected). */
export function parserConfigStatusCls(status: string): string {
  switch (status) {
    case "active":
      return "bg-primary/10 text-primary";
    case "candidate":
    case "testing":
      return "bg-secondary text-secondary-foreground";
    case "rolled_back":
      return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "rejected":
      return "bg-destructive/10 text-destructive";
    case "retired":
      return "bg-muted text-muted-foreground";
    default:
      return "bg-secondary text-secondary-foreground";
  }
}

export type ParserAction = "promote" | "retire" | "rollback" | "reject";

/** Lifecycle actions legal for a parser config in `status` (the API route enforces the same). */
export function parserConfigActions(status: string): ParserAction[] {
  const out: ParserAction[] = [];
  const promotable = status === "candidate" || status === "testing";
  const live = status === "active" || status === "testing";
  if (promotable) out.push("promote");
  if (live) out.push("retire", "rollback");
  if (promotable) out.push("reject");
  return out;
}

export type ProgrammeTuitionInput = { tuitionIntl: number; tuitionRaw: string };

/**
 * Honest programme tuition copy: a published international figure wins,
 * then the raw string exactly as the source stated it, otherwise an explicit
 * "Not published" — never a fabricated number and never a fake $0.
 */
export function programmeTuitionCopy(p: ProgrammeTuitionInput): { text: string; muted: boolean } {
  if (Number(p.tuitionIntl) > 0) {
    const text = new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", maximumFractionDigits: 0,
    }).format(p.tuitionIntl);
    return { text: `${text} / yr`, muted: false };
  }
  const raw = (p.tuitionRaw ?? "").trim();
  if (raw) return { text: raw, muted: false };
  return { text: "Not published", muted: true };
}

/** Level badge tint (bachelor/master/phd/other); an empty level renders nothing upstream. */
export function programmeLevelCls(level: string): string {
  switch (level) {
    case "bachelor":
      return "bg-primary/10 text-primary";
    case "master":
      return "bg-accent/10 text-accent";
    case "phd":
      return "bg-purple-500/10 text-purple-700 dark:text-purple-400";
    default:
      return "bg-secondary text-secondary-foreground";
  }
}
