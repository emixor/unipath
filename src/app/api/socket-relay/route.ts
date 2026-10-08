import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin socket.io polling relay.
 *
 * When UniPath is served without the reverse gateway (e.g. direct :3000 in
 * dev), `io('/?XTransformPort=3003')` has nothing to rewrite the path, so
 * realtime would silently die. The messages view falls back to this relay:
 * it forwards socket.io *polling* traffic to the chat mini-service so DMs,
 * typing indicators and presence stay live in every deployment shape.
 */
const TARGET = "http://localhost:3003/socket.io/";

async function relay(req: NextRequest, method: "GET" | "POST") {
  const url = new URL(req.url);
  const target = `${TARGET}?${url.searchParams.toString()}`;
  try {
    const upstream = await fetch(target, {
      method,
      headers: {
        "Content-Type": req.headers.get("content-type") ?? "text/plain;charset=UTF-8",
        // The chat service authenticates sockets from the session cookie —
        // without this header the relay fallback could never authenticate.
        Cookie: req.headers.get("cookie") ?? "",
        // keep polling from being cached anywhere
        "Cache-Control": "no-store",
      },
      body: method === "POST" ? await req.text() : undefined,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "text/plain;charset=UTF-8",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response("chat relay unreachable", { status: 502 });
  }
}

export async function GET(req: NextRequest) { return relay(req, "GET"); }
export async function POST(req: NextRequest) { return relay(req, "POST"); }
