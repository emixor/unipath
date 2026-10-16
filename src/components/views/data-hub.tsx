"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate, timeAgo } from "@/lib/api";
import { PageBanner, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  Database, Activity, Play, RefreshCw, RotateCcw, HeartPulse, Crown,
  Layers, ListChecks, Inbox, FlaskConical,
} from "lucide-react";

/**
 * Data Hub — pipeline control room (admin/counselor). Every number on this
 * surface is read straight from the queue/registry/provenance tables; zero
 * states are rendered as explicit zeros, never dashes that could hide a gap.
 * Polls /api/pipeline/status every 30s while mounted.
 */

type SourceRow = {
  key: string; name: string; tier: number; health: string;
  okCount: number; failCount: number; recordsYielded: number;
  lastCrawlAt: string | null; lastError: string; enabled: boolean; priority: number;
};
type RunRow = {
  id: string; kind: string; trigger: string; status: string;
  startedAt: string; finishedAt: string | null;
  jobsTotal: number; jobsDone: number; jobsFailed: number; jobsSkipped: number;
  unisDiscovered: number; schsDiscovered: number; unisEnriched: number; schsEnriched: number;
  fieldsProvenanced: number;
};
type ObsRow = { entityType: string; name: string; status: string; sourceKey: string; updatedAt: string };
type Counts = { total: number; machineVerified: number; provisional: number; needsReview: number; unprocessed: number };
type Status = {
  workerHeartbeat: { at: string; processed?: number } | null;
  leader: { workerId: string; until: string } | null;
  queue: Record<string, number>;
  lastRuns: RunRow[];
  sourceHealth: SourceRow[];
  counts: { universities: Counts; scholarships: Counts };
  recentObservations: ObsRow[];
  quarantined: number;
  dead: number;
};

const HEALTH_DOT: Record<string, string> = {
  healthy: "bg-emerald-500",
  degraded: "bg-amber-500",
  down: "bg-destructive",
  quarantined: "bg-purple-500",
  unknown: "bg-muted-foreground/40",
};

const OBS_STATUS_CLS: Record<string, string> = {
  staged: "bg-secondary text-secondary-foreground",
  published: "bg-primary/10 text-primary",
  quarantined: "bg-purple-500/10 text-purple-700 dark:text-purple-400",
  rejected: "bg-destructive/10 text-destructive",
  merged: "bg-accent/10 text-accent",
};

const QUEUE_CHIPS: { key: string; label: string; cls: string }[] = [
  { key: "queued", label: "Queued", cls: "bg-secondary text-secondary-foreground" },
  { key: "running", label: "Running", cls: "bg-primary/10 text-primary" },
  { key: "dead", label: "Dead (DLQ)", cls: "bg-destructive/10 text-destructive" },
];

/** Small stacked bar for coverage states. Explicit empty state at 0 total. */
function CoverageBar({ counts }: { counts: Counts }) {
  const segs: { n: number; cls: string; label: string }[] = [
    { n: counts.machineVerified, cls: "bg-primary", label: "machine-verified" },
    { n: counts.provisional, cls: "bg-accent", label: "provisional" },
    { n: counts.needsReview, cls: "bg-amber-500", label: "needs review" },
    { n: counts.unprocessed, cls: "bg-muted-foreground/30", label: "unprocessed" },
  ];
  return (
    <div>
      <div className="flex h-2 rounded-full overflow-hidden bg-secondary" role="img"
        aria-label={segs.filter((s) => s.n > 0).map((s) => `${s.n} ${s.label}`).join(", ") || "no records"}>
        {segs.map((s) => s.n > 0 ? (
          <span key={s.label} className={cn(s.cls, "h-full")} style={{ width: `${(s.n / counts.total) * 100}%` }}
            title={`${s.n} ${s.label}`} />
        ) : null)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
        <span><b className="text-foreground">{counts.total}</b> total</span>
        {segs.map((s) => (
          <span key={s.label}>{s.n} {s.label}</span>
        ))}
      </div>
    </div>
  );
}

export function DataHub() {
  const { user, toast } = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kind, setKind] = useState<string>("full");
  const canOperate = user?.role === "admin" || user?.role === "counselor";
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    try {
      const s = await api<Status>("/api/pipeline/status");
      if (!mountedRef.current) return;
      setStatus(s);
      setError(null);
    } catch (e: any) {
      if (!mountedRef.current) return;
      setError(e?.message || "Failed to load pipeline status");
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    const iv = setInterval(load, 30_000); // poll every 30s while mounted
    return () => { mountedRef.current = false; clearInterval(iv); };
  }, [load]);

  const act = async (id: string, fn: () => Promise<string>, okTitle: string) => {
    setBusy(id);
    try {
      const msg = await fn();
      toast({ title: okTitle, body: msg || undefined, variant: "success" });
      await load();
    } catch (e: any) {
      toast({ title: e?.message || "Action failed", variant: "error" });
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const trigger = (body: Record<string, unknown>) =>
    act("trigger", async () => {
      const r = await api<{ enqueued: number }>("/api/pipeline/trigger", { method: "POST", body });
      return `${r.enqueued} job${r.enqueued === 1 ? "" : "s"} enqueued`;
    }, "Pipeline triggered");

  const tick = () =>
    act("tick", async () => {
      const r = await api<{ processed: number; done: number; failed: number }>("/api/pipeline/tick", { method: "POST", body: {} });
      return `processed ${r.processed} · done ${r.done} · failed ${r.failed}`;
    }, "Tick complete");

  const retryDlq = () =>
    act("dlq", async () => {
      const r = await api<{ requeued: number }>("/api/pipeline/retry-dlq", { method: "POST", body: {} });
      return `${r.requeued} dead job${r.requeued === 1 ? "" : "s"} requeued`;
    }, "DLQ retried");

  const toggleSource = (key: string, enabled: boolean) =>
    act(`src:${key}`, async () => {
      await api("/api/pipeline/sources", { method: "POST", body: { key, enabled } });
      return `${key} ${enabled ? "enabled" : "disabled"}`;
    }, "Source updated");

  const q = status?.queue ?? {};
  const heartbeat = status?.workerHeartbeat;
  const heartbeatFresh = heartbeat ? Date.now() - Date.parse(heartbeat.at) < 3 * 60_000 : false;

  return (
    <div>
      <PageBanner kicker="Pipeline" title="Data Hub"
        lede="Continuous university & scholarship discovery, extraction and field-level provenance — with the queue, sources and evidence out in the open." />

      {/* ——— Worker + leader heartbeat ——— */}
      <Card className="mb-5">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><HeartPulse size={16} className="text-accent" /> Pipeline worker</CardTitle>
          <CardDescription>Separate process (bun scripts/pipeline-worker.ts) — status is read from the DB, never guessed.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          {heartbeat ? (
            <span className="flex items-center gap-2">
              <span className={cn("w-2 h-2 rounded-full", heartbeatFresh ? "bg-emerald-500 animate-pulse" : "bg-amber-500")} aria-hidden="true" />
              Last beat {timeAgo(heartbeat.at)}
              {heartbeatFresh ? <Badge variant="secondary" className="text-[10px]">running</Badge> : <Badge variant="outline" className="text-[10px]">stale — not running</Badge>}
              {typeof heartbeat.processed === "number" && <span className="text-muted-foreground tabular-nums">· {heartbeat.processed} jobs processed</span>}
            </span>
          ) : (
            <span className="flex items-center gap-2 text-muted-foreground">
              <span className="w-2 h-2 rounded-full bg-muted-foreground/40" aria-hidden="true" />
              Not running — no heartbeat on record. Use “Run tick” below or start the worker.
            </span>
          )}
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Crown size={13} aria-hidden="true" />
            Leader: {status?.leader ? <code className="text-xs bg-secondary px-1.5 py-0.5 rounded">{status.leader.workerId}</code> : "none"}
          </span>
        </CardContent>
      </Card>

      {error && (
        <Card className="mb-5 border-destructive/40">
          <CardContent className="py-4 flex items-center justify-between gap-3">
            <span className="text-sm text-destructive">{error}</span>
            <Button size="sm" variant="outline" onClick={load}><RefreshCw size={13} className="mr-1.5" /> Retry</Button>
          </CardContent>
        </Card>
      )}

      {!status && !error && <SkeletonList rows={6} />}

      {status && (
        <>
          {/* ——— Queue stats ——— */}
          <Card className="mb-5">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base"><Layers size={16} className="text-primary" /> Queue</CardTitle>
              <CardDescription>Durable job queue — leases expire, retries back off, failures land in the DLQ.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2">
              {QUEUE_CHIPS.map((c) => (
                <Badge key={c.key} className={cn("text-xs font-medium", c.cls)}>{c.label}: {q[c.key] ?? 0}</Badge>
              ))}
              {status.quarantined > 0 && (
                <Badge className="text-xs font-medium bg-purple-500/10 text-purple-700 dark:text-purple-400">Quarantined obs: {status.quarantined}</Badge>
              )}
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" onClick={retryDlq} disabled={!canOperate || busy === "dlq" || (status.dead ?? 0) === 0}
                  title={(status.dead ?? 0) === 0 ? "No dead jobs" : "Requeue up to 100 dead jobs"}>
                  <RotateCcw size={13} className="mr-1.5" /> Retry DLQ ({status.dead ?? 0})
                </Button>
                <Button size="sm" variant="outline" onClick={load} aria-label="Refresh status"><RefreshCw size={13} /></Button>
              </span>
            </CardContent>
          </Card>

          {/* ——— Trigger controls ——— */}
          <Card className="mb-5">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base"><Play size={15} className="text-accent" /> Trigger pipeline</CardTitle>
              <CardDescription>One manual run per 60s per key. Inline tick = supervision fallback (2 jobs, 45s budget).</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2.5">
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger className="w-[220px]" aria-label="Run kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="full">Full backfill (all sources)</SelectItem>
                  <SelectItem value="discovery">Discovery (Wikidata)</SelectItem>
                  <SelectItem value="enrich">Enrich (ROR)</SelectItem>
                  <SelectItem value="verify">Verify (official sites)</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" onClick={() => trigger({ kind })} disabled={!canOperate || busy === "trigger"}>
                <Play size={13} className="mr-1.5" /> {busy === "trigger" ? "Triggering…" : "Run"}
              </Button>
              <Button size="sm" variant="secondary" onClick={tick} disabled={!canOperate || busy === "tick"}>
                <Activity size={13} className="mr-1.5" /> {busy === "tick" ? "Ticking…" : "Run tick"}
              </Button>
              {!canOperate && <span className="text-xs text-muted-foreground">Read-only — pipeline control needs the counselor or admin role.</span>}
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2 mb-5">
            {/* ——— Coverage ——— */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base"><Database size={16} className="text-primary" /> Coverage</CardTitle>
                <CardDescription>Live rows by pipeline state — machine provenance lives in FieldProvenance, never in verifiedAt.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <div className="text-xs font-medium mb-1.5">Universities</div>
                  {status.counts.universities.total === 0
                    ? <p className="text-xs text-muted-foreground">No universities on record yet.</p>
                    : <CoverageBar counts={status.counts.universities} />}
                </div>
                <div>
                  <div className="text-xs font-medium mb-1.5">Scholarships</div>
                  {status.counts.scholarships.total === 0
                    ? <p className="text-xs text-muted-foreground">No scholarships on record yet.</p>
                    : <CoverageBar counts={status.counts.scholarships} />}
                </div>
              </CardContent>
            </Card>

            {/* ——— Run history ——— */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base"><ListChecks size={16} className="text-primary" /> Run history</CardTitle>
                <CardDescription>Last 10 pipeline runs.</CardDescription>
              </CardHeader>
              <CardContent>
                {status.lastRuns.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No runs yet — trigger one above.</p>
                ) : (
                  <div className="max-h-96 overflow-y-auto grabbing-scroll space-y-2">
                    {status.lastRuns.map((r) => (
                      <div key={r.id} className="rounded-lg border hairline px-3 py-2 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="text-[10px] uppercase tracking-wide">{r.kind}</Badge>
                          <Badge variant="secondary" className="text-[10px]">{r.trigger}</Badge>
                          <Badge className={cn("text-[10px]", r.status === "done" ? "bg-primary/10 text-primary" : r.status === "failed" ? "bg-destructive/10 text-destructive" : "bg-secondary text-secondary-foreground")}>{r.status}</Badge>
                          <span className="ml-auto text-muted-foreground">{fmtDate(r.startedAt, true)}{r.finishedAt ? ` → ${fmtDate(r.finishedAt, true)}` : " → running"}</span>
                        </div>
                        <div className="mt-1 text-muted-foreground tabular-nums">
                          jobs {r.jobsDone}/{r.jobsTotal} done · {r.jobsFailed} failed · {r.jobsSkipped} skipped
                          {(r.unisDiscovered + r.schsDiscovered + r.unisEnriched + r.schsEnriched + r.fieldsProvenanced) > 0 && " · "}
                          {r.unisDiscovered > 0 && `${r.unisDiscovered} unis new · `}
                          {r.schsDiscovered > 0 && `${r.schsDiscovered} schs new · `}
                          {r.unisEnriched > 0 && `${r.unisEnriched} unis enriched · `}
                          {r.schsEnriched > 0 && `${r.schsEnriched} schs enriched · `}
                          {r.fieldsProvenanced > 0 && `${r.fieldsProvenanced} fields provenanced`}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* ——— Sources ——— */}
          <Card className="mb-5">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base"><FlaskConical size={15} className="text-accent" /> Sources</CardTitle>
              <CardDescription>Registry with per-domain politeness (robots, rate limits) and honest health. Quarantine pauses auto-scheduling only — a manual trigger revives.</CardDescription>
            </CardHeader>
            <CardContent>
              {status.sourceHealth.length === 0 ? (
                <p className="text-xs text-muted-foreground">No sources registered — the worker's first boot seeds the registry.</p>
              ) : (
                <div className="max-h-96 overflow-y-auto grabbing-scroll">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Source</TableHead>
                        <TableHead>Tier</TableHead>
                        <TableHead>Health</TableHead>
                        <TableHead className="text-right">OK / fail</TableHead>
                        <TableHead className="text-right">Records</TableHead>
                        <TableHead>Last crawl</TableHead>
                        <TableHead className="text-right">Enabled</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {status.sourceHealth.map((s) => (
                        <TableRow key={s.key}>
                          <TableCell className="max-w-[220px]">
                            <div className="font-medium truncate" title={s.lastError ? `Last error: ${s.lastError}` : s.name}>{s.name}</div>
                            <code className="text-[10px] text-muted-foreground">{s.key}</code>
                          </TableCell>
                          <TableCell><Badge variant="outline" className="text-[10px]">T{s.tier}</Badge></TableCell>
                          <TableCell>
                            <span className="inline-flex items-center gap-1.5 text-xs capitalize">
                              <span className={cn("w-2 h-2 rounded-full", HEALTH_DOT[s.health] ?? HEALTH_DOT.unknown)} aria-hidden="true" />
                              {s.health}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{s.okCount} / {s.failCount}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{s.recordsYielded}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{s.lastCrawlAt ? timeAgo(s.lastCrawlAt) : "never"}</TableCell>
                          <TableCell className="text-right">
                            <Switch checked={s.enabled} disabled={!canOperate || busy === `src:${s.key}`}
                              onCheckedChange={(v) => toggleSource(s.key, v)}
                              aria-label={`${s.enabled ? "Disable" : "Enable"} ${s.name}`} />
                          </TableCell>
                          <TableCell>
                            <Button size="sm" variant="ghost" disabled={!canOperate || busy === "trigger" || !s.enabled}
                              onClick={() => trigger({ kind: "full", sourceKey: s.key })}
                              title={s.enabled ? "Enqueue this source's backfill job" : "Enable the source first"}>
                              <Play size={12} />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ——— Recent observations (staging feed) ——— */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base"><Inbox size={16} className="text-primary" /> Staging feed</CardTitle>
              <CardDescription>Last 20 observations — staged records before the publish gate.</CardDescription>
            </CardHeader>
            <CardContent>
              {status.recentObservations.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nothing staged yet — the queue decides when this fills.</p>
              ) : (
                <div className="max-h-96 overflow-y-auto grabbing-scroll divide-y hairline">
                  {status.recentObservations.map((o, i) => (
                    <div key={`${o.sourceKey}-${o.name}-${i}`} className="flex items-center gap-2.5 py-2 text-xs">
                      <Badge className={cn("text-[10px] shrink-0", OBS_STATUS_CLS[o.status] ?? "bg-secondary text-secondary-foreground")}>{o.status}</Badge>
                      <span className="font-medium truncate">{o.name || "(unnamed record)"}</span>
                      <span className="text-muted-foreground shrink-0">{o.entityType}</span>
                      <code className="text-[10px] text-muted-foreground shrink-0 hidden md:inline">{o.sourceKey}</code>
                      <span className="ml-auto text-muted-foreground shrink-0">{timeAgo(o.updatedAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
