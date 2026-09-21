import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";

export const runtime = "nodejs";

/** Document vault: content stored base64-encoded at rest (SQLite-level). */
const enc = (s: string) => Buffer.from(s, "utf8").toString("base64");
const dec = (s: string) => { try { return Buffer.from(s, "base64").toString("utf8"); } catch { return s; } };

type StoredVersion = { content: string; savedAt: string; label?: string };
const parseVersions = (raw: string | null | null | undefined): StoredVersion[] => {
  try { const a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
};
const countVersions = (raw: string | null | undefined) => parseVersions(raw).length;
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id");

  // ?id= → document + full version history (decoded, newest last)
  if (id) {
    const doc = await db.vaultDoc.findUnique({ where: { id } });
    if (!doc || doc.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
    const versions = parseVersions(doc.versions).map((v) => ({
      content: dec(v.content ?? ""), savedAt: v.savedAt, words: words(dec(v.content ?? "")),
    }));
    return Response.json({
      doc: { id: doc.id, name: doc.name, kind: doc.kind, content: dec(doc.content), updatedAt: doc.updatedAt },
      versions,
    });
  }

  const docs = await db.vaultDoc.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  return Response.json({
    docs: docs.map((d) => ({
      id: d.id, name: d.name, kind: d.kind, content: dec(d.content),
      versions: countVersions(d.versions), updatedAt: d.updatedAt,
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
  if (!b.id) return Response.json({ error: "Missing document id" }, { status: 400 });
  const existing = await db.vaultDoc.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });

  const data: any = {};
  if (b.name !== undefined) data.name = b.name;
  if (b.kind !== undefined) data.kind = b.kind;
  if (b.restoreVersion !== undefined) {
    // Restore: pull a saved snapshot back to the editor (current text is kept as a version first)
    const versions = parseVersions(existing.versions);
    const idx = Number(b.restoreVersion);
    if (!Number.isInteger(idx) || idx < 0 || idx >= versions.length) {
      return Response.json({ error: "Version not found" }, { status: 404 });
    }
    const restored = dec(versions[idx].content ?? "");
    versions.push({ content: existing.content, savedAt: new Date().toISOString(), label: "before restore" });
    data.versions = JSON.stringify(versions.slice(-30));
    data.content = enc(restored);
  } else if (b.content !== undefined && b.content !== dec(existing.content)) {
    // New version: previous text is archived. Dedupe rapid autosaves of the same text.
    const versions = parseVersions(existing.versions);
    const last = versions[versions.length - 1];
    const isDuplicateOfLast = last && last.content && dec(last.content) === dec(existing.content);
    if (!isDuplicateOfLast) versions.push({ content: dec(existing.content), savedAt: new Date().toISOString() });
    data.versions = JSON.stringify(versions.slice(-30));
    data.content = enc(b.content);
  }
  const doc = await db.vaultDoc.update({ where: { id: b.id }, data });
  return Response.json({ doc: { id: doc.id, name: doc.name, kind: doc.kind, content: dec(doc.content), versions: countVersions(doc.versions), updatedAt: doc.updatedAt } });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (!b.id) return Response.json({ error: "Missing document id" }, { status: 400 });
  const existing = await db.vaultDoc.findUnique({ where: { id: b.id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.vaultDoc.delete({ where: { id: b.id } });
  return Response.json({ ok: true });
}
