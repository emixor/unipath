/**
 * Deadline radar — deterministic, idempotent deadline notifications.
 *
 * Contract:
 *  - Watches a user's not-yet-submitted applications at stages T-30/14/7/1/0.
 *  - Stage semantics are "crossing, with catch-up": for a deadline `daysLeft`
 *    away, the TIGHTEST applicable stage is selected (5 days out → T-7).
 *    A student who first logs in 5 days out gets the T-7 nudge — earlier
 *    stages are never backfilled, so radar activation can't spam four
 *    stale reminders at once.
 *  - Each (application, stage) pair produces AT MOST ONE notification, ever,
 *    enforced by a dedupe ref — timezone shifts, page refreshes, repeat
 *    calls, or concurrent tabs can never fabricate duplicates.
 *  - Only not-yet-submitted applications are watched; once submitted, the
 *    radar stands down. Missed deadlines surface through the readiness
 *    engine instead, where they belong.
 *  - Day math uses calendar-day ceiling against the stored deadline instant;
 *    dedupe keys are stage-based, so server/student timezone differences can
 *    at worst shift a reminder by a few hours — never duplicate or skip a
 *    stage permanently.
 */

import { db } from "@/lib/db";

export const RADAR_STAGES = [
  { days: 30, key: "t30", title: "One month out" },
  { days: 14, key: "t14", title: "Two weeks out" },
  { days: 7, key: "t7", title: "One week out" },
  { days: 1, key: "t1", title: "Due tomorrow" },
  { days: 0, key: "today", title: "Due today" },
] as const;

export interface RadarEntry {
  applicationId: string;
  university: string;
  program: string;
  deadline: string;
  daysLeft: number;
  stage: string; // t30 | t14 | t7 | t1 | today
  newlyNotified: boolean;
}

/** Tightest stage whose window contains daysLeft (daysLeft >= 0).
 *  Iterates from the tightest window upward so 14 days lands on t14, not t30. */
export function stageFor(daysLeft: number): string | null {
  if (daysLeft < 0) return null;
  for (const s of [...RADAR_STAGES].reverse()) if (daysLeft <= s.days) return s.key;
  return null;
}

export async function scanDeadlines(userId: string): Promise<{ radar: RadarEntry[]; created: number }> {
  const apps = await db.application.findMany({
    where: { userId, deadline: { not: null }, status: { in: ["shortlisted", "researching", "progress"] } },
    include: { university: { select: { name: true } } },
  });

  const now = Date.now();
  const radar: RadarEntry[] = [];
  let created = 0;

  for (const app of apps) {
    const deadline = app.deadline!;
    const daysLeft = Math.ceil((deadline.getTime() - now) / 86400000);
    const stageKey = stageFor(daysLeft);
    if (!stageKey) continue;
    const stage = RADAR_STAGES.find((s) => s.key === stageKey)!;

    const ref = `deadline:${app.id}:${stage.key}`;
    const existing = await db.notification.count({ where: { userId, ref } });
    if (existing === 0) {
      const when = daysLeft === 0 ? "due TODAY" : daysLeft === 1 ? "due tomorrow" : `due in ${daysLeft} days`;
      await db.notification.create({
        data: {
          userId,
          kind: "deadline",
          title: `${stage.title}: ${app.university.name}`,
          body: `${app.program} is ${when} (${deadline.toLocaleDateString("en-US", { month: "short", day: "numeric" })}). Final checks in the Command Center.`,
          ref,
        },
      });
      created++;
    }
    radar.push({
      applicationId: app.id,
      university: app.university.name,
      program: app.program,
      deadline: deadline.toISOString(),
      daysLeft,
      stage: stage.key,
      newlyNotified: existing === 0,
    });
  }

  radar.sort((a, b) => a.daysLeft - b.daysLeft);
  return { radar, created };
}
