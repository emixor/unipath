/**
 * The published FX table — ONE table, shared by the server (offer math) and
 * the client (home-currency display), so the same rate can never disagree
 * with itself. Static by design: self-hosters edit this file; live rates
 * would need a network call per page load and drift silently. Every surface
 * that uses it labels the conversion as an approximation.
 */
export const FX_TO_USD: Record<string, number> = {
  USD: 1, EUR: 1.09, GBP: 1.27, CAD: 0.74, AUD: 0.66, CHF: 1.12,
  SGD: 0.75, JPY: 0.0067, CNY: 0.14, INR: 0.012, NGN: 0.00065,
  AED: 0.27, KRW: 0.00073, SEK: 0.095, NZD: 0.61, ZAR: 0.055,
};

/** USD → target currency. */
export const fromUSD = (usd: number, cur: string) =>
  Math.round(usd / (FX_TO_USD[cur] ?? 1));

/** Human line for the current rate, e.g. "1 EUR = $1.09". */
export const rateLine = (cur: string) =>
  `1 ${cur} = $${FX_TO_USD[cur] ?? 1}`;
