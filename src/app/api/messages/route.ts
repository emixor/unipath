import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { notify } from "@/lib/server-utils";
import { limitOr429 } from "@/lib/rate-limit";
import { readBody, requiredId, boundedTrim } from "@/lib/validate";

export const runtime = "nodejs";

async function me(req: NextRequest) { return currentUserFromRequest(req); }

/** True when EITHER side blocked the other — messaging dies in both directions
 * and the copy stays identical so blocking can't be probed from either side. */
async function pairBlocked(a: string, b: string) {
  const n = await db.userBlock.count({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } });
  return n > 0;
}
const BLOCKED_COPY = "Messaging isn't available between these accounts.";

export async function GET(req: NextRequest) {
  const user = await me(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const other = req.nextUrl.searchParams.get("with");

  if (other) {
    if (await pairBlocked(user.id, other)) {
      return Response.json({ error: BLOCKED_COPY }, { status: 403 });
    }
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
    where: {
      OR: [{ userAId: user.id }, { userBId: user.id }],
      // Blocked pairs vanish from the list entirely (neither side sees the other).
      NOT: [
        { userA: { blocksReceived: { some: { blockerId: user.id } } } },
        { userB: { blocksReceived: { some: { blockerId: user.id } } } },
        { userA: { blocksIssued: { some: { blockedId: user.id } } } },
        { userB: { blocksIssued: { some: { blockedId: user.id } } } },
      ],
    },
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
  const _body = await readBody(req, 16000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const to = String(b.to ?? "");
  if (!to) return Response.json({ error: "Message needs a recipient" }, { status: 400 });
  const target = await db.user.findUnique({ where: { id: to } });
  if (!target) return Response.json({ error: "Recipient not found" }, { status: 404 });

  // Abuse controls: block / unblock / report a user. These arrive on the same
  // endpoint (with a `to`) but without message content.
  if (b.action === "block") {
    await db.userBlock.upsert({ where: { blockerId_blockedId: { blockerId: user.id, blockedId: to } }, create: { blockerId: user.id, blockedId: to }, update: {} });
    return Response.json({ ok: true, message: `Blocked ${target.name}. They can't message you or see you in the community.` });
  }
  if (b.action === "unblock") {
    await db.userBlock.deleteMany({ where: { blockerId: user.id, blockedId: to } });
    return Response.json({ ok: true, message: `Unblocked ${target.name}.` });
  }
  if (b.action === "report") {
    const reason = boundedTrim(b.reason, 500);
    if (!reason) return Response.json({ error: "Tell us briefly what happened" }, { status: 400 });
    const limitedReport = await limitOr429(req, `u:${user.id}:report`, 5, 60 * 60_000);
    if (limitedReport) return limitedReport;
    await db.report.create({ data: { reporterId: user.id, reportedId: to, reason, context: boundedTrim(b.context, 40) || "dm" } });
    return Response.json({ ok: true, message: "Report filed. A counselor or admin will review it — thank you for keeping UniPath safe." });
  }

  const content = String(b.content ?? "").trim();
  if (!content) return Response.json({ error: "Message needs text to send" }, { status: 400 });
  // UX-001: a blocked user cannot message — either direction, identical copy.
  if (await pairBlocked(user.id, to)) return Response.json({ error: BLOCKED_COPY }, { status: 403 });
  // DMs create notifications on the recipient — velocity-capped (send path only;
  // block/report above must never be throttle-able).
  const limited = await limitOr429(req, `u:${user.id}:dm`, 30, 60_000);
  if (limited) return limited;

  let conv = await db.conversation.findFirst({ where: { OR: [{ userAId: user.id, userBId: to }, { userAId: to, userBId: user.id }] } });
  if (!conv) conv = await db.conversation.create({ data: { userAId: user.id, userBId: to } });
  const message = await db.message.create({ data: { conversationId: conv.id, senderId: user.id, content: content.slice(0, 2000) } });
  await notify(to, "message", `New message from ${user.name}`, content.slice(0, 60), "messages");
  return Response.json({ message: { id: message.id, senderId: user.id, content: message.content, createdAt: message.createdAt, sender: { id: user.id, name: user.name, avatarHue: user.avatarHue } }, conversationId: conv.id });
}
