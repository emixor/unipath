import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const srcs = await db.university.groupBy({ by: ["source"], _count: true });
console.log(JSON.stringify(srcs));
const verified = await db.university.count({ where: { verifiedAt: { not: null } } });
const schUrl = await db.scholarship.count({ where: { url: { not: "" } } });
console.log(JSON.stringify({ unisVerifiedAt: verified, schWithUrl: schUrl }));
await db.$disconnect();
