import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, awardBadge } from "@/lib/server-utils";
import { readBody, requiredId } from "@/lib/validate";
import { userWriteLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

async function me(req: NextRequest) { return currentUserFromRequest(req); }
const ser = (e: any) => ({ ...e, highlights: parse<string[]>(e.highlights, []) });

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const url = req.nextUrl.searchParams;
  if (url.get("public") === "1") {
    const target = await db.user.findUnique({ where: { id: url.get("userId") ?? "" }, include: { portfolio: true } });
    if (!target || parse<Record<string, string>>(target.visibility, {}).portfolio === "private") {
      return Response.json({ entries: null, user: null });
    }
    return Response.json({ entries: target.portfolio.map(ser), user: { name: target.name, field: target.field, country: target.country, avatarHue: target.avatarHue, bio: target.bio } });
  }
  const entries = await db.portfolioEntry.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" } });
  return Response.json({ entries: entries.map(ser) });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "portfolio", 60);
  if (limited) return limited;
  const _body = await readBody(req, 128000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  if (!b.title?.trim()) return Response.json({ error: "Entry needs a title" }, { status: 400 });
  const entry = await db.portfolioEntry.create({
    data: {
      userId: user.id, kind: b.kind ?? "project", title: b.title.trim(), org: b.org ?? "",
      period: b.period ?? "", description: b.description ?? "",
      highlights: JSON.stringify(b.highlights ?? []), url: b.url ?? "",
    },
  });
  const count = await db.portfolioEntry.count({ where: { userId: user.id } });
  if (count >= 3) await awardBadge(user.id, "portfolio-ready");
  return Response.json({ entry: ser(entry) });
}

export async function PATCH(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "portfolio", 60);
  if (limited) return limited;
  const _body = await readBody(req, 128000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing entry id" }, { status: 400 });
  const existing = await db.portfolioEntry.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  const data: any = {};
  for (const f of ["kind", "title", "org", "period", "description", "url"]) if (b[f] !== undefined) data[f] = b[f];
  if (b.highlights !== undefined) data.highlights = JSON.stringify(b.highlights);
  const entry = await db.portfolioEntry.update({ where: { id }, data });
  return Response.json({ entry: ser(entry) });
}

export async function DELETE(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "portfolio", 60);
  if (limited) return limited;
  const _body = await readBody(req, 128000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "Missing entry id" }, { status: 400 });
  const existing = await db.portfolioEntry.findUnique({ where: { id } });
  if (!existing || existing.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.portfolioEntry.delete({ where: { id } });
  return Response.json({ ok: true });
}

/** Import: JSON / LinkedIn CSV / Europass XML / plain resume text */
export async function PUT(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await userWriteLimit(user.id, "portfolio", 60);
  if (limited) return limited;
  const _body = await readBody(req, 128000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const format = b.format as string;
  const text = String(b.text ?? "");
  let imported: any[] = [];

  try {
    if (format === "json") {
      const arr = JSON.parse(text);
      for (const item of Array.isArray(arr) ? arr : arr.entries ?? []) {
        imported.push({
          kind: item.kind ?? "project", title: item.title ?? item.name ?? "Untitled",
          org: item.org ?? item.organization ?? "", period: item.period ?? item.date ?? "",
          description: item.description ?? item.summary ?? "",
          highlights: item.highlights ?? [], url: item.url ?? "",
        });
      }
    } else if (format === "linkedin") {
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        const cols = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
        if (cols[0]?.toLowerCase() === "title" || cols.length < 2) continue;
        imported.push({ kind: "work", title: cols[0], org: cols[1] ?? "", period: `${cols[2] ?? ""} – ${cols[3] ?? ""}`.trim(), description: cols[4] ?? "", highlights: [], url: "" });
      }
    } else if (format === "europass") {
      const matches = [...text.matchAll(/<Name>([^<]+)<\/Name>[\s\S]*?<Employer>[\s\S]*?<Name>([^<]+)<\/Name>[\s\S]*?<Period>([^<]+)<\/Period>/g)];
      for (const m of matches) imported.push({ kind: "work", title: m[1], org: m[2], period: m[3], description: "", highlights: [], url: "" });
      if (!imported.length) return Response.json({ error: "Could not find work experience entries in that Europass XML." }, { status: 400 });
    } else {
      return Response.json({ error: "Unknown import format" }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "Could not parse that file — check the format and try again." }, { status: 400 });
  }

  const created: ReturnType<typeof ser>[] = [];
  for (const item of imported.slice(0, 30)) {
    if (!item.title) continue;
    const entry = await db.portfolioEntry.create({ data: { userId: user.id, ...item, highlights: JSON.stringify(item.highlights ?? []) } });
    created.push(ser(entry));
  }
  return Response.json({ imported: created.length, entries: created });
}
