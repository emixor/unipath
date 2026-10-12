/**
 * UniPath real-time chat relay (socket.io) — authenticated.
 *
 * Threat model this file answers to: the relay carries private DMs. Without
 * authentication, any client that can reach :3003 (directly, via the sandbox
 * gateway's port transform, or via the same-origin polling relay) could join
 * any conversation room and read or forge live traffic. The earlier build did
 * exactly that, which the security audit classified P0.
 *
 * Controls now in place:
 *  1. Handshake auth — every connection must present the UniPath session
 *     cookie; the token is verified server-to-server against the Next API
 *     (`/api/socket-auth`). No session → no socket, fail closed.
 *  2. Room authorization — a DM room key is `userA::userB` (sorted ids); a
 *     socket may only join the side it is named on. Pomodoro rooms
 *     (`pomodoro::<code>`) are open to any authenticated user (shared focus
 *     rooms by design, no message payload, presence only).
 *  3. Sender integrity — `chat:message` is relayed only when
 *     `message.senderId` equals the authenticated user, and `chat:typing`'s
 *     `from` is stamped server-side, so presence/typing can't be spoofed.
 *
 * Persistence still lives in the Next.js API; this service never stores
 * message content.
 */
import { createServer } from "http";
import { Server, Socket } from "socket.io";

const AUTH_URL = process.env.UNIPATH_AUTH_URL ?? "http://localhost:3000/api/socket-auth";
const PORT = 3003;

type SocketUser = { id: string; name: string };

async function verifySession(cookieHeader: string | undefined): Promise<SocketUser | null> {
  if (!cookieHeader) return null;
  const cookie = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("unipath_session="));
  if (!cookie || cookie.length < "unipath_session=".length + 16) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(AUTH_URL, {
      headers: { Cookie: cookie },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { userId?: string; name?: string };
    if (!data?.userId) return null;
    return { id: data.userId, name: data.name ?? "student" };
  } catch {
    return null; // fail closed: auth service down means no new sockets
  }
}

/** A socket may join `a::b` only if it IS a or b. */
function dmParticipants(room: string): [string, string] | null {
  const parts = room.split("::");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [a, b] = parts;
  if (a === b) return null;
  return [a, b];
}

const httpServer = createServer((req, res) => {
  // Ops healthcheck (R21): consumed by GET /api/health so the app can report
  // relay status honestly without assuming the socket handshake works.
  if (req.url && req.url.split("?")[0] === "/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true, service: "unipath-chat-relay", time: new Date().toISOString() }));
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found — this is a socket.io relay" }));
});
const io = new Server(httpServer, {
  // DO NOT change the path — Caddy forwards on this path via XTransformPort
  path: "/",
  cors: { origin: true, credentials: true },
  pingTimeout: 60000,
  pingInterval: 25000,
});

io.use(async (socket, next) => {
  const user = await verifySession(socket.handshake.headers.cookie);
  if (!user) return next(new Error("unauthorized"));
  socket.data.user = user;
  next();
});

const roomPresence = new Map<string, Set<string>>(); // room -> socket ids

/** Join guard shared by every room event. Returns the room's user allowlist. */
function authorizeJoin(socket: Socket, room: string): boolean {
  if (room.startsWith("pomodoro::") && room.length > "pomodoro::".length) return true;
  const pair = dmParticipants(room);
  if (!pair) return false;
  const me = (socket.data.user as SocketUser).id;
  return pair[0] === me || pair[1] === me;
}

io.on("connection", (socket) => {
  const me = socket.data.user as SocketUser;
  console.log(`[chat] connected: ${socket.id} as ${me.id}`);

  socket.on("chat:join", (data: { room: string }) => {
    const room = String(data?.room ?? "");
    if (!room || room.length > 120 || !authorizeJoin(socket, room)) return;
    socket.join(room);
    if (!roomPresence.has(room)) roomPresence.set(room, new Set());
    roomPresence.get(room)!.add(socket.id);
    socket.to(room).emit("chat:presence", { room, online: true });
    console.log(`[chat] ${me.id} joined ${room}`);
  });

  socket.on("chat:message", (data: { room: string; message: any; tempId?: string }) => {
    const room = String(data?.room ?? "");
    if (!room || !data?.message || !socket.rooms.has(room)) return; // must have joined legitimately
    const senderId = String(data.message?.senderId ?? "");
    if (senderId !== me.id) return; // forged sender — drop silently
    socket.to(room).emit("chat:message", { room, message: data.message, tempId: data.tempId });
  });

  socket.on("chat:typing", (data: { room: string; typing: boolean }) => {
    const room = String(data?.room ?? "");
    if (!room || !socket.rooms.has(room)) return;
    // `from` is stamped server-side — a client cannot type as someone else.
    socket.to(room).emit("chat:typing", { room, from: me.id, typing: !!data?.typing });
  });

  socket.on("disconnect", () => {
    for (const [room, ids] of roomPresence) {
      if (ids.delete(socket.id)) {
        socket.to(room).emit("chat:presence", { room, online: false });
        if (ids.size === 0) roomPresence.delete(room);
      }
    }
    console.log(`[chat] disconnected: ${socket.id}`);
  });

  socket.on("error", (e) => console.error(`[chat] socket error ${socket.id}:`, e));
});

httpServer.listen(PORT, () => console.log(`[chat] UniPath chat relay (authenticated) on :${PORT}`));

process.on("SIGTERM", () => { httpServer.close(() => process.exit(0)); });
process.on("SIGINT", () => { httpServer.close(() => process.exit(0)); });
