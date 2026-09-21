/**
 * UniPath real-time chat relay (socket.io).
 * Rooms are conversation keys "userA::userB" (sorted). The Next.js API
 * persists every message; this service only relays presence, messages
 * and typing indicators between the two participants.
 */
import { createServer } from "http";
import { Server } from "socket.io";

const httpServer = createServer();
const io = new Server(httpServer, {
  // DO NOT change the path — Caddy forwards on this path via XTransformPort
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
});

const roomPresence = new Map<string, Set<string>>(); // room -> socket ids

io.on("connection", (socket) => {
  console.log(`[chat] connected: ${socket.id}`);

  socket.on("chat:join", (data: { room: string }) => {
    if (!data?.room) return;
    socket.join(data.room);
    if (!roomPresence.has(data.room)) roomPresence.set(data.room, new Set());
    roomPresence.get(data.room)!.add(socket.id);
    socket.to(data.room).emit("chat:presence", { room: data.room, online: true });
    console.log(`[chat] ${socket.id} joined ${data.room}`);
  });

  socket.on("chat:message", (data: { room: string; message: any; tempId?: string }) => {
    if (!data?.room || !data?.message) return;
    // relay to everyone else in the room; persistence already done by the API
    socket.to(data.room).emit("chat:message", { room: data.room, message: data.message, tempId: data.tempId });
  });

  socket.on("chat:typing", (data: { room: string; from: string; typing: boolean }) => {
    if (!data?.room) return;
    socket.to(data.room).emit("chat:typing", { room: data.room, from: data.from, typing: !!data.typing });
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

const PORT = 3003;
httpServer.listen(PORT, () => console.log(`[chat] UniPath chat relay on :${PORT}`));

process.on("SIGTERM", () => { httpServer.close(() => process.exit(0)); });
process.on("SIGINT", () => { httpServer.close(() => process.exit(0)); });
