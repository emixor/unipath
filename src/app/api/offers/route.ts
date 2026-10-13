import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { FX_TO_USD } from "@/lib/fx";
import { readBody, dateOr400 } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Decision desk — offers of admission with honest cost math.
 * All comparisons normalize to USD via a clearly-labeled static FX table
 * (self-hosters can adjust). No hidden conversions. The same table drives
 * the client-side home-currency display, so a rate can never disagree
 * with itself between server math and what the student sees.
 */
const toUSD = (v: number, c: string) => Math.round(v * (FX_TO_USD[c] ?? 1));

/** Calendar-day number (UTC year+month+day) — deadline clashes are measured in
 * whole days, never in milliseconds, so a 23:59 vs 00:01 pair two days apart
 * can't read as "the same day". */
const dayNum = (iso: string | Date) => {
  const d = new Date(iso);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
};

type ConflictKind = "decision-clash" | "conditional-aid" | "no-deadline";
type Conflict = { kind: ConflictKind; offerIds: string[]; detail: string };

async function me(req: NextRequest) { return currentUserFromRequest(req); }

const UNI_SELECT = { id: true, name: true, country: true, city: true, slug: true } as const;

const serialize = (o: any) => {
  const grossYear1USD = toUSD((o.tuition ?? 0) + (o.living ?? 0), o.currency);
  const schUSD = toUSD(o.scholarshipAmount ?? 0, o.currency);
  const netYear1USD = Math.max(0, grossYear1USD - schUSD);
  // 4-year projection: renewable scholarships apply each year; one-time only year 1.
  const fourYearSchUSD = o.scholarshipRenewable ? schUSD * 4 : schUSD;
  const netFourYearUSD = Math.max(0, grossYear1USD * 4 - fourYearSchUSD);
  // Visa "seasoned funds" heuristic used elsewhere in the app: year-1 net + 10%.
  const visaFundsUSD = Math.round(netYear1USD * 1.1);
  // Funding-scenario gaps (Task 21-f): straight subtraction on purpose — a
  // full-ride can leave a negative gap, and hiding that would lie to the
  // student. netYear1USD stays the clamped "as offered" number.
  const aidUSD = schUSD;
  const gapYear1USD = grossYear1USD - aidUSD;
  const gapNoAidYear1USD = grossYear1USD;
  const gapIfConditionalFailsUSD = o.conditional ? grossYear1USD : gapYear1USD;
  const aidConditional = !!o.conditional && (o.scholarshipAmount ?? 0) > 0;
  const aidRenewable = !!o.scholarshipRenewable;
  return {
    id: o.id, universityId: o.universityId, university: o.university ?? null,
    program: o.program, degree: o.degree, intake: o.intake,
    tuition: o.tuition, living: o.living, currency: o.currency,
    scholarshipName: o.scholarshipName, scholarshipAmount: o.scholarshipAmount,
    scholarshipRenewable: o.scholarshipRenewable, conditional: o.conditional,
    decision: o.decision, decideBy: o.decideBy, notes: o.notes,
    computed: {
      grossYear1USD, netYear1USD, netFourYearUSD, visaFundsUSD,
      aidUSD, gapYear1USD, gapNoAidYear1USD, gapIfConditionalFailsUSD,
      aidConditional, aidRenewable,
    },
    createdAt: o.createdAt, updatedAt: o.updatedAt,
  };
};

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const offers = await db.offer.findMany({
    where: { userId: user.id },
    include: { university: { select: UNI_SELECT } },
    orderBy: { createdAt: "asc" },
  });
  const list = offers.map(serialize);
  // Honest superlatives — no weighted "score", just labeled extremes.
  const cheapest = list.length ? list.reduce((a, b) => (b.computed.netFourYearUSD < a.computed.netFourYearUSD ? b : a)) : null;
  const withMoney = list.filter((o) => o.scholarshipAmount > 0);
  const richest = withMoney.length
    ? withMoney.reduce((a, b) => (toUSD(b.scholarshipAmount, b.currency) > toUSD(a.scholarshipAmount, a.currency) ? b : a))
    : null;
  const nextDecision = list
    .filter((o) => o.decision === "pending" && o.decideBy)
    .sort((a, b) => +new Date(a.decideBy!) - +new Date(b.decideBy!))[0] ?? null;

  // Conflicts (Task 21-f) — deterministic: pairs are visited i<j over the
  // createdAt-ordered list with a seen-set guard (each pair at most once),
  // per-offer flags in list order, then a stable severity sort and a cap.
  // Same desk in, same conflicts out — no shuffling between loads.
  const conflicts: Conflict[] = [];
  const datedPending = list.filter((o) => o.decision === "pending" && o.decideBy);
  const seenPair = new Set<string>();
  for (let i = 0; i < datedPending.length; i++) {
    for (let j = i + 1; j < datedPending.length; j++) {
      const a = datedPending[i], b = datedPending[j];
      const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (seenPair.has(pairKey)) continue;
      seenPair.add(pairKey);
      if (Math.abs(dayNum(a.decideBy!) - dayNum(b.decideBy!)) <= 5) {
        conflicts.push({ kind: "decision-clash", offerIds: [a.id, b.id], detail: "Two decisions land within 5 days — asking one office for a short extension is normal and safe." });
      }
    }
  }
  for (const o of list) {
    if (o.computed.aidConditional) {
      conflicts.push({ kind: "conditional-aid", offerIds: [o.id], detail: "Conditional scholarship — the money is not yours until the condition is met and the renewal terms are clear." });
    }
    if (o.decision === "pending" && !o.decideBy) {
      conflicts.push({ kind: "no-deadline", offerIds: [o.id], detail: "No decision deadline recorded — add one so nothing sneaks up on you." });
    }
  }
  const severity: Record<ConflictKind, number> = { "decision-clash": 0, "conditional-aid": 1, "no-deadline": 2 };
  conflicts.sort((x, y) => severity[x.kind] - severity[y.kind]);
  const cappedConflicts = conflicts.slice(0, 6);

  return Response.json({
    offers: list,
    summary: { cheapestId: cheapest?.id ?? null, richestId: richest?.id ?? null, nextDecisionId: nextDecision?.id ?? null, conflicts: cappedConflicts },
    fx: FX_TO_USD,
    homeCurrency: user.homeCurrency || "",
  });
}

/** PUT: set the desk's display currency ("" = show USD as computed). */
export async function PUT(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "offers", 60);
  if (limited) return limited;
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const cur = typeof b.homeCurrency === "string" ? b.homeCurrency.toUpperCase() : "";
  if (cur && !(cur in FX_TO_USD)) {
    return Response.json({ error: `Unsupported currency — published table covers: ${Object.keys(FX_TO_USD).join(", ")}` }, { status: 400 });
  }
  await db.user.update({ where: { id: user.id }, data: { homeCurrency: cur } });
  return Response.json({ homeCurrency: cur });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "offers", 60);
  if (limited) return limited;
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.universityId) return Response.json({ error: "Pick a university" }, { status: 400 });
  if (!b.program?.trim()) return Response.json({ error: "Offer needs a program name" }, { status: 400 });
  const uni = await db.university.findUnique({ where: { id: b.universityId } });
  if (!uni) return Response.json({ error: "University not found" }, { status: 400 });
  let decideBy: Date | null = null;
  const badDate = dateOr400(b.decideBy, (d) => { decideBy = d; });
  if (badDate) return badDate;
  const offer = await db.offer.create({
    data: {
      userId: user.id, universityId: b.universityId, program: b.program.trim(),
      degree: b.degree ?? "bachelor", intake: b.intake ?? "Fall 2027",
      tuition: Number(b.tuition) || 0, living: Number(b.living) || 0,
      currency: b.currency ?? "USD", scholarshipName: b.scholarshipName ?? "",
      scholarshipAmount: Number(b.scholarshipAmount) || 0,
      scholarshipRenewable: b.scholarshipRenewable ?? true,
      conditional: b.conditional ?? false,
      decideBy,
      notes: b.notes ?? "",
    },
    include: { university: { select: UNI_SELECT } },
  });
  await db.notification.create({
    data: {
      userId: user.id, kind: "offer", title: "Offer added to your decision desk",
      body: `${uni.name} — ${offer.program}. Compare net costs before you say yes.`, ref: "/offers",
    },
  });
  return Response.json({ offer: serialize(offer) }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "offers", 60);
  if (limited) return limited;
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.id) return Response.json({ error: "Missing offer id" }, { status: 400 });
  const existing = await db.offer.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  for (const k of ["program", "degree", "intake", "currency", "scholarshipName", "decision", "notes"]) {
    if (b[k] !== undefined) data[k] = b[k];
  }
  for (const k of ["tuition", "living", "scholarshipAmount"]) {
    if (b[k] !== undefined) data[k] = Number(b[k]) || 0;
  }
  for (const k of ["scholarshipRenewable", "conditional"]) {
    if (b[k] !== undefined) data[k] = !!b[k];
  }
  if (b.decideBy !== undefined) { const bad = dateOr400(b.decideBy, (d) => { data.decideBy = d; }); if (bad) return bad; }
  const offer = await db.offer.update({
    where: { id: b.id }, data,
    include: { university: { select: UNI_SELECT } },
  });
  return Response.json({ offer: serialize(offer) });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "offers", 60);
  if (limited) return limited;
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.id) return Response.json({ error: "Missing offer id" }, { status: 400 });
  const existing = await db.offer.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.offer.delete({ where: { id: b.id } });
  return Response.json({ ok: true });
}
