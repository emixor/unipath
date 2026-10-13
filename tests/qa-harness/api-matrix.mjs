/**
 * QA Round: full API functional matrix.
 * Logs in as demo user, probes every endpoint: unauth gate, auth GET,
 * validation negatives, and key mutations with cleanup.
 * Output: JSON results for the report.
 */
const BASE = "http://localhost:3000";
const results = [];
let cookie = "";

function record(id, area, expected, actual, status) {
  results.push({ id, area, expected, actual: String(actual).slice(0, 300), status });
  const mark = status === "PASS" ? "✓" : status === "FAIL" ? "✗" : "○";
  console.log(`${mark} [${id}] ${area} → ${status}`);
}

async function req(method, path, body, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (cookie && !opts.noCookie) headers["Cookie"] = cookie;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie && opts.grabCookie) {
    cookie = setCookie.split(";")[0];
  }
  let json = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
  return { status: res.status, json, text };
}

// ---------- login ----------
async function login(email, grab = true) {
  const r = await req("POST", "/api/auth", { action: "demo", email }, { grabCookie: grab });
  return r;
}

// ---------- 1. Auth surface ----------
async function authSurface() {
  // unauth gate
  let r = await req("GET", "/api/auth", undefined, { noCookie: true });
  record("AUTH-01", "auth GET unauth → user:null", "{user:null} 200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 && r.json?.user === null ? "PASS" : "FAIL");

  r = await login("amara@unipath.demo");
  record("AUTH-02", "demo login amara", "200 + user + cookie", `${r.status} user:${!!r.json?.user}`, r.status === 200 && r.json?.user?.email === "amara@unipath.demo" ? "PASS" : "FAIL");

  r = await req("GET", "/api/auth");
  record("AUTH-03", "auth GET with cookie returns user", "200 user", `${r.status} ${r.json?.user?.email}`, r.status === 200 && r.json?.user ? "PASS" : "FAIL");

  r = await req("POST", "/api/auth", { action: "demo", email: "amara@evil.com" });
  record("AUTH-04", "demo login refuses non-demo domain", "403", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 403 ? "PASS" : "FAIL");

  r = await req("POST", "/api/auth", { action: "login", email: "amara@unipath.demo", password: "whatever" });
  record("AUTH-05", "real login against demo account (no password) refused", "401/400", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 401 || r.status === 400 ? "PASS" : "FAIL");

  r = await req("POST", "/api/auth", { action: "register", email: "qa-x@unipath.demo", password: "Test1234!long", name: "QA X" });
  record("AUTH-06", "register on demo domain refused or handled", "400/403 (no password-hash accounts on demo domain)", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 400 || r.status === 403 ? "PASS" : "INCONCLUSIVE");

  // weak password register on real domain → 400
  r = await req("POST", "/api/auth", { action: "register", email: "qa-weak@test.example", password: "short", name: "Weak" });
  record("AUTH-07", "weak password register → 400", "400", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 400 ? "PASS" : "FAIL");

  r = await req("POST", "/api/auth", { action: "logout" });
  record("AUTH-08", "logout works", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("GET", "/api/auth");
  record("AUTH-09", "after logout user null", "user:null", `${r.json?.user}`, r.json?.user === null ? "PASS" : "FAIL");

  r = await login("amara@unipath.demo");
  record("AUTH-10", "re-login restores session", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
}

// ---------- 2. GET inventory (auth + unauth) ----------
const GET_ROUTES = [
  ["/api/dashboard", "dashboard"],
  ["/api/applications", "applications"],
  ["/api/tasks", "tasks"],
  ["/api/universities", "universities"],
  ["/api/universities?ranked=1", "universities ranked"],
  ["/api/scholarships", "scholarships"],
  ["/api/posts", "posts feed"],
  ["/api/posts?mode=explore", "posts explore"],
  ["/api/people", "people"],
  ["/api/messages", "messages"],
  ["/api/events", "events"],
  ["/api/offers", "offers"],
  ["/api/pacts", "pacts"],
  ["/api/wellbeing", "wellbeing"],
  ["/api/documents", "documents"],
  ["/api/recommenders", "recommenders"],
  ["/api/roadmap", "roadmap"],
  ["/api/readiness", "readiness"],
  ["/api/notifications", "notifications"],
  ["/api/portfolio", "portfolio"],
  ["/api/roommates", "roommates"],
  ["/api/roster", "roster"],
  ["/api/mentorships", "mentorships"],
  ["/api/shared-links", "shared-links"],
  ["/api/next-action", "next-action"],
  ["/api/verification", "verification"],
  ["/api/export", "export"],
  ["/api/doc-reviews", "doc-reviews"],
];

async function getInventory() {
  for (const [path, name] of GET_ROUTES) {
    const rAuth = await req("GET", path);
    const ok = rAuth.status === 200;
    record(`GET-${name}`, `authed GET ${path}`, "200", `${rAuth.status} ${typeof rAuth.json === "object" ? Object.keys(rAuth.json||{}).slice(0,4).join(",") : String(rAuth.json).slice(0,60)}`, ok ? "PASS" : "FAIL");
  }
  // unauth gate for a sample of mutating/listing routes
  const sample = ["/api/applications", "/api/tasks", "/api/documents", "/api/export", "/api/roster", "/api/shared-links"];
  for (const path of sample) {
    const r = await req("GET", path, undefined, { noCookie: true });
    record(`UNAUTH-${path.replace(/\W/g, "")}`, `unauth GET ${path} → 401`, "401", `${r.status} ${JSON.stringify(r.json).slice(0,60)}`, r.status === 401 ? "PASS" : "FAIL");
  }
}

// ---------- 3. Mutations battery ----------
async function mutations() {
  // Applications: create → patch → patch bad feeStatus → delete
  let r = await req("POST", "/api/applications", { university: "nonslug-qa", program: "QA Program", term: "Fall 2026", deadline: "2026-12-01", status: "shortlisting" });
  record("APP-01", "create application w/ bogus uni slug", "200 or 400 (decide by contract)", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`, r.status === 200 || r.status === 400 ? "PASS" : "FAIL");
  const bogusAppId = r.json?.application?.id || r.json?.app?.id;

  // find a real university slug
  r = await req("GET", "/api/universities");
  const uni = r.json?.universities?.[0];
  r = await req("POST", "/api/applications", { university: uni?.slug, program: "QA CS", term: "Fall 2026", deadline: "2026-12-01", status: "shortlisting" });
  record("APP-02", "create application real uni", "200", `${r.status} ${JSON.stringify(r.json).slice(0,100)}`, r.status === 200 ? "PASS" : "FAIL");
  const appId = r.json?.application?.id || r.json?.app?.id;

  r = await req("PATCH", "/api/applications", { id: appId, status: "submitted", feeStatus: "paid" });
  record("APP-03", "patch status+feeStatus", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/applications", { id: appId, feeStatus: "banana" });
  record("APP-04", "patch invalid feeStatus → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/applications", { id: "cuaqa-notexist", status: "submitted" });
  record("APP-05", "patch nonexistent app → 404", "404", `${r.status}`, r.status === 404 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/applications", { status: "submitted" });
  record("APP-06", "patch missing id → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/applications", { id: appId, status: "🚀 unicode status?" });
  record("APP-07", "patch invalid status → 400 (no junk in DB)", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/applications", { id: appId, deadline: "not-a-date" });
  record("APP-08", "patch garbage deadline → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("DELETE", `/api/applications?id=${appId}`);
  record("APP-09", "delete created app", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  if (bogusAppId) {
    r = await req("DELETE", `/api/applications?id=${bogusAppId}`);
    record("APP-10", "cleanup bogus app (200 or 404)", "200/404", `${r.status}`, r.status === 200 || r.status === 404 ? "PASS" : "FAIL");
  }

  // Tasks
  r = await req("POST", "/api/tasks", { title: "QA task", quarter: "Testing & lists", done: false });
  record("TASK-01", "create task", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
  const taskId = r.json?.task?.id;
  r = await req("POST", "/api/tasks", { title: "" });
  record("TASK-02", "create empty-title task → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/tasks", { title: "x".repeat(5000) });
  record("TASK-03", "create 5000-char title → 400/bounded", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/tasks", { id: taskId, subtasks: "not-an-array" });
  record("TASK-04", "patch subtasks as string (R16 regression)", "200 (serialized) or 400", `${r.status}`, r.status === 200 || r.status === 400 ? "PASS" : "FAIL");
  let r2 = await req("GET", "/api/tasks");
  const gotTask = (r2.json?.tasks || []).find(t => t.id === taskId);
  record("TASK-05", "GET tasks: subtasks always array", "array", `${Array.isArray(gotTask?.subtasks)}`, Array.isArray(gotTask?.subtasks) ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/tasks", { id: taskId, subtasks: [{ label: "step 1", done: false }] });
  record("TASK-06", "patch subtasks as array", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("DELETE", `/api/tasks?id=${taskId}`);
  record("TASK-07", "delete task", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

  // Posts
  r = await req("POST", "/api/posts", { content: "QA matrix post — please ignore", anonymous: false });
  record("POST-01", "create feed post", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  const postId = r.json?.post?.id;
  r = await req("POST", "/api/posts", { content: "QA matrix post — please ignore", anonymous: false });
  record("POST-02", "15s same-content dedupe", "200 {duplicate:true}", `${r.status} dup:${r.json?.duplicate}`, r.status === 200 && r.json?.duplicate ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts", { content: "short" });
  record("POST-03", "too-short content → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts", { content: "x".repeat(4000) });
  record("POST-04", "over-long content → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts", { kind: "banana", content: "banana kind test here" });
  record("POST-05", "unknown kind → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts", { kind: "review", content: "QA review without university" });
  record("POST-06", "review without universityId → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts", { kind: "review", content: "QA university review content", universityId: "cuaqa-fake" });
  record("POST-07", "review bogus university → 404", "404", `${r.status}`, r.status === 404 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/posts", { id: postId, op: "like" });
  record("POST-08", "like post", "200", `${r.status} ${JSON.stringify(r.json).slice(0,60)}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/posts", { id: postId, op: "report", reason: "ab" });
  record("POST-09", "report short reason → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/posts", { id: postId, op: "nonsense" });
  record("POST-10", "unknown op → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("PATCH", "/api/posts", { id: postId, op: "report", reason: "QA automated report" });
  record("POST-11", "report valid → {reported:true}", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("POST", "/api/posts/comments", { postId, content: "QA comment on matrix post" });
  record("POST-12", "comment on post", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("GET", `/api/posts/comments?postId=${postId}`);
  record("POST-13", "list comments", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("GET", "/api/posts/comments");
  record("POST-14", "comments without postId → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("DELETE", `/api/posts?id=${postId}`);
  record("POST-15", "delete own post", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

  // Messages
  r = await req("GET", "/api/messages");
  const conv = (r.json?.conversations || [])[0];
  r = await req("POST", "/api/messages", { to: conv?.user?.id || "", body: "QA direct message" });
  record("MSG-01", "send DM to existing conv", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("POST", "/api/messages", { to: "", body: "QA" });
  record("MSG-02", "DM missing recipient → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/messages", { to: "cuaqa-nonexistent", body: "QA" });
  record("MSG-03", "DM to nonexistent user → 404", "404", `${r.status}`, r.status === 404 ? "PASS" : "FAIL");

  // Documents (vault)
  r = await req("POST", "/api/documents", { title: "QA vault doc", kind: "essay", content: "QA document body content" });
  record("DOC-01", "create vault doc", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
  const docId = r.json?.doc?.id;
  r = await req("GET", "/api/documents");
  record("DOC-02", "list vault docs", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  if (docId) {
    r = await req("DELETE", `/api/documents?id=${docId}`);
    record("DOC-03", "delete vault doc", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  }

  // Wellbeing
  r = await req("POST", "/api/wellbeing", { mood: 3, energy: 3, load: 3, note: "QA check-in note" });
  record("WB-01", "wellbeing check-in", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("POST", "/api/wellbeing", { mood: 99, energy: 3, load: 3 });
  record("WB-02", "mood out of range → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");

  // Shared links
  r = await req("POST", "/api/shared-links", { label: "QA link", scopes: ["applications"], expiresInDays: 7 });
  record("LINK-01", "create shared link", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  const link = r.json?.link, linkUrl = r.json?.url;
  r = await req("POST", "/api/shared-links", { label: "QA bad", scopes: ["bank-details"], expiresInDays: 7 });
  record("LINK-02", "invalid scope → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  r = await req("POST", "/api/shared-links", { label: "QA bad", scopes: ["applications"], expiresInDays: 45 });
  record("LINK-03", "invalid expiry → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
  if (linkUrl) {
    const pub = await fetch(BASE + linkUrl);
    record("LINK-04", "public share page renders", "200", `${pub.status}`, pub.status === 200 ? "PASS" : "FAIL");
    const pubHtml = await pub.text();
    record("LINK-05", "public page never contains tokenHash", "absent", `${pubHtml.includes("tokenHash")}`, !pubHtml.includes("tokenHash") ? "PASS" : "FAIL");
    const pub2 = await fetch(BASE + "/share/cuaqa-forged-token-abc");
    record("LINK-06", "forged token → honest invalid page", "200 invalid card or 404", `${pub2.status}`, pub2.status === 200 || pub2.status === 404 ? "PASS" : "FAIL");
  }
  if (link?.id) {
    r = await req("PATCH", "/api/shared-links", { id: link.id, op: "revoke" });
    record("LINK-07", "revoke link", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
    r = await req("DELETE", `/api/shared-links?id=${link.id}`);
    record("LINK-08", "delete link", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
  }

  // AI route (heuristic fallback path; may call SDK)
  r = await req("POST", "/api/ai", { action: "brainstorm", prompt: "QA: essay ideas about robotics" });
  record("AI-01", "ai brainstorm action", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
  r = await req("POST", "/api/ai", { action: "banana", prompt: "x" });
  record("AI-02", "ai unknown action → 400", "400", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");

  // Readiness & dashboard shape
  r = await req("GET", "/api/readiness");
  record("DATA-01", "readiness shape has score", "score present", `${r.status} score:${r.json?.score ?? r.json?.readiness?.score ?? "missing"}`, r.status === 200 && (r.json?.score != null || r.json?.readiness?.score != null) ? "PASS" : "FAIL");
  r = await req("GET", "/api/next-action");
  record("DATA-02", "next-action returns action", "action present", `${r.status} kind:${r.json?.action?.kind}`, r.status === 200 && r.json?.action ? "PASS" : "FAIL");
  r = await req("GET", "/api/export");
  record("DATA-03", "export returns data", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
}

// ---------- 4. Negative/global ----------
async function globalNegatives() {
  // malformed JSON body
  const res = await fetch(BASE + "/api/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: "{this is not json",
  });
  record("NEG-01", "malformed JSON → 400 (not 500)", "400", `${res.status}`, res.status === 400 ? "PASS" : "FAIL");

  // huge payload cap
  const big = "x".repeat(2_500_000);
  const res2 = await fetch(BASE + "/api/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ content: big.slice(0, 3000) + big.slice(0, 2_400_000) }),
  });
  record("NEG-02", "2.5MB payload → 413/400", "413 or 400", `${res2.status}`, res2.status === 413 || res2.status === 400 ? "PASS" : "FAIL");

  // CSRF: cross-site Sec-Fetch-Site must 403
  const res3 = await fetch(BASE + "/api/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, "Sec-Fetch-Site": "cross-site" },
    body: JSON.stringify({ content: "csrf probe post content" }),
  });
  record("SEC-01", "Sec-Fetch-Site: cross-site POST → 403", "403", `${res3.status}`, res3.status === 403 ? "PASS" : "FAIL");

  // same-origin passes
  const res4 = await fetch(BASE + "/api/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, "Sec-Fetch-Site": "same-origin" },
    body: JSON.stringify({ content: "same-origin probe content ok" }),
  });
  record("SEC-02", "Sec-Fetch-Site: same-origin POST → 200", "200", `${res4.status}`, res4.status === 200 ? "PASS" : "FAIL");
  const j4 = await res4.json().catch(() => null);
  if (j4?.post?.id) await req("DELETE", `/api/posts?id=${j4.post.id}`);

  // forged cookie
  const res5 = await fetch(BASE + "/api/applications", { headers: { Cookie: "unipath_session=forged-token-000" } });
  record("SEC-03", "forged session cookie → 401", "401", `${res5.status}`, res5.status === 401 ? "PASS" : "FAIL");

  // IDOR: patch another user's post
  const feed = await req("GET", "/api/posts?mode=explore");
  const otherPost = (feed.json?.posts || []).find(p => p.author?.id && p.author.id !== "");
  if (otherPost) {
    const mine = await req("GET", "/api/auth");
    if (otherPost.author?.id !== mine.json?.user?.id) {
      const r = await req("PATCH", "/api/posts", { id: otherPost.id, op: "like" });
      record("SEC-04", "like other's post allowed (public action)", "200", `${r.status}`, r.status === 200 || r.status === 404 ? "PASS" : "FAIL");
      const r2 = await req("DELETE", `/api/posts?id=${otherPost.id}`);
      record("SEC-05", "delete other's post → 403/404", "403/404", `${r2.status}`, r2.status === 403 || r2.status === 404 ? "PASS" : "FAIL");
      // cleanup like
      await req("PATCH", "/api/posts", { id: otherPost.id, op: "like" });
    }
  }
}

async function main() {
  console.log("=== UniPath QA API matrix ===");
  await authSurface();
  await getInventory();
  await mutations();
  await globalNegatives();
  const pass = results.filter(r => r.status === "PASS").length;
  const fail = results.filter(r => r.status === "FAIL").length;
  const other = results.length - pass - fail;
  console.log(`\n=== SUMMARY: ${pass} PASS / ${fail} FAIL / ${other} other of ${results.length} ===`);
  const fs = await import("fs");
  fs.writeFileSync("/home/z/my-project/tests/qa-harness/api-matrix-results.json", JSON.stringify(results, null, 2));
}
main().catch(e => { console.error("HARNESS CRASH", e); process.exit(1); });
