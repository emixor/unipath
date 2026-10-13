/**
 * Bounded local load test — UniPath QA mission Phase 6.
 * Fixed durations, gentle ramp, hard request cap. NOT a DoS tool.
 * Measures p50/p95/p99 latency and error rate for the hot read endpoints
 * and a write endpoint, at three concurrency tiers.
 */
const BASE = "http://localhost:3000";
const DURATION_MS = 12_000; // per tier
const HARD_CAP = 4000; // absolute request cap per tier

let cookie = "";
const results = [];

async function login() {
  const r = await fetch(BASE + "/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "demo", email: "amara@unipath.demo" }) });
  cookie = r.headers.get("set-cookie").split(";")[0];
}

async function burst(name, path, method = "GET", body = null, concurrency = 10, duration = DURATION_MS) {
  const lat = [];
  let errors = 0, count = 0;
  const deadline = Date.now() + duration;
  const worker = async () => {
    while (Date.now() < deadline && count < HARD_CAP) {
      const t0 = performance.now();
      try {
        const res = await fetch(BASE + path, {
          method,
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: body ? JSON.stringify(body) : undefined,
        });
        await res.arrayBuffer();
        if (res.status >= 500) errors++;
        else if (res.status === 429) { /* rate-limited writes are expected under load */ }
      } catch { errors++; }
      lat.push(performance.now() - t0);
      count++;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  lat.sort((a, b) => a - b);
  const pct = (p) => Math.round(lat[Math.floor(lat.length * p)] * 10) / 10;
  const rps = Math.round(count / (duration / 1000));
  results.push({ name, path, method, concurrency, count, errors, rps, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) });
  console.log(`${name} c=${concurrency}: ${count} reqs, ${rps}/s, err=${errors}, p50=${pct(0.5)}ms p95=${pct(0.95)}ms p99=${pct(0.99)}ms`);
}

async function memMB() {
  const fs = await import("fs");
  const line = fs.readFileSync("/proc/meminfo", "utf8");
  return Math.round(parseInt(line.match(/MemAvailable:\s+(\d+)/)[1]) / 1024);
}

async function main() {
  console.log("=== UniPath bounded load test ===");
  console.log("MemAvailable before:", memMB(), "MB");
  await login();

  // Baseline single requests
  await burst("warm-dashboard", "/api/dashboard", "GET", null, 1, 3000);
  // Tier 1: 5 concurrent reads
  await burst("read-dashboard", "/api/dashboard", "GET", null, 5);
  await burst("read-posts", "/api/posts?mode=smart", "GET", null, 5);
  // Tier 2: 10 concurrent mixed
  await burst("read-unis", "/api/universities?ranked=1", "GET", null, 10);
  await burst("read-health", "/api/health", "GET", null, 10);
  // Tier 3: 20 concurrent
  await burst("read-posts-c20", "/api/posts?mode=smart", "GET", null, 20);
  // Write path (bounded by rate limiter 30/min — expect 429s, which count as controlled)
  await burst("write-tasks", "/api/tasks", "POST", { title: "QA load task", quarter: "Testing & lists" }, 3, 8000);

  console.log("MemAvailable after:", memMB(), "MB");
  const fs = await import("fs");
  fs.writeFileSync("/home/z/my-project/tests/qa-harness/load-results.json", JSON.stringify(results, null, 2));
  console.log("=== load test done (bounded, local) ===");
}
main();
