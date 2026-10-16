/**
 * UniPath Data Pipeline — deterministic normalizers.
 *
 * Pure functions, no I/O, no clocks except where explicitly injected
 * (parseDeadline opts.now). Same input → same output, always: TRUTH and
 * IDEMPOTENCE invariants (types.ts) depend on this.
 *
 * Honesty rules embedded here:
 *  - parseMoney never invents a figure ("Fully funded" → amount null).
 *  - parseDeadline never guesses beyond the documented year inference.
 *  - FX conversion is display-only and never replaces the original value.
 */

import type { DeadlineKind } from "./types";
import { COMPLETENESS_WEIGHTS } from "./types";

// ---------------------------------------------------------------------------
// Text basics
// ---------------------------------------------------------------------------

export function nfc(s: string): string {
  return String(s ?? "").normalize("NFC");
}

/**
 * Defensive text cleaning for storage: NFC, drop script/style blocks, strip
 * remaining HTML tags, strip control/zero-width chars, collapse whitespace,
 * cap length. Falsy → "".
 */
export function safeText(raw: string, maxLen = 500): string {
  if (!raw) return "";
  let s = String(raw).normalize("NFC");
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " "); // drop block contents
  s = s.replace(/<[^>]*>/g, " "); // strip remaining tags
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""); // control chars (escapes only — no literal control chars)
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, ""); // zero-width
  s = s.replace(/\s+/g, " ").trim();
  if (maxLen > 0 && s.length > maxLen) s = s.slice(0, maxLen).trimEnd();
  return s;
}

/**
 * Matching key for dedup: NFC → lowercase → strip diacritics (NFD + \p{M})
 * → "&" becomes "and" → punctuation removed → spaces collapsed.
 */
export function normalizeName(s: string): string {
  if (!s) return "";
  let out = String(s).normalize("NFC").toLowerCase();
  out = out.normalize("NFD").replace(/\p{M}/gu, "");
  out = out.replace(/&/g, " and ");
  out = out.replace(/[^\p{L}\p{N}\s]+/gu, " ");
  return out.replace(/\s+/g, " ").trim();
}

/** Letters NFD cannot decompose — pre-mapped before slug stripping. */
const ASCII_FOLD: Record<string, string> = {
  ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ð: "d", þ: "th", ł: "l", ı: "i",
};

/**
 * Deterministic university slug: ascii-ish name slug + "-" + lowercase
 * ISO country code, e.g. ("University of Testing", "DE") → "university-of-testing-de".
 * Max 80 chars total, no trailing dashes.
 */
export function slugifyForUni(name: string, countryCode: string): string {
  const cc = String(countryCode ?? "").trim().toLowerCase();
  let n = String(name ?? "").normalize("NFC").toLowerCase();
  if (!/^[\x20-\x7e]*$/.test(n)) {
    n = n.replace(/[øæœßđðþłı]/g, (c) => ASCII_FOLD[c] ?? c)
      .normalize("NFD")
      .replace(/\p{M}/gu, "");
  }
  let slug = n.replace(/[^a-z0-9]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const total = 80;
  if (cc) {
    if (slug) {
      const room = total - cc.length - 1;
      if (slug.length > room) slug = slug.slice(0, room).replace(/-+$/, "");
      slug = `${slug}-${cc}`;
    } else {
      slug = cc;
    }
  }
  return slug.slice(0, total).replace(/-+$/, "");
}

// ---------------------------------------------------------------------------
// ISO dates
// ---------------------------------------------------------------------------

const ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|z|[+-]\d{2}:?\d{2})?)?$/;

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  const table = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m === 2 && isLeapYear(y)) return 29;
  return table[m - 1] ?? 0;
}

function validYMD(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1000 || y > 9999) return false;
  if (m < 1 || m > 12) return false;
  return d >= 1 && d <= daysInMonth(y, m);
}

/** "YYYY-MM-DD" string (strict: 2-digit month/day, valid calendar ranges). */
export function makeIsoDate(y: number, m: number, d: number): string | null {
  if (!validYMD(y, m, d)) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Strict ISO-8601 parser: YYYY-MM-DD, optionally with time (T or space) and
 * Z/±hh:mm(:ss) offset. Month/day ranges validated strictly (no 2026-02-30).
 * Date-only values → UTC midnight; naive datetimes are treated as UTC
 * (deterministic). Returns null on anything else.
 */
export function parseIsoDate(s: string): Date | null {
  const m = ISO_DATE_RE.exec(String(s ?? "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!validYMD(y, mo, d)) return null;
  if (m[4] != null) {
    const hh = Number(m[4]);
    const mm = Number(m[5]);
    const ss = m[6] ? Number(m[6]) : 0;
    if (hh > 23 || mm > 59 || ss > 60) return null;
    let offsetMs = 0;
    const tz = m[7];
    if (tz && /^[+-]/.test(tz)) {
      const digits = tz.slice(1).replace(":", "");
      const oh = Number(digits.slice(0, 2));
      const om = Number(digits.slice(2, 4));
      if (oh > 23 || om > 59) return null;
      offsetMs = (tz[0] === "+" ? 1 : -1) * (oh * 60 + om) * 60_000;
    }
    return new Date(Date.UTC(y, mo - 1, d, hh, mm, ss) - offsetMs);
  }
  return new Date(Date.UTC(y, mo - 1, d));
}

// ---------------------------------------------------------------------------
// parseDeadline — ≥15 natural formats → { iso, kind, cycle }
// ---------------------------------------------------------------------------

export interface ParsedDeadline {
  iso: string | null;
  kind: DeadlineKind;
  /** Machine-usable cycle hint: "2026-10" (month-only text), "2026-autumn",
   *  "october" (recurring month), or the inferred "YYYY" is NOT emitted. */
  cycle?: string;
  /** Cleaned raw text, always present — provenance for ambiguous parses. */
  raw: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/** Month words incl. abbreviations; longer forms first so "january" wins over "jan". */
const MONTH_WORD_ALT =
  "january|february|september|november|december|october|august|april|march|june|july|jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec";

const SEASON_ALT = "spring|summer|autumn|fall|winter";
const MONTH_OR_SEASON_ALT = `${MONTH_WORD_ALT}|${SEASON_ALT}`;

function monthFromName(token: string): number | null {
  return MONTHS[token.toLowerCase()] ?? null;
}

/** Next upcoming occurrence of (month, day) relative to `now` (UTC). */
function inferYear(month: number, day: number, now: Date): number {
  const y = now.getUTCFullYear();
  const nm = now.getUTCMonth() + 1;
  const nd = now.getUTCDate();
  if (month < nm || (month === nm && day < nd)) return y + 1;
  return y;
}

interface SingleDate {
  iso: string;
  yearExplicit: boolean;
}

/**
 * Parse one absolute date expression (no ranges/recurring/rolling keywords).
 * `defaultYear` is used when the text omits the year (range left-hand side).
 */
function parseSingleDate(text: string, now: Date, defaultYear?: number): SingleDate | null {
  const t = text.trim();
  if (!t) return null;

  // ISO datetime / date (lenient digits here; strictness lives in parseIsoDate).
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[Tt\s].*)?$/.exec(t);
  if (m) {
    const iso = makeIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return { iso, yearExplicit: true };
  }
  // 2026/10/31 or 2026.10.31
  m = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(t);
  if (m) {
    const iso = makeIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return { iso, yearExplicit: true };
  }
  // 31 October 2026 / 21st March 2027 / 31 Oct, 2026
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,})\.?(?:\s*,\s*|\s+)(\d{4})$/i.exec(t);
  if (m) {
    const mo = monthFromName(m[2]);
    // makeIsoDate takes (year, month, day): m[1]=day, m[2]=month name, m[3]=year.
    const iso = mo ? makeIsoDate(Number(m[3]), mo, Number(m[1])) : null;
    if (iso) return { iso, yearExplicit: true };
  }
  // October 31, 2026 / Oct. 31 2026
  m = /^([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s+(\d{4})$/i.exec(t);
  if (m) {
    const mo = monthFromName(m[1]);
    const iso = mo ? makeIsoDate(Number(m[3]) , mo, Number(m[2])) : null;
    if (iso) return { iso, yearExplicit: true };
  }
  // 31/10/2026, 10/31/2026, 31.10.2026, 31-10-2026, 31/10/26
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    // Disambiguation (documented): a number > 12 cannot be a month, so it must
    // be the day; if only the SECOND number is > 12 it is the day (US style);
    // ambiguous small/small defaults to DD/MM (e.g. 01/02/2026 → Feb 1).
    let day: number, mo: number;
    if (a > 12 && b <= 12) { day = a; mo = b; }       // 31/10 → 31 can't be a month
    else if (b > 12 && a <= 12) { mo = a; day = b; }  // 10/31 → 31 can't be a month
    else { day = a; mo = b; }                          // ambiguous → DD/MM default
    const iso = makeIsoDate(y, mo, day);
    if (iso) return { iso, yearExplicit: true };
  }
  // 31 October (no year) → infer
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,})\.?$/i.exec(t);
  if (m) {
    const mo = monthFromName(m[2]);
    const day = Number(m[1]);
    if (mo) {
      const y = defaultYear ?? inferYear(mo, day, now);
      const iso = makeIsoDate(y, mo, day);
      if (iso) return { iso, yearExplicit: false };
    }
  }
  // October 31 (no year) → infer
  m = /^([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/i.exec(t);
  if (m) {
    const mo = monthFromName(m[1]);
    const day = Number(m[2]);
    if (mo) {
      const y = defaultYear ?? inferYear(mo, day, now);
      const iso = makeIsoDate(y, mo, day);
      if (iso) return { iso, yearExplicit: false };
    }
  }
  return null;
}

function unknown(raw: string): ParsedDeadline {
  return { iso: null, kind: "unknown", raw };
}

function fixed(iso: string, raw: string): ParsedDeadline {
  return { iso, kind: "fixed", raw };
}

/**
 * Deadline parser covering the ≥15 formats pipelines actually meet:
 *  - ISO dates/datetimes ("2026-10-31", "2026-10-31T23:59:00Z",
 *    "Deadline: 2026-10-31 23:59 CET" — timezone suffix is dropped)
 *  - "31 October 2026", "October 31, 2026", "31 Oct 2026", "21st March 2027"
 *  - numeric: "31/10/2026" (DD/MM default — documented), "10/31/2026" (first
 *    part > 12 → US reading), "2026/10/31", "2026.10.31", 2-digit years
 *  - ranges "1 March – 31 July 2026" → the END date is the deadline
 *  - no-year "31 October" → next upcoming occurrence vs opts.now
 *  - month-only "Oct 2026" → iso null, kind unknown, cycle "2026-10"
 *  - "Rolling admissions" / "year-round" / "no deadline" → kind rolling
 *  - "Opens each October" / "Annual — opens every October" / "Each autumn"
 *    → kind recurring, cycle = month/season hint
 *  - "Autumn 2026 intake" → kind unknown, cycle "2026-autumn"
 *  - empty/gibberish → { iso: null, kind: "unknown" }
 */
export function parseDeadline(raw: string | null | undefined, opts?: { now?: Date }): ParsedDeadline {
  const input = String(raw ?? "");
  let s = input.normalize("NFC").trim();
  // Strip common labels/prefixes and trailing punctuation.
  s = s.replace(/^(?:application\s+)?(?:deadline|due(?:\s+date)?|closes?|apply\s+by|submit\s+by)\s*[:\-–—]?\s*/i, "");
  s = s.replace(/[.,;:]+$/, "").trim();
  if (!s) return unknown(s);

  const now = opts?.now ?? new Date();

  // Rolling admissions.
  if (/\brolling\b/i.test(s) || /year[-\s]?round/i.test(s) || /\bno\s+deadline\b/i.test(s) ||
      /accepted?\s+(?:anytime|year[-\s]?round)/i.test(s)) {
    return { iso: null, kind: "rolling", raw: s };
  }

  // Recurring: "each/every <month|season>", "annual(ly)".
  const recurringM = s.match(new RegExp(`\\b(?:each|every)\\s+(${MONTH_OR_SEASON_ALT})\\b`, "i"))
    ?? s.match(new RegExp(`\\bopens?\\s+(?:in\\s+|each\\s+|every\\s+)?(${MONTH_OR_SEASON_ALT})\\b`, "i"))
    ?? s.match(/\bannual(?:ly)?\b/i);
  if (recurringM) {
    const hint = recurringM[1] ? recurringM[1].toLowerCase() : undefined;
    return { iso: null, kind: "recurring", ...(hint ? { cycle: hint === "fall" ? "autumn" : hint } : {}), raw: s };
  }

  // Season + year: "Autumn 2026 intake", "Fall 2026", "2026 spring".
  const seasonYearM =
    s.match(new RegExp(`\\b(${SEASON_ALT})\\b[\\s,]*(\\d{4})`, "i")) ??
    s.match(new RegExp(`\\b(\\d{4})[\\s,]*(${SEASON_ALT})\\b`, "i"));
  if (seasonYearM) {
    const season = (seasonYearM[1] || seasonYearM[2]).toLowerCase();
    const year = seasonYearM[1].match(/^\d{4}$/) ? seasonYearM[1] : seasonYearM[2];
    return { iso: null, kind: "unknown", cycle: `${year}-${season === "fall" ? "autumn" : season}`, raw: s };
  }

  // Ranges: "1 March – 31 July 2026" — end date is the deadline. En/em dashes,
  // spaced hyphens and "to/through/until" split; ISO hyphens (unspaced) don't.
  const parts = s.split(/\s*(?:[–—]|\bto\b|\bthrough\b|\buntil\b)\s*|\s-\s/i).filter((p) => p.trim());
  if (parts.length > 1) {
    const right = parseSingleDate(parts[parts.length - 1], now);
    if (right) {
      const left = parseSingleDate(parts[0], now, Number(right.iso.slice(0, 4)));
      const endIso = left && left.iso > right.iso ? left.iso : right.iso;
      return fixed(endIso, s);
    }
    // Fall through if the right side isn't a date.
  }

  // Single absolute date.
  const single = parseSingleDate(s, now);
  if (single) return fixed(single.iso, s);

  // Month-only: "Oct 2026", "October 2026", "2026 October", bare "October".
  let mm = s.match(new RegExp(`^(${MONTH_WORD_ALT})\\.?\\s+(\\d{4})$`, "i"));
  if (mm) {
    const mo = monthFromName(mm[1]);
    if (mo) return { iso: null, kind: "unknown", cycle: `${mm[2]}-${String(mo).padStart(2, "0")}`, raw: s };
  }
  mm = s.match(new RegExp(`^(\\d{4})\\s+(${MONTH_WORD_ALT})$`, "i"));
  if (mm) {
    const mo = monthFromName(mm[2]);
    if (mo) return { iso: null, kind: "unknown", cycle: `${mm[1]}-${String(mo).padStart(2, "0")}`, raw: s };
  }
  mm = s.match(new RegExp(`^(${MONTH_WORD_ALT})\\.?$`, "i"));
  if (mm) {
    return { iso: null, kind: "unknown", cycle: mm[1].toLowerCase(), raw: s };
  }

  return unknown(s);
}

// ---------------------------------------------------------------------------
// parseMoney + FX
// ---------------------------------------------------------------------------

export interface ParsedMoney {
  /** null = no figure stated (or garbage). 0 only when text says free/zero. */
  amount: number | null;
  /** ISO-4217 code when detected; "" otherwise. */
  currency: string;
  /** Original input, preserved verbatim. */
  raw: string;
}

const CURRENCY_WORDS: Record<string, string> = {
  usd: "USD", eur: "EUR", gbp: "GBP", jpy: "JPY", cny: "CNY", rmb: "CNY",
  chf: "CHF", sek: "SEK", nok: "NOK", dkk: "DKK", inr: "INR", brl: "BRL",
  mxn: "MXN", zar: "ZAR", krw: "KRW", sgd: "SGD", hkd: "HKD", nzd: "NZD",
  aud: "AUD", cad: "CAD", pln: "PLN", czk: "CZK", huf: "HUF", ils: "ILS",
  aed: "AED", sar: "SAR", egp: "EGP", ngn: "NGN", kes: "KES", idr: "IDR",
  myr: "MYR", thb: "THB", php: "PHP", vnd: "VND", pkr: "PKR", bdt: "BDT",
  lkr: "LKR", rub: "RUB", try: "TRY",
};

/** Currency detection. Order = precedence. Documented defaults for the
 *  genuinely ambiguous symbols: bare ¥ → JPY (元/CNY words checked first),
 *  "kr" → SEK, "Rs" → INR, bare "R<number>" → ZAR. */
export function detectCurrency(s: string): string {
  const composite: [RegExp, string][] = [
    [/a\$/i, "AUD"], [/c\$/i, "CAD"], [/nz\$/i, "NZD"], [/r\$/i, "BRL"], [/us\$/i, "USD"],
  ];
  for (const [re, code] of composite) if (re.test(s)) return code;

  const word = s.match(/\b(usd|eur|gbp|jpy|cny|rmb|chf|sek|nok|dkk|inr|brl|mxn|zar|krw|sgd|hkd|nzd|aud|cad|pln|czk|huf|ils|aed|sar|egp|ngn|kes|idr|myr|thb|php|vnd|pkr|bdt|lkr|rub|try)\b/i);
  if (word) return CURRENCY_WORDS[word[1].toLowerCase()];

  const symbols: [RegExp, string][] = [
    [/€/, "EUR"], [/£/, "GBP"], [/¥/, "JPY"], [/元/, "CNY"], [/₹/, "INR"],
    [/₩/, "KRW"], [/₺/, "TRY"], [/₫/, "VND"], [/₱/, "PHP"], [/฿/, "THB"],
    [/₪/, "ILS"], [/₦/, "NGN"], [/৳/, "BDT"], [/zł/i, "PLN"], [/kč/i, "CZK"],
    [/\brm\b/i, "MYR"], [/\brp\b/i, "IDR"], [/\bft\b/i, "HUF"],
    [/\bkr\.?/i, "SEK"], [/\brs\.?/i, "INR"], [/(?:^|\s)r\s?\d/i, "ZAR"],
  ];
  for (const [re, code] of symbols) if (re.test(s)) return code;

  if (s.includes("$")) return "USD";
  return "";
}

/** Static, approximate, display-only rates (audited 2026-10; never authoritative). */
export const FX_TO_USD: Record<string, number> = {
  USD: 1, EUR: 1.08, GBP: 1.27, JPY: 0.0067, CNY: 0.14, AUD: 0.66, CAD: 0.74,
  CHF: 1.12, SEK: 0.095, NOK: 0.095, DKK: 0.145, INR: 0.012, BRL: 0.19,
  MXN: 0.058, ZAR: 0.055, KRW: 0.00073, SGD: 0.74, HKD: 0.128, NZD: 0.61,
  PLN: 0.25, CZK: 0.043, HUF: 0.0028, ILS: 0.27, AED: 0.27, SAR: 0.267,
  EGP: 0.021, NGN: 0.00065, KES: 0.0062, IDR: 0.000063, MYR: 0.21, THB: 0.028,
  PHP: 0.018, VND: 0.00004, PKR: 0.0036, BDT: 0.0085, LKR: 0.003, TRY: 0.031,
  RUB: 0.011,
};

/** Display-only USD conversion; null when the currency is unknown. Never
 *  overwrites the original currency/amount (callers keep both). */
export function toUSDDisplay(amount: number, currency: string): number | null {
  const rate = FX_TO_USD[String(currency ?? "").toUpperCase()];
  if (rate == null || !Number.isFinite(amount)) return null;
  return Math.round(amount * rate * 100) / 100;
}

/**
 * Parse a money string. Rules (documented):
 *  - ranges "€1,200–1,500" → the LOW bound
 *  - both separators → the LAST one is the decimal point ("1,200.50" en,
 *    "1.200,50" de/es)
 *  - single separator with 1-2 trailing digits → decimal; 3-digit groups →
 *    thousands ("1,200" → 1200, "1.200" → 1200, "1,50" → 1.5)
 *  - "Free"/"No tuition"/"Tuition-free" → amount 0 (currency detected or USD)
 *  - "Fully funded" (no figure) → amount null, raw preserved — never invented
 *  - garbage → { amount: null, currency: "", raw }
 */
export function parseMoney(raw: string | null | undefined): ParsedMoney {
  const r = String(raw ?? "");
  const s = r.normalize("NFC").trim();
  if (!s) return { amount: null, currency: "", raw: r };

  const currency = detectCurrency(s);

  if (!/\d/.test(s)) {
    if (/\b(?:free|no\s+tuition|tuition[-\s]?free|zero|no\s+fee|no\s+cost)\b/i.test(s)) {
      return { amount: 0, currency: currency || "USD", raw: r };
    }
    return { amount: null, currency: "", raw: r }; // incl. "Fully funded"
  }

  // Range → low bound. Splits: en/em dash, " to ", digit-hyphen-digit.
  const rangeParts = s.split(/\s*[–—]\s*|\s+to\s+|(?<=\d)\s*-\s*(?=\d)/i).filter((p) => p.trim());
  const seg = rangeParts.length > 1 ? rangeParts[0] : s;

  const numM = seg.match(/-?\d[\d\s.,'’]*/);
  if (!numM) return { amount: null, currency: "", raw: r };
  let numStr = numM[0].replace(/[\s'’]/g, "").replace(/^-/, "");

  const lastComma = numStr.lastIndexOf(",");
  const lastDot = numStr.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) numStr = numStr.replace(/\./g, "").replace(",", ".");
    else numStr = numStr.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const frac = numStr.length - lastComma - 1;
    if (frac === 1 || frac === 2) numStr = numStr.replace(",", ".");
    else numStr = numStr.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const frac = numStr.length - lastDot - 1;
    if (frac === 3 && /^\d{1,3}(\.\d{3})+$/.test(numStr)) numStr = numStr.replace(/\./g, "");
  }

  const amount = Number.parseFloat(numStr);
  if (!Number.isFinite(amount)) return { amount: null, currency: "", raw: r };
  return { amount: Math.round(amount * 100) / 100, currency, raw: r };
}

// ---------------------------------------------------------------------------
// Completeness scoring (weights from types.ts — published rubric)
// ---------------------------------------------------------------------------

export interface UniCompletenessInput {
  name?: string;
  country?: string;
  city?: string;
  website?: string;
  degrees?: string[];
  languages?: string[];
  fields?: string[];
  tests?: string[];
  founded?: number | null;
  lat?: number | null;
  lng?: number | null;
  tuitionIntl?: number | null;
  deadlines?: unknown[];
}

export interface SchCompletenessInput {
  name?: string;
  provider?: string;
  url?: string;
  levels?: string[];
  countryEligibility?: string[];
  deadline?: string | null;
  amount?: number | null;
  benefits?: string[];
  description?: string;
}

const hasText = (v: string | null | undefined): boolean =>
  typeof v === "string" && v.trim().length > 0;
const hasItems = (v: unknown[] | null | undefined): boolean =>
  Array.isArray(v) && v.length > 0;

/** 0-100 per COMPLETENESS_WEIGHTS.university. tuition counts when > 0;
 *  location = lat AND lng; arrays count when non-empty. */
export function completenessUni(u: UniCompletenessInput): number {
  const w = COMPLETENESS_WEIGHTS.university;
  let score = 0;
  if (hasText(u.name)) score += w.name;
  if (hasText(u.country)) score += w.country;
  if (hasText(u.city)) score += w.city;
  if (hasText(u.website)) score += w.website;
  if (hasItems(u.degrees)) score += w.degrees;
  if (hasItems(u.languages)) score += w.languages;
  if (hasItems(u.fields)) score += w.fields;
  if (hasItems(u.tests)) score += w.tests;
  if (typeof u.founded === "number" && Number.isFinite(u.founded) && u.founded > 0) score += w.founded;
  if (typeof u.lat === "number" && Number.isFinite(u.lat) &&
      typeof u.lng === "number" && Number.isFinite(u.lng)) score += w.location;
  if (typeof u.tuitionIntl === "number" && Number.isFinite(u.tuitionIntl) && u.tuitionIntl > 0) score += w.tuition;
  if (hasItems(u.deadlines)) score += w.deadlines;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** 0-100 per COMPLETENESS_WEIGHTS.scholarship. amount counts when stated
 *  (including 0 = "free" is a fact); deadline counts when non-null. */
export function completenessSch(s: SchCompletenessInput): number {
  const w = COMPLETENESS_WEIGHTS.scholarship;
  let score = 0;
  if (hasText(s.name)) score += w.name;
  if (hasText(s.provider)) score += w.provider;
  if (hasText(s.url)) score += w.url;
  if (hasItems(s.levels)) score += w.levels;
  if (hasItems(s.countryEligibility)) score += w.eligibility;
  if (hasText(s.deadline ?? null)) score += w.deadline;
  if (typeof s.amount === "number" && Number.isFinite(s.amount)) score += w.amount;
  if (hasItems(s.benefits)) score += w.benefits;
  if (hasText(s.description)) score += w.description;
  return Math.max(0, Math.min(100, Math.round(score)));
}
