import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";

export const runtime = "nodejs";

/** Document vault: content stored base64-encoded at rest (SQLite-level). */
const enc = (s: string) => Buffer.from(s, "utf8").toString("base64");
const dec = (s: string) => { try { return Buffer.from(s, "base64").toString("utf8"); } catch { return s; } };

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const docs = await db.vaultDoc.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  return Response.json({
    docs: docs.map((d) => ({
      id: d.id, name: d.name, kind: d.kind, content: dec(d.content),
      versions: d.versions.length, updatedAt: d.updatedAt,
    })),
  });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (!b.name?.trim()) return Response.json({ error: "Document needs a name" }, { status: 400 });
  const doc = await db.vaultDoc.create({
    data: { userId: user.id, name: b.name.trim(), kind: b.kind ?? "other", content: enc(b.content ?? "") },
  });
  return Response.json({ doc: { id: doc.id, name: doc.name, kind: doc.kind, content: b.content ?? "", versions: 0, updatedAt: doc.updatedAt } });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const existing = await db.vaultDoc.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  if (b.name !== undefined) data.name = b.name;
  if (b.kind !== undefined) data.kind = b.kind;
  if (b.content !== undefined && b.content !== dec(existing.content)) {
    const versions = JSON.parse(existing.versions || "[]");
    versions.push({ content: existing.content, savedAt: new Date().toISOString() });
    data.versions = JSON.stringify(versions.slice(-9));
    data.content = enc(b.content);
  }
  const doc = await db.vaultDoc.update({ where: { id: b.id }, data });
  return Response.json({ doc: { id: doc.id, name: doc.name, kind: doc.kind, content: dec(doc.content), versions: doc.versions.length, updatedAt: doc.updatedAt } });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const existing = await db.vaultDoc.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.vaultDoc.delete({ where: { id: b.id } });
  return Response.json({ ok: true });
}
