import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const uni = await db.university.findFirst({ where: { website: { contains: "mit.edu" } }, select: { id: true, name: true, website: true } });
console.log("target:", uni);
await db.$disconnect();
