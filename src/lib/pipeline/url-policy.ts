/**
 * UniPath Data Pipeline — URL normalization + SSRF policy guard.
 *
 * SAFETY invariant (types.ts): every network egress passes through here before
 * a socket is opened. `assertSafeUrl` throws FetchError (errorClass "policy")
 * for anything loopback/private/reserved — including IPv4-mapped IPv6 forms,
 * which are re-checked as IPv4 after unmapping.
 *
 * NOTE (deliberate import cycle): url-policy imports FetchError from
 * "./fetcher" and fetcher imports assertSafeUrl from here. The cycle is safe:
 * both bindings are used only inside function bodies at call time, never at
 * module-evaluation time.
 *
 * Known limitation (documented, accepted): guards are hostname-based; no DNS
 * resolution is performed here, so DNS-rebinding-style hostnames
 * (e.g. 127.0.0.1.nip.io) are not caught at this layer. The fetcher runs in a
 * controlled worker environment with no other egress.
 */

import { FetchError } from "./fetcher";

/** Hard cap on normalized URL length (chars). */
export const MAX_URL_LENGTH = 2048;

/** Query parameters that are pure tracking noise — stripped on normalize. */
const TRACKING_PARAM_KEYS = new Set(["fbclid", "gclid", "ref"]);

function isTrackingParam(key: string): boolean {
  const k = key.toLowerCase();
  return k.startsWith("utm_") || TRACKING_PARAM_KEYS.has(k);
}

/**
 * Normalize a URL string. Returns null on failure (invalid, non-http(s),
 * too long). Never throws.
 *  - trims + NFC-normalizes input
 *  - adds https:// when no scheme is present
 *  - lowercases host (WHATWG URL does this), strips user:pass credentials
 *  - removes default ports (80 for http, 443 for https)
 *  - removes tracking params (utm_*, fbclid, gclid, ref) and the fragment
 *  - punycode/IDN handling is delegated to WHATWG URL (already safe)
 */
export function normalizeUrl(raw: string): string | null {
  return normalizeUrlWithBase(raw, null);
}

/**
 * Same as normalizeUrl, but resolves relative references against `base`
 * (protocol-relative "//host/x" included). Without a base, a relative input
 * returns null. `base` itself must normalize to an absolute http(s) URL.
 */
export function normalizeUrlWithBase(raw: string, base?: string | null): string | null {
  try {
    const input = String(raw ?? "").trim().normalize("NFC");
    if (!input || input.length > MAX_URL_LENGTH * 4) return null;
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(input);

    let u: URL;
    if (hasScheme) {
      u = new URL(input);
    } else if (base) {
      const b = normalizeUrl(String(base));
      if (!b) return null;
      u = new URL(input, b);
    } else {
      // Relative-ish inputs ("/path", "?q=1", "#frag") are meaningless without
      // a base: WHATWG URL would silently promote the first segment to a
      // hostname ("https:///about" → host "about"). Reject instead.
      if (/^[/?#]/.test(input)) return null;
      u = new URL("https://" + input);
    }

    // Pipeline only ever fetches web pages — restrict to http(s).
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;

    // Strip credentials (never legitimate in crawl URLs).
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
    }

    // Remove default ports.
    if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) {
      u.port = "";
    }

    // Strip tracking params.
    const params = new URLSearchParams(u.search);
    for (const key of [...params.keys()]) {
      if (isTrackingParam(key)) params.delete(key);
    }
    u.search = params.toString();
    u.hash = "";

    const out = u.toString();
    if (!out || out.length > MAX_URL_LENGTH) return null;
    return out;
  } catch {
    return null;
  }
}

/** IP-literal / hostname blocklist, grouped by category. Used internally. */
export const BLOCKED_HOST_PATTERNS = {
  /** Hostname-based blocks (checked case-insensitively, subdomains included). */
  hostnames: ["localhost", "metadata.google.internal", "metadata.goog"],
  /** IPv4 CIDRs: loopback, this-host, private, link-local (incl. cloud
   *  metadata), CGNAT, IETF protocol + TEST-NETs, benchmarking, multicast,
   *  reserved/limited-broadcast. */
  ipv4: [
    "0.0.0.0/8",       // "this host" (covers 0.0.0.0)
    "10.0.0.0/8",      // private
    "100.64.0.0/10",   // CGNAT (RFC 6598)
    "127.0.0.0/8",     // loopback
    "169.254.0.0/16",  // link-local (incl. 169.254.169.254 cloud metadata)
    "172.16.0.0/12",   // private
    "192.0.0.0/24",    // IETF protocol assignments
    "192.0.2.0/24",    // TEST-NET-1
    "192.168.0.0/16",  // private
    "198.18.0.0/15",   // benchmarking
    "198.51.100.0/24", // TEST-NET-2
    "203.0.113.0/24",  // TEST-NET-3
    "224.0.0.0/4",     // multicast
    "240.0.0.0/4",     // reserved (incl. 255.255.255.255 broadcast)
  ],
  /** IPv6 literals (brackets stripped before matching). ::ffff:0:0/96
   *  mapped addresses are unmapped and re-checked as IPv4. */
  ipv6Exact: ["::", "::1"],
} as const;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n >>> 0;
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const [net, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  const ipInt = ipv4ToInt(ip);
  const netInt = ipv4ToInt(net);
  if (ipInt == null || netInt == null || !Number.isFinite(bits)) return false;
  if (bits === 0) return true;
  const mask = bits >= 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
  return ((ipInt & mask) >>> 0) === ((netInt & mask) >>> 0);
}

/** Strip IPv6 brackets as URL.hostname renders them, lower-case. */
function bareIPv6(hostname: string): string {
  const h = hostname.toLowerCase();
  return h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h;
}

/** Unmap IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:aabb:ccdd) → IPv4 string. */
function unmappedIPv4(ip6: string): string | null {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip6);
  if (m) return m[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip6);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

function ipv6Reason(ip6: string): string | null {
  const ip = ip6.toLowerCase();
  if (BLOCKED_HOST_PATTERNS.ipv6Exact.includes(ip as ("::" | "::1"))) return `blocked IPv6 ${ip}`;
  // IPv4-mapped → re-check as IPv4 (SSRF-through-mapping guard).
  const mapped = unmappedIPv4(ip);
  if (mapped) {
    const r = ipv4Reason(mapped);
    return r ? `blocked mapped IPv6 ::ffff:${mapped}` : null;
  }
  if (/^fe[89ab]/.test(ip)) return "blocked IPv6 link-local fe80::/10";
  if (/^f[cd]/.test(ip)) return "blocked IPv6 unique-local fc00::/7";
  return null;
}

function ipv4Reason(ip: string): string | null {
  for (const cidr of BLOCKED_HOST_PATTERNS.ipv4) {
    if (ipv4InCidr(ip, cidr)) return `blocked IPv4 ${cidr}`;
  }
  return null;
}

function hostnameReason(hostname: string): string | null {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (!h) return "empty hostname";
  if (h === "localhost" || h.endsWith(".localhost")) return "localhost";
  for (const pat of BLOCKED_HOST_PATTERNS.hostnames) {
    if (h === pat || h.endsWith("." + pat)) return `blocked host ${pat}`;
  }
  // IP literals
  if (ipv4ToInt(h) != null) return ipv4Reason(h);
  if (h.includes(":") || (h.startsWith("[") && h.endsWith("]"))) {
    const r = ipv6Reason(bareIPv6(h));
    if (r) return r;
  }
  return null;
}

/**
 * Policy verdict for a URL string. Never throws.
 * Checks (in order): parseability → http/https scheme → non-empty hostname →
 * hostname/IP blocklist (incl. IPv4-mapped IPv6 re-check).
 */
export function isSafeUrl(url: string): { ok: boolean; reason?: string } {
  let u: URL;
  try {
    u = new URL(String(url ?? "").trim());
  } catch {
    return { ok: false, reason: "unparseable URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: `scheme ${u.protocol} not allowed (http/https only)` };
  }
  if (!u.hostname) return { ok: false, reason: "empty hostname" };
  const reason = hostnameReason(u.hostname);
  if (reason) return { ok: false, reason };
  return { ok: true };
}

/**
 * Assert a URL is fetchable under pipeline policy. Returns the parsed URL on
 * success; throws FetchError (errorClass "policy") otherwise.
 * No special-casing for any TLD (including .example) — the same IP/host rules
 * apply to every hostname.
 */
export function assertSafeUrl(url: string): URL {
  const verdict = isSafeUrl(url);
  if (!verdict.ok) {
    throw new FetchError(`URL blocked by SSRF policy: ${verdict.reason}`, "policy", { url: String(url) });
  }
  return new URL(String(url).trim());
}

/**
 * Small public-suffix set for registrable-domain approximation.
 * A host ending in one of these needs THREE labels for the registrable domain.
 */
export const SECOND_LEVEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk",
  "co.jp", "or.jp", "ne.jp", "ac.jp",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.nz", "ac.nz",
  "com.br", "com.mx", "com.cn", "com.sg", "co.in", "co.za", "com.tr",
  "edu.hk", "edu.sg",
]);

/**
 * Registrable-domain-ish: the last two labels of the hostname, or the last
 * three when the last two form a known second-level suffix (co.uk, com.au, …).
 * Returns "" when nothing extractable. IP literals are returned unchanged.
 */
export function domainOf(url: string): string {
  let host: string;
  try {
    const u = new URL(String(url ?? "").includes("://") ? String(url) : "https://" + String(url));
    host = u.hostname.toLowerCase();
  } catch {
    return "";
  }
  if (!host) return "";
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("[") || host.includes(":") || ipv4ToInt(host) != null) return host;
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = parts.slice(-2).join(".");
  if (SECOND_LEVEL_SUFFIXES.has(lastTwo)) return parts.slice(-3).join(".");
  return lastTwo;
}

/** True when both URLs/hosts share the same registrable domain. */
export function sameRegistrableDomain(a: string, b: string): boolean {
  const da = domainOf(a);
  const dbb = domainOf(b);
  return da !== "" && da === dbb;
}
