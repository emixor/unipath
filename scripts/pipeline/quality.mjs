import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
// data-quality assertions over the REAL db (read-only)
const dupSlugs = await db.$queryRawUnsafe("SELECT slug, COUNT(*) c FROM University GROUP BY slug HAVING c > 1");
const noCountry = await db.university.count({ where: { OR: [{ country: "" }, { name: "" }] } });
const badWebsites = await db.university.count({ where: { website: { not: "" }, NOT: { website: { startsWith: "http" } } } });
const negFees = await db.scholarship.count({ where: { amount: { lt: 0 } } });
const provCount = await db.fieldProvenance.count();
const provNoUrl = await db.fieldProvenance.count({ where: { sourceUrl: "" } });
const provNoEvidence = await db.fieldProvenance.count({ where: { method: { in: ["html", "jsonld"] }, evidence: "" } });
const machineVerified = await db.university.count({ where: { pipelineState: "machine-verified" } });
const provisional = await db.university.count({ where: { pipelineState: "provisional" } });
const needsReview = await db.university.count({ where: { pipelineState: "needs_review" } });
const humanVerifiedUntouched = await db.university.count({ where: { pipelineState: { not: "unprocessed" }, verifiedAt: { not: null } } });
const countries = await db.university.groupBy({ by: ["countryCode"], _count: true });
const zeroTuitionNew = await db.university.count({ where: { tuitionIntl: 0, pipelineState: { not: "unprocessed" } } });
const sample = await db.university.findMany({ where: { pipelineState: { not: "unprocessed" } }, take: 5, orderBy: { slug: "desc" }, select: { name: true, country: true, countryCode: true, website: true, city: true, founded: true, pipelineState: true, completenessScore: true, source: true } });
console.log(JSON.stringify({
  dupSlugs: dupSlugs.length, noCountry, badWebsites, negFees,
  provCount, provNoUrl, provNoEvidence,
  machineVerified, provisional, needsReview,
  humanVerifiedUntouched, // must be 0: pipeline never claims human verification
  countriesCovered: countries.length, zeroTuitionNew,
  sample,
}, null, 1));
await db.$disconnect();
