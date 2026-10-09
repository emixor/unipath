# UniPath — one-command self-hosting
#
# Multi-stage build on Bun (the project's package manager). The final image
# runs the Next.js standalone bundle; an entrypoint applies the checked-in
# Prisma migrations before serving, and can seed demo data on first boot.
#
#   docker compose up --build     → http://localhost:3000
#
# Data lives in a named volume (SQLite database + vault key together), so
# `docker compose down` does not lose anything; `down -v` does.

# ── Stage 1: dependencies ────────────────────────────────────────────────
FROM oven/bun:1.2 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY prisma ./prisma
# Install everything (dev deps included — the build needs TypeScript and
# Tailwind). Prisma generate runs in the builder so the lockfile stays the
# single source of dependency truth here.
RUN bun install --frozen-lockfile

# ── Stage 2: build ───────────────────────────────────────────────────────
FROM oven/bun:1.2 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/prisma ./prisma
COPY --from=deps /app/package.json ./package.json
COPY --from=deps /app/bun.lock ./bun.lock
COPY . .
# Type errors fail the build on purpose (next.config.ts gates stay on).
RUN bunx prisma generate && bun run build
# The Prisma CLI is required at runtime for `migrate deploy`; the standalone
# output deliberately ships only the client. Keep the CLI packages next to
# their normal node_modules layout so `prisma migrate deploy` just works.
RUN mkdir -p /cli-copy/node_modules/.bin && \
    cp -r node_modules/prisma /cli-copy/node_modules/prisma && \
    ln -s ../prisma/build/index.js /cli-copy/node_modules/.bin/prisma

# ── Stage 3: runtime ─────────────────────────────────────────────────────
FROM oven/bun:1.2 AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_URL="file:/app/db/custom.db"

# Standalone server (already contains the prisma client + its engine).
COPY --from=builder /app/.next/standalone ./
# Static assets and public files (the build script already placed them inside
# standalone too; this is belt-and-braces for image-layer caching).
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Prisma CLI (for `migrate deploy`) and the checked-in migrations.
COPY --from=builder /cli-copy/node_modules/prisma ./node_modules/prisma
COPY --from=builder /cli-copy/node_modules/.bin/prisma ./node_modules/.bin/prisma
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/package.json ./package.json
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "await fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/auth').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
