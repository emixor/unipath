#!/bin/sh
# UniPath container entrypoint.
#
# 1. Persist /app/db into the mounted volume (SQLite file AND vault key live
#    together — losing the key makes sealed documents undecryptable).
# 2. Apply checked-in migrations (`prisma migrate deploy` — forward-only,
#    reviewed, never destructive).
# 3. Optionally seed demo data (SEED_DEMO=true, the default for a fresh
#    volume). The seed is idempotent; it never duplicates and it must NEVER
#    be pointed at a database containing real users.
# 4. Hand off to the standalone Next.js server (exec → PID 1 signal handling).
set -e

echo "[unipath] entrypoint: DATA_DIR=${DATA_DIR:-/data}"

mkdir -p "${DATA_DIR:-/data}/db"
# The app resolves db/vault.key relative to cwd; a symlink keeps that logic
# untouched while the real bytes live in the persistent volume.
rm -rf /app/db
ln -s "${DATA_DIR:-/data}/db" /app/db

echo "[unipath] applying migrations (prisma migrate deploy)"
./node_modules/.bin/prisma migrate deploy

if [ "${SEED_DEMO:-true}" = "true" ]; then
  USER_COUNT=$(bun -e "
    const { PrismaClient } = require('@prisma/client');
    const db = new PrismaClient();
    db.user.count().then((n) => { console.log(n); process.exit(0); }).catch(() => process.exit(0));
  ")
  if [ "$USER_COUNT" = "0" ] && [ ! -f "${DATA_DIR:-/data}/db/.unipath-seeded" ]; then
    echo "[unipath] empty database — seeding demo data (SEED_DEMO=true)"
    bun prisma/seed.ts
  elif [ "$USER_COUNT" = "0" ]; then
    echo "[unipath] REFUSING to auto-seed: database is empty but db/.unipath-seeded exists — this is a data-loss signature, not a fresh install. Investigate before re-provisioning."
  else
    echo "[unipath] database has $USER_COUNT users — skipping seed"
  fi
else
  echo "[unipath] SEED_DEMO=false — skipping seed"
fi

echo "[unipath] starting server on port ${PORT:-3000}"
exec bun server.js
