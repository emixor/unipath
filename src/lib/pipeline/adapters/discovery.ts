/**
 * UniPath Autonomous Source Discovery — the "discovery" adapter.
 *
 * A first-class queue citizen (leases, retries, DLQ all work on it) whose
 * job stages cycle the discovery machinery:
 *
 *   stage "channels"  — run a bounded round-robin batch of discovery channels
 *   stage "assess"    — assess due candidates (trust + auto-registration)
 *   stage "coverage"  — compute coverage gaps (feeds prioritization + UI)
 *
 * Unlike extraction adapters, this one WRITES to the DB (candidates,
 * assessments, registrations) — that is its product. Records/claims stay
 * empty; everything else (health bookkeeping, run counters) is the engine's.
 */
import type { AdapterContext, AdapterOutput, JobSpec } from "../types";
import { runChannels } from "../discovery/channels";
import { assessBatch } from "../discovery/assess";
import { computeCoverage, recordChannelRun, loadStats } from "../discovery/stats";
import { getSearchProvider } from "../discovery/search-provider";

/** channel rotation: least-recently-run first, deterministic tie-break by name */
function pickChannels(stats: Awaited<ReturnType<typeof loadStats>>, n: number): string[] {
  const ALL = ["link", "sitemap", "feed", "entity", "search", "directory", "domain-expansion"];
  const lastRun = (ch: string): number => {
    const iso = stats.channels[ch]?.lastRunAt;
    const t = iso ? Date.parse(iso) : 0;
    return Number.isFinite(t) ? t : 0;
  };
  return [...ALL].sort((a, b) => lastRun(a) - lastRun(b) || a.localeCompare(b)).slice(0, n);
}

export const discoveryAdapter = {
  key: "discovery",
  describe(): string {
    return "Autonomous source discovery: channels → candidates → assessment → auto-registration";
  },
  async run(ctx: AdapterContext, job: JobSpec): Promise<AdapterOutput> {
    const stage = String(job.payload.stage ?? "channels");
    const metrics: Record<string, number> = {};

    if (stage === "assess") {
      const out = await assessBatch({
        db: ctx.db,
        fetch: (url, init) => ctx.fetch(url, init),
        now: ctx.now,
        log: (level, msg) => ctx.log(level, msg),
      });
      metrics.assessed = out.assessed;
      metrics.approved = out.approved;
      metrics.registered = out.registered;
      metrics.rejected = out.rejected;
      metrics.needsReview = out.needsReview;
      metrics.duplicate = out.duplicate;
      metrics.unavailable = out.unavailable;
      ctx.log("info", `assess: ${out.assessed} assessed, ${out.registered} auto-registered, ${out.rejected} rejected, ${out.needsReview} review, ${out.duplicate} duplicate`);
      for (const n of out.notes.slice(0, 5)) ctx.log("info", `assess: ${n}`);
      return { records: [], claims: [], done: true, metrics };
    }

    if (stage === "coverage") {
      const cov = await computeCoverage();
      metrics.gapCountries = cov.gapCountries.length;
      metrics.totalUniversities = cov.totalUniversities;
      metrics.totalScholarships = cov.totalScholarships;
      metrics.unlinkedUniversities = cov.unlinkedUniversities;
      ctx.log("info", `coverage: ${cov.totalUniversities} unis / ${cov.totalScholarships} schs, ${cov.gapCountries.length} gap countries, ${cov.unlinkedUniversities} unis without scholarship linkage`);
      return { records: [], claims: [], done: true, metrics };
    }

    if (stage === "parsers") {
      const out = await parserMaintenance(ctx);
      metrics.cfgTested = out.tested;
      metrics.cfgPromoted = out.promoted;
      metrics.cfgDrifted = out.drifted;
      metrics.cfgRetired = out.retired;
      metrics.cfgGenerated = out.generated;
      for (const n of out.notes) ctx.log("info", `parsers: ${n}`);
      return { records: [], claims: [], done: true, metrics };
    }

    // default: channels batch
    const requested = Array.isArray(job.payload.channels)
      ? (job.payload.channels as unknown[]).filter((c): c is string => typeof c === "string")
      : [];
    const channels = requested.length ? requested.slice(0, 4) : pickChannels(await loadStats(), 3);
    const results = await runChannels(
      {
        db: ctx.db,
        fetch: (url, init) => ctx.fetch(url, init),
        now: ctx.now,
        searchProvider: getSearchProvider(),
        budget: {
          maxFetches: 6,
          maxCandidates: Number(job.payload.maxCandidates ?? 15),
          maxDomains: 10,
        },
        log: (level, msg) => ctx.log(level, msg),
      },
      channels,
      typeof job.payload.sourceKey === "string" ? (job.payload.sourceKey as string) : undefined,
    );
    let enq = 0;
    let domains = 0;
    for (const r of results) {
      enq += r.candidatesEnqueued;
      domains += r.newDomains;
      metrics[`ch_${r.channel}`] = r.candidatesEnqueued;
      await recordChannelRun(r.channel, {
        candidates: r.candidatesEnqueued,
        newDomains: r.newDomains,
        queries: r.queriesRun,
      }).catch(() => {});
      for (const n of r.notes.slice(0, 3)) ctx.log("info", `${r.channel}: ${n}`);
    }
    metrics.candidatesEnqueued = enq;
    metrics.newDomains = domains;
    metrics.channelsRun = results.length;
    return { records: [], claims: [], done: true, metrics };
  },
};

/* ————— parser maintenance (spec §7.6: drift detection, repair, rollback) ————— */

import { db } from "@/lib/db";
import {
  generateListingConfig,
  generateDetailConfigWithLlm,
  runParserConfig,
  detectDrift,
  validateConfig,
  sampleHash,
  type ParserConfigData,
} from "../parser-config";
import { normalizeUrl } from "../url-policy";

async function parserMaintenance(
  ctx: AdapterContext,
): Promise<{ tested: number; promoted: number; drifted: number; retired: number; generated: number; notes: string[] }> {
  const out = { tested: 0, promoted: 0, drifted: 0, retired: 0, generated: 0, notes: [] as string[] };
  const now = ctx.now;

  // 1. re-test "testing" configs — two consecutive good runs promote to active
  const testing = await db.parserConfig.findMany({ where: { status: "testing" }, take: 2 });
  for (const cfg of testing) {
    out.tested += 1;
    const parsed = validateConfig(JSON.parse(cfg.config || "{}"));
    if (!parsed.ok) {
      await db.parserConfig.update({
        where: { id: cfg.id },
        data: { status: "rejected", notes: `re-test failed validation: ${parsed.errors.join("; ").slice(0, 200)}`, retiredAt: now },
      });
      out.retired += 1;
      out.notes.push(`testing config ${cfg.sourceKey}/${cfg.pageType} rejected (invalid)`);
      continue;
    }
    const src = await db.pipelineSource.findUnique({ where: { key: cfg.sourceKey }, select: { entryUrl: true, name: true } });
    if (!src?.entryUrl) {
      out.notes.push(`testing config ${cfg.sourceKey} has no entryUrl — kept in testing`);
      continue;
    }
    const url = normalizeUrl(src.entryUrl);
    if (!url) continue;
    try {
      const res = await ctx.fetch(url, { accept: "text/html" });
      const run = runParserConfig(parsed.config, res.body, res.url || url, now, src.name);
      const good = run.itemCount > 0 && (parsed.config.pageType !== "scholarship-listing" || run.listings.length > 0);
      await db.parserConfig.update({
        where: { id: cfg.id },
        data: {
          testsPassed: cfg.testsPassed + (good ? 1 : 0),
          testsFailed: cfg.testsFailed + (good ? 0 : 1),
          recordCount: good ? run.itemCount : cfg.recordCount,
          lastRunAt: now,
        },
      });
      if (good && cfg.testsPassed + 1 >= 2) {
        // promote: retire any previously active config of the same pageType
        await db.parserConfig.updateMany({
          where: { sourceKey: cfg.sourceKey, pageType: cfg.pageType, status: "active", id: { not: cfg.id } },
          data: { status: "retired", retiredAt: now },
        });
        await db.parserConfig.update({ where: { id: cfg.id }, data: { status: "active", activatedAt: now } });
        await db.pipelineSource.update({ where: { key: cfg.sourceKey }, data: { configVersion: cfg.version } });
        out.promoted += 1;
        out.notes.push(`promoted ${cfg.sourceKey}/${cfg.pageType} v${cfg.version} to active`);
      } else if (!good && cfg.testsFailed + 1 >= 2) {
        await db.parserConfig.update({ where: { id: cfg.id }, data: { status: "rejected", retiredAt: now, notes: "failed re-test twice" } });
        out.retired += 1;
        out.notes.push(`testing config ${cfg.sourceKey}/${cfg.pageType} rejected (no yield twice)`);
      } else {
        out.notes.push(`testing config ${cfg.sourceKey}/${cfg.pageType}: ${good ? "pass" : "fail"} (needs one more run)`);
      }
    } catch (e) {
      out.notes.push(`re-test fetch failed for ${cfg.sourceKey}: ${String(e).slice(0, 100)}`);
    }
  }

  // 2. drift check on active configs — bounded to 2 sources per cycle
  const active = await db.parserConfig.findMany({ where: { status: "active" }, take: 2 });
  for (const cfg of active) {
    out.tested += 1;
    const parsed = validateConfig(JSON.parse(cfg.config || "{}"));
    if (!parsed.ok) continue;
    const src = await db.pipelineSource.findUnique({ where: { key: cfg.sourceKey }, select: { entryUrl: true, name: true } });
    if (!src?.entryUrl) continue;
    const url = normalizeUrl(src.entryUrl);
    if (!url) continue;
    try {
      const res = await ctx.fetch(url, { accept: "text/html" });
      const run = runParserConfig(parsed.config, res.body, res.url || url, now, src.name);
      const drift = detectDrift({ recordCount: cfg.recordCount, ranAt: cfg.lastRunAt }, run.itemCount);
      if (drift.drift) {
        out.drifted += 1;
        // demote → publication from this config stops (engine stops handing it out)
        await db.parserConfig.update({
          where: { id: cfg.id },
          data: {
            status: "testing",
            driftCount: cfg.driftCount + 1,
            lastDriftAt: now,
            notes: `drift: ${drift.reason} — demoted to testing, repair scheduled`.slice(0, 300),
          },
        });
        out.notes.push(`DRIFT ${cfg.sourceKey}/${cfg.pageType}: ${drift.reason} — demoted, last-known-good data untouched`);
      } else {
        await db.parserConfig.update({
          where: { id: cfg.id },
          data: { recordCount: run.itemCount, lastRunAt: now, driftCount: 0 },
        });
      }
    } catch (e) {
      out.notes.push(`drift-check fetch failed for ${cfg.sourceKey}: ${String(e).slice(0, 100)}`);
    }
  }

  // 3. generate candidates for zero-yield portal sources (1 per cycle)
  const candidateSources = await db.pipelineSource.findMany({
    where: { adapter: "portal", enabled: true, okCount: { gte: 1 }, recordsYielded: 0, entryUrl: { not: "" } },
    orderBy: { lastCrawlAt: "asc" },
    take: 1,
  });
  for (const src of candidateSources) {
    const url = normalizeUrl(src.entryUrl);
    if (!url) continue;
    const hasCandidate = await db.parserConfig.findFirst({ where: { sourceKey: src.key, status: { in: ["candidate", "testing", "active"] } }, select: { id: true } });
    if (hasCandidate) continue;
    try {
      const res = await ctx.fetch(url, { accept: "text/html" });
      const hash = sampleHash(res.body);
      const heuristic = generateListingConfig(res.body, "scholarship-listing");
      let config: ParserConfigData | null = heuristic;
      let generator = "heuristic";
      if (!config) {
        const llm = await generateDetailConfigWithLlm(res.body, src.name);
        if (llm) {
          config = llm;
          generator = "llm-assisted";
        }
      }
      if (!config) {
        out.notes.push(`no config generatable for ${src.key} (honest outcome)`);
        continue;
      }
      const run = runParserConfig(config, res.body, res.url || url, now, src.name);
      if (run.itemCount < 1) {
        out.notes.push(`generated config for ${src.key} failed acceptance — discarded`);
        continue;
      }
      await db.parserConfig.create({
        data: {
          sourceKey: src.key,
          domain: src.domain,
          pageType: config.pageType,
          version: 1,
          status: "testing",
          config: JSON.stringify(config),
          generator,
          sampleHash: hash,
          testsPassed: 1,
          recordCount: run.itemCount,
          notes: `generated from ${src.key} sample; acceptance run: ${run.itemCount} items`,
          lastRunAt: now,
        },
      });
      out.generated += 1;
      out.notes.push(`generated ${generator} config for ${src.key} (${run.itemCount} items) — testing`);
    } catch (e) {
      out.notes.push(`generation fetch failed for ${src.key}: ${String(e).slice(0, 100)}`);
    }
  }

  return out;
}
