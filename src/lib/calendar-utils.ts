/**
 * Calendar aggregation helpers — pure, deterministic, shared by the Planner
 * view and the Command Center board. Everything here derives from records the
 * student already has; nothing is invented.
 */

export interface CalItem {
  id: string;
  kind: "application" | "scholarship" | "task" | "event";
  title: string;
  detail?: string;
  date: string; // ISO
  ref?: string; // nav ref, e.g. "applications"
  done?: boolean;
  feeStatus?: string;
}

const DAY = 86_400_000;

/** Items sorted by date, soonest first, optionally bounded to a window. */
export function sortItems(items: CalItem[]): CalItem[] {
  return [...items].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

export interface StackedWeek {
  weekStart: string; // ISO Monday
  dates: string[]; // ISO dates in that week carrying items
  count: number;
  kinds: CalItem["kind"][];
}

/**
 * Deadline-stacking detector: groups dated items into Monday-anchored weeks
 * and flags weeks with >= threshold items (default 3). Deterministic.
 */
export function detectStacking(items: CalItem[], threshold = 3): StackedWeek[] {
  const weeks = new Map<string, { dates: Set<string>; kinds: Set<CalItem["kind"]>; count: number }>();
  for (const it of items) {
    const d = new Date(it.date);
    if (Number.isNaN(d.getTime())) continue;
    const monday = new Date(d);
    const dow = (d.getDay() + 6) % 7; // 0 = Monday
    monday.setDate(d.getDate() - dow);
    const key = monday.toISOString().slice(0, 10);
    const w = weeks.get(key) ?? { dates: new Set<string>(), kinds: new Set<CalItem["kind"]>(), count: 0 };
    w.dates.add(d.toISOString().slice(0, 10));
    w.kinds.add(it.kind);
    w.count += 1;
    weeks.set(key, w);
  }
  return [...weeks.entries()]
    .filter(([, w]) => w.count >= threshold)
    .map(([weekStart, w]) => ({
      weekStart,
      dates: [...w.dates].sort(),
      count: w.count,
      kinds: [...w.kinds],
    }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export function stackingSentence(w: StackedWeek): string {
  const d = new Date(w.weekStart + "T00:00:00Z");
  const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `Week of ${label}: ${w.count} deadlines land inside seven days. Order them by consequence, not by date — and if any can move, move it now.`;
}

/** Days from today until an ISO date (ceil). */
export function daysFromToday(iso: string): number {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
}

/**
 * Reminder offsets in days, snapped to honest lead times: 14, 7, 3, 1.
 * `addReminderTask` callers turn these into real tasks — reminders ARE tasks,
 * so they sync with the existing task system and appear in the planner.
 */
export const REMINDER_OFFSETS = [14, 7, 3, 1] as const;

/** A month grid (Monday-anchored) for the given year/month (0-indexed month). */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(Date.UTC(year, month, 1));
  const dow = (first.getUTCDay() + 6) % 7;
  const start = new Date(first);
  start.setUTCDate(1 - dow);
  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    cells.push(d);
  }
  return cells;
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}
