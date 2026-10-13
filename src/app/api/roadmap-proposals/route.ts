import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, notify } from "@/lib/server-utils";
import { planTemplate, nextQuarterKeys } from "@/lib/plan-templates";
import { readBody } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Counselor → student roadmap plans. The desk loop for the Roadmap:
 * a counselor proposes a structured quarter plan from the template catalog;
 * the student accepts (imports as OPEN items they own) or declines. Nothing
 * ever writes into the student's roadmap without their explicit accept —
 * same ownership rule as task handoff (counselors author, students run).
 */
const isCounselor = (role: string) => role === "counselor" || role === "admin";

// Tags the roadmap UI knows how to tint — anything else falls back to "prep".
const PLAN_TAGS = ["tests", "list", "essays", "apps", "money", "recs", "docs", "decisions", "visa", "move", "prep"];

/** Validate a counselor-customized plan payload (title + quarters). Returns
 *  null when the shape is unusable — customization can bend a template, never
 *  break it. */
function sanitizePayload(raw: any): { label: string; items: { label: string; tag: string }[] }[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 6) return null;
  let total = 0;
  const out: { label: string; items: { label: string; tag: string }[] }[] = [];
  for (const q of raw) {
    if (!q || typeof q.label !== "string" || !q.label.trim() || !Array.isArray(q.items)) return null;
    const items: { label: string; tag: string }[] = [];
    for (const it of q.items) {
      if (!it || typeof it.label !== "string" || !it.label.trim()) return null;
      items.push({ label: it.label.trim().slice(0, 200), tag: PLAN_TAGS.includes(it.tag) ? it.tag : "prep" });
    }
    if (items.length === 0 || items.length > 30) return null;
    total += items.length;
    out.push({ label: q.label.trim().slice(0, 80), items });
  }
  if (total === 0 || total > 120) return null;
  return out;
}

const serialize = (p: any) => ({
  id: p.id,
  templateId: p.templateId,
  title: p.title,
  message: p.message,
  payload: parse<{ q: string; label: string; items: { label: string; tag: string }[] }[]>(p.payload, []),
  status: p.status,
  createdAt: p.createdAt,
  respondedAt: p.respondedAt,
  counselor: p.counselor ? { id: p.counselor.id, name: p.counselor.name, avatarHue: p.counselor.avatarHue } : undefined,
  student: p.student ? { id: p.student.id, name: p.student.name, avatarHue: p.student.avatarHue } : undefined,
});

/** GET: student → plans proposed to me; counselor + ?studentId= → plans I sent;
 *  counselor + ?presets=1 → my saved plan presets. */
export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const url = new URL(req.url);
  const studentId = url.searchParams.get("studentId");

  if (url.searchParams.get("presets")) {
    if (!isCounselor(user.role)) return Response.json({ error: "Forbidden" }, { status: 403 });
    const presets = await db.planPreset.findMany({
      where: { counselorId: user.id },
      orderBy: { updatedAt: "desc" },
      take: 12,
    });
    return Response.json({
      presets: presets.map((p) => ({
        id: p.id, title: p.title, templateId: p.templateId,
        payload: parse<{ label: string; items: { label: string; tag: string }[] }[]>(p.payload, []),
        steps: parse<{ label: string; items: { label: string; tag: string }[] }[]>(p.payload, []).reduce((n, q) => n + q.items.length, 0),
        quarters: parse<any[]>(p.payload, []).length,
        updatedAt: p.updatedAt,
      })),
    });
  }

  if (studentId) {
    if (!isCounselor(user.role)) return Response.json({ error: "Forbidden" }, { status: 403 });
    const link = await db.rosterLink.findUnique({
      where: { counselorId_studentId: { counselorId: user.id, studentId } },
    });
    if (!link) return Response.json({ error: "That student is not on your desk" }, { status: 403 });
    const plans = await db.roadmapProposal.findMany({
      where: { counselorId: user.id, studentId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return Response.json({ plans: plans.map(serialize) });
  }

  const plans = await db.roadmapProposal.findMany({
    where: { studentId: user.id },
    include: { counselor: { select: { id: true, name: true, avatarHue: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return Response.json({ plans: plans.map(serialize) });
}

/** POST (counselor): propose a template plan to a student on the desk. */
export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roadmap-proposals", 30);
  if (limited) return limited;
  if (!isCounselor(user.role)) return Response.json({ error: "Only counselor accounts can propose plans" }, { status: 403 });
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  // Save the current (customized) plan as the counselor's personal preset.
  // Presets are private to their author — the same rule as session notes.
  if (b.action === "save-preset") {
    const payload = sanitizePayload(b.payload);
    const title = typeof b.title === "string" ? b.title.trim().slice(0, 120) : "";
    if (!payload || !title) return Response.json({ error: "A preset needs a title and at least one usable step" }, { status: 400 });
    const count = await db.planPreset.count({ where: { counselorId: user.id } });
    if (count >= 12) return Response.json({ error: "You already have 12 presets — remove one before saving another." }, { status: 409 });
    const preset = await db.planPreset.create({
      data: { counselorId: user.id, title, templateId: typeof b.templateId === "string" ? b.templateId : "", payload: JSON.stringify(payload) },
    });
    return Response.json({ preset: { id: preset.id, title: preset.title, quarters: payload.length, steps: payload.reduce((n, q) => n + q.items.length, 0) } }, { status: 201 });
  }

  const tpl = planTemplate(b.templateId);
  if (!tpl) return Response.json({ error: "Unknown template — pick one from the catalog" }, { status: 400 });
  if (!b.studentId) return Response.json({ error: "Missing studentId" }, { status: 400 });

  const student = await db.user.findUnique({ where: { id: b.studentId } });
  if (!student) return Response.json({ error: "Student not found" }, { status: 400 });

  // The desk link is the permission — same rule as notes and tasks.
  await db.rosterLink.upsert({
    where: { counselorId_studentId: { counselorId: user.id, studentId: b.studentId } },
    create: { counselorId: user.id, studentId: b.studentId },
    update: {},
  });

  // Anti-spam guard, stated honestly: two pending plans is the ceiling.
  const pending = await db.roadmapProposal.count({ where: { studentId: b.studentId, status: "pending" } });
  if (pending >= 2) {
    return Response.json(
      { error: `${student.name} already has 2 plans waiting for a decision. Wait for an answer first.` },
      { status: 409 },
    );
  }

  // Customized plans travel with the proposal: a counselor may edit the title
  // and any step before sharing. Whatever arrives validated is what the
  // student sees — the catalog is a starting point, not a cage.
  const customPayload = sanitizePayload(b.payload);
  const customTitle = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, 120) : "";
  const payload = customPayload ?? tpl.quarters.map((q) => ({ q: q.q, label: q.label, items: q.items.map(({ label, tag }) => ({ label, tag })) }));
  const title = customTitle || tpl.name;
  const proposal = await db.roadmapProposal.create({
    data: {
      counselorId: user.id, studentId: b.studentId,
      templateId: tpl.id, title,
      message: typeof b.message === "string" ? b.message.trim().slice(0, 500) : "",
      payload: JSON.stringify(payload),
    },
    include: { counselor: { select: { id: true, name: true, avatarHue: true } }, student: { select: { id: true, name: true, avatarHue: true } } },
  });
  await notify(
    b.studentId, "plan",
    `${user.name} shared a plan: ${title}`,
    "It's waiting on your Roadmap — read the steps, then add it to your road or pass. Your roadmap only changes if you accept.",
    "roadmap",
  );
  return Response.json({ plan: serialize(proposal) }, { status: 201 });
}

/** PATCH (student): accept (imports as open items) or decline. */
export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roadmap-proposals", 30);
  if (limited) return limited;
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.id || !["accept", "decline"].includes(b.action)) {
    return Response.json({ error: "Needs id and action: accept | decline" }, { status: 400 });
  }
  const proposal = await db.roadmapProposal.findUnique({ where: { id: b.id } });
  if (!proposal || proposal.studentId !== user.id) return Response.json({ error: "Plan not found" }, { status: 404 });
  if (proposal.status !== "pending") return Response.json({ error: `That plan was already ${proposal.status}` }, { status: 409 });

  if (b.action === "decline") {
    const updated = await db.roadmapProposal.update({
      where: { id: proposal.id }, data: { status: "declined", respondedAt: new Date() },
      include: { counselor: { select: { id: true, name: true, avatarHue: true } }, student: { select: { id: true, name: true, avatarHue: true } } },
    });
    await notify(proposal.counselorId, "plan", `${user.name} passed on “${proposal.title}”`, "No reason needed — they own the road. You can propose a different plan anytime.", "roster");
    return Response.json({ plan: serialize(updated) });
  }

  // ACCEPT — merge into the student's roadmap as fresh open items. The stored
  // payload is self-contained (counselor may have customized it), so quarter
  // keys come from ITS length, not the catalog template. templateId is
  // provenance only.
  const incoming = parse<{ q: string; label: string; items: { label: string; tag: string }[] }[]>(proposal.payload, []);
  if (incoming.length === 0) return Response.json({ error: "This plan has no steps left in it" }, { status: 410 });
  const keys = nextQuarterKeys(Math.max(1, incoming.length));

  const existing = await db.roadmap.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  const quarters = existing ? parse<any[]>(existing.quarters, []) : [];
  const stamp = Date.now();
  incoming.forEach((tq, i) => {
    const qKey = keys[i] ?? `plan-${stamp}-${i}`;
    const freshItems = (tq.items ?? []).map((it, j) => ({
      id: `p${stamp}${i}${j}`, label: it.label, done: false, tag: it.tag || "prep",
    }));
    const match = quarters.find((q: any) => q.q === qKey);
    if (match) {
      match.items = [...(match.items ?? []), ...freshItems];
    } else {
      quarters.push({ q: qKey, label: tq.label, items: freshItems });
    }
  });
  quarters.sort((a: any, b: any) => a.q.localeCompare(b.q));

  const roadmap = existing
    ? await db.roadmap.update({ where: { id: existing.id }, data: { quarters: JSON.stringify(quarters) } })
    : await db.roadmap.create({ data: { userId: user.id, title: "My road", goal: "", quarters: JSON.stringify(quarters) } });

  const updated = await db.roadmapProposal.update({
    where: { id: proposal.id }, data: { status: "accepted", respondedAt: new Date() },
    include: { counselor: { select: { id: true, name: true, avatarHue: true } }, student: { select: { id: true, name: true, avatarHue: true } } },
  });
  const added = incoming.reduce((n, q) => n + (q.items?.length ?? 0), 0);
  await notify(proposal.counselorId, "plan", `${user.name} added your “${proposal.title}” plan`, `${added} milestone${added === 1 ? "" : "s"} imported into their roadmap as open items.`, "roster");
  return Response.json({ plan: serialize(updated), roadmapId: roadmap.id, added });
}

/** DELETE (counselor): retract a pending proposal. */
export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "roadmap-proposals", 30);
  if (limited) return limited;
  const _body = await readBody(req, 64000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  if (b.presetId) {
    const preset = await db.planPreset.findUnique({ where: { id: b.presetId } });
    if (!preset || preset.counselorId !== user.id) return Response.json({ error: "Preset not found" }, { status: 404 });
    await db.planPreset.delete({ where: { id: preset.id } });
    return Response.json({ ok: true });
  }

  const proposal = await db.roadmapProposal.findUnique({ where: { id: b.id } });
  if (!proposal || proposal.counselorId !== user.id) return Response.json({ error: "Plan not found or not yours" }, { status: 404 });
  if (proposal.status !== "pending") return Response.json({ error: "Only pending plans can be retracted" }, { status: 409 });
  await db.roadmapProposal.delete({ where: { id: proposal.id } });
  return Response.json({ ok: true });
}
