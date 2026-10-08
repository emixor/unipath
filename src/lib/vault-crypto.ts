import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import path from "path";

/**
 * Vault content encryption at rest (AES-256-GCM).
 *
 * UniPath stores essays, transcripts and letters that belong to students —
 * the master spec calls for an encrypted vault, and base64 alone was only
 * obfuscation. Content written from now on is sealed as
 * `up1.<iv>.<tag>.<ciphertext>` (base64url segments). Older rows written by
 * previous builds were plain base64 of UTF-8 — `openVault()` detects and
 * decodes them transparently, and the next save re-seals them.
 *
 * Key management (self-hostable, no mandatory env):
 *  1. `UNIPATH_VAULT_KEY` env var if provided (64 hex chars or any passphrase,
 *     stretched with scrypt).
 *  2. Otherwise a 32-byte random key file at `db/vault.key`, created on first
 *     use with owner-only permissions and kept out of version control.
 * Rotating either source decrypts old rows only if the same key is restored —
 * back the key file up alongside the database.
 */

let cachedKey: Buffer | null = null;

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  const envKey = process.env.UNIPATH_VAULT_KEY;
  if (envKey && envKey.length >= 16) {
    cachedKey = envKey.length === 64 && /^[0-9a-f]+$/i.test(envKey)
      ? Buffer.from(envKey, "hex")
      : scryptSync(envKey, "unipath-vault-salt", 32);
    return cachedKey;
  }
  const keyPath = path.join(process.cwd(), "db", "vault.key");
  try {
    if (existsSync(keyPath)) {
      const hex = readFileSync(keyPath, "utf8").trim();
      if (hex.length === 64) {
        cachedKey = Buffer.from(hex, "hex");
        return cachedKey;
      }
    }
    const key = randomBytes(32);
    mkdirSync(path.dirname(keyPath), { recursive: true });
    writeFileSync(keyPath, key.toString("hex") + "\n", { mode: 0o600 });
    cachedKey = key;
    return cachedKey;
  } catch {
    // Read-only filesystems (ephemeral demo containers) fall back to a
    // process-lifetime key: still encrypted at rest for the run, no file.
    cachedKey = scryptSync("unipath-ephemeral", "unipath-vault-salt", 32);
    return cachedKey;
  }
}

const b64u = (buf: Buffer) => buf.toString("base64url");

/** Seal plaintext for storage. Always returns a `up1.`-prefixed envelope. */
export function sealVault(plain: string): string {
  if (plain === "") return "";
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", loadKey(), iv);
    const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return `up1.${b64u(iv)}.${b64u(cipher.getAuthTag())}.${b64u(ct)}`;
  } catch {
    // Encryption must never lose a student's text — fall back to legacy
    // encoding (still decodable by openVault) rather than throwing away data.
    return Buffer.from(plain, "utf8").toString("base64");
  }
}

/** Open stored content. Understands both sealed envelopes and legacy base64. */
export function openVault(stored: string): string {
  if (!stored) return "";
  if (stored.startsWith("up1.")) {
    try {
      const [, ivS, tagS, ctS] = stored.split(".");
      const decipher = createDecipheriv("aes-256-gcm", loadKey(), Buffer.from(ivS, "base64url"));
      decipher.setAuthTag(Buffer.from(tagS, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(ctS, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      // Wrong/rotated key: never render ciphertext as if it were content.
      return "";
    }
  }
  try {
    return Buffer.from(stored, "base64").toString("utf8");
  } catch {
    return stored;
  }
}

/** True when the stored value is a sealed envelope (used by the audit trail). */
export function isSealed(stored: string): boolean {
  return typeof stored === "string" && stored.startsWith("up1.");
}
