"use strict";
process.env.JWT_SECRET = "test-secret";
const assert = require("node:assert");
const { Store, uid } = require("./src/core");
const { createApp, createUser } = require("./src/http");
let pass = 0; const ok = (n, c) => { assert(c, n); pass++; console.log("PASS", n); };
async function main() {
  const store = new Store();
  const co = { id: uid(), name: "HO", code: "HO" }; store.companies.push(co);
  const admin = createUser(store, null, { email: "a@t.in", name: "A", password: "Admin@12345", role: "Admin", companyIds: [co.id] });
  const app = createApp(store, { secret: "test-secret", mcpServiceSecret: "svc-secret" });
  await new Promise((r) => app.listen(0, r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const call = async (path, opts = {}) => { const res = await fetch(base + path, opts);
    return { res, data: await res.json().catch(() => ({})) }; };
  let r = await call("/api/mcp/token");
  ok("token unauth 401", r.res.status === 401);
  r = await call("/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "a@t.in", password: "Admin@12345" }) });
  const cookie = r.res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { "Content-Type": "application/json", cookie, "x-csrf-token": r.data.csrfToken };
  r = await call("/api/mcp/token", { headers: H });
  ok("no token initially", r.res.status === 200 && r.data.token === null);
  r = await call("/api/mcp/token", { method: "POST", headers: H, body: JSON.stringify({ companyId: co.id }) });
  ok("generate 201 nxr_mcp_", r.res.status === 201 && r.data.token.startsWith("nxr_mcp_"));
  const raw1 = r.data.token;
  ok("masked last4", r.data.masked.endsWith(raw1.slice(-4)) && !r.data.masked.includes(raw1.slice(8, 20)));
  ok("hash only stored", store.masters[0].data.hash.length === 64 && !JSON.stringify(store.masters).includes(raw1));
  r = await call("/api/mcp/token", { headers: H });
  ok("status masked no raw", r.data.token.masked.startsWith("nxr_mcp_") && !JSON.stringify(r.data).includes(raw1));
  const verify = (token, secret = "svc-secret") => call("/internal/mcp/token/verify",
    { method: "POST", headers: { "Content-Type": "application/json", "x-mcp-service-secret": secret },
      body: JSON.stringify({ token }) });
  r = await verify(raw1);
  ok("internal verify ok + company", r.res.status === 200 && r.data.userId === admin.id && r.data.companyId === co.id);
  ok("lastUsed set", !!store.masters[0].data.lastUsedAt);
  r = await verify(raw1, "wrong");
  ok("verify wrong service secret 401", r.res.status === 401);
  r = await call("/api/mcp/token", { method: "POST", headers: H, body: JSON.stringify({ companyId: co.id }) });
  const raw2 = r.data.token;
  ok("rotate new token", raw2 !== raw1);
  r = await verify(raw1); ok("old token dead after rotate", r.res.status === 401);
  r = await verify(raw2); ok("new token verifies", r.res.status === 200);
  store.audit(admin, "mcp.call", "mcp", "get_trial_balance", null, { status: 200, durationMs: 42 });
  r = await call("/api/mcp/activity", { headers: H });
  ok("activity last calls", r.res.status === 200 && r.data.rows[0].tool === "get_trial_balance" && r.data.rows[0].status === 200);
  r = await call("/api/mcp/token/revoke", { method: "POST", headers: H, body: "{}" });
  ok("revoke ok", r.res.status === 200 && r.data.token === null);
  r = await verify(raw2); ok("revoked token dead", r.res.status === 401);
  ok("audit token events", store.auditLog.some((a) => a.action === "mcp.token.generate")
    && store.auditLog.some((a) => a.action === "mcp.token.rotate")
    && store.auditLog.some((a) => a.action === "mcp.token.revoke"));
  app.close();
  console.log(`MCP token tests: ${pass} passed, 0 failed`);
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
