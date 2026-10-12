import { NextRequest } from "next/server";
import { createHash, randomBytes } from "crypto";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { readBody, boundedTrim, requiredId } from "@/lib/validate";
import { limitOr429 } from "@/lib/rate-limit";
import { parse } from "@/lib/server-utils";

export const runtime = "nodejs";

/**
 * Family & mentor summary links (Task 21-d).
 *
 * A SharedLink is a scoped, expiring, revocable read-only summary a student
 * hands to a parent or mentor — no login needed. Exactly like sessions
 * (AUD-02), only the SHA-256 of the token is ever stored: the raw token
 * exists exactly once, in the POST response body, and can never be
 * recovered afterwards. GET/PATCH/DELETE never echo any token material.
 *
 * The public reader for these links is /share/[token] (server-rendered);
 * it resolves the same hash and never reveals which of invalid / expired /
 * revoked failed.
 */
const SCOPES = ["applications", "deadlines", "roadmap", "badges"] as const;
type Scope = (typeof SCOPES)[number];

const EXPIRY_DAYS = [7, 30, 90];
const MAX_ACTIVE_LINKS = 10;

/** Never includes tokenHash — the hash is unique-enough to be a capability leak if echoed. */
function serializeLink(l: {
  id: string; label: string; scopes: string; expiresAt: Date;
  revokedAt: Date | null; views: number; createdAt: Date;
}) {
  return {
    id: l.id,
    label: l.label,
    scopes: parse<string[]>(l.scopes, []),
    expiresAt: l.expiresAt.toISOString(),
    revokedAt: l.revokedAt ? l.revokedAt.toISOString() : null,
    views: l.views,
    createdAt: l.createdAt.toISOString(),
  };
}

const unauthorized = () => Response.json({ error: "Not signed in" }, { status: 401 });

export async function GET(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return unauthorized();
  const links = await db.sharedLink.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });
  return Response.json({ links: links.map(serializeLink) });
}

export async function POST(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return unauthorized();
  const _body = await readBody(req, 4000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as Record<string, unknown>;

  // Scopes: non-empty subset of the four known scopes. Deduped and normalized
  // to canonical order so the stored JSON is always clean.
  const requested = Array.isArray(b.scopes) ? b.scopes.map(String) : [];
  const scopes: Scope[] = SCOPES.filter((s) => requested.includes(s));
  if (scopes.length === 0) {
    return Response.json(
      { error: "scopes must be a non-empty subset of: applications, deadlines, roadmap, badges" },
      { status: 400 },
    );
  }

  const label = boundedTrim(b.label, 60) || "Family summary";

  const days = Number(b.expiresInDays);
  if (!EXPIRY_DAYS.includes(days)) {
    return Response.json({ error: "expiresInDays must be 7, 30 or 90" }, { status: 400 });
  }

  // Creation is the only mutation that fans out to a new capability — cap it.
  const limited = await limitOr429(req, `u:${user.id}:shared-link-create`, 10, 3_600_000);
  if (limited) return limited;

  const active = await db.sharedLink.count({
    where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  if (active >= MAX_ACTIVE_LINKS) {
    return Response.json({ error: "You already have 10 active links — revoke one first" }, { status: 409 });
  }

  // 192 bits of CSPRNG output, base64url — URL-safe, not enumerable.
  // Stored hashed (same scheme as sessions in lib/session.ts).
  const raw = randomBytes(24).toString("base64url");
  const link = await db.sharedLink.create({
    data: {
      userId: user.id,
      tokenHash: createHash("sha256").update(raw).digest("hex"),
      label,
      scopes: JSON.stringify(scopes),
      expiresAt: new Date(Date.now() + days * 86_400_000),
    },
  });

  return Response.json({ link: serializeLink(link), url: `/share/${raw}`, tokenShownOnce: true });
}

export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return unauthorized();
  const _body = await readBody(req, 2000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as Record<string, unknown>;

  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "A link id is required" }, { status: 400 });
  if (b.op !== "revoke") return Response.json({ error: "Unknown operation — only op:\"revoke\" is supported" }, { status: 400 });

  const link = await db.sharedLink.findUnique({ where: { id } });
  if (!link || link.userId !== user.id) return Response.json({ error: "Link not found" }, { status: 404 });

  // Idempotent: revoking an already-revoked link returns it unchanged.
  const updated = link.revokedAt
    ? link
    : await db.sharedLink.update({ where: { id }, data: { revokedAt: new Date() } });
  return Response.json({ link: serializeLink(updated) });
}

export async function DELETE(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return unauthorized();
  const _body = await readBody(req, 2000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as Record<string, unknown>;

  const id = requiredId(b.id);
  if (!id) return Response.json({ error: "A link id is required" }, { status: 400 });

  const link = await db.sharedLink.findUnique({ where: { id } });
  if (!link || link.userId !== user.id) return Response.json({ error: "Link not found" }, { status: 404 });

  await db.sharedLink.delete({ where: { id } });
  return Response.json({ ok: true });
}
