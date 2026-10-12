import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, notify, awardBadge, touchStreak } from "@/lib/server-utils";
import { readBody, requiredId, boundedTrim } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";

const UNI_KINDS = ["review", "question"] as const;

export const runtime = "nodejs";

function hueFrom(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

async function whoami(req: NextRequest) { return currentUserFromRequest(req); }

const serPost = (p: any, meId: string | null) => ({
  id: p.id, content: p.content, tags: parse<string[]>(p.tags, []), anonymous: p.anonymous,
  isStory: p.isStory, outcome: p.outcome, hue: p.hue, likeCount: p.likeCount, createdAt: p.createdAt,
  kind: p.kind, universityId: p.universityId,
  author: {
    id: p.anonymous ? "anon" : p.author.id,
    name: p.anonymous ? "Anonymous" : p.author.name,
    role: p.anonymous ? "student" : p.author.role,
    avatarHue: p.anonymous ? 120 : p.author.avatarHue,
    verified: p.anonymous ? "none" : p.author.verified,
    country: p.anonymous ? "" : p.author.country,
  },
  liked: meId ? p.likes.some((l: any) => l.userId === meId) : false,
  bookmarked: meId ? p.bookmarks.some((b: any) => b.userId === meId) : false,
  commentCount: p._count?.comments ?? 0,
});

export async function GET(req: NextRequest) {
  const me = await whoami(req);
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("mode") ?? "smart";
  const tag = sp.get("tag") ?? "";
  const stories = sp.get("stories") === "1";
  const saved = sp.get("saved") === "1";

  // University-scoped branch (R21): reviews + Q&A for one university.
  // kind=review|question filters to one kind; omitted returns BOTH kinds.
  // Same serPost contract (anonymous masking, commentCount via _count) —
  // additive only; the feed modes below are untouched.
  const universityId = sp.get("universityId") ?? "";
  if (universityId) {
    const kindParam = sp.get("kind");
    const kindFilter = kindParam === "review" || kindParam === "question"
      ? kindParam
      : { in: [...UNI_KINDS] };
    const rows = await db.post.findMany({
      where: { universityId, kind: kindFilter },
      include: {
        author: { select: { id: true, name: true, role: true, avatarHue: true, verified: true, country: true } },
        likes: me ? { where: { userId: me.id } } : false,
        bookmarks: me ? { where: { userId: me.id } } : false,
        _count: { select: { comments: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return Response.json({ posts: rows.map((p) => serPost(p, me?.id ?? null)) });
  }

  const posts = await db.post.findMany({
    where: stories ? { isStory: true } : {},
    include: {
      author: { select: { id: true, name: true, role: true, avatarHue: true, verified: true, country: true } },
      likes: me ? { where: { userId: me.id } } : false,
      bookmarks: me ? { where: { userId: me.id } } : false,
      _count: { select: { comments: true } },
    },
    orderBy: mode === "chronological" ? { createdAt: "desc" } : undefined,
    take: 60,
  });

  let list = posts.map((p) => serPost(p, me?.id ?? null));
  if (tag) list = list.filter((p) => p.tags.includes(tag));
  if (saved && me) list = list.filter((p) => p.bookmarked);
  if (mode === "smart") {
    // honest "smart": engagement-weighted + followed authors, time-decayed — no tracking
    const followingIds = me ? (await db.follow.findMany({ where: { followerId: me.id } })).map((f) => f.followingId) : [];
    list.sort((a, b) => {
      const s = (p: typeof list[number]) =>
        p.likeCount * 0.5 + p.commentCount * 2 + (followingIds.includes(p.author.id) && p.author.id !== "anon" ? 25 : 0) -
        (Date.now() - new Date(p.createdAt).getTime()) / 3600000;
      return s(b) - s(a);
    });
  }

  const tags = [...new Set(list.flatMap((p) => p.tags))].slice(0, 14);
  return Response.json({ posts: list, tags });
}

export async function POST(req: NextRequest) {
  const me = await whoami(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  // Body first: the kind determines which limiter applies (feed vs uni review).
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const kind = b.kind === undefined || b.kind === null ? "post" : String(b.kind);
  if (!['post', 'review', 'question'].includes(kind)) {
    return Response.json({ error: "kind must be post, review, or question" }, { status: 400 });
  }
  const uniId = typeof b.universityId === "string" && b.universityId.trim() ? b.universityId.trim() : null;
  if ((kind === "review" || kind === "question") && !uniId) {
    return Response.json({ error: "Reviews and questions must be tied to a university." }, { status: 400 });
  }
  if (uniId) {
    const uni = await db.university.findUnique({ where: { id: uniId } });
    if (!uni) return Response.json({ error: "University not found" }, { status: 404 });
  }
  // Feed posts fan out notifications to followers (30/min); uni reviews and
  // questions notify nobody and get a tighter 10/hour budget.
  const limited = kind === "post"
    ? await limitOr429(req, `u:${me.id}:post`, 30, 60_000)
    : await limitOr429(req, `u:${me.id}:unireview`, 10, 3600_000);
  if (limited) return limited;
  const content = String(b.content ?? "").trim();
  if (!content) return Response.json({ error: "Write something first" }, { status: 400 });
  // Duplicate-submit guard: rapid multi-clicks can outrun the client's
  // in-flight disabled state (automation taps, laggy renders). If the same
  // author posted the exact same text within the last 15s, return the
  // original instead of creating a twin row.
  const twin = await db.post.findFirst({
    where: {
      authorId: me.id,
      content: content.slice(0, 3000),
      createdAt: { gte: new Date(Date.now() - 15_000) },
      kind,
      universityId: uniId, // dedupe within the same surface (feed vs this university)
    },
    include: { author: { select: { id: true, name: true, role: true, avatarHue: true, verified: true, country: true } }, _count: { select: { comments: true } } },
  });
  if (twin) return Response.json({ post: serPost({ ...twin, likes: [], bookmarks: [] }, me.id), duplicate: true });
  const post = await db.post.create({
    data: {
      authorId: me.id, content: content.slice(0, 3000),
      tags: JSON.stringify((b.tags ?? []).slice(0, 5)),
      anonymous: !!b.anonymous, isStory: kind === "post" && !!b.isStory,
      outcome: kind === "post" && b.outcome ? JSON.stringify(b.outcome) : "",
      kind, universityId: uniId,
      hue: hueFrom(me.id),
    },
    include: { author: { select: { id: true, name: true, role: true, avatarHue: true, verified: true, country: true } }, _count: { select: { comments: true } } },
  });
  if (kind === "post") await awardBadge(me.id, b.isStory ? "story-shared" : "first-post"); // reviews earn no badge
  await touchStreak(me);
  if (kind === "post") {
    // notify followers — uni reviews/questions stay quiet (too spammy)
    const followers = await db.follow.findMany({ where: { followingId: me.id } });
    for (const f of followers.slice(0, 20)) {
      await notify(f.followerId, "system", `${b.anonymous ? "Someone you follow" : me.name} posted`, content.slice(0, 80), "community");
    }
  }
  return Response.json({ post: serPost({ ...post, likes: [], bookmarks: [] }, me.id) });
}

export async function PATCH(req: NextRequest) {
  const me = await whoami(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "A valid post id is required." }, { status: 400 });
  const post = await db.post.findUnique({ where: { id } });
  if (!post) return Response.json({ error: "Post not found" }, { status: 404 });

  if (b.op === "like") {
    const existing = await db.like.findUnique({ where: { postId_userId: { postId: post.id, userId: me.id } } });
    if (existing) {
      await db.like.delete({ where: { id: existing.id } });
      await db.post.update({ where: { id: post.id }, data: { likeCount: { decrement: 1 } } });
      return Response.json({ liked: false });
    }
    await db.like.create({ data: { postId: post.id, userId: me.id } });
    await db.post.update({ where: { id: post.id }, data: { likeCount: { increment: 1 } } });
    if (post.authorId !== me.id) await notify(post.authorId, "like", `${me.name} liked your post`, post.content.slice(0, 60), "community");
    return Response.json({ liked: true });
  }

  if (b.op === "bookmark") {
    const existing = await db.bookmark.findUnique({ where: { postId_userId: { postId: post.id, userId: me.id } } });
    if (existing) { await db.bookmark.delete({ where: { id: existing.id } }); return Response.json({ bookmarked: false }); }
    await db.bookmark.create({ data: { postId: post.id, userId: me.id } });
    return Response.json({ bookmarked: true });
  }

  // Community moderation (R21): report any post — anonymous included (the
  // authorId is real in the DB even when masked on the wire).
  if (b.op === "report") {
    const reason = boundedTrim(b.reason, 300);
    if (reason.length < 5) {
      return Response.json({ error: "Tell the moderators a bit more — at least 5 characters." }, { status: 400 });
    }
    const limited = await limitOr429(req, `u:${me.id}:report`, 10, 3600_000);
    if (limited) return limited;
    await db.report.create({
      data: { reporterId: me.id, reportedId: post.authorId, reason, context: `post:${post.id}` },
    });
    return Response.json({ reported: true });
  }

  return Response.json({ error: "Unknown op" }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const me = await whoami(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "A valid post id is required." }, { status: 400 });
  const post = await db.post.findUnique({ where: { id } });
  if (!post || post.authorId !== me.id) return Response.json({ error: "Not found" }, { status: 404 });
  await db.post.delete({ where: { id } });
  return Response.json({ ok: true });
}
