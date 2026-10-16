import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const schs = await db.scholarship.findMany({ select: { name: true, provider: true, deadline: true, deadlineKind: true, pipelineState: true, url: true }, take: 25 });
console.log(JSON.stringify(schs, null, 1).slice(0, 1800));
await db.$disconnect();
