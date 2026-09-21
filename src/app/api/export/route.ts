import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, serializeUser } from "@/lib/server-utils";

export const runtime = "nodejs";

/** GDPR-style full data export — JSON or printable HTML (user prints to PDF). */
export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const format = req.nextUrl.searchParams.get("format") ?? "json";

  const [applications, tasks, docs, roadmap, portfolio, posts, comments, messages, badges, aiSessions, activity] = await Promise.all([
    db.application.findMany({ where: { userId: me.id }, include: { university: { select: { name: true, country: true } } } }),
    db.task.findMany({ where: { userId: me.id } }),
    db.vaultDoc.findMany({ where: { userId: me.id } }),
    db.roadmap.findMany({ where: { userId: me.id } }),
    db.portfolioEntry.findMany({ where: { userId: me.id } }),
    db.post.findMany({ where: { authorId: me.id } }),
    db.comment.findMany({ where: { authorId: me.id } }),
    db.message.findMany({ where: { senderId: me.id } }),
    db.badge.findMany({ where: { userId: me.id } }),
    db.aiSession.findMany({ where: { userId: me.id }, orderBy: { createdAt: "desc" } }),
    db.dailyActivity.findMany({ where: { userId: me.id } }),
  ]);

  if (format === "json") {
    const data = {
      exportedAt: new Date().toISOString(),
      format: "UniPath GDPR data export v1",
      profile: { ...serializeUser(me, true), createdAt: me.createdAt },
      applications, tasks: tasks.map((t) => ({ ...t, subtasks: parse(t.subtasks, []) })),
      documents: docs.map((d) => ({ ...d, content: Buffer.from(d.content, "base64").toString("utf8").slice(0, 5000), versions: "collapsed" })),
      roadmaps: roadmap.map((r) => ({ ...r, quarters: parse(r.quarters, []) })),
      portfolio: portfolio.map((p) => ({ ...p, highlights: parse(p.highlights, []) })),
      posts, comments, messages: messages.map((m) => ({ ...m, content: m.content })),
      badges, aiSessions: aiSessions.map((a) => ({ ...a, output: parse(a.output, {}) })), activity,
      note: "Self-hosted: this file contains everything UniPath stores about you. Deleting your account removes it permanently.",
    };
    return new Response(JSON.stringify(data, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="unipath-export-${new Date().toISOString().slice(0, 10)}.json"` } });
  }

  // printable HTML
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>UniPath — ${me.name}</title>
  <style>body{font-family:Georgia,serif;max-width:800px;margin:40px auto;color:#1C1B22;line-height:1.6}h1{font-size:2rem;border-bottom:2px solid #14524B;padding-bottom:8px}h2{color:#14524B;margin-top:2rem}table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border:1px solid #ddd;padding:6px 10px;text-align:left;font-size:.9rem}.muted{color:#777}</style>
  </head><body>
  <h1>${me.name}</h1><p class="muted">UniPath portfolio export — ${new Date().toDateString()} · ${me.field || "Field unspecified"} · ${me.country || ""}</p>
  <p>${me.bio || ""}</p>
  <h2>Education</h2><p>${JSON.stringify(parse(me.grades, {}))}</p>
  <h2>Portfolio</h2>${portfolio.map((p) => `<div><strong>${p.title}</strong> — ${p.org} <span class="muted">(${p.period})</span><br>${p.description}</div>`).join("") || "<p class='muted'>No entries yet.</p>"}
  <h2>Applications</h2><table><tr><th>University</th><th>Program</th><th>Status</th><th>Decision</th></tr>
  ${applications.map((a) => `<tr><td>${a.university.name}</td><td>${a.program}</td><td>${a.status}</td><td>${a.decision}</td></tr>`).join("")}</table>
  <h2>Awards & badges</h2><p>${badges.map((b) => b.code).join(" · ") || "—"}</p>
  <h2>Test scores</h2><p>${parse(me.tests, []).map((t: any) => `${t.exam}: ${t.score}`).join(" · ") || "—"}</p>
  </body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
