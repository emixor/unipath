import { PrismaClient } from '@prisma/client'

// Bump after `prisma generate` when dev hot-reload keeps serving a stale client
// from the global cache (new models would be missing at runtime).
const PRISMA_REV = 11

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient
  prismaRev?: number
}

export const db =
  globalForPrisma.prisma && globalForPrisma.prismaRev === PRISMA_REV
    ? globalForPrisma.prisma
    : new PrismaClient({
        log: ['query'],
      })

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = db
  globalForPrisma.prismaRev = PRISMA_REV
}
