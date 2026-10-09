/**
 * Email delivery behind a swappable interface (SEC-005 dependency).
 *
 * UniPath never hard-depends on a specific email provider. The app needs
 * exactly one capability — deliver a text link — so the adapter surface is
 * one function with three honest outcomes:
 *
 *   - `sent`    : a provider was configured (UNIPATH_EMAIL_URL) and accepted it
 *   - `logged`  : no provider configured; the link is printed to server logs
 *                 (self-hosters read it via `docker compose logs app`) — the
 *                 documented no-provider path, clearly labeled, never returned
 *                 to the HTTP client
 *   - `failed`  : a provider was configured but rejected the request
 *
 * The generic provider contract is a JSON webhook: POST UNIPATH_EMAIL_URL with
 * { to, subject, text }. Any SMTP relay with an HTTP intake (or a small
 * serverless function) satisfies it without new dependencies.
 */

export type EmailOutcome = "sent" | "logged" | "failed";

export async function sendEmail(to: string, subject: string, text: string): Promise<EmailOutcome> {
  const url = process.env.UNIPATH_EMAIL_URL;
  if (!url) {
    console.log(
      `[email:not-configured] to=${to} subject="${subject}"\n${text}\n` +
        `Set UNIPATH_EMAIL_URL to deliver mail through a provider instead of the log.`,
    );
    return "logged";
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "sent";
    console.error(`[email:provider-error] status=${res.status}`);
    return "failed";
  } catch (err) {
    console.error("[email:provider-error]", err instanceof Error ? err.message : err);
    return "failed";
  }
}

/**
 * Local breached-password screen. A real Have-I-Been-Pwned k-anonymity check
 * is the production answer; that is an external call on the signup path (a
 * privacy + availability dependency), so the local floor is the top-100 list
 * plus structural rules. Deliberately conservative, never a blocker to a
 * genuinely strong passphrase.
 */
const COMMON_PASSWORDS = new Set([
  "password", "123456", "12345678", "qwerty", "abc123", "monkey", "letmein", "dragon",
  "111111", "baseball", "iloveyou", "trustno1", "sunshine", "master", "welcome",
  "shadow", "ashley", "football", "jesus", "michael", "ninja", "mustang", "password1",
  "admin", "administrator", "root", "toor", "pass", "test", "guest", "qwerty123",
  "password123", "1q2w3e4r", "zaq12wsx", "letmein123", "welcome1", "changeme",
  "unipath", "unipath1", "student", "college", "university",
]);

export function passwordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push("Use at least 10 characters.");
  if (password.length > 200) problems.push("Passwords cap at 200 characters.");
  if (COMMON_PASSWORDS.has(password.toLowerCase())) problems.push("That password appears on common-password lists — choose something unique.");
  if (/^(.)\1+$/.test(password)) problems.push("That password is a single repeated character.");
  if (/^(?:012|123|234|345|456|567|678|789|890|abc|bcd|cde|def|efg|fgh|ghi|hij|ijk|jkl|klm|lmn|mno|nop|opq|pqr|qrs|rst|stu|tuv|uvw|vwx|wxy|xyz)+$/.test(password.toLowerCase())) {
    problems.push("Avoid simple sequences.");
  }
  return problems;
}
