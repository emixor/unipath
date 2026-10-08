import { NextRequest } from "next/server";

/**
 * Server-boundary input validation helpers.
 *
 * Every route that reads a JSON body goes through `readBody` so oversized or
 * malformed payloads are rejected *before* any database work. Caps are per
 * route class — the vault allows real documents, social surfaces don't.
 */

export type BodyResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export async function readBody<T = any>(req: NextRequest, maxBytes = 64_000): Promise<BodyResult<T>> {
  try {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > maxBytes) return { ok: false, status: 413, error: "That payload is too large." };
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) return { ok: false, status: 413, error: "That payload is too large." };
    const data = JSON.parse(text || "{}") as T;
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, status: 400, error: "Expected a JSON object." };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, error: "That request could not be read." };
  }
}

/** Coerce any input to a bounded string. */
export function boundedString(value: unknown, max: number): string {
  return String(value ?? "").slice(0, max);
}

export function boundedTrim(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

/** Escape a value for safe interpolation into the printable HTML export. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
