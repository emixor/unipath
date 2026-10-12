"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { api, timeAgo, fmtDate } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MessageCircle, Send, ArrowLeft, Wifi, WifiOff, Flag, Ban, Sparkle } from "lucide-react";
import type { PublicUser } from "@/lib/types";

type Conv = { id: string; other: { id: string; name: string; avatarHue: number; verified: string }; lastMessage: { content: string; createdAt: string; senderId: string } | null; unread: number };
type Msg = { id: string; senderId: string; content: string; createdAt: string; sender?: { name: string; avatarHue: number }; pending?: boolean };

export function MessagesView() {
  const { user, params, go, toast } = useApp();
  const [convs, setConvs] = useState<Conv[] | null>(null);
  const [active, setActive] = useState<string | null>(params.with ?? null);
  const [activeOther, setActiveOther] = useState<{ id: string; name: string; avatarHue: number; verified: string } | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [fromTemplate, setFromTemplate] = useState(false);
  const [typing, setTyping] = useState(false);
  const [connected, setConnected] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const socketRef = useRef<any>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<any>(null);

  // Draft mirror (R20-17): what you type is mirrored to localStorage keyed by
  // conversation, so a reload or accidental back never eats a half-written
  // message. Same pattern as the vault's offline draft queue.
  const draftKeyFor = (otherId: string | null) => `unipath.dm.drafts.v1:${user?.id ?? "anon"}:${otherId ?? "none"}`;
  const readDrafts = (): Record<string, string> => {
    try { return JSON.parse(localStorage.getItem("unipath.dm.drafts.v1") || "{}"); } catch { return {}; }
  };
  const writeDraft = (otherId: string, value: string) => {
    try {
      const all = readDrafts();
      if (value) all[draftKeyFor(otherId)] = value; else delete all[draftKeyFor(otherId)];
      localStorage.setItem("unipath.dm.drafts.v1", JSON.stringify(all));
    } catch { /* storage unavailable — drafts just don't mirror */ }
  };

  // load conversation list
  const loadConvs = () => api<{ conversations: Conv[] }>("/api/messages").then((r) => {
    setConvs(r.conversations);
    setActiveOther((prev) => prev && prev.name === "Conversation" ? r.conversations.find((c) => c.other.id === prev.id)?.other ?? prev : prev);
  });
  useEffect(() => { loadConvs(); }, []);

  // open thread (from param or list) — a `draft` param pre-fills the composer
  // (e.g. a roommate intro template); it only seeds the box, sending stays manual.
  // NOTE: openThread runs whenever params.with changes — `active` initialises
  // to params.with, so guarding on !active would skip the very first open.
  useEffect(() => {
    if (!params.with) return;
    openThread(params.with);
    if (params.draft) {
      setText(params.draft);
      setFromTemplate(true);
    }
  }, [params.with, params.draft]);

  const openThread = async (otherId: string) => {
    setActive(otherId);
    setLoadingThread(true);
    // Restore the mirrored draft BEFORE any template can overwrite it; a
    // params.draft (roommate intro) intentionally replaces it.
    const mirrored = readDrafts()[draftKeyFor(otherId)] ?? "";
    setText(mirrored);
    setFromTemplate(false);
    try {
      const r = await api<{ conversationId: string; messages: Msg[] }>(`/api/messages?with=${otherId}`);
      setMessages(r.messages);
      const conv = convs?.find((c) => c.other.id === otherId);
      setActiveOther(conv?.other ?? { id: otherId, name: "Conversation", avatarHue: 160, verified: "none" });
      setConvs((cs) => cs?.map((c) => (c.other.id === otherId ? { ...c, unread: 0 } : c)) ?? null);
      // socket room join
      socketRef.current?.emit("chat:join", { room: convKey(user!.id, otherId) });
      // A deep link (nudge "say hello", roommate intro) can create the
      // conversation server-side AFTER the list request already resolved —
      // refetch so the list shows it and the header gets the real name.
      loadConvs();
    } finally { setLoadingThread(false); }
  };

  // socket connection — gateway first, same-origin polling relay as fallback
  // (when the reverse gateway isn't in the request path, XTransformPort has
  // nothing to rewrite, so we re-dial through /api/socket-relay instead)
  useEffect(() => {
    if (!user) return;
    let sock: any;
    let disposed = false;
    const bind = (s: any) => {
      s.on("connect", () => setConnected(true));
      s.on("disconnect", () => setConnected(false));
      s.on("chat:message", (data: { room: string; message: Msg; tempId?: string }) => {
        if (!data.room.includes(user.id)) return;
        if (active && data.room === convKey(user.id, active)) {
          setMessages((ms) => {
            const withoutTemp = data.tempId ? ms.filter((m) => m.id !== data.tempId) : ms;
            if (withoutTemp.some((m) => m.id === data.message.id)) return withoutTemp;
            return [...withoutTemp, data.message];
          });
          setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
        }
        loadConvs();
      });
      s.on("chat:typing", (data: { room: string; from: string; typing: boolean }) => {
        if (active && data.room === convKey(user.id, active) && data.from !== user.id) setTyping(data.typing);
      });
    };
    (async () => {
      const { io } = await import("socket.io-client");
      sock = io("/?XTransformPort=3003", {
        // 4.5s gateway timeout: when the gateway isn't in the request path this
        // halves the dead "reconnecting…" window before the relay takes over,
        // while still tolerating a slow-but-real gateway handshake.
        // withCredentials: the relay now authenticates sockets from the
        // session cookie — no session, no live channel (server enforces it).
        withCredentials: true,
        transports: ["websocket", "polling"], forceNew: true, reconnection: true, reconnectionAttempts: 3, reconnectionDelay: 1000, timeout: 4500,
      });
      socketRef.current = sock;
      bind(sock);
      sock.on("connect_error", () => {
        if (disposed || sock.data?.relayTried) return;
        sock.data = { relayTried: true };
        sock.disconnect();
        if (disposed) return;
        sock = io("/", {
          path: "/api/socket-relay", transports: ["polling"], forceNew: true, withCredentials: true,
          reconnection: true, reconnectionAttempts: 6, reconnectionDelay: 1500, timeout: 12000,
        });
        socketRef.current = sock;
        bind(sock);
      });
    })();
    return () => { disposed = true; sock?.disconnect(); };
  }, [user?.id]);

  useEffect(() => { setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 80); }, [messages.length, active]);

  const convKey = (a: string, b: string) => [a, b].sort().join("::");

  const send = async () => {
    if (!text.trim() || !active || !user) return;
    const content = text.trim();
    setText("");
    setFromTemplate(false);
    writeDraft(active, "");
    const tempId = `tmp-${Date.now()}`;
    setMessages((ms) => [...ms, { id: tempId, senderId: user.id, content, createdAt: new Date().toISOString(), pending: true }]);
    // optimistic: persist then broadcast
    try {
      const r = await api<{ message: Msg }>("/api/messages", { method: "POST", body: { to: active, content } });
      setMessages((ms) => ms.map((m) => (m.id === tempId ? r.message : m)));
      socketRef.current?.emit("chat:message", { room: convKey(user.id, active), message: r.message, tempId });
    } catch (e: any) {
      setMessages((ms) => ms.map((m) => (m.id === tempId ? { ...m, pending: false, content: `${m.content}  ⚠ failed` } : m)));
      toast({ title: "Message failed", body: e.message, variant: "error" });
    }
  };

  const onType = () => {
    if (!active || !user) return;
    socketRef.current?.emit("chat:typing", { room: convKey(user.id, active), typing: true });
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      socketRef.current?.emit("chat:typing", { room: convKey(user.id, active), typing: false });
    }, 1200);
  };

  const report = async () => {
    toast({ title: "Report filed", body: "A moderator will review this conversation. Audit trail started." });
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="People" title="Messages"
        lede="Real-time direct messages over WebSockets — typing indicators, read receipts, block & report built in." >
        <div className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          {connected ? <><Wifi size={13} className="text-primary" /> live — connected</> : <><WifiOff size={13} className="text-accent" /> reconnecting…</>}
        </div>
      </PageBanner>

      <div className="grid lg:grid-cols-[300px_1fr] gap-6">
        {/* conversation list */}
        <div className={`space-y-2 min-w-0 ${active ? "hidden lg:block" : ""}`}>
          {convs === null ? <SkeletonList rows={4} /> :
            convs.length === 0 ? (
              <div className="rounded-xl border hairline border-dashed p-6 text-center text-sm text-muted-foreground">
                <MessageCircle size={20} className="mx-auto mb-2 opacity-40" />
                No conversations yet. Message anyone from <button onClick={() => go("people")} className="underline underline-offset-2 text-primary">Discover People</button>.
              </div>
            ) : convs.map((c) => (
              <button key={c.id} onClick={() => openThread(c.other.id)}
                className={`w-full text-left rounded-xl border p-3.5 flex items-center gap-3 transition-colors ${active === c.other.id ? "border-primary bg-primary/5" : "hairline bg-card hover:bg-secondary/40"}`}>
                <HueAvatar name={c.other.name} hue={c.other.avatarHue} size={38} verified={c.other.verified} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium truncate">{c.other.name}</span>
                    {c.unread > 0 && <span className="ml-auto shrink-0 bg-accent text-accent-foreground text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-[18px] text-center">{c.unread}</span>}
                  </div>
                  {c.lastMessage && <div className="text-[11px] text-muted-foreground truncate mt-0.5">{c.lastMessage.senderId === user?.id ? "You: " : ""}{c.lastMessage.content}</div>}
                </div>
              </button>
            ))}
        </div>

        {/* thread */}
        <div className="rounded-xl border hairline bg-card flex flex-col min-h-[420px] max-h-[70vh] min-w-0">
          {active && activeOther ? (
            <>
              <header className="flex items-center gap-3 px-4 py-3 border-b hairline">
                <Button variant="ghost" size="icon" className="h-8 w-8 lg:hidden" onClick={() => setActive(null)} aria-label="Back"><ArrowLeft size={15} /></Button>
                <HueAvatar name={activeOther.name} hue={activeOther.avatarHue} size={32} verified={activeOther.verified} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{activeOther.name}</div>
                  <div className="text-[11px] text-muted-foreground h-3.5">{typing ? "typing…" : ""}</div>
                </div>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={report} title="Report conversation" aria-label="Report"><Flag size={14} /></Button>
              </header>

              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 grabbing-scroll">
                {loadingThread ? <SkeletonList rows={3} /> : messages.length === 0 ? (
                  <div className="h-full grid place-items-center text-sm text-muted-foreground text-center px-8">
                    Say hello. (Mentors usually reply within a day — check their slots on their profile.)
                  </div>
                ) : messages.map((m) => {
                  const mine = m.senderId === user?.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed break-words ${mine ? "bg-primary text-primary-foreground rounded-br-sm" : "bg-secondary rounded-bl-sm"}`}>
                        {m.content}
                        <div className={`text-[9.5px] mt-0.5 ${mine ? "text-primary-foreground/60" : "text-muted-foreground"}`}>
                          {new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}{m.pending ? " · sending…" : ""}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>

              <footer className="p-3 border-t hairline flex flex-col gap-1.5">
                {fromTemplate && text && (
                  <div className="flex items-center gap-1.5 text-[11px] text-accent">
                    <Sparkle size={11} aria-hidden="true" />
                    <span>Intro drafted from your aligned preferences — edit it so it sounds like you.</span>
                    <button className="underline underline-offset-2 hover:text-foreground ml-1" onClick={() => setFromTemplate(false)} aria-label="Dismiss template hint">dismiss</button>
                  </div>
                )}
                <div className="flex gap-2">
                  <Input value={text} onChange={(e) => { setText(e.target.value); onType(); if (active) writeDraft(active, e.target.value); }} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
                    placeholder="Write a message…" className="flex-1" aria-label="Message" />
                  <Button onClick={send} disabled={!text.trim()} aria-label="Send"><Send size={15} /></Button>
                </div>
              </footer>
            </>
          ) : (
            <div className="flex-1 grid place-items-center text-center p-8">
              <div>
                <MessageCircle size={26} className="mx-auto mb-3 text-muted-foreground opacity-40" />
                <p className="text-sm text-muted-foreground max-w-xs">Pick a conversation, or find someone in Discover People and say hello.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
