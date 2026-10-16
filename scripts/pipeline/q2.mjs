import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const obs = await db.pipelineObservation.findMany({
  where: { status: { in: ["quarantined", "rejected", "staged"] } },
  take: 10,
  orderBy: { updatedAt: "desc" },
  include: { source: { select: { key: true } } },
});
for (const o of obs) {
  const r = JSON.parse(o.raw || "{}");
  console.log(o.source.key, "|", o.status, "|", o.rejectReason.slice(0,60), "|", o.name.slice(0,40), "|", (r.url||"").slice(0,60), "| hash", o.contentHash.slice(0,8));
}
const counts = await db.pipelineObservation.groupBy({ by: ["status"], _count: true });
console.log(counts);
await db.$disconnect();
