// Probe the official-site adapter directly on MIT (fast, known-live).
import { officialSiteAdapter } from "../../src/lib/pipeline/adapters/official-site.ts";
import { politeFetch } from "../../src/lib/pipeline/fetcher.ts";
const ctx = {
  sourceKey: "official.sites",
  now: new Date(),
  fetch: (url, init) => politeFetch(url, { ...init, sourceKey: "official.sites", rateMs: 0, timeoutMs: 15000 }),
  log: (level, msg) => console.log(`[${level}]`, msg),
};
const out = await officialSiteAdapter.run(ctx, { jobId: "probe", sourceKey: "official.sites", kind: "verify", url: "", payload: { universityId: "cmvam2nqe0000nkv6qpy8zb1k" } });
console.log(JSON.stringify({ records: out.records.length, claims: out.claims.map(c => ({ field: c.field, method: c.method, evidence: c.evidence.slice(0, 60) })), metrics: out.metrics }, null, 1));
