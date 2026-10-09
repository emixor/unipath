#!/usr/bin/env bun
/**
 * Secret-pattern scanner over git-tracked files.
 *
 * Added in response to the external audit's repository-hygiene finding
 * (historical Git objects contained a SQLite database with demo session
 * rows): this script is the guard against NEW credential material entering
 * the tracked tree. It is a pattern scanner, not a full secrets manager —
 * run it in CI and before publishing.
 *
 * Exit codes: 0 = clean (or only allowlisted matches), 1 = potential secret found.
 */
import { execSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const PATTERNS = [
  { name: "AWS access key", re: /AKIA[0-9A-Z]{16}/ },
  { name: "AWS secret key", re: /aws.{0,20}['"][0-9a-zA-Z/+]{40}['"]/i },
  { name: "GitHub token (classic)", re: /gh[pousr]_[A-Za-z0-9]{36,255}/ },
  { name: "GitHub OAuth/app", re: /gho_|ghh_|ghf_|ghg_[A-Za-z0-9]{30,}/ },
  { name: "OpenAI-style key", re: /sk-[A-Za-z0-9_-]{20,}/ },
  { name: "Google API key", re: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: "Slack token", re: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Private key block", re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/ },
  { name: "JWT", re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "Stripe key", re: /[sr]k_live_[A-Za-z0-9]{20,}/ },
  { name: "Credential URL", re: /[a-z][a-z0-9+.-]*:\/\/[^/\s:]+:[^@\s]{8,}@[^/\s]+/ },
  { name: "Hex 64-byte secret assignment", re: /(secret|api[_-]?key|token|password)['"]?\s*[:=]\s*['"][0-9a-f]{64}['"]/i },
];

// Paths that may legitimately contain pattern-shaped text (docs, lockfile).
const SKIP = [
  /^bun\.lock$/,
  /^bun\.lockb$/,
  /^package-lock\.json$/,
  /^docs\//, // historical audit text discusses patterns, not secrets
  /^upload\//,
  /^tool-results\//,
  /^\.zscripts\//,
  /^agent-ctx\//,
  /dev\.log$/,
  /server\.log$/,
  /\.test\.tsx?$/,
  /^scripts\/secret-scan\.mjs$/, // this file contains the patterns
];

function listTracked() {
  try {
    return execSync("git ls-files -z", { encoding: "buffer" })
      .toString()
      .split("\0")
      .filter(Boolean);
  } catch {
    // Not a git checkout — fall back to a conservative file walk of source dirs.
    const out = [];
    const walk = (dir) => {
      for (const e of Array.from(new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true }))) {
        out.push(join(dir, e));
      }
    };
    for (const d of ["src", "prisma", "mini-services", "scripts", "public"]) walk(d);
    return out;
  }
}

const files = [...new Set(listTracked())];
let findings = 0;
let scanned = 0;

for (const f of files) {
  if (SKIP.some((re) => re.test(f))) continue;
  let content;
  try {
    if (statSync(f).size > 2_000_000) continue;
    content = readFileSync(f, "utf8");
  } catch {
    continue; // binary or unreadable
  }
  scanned++;
  for (const { name, re } of PATTERNS) {
    const m = content.match(re);
    if (m) {
      findings++;
      const line = content.slice(0, m.index).split("\n").length;
      console.error(`POTENTIAL SECRET: ${name} in ${f}:${line} (value not printed)`);
    }
  }
}

console.log(`secret-scan: ${scanned} files scanned, ${findings} finding(s)`);
process.exit(findings > 0 ? 1 : 0);
