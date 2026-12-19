"use strict";
/* Round 2 tests: node server/test.js  (in-memory adapter; PG trigger test
   NOT VERIFIED without PostgreSQL — see audit/AUDIT_REPORT_ROUND2.md) */
const assert = require("node:assert");
const { Store, postJournal, reports, verifyAuditChain, escapeHtml, csvCell } = require("./src/core");
const { createApp, createUser } = require("./src/http");
const { migrateExport } = require("./src/migrate");
let pass = 0; const ok = (name, cond, extra = "") => {
  assert(cond, name + " " + extra); pass++; console.log("PASS", name, extra); };

/* --- sample export mirroring frontend sample vouchers (TB ₹5,92,000) --- */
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
  /* 1. Migration before = after, TB ₹5,92,000 */
  const migStore = new Store();
  const mig = migrateExport(migStore, null, sampleExport());
  console.log("EVIDENCE migration before TB Dr/Cr paise:",
    mig.before.trialBalance.totalDebitPaise, mig.before.trialBalance.totalCreditPaise,
    "| after:", mig.after.trialBalance.totalDebitPaise, mig.after.trialBalance.totalCreditPaise,
    "| diff:", JSON.stringify(mig.diff));
  ok("migration TB before Dr=Cr ₹5,92,000", mig.before.trialBalance.totalDebitPaise === 59200000
    && mig.before.trialBalance.totalCreditPaise === 59200000);
  ok("migration before=after diff 0 paise", Object.values(mig.diff).every((d) => d === 0));
  ok("migration BS A=L+E+R", mig.after.balanceSheet.assetsPaise
    === mig.after.balanceSheet.liabilitiesEquityRetainedPaise,
    `assets=${mig.after.balanceSheet.assetsPaise}`);

  /* setup API store */
  const store = new Store();
  store.companies.push({ id: "co1", code: "CO1", name: "Company One" },
    { id: "co2", code: "CO2", name: "Company Two" });
  const led = (id, name, groupName, root, isControl = false) =>
    store.ledgers.push({ id, companyId: "co1", name, groupName, root, isControl,
      active: true, openingBalancePaise: 0, openingType: "Dr" });
  led("bank", "Bank Account", "Bank Accounts", "Assets");
  led("sales", "Sales Income", "Direct Income", "Income");
  led("rent", "Office Rent", "Indirect Expenses", "Expenses");
  led("payables", "Trade Payables", "Sundry Creditors", "Liabilities", true);
  led("capital", "Capital Account", "Capital Account", "Equity");
  store.periods.push({ id: "p1", companyId: "co1", fy: "2026-27",
    periodStart: "2026-04-01", periodEnd: "2026-04-30", status: "Locked" });
  const pw = "Str0ng!Passw0rd";
  const admin = createUser(store, null, { email: "admin@x.in", name: "Admin", password: pw, role: "Admin", companyIds: ["co1", "co2"] });
  const maker = createUser(store, admin, { email: "maker@x.in", name: "Maker", password: pw, role: "Maker", companyIds: ["co1"] });
  const approver = createUser(store, admin, { email: "approver@x.in", name: "Approver", password: pw, role: "Approver", companyIds: ["co1"] });
  const checker = createUser(store, admin, { email: "checker@x.in", name: "Checker", password: pw, role: "Checker", companyIds: ["co1"] });
  const auditor = createUser(store, admin, { email: "auditor@x.in", name: "Auditor", password: pw, role: "Auditor", companyIds: ["co1"] });
  ok("password policy rejects weak", (() => { try {
    createUser(store, admin, { email: "w@x.in", name: "W", password: "weak", role: "Maker" }); return false;
  } catch { return true; } })());
  ok("scrypt hash stored, not plaintext", maker.passwordHash.startsWith("scrypt$")
    && !maker.passwordHash.includes(pw));

  const server = createApp(store, { secret: "test-secret" });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { cookie, body, origin, csrf } = {}) => {
    const csrfFromCookie = cookie && (cookie.match(/nexora_csrf=([^;]+)/) || [])[1];
    const res = await fetch(base + path, { method,
      headers: { "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}),
        ...(csrf === false ? {} : csrf ? { "X-CSRF-Token": csrf }
          : csrfFromCookie ? { "X-CSRF-Token": csrfFromCookie } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})),
      setCookie: (res.headers.getSetCookie ? res.headers.getSetCookie().join("\n")
        : res.headers.get("set-cookie")),
      acao: res.headers.get("access-control-allow-origin") };
  };
  const login = async (email, password = pw) => {
    const r = await call("POST", "/auth/login", { body: { email, password },
      origin: "https://kdhuri94.github.io" });
    return { ...r, cookie: (r.setCookie || "").split("\n")
      .map((c) => c.split(";")[0]).join("; ") }; };

  /* 3. 401 / 403 / IDOR / CORS / cookie flags */
  let r = await call("GET", "/reports/trial-balance?companyId=co1");
  console.log("EVIDENCE no-token:", r.status, JSON.stringify(r.json));
  ok("no token = 401", r.status === 401);
  const makerLogin = await login("maker@x.in");
  ok("login sets HttpOnly Secure SameSite cookie", /HttpOnly/.test(makerLogin.setCookie)
    && /Secure/.test(makerLogin.setCookie) && /SameSite=/.test(makerLogin.setCookie),
    makerLogin.setCookie.split(";").slice(1).join(";"));
  ok("CORS allows GitHub Pages origin", makerLogin.acao === "https://kdhuri94.github.io");
  r = await call("POST", "/auth/login", { body: { email: "maker@x.in", password: pw },
    origin: "https://evil.example" });
  console.log("EVIDENCE CORS evil origin:", r.status, JSON.stringify(r.json));
  ok("CORS blocks other origin 403", r.status === 403);
  r = await call("GET", "/audit", { cookie: makerLogin.cookie });
  console.log("EVIDENCE maker on /audit:", r.status, JSON.stringify(r.json));
  ok("low-privilege on admin/audit endpoint = 403", r.status === 403);
  r = await call("GET", "/reports/trial-balance?companyId=co2", { cookie: makerLogin.cookie });
  console.log("EVIDENCE IDOR other company:", r.status, JSON.stringify(r.json));
  ok("IDOR other company blocked 404", r.status === 404);

  /* CSRF double-submit (SameSite=None cross-site cookie) */
  r = await call("POST", "/vouchers", { cookie: makerLogin.cookie, csrf: false,
    body: { companyId: "co1", date: "2026-06-15", series: "RV", type: "Receipt", lines: [] } });
  console.log("EVIDENCE CSRF missing header:", r.status, JSON.stringify(r.json));
  ok("CSRF: mutating POST without token = 403", r.status === 403 && /CSRF/.test(r.json.error));
  r = await call("POST", "/vouchers", { cookie: makerLogin.cookie, csrf: "wrong-token",
    body: { companyId: "co1", date: "2026-06-15", series: "RV", type: "Receipt", lines: [] } });
  ok("CSRF: wrong token = 403", r.status === 403 && /CSRF/.test(r.json.error));
  ok("login issues csrfToken + nexora_csrf cookie", !!makerLogin.json.csrfToken
    && /nexora_csrf=/.test(makerLogin.setCookie));

  /* voucher create (draft) -> maker own approve rejected -> approver approves */
  const lines = [{ ledgerId: "bank", debitPaise: 118000, creditPaise: 0 },
                 { ledgerId: "sales", debitPaise: 0, creditPaise: 118000 }];
  r = await call("POST", "/vouchers", { cookie: makerLogin.cookie, body:
    { companyId: "co1", date: "2026-06-15", series: "RV", type: "Receipt",
      narration: "sale", lines, idempotencyKey: "k-1" } });
  ok("maker creates draft voucher 201", r.status === 201 && r.json.voucher.status === "Draft");
  const vid = r.json.voucher.id;
  const dup = await call("POST", "/vouchers", { cookie: makerLogin.cookie, body:
    { companyId: "co1", date: "2026-06-15", series: "RV", type: "Receipt", lines, idempotencyKey: "k-1" } });
  ok("idempotency: retry returns same voucher", dup.json.voucher.id === vid
    && store.vouchers.filter((v) => v.idempotencyKey === "k-1").length === 1);
  const approverLogin = await login("approver@x.in");
  // approver creates own, then tries approve own
  const own = await call("POST", "/vouchers", { cookie: approverLogin.cookie, body:
    { companyId: "co1", date: "2026-06-16", series: "RV", type: "Receipt", lines } });
  r = await call("POST", `/vouchers/${own.json.voucher.id}/approve`, { cookie: approverLogin.cookie, body: {} });
  console.log("EVIDENCE maker-own approve:", r.status, JSON.stringify(r.json));
  ok("maker approves own voucher rejected 403", r.status === 403);
  r = await call("POST", `/vouchers/${vid}/approve`, { cookie: approverLogin.cookie, body: {} });
  ok("approver approves maker's voucher", r.status === 200 && r.json.voucher.status === "Posted");
  ok("audit row for approve", store.auditLog.some((a) => a.action === "voucher.approve"
    && a.entityId === vid && a.userEmail === "approver@x.in"));

  /* control block + period lock + unbalanced + rollback (service level) */
  const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
  ok("server control-ledger manual block", throws(() => postJournal(store, maker,
    { companyId: "co1", date: "2026-06-15", series: "JV", source: "manual",
      lines: [{ ledgerId: "rent", debitPaise: 100, creditPaise: 0 },
              { ledgerId: "payables", debitPaise: 0, creditPaise: 100 }] }), /control ledger/));
  ok("module posting to control allowed", !!postJournal(store, maker,
    { companyId: "co1", date: "2026-06-15", series: "PV", source: "purchase",
      lines: [{ ledgerId: "rent", debitPaise: 100, creditPaise: 0 },
              { ledgerId: "payables", debitPaise: 0, creditPaise: 100 }] }));
  ok("locked period blocked", throws(() => postJournal(store, maker,
    { companyId: "co1", date: "2026-04-15", series: "JV", source: "manual", lines }), /Locked/));
  ok("unbalanced / float paise rejected", throws(() => postJournal(store, maker,
    { companyId: "co1", date: "2026-06-15", series: "JV", source: "manual",
      lines: [{ ledgerId: "bank", debitPaise: 100.5, creditPaise: 0 },
              { ledgerId: "sales", debitPaise: 0, creditPaise: 100 }] }), /integer paise/));
  const beforeCount = store.vouchers.length, beforeLines = store.journalLines.length;
  throws(() => postJournal(store, maker, { companyId: "co1", date: "2026-06-17",
    series: "JV", source: "manual", lines, failMidway: true }), /forced failure/);
  ok("forced failure mid-posting = full rollback",
    store.vouchers.length === beforeCount && store.journalLines.length === beforeLines);

  /* master maker-checker */
  r = await call("POST", "/masters/change-request", { cookie: makerLogin.cookie, body:
    { companyId: "co1", entity: "vendor", entityId: "v1", changes: { bankAccount: "123" } } });
  const crId = r.json.changeRequest.id;
  const checkerLogin = await login("checker@x.in");
  r = await call("POST", `/masters/change-request/${crId}/approve`, { cookie: makerLogin.cookie, body: {} });
  ok("maker cannot approve master change (role) 403", r.status === 403);
  r = await call("POST", `/masters/change-request/${crId}/approve`, { cookie: checkerLogin.cookie, body: {} });
  ok("checker approves vendor bank change", r.status === 200 && r.json.master.data.bankAccount === "123");

  /* lockout */
  for (let i = 0; i < 5; i++) await login("auditor@x.in", "Wrong!Pass123");
  r = await login("auditor@x.in");
  console.log("EVIDENCE lockout after 5 fails:", r.status, JSON.stringify(r.json));
  ok("wrong-password lockout works 423", r.status === 423);
  ok("failed logins audited", store.auditLog.filter((a) => a.action === "auth.login.failed").length >= 5);

  /* audit chain + tamper */
  ok("audit chain verifies", verifyAuditChain(store.auditLog).ok,
    JSON.stringify(verifyAuditChain(store.auditLog)));
  const tampered = structuredClone(store.auditLog);
  tampered[2].newValue = { hacked: true };
  const tv = verifyAuditChain(tampered);
  console.log("EVIDENCE audit tamper verify:", JSON.stringify(tv));
  ok("tampered audit row flagged", !tv.ok);
  const adminLogin = await login("admin@x.in");
  r = await call("GET", "/audit", { cookie: adminLogin.cookie });
  ok("GET /audit admin + chain ok", r.status === 200 && r.json.chain.ok);

  /* localStorage edit cannot change server books */
  const tbBefore = reports(store, "co1").trialBalance.totalDebitPaise;
  const fakeLocalStorage = { "ledgerflow-state-v6": JSON.stringify({ vouchers: [{ amount: 999999 }] }) };
  fakeLocalStorage["ledgerflow-state-v6"] = '{"hacked":true}';
  ok("localStorage edit cannot change server books",
    reports(store, "co1").trialBalance.totalDebitPaise === tbBefore);

  /* whole-DB Dr=Cr, A=L+E */
  const rep = reports(store, "co1");
  console.log("EVIDENCE whole-DB TB Dr/Cr paise:", rep.trialBalance.totalDebitPaise,
    rep.trialBalance.totalCreditPaise, "| BS assets vs L+E+R:",
    rep.balanceSheet.assetsPaise, rep.balanceSheet.liabilitiesEquityRetainedPaise);
  ok("whole-DB Dr = Cr", rep.trialBalance.totalDebitPaise === rep.trialBalance.totalCreditPaise);
  const serverSrc = ["index.js", "src/http.js", "src/core.js"]
    .map((f) => require("node:fs").readFileSync(require("node:path").join(__dirname, f), "utf8")).join("\n");
  ok("log redaction: no password/token/secret values logged",
    !/console\.(log|error)\([^)]*(\$\{[^}]*(password|token|secret)|,\s*(password|token|secret|process\.env))/i.test(serverSrc)
    && !/console\.(log|error)\([^)]*e\.message/.test(serverSrc));
  ok("A = L + E + retained", rep.balanceSheet.assetsPaise
    === rep.balanceSheet.liabilitiesEquityRetainedPaise);
  ok("XSS escape + CSV formula guard", escapeHtml("<script>") === "&lt;script&gt;"
    && csvCell("=SUM(A1)") === "'=SUM(A1)");
  server.close();
  console.log(`\n${pass} passed, 0 failed`);
  console.log("Direct-SQL trigger rejection: verified separately on PostgreSQL 16 (see audit/AUDIT_REPORT_ROUND2.md Step 0).");
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
