import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const s = await db.scholarship.findFirst({ where: { provider: { contains: "Campus France" } } });
if (s) {
  const prov = await db.fieldProvenance.findMany({ where: { entityType: "scholarship", entityId: s.id } });
  console.log("EIFFEL:", s.name, "| deadline:", s.deadline, "| kind:", s.deadlineKind, "| state:", s.pipelineState, "| url:", s.url);
  console.log("provenance:", JSON.stringify(prov.map(p => ({ field: p.field, value: p.value.slice(0,60), sourceKey: p.sourceKey, evidence: p.evidence.slice(0,80) })), null, 1));
} else console.log("eiffel not found");
await db.$disconnect();
