/**
 * Word-level LCS diff for document versions.
 * Deterministic, client-side, no AI — honest "what changed" between drafts.
 */
export type DiffOp = { type: "same" | "add" | "del"; text: string };

const tokenize = (s: string) => s.split(/(\s+)/).filter((t) => t.length > 0);

export function diffWords(a: string, b: string): DiffOp[] {
  const A = tokenize(a);
  const B = tokenize(b);
  const n = A.length, m = B.length;
  // guard for very large docs — fall back to coarse block replace
  if (n * m > 4_000_000) {
    return [
      { type: "del", text: a },
      { type: "add", text: b },
    ];
  }
  // LCS table
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // walk
  const ops: DiffOp[] = [];
  let i = 0, j = 0;
  const push = (type: DiffOp["type"], text: string) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  while (i < n && j < m) {
    if (A[i] === B[j]) { push("same", A[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push("del", A[i]); i++; }
    else { push("add", B[j]); j++; }
  }
  while (i < n) { push("del", A[i]); i++; }
  while (j < m) { push("add", B[j]); j++; }
  return ops;
}

export const diffStats = (ops: DiffOp[]) => ({
  added: ops.filter((o) => o.type === "add").reduce((s, o) => s + o.text.trim().split(/\s+/).filter(Boolean).length, 0),
  removed: ops.filter((o) => o.type === "del").reduce((s, o) => s + o.text.trim().split(/\s+/).filter(Boolean).length, 0),
});
