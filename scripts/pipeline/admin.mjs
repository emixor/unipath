import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const cmd = process.argv[2] ?? "status";
if (cmd === "requeue-dlq") {
  const r = await db.crawlJob.updateMany({
    where: { status: "dead" },
    data: { status: "queued", attempts: 0, nextRunAt: new Date(Date.now() - 1000), lastError: "" },
  });
  console.log(JSON.stringify({ requeued: r.count }));
} else if (cmd === "force-initial") {
  // re-enqueue initial jobs ignoring recrawl windows (fresh attempts)
  const sources = await db.pipelineSource.findMany({ where: { enabled: true } });
  let n = 0;
  for (const s of sources) {
    const payload = s.adapter === "openalex" ? { cursor: "*", perPage: 200 }
      : s.adapter === "ror" ? { mode: "enrich" }
      : s.adapter === "official-site" ? { batch: 20 }
      : { stage: "scan" };
    const active = await db.crawlJob.findFirst({ where: { sourceId: s.id, kind: "discover", status: { in: ["queued", "running"] } } });
    if (active) continue;
    await db.crawlJob.create({ data: { sourceId: s.id, kind: "discover", url: s.entryUrl, payload: JSON.stringify(payload), priority: s.priority } });
    n += 1;
  }
  console.log(JSON.stringify({ enqueued: n }));
} else if (cmd === "reset-openalex-health") {
  await db.pipelineSource.update({ where: { key: "openalex.institutions" }, data: { failCount: 0, health: "unknown" } });
  console.log("openalex health reset");
} else {
  const jobs = await db.crawlJob.groupBy({ by: ["status"], _count: true });
  const obs = await db.pipelineObservation.groupBy({ by: ["status"], _count: true });
  const unis = await db.university.count();
  const schs = await db.scholarship.count();
  const mv = await db.university.count({ where: { pipelineState: { not: "unprocessed" } } });
  const prov = await db.fieldProvenance.count();
  const srcs = await db.pipelineSource.findMany({ select: { key: true, health: true, okCount: true, failCount: true, recordsYielded: true, enabled: true, lastError: true }, orderBy: { priority: "asc" } });
  console.log(JSON.stringify({ jobs, obs, unis, schs, machineTouched: mv, provenance: prov, srcs }, null, 1));
}
await db.$disconnect();
