import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const rows = await db.fieldProvenance.findMany({ where: { entityType: "university", entityId: "cmvam2nqe0000nkv6qpy8zb1k", sourceKey: "official.sites" } });
console.log("MIT official.sites provenance:", JSON.stringify(rows.map(r => ({ field: r.field, value: r.value, evidence: r.evidence.slice(0, 50), confidence: r.confidence, method: r.method })), null, 1));
const uni = await db.university.findUnique({ where: { id: "cmvam2nqe0000nkv6qpy8zb1k" }, select: { pipelineState: true } });
console.log("MIT pipelineState:", uni.pipelineState);
await db.$disconnect();
