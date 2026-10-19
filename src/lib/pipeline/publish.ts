import { db } from "@/lib/db";
import {
  safeText,
  slugifyForUni,
  parseIsoDate,
  parseMoney,
  toUSDDisplay,
  completenessUni,
  completenessSch,
  normalizeName,
} from "./normalize";
import { domainOf, isSafeUrl } from "./url-policy";
import {
  findExistingUniversity,
  findExistingScholarship,
  hasNameOnlyUniversityMatch,
  recordHash,
  providerEntityKeys,
} from "./entity-resolution";
import { writeProvenance } from "./provenance-writer";
import type { PublishResult, UniRecord, ScholarshipRecord, FieldClaim, ProgrammeExtract } from "./types";

/**
 * UniPath Data Pipeline — the publication gate.
 *
 * One staged PipelineObservation goes in; a verdict comes out:
 *   published / updated — live row created or merged (provenanced, idempotent)
 *   skipped             — identical re-publish (contentHash hit) or nothing to do
 *   quarantined         — below min publish bar, tier-3 lead without
 *                         corroboration, or ambiguous identity — stays staged
 *   rejected            — unusable/unsafe record
 *
 * Invariants: never fabricate (absent stays default); never null out existing
 * data on weak evidence (tier rules); verifiedAt keeps human semantics (never
 * set by the pipeline); conflicts preserve BOTH provenance rows and flag
 * needs_review instead of overwriting.
 */

/** Safe-URL guard for publishable links — delegates to the shared SSRF
 *  policy (url-policy.isSafeUrl): public http(s) addresses only. */
export function isSafeHttpUrl(u: string): boolean {
  return !!u && isSafeUrl(u).ok;
}

/* ————— university-ness classification ————— */

/**
 * Positive patterns across the major degree-granting naming traditions.
 * International by design: universities worldwide use these stems.
 */
const UNI_LIKE = [
  "university", "universitat", "universite", "universidad", "universidade",
  "universita", "universitet", "universitas", "universiteit", "univerzitet",
  "universytet", "universitatea", "univerzita", "egyetem", "universiti",
  "universiteti", "университет", "унiверситет", "университеті", "институт",
  "college", "institute of technology", "technological university",
  "polytechnic", "polytechnique", "institut national", "institut polytechnique",
  "hogeschool", "hogeskol", "korkeakoulu", "ammattikorkeakoulu",
  "akademia", "akademie", "akademi", "academy of",
  "jamia", "vidyapith", "vidyalaya", "mahavidyalaya", "deemed university",
  "indian institute", "indian institute of",
  "technical university", "technology institute", "instituto tecnologico",
  "facult", "graduate school of", "school of higher",
  "conservatoire", "conservatory of music",
  "etudes superieures", "wyzsza szkola", "beykent", "universitea",
];

/** Phrases that disqualify even when a positive pattern accidentally matches
 *  (e.g. "University School District", "Ministry of University Affairs"). */
const UNI_EXCLUDE = [
  "school district", "public schools", "high school", "secondary school",
  "primary school", "elementary school", "kindergarten", "k-12", "k12",
  "ministry", "department of education", "board of education", "board of",
  "district school", "school corporation", "educational service",
  "education service", "school system", "community college district",
  "vocational school district", "regional office of education",
  "education agency", "education bureau", "school board",
  "education network", "college board", "education group",
  "accreditation council", "teachers college record",
];

/**
 * True when the name reads like a degree-granting institution. Deterministic,
 * offline, honest: this is a first-pass precision filter — everything it
 * misses stays staged under "education-entity-needs-review" for a human.
 */
export function isUniversityLike(name: string): boolean {
  const n = normalizeName(name);
  if (!n) return false;
  if (UNI_EXCLUDE.some((x) => n.includes(normalizeName(x)))) return false;
  return UNI_LIKE.some((x) => n.includes(normalizeName(x)));
}

/** Staging convention: observation.raw is either `{ record, claims }` (the
 *  engine's preferred wrapper) or the bare record; claims may also ride
 *  inside the record under a reserved `__claims` key. */
function parseStaged(raw: string): { record: UniRecord | ScholarshipRecord | null; claims: FieldClaim[] } {
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (j && typeof j === "object" && j.record && typeof j.record === "object") {
      const claims = Array.isArray(j.claims) ? (j.claims as FieldClaim[]) : [];
      return { record: j.record as unknown as UniRecord | ScholarshipRecord, claims };
    }
    const rec = j as Record<string, unknown>;
    if (Array.isArray(rec.__claims)) {
      const claims = rec.__claims as FieldClaim[];
      const { __claims: _drop, ...rest } = rec;
      return { record: rest as unknown as UniRecord | ScholarshipRecord, claims };
    }
    return { record: j as unknown as UniRecord | ScholarshipRecord, claims: [] };
  } catch {
    return { record: null, claims: [] };
  }
}

async function uniqueSlug(base: string): Promise<string> {
  const root = safeText(base, 120).replace(/-+$/, "") || "university";
  let candidate = root;
  let i = 1;
  while (i < 200 && (await db.university.findUnique({ where: { slug: candidate }, select: { id: true } }))) {
    i += 1;
    candidate = `${root}-${i}`;
  }
  return candidate;
}

/** Best (lowest) provenance tier already recorded for a field, plus whether
 *  the incoming source itself owns one of those rows (self-update → always
 *  allowed to revise its own statement). No rows → tier 2: seed-era data was
 *  human-reviewed, so pipeline claims never silently downgrade it. */
async function tierForField(
  entityType: "university" | "scholarship",
  entityId: string,
  field: string,
  sourceKey: string,
): Promise<{ tier: number; ownedBySource: boolean }> {
  const rows = await db.fieldProvenance.findMany({
    where: { entityType, entityId, field },
    select: { sourceKey: true },
  });
  if (!rows.length) return { tier: 2, ownedBySource: false };
  const keys = [...new Set(rows.map((r) => r.sourceKey))];
  const sources = await db.pipelineSource.findMany({
    where: { key: { in: keys } },
    select: { key: true, tier: true },
  });
  const tiers = sources.map((s) => s.tier);
  return {
    tier: tiers.length ? Math.min(...tiers) : 99,
    ownedBySource: keys.includes(sourceKey),
  };
}

function appendConflict(existingNote: string, conflicts: string[]): string {
  const merged = [...(existingNote ? existingNote.split(" ; ") : []), ...conflicts]
    .slice(-20)
    .join(" ; ");
  return merged.length > 1000 ? merged.slice(-1000) : merged;
}

async function bumpYield(sourceId: string): Promise<void> {
  await db.pipelineSource.update({ where: { id: sourceId }, data: { recordsYielded: { increment: 1 } } });
}

/** Tier-3 leads pass the gate only when corroborated by Tier-1/2 evidence:
 *  (a) a tier≤2 published observation with a matching entityKey (provider ids,
 *  or the web:<domain> key resolving to a live university domain), or
 *  (b) a direct match against an existing live university. */
export async function hasCorroboration(rec: UniRecord): Promise<boolean> {
  const keys = providerEntityKeys(rec);
  if (keys.length) {
    const obs = await db.pipelineObservation.findFirst({
      where: {
        entityType: "university",
        entityKey: { in: keys },
        publishedId: { not: "" },
        source: { tier: { lte: 2 } },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (obs) return true;
  }
  if (rec.website) {
    const d = domainOf(rec.website);
    if (d) {
      const rows = await db.university.findMany({
        where: { website: { not: "" } },
        select: { website: true },
        take: 5000,
      });
      if (rows.some((r) => domainOf(r.website) === d)) return true;
    }
  }
  return false;
}

function jsonArr(s: string): string[] {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function uniCompleteness(row: {
  name: string; country: string; city: string; website: string; founded: number;
  lat: number; lng: number; languages: string; fields: string; deadlines: string; tests: string;
}): number {
  try {
    return completenessUni({
      name: row.name,
      country: row.country,
      city: row.city,
      website: row.website,
      founded: row.founded || null,
      lat: row.lat || null,
      lng: row.lng || null,
      degrees: [],
      languages: jsonArr(row.languages),
      fields: jsonArr(row.fields),
      tuitionIntl: 0,
      deadlines: jsonArr(row.deadlines),
      tests: jsonArr(row.tests),
    });
  } catch {
    return 0;
  }
}

function schCompleteness(row: {
  name: string; provider: string; url: string; levels: string; countryEligibility: string;
  deadline: Date | null; amount: number; description: string;
}): number {
  try {
    return completenessSch({
      name: row.name,
      provider: row.provider,
      url: row.url,
      levels: jsonArr(row.levels),
      countryEligibility: jsonArr(row.countryEligibility),
      deadline: row.deadline ? row.deadline.toISOString().slice(0, 10) : null,
      amount: row.amount || null,
      description: row.description || undefined,
      benefits: [],
    });
  } catch {
    return 0;
  }
}

function asNum(v: string): number | null {
  if (v === "" || v === undefined || v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Generic scalar merge decision. Values are compared in string form. */
async function decideMerge(
  entityType: "university" | "scholarship",
  entityId: string,
  field: string,
  incoming: string | number | null,
  existingStr: string,
  isDefault: boolean,
  incomingTier: number,
  sourceKey: string,
): Promise<{ write: boolean; conflict?: string }> {
  if (incoming === null || incoming === undefined || incoming === "") return { write: false };
  if (isDefault) return { write: true };
  if (String(existingStr) === String(incoming)) return { write: false }; // equal — provenance refresh only
  const { tier, ownedBySource } = await tierForField(entityType, entityId, field, sourceKey);
  if (ownedBySource || incomingTier < tier) return { write: true };
  return {
    write: false,
    conflict: `conflict:${field}:existing=${String(existingStr).slice(0, 80)}:incoming=${String(incoming).slice(0, 80)}`,
  };
}

// ---------------------------------------------------------------- university

async function publishUniversity(
  obsId: string,
  uni: UniRecord,
  claims: FieldClaim[],
  source: { id: string; key: string; tier: number },
  obsNote: string,
): Promise<PublishResult> {
  const name = safeText(uni.name, 200);
  const websiteOk = !!uni.website && isSafeHttpUrl(uni.website);
  const tier3 = source.tier >= 3;

  // ---- 1. validation
  if (tier3) {
    // Relaxed bar for discovery leads: identity is name + website; country
    // must come from the corroborating Tier-1/2 source.
    if (!name || !websiteOk) {
      await db.pipelineObservation.update({
        where: { id: obsId },
        data: { status: "rejected", rejectReason: "invalid-lead-record" },
      });
      return { action: "rejected", reason: "tier-3 lead needs usable name + website" };
    }
  } else if (!name || !uni.country || !uni.countryCode || !websiteOk) {
    const missing = [
      !name && "name", !uni.country && "country",
      !uni.countryCode && "countryCode", !websiteOk && "website(safe)",
    ].filter(Boolean).join(",");
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "rejected", rejectReason: `invalid-record:${missing}` },
    });
    return { action: "rejected", reason: `university below publish bar (missing ${missing})` };
  }

  // ---- 2. university-ness classification (spec: "Do not treat every training
  // provider, online course provider, unaccredited organization, or similarly
  // named entity as a university.")
  // OpenAlex/ROR type:education contains schools, districts and ministries.
  // A record from those registries publishes as a university only when its
  // name reads like a degree-granting institution AND carries no hard-
  // exclusion phrase; otherwise it is quarantined (staged, hidden) for review.
  if (!tier3 && !isUniversityLike(name)) {
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "quarantined", rejectReason: "education-entity-needs-review" },
    });
    return { action: "quarantined", reason: "education-entity-needs-review" };
  }

  // ---- 2b. tier rule for tier-3 leads
  if (tier3 && !(await hasCorroboration(uni))) {
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "quarantined", rejectReason: "tier3-lead-needs-corroboration" },
    });
    return { action: "quarantined", reason: "tier3-lead-needs-corroboration" };
  }

  const hash = recordHash(uni);
  const existing = await findExistingUniversity(uni);
  if (!existing && (await hasNameOnlyUniversityMatch(uni))) {
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "quarantined", rejectReason: "ambiguous-identity" },
    });
    return { action: "quarantined", reason: "ambiguous-identity (name-only match)" };
  }

  // description may ride in the adapter's raw payload (e.g. schema:description)
  const rawDesc =
    uni.raw && typeof uni.raw === "object" && typeof (uni.raw as Record<string, unknown>).description === "string"
      ? safeText((uni.raw as Record<string, unknown>).description as string, 1000)
      : "";

  const descClaim = (): FieldClaim => ({
    entityKey: uni.entityKey,
    entityType: "university",
    field: "description",
    value: rawDesc,
    rawValue: rawDesc,
    sourceUrl: uni.sourceUrl,
    method: claims[0]?.method ?? "html",
    confidence: "medium",
  });

  if (!existing) {
    // A corroborated tier-3 lead with no live match must not create rows —
    // its identity evidence is too thin on its own.
    if (tier3) {
      await db.pipelineObservation.update({
        where: { id: obsId },
        data: { status: "quarantined", rejectReason: "tier3-lead-needs-corroboration" },
      });
      return { action: "quarantined", reason: "tier3-lead-needs-corroboration" };
    }

    // ---- 3. create (unique slug, provenance, completeness)
    const slug = await uniqueSlug(slugifyForUni(name, uni.countryCode));
    const created = await db.university.create({
      data: {
        slug,
        name,
        country: safeText(uni.country, 100),
        countryCode: uni.countryCode.toUpperCase(),
        city: safeText(uni.city ?? "", 100),
        region: safeText(uni.region ?? "", 100),
        website: uni.website ?? "",
        description: rawDesc,
        founded: typeof uni.founded === "number" && uni.founded > 0 ? Math.round(uni.founded) : 0,
        lat: typeof uni.lat === "number" ? uni.lat : 0,
        lng: typeof uni.lng === "number" ? uni.lng : 0,
        languages: JSON.stringify((uni.languages ?? []).slice(0, 20).map((l) => safeText(l, 50))),
        fields: JSON.stringify((uni.fields ?? []).slice(0, 20).map((f) => safeText(f, 80))),
        source: `Pipeline: ${source.key}`,
        verifiedAt: null, // human semantics — NEVER set by the pipeline
        pipelineState: source.tier <= 2 && claims.length >= 3 ? "machine-verified" : "provisional",
      },
    });
    const allClaims = rawDesc && !claims.some((c) => c.field === "description") ? [...claims, descClaim()] : claims;
    await writeProvenance("university", created.id, allClaims, source.key);
    await db.university.update({
      where: { id: created.id },
      data: { completenessScore: uniCompleteness(created) },
    });
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "published", publishedId: created.id, publishNote: "created", contentHash: hash },
    });
    await bumpYield(source.id);
    const written = ["slug", "name", "country", "countryCode", "city", "region", "website", "founded", "location"];
    if (rawDesc) written.push("description");
    return { action: "published", entityId: created.id, reason: `created from ${source.key}`, fieldsWritten: written };
  }

  // ---- merge into existing (tier rules; conflicts preserved, never clobbered)
  const fieldsWritten: string[] = [];
  const conflicts: string[] = [];
  const upd: Record<string, string | number> = {};

  const consider = async (
    field: string,
    hasClaim: boolean,
    incoming: string | number | null,
    existingStr: string,
    isDefault: boolean,
  ): Promise<void> => {
    if (!hasClaim) return;
    const d = await decideMerge("university", existing.id, field, incoming, existingStr, isDefault, source.tier, source.key);
    if (d.write && incoming !== null) {
      upd[field] = incoming;
      fieldsWritten.push(field);
    } else if (d.conflict) {
      conflicts.push(d.conflict);
    }
  };

  const byField = new Map(claims.map((c) => [c.field, c] as const));
  if (byField.get("name")) await consider("name", true, safeText(String(byField.get("name")!.value), 200), existing.name, false);
  const siteClaim = byField.get("website");
  if (siteClaim && isSafeHttpUrl(safeText(siteClaim.value, 500))) {
    await consider("website", true, safeText(siteClaim.value, 500), existing.website, existing.website === "");
  }
  if (byField.get("country")) await consider("country", true, safeText(String(byField.get("country")!.value), 100), existing.country, existing.country === "");
  const ccClaim = byField.get("countryCode");
  if (ccClaim) {
    const cc = safeText(String(ccClaim.value), 2).toUpperCase();
    await consider("countryCode", true, cc, existing.countryCode, existing.countryCode === "");
  }
  if (byField.get("city")) await consider("city", true, safeText(String(byField.get("city")!.value), 100), existing.city, existing.city === "");
  if (byField.get("description") || rawDesc) {
    await consider("description", true, rawDesc || safeText(String(byField.get("description")!.value), 1000), existing.description, existing.description === "");
  }
  const foundedClaim = byField.get("founded");
  if (foundedClaim) {
    const n = asNum(String(foundedClaim.value));
    await consider("founded", true, n && n >= 800 && n <= 2030 ? Math.round(n) : null, String(existing.founded), !existing.founded);
  }
  const locClaim = byField.get("location");
  if (locClaim) {
    const [latS, lngS] = safeText(String(locClaim.value), 60).split(",");
    const lat = asNum((latS ?? "").trim());
    const lng = asNum((lngS ?? "").trim());
    if (lat !== null && lng !== null) {
      const d = await decideMerge("university", existing.id, "location", `${lat},${lng}`, `${existing.lat},${existing.lng}`, !existing.lat && !existing.lng, source.tier, source.key);
      if (d.write) {
        upd.lat = lat;
        upd.lng = lng;
        fieldsWritten.push("location");
      } else if (d.conflict) conflicts.push(d.conflict);
    }
  }

  if (Object.keys(upd).length) {
    const current = await db.university.findUnique({ where: { id: existing.id }, select: { changeLog: true } });
    let entries: unknown[] = [];
    try { entries = JSON.parse(current?.changeLog || "[]"); } catch { entries = []; }
    entries = [...entries, { date: new Date().toISOString(), summary: `Pipeline merge from ${source.key}`, fields: fieldsWritten }].slice(-50);
    await db.university.update({
      where: { id: existing.id },
      data: { ...upd, changeLog: JSON.stringify(entries) },
    });
  }

  // completeness refresh + state transition
  const refreshed = await db.university.findUnique({ where: { id: existing.id } });
  if (refreshed) {
    const data: Record<string, string | number> = { completenessScore: uniCompleteness(refreshed) };
    if (conflicts.length) data.pipelineState = "needs_review";
    else if (refreshed.pipelineState === "unprocessed") {
      data.pipelineState = source.tier <= 2 && claims.length >= 3 ? "machine-verified" : "provisional";
    }
    await db.university.update({ where: { id: existing.id }, data });
  }

  const allClaims = rawDesc && !claims.some((c) => c.field === "description") ? [...claims, descClaim()] : claims;
  await writeProvenance("university", existing.id, allClaims, source.key);

  await db.pipelineObservation.update({
    where: { id: obsId },
    data: {
      status: "published",
      publishedId: existing.id,
      publishNote: appendConflict(obsNote, conflicts),
      contentHash: hash,
    },
  });
  await bumpYield(source.id);

  return fieldsWritten.length
    ? { action: "updated", entityId: existing.id, reason: `merged ${fieldsWritten.join(",")}`, fieldsWritten }
    : { action: "skipped", entityId: existing.id, reason: conflicts.length ? conflicts.join(" ; ") : "no-field-changes" };
}

// --------------------------------------------------------------- scholarship

function calcAmountUSD(rec: ScholarshipRecord): { usd: number; raw: string } {
  if (rec.amountRaw) {
    const m = parseMoney(rec.amountRaw);
    if (m.amount !== null) {
      const usd = toUSDDisplay(m.amount, m.currency);
      return { usd: usd !== null ? Math.round(usd) : 0, raw: rec.amountRaw };
    }
    return { usd: 0, raw: rec.amountRaw };
  }
  if (typeof rec.amount === "number" && rec.amount > 0) {
    return { usd: Math.round(rec.amount), raw: String(rec.amount) };
  }
  return { usd: 0, raw: "" };
}

const SCH_KINDS = new Set(["merit", "need", "field", "country", "athletic"]);

async function publishScholarship(
  obsId: string,
  sch: ScholarshipRecord,
  claims: FieldClaim[],
  source: { id: string; key: string; tier: number },
  obsNote: string,
): Promise<PublishResult> {
  const name = safeText(sch.name, 200);
  const provider = safeText(sch.provider, 200);
  const urlOk = !!sch.url && isSafeHttpUrl(sch.url);
  const description = safeText(sch.description ?? "", 2000);
  const levels = (sch.levels ?? []).filter((l) => ["bachelor", "master", "phd"].includes(l));
  const benefits = (sch.benefits ?? []).map((b) => safeText(b, 300)).filter(Boolean);

  // ---- 1. min publish bar → quarantine (NOT reject: may enrich later)
  const anyOf = !!(sch.deadline || levels.length || (sch.countryEligibility ?? []).length || benefits.length || description);
  if (!name || !provider || !urlOk || !anyOf) {
    const missing = [
      !name && "name", !provider && "provider", !urlOk && "url(safe)",
      !anyOf && "anyOf(deadline,levels,countryEligibility,benefits,description)",
    ].filter(Boolean).join(",");
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "quarantined", rejectReason: "below-min-publish-bar" },
    });
    return { action: "quarantined", reason: `below-min-publish-bar (missing ${missing})` };
  }

  // ---- 2. tier rule for tier-3 scholarship records
  if (source.tier >= 3) {
    const viaObs = sch.entityKey
      ? await db.pipelineObservation.findFirst({
          where: { entityType: "scholarship", entityKey: sch.entityKey, publishedId: { not: "" }, source: { tier: { lte: 2 } } },
        })
      : null;
    const viaExisting = viaObs ? null : await findExistingScholarship(sch);
    if (!viaObs && !viaExisting) {
      await db.pipelineObservation.update({
        where: { id: obsId },
        data: { status: "quarantined", rejectReason: "tier3-lead-needs-corroboration" },
      });
      return { action: "quarantined", reason: "tier3-lead-needs-corroboration" };
    }
  }

  const hash = recordHash(sch);
  const existing = await findExistingScholarship(sch);

  const money = calcAmountUSD(sch);
  const deadlineDate = sch.deadline && (sch.deadlineKind ?? "fixed") === "fixed" ? parseIsoDate(sch.deadline) : null;

  // Provenance must always carry the ORIGINAL amount string (spec).
  const allClaims = [...claims];
  const fallbackClaim = (field: string, value: string, rawValue: string): FieldClaim => ({
    entityKey: sch.entityKey,
    entityType: "scholarship",
    field,
    value,
    rawValue,
    sourceUrl: sch.sourceUrl || sch.url,
    method: allClaims[0]?.method ?? "html",
    confidence: "medium",
  });
  if (money.raw && !allClaims.some((c) => c.field === "amount")) {
    allClaims.push(fallbackClaim("amount", money.usd ? String(money.usd) : "", money.raw));
  }
  if (deadlineDate && sch.deadline && !allClaims.some((c) => c.field === "deadline")) {
    allClaims.push(fallbackClaim("deadline", sch.deadline, sch.deadline));
  }

  if (!existing) {
    const created = await db.scholarship.create({
      data: {
        name,
        provider,
        kind: sch.kind && SCH_KINDS.has(sch.kind) ? sch.kind : "merit",
        amount: money.usd, // USD display only when the source states an amount
        deadline: deadlineDate,
        deadlineKind: sch.deadlineKind ?? (deadlineDate ? "fixed" : "unknown"),
        cycle: safeText(sch.cycle ?? "", 50),
        countryEligibility: JSON.stringify(sch.countryEligibility ?? []),
        fields: JSON.stringify(sch.fields ?? []),
        levels: JSON.stringify(levels),
        minGpa: typeof sch.minGpa === "number" && sch.minGpa > 0 ? sch.minGpa : 0,
        needsEssay: sch.needsEssay ?? false,
        description,
        url: sch.url,
        entityKey: safeText(sch.entityKey, 200),
        pipelineState: source.tier <= 2 && allClaims.length >= 3 ? "machine-verified" : "provisional",
        universityId: null, // linking is enrichment, not required at publish
      },
    });
    await writeProvenance("scholarship", created.id, allClaims, source.key);
    await db.scholarship.update({
      where: { id: created.id },
      data: { completenessScore: schCompleteness({ ...created, deadline: deadlineDate }) },
    });
    await db.pipelineObservation.update({
      where: { id: obsId },
      data: { status: "published", publishedId: created.id, publishNote: "created", contentHash: hash },
    });
    await bumpYield(source.id);
    return {
      action: "published",
      entityId: created.id,
      reason: `created from ${source.key}`,
      fieldsWritten: ["name", "provider", "url", "deadline", "description"],
    };
  }

  // ---- merge (scalar fields covered by claims; arrays are create-time)
  const fieldsWritten: string[] = [];
  const conflicts: string[] = [];
  const upd: Record<string, string | number | Date> = {};

  const consider = async (
    field: string,
    incoming: string | number | Date | null,
    existingStr: string,
    isDefault: boolean,
  ): Promise<void> => {
    if (incoming === null || incoming === undefined || incoming === "") return;
    const incomingStr = incoming instanceof Date ? incoming.toISOString() : String(incoming);
    const d = await decideMerge("scholarship", existing.id, field, incomingStr, existingStr, isDefault, source.tier, source.key);
    if (d.write) {
      upd[field] = incoming;
      fieldsWritten.push(field);
    } else if (d.conflict) {
      conflicts.push(d.conflict);
    }
  };

  const byField = new Map(allClaims.map((c) => [c.field, c] as const));
  if (byField.get("deadline") && deadlineDate) {
    await consider("deadline", deadlineDate, existing.deadline ? existing.deadline.toISOString() : "", !existing.deadline);
  }
  if (byField.get("amount") && money.raw) {
    await consider("amount", money.usd, String(existing.amount), !existing.amount);
  }
  if (typeof sch.minGpa === "number" && sch.minGpa > 0 && byField.get("minGpa")) {
    await consider("minGpa", sch.minGpa, String(existing.minGpa), !existing.minGpa);
  }
  if (byField.get("description") && description) {
    await consider("description", description, existing.description, existing.description === "");
  }

  if (Object.keys(upd).length) {
    await db.scholarship.update({ where: { id: existing.id }, data: upd });
  }

  const refreshed = await db.scholarship.findUnique({ where: { id: existing.id } });
  if (refreshed) {
    const data: Record<string, string | number> = {
      completenessScore: schCompleteness(refreshed),
    };
    if (conflicts.length) data.pipelineState = "needs_review";
    else if (refreshed.pipelineState === "unprocessed") {
      data.pipelineState = source.tier <= 2 && allClaims.length >= 3 ? "machine-verified" : "provisional";
    }
    await db.scholarship.update({ where: { id: existing.id }, data });
  }

  await writeProvenance("scholarship", existing.id, allClaims, source.key);
  await db.pipelineObservation.update({
    where: { id: obsId },
    data: {
      status: "published",
      publishedId: existing.id,
      publishNote: appendConflict(obsNote, conflicts),
      contentHash: hash,
    },
  });
  await bumpYield(source.id);

  return fieldsWritten.length
    ? { action: "updated", entityId: existing.id, reason: `merged ${fieldsWritten.join(",")}`, fieldsWritten }
    : { action: "skipped", entityId: existing.id, reason: conflicts.length ? conflicts.join(" ; ") : "no-field-changes" };
}

// ------------------------------------------------------------------ entrance

/**
 * Publish (or verdict) one staged observation. Idempotent; each step is a
 * single-row write so failures leave the observation in its prior state.
 */
export async function publishObservation(observationId: string): Promise<PublishResult> {
  const obs = await db.pipelineObservation.findUnique({
    where: { id: observationId },
    include: { source: true },
  });
  if (!obs) return { action: "rejected", reason: "observation-not-found" };
  const source = { id: obs.source.id, key: obs.source.key, tier: obs.source.tier };

  const { record, claims } = parseStaged(obs.raw);
  if (!record || typeof record !== "object" || !record.name) {
    await db.pipelineObservation.update({
      where: { id: obs.id },
      data: { status: "rejected", rejectReason: "unparseable-record" },
    });
    return { action: "rejected", reason: "unparseable-record" };
  }

  // idempotence: identical re-publish of an already-published observation
  const hash = recordHash(record);
  if (obs.status === "published" && obs.contentHash && obs.contentHash === hash) {
    return { action: "skipped", entityId: obs.publishedId || undefined, reason: "unchanged (same contentHash)" };
  }

  if (obs.entityType === "scholarship" || "provider" in record) {
    return publishScholarship(obs.id, record as ScholarshipRecord, claims, source, obs.publishNote);
  }
  return publishUniversity(obs.id, record as UniRecord, claims, source, obs.publishNote);
}

// ------------------------------------------------------------- programmes

/**
 * Publish one extracted programme row against a known university (spec §11).
 * Mini-gate: name required, honest defaults for unknowns, dedup per
 * (universityId, entityKey). Tuition stays 0 unless the source stated a
 * parseable figure — "not published" is never turned into a number.
 */
export async function publishProgramme(
  universityId: string,
  extract: ProgrammeExtract,
  sourceKey: string,
  sourceUrl: string,
): Promise<{ action: "published" | "updated" | "skipped" | "rejected"; id?: string; reason: string }> {
  const name = String(extract.name ?? "").trim().slice(0, 200);
  if (!name) return { action: "rejected", reason: "missing-name" };
  const uni = await db.university.findUnique({ where: { id: universityId }, select: { id: true } });
  if (!uni) return { action: "rejected", reason: "unknown-university" };

  const entityKey = `prog:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`;
  const level = ["bachelor", "master", "phd"].includes(extract.level) ? extract.level : extract.level ? "other" : "";
  // tuition: only a real parsed USD figure counts; display FX is display-only
  const money = parseMoney(`${extract.tuitionRaw}`);
  const usd = money.amount !== null && money.amount > 0 ? toUSDDisplay(money.amount, money.currency) : null;
  const data = {
    name,
    level,
    field: String(extract.field ?? "").slice(0, 120),
    language: String(extract.language ?? "").slice(0, 60),
    durationMonths: 0,
    tuitionIntl: usd && usd > 0 ? Math.round(usd) : 0,
    tuitionRaw: String(extract.tuitionRaw ?? "").slice(0, 120),
    applicationUrl: String(extract.applicationUrl ?? "").slice(0, 500),
    sourceKey: String(sourceKey ?? "").slice(0, 100),
    sourceUrl: String(sourceUrl ?? "").slice(0, 500),
    lastVerifiedAt: new Date(),
  };

  const existing = await db.programme.findUnique({
    where: { universityId_entityKey: { universityId, entityKey } },
    select: { id: true, tuitionIntl: true, applicationUrl: true, lastVerifiedAt: true },
  });
  if (!existing) {
    const row = await db.programme.create({
      data: { universityId, entityKey, ...data, currency: "USD", pipelineState: "provisional" },
      select: { id: true },
    });
    return { action: "published", id: row.id, reason: "created" };
  }
  const changed =
    existing.tuitionIntl !== data.tuitionIntl ||
    (data.applicationUrl && existing.applicationUrl !== data.applicationUrl);
  await db.programme.update({ where: { id: existing.id }, data });
  return changed
    ? { action: "updated", id: existing.id, reason: "fields-changed" }
    : { action: "skipped", id: existing.id, reason: "unchanged" };
}
