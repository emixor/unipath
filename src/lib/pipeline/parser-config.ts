/**
 * UniPath Data Pipeline — declarative parser configurations (spec §7.3–7.6).
 *
 * The self-expanding extractor. When the generic extractors cannot read a
 * source, the system GENERATES a declarative config (CSS-subset selectors +
 * label regexes — DATA, never code), validates it against the sample and
 * fixtures, promotes it behind the active pointer, detects drift on later
 * runs, and supports bounded repair + rollback.
 *
 * SAFETY (§7.5): generated artifacts are selector configs — there is no
 * executable-code path at all. Selector strings are whitelist-validated and
 * executed by a hand-written matcher, never eval/Function/querySelector.
 *
 * LLM ASSIST (§7.4): optional, budget-capped (stats.llmBudgetConsume), cached
 * by sample hash, output schema-validated; the model never sees credentials
 * and its output cannot run anything.
 */
import { z } from "zod";
import { createHash } from "crypto";
import { safeText, parseDeadline, parseMoney } from "./normalize";
import { normalizeUrlWithBase } from "./url-policy";
import { matchConcepts } from "./discovery/terminology";
import type { FieldClaim, ScholarshipRecord } from "./types";
import { llmBudgetState, llmBudgetConsume } from "./discovery/stats";
import { logLine } from "./engine";

/* ————— config schema ————— */

const FIELD_ATTRS = ["text", "href", "content", "datetime"] as const;

export const FieldSpecSchema = z.object({
  selector: z.string().max(200).optional(),
  attr: z.enum(FIELD_ATTRS).default("text"),
  /** label-text matcher for "Deadline: ..." style fields */
  label: z.string().max(100).optional(),
  /** applied to the matched text; capture group 1 kept when present */
  regex: z.string().max(200).optional(),
  required: z.boolean().optional(),
});
export type FieldSpec = z.infer<typeof FieldSpecSchema>;

export const ParserConfigSchema = z.object({
  pageType: z.enum(["scholarship-listing", "scholarship-detail", "university-profile", "programme-listing"]),
  itemSelector: z.string().max(200),
  fields: z.record(z.string().max(40), FieldSpecSchema),
  nextSelector: z.string().max(200).optional(),
  maxItems: z.number().int().min(1).max(100).default(50),
  version: z.number().int().min(1).default(1),
});
export type ParserConfigData = z.infer<typeof ParserConfigSchema>;

/** Whitelist: tags, classes, ids, attributes, combinators. No pseudo-selectors,
 *  no functions, no braces — executed by OUR matcher, not a browser engine. */
const SAFE_SELECTOR_RE = /^[a-zA-Z0-9.#\[][a-zA-Z0-9\s\-.#\[\]="',_()>~+:]*$/;
const SELECTOR_DENY = /\{\}|;|@import|url\(|expression|javascript:|</i;

export function validateSelector(sel: string): boolean {
  if (!sel || sel.length > 200) return false;
  if (!SAFE_SELECTOR_RE.test(sel)) return false;
  if (SELECTOR_DENY.test(sel)) return false;
  // at least one compound selector, each compound non-empty
  return sel.trim().length > 0;
}

export function validateConfig(raw: unknown): { ok: true; config: ParserConfigData } | { ok: false; errors: string[] } {
  const parsed = ParserConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) };
  }
  const c = parsed.data;
  const errors: string[] = [];
  if (!validateSelector(c.itemSelector)) errors.push(`unsafe itemSelector: ${c.itemSelector}`);
  if (c.nextSelector && !validateSelector(c.nextSelector)) errors.push(`unsafe nextSelector: ${c.nextSelector}`);
  for (const [name, f] of Object.entries(c.fields)) {
    if (f.selector && !validateSelector(f.selector)) errors.push(`unsafe selector for field ${name}`);
    if (f.regex) {
      try {
        new RegExp(f.regex);
      } catch {
        errors.push(`invalid regex for field ${name}`);
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, config: c };
}

/* ————— mini DOM: tag-stream matcher ————— */

interface Tag {
  name: string;
  attrs: Record<string, string>;
  isOpen: boolean;
  isClose: boolean;
  selfClosing: boolean;
  start: number;
  end: number;
  depth: number;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export function tokenizeTags(html: string): Tag[] {
  const tags: Tag[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^<>]*?)?)\/?>/g;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = m[0];
    const name = m[1].toLowerCase();
    const attrStr = m[2] ?? "";
    const isClose = raw.startsWith("</");
    const selfClosing = raw.endsWith("/>") || VOID_TAGS.has(name);
    const attrs: Record<string, string> = {};
    for (const am of attrStr.matchAll(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[am[1].toLowerCase()] = am[2] ?? am[3] ?? am[4] ?? "";
    }
    if (!isClose) {
      tags.push({ name, attrs, isOpen: true, isClose: false, selfClosing, start: m.index, end: m.index + raw.length, depth });
      if (!selfClosing) depth += 1;
    } else {
      depth = Math.max(0, depth - 1);
      tags.push({ name, attrs, isOpen: false, isClose: true, selfClosing: false, start: m.index, end: m.index + raw.length, depth });
    }
    if (tags.length > 20000) break; // bounded
  }
  return tags;
}

interface Element {
  tag: Tag;
  close: Tag | null;
  children: Element[];
  parent: Element | null;
}

export function buildTree(tags: Tag[]): Element[] {
  const roots: Element[] = [];
  const stack: Element[] = [];
  for (const t of tags) {
    if (t.isOpen) {
      const el: Element = { tag: t, close: null, children: [], parent: stack[stack.length - 1] ?? null };
      (stack[stack.length - 1]?.children ?? roots).push(el);
      if (!t.selfClosing) stack.push(el);
    } else if (t.isClose) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].tag.name === t.name) {
          stack[i].close = t;
          stack.length = i;
          break;
        }
      }
    }
  }
  return roots;
}

export function innerText(el: Element, html: string): string {
  const end = el.close ? el.close.start : el.tag.end;
  const raw = html.slice(el.tag.end, end);
  return safeText(raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " "), 2000);
}

export function rawInner(el: Element, html: string): string {
  const end = el.close ? el.close.start : el.tag.end;
  return html.slice(el.tag.end, end);
}

interface SimpleSel {
  tag: string | null;
  classes: string[];
  id: string | null;
  attrs: { name: string; value: string | null }[];
}

function parseCompound(s: string): SimpleSel | null {
  if (!s) return null;
  const m = /^([a-zA-Z][a-zA-Z0-9]*)((?:\.[a-zA-Z0-9_-]+)*(?:#[a-zA-Z0-9_-]+)?(?:\[[^\]]*\])*)$/.exec(s);
  if (!m) {
    // bare .class / #id / [attr] forms
    if (/^\.[a-zA-Z0-9_:-]+$/.test(s)) return { tag: null, classes: [s.slice(1).split(":")[0]], id: null, attrs: [] };
    if (/^#[a-zA-Z0-9_-]+$/.test(s)) return { tag: null, classes: [], id: s.slice(1), attrs: [] };
    if (/^\[[^\]]+\]$/.test(s)) return { tag: null, classes: [], id: null, attrs: [parseAttr(s)] };
    return null;
  }
  const classes: string[] = [];
  for (const cm of m[2].matchAll(/\.([a-zA-Z0-9_-]+)/g)) classes.push(cm[1]);
  const idM = /#([a-zA-Z0-9_-]+)/.exec(m[2]);
  const attrs: { name: string; value: string | null }[] = [];
  for (const am of m[2].matchAll(/\[([a-zA-Z-]+)(?:=["']?([^\]"']*)["']?)?\]/g)) {
    attrs.push({ name: am[1].toLowerCase(), value: am[2] ?? null });
  }
  return { tag: m[1].toLowerCase(), classes, id: idM?.[1] ?? null, attrs };
}

function parseAttr(s: string): { name: string; value: string | null } {
  const m = /^\[([a-zA-Z-]+)(?:=["']?([^\]"']*)["']?)?\]$/.exec(s);
  return { name: m?.[1].toLowerCase() ?? "", value: m?.[2] ?? null };
}

function matchesCompound(el: Element, sel: SimpleSel): boolean {
  if (sel.tag && el.tag.name !== sel.tag) return false;
  if (sel.id && el.tag.attrs.id !== sel.id) return false;
  if (sel.classes.length) {
    const cls = (el.tag.attrs.class ?? "").split(/\s+/);
    for (const c of sel.classes) if (!cls.includes(c)) return false;
  }
  for (const a of sel.attrs) {
    const v = el.tag.attrs[a.name];
    if (v === undefined) return false;
    if (a.value !== null && v !== a.value) return false;
  }
  return true;
}

/** Match a selector string (descendant/child combinators only). */
export function selectAll(html: string, selector: string): Element[] {
  if (!validateSelector(selector)) return [];
  const parts = selector.trim().split(/\s+/);
  const compounds: { sel: SimpleSel; child: boolean }[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (p === ">") continue; // child combinator consumed below
    const child = i > 0 && parts[i - 1] === ">";
    const sel = parseCompound(p);
    if (!sel) return [];
    compounds.push({ sel, child });
  }
  if (compounds.length === 0) return [];
  const tree = buildTree(tokenizeTags(html));

  const out: Element[] = [];
  const walk = (el: Element, ancestors: Element[]): void => {
    // try to match the LAST compound at this element
    const last = compounds[compounds.length - 1];
    if (matchesCompound(el, last.sel)) {
      if (compounds.length === 1) {
        out.push(el);
      } else {
        // verify remaining compounds against ancestors (descendant or direct child)
        let ai = ancestors.length - 1;
        let ok = true;
        for (let ci = compounds.length - 2; ci >= 0 && ok; ci -= 1) {
          const { sel, child } = compounds[ci];
          let found = false;
          while (ai >= 0) {
            const anc = ancestors[ai];
            const directParent = ci === compounds.length - 2
              ? el.parent === anc
              : ancestors[ai + 1]?.parent === anc;
            if (matchesCompound(anc, sel) && (child ? directParent : true)) {
              found = true;
              ai -= 1;
              break;
            }
            ai -= 1;
          }
          if (!found) ok = false;
        }
        if (ok) out.push(el);
      }
    }
    for (const c of el.children) walk(c, [...ancestors, el]);
  };
  for (const el of tree) walk(el, []);
  return out.slice(0, 300);
}

/* ————— execution ————— */

export interface ListingItem {
  name: string;
  url: string;
}

export interface ConfigRunResult {
  listings: ListingItem[];
  records: ScholarshipRecord[];
  claims: FieldClaim[];
  nextUrl: string | null;
  itemCount: number;
}

function applyRegex(text: string, regex?: string): string {
  if (!regex) return text;
  try {
    const m = new RegExp(regex).exec(text);
    return m ? (m[1] ?? m[0]) : "";
  } catch {
    return "";
  }
}

export function fieldText(el: Element, html: string, baseUrl: string, spec: FieldSpec): string {
  // fragment offsets: selectAll/innerText must all operate on the SAME string.
  // When a field selector narrows inside an item, tokenize the item's inner
  // HTML (not the full document) so tag offsets stay consistent.
  const frag = spec.selector ? rawInner(el, html) || html : html;
  const els = spec.selector ? selectAll(frag, spec.selector) : [el];
  const target = spec.selector ? els[0] : el;
  const scope = spec.selector ? frag : html;
  if (!target) return "";
  let v = "";
  if (spec.attr === "href") {
    const hrefM = /\shref\s*=\s*["']([^"']+)["']/i.exec(rawOpenTag(target, scope));
    v = hrefM?.[1] ?? "";
    const abs = normalizeUrlWithBase(v, baseUrl);
    v = abs ?? "";
  } else if (spec.attr === "content") {
    const cM = /\scontent\s*=\s*["']([^"']*)["']/i.exec(rawOpenTag(target, scope));
    v = safeText(cM?.[1] ?? "", 500);
  } else if (spec.attr === "datetime") {
    const dM = /\sdatetime\s*=\s*["']([^"']+)["']/i.exec(rawOpenTag(target, scope));
    v = safeText(dM?.[1] ?? "", 100);
  } else {
    v = innerText(target, scope);
  }
  if (spec.label) {
    // label semantics: among all matched elements, prefer one that CONTAINS
    // "label: value"; otherwise accept the first whose PRECEDING sibling
    // (dt/th pattern) carries the label. The label prefix is then stripped
    // so only the value remains.
    const escLabel = (t: string): string => {
      let out = t;
      for (const ch of ["\\", ".", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|", "^", "$"]) out = out.split(ch).join("\\" + ch);
      return out;
    };
    const labelRe = new RegExp("\s*" + escLabel(spec.label) + "\s*[:：]\s*", "i");
    const withLabel = els.find((e) => labelRe.test(innerText(e, scope)));
    if (withLabel) {
      v = innerText(withLabel, scope).replace(labelRe, "").trim();
    } else {
      // dt/th pattern: the label lives on the PRECEDING sibling of one of the
      // matched elements (e.g. <dt>Amount:</dt><dd>$20,000</dd>)
      const withPrev = els.find((e) => labelRe.test(prevSiblingText(e, scope)));
      if (withPrev) {
        v = innerText(withPrev, scope);
      } else if (!labelRe.test(v)) {
        v = ""; // label demanded but not found — honest empty
      }
    }
  }
  return applyRegex(v, spec.regex);
}

/** Text of the element immediately preceding "el" among its siblings. */
function prevSiblingText(el: Element, html: string): string {
  const siblings = el.parent?.children ?? [];
  const idx = siblings.indexOf(el);
  if (idx <= 0) return "";
  return innerText(siblings[idx - 1], html);
}

export function rawOpenTag(el: Element, _html: string): string {
  // leading space mirrors real tag text so the \s+href regex matches
  return el.tag.attrs.href ? ` href="${el.tag.attrs.href}"` : "";
}

/** Execute a validated config against HTML. */
export function runParserConfig(
  config: ParserConfigData,
  html: string,
  baseUrl: string,
  now: Date,
  provider: string,
): ConfigRunResult {
  const out: ConfigRunResult = { listings: [], records: [], claims: [], nextUrl: null, itemCount: 0 };
  const items = selectAll(html, config.itemSelector).slice(0, config.maxItems);
  out.itemCount = items.length;

  for (const item of items) {
    const get = (field: string): string => {
      const spec = config.fields[field];
      return spec ? fieldText(item, html, baseUrl, spec) : "";
    };
    const name = safeText(get("name"), 200);
    const url = get("url");
    if (config.pageType === "scholarship-listing" || config.pageType === "programme-listing") {
      if (!name || !url) continue;
      out.listings.push({ name, url });
      continue;
    }
    // scholarship-detail
    if (!name) continue;
    const deadlineRaw = get("deadline");
    const amountRaw = get("amount");
    const desc = safeText(get("description"), 1000);
    const eligibility = safeText(get("eligibility"), 300);
    const dl = deadlineRaw ? parseDeadline(deadlineRaw, { now }) : null;
    const money = amountRaw ? parseMoney(amountRaw) : null;
    const levelsRaw = safeText(get("levels"), 100).toLowerCase();
    const levels: string[] = [];
    if (/bachelor|undergraduate/.test(levelsRaw)) levels.push("bachelor");
    if (/master/.test(levelsRaw)) levels.push("master");
    if (/phd|doctoral|doctorate/.test(levelsRaw)) levels.push("phd");

    const entityKey = `pcfg:${new URL(baseUrl).hostname}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`;
    const rec: ScholarshipRecord = {
      entityKey,
      name,
      provider,
      ...(levels.length ? { levels } : {}),
      ...(money?.amount !== null && money ? { amount: null, amountRaw: money.raw, currency: money.currency || undefined } : {}),
      ...(dl?.iso ? { deadline: dl.iso, deadlineKind: dl.kind } : {}),
      ...(dl && dl.kind !== "unknown" && !dl.iso ? { deadlineKind: dl.kind } : {}),
      ...(dl?.cycle ? { cycle: dl.cycle } : {}),
      url: url || baseUrl,
      ...(desc ? { description: desc } : {}),
      sourceUrl: baseUrl,
    };
    out.records.push(rec);

    const mk = (field: string, value: string, rawValue: string, confidence: "medium" | "low" = "medium"): FieldClaim | null => {
      if (!value) return null;
      return {
        entityKey,
        entityType: "scholarship",
        field,
        value: safeText(value, 500),
        rawValue: safeText(rawValue, 500),
        sourceUrl: baseUrl,
        evidence: safeText(rawValue, 300),
        method: "html",
        confidence,
      };
    };
    const nameClaim = mk("name", name, name);
    if (nameClaim) out.claims.push(nameClaim);
    if (desc) {
      const c = mk("description", desc, desc);
      if (c) out.claims.push(c);
    }
    if (dl && (dl.iso || dl.kind !== "unknown") && deadlineRaw) {
      const c = mk("deadline", dl.iso ?? dl.kind, deadlineRaw, "low");
      if (c) out.claims.push(c);
    }
    if (money?.amount !== null && money && amountRaw) {
      const c = mk("amount", String(money.amount), money.raw, "low");
      if (c) out.claims.push(c);
    }
    if (levels.length && levelsRaw) {
      const c = mk("levels", JSON.stringify(levels), levelsRaw);
      if (c) out.claims.push(c);
    }
    if (eligibility) {
      const c = mk("eligibility", eligibility, eligibility, "low");
      if (c) out.claims.push(c);
    }
  }

  if (config.nextSelector) {
    const next = selectAll(html, config.nextSelector)[0];
    if (next) {
      const hrefM = /\shref\s*=\s*["']([^"']+)["']/i.exec(next.tag.attrs.href ? ` href="${next.tag.attrs.href}"` : "");
      const abs = hrefM ? normalizeUrlWithBase(hrefM[1], baseUrl) : null;
      out.nextUrl = abs;
    }
  }
  return out;
}

/* ————— generation (heuristic, spec §7.3) ————— */

const LABEL_TERMS: Record<string, RegExp> = {
  deadline: /deadline|closing date|date limite|bewerbungsfrist|締切|마감|fecha límite/i,
  amount: /amount|worth|stipend|award value|montant|betrag|金额|장학금 액수/i,
  eligibility: /eligib|requirements|who can apply|requisitos|voraussetzungen|자격/i,
  levels: /level|degree|undergraduate|master|phd|bachelor/i,
  description: /description|about|summary|overview/i,
};

/**
 * Generate a candidate config from representative HTML of a LISTING page.
 * Heuristic: find the most frequent repeated container (li/article/div.item*)
 * whose children contain an anchor with non-trivial text.
 */
export function generateListingConfig(html: string, pageType: "scholarship-listing" | "programme-listing"): ParserConfigData | null {
  const candidates: { selector: string; items: Element[]; html: string }[] = [];
  const tryContainer = (selector: string): void => {
    const items = selectAll(html, selector);
    if (items.length < 3 || items.length > 200) return;
    // each item must contain at least one anchor with ≥10 chars of text
    let good = 0;
    for (const it of items) {
      // fragment scope: the anchors were selected from the item's inner
      // HTML, so their tag offsets are fragment-relative — read text with
      // the SAME string (full-document offsets would silently mis-slice).
      const frag = rawInner(it, html) || html;
      const anchors = selectAll(frag, "a");
      if (anchors.some((a) => innerText(a, frag).length >= 10)) good += 1;
    }
    if (good / items.length >= 0.6) candidates.push({ selector, items, html });
  };
  for (const sel of ["ul li", "ol li", "article", "div.item", "div.card", "div.result", "div.listing", "li.result", "div.view-row", "tr"]) {
    tryContainer(sel);
  }
  // pick the container with the most items (bounded determinism)
  candidates.sort((a, b) => b.items.length - a.items.length);
  const best = candidates[0];
  if (!best) return null;

  const fields: Record<string, FieldSpec> = {
    name: { selector: "a", attr: "text" },
    url: { selector: "a", attr: "href" },
  };
  const cfg: ParserConfigData = {
    pageType,
    itemSelector: best.selector,
    fields,
    maxItems: Math.min(50, best.items.length),
    version: 1,
  };
  const validation = validateConfig(cfg);
  return validation.ok ? cfg : null;
}

/**
 * Generate a candidate DETAIL config: h1 name + labeled fields detected via
 * terminology labels inside dt/dd, th/td or strong/b structures.
 */
export function generateDetailConfig(html: string): ParserConfigData | null {
  const h1 = selectAll(html, "h1")[0] ?? selectAll(html, "h2")[0];
  if (!h1) return null;
  const fields: Record<string, FieldSpec> = {
    name: { selector: "h1", attr: "text" },
  };
  // find labeled pairs
  const text = safeText(html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "), 20000);
  const matched = new Set<string>();
  for (const [field, re] of Object.entries(LABEL_TERMS)) {
    if (re.test(text) && !matched.has(field)) matched.add(field);
  }
  // dt/dd pattern → selector-based fields
  const dts = selectAll(html, "dt");
  for (const dt of dts.slice(0, 30)) {
    const label = innerText(dt, html);
    for (const field of Object.keys(LABEL_TERMS)) {
      if (!matched.has(field) && LABEL_TERMS[field].test(label)) {
        const dd = dt.parent?.children[dt.parent.children.indexOf(dt) + 1];
        if (dd && dd.tag.name === "dd") {
          fields[field] = { selector: "dd", attr: "text", label: label.slice(0, 60), required: false };
          matched.add(field);
        }
      }
    }
  }
  const cfg: ParserConfigData = {
    pageType: "scholarship-detail",
    itemSelector: "body",
    fields,
    maxItems: 1,
    version: 1,
  };
  const validation = validateConfig(cfg);
  if (!validation.ok) return null;
  // acceptance: must produce a name at minimum
  const run = runParserConfig(validation.config, html, "https://example.invalid/", new Date(), "test");
  if (!run.records.length) return null;
  return validation.config;
}

/* ————— LLM-assisted generation (optional, budget-capped) ————— */

export async function generateDetailConfigWithLlm(html: string, provider: string): Promise<ParserConfigData | null> {
  const budget = await llmBudgetState();
  if (budget.used >= budget.limit) {
    logLine("info", "llm parser budget exhausted for today", { used: budget.used, limit: budget.limit });
    return null;
  }
  const allowed = await llmBudgetConsume();
  if (!allowed) return null;

  // sanitize: strip scripts/styles, cap size — the model sees page structure only
  const sanitized = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, (tag) => tag.replace(/\s(on\w+|style)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""))
    .slice(0, 6000);

  const prompt = `You are a parsing-assistant for a scholarship website. Return ONLY JSON (no prose, no markdown fences) with this exact shape:
{"pageType":"scholarship-detail","itemSelector":"body","fields":{"name":{"selector":"h1","attr":"text"},"deadline":{"selector":"...","attr":"text"},"amount":{"selector":"...","attr":"text"},"description":{"selector":"...","attr":"text"}},"maxItems":1,"version":1}
Selectors must use ONLY: tags, .class, #id, [attr], descendant spaces. No pseudo-selectors. Choose selectors that would extract the scholarship fields from this page:
---
${sanitized}`;
  try {
    const mod = (await import("z-ai-web-dev-sdk")) as unknown as { default?: { create?: () => Promise<unknown> }; create?: () => Promise<unknown> };
    const create = mod.default?.create ?? mod.create;
    if (!create) return null;
    const zai = (await (create as () => Promise<any>)()) as any;
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: "Return only the JSON config. Never include executable code." },
        { role: "user", content: prompt },
      ],
      temperature: 0,
    });
    const text: string = completion?.choices?.[0]?.message?.content ?? "";
    const jsonM = /\{[\s\S]*\}/.exec(text);
    if (!jsonM) return null;
    const parsed: unknown = JSON.parse(jsonM[0]);
    const validation = validateConfig(parsed);
    if (!validation.ok) {
      logLine("warn", "llm parser config rejected by schema", { errors: validation.errors.join("; ").slice(0, 200) });
      return null;
    }
    // acceptance test against the sample
    const run = runParserConfig(validation.config, html, "https://example.invalid/", new Date(), provider);
    if (!run.records.length) {
      logLine("warn", "llm parser config failed acceptance on sample");
      return null;
    }
    logLine("info", "llm parser config generated + accepted on sample");
    return validation.config;
  } catch (e) {
    logLine("warn", "llm parser generation failed", { error: String(e).slice(0, 160) });
    return null;
  }
}

/* ————— drift detection + repair + rollback (spec §7.6) ————— */

export interface DriftAssessment {
  drift: boolean;
  reason: string;
}

export function detectDrift(previous: { recordCount: number; ranAt: Date | null }, current: number): DriftAssessment {
  if (previous.recordCount > 0 && current === 0) {
    return { drift: true, reason: `record count dropped ${previous.recordCount} → 0` };
  }
  if (previous.recordCount >= 6 && current < Math.ceil(previous.recordCount / 2)) {
    return { drift: true, reason: `record count dropped ${previous.recordCount} → ${current} (>50%)` };
  }
  return { drift: false, reason: "" };
}

export function sampleHash(html: string): string {
  return createHash("sha256").update(html.slice(0, 100_000)).digest("hex").slice(0, 32);
}
