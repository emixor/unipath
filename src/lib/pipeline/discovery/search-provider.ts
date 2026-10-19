/**
 * UniPath Autonomous Source Discovery — pluggable search provider adapter.
 *
 * Spec §5.1-D: search-based discovery must be OPTIONAL and pluggable. The
 * core ingestion system is fully functional with provider === null (channels
 * link/sitemap/feed/directory/entity/domain-expansion need no search at all).
 *
 * Providers:
 *   - ZaiSearchProvider  — uses z-ai-web-dev-sdk's web_search function
 *     (server-side only; the worker/Next server are backend contexts).
 *   - NullSearchProvider — always-empty fallback returned when no provider is
 *     configured; the pipeline reports search as "unavailable", never fakes it.
 *
 * Failures are isolated: a broken provider throws → channel records the
 * failure and the rest of discovery continues.
 */
import { logLine } from "../engine";

export interface SearchResultItem {
  url: string;
  title: string;
  snippet: string;
}

export interface SearchProvider {
  readonly name: string;
  search(query: string, limit: number): Promise<SearchResultItem[]>;
}

/* ————— z-ai provider (lazy import; backend-only SDK) ————— */

let zaiPromise: Promise<unknown> | null = null;

async function getZai(): Promise<{ functions: { invoke: (fn: string, args: unknown) => Promise<unknown> } } | null> {
  try {
    if (!zaiPromise) {
      const mod = (await import("z-ai-web-dev-sdk")) as any;
      zaiPromise = mod.default?.create?.() ?? mod.create?.() ?? null;
    }
    return (await zaiPromise) as { functions: { invoke: (fn: string, args: unknown) => Promise<unknown> } } | null;
  } catch (e) {
    logLine("warn", "z-ai search provider unavailable", { error: String(e).slice(0, 160) });
    zaiPromise = Promise.resolve(null);
    return null;
  }
}

export class ZaiSearchProvider implements SearchProvider {
  readonly name = "zai-web-search";

  async search(query: string, limit: number): Promise<SearchResultItem[]> {
    const zai = await getZai();
    if (!zai) return [];
    // SDK shape: functions.invoke("web_search", { query, num }) → items
    const raw = (await zai.functions.invoke("web_search", { query, num: Math.min(Math.max(limit, 1), 10) })) as
      | { url?: string; name?: string; snippet?: string }[]
      | { data?: { url?: string; name?: string; snippet?: string }[] };
    const items = Array.isArray(raw) ? raw : Array.isArray((raw as { data?: unknown }).data) ? (raw as { data: { url?: string; name?: string; snippet?: string }[] }).data : [];
    return items
      .filter((it) => it && typeof it.url === "string" && it.url.startsWith("http"))
      .slice(0, limit)
      .map((it) => ({ url: it.url as string, title: (it.name ?? "").slice(0, 200), snippet: (it.snippet ?? "").slice(0, 300) }));
  }
}

/* ————— null provider (core stays functional without any search vendor) ————— */

export class NullSearchProvider implements SearchProvider {
  readonly name = "none";
  async search(): Promise<SearchResultItem[]> {
    return [];
  }
}

/**
 * Provider resolution: env UNIPATH_SEARCH_PROVIDER = "zai" (default) | "none".
 * Never throws — a missing SDK degrades to the null provider.
 */
export function getSearchProvider(): SearchProvider {
  const pref = (process.env.UNIPATH_SEARCH_PROVIDER ?? "zai").toLowerCase();
  if (pref === "none") return new NullSearchProvider();
  return new ZaiSearchProvider();
}

/** True when the provider can plausibly return results (used for honest UI labels). */
export async function providerAvailable(p: SearchProvider): Promise<boolean> {
  if (p instanceof NullSearchProvider) return false;
  try {
    const r = await p.search("university scholarships international test probe", 1);
    return r.length > 0;
  } catch {
    return false;
  }
}
