/**
 * Boot hook — runs once per server start (Node.js runtime only).
 *
 * Fresh platform deployments can come up with an empty database (no seed
 * step in the host's deploy pipeline). UniPath's demo doors are the primary
 * entry for reviewers and first-run users, so an empty database would leave
 * the product unreachable behind a 404. Here we provision the demo dataset
 * once, at boot, gated on a strict empty-database check.
 *
 * - Never touches a database that has any users (operator data is sacred).
 * - Disable entirely with UNIPATH_BOOT_SEED=false (air-gapped / real-data
 *   deployments, CI).
 * - The Docker entrypoint does the same thing before serving; this hook
 *   covers deployments that do not use that entrypoint.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.UNIPATH_BOOT_SEED === "false") return;
  try {
    const { ensureSeeded } = await import("@/lib/seed");
    await ensureSeeded();
  } catch (e) {
    // Boot continues even if provisioning fails — the demo route retries
    // lazily and surfaces an honest 503 instead of a misleading 404.
    console.error("[unipath] boot seed failed (demo doors will retry on demand):", e);
  }
}
