"use client";

import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Email-link landing surface (SEC-005). Handles both links the app sends:
 *   /reset?token=…   → password reset
 *   /reset?verify=…  → email verification
 * Standalone from the SPA on purpose — it must work before any app boot,
 * for a user who may not even have a valid session anymore.
 */
function ResetForm() {
  const params = useSearchParams();
  const resetToken = params.get("token") ?? "";
  const verifyToken = params.get("verify") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (resetToken && password !== confirm) {
      setState("error");
      setMessage("The two passwords don't match.");
      return;
    }
    setState("busy");
    setMessage("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          resetToken
            ? { action: "reset", token: resetToken, password }
            : { action: "verify-email", token: verifyToken },
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setState("error");
        setMessage(data.error ?? "That didn't work — request a fresh link.");
        return;
      }
      setState("done");
      setMessage(data.message ?? "Done.");
    } catch {
      setState("error");
      setMessage("Network trouble — try again.");
    }
  }

  const mode = resetToken ? "reset" : verifyToken ? "verify" : "none";

  return (
    <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm">
      <h1 className="text-xl font-semibold text-foreground">
        {mode === "reset" ? "Choose a new password" : mode === "verify" ? "Confirm your email" : "Account recovery"}
      </h1>

      {mode === "none" && (
        <p className="mt-3 text-sm text-muted-foreground">
          This page handles links from UniPath emails. If you landed here without a link,
          start from the app: request a reset from the sign-in screen.
        </p>
      )}

      {mode === "verify" && state !== "done" && (
        <p className="mt-3 text-sm text-muted-foreground">Confirming your email address…</p>
      )}
      {mode === "verify" && state === "done" && (
        <p className="mt-3 text-sm text-foreground" role="status">{message}</p>
      )}

      {mode === "reset" && state !== "done" && (
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="pw" className="block text-sm font-medium text-foreground">New password</label>
            <input
              id="pw"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <p className="mt-1 text-xs text-muted-foreground">At least 10 characters — a passphrase you don&apos;t use anywhere else.</p>
          </div>
          <div>
            <label htmlFor="pw2" className="block text-sm font-medium text-foreground">Repeat it</label>
            <input
              id="pw2"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>
          {state === "error" && <p role="alert" className="text-sm text-destructive">{message}</p>}
          <button
            type="submit"
            disabled={state === "busy"}
            className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {state === "busy" ? "Working…" : "Set new password"}
          </button>
        </form>
      )}
      {mode === "reset" && state === "done" && (
        <div className="mt-3 space-y-3">
          <p role="status" className="text-sm text-foreground">{message}</p>
          <a href="/" className="inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Go to UniPath</a>
        </div>
      )}
      {mode === "reset" && state === "error" && (
        <a href="/" className="mt-3 inline-block text-sm text-primary underline">Back to sign-in</a>
      )}
    </div>
  );
}

export default function ResetPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4 py-10">
      <Suspense fallback={<div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading…</div>}>
        <ResetForm />
      </Suspense>
    </main>
  );
}
