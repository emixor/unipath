import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const [unis, schs, users, apps, unisWithFee] = await Promise.all([
  db.university.count(),
  db.scholarship.count(),
  db.user.count(),
  db.application.count(),
  db.university.count({ where: { applicationFeeUSD: { not: null } } }),
]);
console.log(JSON.stringify(
  { universities: unis, scholarships: schs, users, applications: apps, unisWithFeeData: unisWithFee },
  null, 2
));
const u = await db.university.findFirst({ select: { name: true, country: true, website: true, tuitionIntl: true, deadlines: true } });
console.log("sample uni:", JSON.stringify(u));
const s = await db.scholarship.findFirst({ select: { name: true, provider: true, deadline: true, amount: true } });
console.log("sample sch:", JSON.stringify(s));
await db.$disconnect();
