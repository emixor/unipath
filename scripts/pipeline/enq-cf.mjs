import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const src = await db.pipelineSource.findUnique({ where: { key: "campusfrance.eiffel" } });
await db.crawlJob.create({ data: { sourceId: src.id, kind: "discover", url: src.entryUrl, payload: JSON.stringify({}), priority: 5 } });
console.log("enqueued campusfrance job");
await db.$disconnect();
