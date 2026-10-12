import { PrismaClient } from '@prisma/client'

// Bump after `prisma generate` when dev hot-reload keeps serving a stale client
// from the global cache (new models would be missing at runtime).
const PRISMA_REV = 20

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient
  prismaRev?: number
}

export const db =
  globalForPrisma.prisma && globalForPrisma.prismaRev === PRISMA_REV
    ? globalForPrisma.prisma
    : new PrismaClient({
        // Full query tracing is a development aid; in production it is log
        // noise and a data-leak surface (queries embed row values).
        log: process.env.NODE_ENV === "production" ? ["error", "warn"] : ["query"],
      })

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = db
  globalForPrisma.prismaRev = PRISMA_REV
}
