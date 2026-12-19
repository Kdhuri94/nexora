"use strict";
/* 1-lakh voucher performance test on throwaway PostgreSQL 16.
   Seeds 100,000 vouchers / 200,000 journal lines by bulk SQL insert,
   then times fetchDataset + each report (the per-endpoint cost). */
process.env.JWT_SECRET = "test-secret";
const fs = require("node:fs");
const { execFileSync, spawnSync } = require("node:child_process");
const persist = require("./src/persist");
const R = require("./src/reports");
const PGBIN = "/usr/lib/postgresql/16/bin";
const N = Number(process.env.PERF_VOUCHERS || 100000);

function startCluster() {
  const dir = fs.mkdtempSync("/tmp/nexora-perf-pg-");
  const port = 55840 + Math.floor(Math.random() * 400);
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
const ms = (t) => Math.round(Number(process.hrtime.bigint() - t) / 1e6);

async function main() {
  const cluster = process.env.OWNER_URL ? null : startCluster();
  const ownerUrl = process.env.OWNER_URL
    || `postgresql://owner@127.0.0.1:${cluster.port}/postgres`;
  const pg = (await import("pg")).default;
  const owner = new pg.Pool({ connectionString: ownerUrl });
  try {
    await persist.ensureSchema(owner);
    await persist.ensureAppRole(owner, "AppUser@Test123");
    const app = new pg.Pool({ connectionString:
      ownerUrl.replace("://owner@", "://app_user:AppUser@Test123@") });
    const co = (await owner.query(
      "INSERT INTO companies(code,name) VALUES('PERF','Perf Co') RETURNING id")).rows[0].id;
    const led = {};
    for (const [key, name, group, root, opening, type] of [
      ["bank", "HDFC Bank", "Bank Accounts", "Assets", 100000000, "Dr"],
      ["cash", "Cash-in-Hand", "Cash-in-Hand", "Assets", 0, "Dr"],
      ["capital", "Capital Account", "Capital Account", "Equity", 100000000, "Cr"],
      ["debtor", "Customer - ABC Ltd", "Sundry Debtors", "Assets", 0, "Dr"],
      ["creditor", "Vendor - XYZ", "Sundry Creditors", "Liabilities", 0, "Cr"],
      ["sales", "Sales Income", "Direct Income", "Income", 0, "Cr"],
      ["salary", "Salary Expense", "Indirect Expenses", "Expenses", 0, "Dr"],
      ["material", "Material Purchase", "Direct Expenses", "Expenses", 0, "Dr"],
    ]) led[key] = (await owner.query(
      `INSERT INTO ledgers(company_id,name,group_name,root,opening_balance_paise,opening_type)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [co, name, group, root, opening, type])).rows[0].id;

    let t = process.hrtime.bigint();
    await owner.query(`
      INSERT INTO vouchers(id, company_id, series, number, fy, voucher_date, type, status, source)
      SELECT gen_random_uuid(), $1, 'JV', g, '2026-27',
             DATE '2026-04-01' + (g % 365), 'Journal', 'Posted', 'perf-seed'
        FROM generate_series(1, $2) g`, [co, N]);
    /* alternate 4 patterns: sale, receipt, purchase, salary */
    await owner.query(`
      WITH v AS (SELECT id, number FROM vouchers WHERE company_id = $1)
      INSERT INTO journal_lines(voucher_id, ledger_id, debit_paise, credit_paise)
      SELECT id, CASE number % 4 WHEN 0 THEN $2::uuid WHEN 1 THEN $3::uuid
                                  WHEN 2 THEN $4::uuid ELSE $5::uuid END,
             100000 + (number % 1000) * 100, 0 FROM v
      UNION ALL
      SELECT id, CASE number % 4 WHEN 0 THEN $6::uuid WHEN 1 THEN $2::uuid
                                  WHEN 2 THEN $7::uuid ELSE $3::uuid END,
             0, 100000 + (number % 1000) * 100 FROM v`,
      [co, led.debtor, led.bank, led.material, led.salary, led.sales, led.creditor]);
    console.log(`EVIDENCE seed ${N} vouchers bulk insert ms=${ms(t)}`);
    const counts = (await owner.query(
      `SELECT (SELECT count(*) FROM vouchers WHERE company_id=$1) v,
              (SELECT count(*) FROM journal_lines jl JOIN vouchers vv ON vv.id=jl.voucher_id
                WHERE vv.company_id=$1) l`, [co])).rows[0];
    console.log(`EVIDENCE rows vouchers=${counts.v} journal_lines=${counts.l}`);

    const f = R.parseFilters({ fy: "2026-27" });
    const results = {};
    for (const [name, fn] of [["trial-balance", R.trialBalance],
        ["profit-loss", R.profitLoss], ["balance-sheet", R.balanceSheet],
        ["cash-flow", R.cashFlow]]) {
      t = process.hrtime.bigint();
      const ds = await R.fetchDataset(app, co);
      const fetchMs = ms(t);
      const out = fn(ds, f);
      results[name] = { fetchMs, totalMs: ms(t), out };
      console.log(`PERF ${name}: fetchDataset=${fetchMs}ms total=${results[name].totalMs}ms`);
    }
    t = process.hrtime.bigint();
    const ds = await R.fetchDataset(app, co);
    const ledgerOut = R.REPORTS.ledger(ds,
      R.parseFilters({ fy: "2026-27", ledgerId: led.bank, page: "1", pageSize: "100" }));
    console.log(`PERF ledger(bank,page100): total=${ms(t)}ms entries=${ledgerOut.entries.length} totalEntries=${ledgerOut.pagination.total}`);
    const tb = results["trial-balance"].out;
    console.log(`EVIDENCE TB Dr/Cr=${tb.totals.totalDebitPaise}/${tb.totals.totalCreditPaise} balanced=${tb.check.balanced}`);
    console.log(`EVIDENCE BS balanced=${results["balance-sheet"].out.check.balanced} CF reconciles=${results["cash-flow"].out.check.reconciles} unclassified=${results["cash-flow"].out.totals.unclassifiedPaise}`);
    if (!tb.check.balanced) throw new Error("TB not balanced at 1 lakh vouchers");
    await app.end(); await owner.end();
    console.log("PERF DONE (no pass/fail threshold asserted; timings above)");
  } finally { if (cluster) cluster.stop(); }
}
main().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
