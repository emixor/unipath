import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { parse, notify } from "@/lib/server-utils";
import { limitOr429 } from "@/lib/rate-limit";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const postId = req.nextUrl.searchParams.get("postId") ?? "";
  const comments = await db.comment.findMany({
    where: { postId },
    include: { author: { select: { id: true, name: true, avatarHue: true } } },
    orderBy: { createdAt: "asc" },
  });
  return Response.json({
    comments: comments.map((c) => ({
      id: c.id, content: c.content, createdAt: c.createdAt, anonymous: c.anonymous,
      author: c.anonymous ? { id: "anon", name: "Anonymous", avatarHue: 120 } : c.author,
    })),
  });
}

export async function POST(req: NextRequest) {
  const me = await currentUserFromRequest(req);
  if (!me) return Response.json({ error: "Not signed in" }, { status: 401 });
  const limited = await limitOr429(req, `u:${me.id}:comment`, 30, 60_000);
  if (limited) return limited;
  const _body = await readBody(req, 8000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const content = String(b.content ?? "").trim();
  if (!content || !b.postId) return Response.json({ error: "Comment needs text" }, { status: 400 });
  const post = await db.post.findUnique({ where: { id: b.postId } });
  if (!post) return Response.json({ error: "Post not found" }, { status: 404 });
  const comment = await db.comment.create({
    data: { postId: b.postId, authorId: me.id, content: content.slice(0, 1000), anonymous: !!b.anonymous },
    include: { author: { select: { id: true, name: true, avatarHue: true } } },
  });
  if (post.authorId !== me.id) await notify(post.authorId, "comment", `${b.anonymous ? "Someone" : me.name} commented on your post`, content.slice(0, 60), "community");
  return Response.json({
    comment: {
      id: comment.id, content: comment.content, createdAt: comment.createdAt, anonymous: comment.anonymous,
      author: comment.anonymous ? { id: "anon", name: "Anonymous", avatarHue: 120 } : comment.author,
    },
  });
}
