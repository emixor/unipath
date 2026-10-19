/* Bounded live-discovery trigger: seed candidates + enqueue discovery jobs (idempotent). */
process.env.DATABASE_URL ||= "file:/home/z/my-project/db/custom.db";
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
await db.$queryRawUnsafe("PRAGMA busy_timeout=5000;");

// ensure registry (seeds unipath.discovery)
const { ensureRegistry } = await import("/home/z/my-project/src/lib/pipeline/registry.ts");
await ensureRegistry(db);

const src = await db.pipelineSource.findUnique({ where: { key: "unipath.discovery" } });
console.log("discovery source:", src?.key, "enabled:", src?.enabled);

// enqueue one channels batch + one assess batch + one coverage (dedup-safe)
const stages = [
  { stage: "channels", maxCandidates: 15 },
  { stage: "assess", limit: 12 },
  { stage: "coverage" },
];
let created = 0;
for (const payload of stages) {
  const active = await db.crawlJob.findFirst({
    where: { sourceId: src.id, status: { in: ["queued", "running"] }, payload: { contains: `"stage":"${payload.stage}"` } },
    select: { id: true },
  });
  if (active) { console.log("already queued:", payload.stage); continue; }
  await db.crawlJob.create({
    data: { sourceId: src.id, kind: "discover", url: "", payload: JSON.stringify(payload).replace(/"(\w+)":/g, '"$1":'), entityHint: "university", priority: 18 },
  });
  created++;
}
console.log("enqueued jobs:", created);
await db.$disconnect();
