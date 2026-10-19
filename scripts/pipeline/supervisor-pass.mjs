/* Supervision-cron pattern: one schedulerTick + bounded runOnce passes. */
process.env.DATABASE_URL ||= "file:/home/z/my-project/db/custom.db";
const { bootstrapPipeline, schedulerTick, runOnce, pipelineEnabled, releaseLeader } = await import("/home/z/my-project/src/lib/pipeline/engine.ts");
const { releaseLeader: rl } = await import("/home/z/my-project/src/lib/pipeline/leader.ts");
if (!pipelineEnabled()) { console.log("pipeline disabled"); process.exit(0); }
await bootstrapPipeline();
await schedulerTick();
const wid = `supervisor-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
const r = await runOnce(wid, { maxJobs: 4, budgetMs: 55_000 });
console.log(JSON.stringify({ ...r }));
await rl(wid).catch(() => {});
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const remaining = await db.crawlJob.count({ where: { status: "queued" } });
console.log("still queued:", remaining);
await db.$disconnect();
process.exit(0);
