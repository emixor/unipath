import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";

export const runtime = "nodejs";

/**
 * Draft review handoff — the human loop the AI coach can't replace.
 *
 * A student shares a vault draft (read-only) with the counselor on their desk,
 * plus a note about where to look. The counselor answers with a structured
 * review: what works, what to revise, one honest sentence. The document stays
 * the student's property — counselors can read the shared text, never edit the
 * vault. Every round is kept, so "round 3" reads like a conversation.
 */

const dec = (s: string) => { try { return Buffer.from(s, "base64").toString("utf8"); } catch { return s; } };

async function me(req: NextRequest) { return currentUserFromRequest(req); }

const serialize = (r: any, withText: boolean) => ({
  id: r.id,
  docId: r.docId,
  docName: r.doc?.name ?? "",
  docWords: withText && r.doc?.content ? dec(r.doc.content).trim().split(/\s+/).filter(Boolean).length : undefined,
  content: withText && r.doc ? dec(r.doc.content) : undefined,
  student: r.student ? { id: r.student.id, name: r.student.name, avatarHue: r.student.avatarHue } : undefined,
  counselor: r.counselor ? { id: r.counselor.id, name: r.counselor.name, avatarHue: r.counselor.avatarHue } : undefined,
  requestNote: r.requestNote,
  status: r.status,
  strengths: r.strengths,
  consider: r.consider,
  verdict: r.verdict,
  reviewedAt: r.reviewedAt,
  createdAt: r.createdAt,
});

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const url = new URL(req.url);
  const docId = url.searchParams.get("docId");
  const studentId = url.searchParams.get("studentId");

  /* Counselor reading a student's review rounds — roster link required, and
     the shared text is included only for the linked counselor. */
  if (studentId) {
    const link = await db.rosterLink.findUnique({
      where: { counselorId_studentId: { counselorId: user.id, studentId } },
    });
    if (!link) return Response.json({ error: "That student is not on your desk" }, { status: 403 });
    const rounds = await db.docReview.findMany({
      where: { studentId, counselorId: user.id, ...(docId ? { docId } : {}) },
      include: {
        doc: { select: { id: true, name: true, content: true } },
        student: { select: { id: true, name: true, avatarHue: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return Response.json({ rounds: rounds.map((r) => serialize(r, true)) });
  }

  /* Student reading the history on one of their docs (or everything). */
  const rounds = await db.docReview.findMany({
    where: { studentId: user.id, ...(docId ? { docId } : {}) },
    include: {
      counselor: { select: { id: true, name: true, avatarHue: true } },
      doc: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 40,
  });

  // Who reviews my drafts? The first counselor with me on their desk, if any.
  let counselor: { id: string; name: string } | null = null;
  const link = await db.rosterLink.findFirst({
    where: { studentId: user.id },
    include: { counselor: { select: { id: true, name: true } } },
  });
  counselor = link ? { id: link.counselor.id, name: link.counselor.name } : null;

  return Response.json({ rounds: rounds.map((r) => serialize(r, false)), counselor });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (!b.docId) return Response.json({ error: "Missing document" }, { status: 400 });

  const doc = await db.vaultDoc.findUnique({ where: { id: String(b.docId) } });
  if (!doc || doc.userId !== user.id) return Response.json({ error: "Document not found in your vault" }, { status: 404 });

  const link = await db.rosterLink.findFirst({
    where: { studentId: user.id },
    include: { counselor: { select: { id: true, name: true } } },
  });
  if (!link) {
    return Response.json(
      { error: "You don't have a counselor on your desk yet. When a counselor adds you, their name appears here and sharing unlocks." },
      { status: 400 },
    );
  }

  const open = await db.docReview.findFirst({ where: { docId: doc.id, counselorId: link.counselorId, status: "requested" } });
  if (open) return Response.json({ error: `This draft is already with ${link.counselor.name} — one open round per document.` }, { status: 409 });

  const text = dec(doc.content);
  if (text.trim().length < 80) {
    return Response.json({ error: "This draft is still nearly empty — write a few paragraphs before sharing it." }, { status: 400 });
  }

  const round = await db.docReview.create({
    data: {
      docId: doc.id, studentId: user.id, counselorId: link.counselorId,
      requestNote: String(b.requestNote ?? "").slice(0, 600),
    },
  });
  await db.notification.create({
    data: {
      userId: link.counselorId, kind: "review",
      title: `${user.name} shared a draft for review`,
      body: `“${doc.name}”${b.requestNote ? ` — ${String(b.requestNote).slice(0, 120)}` : ""}. Find it on your desk.`,
      ref: "roster",
    },
  });
  return Response.json({ round: serialize({ ...round, doc: { name: doc.name } }, false), counselor: link.counselor }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (!b.id) return Response.json({ error: "Missing review id" }, { status: 400 });

  const round = await db.docReview.findUnique({ where: { id: String(b.id) }, include: { doc: true } });
  if (!round) return Response.json({ error: "Review round not found" }, { status: 404 });
  if (round.counselorId !== user.id) return Response.json({ error: "This round was addressed to another counselor" }, { status: 403 });

  const strengths = String(b.strengths ?? "").trim().slice(0, 2000);
  const consider = String(b.consider ?? "").trim().slice(0, 2000);
  const verdict = String(b.verdict ?? "").trim().slice(0, 400);
  if (!strengths && !consider && !verdict) {
    return Response.json({ error: "Write something the student can act on — even one honest line." }, { status: 400 });
  }

  const updated = await db.docReview.update({
    where: { id: round.id },
    data: { strengths, consider, verdict, status: "reviewed", reviewedAt: new Date() },
  });
  await db.notification.create({
    data: {
      userId: round.studentId, kind: "review",
      title: `${user.name} reviewed “${round.doc.name}”`,
      body: "Strengths, revisions and one honest sentence — open your vault to read it.",
      ref: "documents",
    },
  });
  return Response.json({ round: serialize(updated, false) });
}
