import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { parse, serializeUniversity } from "@/lib/server-utils";
import { provenanceBlock } from "@/lib/pipeline/serve";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  const slug = sp.get("slug");

  if (id || slug) {
    const uni = await db.university.findUnique({
      where: id ? { id } : { slug: slug! },
      include: { scholarships: true },
    });
    if (!uni) return Response.json({ error: "University not found" }, { status: 404 });
    // Pipeline block (additive, R23): field-level evidence + verification state.
    // pre-pipeline rows get state "unprocessed" and an empty provenance list —
    // the UI renders "no machine evidence yet", never a fabricated source.
    const [pipeline, programmes] = await Promise.all([
      provenanceBlock("university", uni.id, uni.pipelineState, uni.completenessScore),
      // Programmes (additive, Task 24-b): per-university academic catalogue
      // published by the discovery pipeline. Name-asc, capped at 50 — the UI
      // renders honest empty states when nothing is on record yet.
      db.programme.findMany({
        where: { universityId: uni.id },
        orderBy: { name: "asc" },
        take: 50,
      }),
    ]);
    return Response.json({
      university: serializeUniversity(uni),
      scholarships: uni.scholarships,
      pipeline,
      programmes: programmes.map((p) => ({
        id: p.id,
        universityId: p.universityId,
        name: p.name,
        level: p.level,
        field: p.field,
        language: p.language,
        durationMonths: p.durationMonths,
        tuitionIntl: p.tuitionIntl,
        currency: p.currency,
        tuitionRaw: p.tuitionRaw,
        applicationUrl: p.applicationUrl,
        deadlines: parse<{ intake: string; date: string; note: string }[]>(p.deadlines, []),
        sourceKey: p.sourceKey,
        sourceUrl: p.sourceUrl,
        pipelineState: p.pipelineState,
        firstSeenAt: p.firstSeenAt,
        lastVerifiedAt: p.lastVerifiedAt,
      })),
    });
  }

  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const country = sp.get("country") ?? "";
  const field = sp.get("field") ?? "";
  const language = sp.get("language") ?? "";
  const region = sp.get("region") ?? "";
  const tuitionMax = Number(sp.get("tuitionMax") ?? 0);
  const scholarship = sp.get("scholarship") === "1";
  const sort = sp.get("sort") ?? "rank";

  const all = await db.university.findMany({ include: { scholarships: { select: { id: true } } } });
  let items = all.map((u) => {
    const s = serializeUniversity(u);
    return { ...s, scholarshipCount: u.scholarships.length };
  });

  // Natural-language search: tokens matched across name/country/city/fields/languages/description
  if (q) {
    const tokens = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    const stop = new Set(["programs", "program", "university", "universities", "in", "for", "with", "taught", "and", "the", "affordable", "cheap", "of", "at", "a", "english"]);
    const meaningful = tokens.filter((t) => !stop.has(t));
    items = items.map((u) => {
      const hay = [u.name, u.country, u.city, u.region, u.description, u.fields.join(" "), u.languages.join(" "), u.tests.join(" ")].join(" ").toLowerCase();
      let score = 0;
      for (const t of meaningful) {
        if (hay.includes(t)) score += 10;
        if (u.name.toLowerCase().includes(t)) score += 12;
      }
      // affordability / language heuristics
      if (/(cheap|affordable|low|budget)/.test(q)) score += Math.max(0, (30000 - u.tuitionIntl) / 1500);
      if (/english/.test(q) && u.languages.some((l) => /english/i.test(l))) score += 15;
      if (/free|no tuition/.test(q) && u.tuitionIntl < 2000) score += 25;
      return { u, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.u);
  }

  if (country) items = items.filter((u) => u.country === country);
  if (region) items = items.filter((u) => u.region === region);
  if (field) items = items.filter((u) => u.fields.some((f) => f.toLowerCase().includes(field.toLowerCase())));
  if (language) items = items.filter((u) => u.languages.some((l) => l.toLowerCase().includes(language.toLowerCase())));
  if (tuitionMax > 0) items = items.filter((u) => u.tuitionIntl <= tuitionMax);
  if (scholarship) items = items.filter((u) => u.scholarshipCount > 0);

  if (sort === "tuition-asc") items.sort((a, b) => a.tuitionIntl - b.tuitionIntl);
  else if (sort === "tuition-desc") items.sort((a, b) => b.tuitionIntl - a.tuitionIntl);
  else if (sort === "name") items.sort((a, b) => a.name.localeCompare(b.name));
  else items.sort((a, b) => (a.ranking || 999) - (b.ranking || 999));

  const countries = [...new Set(all.map((u) => u.country))].sort();
  const regions = [...new Set(all.map((u) => u.region))].filter(Boolean).sort();
  const languages = [...new Set(all.flatMap((u) => parse<string[]>(u.languages, [])))].sort();

  // Pagination (additive, R23): the pipeline publishes 100s of universities, so
  // the Atlas can page. Defaults preserve the historic 120-row contract.
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 120), 1), 500);
  const offset = Math.max(Number(sp.get("offset") ?? 0), 0);

  return Response.json({ universities: items.slice(offset, offset + limit), total: items.length, countries, regions, languages, offset, limit });
}
