import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const rows = await db.scholarship.findMany({ where: { url: { not: { startsWith: "https" } } }, select: { name: true, url: true } });
console.log(JSON.stringify(rows, null, 1));
await db.$disconnect();
