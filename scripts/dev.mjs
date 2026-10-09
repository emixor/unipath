#!/usr/bin/env bun
/**
 * Dev-server wrapper.
 *
 * Why this exists: the previous `next dev … | tee dev.log` pipeline reported
 * the exit status of `tee`, not of the Next.js process — automation could read
 * a failed launch as a success (external audit R16-OPS-02). This wrapper:
 *
 *   - tees output to dev.log AND the terminal (the sandbox tooling reads
 *     dev.log, so it must keep existing),
 *   - forwards SIGINT/SIGTERM to the child so Ctrl-C / orchestrators stop it
 *     cleanly,
 *   - exits with the child's exact exit code.
 */
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

const PORT = process.env.PORT || "3000";
const LOG = "dev.log";

const logStream = createWriteStream(LOG, { flags: "a" });
logStream.write(`\n===== dev start ${new Date().toISOString()} (port ${PORT}) =====\n`);

// "next" resolves through node_modules/.bin — spawn via the shell so PATH
// resolution behaves identically to the previous script-based invocation.
const child = spawn(`next dev -p ${PORT}`, {
  shell: true,
  stdio: ["ignore", "pipe", "pipe"],
});

child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  logStream.write(chunk);
});
child.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
  logStream.write(chunk);
});

let stopping = false;
const stop = (signal) => {
  if (stopping || child.exitCode !== null || child.signalCode) return;
  stopping = true;
  logStream.write(`\n===== dev stop (${signal}) =====\n`);
  child.kill(signal);
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

child.on("exit", (code, signal) => {
  logStream.end();
  // Preserve the child's termination reason as our own exit status.
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});

process.on("exit", () => {
  try { child.kill("SIGTERM"); } catch {}
});
