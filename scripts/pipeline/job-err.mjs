import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const jobs = await db.crawlJob.findMany({ where: { status: { in: ["failed", "dead"] } }, take: 6, orderBy: { updatedAt: "desc" }, select: { status: true, attempts: true, errorClass: true, lastError: true, updatedAt: true } });
console.log(JSON.stringify(jobs, null, 1));
await db.$disconnect();
