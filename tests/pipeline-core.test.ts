/**
 * Pipeline core tests (Task 23-a) — offline, deterministic, no network.
 *
 * These pin the SAFETY + TRUTH invariants of the pipeline core:
 *   1. url-policy: private/loopback/metadata addresses (incl. IPv4-mapped
 *      IPv6 and file://) can never pass the SSRF guard.
 *   2. fetcher: robots.txt honesty (unreachable ≠ allowed-and-verified),
 *      charset decoding against lying headers, redirect hops re-validated.
 *   3. normalize: money/deadline parsers never invent figures or dates;
 *      the documented disambiguation defaults (DD/MM, range low bound,
 *      "Fully funded" → null) are exact.
 *   4. circuit: breaker state machine transitions with an injected clock.
 * All time is frozen; all fetches are injected fixtures.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  normalizeUrl,
  normalizeUrlWithBase,
  isSafeUrl,
  assertSafeUrl,
  domainOf,
  sameRegistrableDomain,
} from "../src/lib/pipeline/url-policy";
import {
  FetchError,
  UP_UA,
  decodeBody,
  classifyContentType,
  parseRobots,
  robotsCheck,
  clearRobotsCache,
  politeFetch,
  clearRateLimiter,
  parseRetryAfter,
} from "../src/lib/pipeline/fetcher";
import { classifyHttpStatus, CircuitBreaker } from "../src/lib/pipeline/circuit";
import {
  safeText,
  normalizeName,
  slugifyForUni,
  parseIsoDate,
  parseDeadline,
  parseMoney,
  detectCurrency,
  completenessUni,
  completenessSch,
} from "../src/lib/pipeline/normalize";

const NOW = new Date("2026-10-16T12:00:00Z");

const enc = new TextEncoder();

describe("normalizeUrl", () => {
  it("lowercases host, strips default port, tracking params and fragments", () => {
    expect(normalizeUrl("https://Example.com:443/a/?utm_source=x&fbclid=1&gclid=2&ref=3&id=7#frag"))
      .toBe("https://example.com/a/?id=7");
  });

  it("adds https:// when no scheme is present", () => {
    expect(normalizeUrl("www.ox.ac.uk/study")).toBe("https://www.ox.ac.uk/study");
  });

  it("strips user:pass credentials", () => {
    expect(normalizeUrl("https://user:pass@example.com/x")).toBe("https://example.com/x");
  });

  it("rejects non-http(s) schemes and garbage", () => {
    expect(normalizeUrl("ftp://example.com/x")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeUrl("")).toBeNull();
  });

  it("rejects over-long URLs and resolves relative refs only with a base", () => {
    expect(normalizeUrl("https://example.com/" + "a".repeat(2100))).toBeNull();
    expect(normalizeUrl("/about")).toBeNull();
    expect(normalizeUrlWithBase("/about", "https://uni.example")).toBe("https://uni.example/about");
    expect(normalizeUrlWithBase("/about", null)).toBeNull();
  });
});

describe("isSafeUrl / assertSafeUrl (SSRF policy)", () => {
  it("allows ordinary public http(s) URLs", () => {
    expect(isSafeUrl("https://www.university.edu/admissions?q=1")).toEqual({ ok: true });
    expect(isSafeUrl("http://example.com")).toEqual({ ok: true });
  });

  it("blocks loopback hosts and IPs", () => {
    expect(isSafeUrl("http://localhost/x").ok).toBe(false);
    expect(isSafeUrl("http://evil.localhost/x").ok).toBe(false);
    expect(isSafeUrl("http://127.0.0.1/x").reason).toContain("127.0.0.0/8");
    expect(isSafeUrl("http://[::1]/x").ok).toBe(false);
  });

  it("blocks private ranges", () => {
    expect(isSafeUrl("http://10.1.2.3/").ok).toBe(false);
    expect(isSafeUrl("http://172.16.0.9/").ok).toBe(false);
    expect(isSafeUrl("http://192.168.1.1/").ok).toBe(false);
  });

  it("blocks cloud metadata endpoints", () => {
    expect(isSafeUrl("http://169.254.169.254/latest/meta-data/").ok).toBe(false);
    expect(isSafeUrl("http://metadata.google.internal/computeMetadata/v1/").ok).toBe(false);
    expect(isSafeUrl("http://metadata.goog/").ok).toBe(false);
  });

  it("blocks IPv4-mapped IPv6 (both dotted and hex forms) — re-checked as IPv4", () => {
    const dotted = isSafeUrl("http://[::ffff:127.0.0.1]/");
    expect(dotted.ok).toBe(false);
    expect(dotted.reason).toContain("mapped IPv6");
    expect(isSafeUrl("http://[::ffff:7f00:1]/").ok).toBe(false);
    expect(isSafeUrl("http://[::ffff:10.0.0.5]/").ok).toBe(false);
  });

  it("blocks non-http schemes with an explicit reason", () => {
    expect(isSafeUrl("file:///etc/passwd").reason).toContain("not allowed");
    expect(isSafeUrl("ftp://example.com").reason).toContain("not allowed");
  });

  it("assertSafeUrl throws FetchError with errorClass 'policy'", () => {
    let caught: unknown;
    try {
      assertSafeUrl("http://127.0.0.1:8080/admin");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FetchError);
    expect((caught as FetchError).errorClass).toBe("policy");
  });
});

describe("domainOf (registrable-domain approximation)", () => {
  it("keeps three labels for known second-level suffixes", () => {
    expect(domainOf("https://www.ox.ac.uk/study")).toBe("ox.ac.uk");
    expect(domainOf("https://www.tohoku.ac.jp/en")).toBe("tohoku.ac.jp");
    expect(domainOf("https://unimelb.edu.au")).toBe("unimelb.edu.au");
    expect(domainOf("https://policy.gov.uk/x")).toBe("policy.gov.uk");
  });

  it("collapses subdomains and handles bare/odd inputs", () => {
    expect(domainOf("https://a.b.c.example.com")).toBe("example.com");
    expect(domainOf("https://tum.de")).toBe("tum.de");
    expect(domainOf("tum.de")).toBe("tum.de");
    expect(domainOf("")).toBe("");
    expect(domainOf("not a url ??")).toBe("");
  });

  it("returns IP literals unchanged", () => {
    expect(domainOf("https://192.168.1.1/")).toBe("192.168.1.1");
    expect(domainOf("https://[2001:db8::1]/")).toBe("[2001:db8::1]"); // as URL.hostname renders it
  });

  it("sameRegistrableDomain matches across subdomains, never across registrable domains", () => {
    expect(sameRegistrableDomain("https://www.ox.ac.uk/a", "ox.ac.uk")).toBe(true);
    expect(sameRegistrableDomain("https://ox.ac.uk", "https://cam.ac.uk")).toBe(false);
    expect(sameRegistrableDomain("", "ox.ac.uk")).toBe(false);
  });
});

describe("parseRobots + robotsCheck (injected fetch, offline)", () => {
  const FIXTURE = [
    "# public rules",
    "User-agent: *",
    "Disallow: /",
    "",
    "User-agent: unipathbot",
    "Disallow: /private/",
    "Allow: /private/public$",
    "Crawl-delay: 10",
  ].join("\n");

  const ok = () => new Response(FIXTURE, { status: 200, headers: { "content-type": "text/plain" } });
  const status = (s: number) => new Response(null, { status: s });
  const boom = (): never => { throw new Error("network down"); };

  beforeEach(() => clearRobotsCache());

  it("parses groups and picks the most specific agent group", () => {
    const parsed = parseRobots(FIXTURE);
    expect(parsed.groups.length).toBe(2);
    expect(parsed.groups[1].agents).toEqual(["unipathbot"]);
    expect(parsed.groups[1].crawlDelaySec).toBe(10);
  });

  it("enforces longest-match with Allow winning ties, per path", async () => {
    expect(await robotsCheck("https://a.example/private/secret", ok as unknown as typeof fetch))
      .toEqual({ allowed: false, crawlDelayMs: 10000, state: "blocked" });
    expect(await robotsCheck("https://a.example/private/public", ok as unknown as typeof fetch))
      .toEqual({ allowed: true, crawlDelayMs: 10000, state: "allowed" });
    expect(await robotsCheck("https://a.example/open", ok as unknown as typeof fetch).then((v) => v.allowed))
      .toBe(true);
  });

  it("crawl-delay is converted to ms", async () => {
    const v = await robotsCheck("https://b.example/anything", ok as unknown as typeof fetch);
    expect(v.crawlDelayMs).toBe(10000); // unipathbot group wins over *
  });

  it("unreachable robots → allowed but honestly 'unchecked'", async () => {
    const v = await robotsCheck("https://c.example/x", boom as unknown as typeof fetch);
    expect(v.allowed).toBe(true);
    expect(v.state).toBe("unchecked");
    expect(v.crawlDelayMs).toBeNull();
  });

  it("404/410 → allowed (no robots.txt); other 4xx → 'unchecked'; 5xx → 'restricted'", async () => {
    expect((await robotsCheck("https://d.example/x", (() => status(404)) as unknown as typeof fetch)).state).toBe("allowed");
    expect((await robotsCheck("https://e.example/x", (() => status(403)) as unknown as typeof fetch)).state).toBe("unchecked");
    expect((await robotsCheck("https://f.example/x", (() => status(503)) as unknown as typeof fetch)).state).toBe("restricted");
  });

  it("sends the honest UniPathBot UA", async () => {
    let seenUA = "";
    await robotsCheck("https://g.example/x", ((url: string, init?: { headers?: Record<string, string> }) => {
      seenUA = init?.headers?.["user-agent"] ?? "";
      return Promise.resolve(ok());
    }) as unknown as typeof fetch);
    expect(seenUA).toBe(UP_UA);
  });
});

describe("decodeBody (charset honesty)", () => {
  it("BOM wins over a lying iso-8859-1 header", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("Héllo")]);
    expect(decodeBody(bytes, "text/html; charset=iso-8859-1")).toEqual({ text: "Héllo", charset: "utf-8" });
  });

  it("declared latin-1 decodes as windows-1252 (HTML5 superset rule)", () => {
    expect(decodeBody(new Uint8Array([0xe9]), "text/plain; charset=iso-8859-1"))
      .toEqual({ text: "é", charset: "windows-1252" });
  });

  it("sniffs <meta charset> when the header omits the charset", () => {
    const html = '<html><head><meta charset="windows-1252"></head><body>H';
    const bytes = new Uint8Array([...enc.encode(html), 0xe9, ...enc.encode("llo</body>")]);
    const out = decodeBody(bytes, "text/html");
    expect(out.charset).toBe("windows-1252");
    expect(out.text).toContain("Héllo");
  });

  it("trusts a specific non-latin header charset", () => {
    const bytes = enc.encode("大学");
    expect(decodeBody(bytes, "text/html; charset=utf-8").text).toBe("大学");
  });
});

describe("classifyContentType + parseRetryAfter", () => {
  it("maps content types honestly", () => {
    expect(classifyContentType("text/html; charset=utf-8")).toBe("html");
    expect(classifyContentType("application/ld+json")).toBe("json");
    expect(classifyContentType("application/pdf")).toBe("pdf");
    expect(classifyContentType("image/png")).toBe("binary");
    expect(classifyContentType("")).toBe("unknown");
  });

  it("parses Retry-After seconds and dates, never negative", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT", Date.parse("2026-10-21T07:00:00Z"))).toBe(1_680_000);
    expect(parseRetryAfter("junk")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });
});

describe("classifyHttpStatus", () => {
  it("429/408/5xx → transient; 401/403 → policy; other 4xx → permanent", () => {
    expect(classifyHttpStatus(429)).toBe("transient");
    expect(classifyHttpStatus(408)).toBe("transient");
    expect(classifyHttpStatus(500)).toBe("transient");
    expect(classifyHttpStatus(503)).toBe("transient");
    expect(classifyHttpStatus(521)).toBe("transient");
    expect(classifyHttpStatus(401)).toBe("policy");
    expect(classifyHttpStatus(403)).toBe("policy");
    expect(classifyHttpStatus(404)).toBe("permanent");
    expect(classifyHttpStatus(418)).toBe("permanent");
    expect(classifyHttpStatus(600)).toBe("permanent");
  });
});

describe("CircuitBreaker (injected clock)", () => {
  let t: number;
  const clock = () => new Date(t);
  beforeEach(() => { t = Date.parse("2026-01-01T00:00:00Z"); });

  it("opens after N consecutive failures and refuses passage", () => {
    const cb = new CircuitBreaker({ failThreshold: 3, openMs: 60_000, now: clock });
    expect(cb.state).toBe("closed");
    cb.recordFailure(); cb.recordFailure();
    expect(cb.state).toBe("closed");
    cb.recordFailure();
    expect(cb.state).toBe("open");
    expect(cb.canPass()).toBe(false);
  });

  it("success resets the count (consecutive, not cumulative)", () => {
    const cb = new CircuitBreaker({ failThreshold: 3, openMs: 60_000, now: clock });
    cb.recordFailure(); cb.recordFailure();
    cb.recordSuccess();
    expect(cb.state).toBe("closed");
    cb.recordFailure(); cb.recordFailure();
    expect(cb.state).toBe("closed"); // only 1 consecutive since reset
  });

  it("open → half-open after openMs → success closes", () => {
    const cb = new CircuitBreaker({ failThreshold: 1, openMs: 60_000, now: clock });
    cb.recordFailure();
    expect(cb.canPass()).toBe(false);
    t += 59_999;
    expect(cb.state).toBe("open"); // not yet
    t += 1;
    expect(cb.state).toBe("half-open");
    expect(cb.canPass()).toBe(true);
    cb.recordSuccess();
    expect(cb.state).toBe("closed");
  });

  it("half-open probe failure re-opens immediately with a fresh timer", () => {
    const cb = new CircuitBreaker({ failThreshold: 1, openMs: 60_000, now: clock });
    cb.recordFailure();
    t += 61_000;
    expect(cb.state).toBe("half-open");
    cb.recordFailure();
    expect(cb.state).toBe("open");
    t += 30_000; // less than openMs since the reset
    expect(cb.canPass()).toBe(false);
    t += 30_001;
    expect(cb.state).toBe("half-open");
  });
});

describe("parseIsoDate", () => {
  it("accepts valid ISO dates/datetimes and rejects impossible ones", () => {
    expect(parseIsoDate("2026-10-31")?.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(parseIsoDate("2026-10-31T23:59:00Z")?.toISOString()).toBe("2026-10-31T23:59:00.000Z");
    expect(parseIsoDate("2026-02-30")).toBeNull(); // no Feb 30
    expect(parseIsoDate("2026-13-01")).toBeNull();
    expect(parseIsoDate("31/10/2026")).toBeNull(); // strict format only
  });
});

describe("parseDeadline (frozen now = 2026-10-16)", () => {
  it("ISO date, datetime with junk timezone, and labelled prefix", () => {
    expect(parseDeadline("2026-10-31", { now: NOW })).toEqual({ iso: "2026-10-31", kind: "fixed", raw: "2026-10-31" });
    expect(parseDeadline("2026-10-31T23:59:00Z", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("Deadline: 2026-10-31 23:59 CET", { now: NOW }).iso).toBe("2026-10-31");
  });

  it("long-form month names, both orders, ordinals and abbreviations", () => {
    expect(parseDeadline("31 October 2026", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("October 31, 2026", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("31 Oct 2026", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("21st March 2027", { now: NOW }).iso).toBe("2027-03-21");
    expect(parseDeadline("Feb. 14 2027", { now: NOW }).iso).toBe("2027-02-14");
  });

  it("numeric dates: DD/MM default vs US-forced by >12, other separators, 2-digit years", () => {
    expect(parseDeadline("31/10/2026", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("10/31/2026", { now: NOW }).iso).toBe("2026-10-31"); // 31 can't be a month
    expect(parseDeadline("01/02/2026", { now: NOW }).iso).toBe("2026-02-01"); // ambiguous → DD/MM documented
    expect(parseDeadline("2026/10/31", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("31.10.2026", { now: NOW }).iso).toBe("2026-10-31");
    expect(parseDeadline("31/10/26", { now: NOW }).iso).toBe("2026-10-31");
  });

  it("ranges take the END date as the deadline", () => {
    expect(parseDeadline("1 March – 31 July 2026", { now: NOW }).iso).toBe("2026-07-31");
    expect(parseDeadline("2026-03-01 to 2026-07-31", { now: NOW }).iso).toBe("2026-07-31");
    expect(parseDeadline("1 March through 31 July 2026", { now: NOW }).iso).toBe("2026-07-31");
  });

  it("no-year dates infer the next occurrence from the frozen now", () => {
    // now = Oct 16 → Oct 31 is still ahead this year
    expect(parseDeadline("31 October", { now: NOW }).iso).toBe("2026-10-31");
    // March is behind → next year
    expect(parseDeadline("1 March", { now: NOW }).iso).toBe("2027-03-01");
  });

  it("rolling admissions — never a fabricated date", () => {
    expect(parseDeadline("Rolling", { now: NOW })).toEqual({ iso: null, kind: "rolling", raw: "Rolling" });
    expect(parseDeadline("Applications accepted year-round", { now: NOW }).kind).toBe("rolling");
    expect(parseDeadline("No deadline", { now: NOW }).kind).toBe("rolling");
  });

  it("recurring windows carry a month/season cycle hint", () => {
    const annual = parseDeadline("Annual — opens each October", { now: NOW });
    expect(annual.kind).toBe("recurring");
    expect(annual.cycle).toBe("october");
    expect(annual.iso).toBeNull();
    expect(parseDeadline("Opens each autumn", { now: NOW })).toMatchObject({ kind: "recurring", cycle: "autumn" });
  });

  it("season+year → unknown kind with a cycle hint (no invented day)", () => {
    expect(parseDeadline("Autumn 2026 intake", { now: NOW }))
      .toEqual({ iso: null, kind: "unknown", cycle: "2026-autumn", raw: "Autumn 2026 intake" });
  });

  it("month-only text → unknown + machine-usable cycle, no fake day", () => {
    expect(parseDeadline("Oct 2026", { now: NOW })).toEqual({ iso: null, kind: "unknown", cycle: "2026-10", raw: "Oct 2026" });
    expect(parseDeadline("October 2026", { now: NOW }).cycle).toBe("2026-10");
    expect(parseDeadline("October", { now: NOW })).toEqual({ iso: null, kind: "unknown", cycle: "october", raw: "October" });
  });

  it("garbage, empty and impossible dates are 'unknown' — never guessed", () => {
    expect(parseDeadline("asdf qwerty", { now: NOW })).toEqual({ iso: null, kind: "unknown", raw: "asdf qwerty" });
    expect(parseDeadline("", { now: NOW }).kind).toBe("unknown");
    expect(parseDeadline(null, { now: NOW }).iso).toBeNull();
    expect(parseDeadline("31 February 2026", { now: NOW }).kind).toBe("unknown");
    expect(parseDeadline("2026-13-45", { now: NOW }).kind).toBe("unknown");
  });
});

describe("parseMoney (never invents a figure)", () => {
  it("ranges take the LOW bound and keep the currency", () => {
    expect(parseMoney("€1,200–1,500")).toEqual({ amount: 1200, currency: "EUR", raw: "€1,200–1,500" });
    expect(parseMoney("between 10,000 and 20,000 USD")).toMatchObject({ amount: 10000, currency: "USD" });
  });

  it("European decimal commas vs thousands dots", () => {
    expect(parseMoney("1.200,50 €")).toEqual({ amount: 1200.5, currency: "EUR", raw: "1.200,50 €" });
    expect(parseMoney("$1,200.50")).toEqual({ amount: 1200.5, currency: "USD", raw: "$1,200.50" });
    expect(parseMoney("$55,000")).toEqual({ amount: 55000, currency: "USD", raw: "$55,000" });
    expect(parseMoney("1.200 €")).toEqual({ amount: 1200, currency: "EUR", raw: "1.200 €" }); // 3-digit group = thousands
  });

  it("free is a fact (0), not unknown", () => {
    expect(parseMoney("Free")).toEqual({ amount: 0, currency: "USD", raw: "Free" });
    expect(parseMoney("Tuition-free")).toMatchObject({ amount: 0 });
  });

  it("'Fully funded' states no figure — amount null, raw preserved", () => {
    expect(parseMoney("Fully funded")).toEqual({ amount: null, currency: "", raw: "Fully funded" });
  });

  it("yen and symbol detection", () => {
    expect(parseMoney("¥1,200,000")).toEqual({ amount: 1200000, currency: "JPY", raw: "¥1,200,000" });
    expect(parseMoney("£9,250")).toEqual({ amount: 9250, currency: "GBP", raw: "£9,250" });
  });

  it("garbage → null amount, no invented currency", () => {
    expect(parseMoney("variable stipend")).toEqual({ amount: null, currency: "", raw: "variable stipend" });
    expect(parseMoney("")).toEqual({ amount: null, currency: "", raw: "" });
    expect(detectCurrency("tuition is 500 per year")).toBe(""); // no symbol/word → honest ""
  });
});

describe("normalizeName / slugifyForUni (dedup keys)", () => {
  it("strips diacritics and expands ampersands", () => {
    expect(normalizeName("Universität München")).toBe("universitat munchen");
    expect(normalizeName("Café Mongane & Co.")).toBe("cafe mongane and co");
    expect(normalizeName("A&T Institute")).toBe("a and t institute");
  });

  it("is stable across equivalent spellings (dedup invariant)", () => {
    expect(normalizeName("Ecole Polytechnique Fédérale")).toBe(normalizeName("École Polytechnique Fédérale"));
  });

  it("slugs ascii-fold non-ASCII names and append the country code", () => {
    expect(slugifyForUni("Straße Universität", "DE")).toBe("strasse-universitat-de");
    expect(slugifyForUni("University of Testing", "DE")).toBe("university-of-testing-de");
    expect(slugifyForUni("", "")).toBe("");
  });
});

describe("safeText (storage hygiene)", () => {
  it("drops script/style contents and remaining tags", () => {
    expect(safeText('<p>Hello <script>alert("x")</script> world</p>')).toBe("Hello world");
    expect(safeText("<style>.x{}</style>Bienvenue")).toBe("Bienvenue");
  });

  it("strips control and zero-width characters, collapses whitespace", () => {
    expect(safeText("a\u0000b\u0007c\u007F")).toBe("abc");
    expect(safeText("a\u200Bb​c")).toBe("abc");
    expect(safeText("  many    spaces \n here  ")).toBe("many spaces here");
  });

  it("caps length and handles falsy input", () => {
    expect(safeText("x".repeat(50), 10).length).toBe(10);
    expect(safeText("")).toBe("");
    expect(safeText(undefined as unknown as string)).toBe("");
  });
});

describe("completenessUni / completenessSch (published rubric)", () => {
  it("empty records score 0", () => {
    expect(completenessUni({})).toBe(0);
    expect(completenessSch({})).toBe(0);
  });

  it("fully-populated records score 100", () => {
    expect(completenessUni({
      name: "Test University", country: "Germany", city: "Munich", website: "https://uni.example",
      degrees: ["bachelor"], languages: ["English"], fields: ["CS"], tests: ["TOEFL"],
      founded: 1868, lat: 48.1, lng: 11.5, tuitionIntl: 3000, deadlines: [{ intake: "Fall 2026" }],
    })).toBe(100);
    expect(completenessSch({
      name: "Award", provider: "Foundation", url: "https://scholarship.example",
      levels: ["master"], countryEligibility: ["Kenya"], deadline: "2026-10-31",
      amount: 5000, benefits: ["stipend"], description: "An award.",
    })).toBe(100);
  });

  it("partial records score the exact published weight sums", () => {
    // name 10 + country 10 + website 15 = 35; tuitionIntl 0 counts as absent
    expect(completenessUni({ name: "T", country: "C", website: "https://x", tuitionIntl: 0 })).toBe(35);
    // amount 0 ("free") IS a stated fact and counts (5)
    expect(completenessSch({ name: "A", provider: "P", url: "https://x", amount: 0 })).toBe(55); // 15+15+20+5
    // location needs BOTH lat and lng
    expect(completenessUni({ name: "T", lat: 48.1 })).toBe(10);
  });
});

describe("politeFetch layering (offline, injected fetch)", () => {
  beforeEach(() => { clearRobotsCache(); clearRateLimiter(); });

  const robots404 = (url: string) =>
    String(url).endsWith("/robots.txt")
      ? Promise.resolve(new Response(null, { status: 404 }))
      : null;

  it("fetches through robots + rate limiter and decodes the body", async () => {
    const impl = ((url: string) => {
      return robots404(url) ?? Promise.resolve(new Response("ok body", {
        status: 200, headers: { "content-type": "text/plain; charset=utf-8" },
      }));
    }) as unknown as typeof fetch;
    const res = await politeFetch("https://fetchtest.example/page", { fetchImpl: impl, rateMs: 0 });
    expect(res.status).toBe(200);
    expect(res.body).toBe("ok body");
    expect(res.notModified).toBe(false);
    expect(res.charset).toBe("utf-8");
  });

  it("conditional GET: 304 short-circuits with an empty body", async () => {
    const impl = ((url: string) => {
      return robots404(url) ?? Promise.resolve(new Response(null, { status: 304 }));
    }) as unknown as typeof fetch;
    const res = await politeFetch("https://etchtest.example/page", { fetchImpl: impl, rateMs: 0, etag: '"v1"' });
    expect(res.status).toBe(304);
    expect(res.notModified).toBe(true);
    expect(res.body).toBe("");
    expect(res.bytes).toBe(0);
  });

  it("redirects are re-validated — a hop to loopback throws policy", async () => {
    const impl = ((url: string) => {
      return robots404(url) ?? Promise.resolve(new Response(null, {
        status: 302, headers: { location: "http://127.0.0.1/steal" },
      }));
    }) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await politeFetch("https://redirect.example/page", { fetchImpl: impl, rateMs: 0 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FetchError);
    expect((caught as FetchError).errorClass).toBe("policy");
  });

  it("robots-disallowed paths throw policy errors", async () => {
    const impl = ((url: string) => {
      if (String(url).endsWith("/robots.txt")) {
        return Promise.resolve(new Response("User-agent: *\nDisallow: /private/", { status: 200 }));
      }
      return Promise.resolve(new Response("nope", { status: 200 }));
    }) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await politeFetch("https://blocked.example/private/x", { fetchImpl: impl, rateMs: 0 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FetchError);
    expect((caught as FetchError).errorClass).toBe("policy");
  });

  it("HTTP 429 surfaces as a transient FetchError carrying Retry-After", async () => {
    const impl = ((url: string) => {
      return robots404(url) ?? Promise.resolve(new Response(null, { status: 429, headers: { "retry-after": "30" } }));
    }) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await politeFetch("https://limited.example/page", { fetchImpl: impl, rateMs: 0 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FetchError);
    expect((caught as FetchError).errorClass).toBe("transient");
    expect((caught as FetchError).retryAfterMs).toBe(30_000);
  });
});
