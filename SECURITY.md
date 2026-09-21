# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| latest `main` | ✅ |

## Reporting a vulnerability

Email **security@unipath.example** (PGP key published in the repo wiki) or open a private security advisory on GitHub. Do **not** open a public issue. You'll get an acknowledgment within 72 hours and a fix timeline within 7 days. We credit reporters in release notes unless you prefer otherwise.

## Current posture & known scope

- **Sessions**: opaque tokens, httpOnly, SameSite=Lax, 30-day expiry, server-side revocation.
- **Passwords**: scrypt with per-user salt; argon2 verifier hook kept for deployments that prefer it.
- **Authorization**: every mutation re-checks record ownership server-side; ids are cuids (non-enumerable in practice).
- **Input**: JSON body size caps, string truncation at persistence boundaries, Prisma parameterization everywhere (no raw SQL).
- **SSRF**: the server does not fetch arbitrary URLs. Outbound links are user-pinned, never server-resolved.
- **AI**: model output is never executed, never inserted into other users' contexts, always engine-labeled.
- **Rate limiting**: hook point documented in `docs/ARCHITECTURE.md`; self-hosters fronting with Caddy/nginx should enable their zone there.

## Deployment notes for self-hosters

- Set `DATABASE_URL` via environment (never commit).
- Put the app behind TLS; enable HSTS at your proxy.
- The document vault encodes content at rest at the application layer; for stronger guarantees, enable SQLite/Postgres encryption at rest or full-disk encryption.
