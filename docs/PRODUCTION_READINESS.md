# UniPath — Production Readiness (Audit Round 13)

## Verdict: **CONDITIONAL GO**

Safe today for: supervised self-hosted instances, demo/evaluation deployments, community previews with trusted cohorts.
Required before: open public exposure of a production domain (blockers below are narrow and concrete).

## Release gate

```
[x] Build passes            (dev verified; production build = operator step, sandbox cannot run it)
[x] Type checking passes    (tsc strict, 0 errors, build gate ENFORCED — was suppressed)
[x] Lint passes             (eslint clean)
[x] Core E2E passes         (browser golden path: login → dashboard → DM live → vault → desk)
[x] Critical security findings resolved   (SEC-01, SEC-02 fixed + probe-verified)
[x] Authorization matrix validated        (IDOR probes across 10 resource types; role gates 403)
[x] Data deletion validated               (cascade tree; typed confirm; 3/h rate limit)
[ ] Backup/restore strategy verified      (vault.key + db backup documented; restore drill = operator step)
[ ] Production startup verified           (standalone config ready; needs a machine that can run next build)
[~] Realtime verified                     (authenticated, authorized, live in browser; production-TLS cookie flag = NODE_ENV-gated)
[x] File handling verified                (AES-256-GCM vault, caps, ownership probes)
[x] AI degradation verified               (heuristics label themselves; engine chips; caps)
[~] Offline sync verified                 (SW shell + honest fallback; E2E offline untestable in sandbox)
[~] Accessibility baseline verified       (console-clean walks, Radix semantics, keyboard nav; deep pass pending)
[~] Performance baseline verified         (payload/rate caps; device metrics pending)
[ ] Observability verified                (health probe real; structured logging = next phase)
[x] Deployment configuration verified     (headers, gitignore hygiene, operator notes)
```

`[x]` verified this round · `[~]` partially verified (gap documented) · `[ ]` operator/next-phase work

## Operator notes (self-hosting checklist)

1. **Secrets:** set `NODE_ENV=production` (enables `Secure` session cookies). Provide `UNIPATH_VAULT_KEY` (64-hex or passphrase) OR back up `db/vault.key` with the database — losing it makes sealed documents undecryptable (they decode to empty, never garbage).
2. **Proxy:** terminate TLS upstream; forward `X-Forwarded-For` so per-IP rate limits bucket correctly; do not cache `/api/*`.
3. **Network edge:** the sandbox Caddy config exposes `?XTransformPort=` to any localhost port; production gateways should restrict that escape hatch to the chat service (3003) or drop it and route sockets directly.
4. **Scale ceiling:** one process only, until rate-limit + presence move to shared storage (audit next-action #2).
5. **Backups:** SQLite file + `db/vault.key` together; test a restore drill before real users.
6. **Repo hygiene:** if this repository was ever pushed anywhere, rotate all credentials and rewrite history before publishing (SEC-04 guidance).

## Blockers for public production (in priority order)

1. Nonce-based CSP (drop `unsafe-inline`/`unsafe-eval` for scripts).
2. Shared-storage rate limiting + presence (multi-process correctness).
3. Production build smoke test on a clean machine + restore drill.
4. Accessibility deep pass + real-device performance metrics.
