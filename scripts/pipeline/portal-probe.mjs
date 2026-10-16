import { portalAdapter } from "../../src/lib/pipeline/adapters/portal.ts";
import { politeFetch } from "../../src/lib/pipeline/fetcher.ts";
const mk = (src) => ({
  sourceKey: src, now: new Date(),
  fetch: (url, init) => politeFetch(url, { ...init, sourceKey: src, rateMs: 0, timeoutMs: 25000 }),
  log: (l, m) => console.log(`[${l}]`, m.slice(0, 160)),
});
for (const src of ["campusfrance.eiffel", "australia.awards", "fulbright.foreign"]) {
  try {
    const out = await portalAdapter.run(mk(src), { jobId: "probe", sourceKey: src, kind: "discover", url: "", payload: {} });
    console.log(src, "→", JSON.stringify({ records: out.records.length, claims: out.claims.length, metrics: out.metrics, sample: out.records[0] ? { name: out.records[0].name, deadline: out.records[0].deadline, url: out.records[0].url } : null }));
  } catch (e) {
    console.log(src, "THREW:", String(e).slice(0, 120));
  }
}
