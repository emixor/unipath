/**
 * QA v2: corrected contracts. Focus on previously-failed items + deeper checks.
 */
const BASE = "http://localhost:3000";
const results = [];
let cookie = "";
function record(id, area, expected, actual, status) {
  results.push({ id, area, expected, actual: String(actual).slice(0, 300), status });
  console.log(`${status === "PASS" ? "✓" : "✗"} [${id}] ${area} → ${status}`);
}
async function req(method, path, body, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (cookie && !opts.noCookie) headers["Cookie"] = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
  const sc = res.headers.get("set-cookie");
  if (sc && opts.grabCookie) cookie = sc.split(";")[0];
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text.slice(0, 150); }
  return { status: res.status, json, text };
}

await req("POST", "/api/auth", { action: "demo", email: "amara@unipath.demo" }, { grabCookie: true });

// --- corrected contracts ---
let r = await req("GET", "/api/auth");
record("V2-01", "session active", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

// messages: correct shape conv.other.id
r = await req("GET", "/api/messages");
const conv = (r.json?.conversations || [])[0];
const otherId = conv?.other?.id;
record("V2-02", "messages GET shape has other.id", "present", `${!!otherId}`, otherId ? "PASS" : "FAIL");
r = await req("POST", "/api/messages", { to: otherId, body: "QA direct message v2" });
record("V2-03", "send DM (correct recipient)", "200", `${r.status} ${JSON.stringify(r.json).slice(0,100)}`, r.status === 200 ? "PASS" : "FAIL");
// block/unblock abuse control
r = await req("POST", "/api/messages", { to: otherId, action: "block" });
record("V2-04", "block user", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
r = await req("POST", "/api/messages", { to: otherId, body: "should fail while blocked" });
record("V2-05", "DM to blocked user → 403", "403", `${r.status}`, r.status === 403 ? "PASS" : "FAIL");
r = await req("POST", "/api/messages", { to: otherId, action: "unblock" });
record("V2-06", "unblock user", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

// applications with universityId
r = await req("GET", "/api/universities");
const uni = (r.json?.universities || [])[0];
r = await req("POST", "/api/applications", { universityId: uni.id, program: "QA CS Program", deadline: "2026-12-01", status: "shortlisting" });
record("V2-07", "create app (universityId)", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
const appId = r.json?.application?.id;
r = await req("PATCH", "/api/applications", { id: appId, status: "submitted", feeStatus: "paid" });
record("V2-08", "patch app status+fee", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
r = await req("GET", "/api/applications");
const gotApp = (r.json?.applications || r.json || []).find?.(a => a.id === appId) || (Array.isArray(r.json) ? r.json : []).find(a => a.id === appId) || (r.json?.applications||[]).find(a=>a.id===appId);
record("V2-09", "persisted: status+feeStatus round-trip", "submitted/paid", `${gotApp?.status}/${gotApp?.feeStatus}`, gotApp?.status === "submitted" && gotApp?.feeStatus === "paid" ? "PASS" : "FAIL");
r = await req("DELETE", "/api/applications", { id: appId });
record("V2-10", "delete app (body id)", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
r = await req("GET", "/api/applications");
const still = (r.json?.applications || []).find?.(a => a.id === appId);
record("V2-11", "app gone after delete", "absent", `${!!still}`, !still ? "PASS" : "FAIL");

// tasks with body-delete + unbounded title probe
r = await req("POST", "/api/tasks", { title: "QA v2 task", quarter: "Testing & lists" });
const taskId = r.json?.task?.id;
r = await req("POST", "/api/tasks", { title: "Y".repeat(5000) });
record("V2-12", "5000-char title — unbounded? (DEFECT probe)", "should be bounded", `${r.status} len:${r.json?.task?.title?.length ?? "n/a"}`, (r.json?.task?.title?.length ?? 5000) < 5000 ? "PASS" : "FAIL");
const bigTaskId = r.json?.task?.id;
if (bigTaskId) await req("DELETE", "/api/tasks", { id: bigTaskId });
r = await req("DELETE", "/api/tasks", { id: taskId });
record("V2-13", "delete task (body id)", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

// posts: min length + delete body
r = await req("POST", "/api/posts", { content: "hi" });
record("V2-14", "1-char post accepted? (min-length probe)", "400 ideal", `${r.status}`, r.status === 400 ? "PASS" : "FAIL");
r = await req("POST", "/api/posts", { content: "QA v2 delete probe post content" });
const postId = r.json?.post?.id;
r = await req("DELETE", "/api/posts", { id: postId });
record("V2-15", "delete post (body id)", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");

// documents: name field
r = await req("POST", "/api/documents", { name: "QA vault doc v2", kind: "essay", content: "QA body content here" });
record("V2-16", "create vault doc (name)", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
const docId = r.json?.doc?.id;
// verify content is encrypted at rest
r = await req("GET", "/api/documents");
const docs = r.json?.docs || r.json?.documents || [];
const found = docs.find?.(d => d.id === docId);
record("V2-17", "vault doc readable back", "content visible to owner", `${!!found}`, found ? "PASS" : "FAIL");
if (docId) { r = await req("DELETE", "/api/documents", { id: docId }); record("V2-18", "delete vault doc", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL"); }

// readiness summaries shape
r = await req("GET", "/api/readiness");
const s0 = (r.json?.summaries || [])[0];
record("V2-19", "readiness summaries with score", "score present", `${r.status} score:${s0?.score}`, r.status === 200 && typeof s0?.score === "number" ? "PASS" : "FAIL");

// shared links delete body
r = await req("POST", "/api/shared-links", { label: "QA v2 link", scopes: ["applications"], expiresInDays: 7 });
const lk = r.json?.link?.id;
if (lk) { r = await req("DELETE", "/api/shared-links", { id: lk }); record("V2-20", "delete shared link (body id)", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL"); }

// role-gated routes with counselor account (fresh cookie jar)
let cookie2 = "";
async function req2(method, path, body, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (cookie2 && !opts.noCookie) headers["Cookie"] = cookie2;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie");
  if (sc && opts.grabCookie) cookie2 = sc.split(";")[0];
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text.slice(0, 150); }
  return { status: res.status, json };
}
await req2("POST", "/api/auth", { action: "demo", email: "sophie@unipath.demo" }, { grabCookie: true });
r = await req2("GET", "/api/roster");
record("V2-21", "counselor GET roster → 200", "200", `${r.status} keys:${Object.keys(r.json||{}).slice(0,3).join(",")}`, r.status === 200 ? "PASS" : "FAIL");
r = await req2("GET", "/api/verification");
record("V2-22", "counselor GET verification → 200", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
r = await req2("GET", "/api/roster", undefined, { noCookie: true });
record("V2-23", "roster unauth → 401", "401", `${r.status}`, r.status === 401 ? "PASS" : "FAIL");

// register + real login round trip
r = await req2("POST", "/api/auth", { action: "register", email: "qa-roundtrip@test.example", password: "Str0ngPass!x", name: "QA Round" }, { grabCookie: true });
record("V2-24", "register real account", "200", `${r.status} ${JSON.stringify(r.json).slice(0,80)}`, r.status === 200 ? "PASS" : "FAIL");
r = await req2("POST", "/api/auth", { action: "logout" });
r = await req2("POST", "/api/auth", { action: "login", email: "qa-roundtrip@test.example", password: "Str0ngPass!x" }, { grabCookie: true });
record("V2-25", "login real account round-trip", "200", `${r.status}`, r.status === 200 ? "PASS" : "FAIL");
r = await req2("POST", "/api/auth", { action: "login", email: "qa-roundtrip@test.example", password: "wrong" });
record("V2-26", "wrong password → 401", "401", `${r.status}`, r.status === 401 ? "PASS" : "FAIL");

// rate limit probe on reports (5/h) — fire 6
let saw429 = false;
for (let i = 0; i < 6; i++) {
  const rr = await req2("POST", "/api/messages", { to: otherId, action: "report", reason: `QA rate probe ${i}`, context: "dm" });
  if (rr.status === 429) { saw429 = true; break; }
}
record("V2-27", "report rate limit kicks in (5/h)", "429 eventually", `${saw429}`, saw429 ? "PASS" : "FAIL");

const pass = results.filter(x => x.status === "PASS").length;
console.log(`\n=== V2 SUMMARY: ${pass}/${results.length} PASS ===`);
const fs = await import("fs");
fs.writeFileSync("/home/z/my-project/tests/qa-harness/api-matrix-v2-results.json", JSON.stringify(results, null, 2));
