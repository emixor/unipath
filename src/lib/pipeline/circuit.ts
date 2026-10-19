/**
 * UniPath Data Pipeline — status classification + circuit breakers.
 *
 * Pure, dependency-free logic (injectable clock) so the engine and queue can
 * unit-test retry/breaker behavior without network or timers.
 */

import type { ErrorClass } from "./types";

/**
 * Map an HTTP status to an ErrorClass:
 *   429             → "transient" (honor Retry-After; engine decides)
 *   408, 5xx        → "transient" (incl. 521-523 origin-down codes)
 *   401, 403        → "policy"    (bot-blocked — never blind-retry, re-plan source)
 *   other 4xx       → "permanent"
 * Statuses outside those bands (≥600, <400 misuse) default to "permanent".
 */
export function classifyHttpStatus(status: number): ErrorClass {
  if (status === 429 || status === 408) return "transient";
  if (status >= 500 && status <= 599) return "transient";
  if (status === 401 || status === 403) return "policy";
  if (status >= 400 && status < 500) return "permanent";
  return "permanent";
}

export interface CircuitBreakerOpts {
  /** Consecutive failures in "closed" before the breaker opens. Default 5. */
  failThreshold?: number;
  /** How long the breaker stays open before allowing a half-open probe. Default 60 000 ms. */
  openMs?: number;
  /** Injectable clock for tests. Defaults to real time. */
  now?: () => Date;
}

/**
 * Consecutive-failure circuit breaker (classic closed/open/half-open):
 *   closed    → failures counted; N consecutive failures → open
 *   open      → canPass() false; after openMs → half-open
 *   half-open → canPass() true (single probe by convention); success → closed,
 *               failure → open again immediately (timer reset).
 * Pure state machine — no I/O, no timers of its own; the caller owns retries.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAtMs = 0;
  private currentState: "closed" | "open" | "half-open" = "closed";
  private readonly failThreshold: number;
  private readonly openMs: number;
  private readonly now: () => Date;

  constructor(opts?: CircuitBreakerOpts) {
    this.failThreshold = Math.max(1, opts?.failThreshold ?? 5);
    this.openMs = Math.max(0, opts?.openMs ?? 60_000);
    this.now = opts?.now ?? (() => new Date());
  }

  /** Materializes the open → half-open transition lazily. */
  get state(): "closed" | "open" | "half-open" {
    if (this.currentState === "open" && this.now().getTime() - this.openedAtMs >= this.openMs) {
      this.currentState = "half-open";
    }
    return this.currentState;
  }

  canPass(): boolean {
    return this.state !== "open";
  }

  recordSuccess(): void {
    this.failures = 0;
    this.currentState = "closed";
  }

  recordFailure(): void {
    const before = this.state; // materialize half-open transition first
    this.failures += 1;
    if (before === "half-open" || this.failures >= this.failThreshold) {
      this.currentState = "open";
      this.openedAtMs = this.now().getTime();
      this.failures = 0; // next open period starts with a fresh count
    }
  }
}
