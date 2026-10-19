/**
 * UniPath Data Pipeline — generic HTML extractors (spec §7.2).
 *
 * Shared, deterministic, evidence-preserving extraction used by:
 *  - the official-site adapter's "pages" stage (university-specific
 *    scholarship/financial-aid pages discovered by the entity channel),
 *  - parser-config execution fallbacks,
 *  - programme extraction from JSON-LD Course/OfferingCatalog.
 *
 * Every value keeps the literal source fragment as evidence; unknown stays
 * absent. No LLM involvement — pure regex/structure parsing.
 */
import { safeText, parseDeadline, parseMoney } from "../normalize";
import { normalizeUrlWithBase, domainOf, sameRegistrableDomain } from "../url-policy";
import type { FieldClaim, ScholarshipRecord } from "../types";

/* ————— text helpers (same contracts as the portal adapter) ————— */

export function textOf(html: string): string {
  // Block boundaries become sentence boundaries — otherwise dl/dt/dd and
  // table cells glue into one unparseable line ("Deadline: X Amount: Y").
  // safeText collapses ALL whitespace, so lines are sanitized individually
  // and re-joined with newlines to preserve the block structure.
  const stripped = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/(p|div|li|dt|dd|tr|td|th|h[1-6]|section|article|blockquote)\s*>/gi, "\n")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return stripped
    .split("\n")
    .map((l) => safeText(l, 2000))
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
}

export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

/** Merge "Label:" lines with the following line (dt/dd + table structures). */
export function mergeLabelLines(sentences: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (/[:：]s*$/.test(s) && i + 1 < sentences.length) {
      out.push(`${s} ${sentences[i + 1]}`);
      i += 1;
    } else out.push(s);
  }
  return out;
}

export function firstSentence(sentences: string[], re: RegExp): string {
  return sentences.find((s) => re.test(s)) ?? "";
}

/** Literal-appearing evidence window around the needle in the raw body. */
export function evidenceFor(body: string, needle: string, max = 300): string {
  if (!needle) return "";
  const idx = body.indexOf(needle);
  if (idx < 0) return "";
  const start = Math.max(0, idx - 100);
  return safeText(body.slice(start, idx + needle.length + 100), max);
}

export function firstTagText(html: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i");
  return safeText(re.exec(html)?.[1] ?? "", 300);
}

export function metaContent(html: string, key: string): string {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${esc}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0] ?? "";
  return safeText(/content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "", 500);
}

export function extractJsonLd(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && nodes.length < 20) {
    try {
      const parsed: unknown = JSON.parse(m[1].trim());
      const queue: unknown[] = [parsed];
      while (queue.length && nodes.length < 100) {
        const cur = queue.shift(); // FIFO → document order (stable extraction)
        if (Array.isArray(cur)) queue.push(...cur);
        else if (cur && typeof cur === "object") {
          const obj = cur as Record<string, unknown>;
          nodes.push(obj);
          if (obj["@graph"]) queue.push(obj["@graph"]);
        }
      }
    } catch {
      // malformed block — skipped honestly
    }
  }
  return nodes;
}

export function jsonLdType(node: Record<string, unknown>): string {
  const t = node["@type"];
  if (typeof t === "string") return t.toLowerCase();
  if (Array.isArray(t)) return t.map(String).join(",").toLowerCase();
  return "";
}

export function slugOf(s: string): string {
  return String(s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/* ————— levels ————— */

export function levelsFromSentence(sentence: string): string[] {
  const out: string[] = [];
  const s = sentence.toLowerCase();
  if (/\bundergraduate\b|\bbachelor/.test(s)) out.push("bachelor");
  if (/\bmaster\b|\bgraduate(?!d)\b(?=.*master)/.test(s) && !out.includes("master")) out.push("master");
  if (/\bphd\b|\bdoctoral\b|\bdoctorate\b/.test(s)) out.push("phd");
  return out;
}

/**
 * Generic scholarship extraction from one detail page. Deterministic; the
 * provider name comes from the caller (site name / organization), never
 * guessed from prose.
 */
export function extractScholarshipFromHtml(
  html: string,
  url: string,
  provider: string,
  now: Date,
): { record: ScholarshipRecord | null; claims: FieldClaim[] } {
  const body = html;
  const bodyText = textOf(body);
  const sentences = mergeLabelLines(sentencesOf(bodyText));

  const jsonLd = extractJsonLd(body);
  const schNode = jsonLd.find((n) => jsonLdType(n).includes("scholarship"));

  // name: JSON-LD > h1 > og:title > <title>
  let name = "";
  let nameMethod: "jsonld" | "html" = "html";
  let nameNeedle = "";
  if (schNode && typeof schNode.name === "string" && safeText(schNode.name, 200)) {
    name = safeText(schNode.name, 200);
    nameMethod = "jsonld";
  } else {
    name = firstTagText(body, "h1") || metaContent(body, "og:title") || firstTagText(body, "title");
    nameNeedle = name;
  }
  if (!name) return { record: null, claims: [] };

  // description: JSON-LD > meta description
  let description = "";
  let descMethod: "jsonld" | "html" = "html";
  let descNeedle = "";
  const metaDesc = metaContent(body, "description");
  if (schNode && typeof schNode.description === "string" && safeText(schNode.description, 1000)) {
    description = safeText(schNode.description, 1000);
    descMethod = "jsonld";
  } else if (metaDesc) {
    description = metaDesc;
    descNeedle = metaDesc;
  }

  const dlSentence = firstSentence(sentences, /deadline|apply by|closing date|applications? close| aplica | bewerbungsfrist | date limite | 締切/i);
  const parsedDeadline = dlSentence ? parseDeadline(dlSentence, { now }) : null;

  const moneySentence = firstSentence(sentences, /\baward\b|\bworth\b|\bstipend\b|\bamount\b|\bfunded\b|\ballowance\b|\bcovers?\b/i);
  const parsedMoney = moneySentence ? parseMoney(moneySentence) : null;

  const levelSentence = firstSentence(sentences, /\bmaster\b|\bundergraduate\b|\bphd\b|\bdoctoral\b|\bbachelor\b/i);
  const levels = levelSentence ? levelsFromSentence(levelSentence) : [];

  // eligibility: sentence stating who may apply — kept verbatim
  const eligSentence = firstSentence(sentences, /eligible|eligibility|must be|applicants must|open to|who can apply/i);

  const domain = domainOf(url);
  const entityKey = `urlkey:${domain}:${slugOf(name) || "page"}`;
  const rec: ScholarshipRecord = {
    entityKey,
    name,
    provider,
    ...(levels.length ? { levels } : {}),
    ...(parsedMoney && parsedMoney.amount !== null
      ? { amount: null, amountRaw: parsedMoney.raw, currency: parsedMoney.currency || undefined }
      : {}),
    ...(parsedDeadline?.iso ? { deadline: parsedDeadline.iso, deadlineKind: parsedDeadline.kind } : {}),
    ...(parsedDeadline && parsedDeadline.kind !== "unknown" && !parsedDeadline.iso ? { deadlineKind: parsedDeadline.kind } : {}),
    ...(parsedDeadline?.cycle ? { cycle: parsedDeadline.cycle } : {}),
    url,
    ...(description ? { description } : {}),
    ...(eligSentence ? { raw: { eligibility: safeText(eligSentence, 300) } } : {}),
    sourceUrl: url,
  };
  if (rec.raw && Object.keys(rec.raw).length === 0) delete rec.raw;

  const claims: FieldClaim[] = [];
  const mkClaim = (
    field: string,
    value: string,
    rawValue: string,
    method: "jsonld" | "html",
    confidence: "medium" | "low",
    needle: string,
  ): FieldClaim | null => {
    if (!value) return null;
    return {
      entityKey,
      entityType: "scholarship",
      field,
      value: safeText(value, 500),
      rawValue: safeText(rawValue, 500),
      sourceUrl: url,
      evidence: evidenceFor(body, needle) || safeText(needle, 300),
      method,
      confidence,
    };
  };

  const nameClaim = mkClaim("name", name, name, nameMethod, "medium", nameNeedle || name);
  if (nameClaim) claims.push(nameClaim);
  if (description) {
    const c = mkClaim("description", description, description, descMethod, "medium", descNeedle || description.slice(0, 120));
    if (c) claims.push(c);
  }
  if (parsedDeadline && (parsedDeadline.iso || parsedDeadline.kind !== "unknown") && dlSentence) {
    const c = mkClaim("deadline", parsedDeadline.iso ?? parsedDeadline.kind, dlSentence, "html", "low", dlSentence);
    if (c) claims.push(c);
  }
  if (parsedMoney && parsedMoney.amount !== null && moneySentence) {
    const c = mkClaim("amount", String(parsedMoney.amount), parsedMoney.raw, "html", "low", moneySentence);
    if (c) claims.push(c);
  }
  if (levels.length && levelSentence) {
    const c = mkClaim("levels", JSON.stringify(levels), levelSentence, "html", "medium", levelSentence);
    if (c) claims.push(c);
  }
  if (eligSentence) {
    const c = mkClaim("eligibility", safeText(eligSentence, 300), eligSentence, "html", "low", eligSentence);
    if (c) claims.push(c);
  }

  return { record: rec, claims };
}

/* ————— programmes ————— */

/** Programme record shape (published into the Programme table). */
export interface ProgrammeExtract {
  name: string;
  level: string;
  field: string;
  language: string;
  applicationUrl: string;
  tuitionRaw: string;
}

/**
 * Extract programmes from JSON-LD Course nodes (schema.org Course) on a
 * university page. Only fields literally present are returned.
 */
export function extractProgrammesFromJsonLd(html: string, baseUrl: string, max = 12): ProgrammeExtract[] {
  const out: ProgrammeExtract[] = [];
  for (const node of extractJsonLd(html)) {
    const t = jsonLdType(node);
    if (!t.includes("course")) continue;
    const name = typeof node.name === "string" ? safeText(node.name, 200) : "";
    if (!name) continue;
    const url =
      typeof node.url === "string"
        ? normalizeUrlWithBase(node.url, baseUrl) ?? ""
        : typeof (node as { offers?: { url?: unknown } }).offers === "object" && node.offers !== null
          ? typeof ((node as { offers: { url?: unknown } }).offers as { url?: unknown }).url === "string"
            ? normalizeUrlWithBase(((node as { offers: { url?: unknown } }).offers as { url: string }).url, baseUrl) ?? ""
            : ""
          : "";
    const hay = `${name} ${t}`;
    const level = /master|\bmsc\b|m\.sc|graduate/i.test(hay)
      ? "master"
      : /bachelor|\bbsc\b|b\.sc|undergraduate/i.test(hay)
        ? "bachelor"
        : /\bphd\b|doctoral|doctorate|dphil/i.test(hay)
          ? "phd"
          : "";
    out.push({
      name,
      level,
      field: "",
      language: "",
      applicationUrl: url,
      tuitionRaw: "",
    });
    if (out.length >= max) break;
  }
  return out;
}

/** Validate cross-domain links found on a page (used by the domain-expansion channel). */
export function outboundLinks(html: string, baseUrl: string, max = 60): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < max) {
    const abs = normalizeUrlWithBase(m[1], baseUrl);
    if (!abs) continue;
    if (sameRegistrableDomain(abs, baseUrl)) continue; // outbound only
    const text = safeText(m[2].replace(/<[^>]*>/g, " "), 200);
    out.push({ url: abs, text });
  }
  return out;
}

export { domainOf };
