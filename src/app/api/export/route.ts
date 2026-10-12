import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, serializeUser } from "@/lib/server-utils";
import { escapeHtml as esc } from "@/lib/validate";
import { openVault } from "@/lib/vault-crypto";
import { limitOr429 } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GDPR-style full data export — JSON or printable HTML (user prints to PDF).
 * Everything in the HTML branch is interpolated through `esc()`: this file is
 * served as text/html, and unescaped user content here was a stored-XSS
 * delivery vector (a bio containing markup would execute in the exporter's
 * own session when they preview the file).
 */
export async function GET(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Export gathers the entire account — an expensive request worth throttling.
  const limited = await limitOr429(req, `u:${me.id}:export`, 6, 15 * 60_000);
  if (limited) return limited;
  const format = req.nextUrl.searchParams.get("format") ?? "json";

  const [applications, tasks, docs, roadmap, portfolio, posts, comments, messages, badges, aiSessions, activity, mentorships, sharedLinks, offers, recommenders] = await Promise.all([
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
    db.mentorship.findMany({ where: { OR: [{ studentId: me.id }, { mentorId: me.id }] } }),
    db.sharedLink.findMany({ where: { userId: me.id }, select: { id: true, label: true, scopes: true, expiresAt: true, revokedAt: true, views: true, createdAt: true } }),
    db.offer.findMany({ where: { userId: me.id } }),
    db.recommender.findMany({ where: { userId: me.id } }),
  ]);

  if (format === "json") {
    const data = {
      exportedAt: new Date().toISOString(),
      format: "UniPath GDPR data export v1",
      profile: { ...serializeUser(me, true), createdAt: me.createdAt },
      applications, tasks: tasks.map((t) => ({ ...t, subtasks: parse(t.subtasks, []) })),
      documents: docs.map((d) => ({ ...d, content: openVault(d.content).slice(0, 5000), versions: "collapsed" })),
      roadmaps: roadmap.map((r) => ({ ...r, quarters: parse(r.quarters, []) })),
      portfolio: portfolio.map((p) => ({ ...p, highlights: parse(p.highlights, []) })),
      posts, comments, messages: messages.map((m) => ({ ...m, content: m.content })),
      badges, aiSessions: aiSessions.map((a) => ({ ...a, output: parse(a.output, {}) })), activity,
      mentorships: mentorships.map((m) => ({ ...m, log: parse(m.log, []) })),
      sharedLinks, // metadata only — raw tokens were never stored (SHA-256 at rest)
      offers: offers.map((o) => ({ ...o })),
      recommenders,
      note: "Self-hosted: this file contains everything UniPath stores about you. Deleting your account removes it permanently.",
    };
    return new Response(JSON.stringify(data, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="unipath-export-${new Date().toISOString().slice(0, 10)}.json"` } });
  }

  // FUNC-002: a real CSV (spreadsheet-openable), not another HTML page.
  if (format === "csv") {
    const cell = (v: unknown) => `"${String(v ?? "").replaceAll("\"", "\"\"").replaceAll("\n", " ")}"`;
    const lines: string[] = [];
    lines.push("section,what,detail,status,date");
    for (const a of applications) {
      lines.push(["application", `${a.university?.name ?? ""} — ${a.program}`, a.university?.country ?? "", a.status, a.deadline ? a.deadline.toISOString().slice(0, 10) : ""].map(cell).join(","));
    }
    for (const t of tasks) {
      lines.push(["task", t.title, t.detail ?? "", t.done ? "done" : "open", t.due ? t.due.toISOString().slice(0, 10) : ""].map(cell).join(","));
    }
    for (const p of portfolio) {
      lines.push(["portfolio", p.title, p.org, p.kind, p.period ?? ""].map(cell).join(","));
    }
    for (const b of badges) {
      lines.push(["badge", b.code, "", "earned", b.earnedAt.toISOString().slice(0, 10)].map(cell).join(","));
    }
    return new Response("\uFEFF" + lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="unipath-export-${new Date().toISOString().slice(0, 10)}.csv"` } });
  }

  // printable HTML — every user-controlled value escaped
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>UniPath — ${esc(me.name)}</title>
  <style>body{font-family:Georgia,serif;max-width:800px;margin:40px auto;color:#1C1B22;line-height:1.6}h1{font-size:2rem;border-bottom:2px solid #14524B;padding-bottom:8px}h2{color:#14524B;margin-top:2rem}table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border:1px solid #ddd;padding:6px 10px;text-align:left;font-size:.9rem}.muted{color:#777}</style>
  </head><body>
  <h1>${esc(me.name)}</h1><p class="muted">UniPath portfolio export — ${new Date().toDateString()} · ${esc(me.field) || "Field unspecified"} · ${esc(me.country)}</p>
  <p>${esc(me.bio)}</p>
  <h2>Education</h2><p>${esc(JSON.stringify(parse(me.grades, {})))}</p>
  <h2>Portfolio</h2>${portfolio.map((p) => `<div><strong>${esc(p.title)}</strong> — ${esc(p.org)} <span class="muted">(${esc(p.period)})</span><br>${esc(p.description)}</div>`).join("") || "<p class='muted'>No entries yet.</p>"}
  <h2>Applications</h2><table><tr><th>University</th><th>Program</th><th>Status</th><th>Decision</th></tr>
  ${applications.map((a) => `<tr><td>${esc(a.university?.name ?? "—")}</td><td>${esc(a.program)}</td><td>${esc(a.status)}</td><td>${esc(a.decision ?? "—")}</td></tr>`).join("")}</table>
  <h2>Awards & badges</h2><p>${esc(badges.map((b) => b.code).join(" · ")) || "—"}</p>
  <h2>Test scores</h2><p>${esc(parse(me.tests, []).map((t: any) => `${t.exam}: ${t.score}`).join(" · ")) || "—"}</p>
  </body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}
