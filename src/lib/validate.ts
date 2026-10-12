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

/**
 * Extract a well-formed resource id from a mutation body (SEC-003 fix).
 *
 * Handlers previously passed `body.id` straight into Prisma `findUnique`,
 * which throws on `undefined` and surfaced as an empty-bodied HTTP 500.
 * Every mutating branch now guards with this and answers 400 — consistent
 * JSON errors instead of unhandled exceptions.
 */
export function requiredId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v.length > 0 && v.length <= 64 ? v : null;
}

export function boundedTrim(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

/**
 * Parse a user-supplied date field (AUD-01 fix).
 *
 * Routes previously called `new Date(b.due)` directly; a garbage string
 * ("garbage-date") produced an Invalid Date that Prisma rejects, surfacing
 * as an empty-bodied 500. Returns:
 *  - Date      → parseable input
 *  - null      → absent / empty (the field is being cleared)
 *  - "invalid" → present but not a parseable date — the route must answer 400
 */
export function parseDateField(value: unknown): Date | null | "invalid" {
  if (value === undefined || value === null || value === "") return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}

/** Convenience for handlers: turn parseDateField's result into data or a 400. */
export function dateOr400(
  value: unknown,
  assign: (d: Date | null) => void,
): Response | null {
  const d = parseDateField(value);
  if (d === "invalid") {
    return Response.json({ error: "That date could not be read." }, { status: 400 });
  }
  assign(d);
  return null;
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
