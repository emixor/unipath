import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const src = await db.pipelineSource.findUnique({ where: { key: "official.sites" } });
const targets = ["cmvam2nqe0000nkv6qpy8zb1k"]; // MIT
for (const id of targets) {
  const active = await db.crawlJob.findFirst({ where: { sourceId: src.id, kind: "verify", status: { in: ["queued", "running"] }, payload: { contains: id } } });
  if (active) { console.log("already queued"); continue; }
  await db.crawlJob.create({ data: { sourceId: src.id, kind: "verify", url: "", payload: JSON.stringify({ universityId: id }), priority: 5 } });
  console.log("enqueued verify for", id);
}
await db.$disconnect();
