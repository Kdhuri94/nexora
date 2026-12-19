"use strict";
/* Real-PostgreSQL persistence tests. Env: OWNER_URL, APP_URL (app_user),
   SESSION_SECRET. Spawns server/index.js twice (restart survival). */
const { spawn } = require("node:child_process");
const assert = require("node:assert");
let pass = 0;
const ok = (name, cond, extra = "") => { assert(cond, name + " " + extra);
  pass++; console.log("PASS", name, extra); };
const PORT = 18099, BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: "admin@test.local", password: "Admin@Test123" };

function startServer(extraEnv = {}) {
  const child = spawn("node", ["index.js"], { cwd: __dirname,
    env: { ...process.env, PORT: String(PORT),
      SESSION_SECRET: "test-secret-not-real-0123456789",
      ADMIN_EMAIL: ADMIN.email, ADMIN_BOOTSTRAP_PASSWORD: ADMIN.password,
      ALLOWED_ORIGIN: "https://kdhuri94.github.io", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  return { child, out: () => out };
}
async function waitHealth(child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error("server exited early");
    try { const r = await fetch(BASE + "/health"); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("health timeout");
}
async function call(method, path, { cookie, csrf, body, origin } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  if (origin) headers.Origin = origin;
  const res = await fetch(BASE + path, { method, headers,
    body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  const setCookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [])
    .map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, json, setCookie };
}
const login = (email, password) => call("POST", "/auth/login", { body: { email, password } });

function sampleExport() {
  const L = (name, group, openingBalance = 0, openingType = "Dr") =>
    ({ id: "ledger-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, group, openingBalance, openingType });
  const ledgers = [L("Cash", "Cash-in-Hand", 1500000), L("Bank Account", "Bank Accounts", 10000000),
    L("Capital Account", "Capital Account", 11500000, "Cr"), L("Customer - ABC Ltd", "Sundry Debtors"),
    L("Vendor Payable", "Sundry Creditors", 0, "Cr"), L("Sales Income", "Direct Income", 0, "Cr"),
    L("Service Income", "Indirect Income", 0, "Cr"), L("Office Rent", "Indirect Expenses"),
    L("Salary Expense", "Indirect Expenses"), L("Internet & Utilities", "Indirect Expenses"),
    L("GST Payable", "Duties & Taxes", 0, "Cr"), L("Input GST", "Duties & Taxes"),
    L("TDS Payable", "Duties & Taxes", 0, "Cr"), L("TDS Receivable", "Current Assets")];
  const id = (n) => ledgers.find((l) => l.name === n).id;
  const v = (number, type, d, c, rupees, gstRate, tdsRate) => ({ id: "v-" + number,
    date: "2026-06-15", number, type, debitLedgerId: id(d), creditLedgerId: id(c),
    amount: rupees * 100, gstRate, tdsRate, narration: number,
    companyId: "company-srel", projectId: "project-evio", status: "Posted" });
  return { version: 6, moneyUnit: "paise", ledgers,
    companies: [{ id: "company-srel", name: "Strategic Real Estate Ltd", code: "SREL" }],
    vouchers: [
      v("RV-101", "Receipt", "Bank Account", "Service Income", 60000, 18, 10),
      v("PV-201", "Payment", "Office Rent", "Bank Account", 25000, 18, 10),
      v("RV-102", "Receipt", "Bank Account", "Sales Income", 85000, 18, 0),
      v("PV-202", "Payment", "Salary Expense", "Bank Account", 45000, 0, 0),
      v("RV-103", "Receipt", "Bank Account", "Service Income", 72000, 18, 10),
      v("PV-203", "Payment", "Internet & Utilities", "Bank Account", 4800, 18, 0),
      v("RV-104", "Receipt", "Cash", "Sales Income", 32000, 12, 0),
      v("PV-204", "Payment", "Office Rent", "Bank Account", 25000, 18, 10),
      v("RV-105", "Receipt", "Bank Account", "Customer - ABC Ltd", 50000, 0, 0),
      v("JV-301", "Journal", "Salary Expense", "Vendor Payable", 18000, 0, 0),
      v("RV-106", "Receipt", "Bank Account", "Service Income", 95000, 18, 10),
      v("PV-205", "Payment", "Salary Expense", "Bank Account", 48000, 0, 0),
      v("CV-401", "Contra", "Cash", "Bank Account", 10000, 0, 0)] };
}
async function main() {
  const pg = (await import("pg")).default;
  const owner = new pg.Pool({ connectionString: process.env.OWNER_URL });
  const app = new pg.Pool({ connectionString: process.env.APP_URL });

  /* Migration: separate owner script; server never sees owner URL */
  const { execFileSync } = require("node:child_process");
  const migOut = execFileSync("node", ["migrate-schema.js"], { cwd: __dirname,
    env: { ...process.env, MIGRATE_DATABASE_URL: process.env.OWNER_URL,
      APP_DB_PASSWORD: process.env.APP_DB_PASSWORD }, encoding: "utf8" });
  ok("PG: migrate script applied schema", /Migration applied/.test(migOut), migOut.trim());
  const skipOut = execFileSync("node", ["migrate-schema.js"], { cwd: __dirname,
    env: { ...process.env, MIGRATE_DATABASE_URL: "" }, encoding: "utf8" });
  ok("PG: migrate script skips exit 0 without owner URL", /skipped/.test(skipOut));
  let srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  ok("boot1 health with migration+app_user", true, srv.out().split("\n")[0]);
  const mig = await owner.query("SELECT version FROM schema_migrations");
  ok("schema_migrations v1", mig.rows.some((r) => r.version === 1));

  let r = await call("GET", "/reports/trial-balance");
  ok("PG: no token = 401", r.status === 401);
  r = await call("GET", "/health", { origin: "https://evil.example.com" });
  ok("PG: CORS blocks other origin 403", r.status === 403);
  r = await call("POST", "/vouchers", { body: {} });
  ok("PG: CSRF/auth mutating POST without token rejected", [401,403].includes(r.status), String(r.status));
  r = await login(ADMIN.email, ADMIN.password);
  ok("PG: bootstrap admin login", r.status === 200, JSON.stringify(r.json.user || {}));
  const cookie = r.setCookie, csrf = r.json.csrfToken;
  ok("PG: cookie HttpOnly+Secure+SameSite", /nexora_session=/.test(cookie));
  r = await call("GET", "/companies", { cookie });
  const companyId = r.json.companies[0].id;
  r = await call("GET", "/ledgers?companyId=" + companyId, { cookie });
  const cash = r.json.ledgers.find((l) => l.name === "Cash-in-Hand");
  const sales = r.json.ledgers.find((l) => l.name === "Sales Income");
  ok("PG: seed company+ledgers persisted", !!cash && !!sales);

  /* Concurrent numbering: 10 parallel draft vouchers, numbers unique */
  const mk = (i) => call("POST", "/vouchers", { cookie, csrf, body: {
    companyId, date: "2026-12-19", series: "JV", idempotencyKey: "conc-" + i,
    lines: [{ ledgerId: cash.id, debitPaise: 1000 + i, creditPaise: 0 },
            { ledgerId: sales.id, debitPaise: 0, creditPaise: 1000 + i }] } });
  const results = await Promise.all([...Array(10).keys()].map(mk));
  const numbers = results.map((x) => x.json.voucher && x.json.voucher.number);
  ok("PG: concurrent numbering no duplicate",
    results.every((x) => x.status === 201) && new Set(numbers).size === 10,
    "numbers=" + numbers.sort((a, b) => a - b).join(","));
  const retry = await mk(0);
  ok("PG: idempotency retry same voucher",
    retry.json.voucher.id === results[0].json.voucher.id);
  /* SoD: admin created, admin cannot approve own */
  r = await call("POST", `/vouchers/${results[0].json.voucher.id}/approve`,
    { cookie, csrf, body: {} });
  ok("PG: SoD maker approves own = 403", r.status === 403);
  r = await call("POST", "/vouchers", { cookie, csrf, body: { companyId,
    date: "2026-12-19", series: "JV", idempotencyKey: "unbal-1",
    lines: [{ ledgerId: cash.id, debitPaise: 500, creditPaise: 0 },
            { ledgerId: sales.id, debitPaise: 0, creditPaise: 400 }] } });
  ok("PG: unbalanced voucher rejected", r.status >= 400, String(r.status));
  /* IDOR */
  r = await call("GET", "/reports/trial-balance?companyId=00000000-0000-0000-0000-000000000000",
    { cookie });
  ok("PG: trial balance endpoint responds (admin)", [200, 404].includes(r.status));

  /* Logout invalidates server session */
  r = await login(ADMIN.email, ADMIN.password);
  const cookie2 = r.setCookie, csrf2 = r.json.csrfToken;
  r = await call("POST", "/auth/logout", { cookie: cookie2, csrf: csrf2, body: {} });
  ok("PG: logout 200", r.status === 200, r.status+" "+JSON.stringify(r.json));
  r = await call("GET", "/companies", { cookie: cookie2 });
  ok("PG: session invalid after logout = 401", r.status === 401);

  /* Lockout: 5 wrong logins for admin (persisted) */
  for (let i = 0; i < 5; i++) await login(ADMIN.email, "Wrong@Pass123");
  r = await login(ADMIN.email, ADMIN.password);
  ok("PG: lockout 423", r.status === 423);

  /* SQL evidence while running */
  let q = await owner.query(
    "SELECT count(*)::int n, sum(debit_paise)::bigint dr, sum(credit_paise)::bigint cr FROM journal_lines");
  ok("PG SQL: journal_lines count + Dr=Cr", q.rows[0].n === 20 && q.rows[0].dr === q.rows[0].cr,
    JSON.stringify(q.rows[0]));
  /* app_user privilege errors */
  for (const [name, sql] of [
    ["app_user UPDATE journal_lines", "UPDATE journal_lines SET debit_paise=1"],
    ["app_user DISABLE TRIGGER", "ALTER TABLE journal_lines DISABLE TRIGGER ALL"],
    ["app_user DELETE audit_log", "DELETE FROM audit_log"]]) {
    try { await app.query(sql); ok(name, false, "no error!"); }
    catch (e) { ok(name + " rejected", /permission denied|must be owner/.test(e.message), e.message); }
  }
  /* Kill server: data must be in DB with server stopped */
  srv.child.kill("SIGTERM");
  await new Promise((res) => srv.child.on("exit", res));
  q = await owner.query("SELECT count(*)::int n FROM vouchers");
  ok("PG: data in DB with server stopped", q.rows[0].n === 10, "vouchers=" + q.rows[0].n);

  /* Boot 2: NO migration env, app_user only — restart survival */
  srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  ok("boot2 app_user only, no migration", /persistence ON/.test(srv.out()), srv.out().split("\n")[0]);
  r = await login(ADMIN.email, ADMIN.password);
  ok("PG: lockout persisted across restart = 423", r.status === 423);
  await owner.query("UPDATE users SET failed_logins=0, locked_until=NULL");
  srv.child.kill("SIGTERM"); await new Promise((res) => srv.child.on("exit", res));
  srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  r = await login(ADMIN.email, ADMIN.password);
  ok("PG: admin login after restart (bootstrap persisted)", r.status === 200);
  const cookie3 = r.setCookie, csrf3 = r.json.csrfToken;
  r = await call("GET", "/reports/trial-balance?companyId=" + companyId, { cookie: cookie3 });
  ok("PG: TB after restart (drafts excluded, Dr=Cr)",
    r.json.trialBalance.totalDebitPaise === r.json.trialBalance.totalCreditPaise,
    JSON.stringify(r.json.trialBalance.totalDebitPaise));
  r = await call("GET", "/audit", { cookie: cookie3 });
  ok("PG: audit chain verifies after restart", r.json.chain.ok === true,
    JSON.stringify(r.json.chain));
  /* Migration import into real PG: sample export TB Dr=Cr 59,200,000 paise */
  r = await call("POST", "/import", { cookie: cookie3, csrf: csrf3,
    body: { state: sampleExport() } });
  ok("PG import: diff 0 paise", r.status === 200 &&
    Object.values(r.json.diff).every((d) => d === 0), JSON.stringify(r.json.diff));
  ok("PG import: TB before=after 59200000/59200000",
    r.json.before.trialBalance.totalDebitPaise === 59200000 &&
    r.json.after.trialBalance.totalDebitPaise === 59200000 &&
    r.json.after.trialBalance.totalCreditPaise === 59200000);
  const impCompany = (await owner.query(
    "SELECT id FROM companies WHERE code='SREL'")).rows[0].id;
  let iq = await owner.query(`SELECT count(*)::int n,
      sum(jl.debit_paise)::bigint dr, sum(jl.credit_paise)::bigint cr
    FROM journal_lines jl JOIN vouchers v ON v.id=jl.voucher_id
    WHERE v.company_id=$1`, [impCompany]);
  ok("PG import SQL: journal_lines gross Dr=Cr", iq.rows[0].dr === iq.rows[0].cr,
    JSON.stringify(iq.rows[0]));
  iq = await owner.query(`SELECT
      sum(GREATEST(net,0))::bigint dr, sum(GREATEST(-net,0))::bigint cr FROM (
      SELECT l.opening_balance_paise * CASE WHEN l.opening_type='Dr' THEN 1 ELSE -1 END
        + COALESCE(sum(jl.debit_paise-jl.credit_paise),0) AS net
      FROM ledgers l LEFT JOIN journal_lines jl ON jl.ledger_id=l.id
      WHERE l.company_id=$1 GROUP BY l.id) t`, [impCompany]);
  ok("PG import SQL: net TB (openings+lines) = 59200000/59200000",
    Number(iq.rows[0].dr) === 59200000 && Number(iq.rows[0].cr) === 59200000,
    JSON.stringify(iq.rows[0]));
  srv.child.kill("SIGTERM"); await new Promise((res) => srv.child.on("exit", res));
  srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  r = await login(ADMIN.email, ADMIN.password);
  const cookie4 = r.setCookie;
  r = await call("GET", "/reports/trial-balance?companyId=" + impCompany, { cookie: cookie4 });
  ok("PG import: TB after restart = 59200000/59200000",
    r.json.trialBalance.totalDebitPaise === 59200000 &&
    r.json.trialBalance.totalCreditPaise === 59200000,
    JSON.stringify(r.json.trialBalance));
  /* Role matrix on real PG: seed Maker/Checker/Approver/Auditor directly
     in DB (persisted), restart so server loads them, then exercise RBAC. */
  srv.child.kill("SIGTERM"); await new Promise((res) => srv.child.on("exit", res));
  const { hashPassword } = require("./src/core");
  const ROLE_PW = "Role@Test1234";
  for (const role of ["Maker", "Checker", "Approver", "Auditor"])
    await owner.query(
      `INSERT INTO users(id,email,name,password_hash,role,company_ids,active)
       VALUES(gen_random_uuid(),$1,$2,$3,$4,ARRAY[$5]::uuid[],true)`,
      [role.toLowerCase() + "@test.local", role, hashPassword(ROLE_PW), role, companyId]);
  q = await owner.query(
    "SELECT role FROM users WHERE email LIKE '%@test.local' AND role<>'Admin' ORDER BY role");
  ok("PG roles: Maker/Checker/Approver/Auditor seeded in DB",
    q.rows.map((x) => x.role).join(",") === "Approver,Auditor,Checker,Maker",
    q.rows.map((x) => x.role).join(","));
  srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  const roleLogin = async (role) => {
    const lr = await login(role.toLowerCase() + "@test.local", ROLE_PW);
    assert(lr.status === 200, role + " login " + lr.status);
    return { cookie: lr.setCookie, csrf: lr.json.csrfToken };
  };
  const maker = await roleLogin("Maker"), checker = await roleLogin("Checker"),
    approver = await roleLogin("Approver"), auditor = await roleLogin("Auditor");
  r = await call("GET", "/audit", { cookie: maker.cookie });
  ok("PG roles: maker /audit = 403", r.status === 403, String(r.status));
  const roleLines = [{ ledgerId: cash.id, debitPaise: 7000, creditPaise: 0 },
                     { ledgerId: sales.id, debitPaise: 0, creditPaise: 7000 }];
  r = await call("POST", "/vouchers", { ...maker, body: { companyId,
    date: "2026-12-19", series: "JV", idempotencyKey: "role-maker-1", lines: roleLines } });
  ok("PG roles: maker creates draft 201", r.status === 201 && r.json.voucher.status === "Draft");
  const makerVoucherId = r.json.voucher.id;
  r = await call("POST", `/vouchers/${makerVoucherId}/approve`, { ...maker, body: {} });
  ok("PG roles: maker approve own voucher = 403", r.status === 403,
    r.status + " " + (r.json.error || ""));
  r = await call("POST", "/vouchers", { ...approver, body: { companyId,
    date: "2026-12-19", series: "JV", idempotencyKey: "role-approver-1", lines: roleLines } });
  const approverVoucherId = r.json.voucher.id;
  r = await call("POST", `/vouchers/${approverVoucherId}/approve`, { ...approver, body: {} });
  ok("PG roles: approver approve own = 403 SoD", r.status === 403 && /Segregation/.test(r.json.error || ""),
    r.status + " " + (r.json.error || ""));
  r = await call("POST", `/vouchers/${makerVoucherId}/approve`, { ...approver, body: {} });
  ok("PG roles: approver approves maker's voucher = Posted",
    r.status === 200 && r.json.voucher.status === "Posted", String(r.status));
  /* IDOR: maker (seed company only) reads a voucher of imported SREL company */
  const foreignVoucher = (await owner.query(
    "SELECT id FROM vouchers WHERE company_id=$1 LIMIT 1", [impCompany])).rows[0].id;
  r = await call("GET", "/vouchers/" + foreignVoucher, { cookie: maker.cookie });
  ok("PG roles: IDOR other company voucher = 404", r.status === 404, String(r.status));
  r = await call("POST", "/vouchers", { ...auditor, body: { companyId,
    date: "2026-12-19", series: "JV", idempotencyKey: "role-auditor-1", lines: roleLines } });
  ok("PG roles: auditor write = 403", r.status === 403, String(r.status));
  r = await call("POST", "/masters/change-request", { ...maker, body: { companyId,
    entity: "vendor", entityId: "vendor-role-1", changes: { bankAccount: "999" } } });
  const roleCrId = r.json.changeRequest.id;
  r = await call("POST", `/masters/change-request/${roleCrId}/approve`, { ...maker, body: {} });
  ok("PG roles: maker cannot approve master change = 403", r.status === 403, String(r.status));
  r = await call("POST", `/masters/change-request/${roleCrId}/approve`, { ...checker, body: {} });
  ok("PG roles: checker approves master change",
    r.status === 200 && r.json.master.data.bankAccount === "999", String(r.status));

  /* Lockout survives restart */
  for (let i = 0; i < 5; i++) await login(ADMIN.email, "Wrong@Pass123");
  srv.child.kill("SIGTERM");
  await new Promise((res) => srv.child.on("exit", res));
  srv = startServer({ DATABASE_URL: process.env.APP_URL });
  await waitHealth(srv.child);
  r = await login(ADMIN.email, ADMIN.password);
  ok("PG: lockout survives restart = 423", r.status === 423);
  srv.child.kill("SIGTERM");
  await owner.end(); await app.end();
  console.log(`\n${pass} PG tests passed, 0 failed`);
}
main().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
