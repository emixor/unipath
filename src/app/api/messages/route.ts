import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { notify } from "@/lib/server-utils";
import { limitOr429 } from "@/lib/rate-limit";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

async function me(req: NextRequest) { return currentUserFromRequest(req); }

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const other = req.nextUrl.searchParams.get("with");

  if (other) {
    const found = await db.conversation.findFirst({
      where: { OR: [{ userAId: user.id, userBId: other }, { userAId: other, userBId: user.id }] },
      include: { messages: { orderBy: { createdAt: "asc" }, take: 200, include: { sender: { select: { id: true, name: true, avatarHue: true } } } } },
    });
    if (!found) {
      const otherUser = await db.user.findUnique({ where: { id: other } });
      if (!otherUser) return Response.json({ error: "User not found" }, { status: 404 });
      const created = await db.conversation.create({
        data: { userAId: user.id, userBId: other },
      });
      return Response.json({ conversationId: created.id, messages: [] });
    }
    // mark incoming as read
    await db.message.updateMany({ where: { conversationId: found.id, senderId: { not: user.id }, readAt: null }, data: { readAt: new Date() } });
    return Response.json({
      conversationId: found.id,
      messages: found.messages.map((m: any) => ({ id: m.id, senderId: m.senderId, sender: m.sender, content: m.content, createdAt: m.createdAt, readAt: m.readAt })),
    });
  }

  const convs = await db.conversation.findMany({
    where: { OR: [{ userAId: user.id }, { userBId: user.id }] },
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      userA: { select: { id: true, name: true, avatarHue: true, verified: true } },
      userB: { select: { id: true, name: true, avatarHue: true, verified: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  const unread = await db.message.findMany({ where: { conversationId: { in: convs.map((c) => c.id) }, senderId: { not: user.id }, readAt: null }, select: { conversationId: true } });
  const unreadCount: Record<string, number> = {};
  for (const u of unread) unreadCount[u.conversationId] = (unreadCount[u.conversationId] ?? 0) + 1;

  return Response.json({
    conversations: convs.map((c) => {
      const otherUser = c.userAId === user.id ? c.userB : c.userA;
      return {
        id: c.id, other: otherUser, lastMessage: c.messages[0] ?? null,
        unread: unreadCount[c.id] ?? 0,
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  // DMs create notifications on the recipient — velocity-capped.
  const limited = await limitOr429(req, `u:${user.id}:dm`, 30, 60_000);
  if (limited) return limited;
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const to = String(b.to ?? "");
  const content = String(b.content ?? "").trim();
  if (!to || !content) return Response.json({ error: "Message needs a recipient and text" }, { status: 400 });
  const target = await db.user.findUnique({ where: { id: to } });
  if (!target) return Response.json({ error: "Recipient not found" }, { status: 404 });

  let conv = await db.conversation.findFirst({ where: { OR: [{ userAId: user.id, userBId: to }, { userAId: to, userBId: user.id }] } });
  if (!conv) conv = await db.conversation.create({ data: { userAId: user.id, userBId: to } });
  const message = await db.message.create({ data: { conversationId: conv.id, senderId: user.id, content: content.slice(0, 2000) } });
  await notify(to, "message", `New message from ${user.name}`, content.slice(0, 60), "messages");
  return Response.json({ message: { id: message.id, senderId: user.id, content: message.content, createdAt: message.createdAt, sender: { id: user.id, name: user.name, avatarHue: user.avatarHue } }, conversationId: conv.id });
}
