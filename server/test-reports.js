"use strict";
/* D1 report engine tests (in-memory Store path; PG tie-out in
   test-reports-pg.js). Run: node test-reports.js */
process.env.JWT_SECRET = "test-secret-reports";
const assert = require("node:assert");
const { Store, uid, postJournal, reverseVoucher } = require("./src/core");
const { createApp, createUser } = require("./src/http");
const R = require("./src/reports");
let pass = 0;
const ok = (name, cond, extra = "") => { assert(cond, name + " " + extra);
  pass++; console.log("PASS", name, extra); };
const P = (rupees) => Math.round(rupees * 100);

function seed() {
  const store = new Store();
  const co = { id: uid(), code: "TST", name: "Test Co" };
  const co2 = { id: uid(), code: "OTH", name: "Other Co" };
  store.companies.push(co, co2);
  const L = (name, groupName, root, opening = 0, type = "Dr", isControl = false) => {
    const l = { id: uid(), companyId: co.id, name, groupName, root, isControl,
      active: true, openingBalancePaise: opening, openingType: type };
    store.ledgers.push(l); return l; };
  const cash = L("Cash-in-Hand", "Cash-in-Hand", "Assets", P(10000));
  const bank = L("HDFC Bank", "Bank Accounts", "Assets", P(90000));
  const capital = L("Capital Account", "Capital Account", "Equity", P(100000), "Cr");
  const debtor = L("Customer - ABC Ltd", "Sundry Debtors", "Assets");
  const creditor = L("Vendor - XYZ", "Sundry Creditors", "Liabilities", 0, "Cr");
  const sales = L("Sales Income", "Direct Income", "Income", 0, "Cr");
  const otherInc = L("Interest Income", "Indirect Income", "Income", 0, "Cr");
  const material = L("Material Purchase", "Direct Expenses", "Expenses");
  const salary = L("Salary Expense", "Indirect Expenses", "Expenses");
  const rent = L("Office Rent", "Indirect Expenses", "Expenses");
  const gstPay = L("GST Payable", "Duties & Taxes", "Liabilities", 0, "Cr", true);
  const inputGst = L("Input GST", "Duties & Taxes", "Liabilities", 0, "Dr", true);
  const tdsPay = L("TDS Payable", "Duties & Taxes", "Liabilities", 0, "Cr", true);
  const equip = L("Plant & Machinery", "Fixed Assets", "Assets");
  const admin = createUser(store, null, { email: "admin@t.in", name: "A",
    password: "Admin@Test123", role: "Admin", companyIds: [co.id] });
  const post = (date, series, lines, source = "system") =>
    postJournal(store, admin, { companyId: co.id, date, series, source, lines });
  const dr = (l, r) => ({ ledgerId: l.id, debitPaise: P(r), creditPaise: 0 });
  const cr = (l, r) => ({ ledgerId: l.id, debitPaise: 0, creditPaise: P(r) });
  post("2026-04-10", "SAL", [dr(debtor, 118000), cr(sales, 100000), cr(gstPay, 18000)]);
  post("2026-05-05", "REC", [dr(bank, 118000), cr(debtor, 118000)]);
  post("2026-05-10", "PUR", [dr(material, 40000), dr(inputGst, 7200), cr(creditor, 47200)]);
  post("2026-06-01", "PAY", [dr(creditor, 47200), cr(bank, 47200)]);
  post("2026-06-15", "JV", [dr(salary, 30000), cr(tdsPay, 3000), cr(bank, 27000)]);
  post("2026-07-01", "JV", [dr(rent, 10000), cr(cash, 10000)]);
  post("2026-07-20", "JV", [dr(equip, 50000), cr(bank, 50000)]);
  post("2026-08-05", "REC", [dr(bank, 5000), cr(otherInc, 5000)]);
  const bad = post("2026-08-10", "JV", [dr(rent, 9999), cr(cash, 9999)]);
  reverseVoucher(store, admin, bad.id, "2026-08-11");
  return { store, co, co2, admin, ids: { bank: bank.id, debtor: debtor.id } };
}

async function main() {
  const { store, co, co2, ids } = seed();
  const ds = R.datasetFromStore(store, co.id);
  const fy = R.parseFilters({ fy: "2026-27" });

  const tb = R.trialBalance(ds, fy);
  console.log("EVIDENCE TB Dr/Cr paise:", tb.totals.totalDebitPaise, tb.totals.totalCreditPaise);
  ok("TB Dr = Cr", tb.check.balanced);
  ok("TB period Dr = Cr", tb.totals.periodDebitPaise === tb.totals.periodCreditPaise);

  const pl = R.profitLoss(ds, fy);
  console.log("EVIDENCE P&L income/expenses/net paise:", pl.totals.totalIncomePaise,
    pl.totals.expensesBeforeTaxPaise, pl.totals.netProfitPaise);
  ok("P&L revenue from operations ₹1,00,000",
    pl.lines.find((l) => l.key === "revenueFromOperations").amountPaise === P(100000));
  ok("P&L net profit ₹25,000 (105000-80000, reversal netted)",
    pl.totals.netProfitPaise === P(25000), String(pl.totals.netProfitPaise));

  const bs = R.balanceSheet(ds, fy);
  console.log("EVIDENCE BS A vs L+E paise:", bs.totals.assetsPaise, bs.totals.liabilitiesEquityPaise);
  ok("BS A = L + E", bs.check.balanced);
  ok("BS current-year profit = P&L net", bs.currentYearProfitPaise === pl.totals.netProfitPaise);
  ok("BS cash+bank ₹88,800", bs.totals.cashAndBankPaise === P(88800),
    String(bs.totals.cashAndBankPaise));

  const cf = R.cashFlow(ds, fy);
  console.log("EVIDENCE CF op/inv/fin/closing paise:", cf.totals.operatingPaise,
    cf.totals.investingPaise, cf.totals.financingPaise, cf.totals.closingCashPaise);
  ok("CF closing = BS cash", cf.totals.closingCashPaise === bs.totals.cashAndBankPaise);
  ok("CF reconciles opening+change=closing", cf.check.reconciles);
  ok("CF investing = equipment -₹50,000", cf.totals.investingPaise === -P(50000));
  ok("CF no unclassified in mapped seed", cf.totals.unclassifiedPaise === 0
    && cf.warnings.length === 0);
  { /* unmapped BS ledger -> Unclassified + warning, not operating */
    const ds2 = structuredClone(ds);
    ds2.ledgers.push({ id: "unmapped-1", companyId: co.id, name: "Mystery Suspense",
      groupName: "Suspense Account", root: "Assets", isControl: false, active: true,
      openingBalancePaise: 0, openingType: "Dr" });
    const bankL = ds2.ledgers.find((l) => l.name === "HDFC Bank");
    ds2.lines.push(
      { voucherId: "vx", ledgerId: "unmapped-1", date: "2026-09-01", debitPaise: P(7000), creditPaise: 0 },
      { voucherId: "vx", ledgerId: bankL.id, date: "2026-09-01", debitPaise: 0, creditPaise: P(7000) });
    const cf2 = R.cashFlow(ds2, fy);
    ok("CF unmapped ledger in Unclassified, not operating",
      cf2.totals.unclassifiedPaise === -P(7000)
      && cf2.totals.operatingPaise === cf.totals.operatingPaise
      && cf2.sections.unclassified.length === 1
      && /Mystery Suspense/.test(cf2.warnings.join(" ")), JSON.stringify(cf2.warnings));
    ok("CF with unclassified still reconciles", cf2.check.reconciles);
  }

  const apr = R.profitLoss(ds, R.parseFilters({ from: "2026-04-01", to: "2026-04-30" }));
  ok("date-range P&L April only revenue", apr.totals.netProfitPaise === P(100000));
  const comp = R.profitLoss(ds, R.parseFilters({ fy: "2026-27", comparative: "1" }));
  ok("comparative previous FY attached", comp.comparative && comp.comparative.fy === "2025-26");

  const gst = R.REPORTS["gst-summary"](ds, fy);
  ok("GST output ₹18,000 input ₹7,200 net ₹10,800",
    gst.totals.outputPaise === P(18000) && gst.totals.inputPaise === P(7200)
    && gst.totals.netPayablePaise === P(10800), JSON.stringify(gst.totals));
  const tds = R.REPORTS["tds-summary"](ds, fy);
  ok("TDS deducted ₹3,000, sections unavailable honestly",
    tds.totals.deductedPaise === P(3000) && tds.sections === null);
  const ageing = R.REPORTS.ageing(ds, fy);
  ok("Ageing receivables/payables settled to 0",
    ageing.totals.receivablesPaise === 0 && ageing.totals.payablesPaise === 0);
  const p2p = R.REPORTS["p2p-summary"](ds, fy);
  ok("P2P funnel not-available with reason, GL balances present",
    p2p.available === false && !!p2p.reason && p2p.glBalances.tradePayablesPaise === 0);
  const control = R.REPORTS["control-reconciliation"](ds, fy);
  ok("Control recon rows present, not-verifiable labelled",
    control.rows.length >= 3 && control.summary.notVerifiable >= 1,
    JSON.stringify(control.summary));
  const verify = R.verify(ds, fy);
  ok("Verify whole-DB Dr=Cr, A=L+E, audit chain ok, books not audit-ready",
    verify.wholeDb.balanced && verify.balanceSheet.balanced
    && verify.auditChain.ok && verify.booksStatus.auditReady === false
    && verify.booksStatus.openFindings.includes("F-19"));
  const ledger = R.REPORTS.ledger(ds, { ...fy, ledgerId: ids.bank, page: 1, pageSize: 2 });
  ok("Ledger pagination + running balance", ledger.entries.length === 2
    && ledger.pagination.total > 2 && ledger.closing.amountPaise === P(88800));
  const day = R.REPORTS["day-book"](ds, { ...fy, page: 1, pageSize: 3 });
  ok("Day book pagination", day.vouchers.length === 3 && day.pagination.total === 10,
    String(day.pagination.total));


  /* ---- Second dataset (M3 condition 4): loss, zero revenue, reversal,
     zero depreciation + missing mapping, negative other income, FY edge ---- */
  {
    const s2 = new Store();
    const c2 = { id: uid(), code: "LOS", name: "Loss Co" };
    s2.companies.push(c2);
    const L2 = (name, groupName, root, opening = 0, type = "Dr") => {
      const l = { id: uid(), companyId: c2.id, name, groupName, root,
        isControl: false, active: true, openingBalancePaise: opening, openingType: type };
      s2.ledgers.push(l); return l; };
    const bank2 = L2("Bank", "Bank Accounts", "Assets", P(50000));
    L2("Capital", "Capital Account", "Equity", P(50000), "Cr");
    const sales2 = L2("Sales", "Direct Income", "Income", 0, "Cr");
    const other2 = L2("Other Income", "Indirect Income", "Income", 0, "Cr");
    const rent2 = L2("Rent", "Indirect Expenses", "Expenses");
    const mystery2 = L2("Mystery Cost", "Indirect Expenses", "Expenses");
    const admin2 = createUser(s2, null, { email: "a2@t.in", name: "A2",
      password: "Admin@Test123", role: "Admin", companyIds: [c2.id] });
    const post2 = (date, series, dr, cr, amt) => postJournal(s2, admin2,
      { companyId: c2.id, date, series, source: "system", lines: [
        { ledgerId: dr.id, debitPaise: P(amt), creditPaise: 0 },
        { ledgerId: cr.id, debitPaise: 0, creditPaise: P(amt) }] });
    post2("2027-03-31", "SAL", bank2, sales2, 10000);      // FY26-27 last day
    post2("2027-04-01", "SAL", bank2, sales2, 20000);      // FY27-28 first day
    post2("2026-05-01", "JV", rent2, bank2, 40000);        // loss driver
    const bad2 = post2("2026-05-02", "JV", rent2, bank2, 9999);
    reverseVoucher(s2, admin2, bad2.id, "2026-05-03");     // reversed in period
    post2("2026-05-04", "JV", mystery2, bank2, 1000);      // unmapped expense
    post2("2026-05-05", "JV", other2, bank2, 3000);        // negative other income
    const ds2 = R.datasetFromStore(s2, c2.id);
    const fy2 = R.parseFilters({ fy: "2026-27" });
    const k2 = Object.fromEntries(R.kpisReport(ds2, fy2).kpis.map((k) => [k.key, k]));
    console.log("EVIDENCE loss dataset revenue/PBT/PAT/ebitda/ebitdaIncl/other:",
      k2.revenue.valuePaise, k2.pbt.valuePaise, k2.pat.valuePaise,
      k2.ebitda.valuePaise, k2.ebitda_incl_other_income.valuePaise,
      k2.ebitda.inputs.otherIncomePaise);
    ok("loss period: negative PBT/PAT/EBITDA, reversal netted, negative other income",
      k2.revenue.valuePaise === P(10000) && k2.pbt.valuePaise === P(-34000)
      && k2.pat.valuePaise === P(-34000)
      && k2.ebitda.inputs.otherIncomePaise === P(-3000)
      && k2.ebitda.valuePaise === P(-31000)
      && k2.ebitda_incl_other_income.valuePaise === P(-34000));
    const warn2 = R.kpisReport(ds2, fy2).warnings.join(" ");
    ok("zero depreciation + missing mapping warning with unmapped list",
      /No depreciation ledger mapped/.test(warn2) && /Mystery Cost/.test(warn2)
      && /No finance-cost ledger mapped/.test(warn2), warn2);
    /* zero-revenue month: margins/DSO null + reason, no NaN */
    const may = Object.fromEntries(R.kpisReport(ds2,
      R.parseFilters({ from: "2026-05-01", to: "2026-05-31" })).kpis
      .map((k) => [k.key, k]));
    ok("zero revenue: margins/DSO null + reason, no NaN/div-zero",
      may.revenue.valuePaise === 0 && may.netMarginPercent.value === null
      && /Revenue is zero/.test(may.netMarginPercent.reason)
      && may.dsoDays.value === null && /DSO undefined/.test(may.dsoDays.reason)
      && may.ebitdaMarginPercent.value === null
      && !JSON.stringify(may).includes("NaN"));
    /* trend across FY boundary */
    const tr27 = R.trend(ds2, { ...fy2, metric: "revenue" });
    const tr28 = R.trend(ds2, R.parseFilters({ fy: "2027-28", metric: "revenue" }));
    console.log("EVIDENCE trend FY boundary Mar27/Apr27 paise:",
      tr27.series[11].month, tr27.series[11].valuePaise,
      tr28.series[0].month, tr28.series[0].valuePaise);
    ok("trend 31 Mar in FY26-27, 1 Apr in FY27-28",
      tr27.series[11].month === "2027-03" && tr27.series[11].valuePaise === P(10000)
      && tr28.series[0].month === "2027-04" && tr28.series[0].valuePaise === P(20000));
    /* zero depreciation with mapped ledger -> zero warning, not missing */
    const ds3 = structuredClone(ds2);
    ds3.ledgers.push({ id: "dep-0", companyId: c2.id, name: "Depreciation Expense",
      groupName: "Indirect Expenses", root: "Expenses", isControl: false,
      active: true, openingBalancePaise: 0, openingType: "Dr" });
    ok("mapped-but-zero depreciation warning distinct from missing mapping",
      R.kpisReport(ds3, fy2).warnings.some((w) => /Depreciation is zero/.test(w)));
  }

  /* HTTP: auth, roles, IDOR, legacy alias */
  const maker = createUser(store, null, { email: "maker@t.in", name: "M",
    password: "Maker@Test123", role: "Maker", companyIds: [co.id] });
  const checker = createUser(store, null, { email: "chk@t.in", name: "C",
    password: "Check@Test123", role: "Checker", companyIds: [co.id] });
  const approver = createUser(store, null, { email: "app@t.in", name: "Ap",
    password: "Appr@Test123", role: "Approver", companyIds: [co.id] });
  co2.framework = "Ind AS";
  const auditor = createUser(store, null, { email: "aud@t.in", name: "Au",
    password: "Audit@Test123", role: "Auditor", companyIds: [co.id, co2.id] });
  const server = createApp(store, {});
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, cookie) => {
    const res = await fetch(base + path, { headers: cookie ? { Cookie: cookie } : {} });
    return { status: res.status, json: await res.json().catch(() => ({})),
      cookie: (res.headers.getSetCookie() || []).map((c) => c.split(";")[0]).join("; ") }; };
  const login = async (email, password) => {
    const res = await fetch(base + "/auth/login", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }) });
    return (res.headers.getSetCookie() || []).map((c) => c.split(";")[0]).join("; "); };
  let r = await call(`/api/reports/trial-balance?companyId=${co.id}`);
  ok("HTTP no token = 401", r.status === 401);
  const makerCookie = await login("maker@t.in", "Maker@Test123");
  const checkerCookie = await login("chk@t.in", "Check@Test123");
  const approverCookie = await login("app@t.in", "Appr@Test123");
  /* Maker/Checker: Ledger, Day Book, Ageing only; all else 403. */
  const RESTRICTED = ["trial-balance","profit-loss","balance-sheet","cash-flow",
    "group-summary","gst-summary","tds-summary","p2p-summary",
    "control-reconciliation","verify",
    "kpis","compare-periods","trend","dashboard"];
  for (const [who, cookie] of [["maker", makerCookie], ["checker", checkerCookie]]) {
    for (const name of RESTRICTED) {
      r = await call(`/api/reports/${name}?companyId=${co.id}&fy=2026-27`, cookie);
      ok(`HTTP ${who} ${name} = 403`, r.status === 403, String(r.status));
    }
    for (const name of ["ledger","day-book","ageing"]) {
      r = await call(`/api/reports/${name}?companyId=${co.id}&fy=2026-27&ledgerId=${ids.bank}`, cookie);
      ok(`HTTP ${who} ${name} = 200`, r.status === 200, String(r.status));
    }
  }
  r = await call(`/reports/trial-balance?companyId=${co.id}`, makerCookie);
  ok("HTTP maker legacy trial-balance = 403", r.status === 403);
  r = await call(`/api/reports/ledger?companyId=${co2.id}`, makerCookie);
  ok("HTTP IDOR other company = 404", r.status === 404);
  r = await call(`/api/reports/trial-balance?companyId=${co.id}&fy=2026-27`, approverCookie);
  ok("HTTP approver TB 200 + framework default AS + footer note",
    r.status === 200 && /in-memory/.test(r.json.source)
    && r.json.framework === "AS" && r.json.indAsOnlyItems.length === 0
    && r.json.footerNote === "Framework: AS. Presentation only; verify applicability "
      + "(listing status, net worth) with the company's statutory auditor.");
  const audCookie = await login("aud@t.in", "Audit@Test123");
  r = await call(`/api/reports/verify?companyId=${co.id}&fy=2026-27`, audCookie);
  ok("HTTP auditor verify 200 read-only", r.status === 200 && r.json.wholeDb.balanced);
  r = await call(`/api/reports/ageing?companyId=${co2.id}&fy=2026-27`, audCookie);
  ok("HTTP Ind AS company framework + footer + Ind AS items gated on",
    r.status === 200 && r.json.framework === "Ind AS"
    && r.json.footerNote.startsWith("Framework: Ind AS. Presentation only;")
    && r.json.indAsOnlyItems.length === 3);
  r = await call(`/reports/trial-balance?companyId=${co.id}`, audCookie);
  ok("HTTP legacy /reports/trial-balance shape kept",
    r.status === 200 && Array.isArray(r.json.trialBalance.rows)
    && r.json.trialBalance.totalDebitPaise === r.json.trialBalance.totalCreditPaise);
  server.close();
  console.log(`\n${pass} passed, 0 failed`);
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
