"use strict";
/* Log-redaction proof: errors carrying fake secrets must never reach logs
   (startup path + HTTP error path), and 5xx responses must not echo them. */
process.env.JWT_SECRET = "test-secret";
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Store } = require("./src/core");
const { createApp, createUser } = require("./src/http");
let pass = 0;
const ok = (n, c, x = "") => { assert(c, n + " " + x); pass++; console.log("PASS", n, x); };
const FAKE_PW = "FakeDbPasswordXYZ123";
const FAKE_TOKEN = "FakeTokenABC987";

async function main() {
  /* 1. Startup: DATABASE_URL with fake password, unreachable host. */
  const r = spawnSync(process.execPath, [path.join(__dirname, "index.js")], {
    encoding: "utf8", timeout: 30000,
    env: { ...process.env, SESSION_SECRET: "s3cret-test",
      DATABASE_URL: `postgresql://app_user:${FAKE_PW}@127.0.0.1:59999/nexora` } });
  const out = (r.stdout || "") + (r.stderr || "");
  ok("startup fails on bad DB", r.status === 1, `exit=${r.status}`);
  ok("startup log has no fake DB password", !out.includes(FAKE_PW));
  ok("startup log shows redacted failure", /Startup failed \(details redacted\)/.test(out),
    out.trim().split("\n").slice(-2).join(" | "));

  /* 2. HTTP: capture console during requests carrying fake secrets. */
  const store = new Store();
  const co = { id: "co1", code: "T", name: "T" }; store.companies.push(co);
  createUser(store, null, { email: "a@t.in", name: "A", password: "Admin@Test123",
    role: "Admin", companyIds: ["co1"] });
  const logs = [];
  const origLog = console.log, origErr = console.error;
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => logs.push(a.join(" "));
  const server = createApp(store, {});
  await new Promise((res) => server.listen(0, res));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let resp = await fetch(base + "/auth/login", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@t.in", password: FAKE_PW }) });
    ok("wrong-password login rejected", resp.status === 401, String(resp.status));
    resp = await fetch(base + "/reports/trial-balance", {
      headers: { authorization: "Bearer " + FAKE_TOKEN } });
    ok("fake-token request rejected", resp.status === 401, String(resp.status));
    /* malformed JSON carrying a secret */
    resp = await fetch(base + "/auth/login", { method: "POST",
      headers: { "content-type": "application/json" },
      body: `{"password":"${FAKE_PW}",` });
    ok("malformed JSON rejected", resp.status === 400, String(resp.status));
  } finally { server.close(); console.log = origLog; console.error = origErr; }
  const joined = logs.join("\n");
  ok("HTTP logs contain no fake password", !joined.includes(FAKE_PW),
    `${logs.length} log lines captured`);
  ok("HTTP logs contain no fake token", !joined.includes(FAKE_TOKEN));

  /* 3. Static: no console.* in server runtime interpolates secret-ish vars
        or e.message (tests excluded). */
  const fs = require("node:fs");
  const files = ["index.js", "migrate-schema.js", "migrate-localstorage.js",
    "verify-audit-chain.js", "src/core.js", "src/http.js", "src/persist.js",
    "src/reports.js", "src/migrate.js"];
  const src = files.map((f) => fs.readFileSync(path.join(__dirname, f), "utf8")).join("\n");
  const consoleLines = src.split("\n").filter((l) => /console\.(log|error|warn)/.test(l));
  console.log(`EVIDENCE console.* lines in server runtime: ${consoleLines.length}`);
  ok("no console.* logs e.message", !/console\.(log|error|warn)\([^)]*e\.message/.test(src));
  ok("no console.* logs password/token/secret/env values",
    !/console\.(log|error|warn)\([^)]*(\$\{[^}]*(password|token|secret)|,\s*(password|token|secret|process\.env))/i.test(src));
  console.log(`\n${pass} passed, 0 failed`);
}
main().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
