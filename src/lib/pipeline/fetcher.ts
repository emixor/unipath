/**
 * UniPath Data Pipeline — polite fetcher.
 *
 * The ONLY network egress for pipeline adapters (types.ts AdapterContext).
 * Layering per call:
 *   1. normalizeUrl        — reject garbage early
 *   2. assertSafeUrl       — SSRF policy (url-policy.ts), re-checked per redirect hop
 *   3. robotsCheck         — robots.txt per origin, cached 1h in-memory
 *   4. per-domain rate lim — in-memory last-fetch timestamps
 *   5. conditional GET     — If-None-Match / If-Modified-Since; 304 short-circuit
 *   6. manual redirects    — max 5 hops, every hop re-validated (anti-SSRF-through-redirect)
 *   7. size cap            — default 5 MB, Content-Length + streamed enforcement
 *   8. timeout             — default 20 s total via AbortController → transient error
 *   9. decode              — charset-aware decode (see decodeBody)
 *
 * Policy decisions documented inline (robots fallbacks, retry ownership).
 * No JS execution, no cookies, no manual accept-encoding (fetch handles gzip/br).
 */

import type { ErrorClass, FetchResult } from "./types";
import { normalizeUrl, assertSafeUrl, domainOf } from "./url-policy";
import { classifyHttpStatus } from "./circuit";

/** Canonical honest User-Agent for every pipeline request. */
export const UP_UA = "UniPathBot/1.0 (+https://unipath.example/bot; education data verification)";
const ACCEPT_LANGUAGE = "en;q=0.9,*;q=0.5";

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_TIMEOUT_MS = 20_000;
const ROBOTS_TIMEOUT_MS = 10_000;
const ROBOTS_TTL_MS = 60 * 60 * 1000; // 1 h
const MAX_REDIRECTS = 5;

/** Structured fetch failure — `errorClass` drives queue retry policy. */
export class FetchError extends Error {
  errorClass: ErrorClass;
  status?: number;
  retryAfterMs?: number | null;
  url: string;

  constructor(
    message: string,
    errorClass: ErrorClass,
    opts?: { status?: number; retryAfterMs?: number | null; url?: string },
  ) {
    super(message);
    this.name = "FetchError";
    this.errorClass = errorClass;
    this.status = opts?.status;
    this.retryAfterMs = opts?.retryAfterMs ?? null;
    this.url = opts?.url ?? "";
  }
}

export interface PoliteFetchOpts {
  accept?: string;
  maxBytes?: number;
  timeoutMs?: number;
  method?: string;
  etag?: string;
  lastModified?: string;
  /** Identifies the pipeline source for logging/limits (informational here). */
  sourceKey?: string;
  /** Min ms between requests to the same registrable domain. Default 1000. */
  rateMs?: number;
  /** Injectable fetch for tests — defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

// ---------------------------------------------------------------------------
// Content-type + charset handling
// ---------------------------------------------------------------------------

export function classifyContentType(
  ct: string,
): "html" | "json" | "xml" | "text" | "pdf" | "binary" | "unknown" {
  const s = String(ct ?? "").toLowerCase().trim();
  if (!s) return "unknown";
  if (s.includes("html")) return "html";
  if (s.includes("json")) return "json";
  if (s.includes("xml")) return "xml";
  if (s.includes("pdf")) return "pdf";
  if (s.startsWith("text/")) return "text";
  if (s.startsWith("image/") || s.startsWith("audio/") || s.startsWith("video/") ||
      s.startsWith("font/") || s.includes("octet-stream")) return "binary";
  return "unknown";
}

/**
 * Decode response bytes to text. Strategy:
 *  1. BOM wins (utf-8 / utf-16).
 *  2. If header charset is absent OR iso-8859-1/windows-1252-family (both are
 *     the classic "header lies" cases), sniff <meta charset=…> /
 *     <meta http-equiv=content-type …> within the first 2 KB.
 *  3. Otherwise trust the header; default utf-8 when nothing says otherwise.
 *  4. Unknown/invalid labels and iso-8859-1 decode as windows-1252 (HTML5
 *     rules: 1252 is the 8859-1 superset actually used on the web).
 * Exported standalone for unit testing.
 */
export function decodeBody(bytes: Uint8Array, contentType: string): { text: string; charset: string } {
  const m = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(String(contentType ?? ""));
  const declared = m ? m[1].toLowerCase() : "";

  let charset = "";
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) charset = "utf-8";
  else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) charset = "utf-16le";
  else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) charset = "utf-16be";

  const headerUntrustworthy =
    !declared || /^(iso-8859-1|latin1|latin-1|windows-1252|cp1252|ascii|us-ascii)$/.test(declared);
  if (!charset && headerUntrustworthy && bytes.length > 0) {
    const head = decodeAs(bytes.subarray(0, Math.min(bytes.length, 2048)), "windows-1252");
    const mm = /<meta[^>]*charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head);
    if (mm) charset = mm[1].toLowerCase();
  }
  if (!charset) charset = declared || "utf-8";

  // Normalize aliases to TextDecoder labels.
  if (/^(utf8|utf-8)$/.test(charset)) charset = "utf-8";
  if (/^(iso-8859-1|latin1|latin-1|cp1252|ascii|us-ascii)$/.test(charset)) charset = "windows-1252";

  try {
    return { text: decodeAs(bytes, charset), charset };
  } catch {
    return { text: decodeAs(bytes, "windows-1252"), charset: "windows-1252" };
  }
}

function decodeAs(bytes: Uint8Array, label: string): string {
  return new TextDecoder(label, { fatal: false }).decode(bytes);
}

// ---------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------

export type RobotsState = "allowed" | "restricted" | "blocked" | "unchecked";
export interface RobotsVerdict {
  allowed: boolean;
  crawlDelayMs: number | null;
  state: RobotsState;
}

interface RobotsGroup {
  agents: string[];
  allow: string[];
  disallow: string[];
  crawlDelaySec: number | null;
  lastFieldWasUA: boolean;
}
interface RobotsParsed {
  groups: RobotsGroup[];
}
interface RobotsCacheEntry {
  parsed: RobotsParsed | null; // null = no usable robots.txt
  state: RobotsState;          // origin-level fetch state (verdict-level "blocked" is per-path)
  fetchedAt: number;
}

const robotsCache = new Map<string, RobotsCacheEntry>();

export function clearRobotsCache(): void {
  robotsCache.clear();
}

/**
 * DECISION (documented): robots.txt fetch outcome mapping —
 *   2xx            → parse rules (verdict per path; state "allowed")
 *   404/410        → no robots.txt exists → allowed, state "allowed"
 *   other 4xx      → origin refuses robots.txt (e.g. 403 bot-block) → per
 *                    Google's spec 4xx means "no robots.txt", so allowed, but
 *                    we honestly don't know → state "unchecked"
 *   5xx            → reachable but broken → allowed=true (one robots outage
 *                    must not hard-block a whole origin for the cache TTL),
 *                    state "restricted" (engines should re-check / slow down)
 *   network error
 *   / timeout      → allowed, state "unchecked" — the conservative slow
 *                    default is already enforced by per-domain rateMs.
 * All non-parse outcomes still keep per-domain rate caps active.
 */
export async function robotsCheck(url: string, fetchImpl?: typeof fetch): Promise<RobotsVerdict> {
  const u = assertSafeUrl(url);
  const origin = u.origin;
  const now = Date.now();

  let entry = robotsCache.get(origin);
  if (!entry || now - entry.fetchedAt > ROBOTS_TTL_MS) {
    entry = await fetchRobots(origin, fetchImpl);
    robotsCache.set(origin, entry);
  }

  if (!entry.parsed) {
    return { allowed: true, crawlDelayMs: null, state: entry.state };
  }

  const path = u.pathname + u.search;
  const group = pickGroup(entry.parsed.groups);
  if (!group) return { allowed: true, crawlDelayMs: null, state: entry.state };

  const allowed = pathAllowed(group, path);
  return {
    allowed,
    crawlDelayMs: group.crawlDelaySec != null ? Math.round(group.crawlDelaySec * 1000) : null,
    state: allowed ? entry.state : "blocked",
  };
}

async function fetchRobots(origin: string, fetchImpl?: typeof fetch): Promise<RobotsCacheEntry> {
  const f = fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROBOTS_TIMEOUT_MS);
  try {
    let current = `${origin}/robots.txt`;
    let res = await f(current, { headers: { "user-agent": UP_UA }, redirect: "manual", signal: controller.signal });
    // Follow ≤3 redirects, re-validating each hop (same SSRF discipline).
    for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400 && res.status !== 304; hop++) {
      const loc = res.headers.get("location");
      if (!loc) break;
      try {
        current = assertSafeUrl(new URL(loc, current).toString()).toString();
      } catch {
        return { parsed: null, state: "unchecked", fetchedAt: Date.now() };
      }
      try { await res.body?.cancel(); } catch { /* ignore */ }
      res = await f(current, { headers: { "user-agent": UP_UA }, redirect: "manual", signal: controller.signal });
    }

    if (res.status >= 200 && res.status < 300) {
      const text = await res.text();
      return { parsed: parseRobots(text), state: "allowed", fetchedAt: Date.now() };
    }
    if (res.status === 404 || res.status === 410) {
      return { parsed: null, state: "allowed", fetchedAt: Date.now() };
    }
    if (res.status >= 500) {
      return { parsed: null, state: "restricted", fetchedAt: Date.now() };
    }
    return { parsed: null, state: "unchecked", fetchedAt: Date.now() }; // other 4xx
  } catch {
    // Network error / timeout / aborted → see DECISION block above.
    return { parsed: null, state: "unchecked", fetchedAt: Date.now() };
  } finally {
    clearTimeout(timer);
  }
}

export function parseRobots(text: string): RobotsParsed {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      const agent = value.toLowerCase();
      if (current && current.lastFieldWasUA) {
        current.agents.push(agent);
      } else {
        current = { agents: [agent], allow: [], disallow: [], crawlDelaySec: null, lastFieldWasUA: true };
        groups.push(current);
      }
    } else if (field === "disallow" || field === "allow") {
      if (!current) {
        // Rules before any User-agent line → implicit * group (Google spec).
        current = { agents: ["*"], allow: [], disallow: [], crawlDelaySec: null, lastFieldWasUA: false };
        groups.push(current);
      }
      if (field === "allow" && value) current.allow.push(value);
      else if (field === "disallow") current.disallow.push(value); // empty value = harmless no-match
      current.lastFieldWasUA = false;
    } else if (field === "crawl-delay" && current) {
      const secs = parseFloat(value);
      if (Number.isFinite(secs)) current.crawlDelaySec = Math.max(0, Math.min(secs, 3600));
      current.lastFieldWasUA = false;
    }
  }
  return { groups };
}

/** Most specific group wins: an explicit "unipathbot" group beats "*". */
function pickGroup(groups: RobotsGroup[]): RobotsGroup | null {
  for (const g of groups) {
    if (g.agents.some((a) => a.split(/[\s,]+/).includes("unipathbot"))) return g;
  }
  for (const g of groups) {
    if (g.agents.some((a) => a.split(/[\s,]+/).includes("*"))) return g;
  }
  return null;
}

/** Google robots matching: longest pattern wins, Allow wins ties, * wildcard, trailing $ anchor. */
function ruleMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  let re = "^";
  for (const ch of body) {
    if (ch === "*") re += "[\\s\\S]*";
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  if (anchored) re += "$";
  try {
    return new RegExp(re).test(path);
  } catch {
    return path.startsWith(body);
  }
}

function patternLength(p: string): number {
  return p.endsWith("$") ? p.length - 1 : p.length;
}

function pathAllowed(group: RobotsGroup, path: string): boolean {
  let allowLen = -1;
  let disallowLen = -1;
  for (const p of group.allow) {
    if (ruleMatches(p, path)) allowLen = Math.max(allowLen, patternLength(p));
  }
  for (const p of group.disallow) {
    if (ruleMatches(p, path)) disallowLen = Math.max(disallowLen, patternLength(p));
  }
  return disallowLen <= allowLen; // tie or no disallow → allowed
}

// ---------------------------------------------------------------------------
// Per-domain rate limiting
// ---------------------------------------------------------------------------

const lastFetchAt = new Map<string, number>();
let nowFn: () => number = () => Date.now();

/** Injectable clock (ms epoch) for the rate limiter — mostly for tests. */
export function setNowFn(fn?: () => number): void {
  nowFn = fn ?? (() => Date.now());
}

export function clearRateLimiter(): void {
  lastFetchAt.clear();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// HTTP status classification + Retry-After
// ---------------------------------------------------------------------------

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Math.max(0, Number(v) * 1000);
  const t = Date.parse(v);
  if (!Number.isNaN(t)) return Math.max(0, t - now);
  return null;
}

// ---------------------------------------------------------------------------
// politeFetch
// ---------------------------------------------------------------------------

export async function politeFetch(url: string, opts: PoliteFetchOpts = {}): Promise<FetchResult> {
  const startedAt = Date.now();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // 1+2. Normalize + SSRF policy.
  const normalized = normalizeUrl(url);
  if (!normalized) {
    throw new FetchError(`invalid or non-http(s) url: ${url}`, "policy", { url });
  }
  const target = assertSafeUrl(normalized).toString();

  // 3. robots.txt (cached per origin).
  const robots = await robotsCheck(normalized, fetchImpl);
  if (!robots.allowed) {
    throw new FetchError(`robots.txt disallows this path (${robots.state})`, "policy", { url: normalized });
  }

  // 4. Per-domain rate limiting (waiting is real setTimeout time; robots +
  //    rate wait are excluded from the request timeout budget below).
  const rateMs = Math.max(0, opts.rateMs ?? 1000);
  if (rateMs > 0) {
    const key = domainOf(normalized);
    const last = lastFetchAt.get(key);
    if (last != null) {
      const wait = rateMs - (nowFn() - last);
      if (wait > 0) await sleep(wait);
    }
    lastFetchAt.set(key, nowFn());
  }

  // 5-9. The fetch itself: manual redirects, caps, timeout, decode.
  return await doFetch(target, opts, fetchImpl, maxBytes, timeoutMs, startedAt);
}

async function doFetch(
  target: string,
  opts: PoliteFetchOpts,
  fetchImpl: typeof fetch,
  maxBytes: number,
  timeoutMs: number,
  startedAt: number,
): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = target;

  try {
    const headers: Record<string, string> = {
      "user-agent": UP_UA,
      accept: opts.accept ?? "*/*",
      "accept-language": ACCEPT_LANGUAGE,
    };
    if (opts.etag) headers["if-none-match"] = opts.etag;
    if (opts.lastModified) headers["if-modified-since"] = opts.lastModified;

    let res: Response | null = null;
    let hops = 0;
    for (;;) {
      res = await fetchImpl(currentUrl, {
        method: opts.method ?? "GET",
        redirect: "manual",
        signal: controller.signal,
        headers,
      });

      const isRedirect =
        res.status >= 300 && res.status < 400 && res.status !== 304 && res.headers.has("location");
      if (!isRedirect || hops >= MAX_REDIRECTS) {
        if (isRedirect && hops >= MAX_REDIRECTS) {
          throw new FetchError(`too many redirects (> ${MAX_REDIRECTS})`, "permanent", {
            status: res.status,
            url: currentUrl,
          });
        }
        break;
      }
      hops++;
      const next = new URL(res.headers.get("location") as string, currentUrl).toString();
      // Re-validate EVERY hop — redirects must never smuggle us into private space.
      const safeNext = assertSafeUrl(next); // throws FetchError policy
      try { await res.body?.cancel(); } catch { /* ignore */ }
      currentUrl = safeNext.toString();
    }
    if (!res) throw new FetchError("no response", "transient", { url: currentUrl });

    // 304 Not Modified — conditional GET hit.
    if (res.status === 304) {
      return {
        status: 304,
        headers: Object.fromEntries(res.headers.entries()),
        body: "",
        bytes: 0,
        url: currentUrl,
        contentType: (res.headers.get("content-type") ?? "").trim(),
        charset: "",
        notModified: true,
        durationMs: Date.now() - startedAt,
      };
    }

    // Content-Length pre-check.
    const clHeader = res.headers.get("content-length");
    const contentLength = clHeader != null ? Number.parseInt(clHeader, 10) : NaN;
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      try { controller.abort(); } catch { /* ignore */ }
      try { await res.body?.cancel(); } catch { /* ignore */ }
      throw new FetchError("oversized", "permanent", { status: res.status, url: currentUrl });
    }

    // Streamed read with cap (abort mid-body when the limit is exceeded).
    const bytes = await readBodyCapped(res, maxBytes, controller, currentUrl);

    // Status classification — engine owns retries, fetcher never auto-retries.
    if (res.status >= 400) {
      const retryAfterMs =
        res.status === 429 || res.status === 503
          ? parseRetryAfter(res.headers.get("retry-after"))
          : null;
      const errorClass = classifyHttpStatus(res.status);
      throw new FetchError(
        `HTTP ${res.status} for ${currentUrl}${retryAfterMs != null ? ` (retry after ${retryAfterMs}ms)` : ""}`,
        errorClass,
        { status: res.status, retryAfterMs, url: currentUrl },
      );
    }

    const contentType = (res.headers.get("content-type") ?? "").trim();
    const { text, charset } = decodeBody(bytes, contentType);

    return {
      status: res.status,
      headers: Object.fromEntries(res.headers.entries()),
      body: text,
      bytes: bytes.byteLength,
      url: currentUrl,
      contentType,
      charset,
      notModified: false,
      durationMs: Date.now() - startedAt,
    };
  } catch (e) {
    if (e instanceof FetchError) throw e;
    if (controller.signal.aborted) {
      // Our own timeout (or an upstream abort honoring our signal).
      throw new FetchError(`fetch timed out after ${timeoutMs}ms`, "transient", { url: currentUrl });
    }
    const msg = e instanceof Error ? e.message : String(e);
    throw new FetchError(`network error: ${msg}`, "transient", { url: currentUrl });
  } finally {
    clearTimeout(timer);
  }
}

async function readBodyCapped(
  res: Response,
  maxBytes: number,
  controller: AbortController,
  url: string,
): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    total += r.value.byteLength;
    if (total > maxBytes) {
      try { controller.abort(); } catch { /* ignore */ }
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new FetchError("oversized", "permanent", { status: res.status, url });
    }
    chunks.push(r.value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

// classifyHttpStatus lives in ./circuit (status classification + breakers
// belong together) and is re-exported nowhere else — fetcher imports it.
