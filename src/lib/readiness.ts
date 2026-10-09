/**
 * UniPath Readiness Engine — deterministic, explainable, honest.
 *
 * Design contract (non-negotiable):
 *  - No admission probabilities. No "you will get in". Ever.
 *  - Every check distinguishes three very different things:
 *      ok      — the student's information satisfies or sits comfortably with
 *                what this university's profile records;
 *      note    — true, useful context that is NOT a problem (e.g. "below the
 *                cohort average" — averages are not cutoffs);
 *      gap     — a concrete, actionable shortfall the student can close;
 *      unknown — we lack data to judge, and pretending otherwise would be a
 *                fabrication. Unknown is always paired with how to fix it.
 *  - All comparisons run against what the Atlas has on file, with the
 *    provenance of that data surfaced (verifiedAt, source) so a stale number
 *    can never masquerade as a fresh fact.
 *
 * This module is pure: no DB, no fetch, no clock. Time-sensitive inputs are
 * passed in by the caller, which makes every rule unit-testable.
 */

import { toUS4 } from "@/lib/grades";

export type CheckStatus = "ok" | "note" | "gap" | "unknown";

export interface ReadinessCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  actions: string[];
}

export interface ReadinessResult {
  checks: ReadinessCheck[];
  counts: { ok: number; note: number; gap: number; unknown: number };
  verdict: string;
  /** Data provenance of the university profile this was computed against. */
  provenance: {
    source: string;
    verifiedAt: string | null;
    stale: boolean;
    staleDays: number | null;
    /** Most recent recorded change on the university profile (ISO date), if any. */
    changedAt: string | null;
    /** Days since that change — surfaced so fresh changes trigger a re-check. */
    changedDays: number | null;
  };
}

export interface ReadinessStudent {
  grades: { system?: string; value?: number; max?: number } | string; // JSON or parsed
  tests: { exam: string; score: number; max?: number; date?: string }[] | string;
  budgetBand: string; // "" | low | medium | high | full-ride
  field: string;
}

export interface ReadinessUniversity {
  name: string;
  tuitionIntl: number;
  livingCost: number;
  avgGpa: number; // admitted-cohort average, 4.0 scale — NOT a cutoff
  avgSat: number; // 0 = not used
  tests: string[]; // free-text requirement lines, e.g. "TOEFL 100+ / IELTS 7+"
  fields: string[];
  languages: string[];
  source: string;
  verifiedAt: string | Date | null;
  /** Recorded profile changes [{date}] — dates drive the re-check nudge. */
  changeLog?: { date: string }[];
  scholarshipCount: number;
  /** On-file intake deadlines [{intake, date, note}] — used by explorer mode. */
  deadlines?: { intake: string; date: string; note?: string }[];
}

export interface ReadinessApplication {
  program: string;
  degree: string;
  status: string; // shortlisted | researching | progress | submitted | decision
  deadline: string | Date | null;
}

export interface ReadinessContext {
  /** Vault document kinds the student already holds, e.g. ["essay","transcript"]. */
  docKinds: string[];
  /** Open (not done) task titles attached to this application. */
  openTasks: { title: string; due?: string | Date | null }[];
  now?: Date;
  /**
   * "application" (default) — readiness of a tracked application: deadline
   * runway, vault docs and task momentum all count.
   * "explorer" — pre-shortlist eligibility preview on a university page:
   * tracker-specific checks (deadline tracking, vault docs, tasks) are
   * replaced by informational on-file deadline facts. Deterministic in both
   * modes; the honesty contract is identical.
   */
  mode?: "application" | "explorer";
}

const DAY = 86400000;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === "object") return raw as T;
  try {
    const v = JSON.parse(String(raw || ""));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export function daysUntilDate(d: string | Date, now: Date): number {
  const t = new Date(d).getTime();
  return Math.ceil((t - now.getTime()) / DAY);
}

// ————————————————————————————— test parsing —————————————————————————————

const EXAM_ALIASES: Record<string, string> = {
  toefl: "TOEFL",
  ielts: "IELTS",
  det: "DET",
  duolingo: "DET",
  pte: "PTE",
  sat: "SAT",
  act: "ACT",
  gre: "GRE",
  gmat: "GMAT",
};

export interface ParsedAlt {
  exam: string; // canonical name
  min?: number; // minimum score when the text states one
}

export interface ParsedReqLine {
  kind: "optional" | "required" | "notrequired" | "manual";
  alts: ParsedAlt[]; // alternatives: any one satisfies the line
  raw: string;
}

/** Normalize "TOEFL 100+ / IELTS 7+" into {alts:[TOEFL@100, IELTS@7], kind}. */
export function parseTestLine(line: string): ParsedReqLine {
  const raw = line.trim();
  const lower = raw.toLowerCase();
  if (/no (sat|act|standardized)/.test(lower) || /not required/.test(lower)) {
    return { kind: "notrequired", alts: [], raw };
  }
  const optional = /\(optional\)|optional/.test(lower) && !/required/.test(lower);
  // "Admissions tests (MAT, TSA…)", "Interviews", "STEP / admissions assessments" — free text
  const hasKnownExam = Object.keys(EXAM_ALIASES).some((k) => new RegExp(`\\b${k}\\b`).test(lower));
  if (!hasKnownExam) return { kind: "manual", alts: [], raw };

  // Split alternatives on "/" — but keep "(…)" groups intact by tokenizing lightly:
  const parts = raw.split(/\s*\/\s*/).flatMap((p) => p.split(/\s+or\s+/i));
  const alts: ParsedAlt[] = [];
  for (const part of parts) {
    const pLower = part.toLowerCase();
    for (const [alias, canonical] of Object.entries(EXAM_ALIASES)) {
      const m = new RegExp(`\\b${alias}\\b[^\\d]*?(\\d+(?:\\.\\d+)?)`).exec(pLower);
      if (m) {
        alts.push({ exam: canonical, min: Number(m[1]) });
        break;
      }
      if (new RegExp(`\\b${alias}\\b`).test(pLower)) {
        alts.push({ exam: canonical });
        break;
      }
    }
  }
  return { kind: optional ? "optional" : "required", alts, raw };
}

function findScore(tests: { exam: string; score: number }[], exam: string) {
  const e = exam.toUpperCase();
  return tests.find((t) => t.exam && t.exam.toUpperCase() === e) ?? null;
}

// ————————————————————————————— the engine —————————————————————————————

export function computeReadiness(
  student: ReadinessStudent,
  uni: ReadinessUniversity,
  app: ReadinessApplication,
  ctx: ReadinessContext
): ReadinessResult {
  const now = ctx.now ?? new Date();
  const grades = parseJson<{ system?: string; value?: number; max?: number }>(student.grades, {});
  const tests = parseJson<{ exam: string; score: number }[]>(student.tests, []);
  const checks: ReadinessCheck[] = [];

  // — 1. Deadline —
  {
    if (ctx.mode === "explorer") {
      // Pre-shortlist preview: surface the on-file intake deadlines as facts.
      // Nothing here asks the student to "set" anything — there is no tracker.
      const onFile = (uni.deadlines ?? [])
        .map((d) => ({ ...d, at: new Date(d.date) }))
        .filter((d) => !isNaN(d.at.getTime()))
        .sort((a, b) => a.at.getTime() - b.at.getTime());
      const upcoming = onFile.filter((d) => d.at.getTime() >= now.getTime());
      if (upcoming.length === 0 && onFile.length === 0) {
        checks.push({
          id: "deadline",
          label: "Intake deadlines",
          status: "unknown",
          detail: "No intake deadlines are on file for this university.",
          actions: ["Check the official admissions page for current dates — treat it as the source of truth."],
        });
      } else if (upcoming.length === 0) {
        checks.push({
          id: "deadline",
          label: "Intake deadlines",
          status: "note",
          detail: `Every deadline on file has passed (latest was ${fmtDate(onFile[onFile.length - 1].date)}). The next intake's dates may not be published yet.`,
          actions: ["Verify the next intake on the official page before planning around this university."],
        });
      } else {
        const next = upcoming[0];
        const days = daysUntilDate(next.date, now);
        checks.push({
          id: "deadline",
          label: "Intake deadlines",
          status: "ok",
          detail: `Next on file: ${fmtDate(next.date)}${next.note ? ` (${next.note})` : ""}${next.intake ? ` — ${next.intake}` : ""}, ${days} day${days === 1 ? "" : "s"} away.${upcoming.length > 1 ? ` ${upcoming.length - 1} more date${upcoming.length - 1 === 1 ? "" : "s"} on file.` : ""}`,
          actions: [],
        });
      }
    } else if (!app.deadline) {
      checks.push({
        id: "deadline",
        label: "Application deadline",
        status: "unknown",
        detail: "No deadline is set on this tracker yet.",
        actions: ["Pick the matching intake deadline from this university's Atlas profile and set it — the radar can't watch what isn't dated."],
      });
    } else {
      const days = daysUntilDate(app.deadline, now);
      if (days < 0) {
        checks.push({
          id: "deadline",
          label: "Application deadline",
          status: "gap",
          detail: `The tracked deadline passed ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago.`,
          actions: ["Confirm the real deadline on the university site — if it truly passed, either retarget the next intake or close this tracker so the radar stops counting it."],
        });
      } else if (days <= 7) {
        checks.push({
          id: "deadline",
          label: "Application deadline",
          status: "gap",
          detail: days === 0 ? "The deadline is TODAY." : `Only ${days} day${days === 1 ? "" : "s"} remain.`,
          actions: ["Final checks now: essays, transcript upload, recommender reminders. Anything unfinished after the deadline is a submission that can't happen."],
        });
      } else {
        checks.push({
          id: "deadline",
          label: "Application deadline",
          status: "ok",
          detail: `Tracked for ${fmtDate(app.deadline)} — ${days} days of runway.`,
          actions: [],
        });
      }
    }
  }

  // — 2. Academic record (cohort context, never a cutoff) —
  {
    if (!grades || typeof grades.value !== "number" || !grades.system) {
      checks.push({
        id: "grades",
        label: "Academic record",
        status: "unknown",
        detail: "Your profile has no grades yet, so nothing can be compared.",
        actions: ["Add your grades (any of 8 systems) in Profile — they're converted to a common scale automatically."],
      });
    } else if (uni.avgGpa <= 0) {
      checks.push({
        id: "grades",
        label: "Academic record",
        status: "unknown",
        detail: "This university's profile has no admitted-cohort average on file.",
        actions: ["Treat the program page as the source of truth for academic expectations."],
      });
    } else {
      const mine = toUS4(grades.system, grades.value);
      const delta = mine - uni.avgGpa;
      if (delta >= -0.2) {
        checks.push({
          id: "grades",
          label: "Academic record",
          status: "ok",
          detail: `Your ${grades.system === "us4" ? mine.toFixed(2) + " GPA" : `${grades.value} (${grades.system}) ≈ ${mine.toFixed(2)} GPA`} sits at or above the typical admitted cohort's ${uni.avgGpa.toFixed(2)}.`,
          actions: [],
        });
      } else {
        checks.push({
          id: "grades",
          label: "Academic record",
          status: "note",
          detail: `Your ≈${mine.toFixed(2)} GPA equivalent is ${Math.abs(delta).toFixed(2)} below the typical admitted cohort's ${uni.avgGpa.toFixed(2)}. This is a cohort average, not a cutoff — admits below the average happen at every university on this list.`,
          actions: ["Let the rest of the file carry weight: essays, recommendations and evidence of initiative routinely outweigh half a GPA point."],
        });
      }
    }
  }

  // — 3. Standardized & language tests —
  {
    const reqLines = uni.tests.map(parseTestLine);
    const required = reqLines.filter((r) => r.kind === "required" && r.alts.length > 0);
    const optional = reqLines.filter((r) => r.kind === "optional" && r.alts.length > 0);
    const notRequired = reqLines.some((r) => r.kind === "notrequired");
    const manual = reqLines.filter((r) => r.kind === "manual");

    if (required.length === 0 && optional.length === 0 && manual.length === 0) {
      if (!notRequired && uni.tests.length === 0) {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "unknown",
          detail: "The Atlas has no test lines on file for this university.",
          actions: ["Check the program page — treat its list as authoritative."],
        });
      } else {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "ok",
          detail: notRequired ? "This university explicitly lists standardized tests as not required." : "No required tests on file.",
          actions: [],
        });
      }
    } else {
      const actions: string[] = [];
      const goodLines: string[] = [];
      const weakLines: string[] = [];
      const unknownLines: string[] = [];

      for (const line of required) {
        let satisfied = false;
        let stated = false;
        for (const alt of line.alts) {
          const score = findScore(tests, alt.exam);
          if (!score) continue;
          stated = true;
          if (alt.min === undefined || score.score >= alt.min) {
            satisfied = true;
            goodLines.push(`${alt.exam} ${score.score}${alt.min !== undefined ? ` (needs ${alt.min}+)` : ""} ✓`);
            break;
          }
        }
        if (satisfied) continue;
        if (stated) {
          const mine = line.alts.map((a) => findScore(tests, a.exam)).filter(Boolean);
          weakLines.push(`${line.raw} — your ${mine.map((s) => `${s!.exam} ${s!.score}`).join(", ")} is below the listed bar`);
        } else {
          unknownLines.push(line.raw);
        }
      }

      if (unknownLines.length > 0 && tests.length === 0) {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "unknown",
          detail: `Required on file: ${unknownLines.join("; ")}. You haven't added any test scores, so nothing can be checked.`,
          actions: ["Add scores you already have in Profile → Tests; book the missing exam and add it to your exam timeline."],
        });
      } else if (weakLines.length > 0) {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "gap",
          detail: `${goodLines.join(" · ")}${goodLines.length ? " — but " : ""}${weakLines.join("; ")}.`,
          actions: ["Retake or pick the alternative exam listed — these lines usually accept any one of the alternatives.", "Listed bars are what the profile records; verify the current official requirement before paying for a retake."],
        });
      } else if (goodLines.length > 0) {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "ok",
          detail: `${goodLines.join(" · ")} — recorded bars met or no minimum stated.`,
          actions: [],
        });
      } else {
        checks.push({
          id: "tests",
          label: "Tests & language proof",
          status: "gap",
          detail: `Required on file: ${unknownLines.join("; ")}. None of your recorded scores cover these.`,
          actions: ["Book the earliest possible test date and add it to your exam timeline so the radar can pace you."],
        });
      }
      if (optional.length > 0 && checks[checks.length - 1].status === "ok") {
        checks[checks.length - 1].detail += ` Optional here: ${optional.map((o) => o.raw).join(", ")} — a strong score can only help.`;
      }
      let manualCount = 0;
      for (const m of manual) {
        manualCount++;
        checks.push({
          id: manualCount === 1 ? "tests-manual" : `tests-manual-${manualCount}`,
          label: "Process requirements",
          status: "unknown",
          detail: `"${m.raw}" — this is a process step the Atlas can't score automatically.`,
          actions: ["Note it as a task in the Command Center so it can't be forgotten at deadline week."],
        });
      }
    }
  }

  // — 4. Budget reality —
  {
    const cost = uni.tuitionIntl + uni.livingCost;
    const BANDS: Record<string, { cap: number; label: string }> = {
      low: { cap: 12000, label: "under ~$12k/yr" },
      medium: { cap: 30000, label: "under ~$30k/yr" },
      high: { cap: 60000, label: "under ~$60k/yr" },
    };
    if (!student.budgetBand) {
      checks.push({
        id: "budget",
        label: "Budget reality",
        status: "unknown",
        detail: "No budget band on your profile — costs can't be checked against anything.",
        actions: ["Set your comfortable yearly budget in Profile → Budget (nothing is shared; only you see it)."],
      });
    } else if (student.budgetBand === "full-ride") {
      checks.push({
        id: "budget",
        label: "Budget reality",
        status: uni.scholarshipCount > 0 ? "note" : "gap",
        detail: uni.scholarshipCount > 0
          ? `This plan needs full funding — ${uni.scholarshipCount} scholarship${uni.scholarshipCount === 1 ? "" : "s"} in the Atlas are linked to ${uni.name}. The sticker price is ${fmtMoney(cost)}/yr.`
          : `This plan needs full funding, but no scholarships are linked to ${uni.name} in the Atlas yet. The sticker price is ${fmtMoney(cost)}/yr.`,
        actions: uni.scholarshipCount > 0
          ? ["Read each linked scholarship's eligibility rules before relying on it — and check the Atlas's country-wide list too."]
          : ["Search the Scholarships tab by country and field — funding rarely comes from the university alone."],
      });
    } else {
      const band = BANDS[student.budgetBand];
      if (!band) {
        checks.push({
          id: "budget",
          label: "Budget reality",
          status: "unknown",
          detail: `Budget band "${student.budgetBand}" isn't recognized.`,
          actions: ["Re-set your budget band in Profile."],
        });
      } else if (cost <= band.cap) {
        checks.push({
          id: "budget",
          label: "Budget reality",
          status: "ok",
          detail: `Estimated ${fmtMoney(cost)}/yr (tuition + living) fits your ${band.label} band.`,
          actions: [],
        });
      } else {
        const shortfall = cost - band.cap;
        checks.push({
          id: "budget",
          label: "Budget reality",
          status: uni.scholarshipCount > 0 ? "note" : "gap",
          detail: `Estimated ${fmtMoney(cost)}/yr exceeds your ${band.label} band by about ${fmtMoney(shortfall)}/yr.`,
          actions: uni.scholarshipCount > 0
            ? [`${uni.scholarshipCount} linked scholarship${uni.scholarshipCount === 1 ? "" : "s"} could close this gap — check eligibility before writing them off.`]
            : ["Either plan for the shortfall, or shortlist comparable options in the Atlas under your band — the Compare view makes the trade-off visible."],
        });
      }
    }
  }

  // — 5. Field fit (strengths, not exclusions) —
  if (student.field.trim()) {
    const f = student.field.trim().toLowerCase();
    const match = uni.fields.find((x) => x.toLowerCase().includes(f) || f.includes(x.toLowerCase()));
    if (match) {
      checks.push({
        id: "field",
        label: "Field fit",
        status: "ok",
        detail: `"${student.field}" matches a listed strength: ${match}.`,
        actions: [],
      });
    } else {
      checks.push({
        id: "field",
        label: "Field fit",
        status: "note",
        detail: `"${student.field}" isn't among ${uni.name}'s listed strengths (${uni.fields.slice(0, 3).join(", ")}${uni.fields.length > 3 ? "…" : ""}). Strengths are not exclusions.`,
        actions: ["Confirm the exact program exists in their catalog — apply to the program, not the brand."],
      });
    }
  }

  // — 6. Document readiness (only once the work has started) —
  if (["progress", "submitted", "decision"].includes(app.status)) {
    const kinds = new Set(ctx.docKinds);
    const missingTranscript = !kinds.has("transcript");
    const missingEssay = !kinds.has("essay");
    if (missingTranscript) {
      checks.push({
        id: "docs-transcript",
        label: "Document vault",
        status: "gap",
        detail: "No transcript in your vault yet — every application past 'researching' eventually asks for one.",
        actions: ["Add a transcript scan or record to the vault; it's encrypted at rest and reusable across applications."],
      });
    }
    if (missingEssay && app.status === "progress") {
      checks.push({
        id: "docs-essay",
        label: "Document vault",
        status: "note",
        detail: "No essay draft in the vault yet.",
        actions: ["Start one — the AI Counselor coaches structure and clarity; it will never write it for you."],
      });
    }
    if (!missingTranscript && !missingEssay) {
      checks.push({
        id: "docs",
        label: "Document vault",
        status: "ok",
        detail: "Transcript and essay draft present in the vault.",
        actions: [],
      });
    }
  }

  // — 7. Working the plan (tasks) —
  {
    const open = ctx.openTasks.length;
    if (["shortlisted", "researching"].includes(app.status) && open === 0) {
      checks.push({
        id: "tasks",
        label: "Working the plan",
        status: "note",
        detail: "No tasks attached yet — momentum needs steps, not intentions.",
        actions: ["Add 2–3 concrete tasks (request transcript, book test, draft outline) in the Command Center."],
      });
    } else if (open > 0) {
      const soonest = ctx.openTasks
        .filter((t) => t.due)
        .sort((a, b) => new Date(a.due!).getTime() - new Date(b.due!).getTime())[0];
      checks.push({
        id: "tasks",
        label: "Working the plan",
        status: "ok",
        detail: `${open} open task${open === 1 ? "" : "s"}${soonest?.due ? ` — soonest due ${fmtDate(soonest.due)}` : ""}.`,
        actions: [],
      });
    }
  }

  const counts = { ok: 0, note: 0, gap: 0, unknown: 0 };
  for (const c of checks) counts[c.status]++;

  const verifiedAt = uni.verifiedAt ? new Date(uni.verifiedAt) : null;
  const staleDays = verifiedAt ? Math.floor((now.getTime() - verifiedAt.getTime()) / DAY) : null;
  const stale = staleDays !== null && staleDays > 365;

  const changeDates = (uni.changeLog ?? []).map((c) => new Date(c.date)).filter((d) => !isNaN(d.getTime()));
  const latestChange = changeDates.length ? new Date(Math.max(...changeDates.map((d) => d.getTime()))) : null;
  const changedDays = latestChange ? Math.floor((now.getTime() - latestChange.getTime()) / DAY) : null;

  const verdict = buildVerdict(counts, app.status, stale);

  return {
    checks,
    counts,
    verdict,
    provenance: {
      source: uni.source || "Open data (Wikidata · univ.cc)",
      verifiedAt: verifiedAt ? verifiedAt.toISOString() : null,
      stale,
      staleDays,
      changedAt: latestChange ? latestChange.toISOString().slice(0, 10) : null,
      changedDays,
    },
  };
}

function buildVerdict(counts: { ok: number; note: number; gap: number; unknown: number }, status: string, stale: boolean): string {
  const parts: string[] = [];
  if (counts.gap > 0) parts.push(`${counts.gap} gap${counts.gap === 1 ? "" : "s"} to close`);
  if (counts.unknown > 0) parts.push(`${counts.unknown} unknown${counts.unknown === 1 ? "" : "s"} to resolve`);
  if (counts.note > 0) parts.push(`${counts.note} note${counts.note === 1 ? "" : "s"} worth reading`);
  if (status === "exploring") {
    // Pre-shortlist preview: no tracker exists, so the standard
    // momentum/deadline language would be wrong. Keep the honest map.
    const base = parts.length > 0
      ? `${parts.join(" · ")} — based on what's on file for this university and your profile.`
      : "Everything on file checks out against your profile.";
    return `${base} This is a pre-shortlist check, not a prediction — shortlist the university to track the full readiness picture.`;
  }
  if (["submitted", "decision"].includes(status)) {
    return `Submitted and tracked. ${counts.gap > 0 ? `${counts.gap} item${counts.gap === 1 ? "" : "s"} still deserve attention — deadlines don't stop at submission.` : "Nothing outstanding on this file."}${stale ? " The university's data is over a year old — re-verify anything decision-critical." : ""}`;
  }
  if (parts.length === 0) return "Everything on file checks out — keep the momentum, and verify the final details on the official site before submitting.";
  return `${parts.join(" · ")}. None of this is a prediction — it's a map of what you can still control.`;
}

function fmtDate(d: string | Date): string {
  const date = new Date(d);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtMoney(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

/** Compact summary used by the dashboard radar and list views. */
export function summarizeReadiness(r: ReadinessResult) {
  return {
    counts: r.counts,
    verdict: r.verdict,
    provenance: r.provenance,
    topActions: r.checks
      .filter((c) => c.status === "gap" || c.status === "unknown")
      .flatMap((c) => c.actions.slice(0, 1))
      .slice(0, 2),
  };
}
