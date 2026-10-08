import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUserFromRequest } from "@/lib/session";
import { serializeUser, awardBadge } from "@/lib/server-utils";
import { readBody } from "@/lib/validate";

export const runtime = "nodejs";

export async function PUT(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;

  const data: any = {};
  const fields = ["name", "bio", "country", "city", "field", "targetLevel", "budgetBand", "stage", "avatarHue", "role"];
  for (const f of fields) if (b[f] !== undefined) data[f] = b[f];
  for (const j of ["languages", "targetCountries", "examTimeline", "grades", "tests", "visibility"])
    if (b[j] !== undefined) data[j] = JSON.stringify(b[j]);
  if (b.onboarded) data.onboarded = true;

  const updated = await db.user.update({ where: { id: user.id }, data });
  if (b.onboarded) await awardBadge(user.id, "onboarded");
  return Response.json({ user: serializeUser(updated, true) });
}

export async function PATCH(req: NextRequest) {
  const user = await currentUserFromRequest(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const _body = await readBody(req, 32000);
  if (!_body.ok) return Response.json({ error: _body.error }, { status: _body.status });
  const b = _body.data as any;
  const data: any = {};
  for (const f of ["accent", "density"]) if (b[f] !== undefined) data[f] = b[f];
  for (const f of ["reducedMotion", "focusMode", "anonDefault", "mentor"]) if (b[f] !== undefined) data[f] = !!b[f];
  if (b.quietHours !== undefined) data.quietHours = JSON.stringify(b.quietHours);
  if (b.slots !== undefined) data.slots = JSON.stringify(b.slots);
  const updated = await db.user.update({ where: { id: user.id }, data });
  return Response.json({ user: serializeUser(updated, true) });
}
