"use strict";
/* D1 PG tie-out: report engine (SQL dataset) vs raw SQL recomputation,
   5 date ranges. Self-contained: spawns a throwaway PostgreSQL 16 cluster
   in /tmp (as user `nobody` when run as root), or uses OWNER_URL if set.
   Run: node test-reports-pg.js */
process.env.JWT_SECRET = "test-secret-reports-pg";
const assert = require("node:assert");
const fs = require("node:fs");
const { execFileSync, spawnSync } = require("node:child_process");
const { Store, uid, postJournal, reverseVoucher } = require("./src/core");
const { createApp, createUser } = require("./src/http");
const persist = require("./src/persist");
const R = require("./src/reports");
let pass = 0;
const ok = (name, cond, extra = "") => { assert(cond, name + " " + extra);
  pass++; console.log("PASS", name, extra); };
const P = (r) => Math.round(r * 100);
const PGBIN = "/usr/lib/postgresql/16/bin";

function startCluster() {
  const dir = fs.mkdtempSync("/tmp/nexora-reports-pg-");
  const port = 55440 + Math.floor(Math.random() * 400);
  const asNobody = process.getuid && process.getuid() === 0;
  if (asNobody) execFileSync("chown", ["-R", "nobody:nogroup", dir]);
  const run = (cmd) => {
    const r = asNobody
      ? spawnSync("su", ["nobody", "-s", "/bin/bash", "-c", cmd], { encoding: "utf8" })
      : spawnSync("/bin/bash", ["-c", cmd], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(cmd + "\n" + r.stdout + r.stderr);
    return r.stdout;
  };
  run(`${PGBIN}/initdb -D ${dir}/data -A trust -U owner >/dev/null`);
  run(`${PGBIN}/pg_ctl -D ${dir}/data -o "-k ${dir} -p ${port} -c listen_addresses=127.0.0.1" -l ${dir}/log start`);
  return { dir, port, stop: () => { try {
    run(`${PGBIN}/pg_ctl -D ${dir}/data stop -m immediate`); } catch {}
    fs.rmSync(dir, { recursive: true, force: true }); } };
}

async function main() {
  const cluster = process.env.OWNER_URL ? null : startCluster();
  const ownerUrl = process.env.OWNER_URL
    || `postgresql://owner@127.0.0.1:${cluster.port}/postgres`;
  const pg = (await import("pg")).default;
  const owner = new pg.Pool({ connectionString: ownerUrl });
  try {
    await persist.ensureSchema(owner);
    await persist.ensureAppRole(owner, "AppUser@Test123");
    const appUrl = ownerUrl.replace("://owner@", "://app_user:AppUser@Test123@");
    const app = new pg.Pool({ connectionString: appUrl });

    /* Seed books through the real posting engine, sync to PG. */
    const store = new Store();
    const co = { id: uid(), code: "RPT", name: "Reports Test Co" };
    store.companies.push(co);
    const L = (name, groupName, root, opening = 0, type = "Dr", isControl = false) => {
      const l = { id: uid(), companyId: co.id, name, groupName, root, isControl,
        active: true, openingBalancePaise: opening, openingType: type };
      store.ledgers.push(l); return l; };
    const cash = L("Cash-in-Hand", "Cash-in-Hand", "Assets", P(10000));
    const bank = L("HDFC Bank", "Bank Accounts", "Assets", P(90000));
    L("Capital Account", "Capital Account", "Equity", P(100000), "Cr");
    const debtor = L("Customer - ABC Ltd", "Sundry Debtors", "Assets");
    const creditor = L("Vendor - XYZ", "Sundry Creditors", "Liabilities", 0, "Cr");
    const sales = L("Sales Income", "Direct Income", "Income", 0, "Cr");
    const material = L("Material Purchase", "Direct Expenses", "Expenses");
    const salary = L("Salary Expense", "Indirect Expenses", "Expenses");
    const gstPay = L("GST Payable", "Duties & Taxes", "Liabilities", 0, "Cr", true);
    const inputGst = L("Input GST", "Duties & Taxes", "Liabilities", 0, "Dr", true);
    const equip = L("Plant & Machinery", "Fixed Assets", "Assets");
    const otherInc = L("Other Income", "Indirect Income", "Income", 0, "Cr");
    const interest = L("Interest Expense", "Indirect Expenses", "Expenses");
    const depr = L("Depreciation Expense", "Indirect Expenses", "Expenses");
    const accum = L("Accumulated Depreciation", "Fixed Assets", "Assets", 0, "Cr");
    const taxExp = L("Income Tax Expense", "Indirect Expenses", "Expenses");
    const taxPay = L("Tax Payable", "Duties & Taxes", "Liabilities", 0, "Cr");
    const loan = L("Term Loan", "Secured Loans", "Liabilities", 0, "Cr");
    const admin = createUser(store, null, { email: "admin@rpt.in", name: "A",
      password: "Admin@Test123", role: "Admin", companyIds: [co.id] });
    const dr = (l, r) => ({ ledgerId: l.id, debitPaise: P(r), creditPaise: 0 });
    const cr = (l, r) => ({ ledgerId: l.id, debitPaise: 0, creditPaise: P(r) });
    const post = (date, series, lines) => postJournal(store, admin,
      { companyId: co.id, date, series, source: "system", lines });
    post("2026-04-10", "SAL", [dr(debtor, 118000), cr(sales, 100000), cr(gstPay, 18000)]);
    post("2026-05-05", "REC", [dr(bank, 118000), cr(debtor, 118000)]);
    post("2026-05-10", "PUR", [dr(material, 40000), dr(inputGst, 7200), cr(creditor, 47200)]);
    post("2026-06-15", "JV", [dr(salary, 30000), cr(bank, 30000)]);
    post("2026-07-20", "JV", [dr(equip, 50000), cr(bank, 50000)]);
    const bad = post("2026-08-10", "JV", [dr(salary, 9999), cr(cash, 9999)]);
    reverseVoucher(store, admin, bad.id, "2026-08-11");
    post("2026-09-05", "OTH", [dr(bank, 10000), cr(otherInc, 10000)]);
    post("2026-09-10", "INT", [dr(interest, 2000), cr(bank, 2000)]);
    post("2026-09-15", "DEP", [dr(depr, 5000), cr(accum, 5000)]);
    post("2026-09-20", "TAX", [dr(taxExp, 3000), cr(taxPay, 3000)]);
    post("2026-09-25", "LON", [dr(bank, 40000), cr(loan, 40000)]);
    const approver = createUser(store, null, { email: "approver@rpt.in", name: "Ap",
      password: "Appr@Test123", role: "Approver", companyIds: [co.id] });
    await persist.makeSync(owner, store)();
    ok("PG seed synced", true);

    const ds = await R.fetchDataset(app, co.id, { audit: true });
    ok("PG dataset source is postgresql", ds.source === "postgresql",
      `ledgers=${ds.ledgers.length} lines=${ds.lines.length}`);

    const ranges = [["2026-04-01", "2026-04-30"], ["2026-04-01", "2026-06-30"],
      ["2026-05-01", "2026-07-31"], ["2026-04-01", "2027-03-31"],
      ["2026-08-01", "2026-08-31"]];
    for (const [from, to] of ranges) {
      const f = R.parseFilters({ from, to });
      const tb = R.trialBalance(ds, f);
      const sql = (await owner.query(`
        SELECT sum(GREATEST(net,0))::bigint dr, sum(GREATEST(-net,0))::bigint cr FROM (
          SELECT l.opening_balance_paise * CASE WHEN l.opening_type='Dr' THEN 1 ELSE -1 END
            + COALESCE(sum(CASE WHEN v.voucher_date <= $2
                THEN jl.debit_paise - jl.credit_paise END),0) AS net
          FROM ledgers l
          LEFT JOIN journal_lines jl ON jl.ledger_id = l.id
          LEFT JOIN vouchers v ON v.id = jl.voucher_id AND v.status <> 'Draft'
          WHERE l.company_id = $1 GROUP BY l.id) t`, [co.id, to])).rows[0];
      console.log(`EVIDENCE range ${from}..${to} TB report Dr/Cr=${tb.totals.totalDebitPaise}/${tb.totals.totalCreditPaise} rawSQL Dr/Cr=${sql.dr}/${sql.cr}`);
      ok(`PG tie-out TB ${from}..${to}`,
        tb.totals.totalDebitPaise === Number(sql.dr)
        && tb.totals.totalCreditPaise === Number(sql.cr) && tb.check.balanced);
      const pl = R.profitLoss(ds, f);
      const plSql = (await owner.query(`
        SELECT COALESCE(-sum(jl.debit_paise - jl.credit_paise),0)::bigint net
        FROM journal_lines jl JOIN vouchers v ON v.id = jl.voucher_id
        JOIN ledgers l ON l.id = jl.ledger_id
        WHERE v.company_id = $1 AND v.status <> 'Draft'
          AND l.root IN ('Income','Expenses')
          AND v.voucher_date BETWEEN $2 AND $3`, [co.id, from, to])).rows[0];
      console.log(`EVIDENCE range ${from}..${to} P&L net report=${pl.totals.netProfitPaise} rawSQL=${plSql.net}`);
      ok(`PG tie-out P&L net ${from}..${to}`,
        pl.totals.netProfitPaise === Number(plSql.net));
      const bs = R.balanceSheet(ds, f);
      const cf = R.cashFlow(ds, f);
      const cashSql = (await owner.query(`
        SELECT COALESCE(sum(l.opening_balance_paise
            * CASE WHEN l.opening_type='Dr' THEN 1 ELSE -1 END),0)::bigint
          + COALESCE((SELECT sum(jl.debit_paise - jl.credit_paise)
              FROM journal_lines jl JOIN vouchers v ON v.id = jl.voucher_id
              JOIN ledgers l2 ON l2.id = jl.ledger_id
              WHERE v.company_id = $1 AND v.status <> 'Draft'
                AND l2.group_name IN ('Cash-in-Hand','Bank Accounts')
                AND v.voucher_date <= $2),0)::bigint AS cash
        FROM ledgers l WHERE l.company_id = $1
          AND l.group_name IN ('Cash-in-Hand','Bank Accounts')`, [co.id, to])).rows[0];
      console.log(`EVIDENCE range ${from}..${to} BS A=${bs.totals.assetsPaise} L+E=${bs.totals.liabilitiesEquityPaise} CF closing=${cf.totals.closingCashPaise} rawSQL cash=${cashSql.cash}`);
      ok(`PG tie-out BS A=L+E + CF closing=BS cash=SQL ${from}..${to}`,
        bs.check.balanced && cf.totals.closingCashPaise === bs.totals.cashAndBankPaise
        && cf.totals.closingCashPaise === Number(cashSql.cash) && cf.check.reconciles);
    }

    /* HTTP through app_user pool: source must be postgresql */
    const server = createApp(store, { pool: app });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const loginRes = await fetch(base + "/auth/login", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@rpt.in", password: "Admin@Test123" }) });
    const cookie = (loginRes.headers.getSetCookie() || [])
      .map((c) => c.split(";")[0]).join("; ");
    const res = await fetch(`${base}/api/reports/verify?companyId=${co.id}&fy=2026-27`,
      { headers: { Cookie: cookie } });
    const json = await res.json();
    ok("PG HTTP verify via app_user pool, source=postgresql",
      res.status === 200 && json.source === "postgresql" && json.wholeDb.balanced
      && json.auditChain.ok && json.framework === "AS"
      && json.footerNote.startsWith("Framework: AS. Presentation only;"),
      JSON.stringify(json.wholeDb));

    /* M3 condition 5: KPI parity MCP / REST / independent raw SQL.
       SQL below is written from ledger names/groups/roots directly,
       not by calling report code. FY 2026-27. */
    const restK = await (await fetch(
      `${base}/api/reports/kpis?companyId=${co.id}&fy=2026-27`,
      { headers: { Cookie: cookie } })).json();
    const RK = Object.fromEntries(restK.kpis.map((k) => [k.key, k]));
    const { Client } = require("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js");
    const { StdioClientTransport } = require("../mcp-server/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/stdio.js");
    const path = require("node:path");
    const transport = new StdioClientTransport({ command: process.execPath,
      args: [path.join(__dirname, "..", "mcp-server", "index.js")],
      env: { ...process.env, NEXORA_API_URL: base,
        NEXORA_MCP_USER_EMAIL: "approver@rpt.in",
        NEXORA_MCP_USER_PASSWORD: "Appr@Test123" }, stderr: "pipe" });
    const mcp = new Client({ name: "pg-parity", version: "1.0.0" });
    await mcp.connect(transport);
    const mcpRes = await mcp.callTool({ name: "get_kpis",
      arguments: { companyId: co.id, fy: "2026-27" } });
    const MK = Object.fromEntries(JSON.parse(mcpRes.content[0].text)
      .data.kpis.map((k) => [k.key, k]));
    await mcp.close();
    const sqlOne = async (sql, params = [co.id]) =>
      Number((await owner.query(sql, params)).rows[0].v);
    const flow = (cond) => `SELECT COALESCE(sum(CASE WHEN l.root='Income'
        THEN jl.credit_paise-jl.debit_paise ELSE jl.debit_paise-jl.credit_paise END),0)::bigint v
      FROM journal_lines jl JOIN vouchers v ON v.id=jl.voucher_id
      JOIN ledgers l ON l.id=jl.ledger_id
      WHERE v.company_id=$1 AND v.status<>'Draft'
        AND v.voucher_date BETWEEN '2026-04-01' AND '2027-03-31' AND (${cond})`;
    const bal = (cond, sign) => `SELECT COALESCE(sum(${sign}*(l.opening_balance_paise
        * CASE WHEN l.opening_type='Dr' THEN 1 ELSE -1 END
        + COALESCE((SELECT sum(jl.debit_paise-jl.credit_paise) FROM journal_lines jl
            JOIN vouchers v ON v.id=jl.voucher_id
            WHERE jl.ledger_id=l.id AND v.status<>'Draft'
              AND v.voucher_date<='2027-03-31'),0))),0)::bigint v
      FROM ledgers l WHERE l.company_id=$1 AND (${cond})`;
    const sqlVals = {};
    sqlVals.revenue = await sqlOne(flow("l.name='Sales Income'"));
    sqlVals.otherIncome = await sqlOne(flow("l.group_name='Indirect Income'"));
    sqlVals.financeCosts = await sqlOne(flow("l.name='Interest Expense'"));
    sqlVals.depreciation = await sqlOne(flow("l.name='Depreciation Expense'"));
    sqlVals.taxExpense = await sqlOne(flow("l.name='Income Tax Expense'"));
    /* PBT/PAT independently: income total - expense total */
    const inc = await sqlOne(flow("l.root='Income'"));
    const expNoTax = await sqlOne(flow("l.root='Expenses' AND l.name<>'Income Tax Expense'"));
    sqlVals.pbt = inc - expNoTax;
    sqlVals.pat = sqlVals.pbt - sqlVals.taxExpense;
    sqlVals.ebitda = sqlVals.pbt - sqlVals.otherIncome
      + sqlVals.financeCosts + sqlVals.depreciation;
    sqlVals.ebitda_incl_other_income = sqlVals.pbt
      + sqlVals.financeCosts + sqlVals.depreciation;
    sqlVals.cashAndBank = await sqlOne(bal("l.group_name IN ('Cash-in-Hand','Bank Accounts')", 1));
    sqlVals.receivables = await sqlOne(bal("l.group_name='Sundry Debtors'", 1));
    sqlVals.payables = await sqlOne(bal("l.group_name='Sundry Creditors'", -1));
    sqlVals.debt = await sqlOne(bal("l.group_name IN ('Loans (Liability)','Secured Loans','Unsecured Loans')", -1));
    sqlVals.netDebt = sqlVals.debt - sqlVals.cashAndBank;
    sqlVals.currentAssets = await sqlOne(bal(
      "l.group_name IN ('Cash-in-Hand','Bank Accounts','Sundry Debtors','Current Assets','Inventory','Stock-in-Hand')", 1));
    sqlVals.currentLiabilities = await sqlOne(bal(
      "l.group_name IN ('Sundry Creditors','Current Liabilities','Duties & Taxes')", -1));
    sqlVals.workingCapital = sqlVals.currentAssets - sqlVals.currentLiabilities;
    for (const key of ["revenue", "pbt", "pat", "ebitda", "ebitda_incl_other_income",
        "cashAndBank", "receivables", "payables", "debt", "netDebt", "workingCapital"]) {
      console.log(`EVIDENCE parity ${key} MCP=${MK[key].valuePaise} REST=${RK[key].valuePaise} SQL=${sqlVals[key]}`);
      ok(`PG parity MCP=REST=SQL ${key}`,
        MK[key].valuePaise === RK[key].valuePaise
        && RK[key].valuePaise === sqlVals[key]);
    }
    console.log("EVIDENCE parity components SQL other/finance/depr/tax:",
      sqlVals.otherIncome, sqlVals.financeCosts, sqlVals.depreciation, sqlVals.taxExpense,
      "MCP inputs:", JSON.stringify(MK.ebitda.inputs.otherIncomePaise),
      MK.ebitda.inputs.financeCostsPaise, MK.ebitda.inputs.depreciationPaise,
      MK.ebitda.inputs.components.taxExpense[0].amountPaise);
    ok("PG parity EBITDA components MCP inputs = SQL (TB/DayBook)",
      MK.ebitda.inputs.otherIncomePaise === sqlVals.otherIncome
      && MK.ebitda.inputs.financeCostsPaise === sqlVals.financeCosts
      && MK.ebitda.inputs.depreciationPaise === sqlVals.depreciation
      && MK.ebitda.inputs.components.taxExpense[0].amountPaise === sqlVals.taxExpense);
    console.log("EVIDENCE parity currentRatio MCP/REST/SQL-num/SQL-den:",
      MK.currentRatio.value, RK.currentRatio.value,
      sqlVals.currentAssets, sqlVals.currentLiabilities);
    ok("PG parity current ratio numerator/denominator = SQL",
      MK.currentRatio.inputs.numeratorPaise === sqlVals.currentAssets
      && MK.currentRatio.inputs.denominatorPaise === sqlVals.currentLiabilities
      && MK.currentRatio.value === RK.currentRatio.value);
    server.close();
    await app.end(); await owner.end();
    console.log(`\n${pass} passed, 0 failed`);
  } finally {
    if (cluster) cluster.stop();
  }
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
