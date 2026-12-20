"use strict";
/* Nexora D1 report engine.
   One aggregation code path for both data sources:
   - PostgreSQL (production): fetchDataset(pool, companyId) runs SQL.
   - In-memory Store (tests/dev fallback, clearly labelled in responses):
     datasetFromStore(store, companyId).
   The browser never recomputes books; money is integer paise throughout.
   Presentation labels follow Schedule III style; framework is a
   per-company setting (default "AS", see core.normalizeFramework) and
   nothing here claims statutory compliance. Mappings are config (group/root/name
   patterns), never hard-coded account IDs or tax rates. */
const { HttpError, CONTROL_NAMES, verifyAuditChain, normalizeFramework } = require("./core");

/* ---------------- mapping config (review with CA / Kiran) ---------------- */
const MAPPING = {
  cashGroups: ["Cash-in-Hand", "Bank Accounts"],
  /* P&L Schedule III lines: first matching rule wins (name, then group). */
  profitLossLines: [
    { key: "revenueFromOperations", label: "Revenue from operations", root: "Income",
      name: /sales|revenue|contract income|operating income/i, group: ["Direct Income"] },
    { key: "otherIncome", label: "Other income", root: "Income", group: ["Indirect Income"] },
    { key: "costOfMaterials", label: "Cost of materials consumed / contract cost", root: "Expenses",
      name: /material|purchase|subcontract|contract cost|site expense|labour|labor/i },
    { key: "employeeBenefits", label: "Employee benefits expense", root: "Expenses",
      name: /salary|wages|staff|employee|pf\b|esi|bonus|gratuity/i },
    { key: "financeCosts", label: "Finance costs", root: "Expenses",
      name: /interest|finance cost|bank charge|loan processing/i },
    { key: "depreciation", label: "Depreciation and amortisation", root: "Expenses",
      name: /deprecia|amortis|amortiz/i },
    { key: "taxExpense", label: "Tax expense", root: "Expenses",
      name: /income tax|current tax|deferred tax/i },
    { key: "otherExpenses", label: "Other expenses", root: "Expenses" },
    { key: "otherIncomeUnmapped", label: "Other income (unmapped group)", root: "Income" },
  ],
  /* Balance Sheet current / non-current by group (name overrides first). */
  balanceSheetClass: [
    { cls: "nonCurrentAssets", group: ["Fixed Assets", "Investments", "Loans & Advances"],
      name: /fixed asset|plant|machinery|building|land|investment|capital work|intangible/i },
    { cls: "currentAssets", group: ["Cash-in-Hand", "Bank Accounts", "Sundry Debtors",
      "Current Assets", "Inventory", "Stock-in-Hand"], name: /inventory|wip|receivable|debtor|advance/i },
    { cls: "equity", group: ["Capital Account", "Reserves & Surplus"], name: /capital|retained|reserve/i },
    { cls: "nonCurrentLiabilities", group: ["Loans (Liability)", "Secured Loans", "Unsecured Loans"],
      name: /term loan|long.term|debenture/i },
    { cls: "currentLiabilities", group: ["Sundry Creditors", "Current Liabilities", "Duties & Taxes"],
      name: /payable|creditor|provision|advance from/i },
  ],
  /* Cash-flow classification of non-cash ledger movements. */
  cashFlowClass: [
    { cls: "investing", group: ["Fixed Assets", "Investments"],
      name: /fixed asset|plant|machinery|building|land|investment|capital work/i },
    { cls: "financing", group: ["Capital Account", "Reserves & Surplus", "Loans (Liability)",
      "Secured Loans", "Unsecured Loans"], name: /capital|term loan|borrowing|dividend/i },
    { cls: "operating", group: ["Sundry Debtors", "Sundry Creditors",
        "Current Assets", "Current Liabilities", "Duties & Taxes",
        "Inventory", "Stock-in-Hand", "Loans & Advances"],
      name: /receivable|debtor|payable|creditor|inventory|wip|provision|advance|gst|tds|tax payable/i },
    /* No catch-all: unmapped BS ledgers -> "unclassified" + warning,
       never silently operating (Kiran D1 follow-up 3). */
  ],
  receivableGroups: ["Sundry Debtors"],
  payableGroups: ["Sundry Creditors"],
  gstLedgers: [
    { head: "CGST", kind: "output", name: /output cgst|cgst payable/i },
    { head: "SGST", kind: "output", name: /output sgst|sgst payable/i },
    { head: "IGST", kind: "output", name: /output igst|igst payable/i },
    { head: "GST (unsplit)", kind: "output", name: /^gst payable$|output gst/i },
    { head: "CGST", kind: "input", name: /input cgst/i },
    { head: "SGST", kind: "input", name: /input sgst/i },
    { head: "IGST", kind: "input", name: /input igst/i },
    { head: "GST (unsplit)", kind: "input", name: /^input gst$|gst input|itc/i },
  ],
  tdsLedgers: [
    { kind: "payable", name: /^tds payable$|tds.*payable/i },
    { kind: "receivable", name: /^tds receivable$|tds.*receivable/i },
    { kind: "tcsPayable", name: /tcs payable/i },
  ],
  /* Control account -> component ledgers that should sum to it, when both
     the control and its components exist as separate ledgers. */
  controlComponents: {
    "Input GST": ["Input CGST", "Input SGST", "Input IGST"],
    "GST Payable": ["Output CGST", "Output SGST", "Output IGST"],
  },
};
const OPEN_FINDINGS = ["F-08", "F-09", "F-10", "F-11", "F-12", "F-19"];
/* Maker/Checker: Ledger, Day Book, Ageing only (Kiran decision
   2026-12-20). Approver/Auditor/Admin: full read. */
const BASIC_REPORTS = ["ledger", "day-book", "ageing"];
const VISIBILITY = Object.fromEntries(
  ["trial-balance","profit-loss","balance-sheet","cash-flow","ledger",
   "group-summary","day-book","ageing","gst-summary","tds-summary",
   "p2p-summary","control-reconciliation","verify",
   "kpis","compare-periods","trend","dashboard"].map((n) => [n,
    BASIC_REPORTS.includes(n)
      ? ["Maker", "Checker", "Approver", "Auditor", "Admin"]
      : ["Approver", "Auditor", "Admin"]]));
/* Ind AS-only presentation items: enabled only when the company framework
   setting is "Ind AS"; none are enabled (or implemented) under "AS". */
const IND_AS_ONLY_ITEMS = ["Ind AS 115 contract assets", "Ind AS 116 leases",
  "Ind AS 12 deferred tax"];

/* ---------------- filters ---------------- */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function fyRange(fy) {
  const m = /^(\d{4})-(\d{2})$/.exec(fy || "");
  if (!m) throw new HttpError(400, "fy must look like 2026-27");
  const y = Number(m[1]);
  return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
}
function shiftDays(date, days) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function parseFilters(q) {
  let { from, to, fy } = q;
  if (fy && !from && !to) ({ from, to } = fyRange(fy));
  if (!from && !to) { const now = new Date();   // default: current FY to date
    const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    from = `${y}-04-01`; to = now.toISOString().slice(0, 10); }
  if (!from) from = "0001-01-01";
  if (!to) to = "9999-12-31";
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to)
    throw new HttpError(400, "Invalid from/to date range");
  const page = Math.max(1, parseInt(q.page || "1", 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(q.pageSize || "50", 10) || 50));
  return { from, to, fy: fy || null, comparative: q.comparative === "1" || q.comparative === "true",
    page, pageSize, ledgerId: q.ledgerId || null,
    metric: q.metric || null, kind: q.kind || null,
    fromA: q.fromA || null, toA: q.toA || null,
    fromB: q.fromB || null, toB: q.toB || null,
    ebitdaIncludeOtherIncome: q.ebitdaIncludeOtherIncome === "1"
      || q.ebitdaIncludeOtherIncome === "true" };
}
function comparativeRange(f) {
  if (f.fy) { const y = Number(f.fy.slice(0, 4)) - 1;
    return { ...f, fy: `${y}-${String(y + 1).slice(2)}`, from: `${y}-04-01`, to: `${y + 1}-03-31`,
      comparative: false }; }
  const len = Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86400000);
  const to = shiftDays(f.from, -1);
  return { ...f, from: shiftDays(to, -len), to, comparative: false };
}

/* ---------------- dataset ---------------- */
function datasetFromStore(store, companyId) {
  const vouchers = new Map(store.vouchers
    .filter((v) => v.companyId === companyId && v.status !== "Draft")
    .map((v) => [v.id, v]));
  const company = (store.companies || []).find((c) => c.id === companyId);
  return {
    source: "in-memory-store (test/dev fallback, not PostgreSQL)",
    companyId, framework: normalizeFramework(company && company.framework),
    ledgers: store.ledgers.filter((l) => l.companyId === companyId),
    lines: store.journalLines.filter((l) => vouchers.has(l.voucherId)).map((l) => {
      const v = vouchers.get(l.voucherId);
      return { ...l, date: v.date, series: v.series, number: v.number, type: v.type,
        narration: v.narration, source: v.source, status: v.status, reversalOf: v.reversalOf,
        createdBy: v.createdBy || null };
    }),
    vouchers: [...vouchers.values()],
    users: (store.users || []).map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role })),
    masters: (store.masters || []).filter((m) => m.companyId === companyId),
    auditLog: store.auditLog || [],
  };
}
async function fetchDataset(pool, companyId, { audit = false } = {}) {
  const co = (await pool.query(
    "SELECT framework FROM companies WHERE id = $1", [companyId])).rows[0];
  const framework = normalizeFramework(co && co.framework);
  const ledgers = (await pool.query(
    `SELECT id, company_id AS "companyId", name, group_name AS "groupName", root,
            is_control AS "isControl", active,
            opening_balance_paise AS "openingBalancePaise", opening_type AS "openingType"
       FROM ledgers WHERE company_id = $1`, [companyId])).rows
    .map((r) => ({ ...r, openingBalancePaise: Number(r.openingBalancePaise) }));
  const lines = (await pool.query(
    `SELECT jl.id, jl.voucher_id AS "voucherId", jl.ledger_id AS "ledgerId",
            jl.debit_paise AS "debitPaise", jl.credit_paise AS "creditPaise",
            to_char(v.voucher_date,'YYYY-MM-DD') AS date, v.series, v.number,
            v.type, v.narration, v.source, v.status, v.reversal_of AS "reversalOf",
            v.created_by AS "createdBy"
       FROM journal_lines jl JOIN vouchers v ON v.id = jl.voucher_id
      WHERE v.company_id = $1 AND v.status <> 'Draft'
      ORDER BY v.voucher_date, v.series, v.number`, [companyId])).rows
    .map((r) => ({ ...r, debitPaise: Number(r.debitPaise), creditPaise: Number(r.creditPaise) }));
  const vouchers = (await pool.query(
    `SELECT id, series, number, fy, to_char(voucher_date,'YYYY-MM-DD') AS date,
            type, narration, source, status, reversal_of AS "reversalOf",
            reversed_by AS "reversedBy", created_by AS "createdBy",
            approved_by AS "approvedBy"
       FROM vouchers WHERE company_id = $1 AND status <> 'Draft'
      ORDER BY voucher_date, series, number`, [companyId])).rows;
  const masters = (await pool.query(
    `SELECT entity, entity_id AS "entityId", data FROM masters WHERE company_id = $1`,
    [companyId])).rows;
  let auditLog = [];
  if (audit) auditLog = (await pool.query(
    `SELECT seq, at, user_id AS "userId", user_email AS "userEmail", action, entity,
            entity_id AS "entityId", old_value AS "oldValue", new_value AS "newValue",
            prev_hash AS "prevHash", hash FROM audit_log ORDER BY seq`)).rows
    .map((r) => ({ ...r, seq: Number(r.seq), at: new Date(r.at).toISOString() }));
  const users = (await pool.query(
    "SELECT id, email, name, role FROM users")).rows;
  return { source: "postgresql", companyId, framework, ledgers, lines, vouchers, masters, auditLog, users };
}

/* ---------------- core aggregation ---------------- */
const openingSigned = (l) => (l.openingType === "Dr" ? 1 : -1) * (l.openingBalancePaise || 0);
/* Per-ledger: opening (incl. movement before `from`), period Dr/Cr, closing. */
function ledgerFigures(ds, f) {
  const fig = new Map(ds.ledgers.map((l) => [l.id,
    { ledger: l, openingPaise: openingSigned(l), periodDebitPaise: 0,
      periodCreditPaise: 0, beforePaise: 0, afterPaise: 0 }]));
  for (const line of ds.lines) {
    const g = fig.get(line.ledgerId); if (!g) continue;
    const net = line.debitPaise - line.creditPaise;
    if (line.date < f.from) g.beforePaise += net;
    else if (line.date > f.to) g.afterPaise += net;
    else { g.periodDebitPaise += line.debitPaise; g.periodCreditPaise += line.creditPaise; }
  }
  for (const g of fig.values()) {
    g.openingPaise += g.beforePaise;
    g.closingPaise = g.openingPaise + g.periodDebitPaise - g.periodCreditPaise;
  }
  return [...fig.values()];
}
const drCr = (signed) => signed >= 0
  ? { amountPaise: signed, side: "Dr" } : { amountPaise: -signed, side: "Cr" };
function matchRule(rules, ledger) {
  for (const r of rules) {
    if (r.root && ledger.root !== r.root) continue;
    if (r.name && r.name.test(ledger.name)) return r;
    if (r.group && r.group.includes(ledger.groupName)) return r;
    if (!r.name && !r.group) return r;
  }
  return null;
}
function withComparative(f, build) {
  const main = build(f);
  if (f.comparative) {
    const cf = comparativeRange(f);
    main.comparative = { from: cf.from, to: cf.to, fy: cf.fy, ...build(cf).totals };
  }
  return main;
}

/* ---------------- reports ---------------- */
function trialBalance(ds, f) {
  return withComparative(f, (ff) => {
    const rows = ledgerFigures(ds, ff).map((g) => ({
      ledgerId: g.ledger.id, ledger: g.ledger.name, group: g.ledger.groupName,
      root: g.ledger.root, active: g.ledger.active !== false,
      opening: drCr(g.openingPaise), periodDebitPaise: g.periodDebitPaise,
      periodCreditPaise: g.periodCreditPaise, closing: drCr(g.closingPaise),
      balancePaise: g.closingPaise }));
    const groups = {};
    for (const r of rows) {
      const g = groups[r.group] = groups[r.group] ||
        { group: r.group, root: r.root, periodDebitPaise: 0, periodCreditPaise: 0, closingPaise: 0 };
      g.periodDebitPaise += r.periodDebitPaise; g.periodCreditPaise += r.periodCreditPaise;
      g.closingPaise += r.balancePaise;
    }
    const totalDebitPaise = rows.filter((r) => r.balancePaise > 0)
      .reduce((s, r) => s + r.balancePaise, 0);
    const totalCreditPaise = -rows.filter((r) => r.balancePaise < 0)
      .reduce((s, r) => s + r.balancePaise, 0);
    return { rows, groupSubtotals: Object.values(groups),
      totals: { totalDebitPaise, totalCreditPaise,
        periodDebitPaise: rows.reduce((s, r) => s + r.periodDebitPaise, 0),
        periodCreditPaise: rows.reduce((s, r) => s + r.periodCreditPaise, 0) },
      check: { balanced: totalDebitPaise === totalCreditPaise,
        differencePaise: totalDebitPaise - totalCreditPaise } };
  });
}
function profitLoss(ds, f) {
  return withComparative(f, (ff) => {
    const lines = MAPPING.profitLossLines.map((r) =>
      ({ key: r.key, label: r.label, root: r.root, amountPaise: 0, ledgers: [], mappedLedgers: [] }));
    const byKey = Object.fromEntries(lines.map((l) => [l.key, l]));
    for (const g of ledgerFigures(ds, ff)) {
      if (!["Income", "Expenses"].includes(g.ledger.root)) continue;
      const movement = g.periodDebitPaise - g.periodCreditPaise;   // signed Dr+
      const rule = matchRule(MAPPING.profitLossLines, g.ledger);
      const line = byKey[rule.key];
      const amount = g.ledger.root === "Income" ? -movement : movement;
      line.amountPaise += amount;
      line.mappedLedgers.push({ ledgerId: g.ledger.id, ledger: g.ledger.name,
        group: g.ledger.groupName, amountPaise: amount });
      if (amount !== 0) line.ledgers.push({ ledgerId: g.ledger.id,
        ledger: g.ledger.name, group: g.ledger.groupName, amountPaise: amount });
    }
    const get = (k) => byKey[k].amountPaise;
    const totalIncomePaise = get("revenueFromOperations") + get("otherIncome")
      + get("otherIncomeUnmapped");
    const expensesBeforeTaxPaise = lines
      .filter((l) => l.root === "Expenses" && l.key !== "taxExpense")
      .reduce((s, l) => s + l.amountPaise, 0);
    const profitBeforeTaxPaise = totalIncomePaise - expensesBeforeTaxPaise;
    const netProfitPaise = profitBeforeTaxPaise - get("taxExpense");
    return { lines, totals: { totalIncomePaise, expensesBeforeTaxPaise,
        profitBeforeTaxPaise, taxExpensePaise: get("taxExpense"), netProfitPaise,
        netMarginPercent: totalIncomePaise
          ? Math.round(netProfitPaise / totalIncomePaise * 10000) / 100 : null },
      note: "Root-based (all Income/Expenses ledgers); Schedule III style labels, " +
        `framework setting "${normalizeFramework(ds.framework)}" — not a statutory statement.` };
  });
}
function balanceSheet(ds, f) {
  return withComparative(f, (ff) => {
    const fyStart = (() => { const [y, m] = ff.to.split("-").map(Number);
      return `${m >= 4 ? y : y - 1}-04-01`; })();
    const sections = { nonCurrentAssets: [], currentAssets: [], equity: [],
      nonCurrentLiabilities: [], currentLiabilities: [], unclassified: [] };
    let retainedPriorPaise = 0, currentYearProfitPaise = 0;
    for (const g of ledgerFigures(ds, ff)) {
      if (["Income", "Expenses"].includes(g.ledger.root)) {
        /* Cumulative P&L balance = retained earnings not yet closed to an
           equity ledger. Split prior vs current FY by movement date; a
           year-end closing voucher zeroes P&L ledgers, so no double count. */
        const prior = openingSigned(g.ledger) + g.beforePaise
          + ds.lines.filter((l) => l.ledgerId === g.ledger.id
              && l.date >= ff.from && l.date < fyStart)
            .reduce((s, l) => s + l.debitPaise - l.creditPaise, 0);
        retainedPriorPaise += -prior;
        currentYearProfitPaise += -(g.closingPaise - prior);
        continue;
      }
      const rule = matchRule(MAPPING.balanceSheetClass, g.ledger);
      const cls = rule ? rule.cls : "unclassified";
      const amountPaise = g.ledger.root === "Assets" ? g.closingPaise : -g.closingPaise;
      sections[cls].push({ ledgerId: g.ledger.id, ledger: g.ledger.name,
        group: g.ledger.groupName, root: g.ledger.root, amountPaise,
        classification: cls,
        mappingBasis: rule ? `MAPPING.balanceSheetClass group/name -> ${cls}`
          : "no MAPPING.balanceSheetClass rule matched -> unclassified" });
    }
    const sum = (arr) => arr.reduce((s, r) => s + r.amountPaise, 0);
    const assetsPaise = sum(sections.nonCurrentAssets) + sum(sections.currentAssets)
      + sections.unclassified.filter((r) => r.root === "Assets")
        .reduce((s, r) => s + r.amountPaise, 0);
    const equityPaise = sum(sections.equity) + retainedPriorPaise + currentYearProfitPaise;
    const liabilitiesPaise = sum(sections.nonCurrentLiabilities)
      + sum(sections.currentLiabilities)
      + sections.unclassified.filter((r) => r.root === "Liabilities")
        .reduce((s, r) => s + r.amountPaise, 0);
    const cashAndBankPaise = ledgerFigures(ds, ff)
      .filter((g) => MAPPING.cashGroups.includes(g.ledger.groupName))
      .reduce((s, g) => s + g.closingPaise, 0);
    return { asOf: ff.to, sections, retainedPriorPaise, currentYearProfitPaise,
      totals: { assetsPaise, liabilitiesPaise, equityPaise,
        liabilitiesEquityPaise: liabilitiesPaise + equityPaise, cashAndBankPaise },
      check: { balanced: assetsPaise === liabilitiesPaise + equityPaise,
        differencePaise: assetsPaise - (liabilitiesPaise + equityPaise) },
      note: "Current/non-current by group mapping config; review mapping with CA." };
  });
}
function cashFlow(ds, f) {
  return withComparative(f, (ff) => {
    const figs = ledgerFigures(ds, ff);
    const isCash = (l) => MAPPING.cashGroups.includes(l.groupName);
    const openingCashPaise = figs.filter((g) => isCash(g.ledger))
      .reduce((s, g) => s + g.openingPaise, 0);
    const closingCashPaise = figs.filter((g) => isCash(g.ledger))
      .reduce((s, g) => s + g.closingPaise, 0);
    const pl = profitLoss(ds, { ...ff, comparative: false });
    const sections = { operating: [], investing: [], financing: [], unclassified: [] };
    const warnings = [];
    let operatingAdjustmentsPaise = 0;
    for (const g of figs) {
      if (isCash(g.ledger) || ["Income", "Expenses"].includes(g.ledger.root)) continue;
      const movement = g.periodDebitPaise - g.periodCreditPaise;
      if (movement === 0) continue;
      const rule = matchRule(MAPPING.cashFlowClass, g.ledger);
      const cls = rule ? rule.cls : "unclassified";
      if (!rule) warnings.push(`Unclassified cash-flow ledger: ${g.ledger.name} ` +
        `(group ${g.ledger.groupName}) — add it to MAPPING.cashFlowClass; ` +
        `shown in Unclassified bucket, not operating.`);
      const cashEffectPaise = -movement;   // BS ledger up (Dr) = cash out
      sections[cls].push({ ledgerId: g.ledger.id, ledger: g.ledger.name,
        group: g.ledger.groupName, cashEffectPaise });
      if (cls === "operating") operatingAdjustmentsPaise += cashEffectPaise;
    }
    const operatingPaise = pl.totals.netProfitPaise + operatingAdjustmentsPaise;
    const investingPaise = sections.investing.reduce((s, r) => s + r.cashEffectPaise, 0);
    const financingPaise = sections.financing.reduce((s, r) => s + r.cashEffectPaise, 0);
    const unclassifiedPaise = sections.unclassified.reduce((s, r) => s + r.cashEffectPaise, 0);
    const netChangePaise = operatingPaise + investingPaise + financingPaise + unclassifiedPaise;
    return { method: "indirect (net profit + working-capital movements; " +
        "investing/financing by ledger classification mapping)",
      netProfitPaise: pl.totals.netProfitPaise, sections, warnings,
      totals: { operatingPaise, investingPaise, financingPaise, unclassifiedPaise, netChangePaise,
        openingCashPaise, closingCashPaise },
      check: { closingMatchesBalanceSheetCash: true,   // same ledger set as BS
        reconciles: openingCashPaise + netChangePaise === closingCashPaise,
        differencePaise: openingCashPaise + netChangePaise - closingCashPaise },
      note: "Classification is mapping-driven; depreciation-type non-cash items " +
        "net through their contra-ledger movement. Review mapping with CA." };
  });
}
function ledgerReport(ds, f) {
  const ledger = ds.ledgers.find((l) => l.id === f.ledgerId);
  if (!ledger) throw new HttpError(404, "Ledger not found");
  const openingPaise = openingSigned(ledger) + ds.lines
    .filter((l) => l.ledgerId === ledger.id && l.date < f.from)
    .reduce((s, l) => s + l.debitPaise - l.creditPaise, 0);
  /* Maker/Checker: own voucher entries only (Q4). Opening/closing stay
     full-ledger aggregates; other users' period movement is returned
     only as one net aggregate so entries still reconcile to closing
     without exposing their vouchers/narrations/amounts individually. */
  const ownOnly = ds.viewer && ["Maker", "Checker"].includes(ds.viewer.role);
  const periodLines = ds.lines
    .filter((l) => l.ledgerId === ledger.id && l.date >= f.from && l.date <= f.to);
  const otherNetPaise = ownOnly ? periodLines
    .filter((l) => l.createdBy !== ds.viewer.id)
    .reduce((s, l) => s + l.debitPaise - l.creditPaise, 0) : 0;
  let running = openingPaise + otherNetPaise;
  const entries = periodLines
    .filter((l) => !ownOnly || l.createdBy === ds.viewer.id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number)
    .map((l) => { running += l.debitPaise - l.creditPaise;
      return { date: l.date, voucher: `${l.series}-${l.number}`, voucherId: l.voucherId,
        type: l.type, narration: l.narration, debitPaise: l.debitPaise,
        creditPaise: l.creditPaise, runningBalance: drCr(running) }; });
  const start = (f.page - 1) * f.pageSize;
  return { ledger: { id: ledger.id, name: ledger.name, group: ledger.groupName,
      root: ledger.root }, opening: drCr(openingPaise),
    entries: entries.slice(start, start + f.pageSize),
    pagination: { page: f.page, pageSize: f.pageSize, total: entries.length },
    scope: ownOnly ? "own voucher entries only (Maker/Checker); opening/closing are full-ledger aggregates"
      : "all company vouchers",
    otherUsersNetPaise: ownOnly ? otherNetPaise : null,
    closing: drCr(running) };
}
function groupSummary(ds, f) {
  const groups = {};
  for (const g of ledgerFigures(ds, f)) {
    const key = `${g.ledger.root}|${g.ledger.groupName}`;
    const row = groups[key] = groups[key] || { root: g.ledger.root,
      group: g.ledger.groupName, ledgers: 0, openingPaise: 0,
      periodDebitPaise: 0, periodCreditPaise: 0, closingPaise: 0 };
    row.ledgers++; row.openingPaise += g.openingPaise;
    row.periodDebitPaise += g.periodDebitPaise;
    row.periodCreditPaise += g.periodCreditPaise;
    row.closingPaise += g.closingPaise;
  }
  return { rows: Object.values(groups).map((r) =>
    ({ ...r, closing: drCr(r.closingPaise) })) };
}
function dayBook(ds, f) {
  const ownOnly = ds.viewer && ["Maker", "Checker"].includes(ds.viewer.role);
  const inRange = ds.vouchers.filter((v) => v.date >= f.from && v.date <= f.to
      && (!ownOnly || v.createdBy === ds.viewer.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
  const start = (f.page - 1) * f.pageSize;
  const nameOf = Object.fromEntries(ds.ledgers.map((l) => [l.id, l.name]));
  return { vouchers: inRange.slice(start, start + f.pageSize).map((v) => ({
      id: v.id, date: v.date, voucher: `${v.series}-${v.number}`, type: v.type,
      narration: v.narration, narrationUntrusted: true, status: v.status,
      createdBy: v.createdBy || null,
      lines: ds.lines.filter((l) => l.voucherId === v.id).map((l) => ({
        ledgerId: l.ledgerId, ledger: nameOf[l.ledgerId],
        debitPaise: l.debitPaise, creditPaise: l.creditPaise })) })),
    pagination: { page: f.page, pageSize: f.pageSize, total: inRange.length } };
}
const BUCKETS = ["0-30", "31-60", "61-90", "91-180", "180+"];
function ageing(ds, f) {
  const asOf = f.to;
  const msmeByName = {};
  for (const m of ds.masters.filter((x) => x.entity === "vendor"))
    if (m.data && (m.data.msme !== undefined || m.data.udyam))
      msmeByName[String(m.data.name || m.entityId).toLowerCase()] =
        !!(m.data.msme || m.data.udyam);
  const build = (groups, invoiceSide) => {
    const rows = [];
    for (const ledger of ds.ledgers.filter((l) => groups.includes(l.groupName))) {
      /* FIFO: payments (opposite side) settle oldest invoices first. */
      const items = ds.lines
        .filter((l) => l.ledgerId === ledger.id && l.date <= asOf)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((l) => ({ date: l.date,
          amount: invoiceSide === "Dr" ? l.debitPaise - l.creditPaise
                                       : l.creditPaise - l.debitPaise }));
      const open = [];
      for (const it of items) {
        if (it.amount > 0) open.push({ ...it });
        else { let pay = -it.amount;
          while (pay > 0 && open.length) {
            const take = Math.min(pay, open[0].amount);
            open[0].amount -= take; pay -= take;
            if (open[0].amount === 0) open.shift(); } }
      }
      const buckets = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
      for (const o of open) {
        const days = Math.floor((Date.parse(asOf) - Date.parse(o.date)) / 86400000);
        const b = days <= 30 ? "0-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90"
          : days <= 180 ? "91-180" : "180+";
        buckets[b] += o.amount;
      }
      const opening = openingSigned(ledger) * (invoiceSide === "Dr" ? 1 : -1);
      const totalPaise = open.reduce((s, o) => s + o.amount, 0);
      if (totalPaise || opening) rows.push({ ledgerId: ledger.id, ledger: ledger.name,
        group: ledger.groupName, buckets, totalPaise,
        undatedOpeningPaise: opening,
        msme: msmeByName[ledger.name.toLowerCase()] ?? null });
    }
    return rows;
  };
  const receivables = build(MAPPING.receivableGroups, "Dr");
  const payables = build(MAPPING.payableGroups, "Cr");
  const bucketTotals = (rows) => Object.fromEntries(BUCKETS.map((b) =>
    [b, rows.reduce((s, r) => s + r.buckets[b], 0)]));
  return { asOf, buckets: BUCKETS, receivables, payables,
    totals: { receivablesPaise: receivables.reduce((s, r) => s + r.totalPaise, 0),
      payablesPaise: payables.reduce((s, r) => s + r.totalPaise, 0),
      receivableBuckets: bucketTotals(receivables),
      payableBuckets: bucketTotals(payables) },
    note: "FIFO open-item ageing from journal lines. Opening balances are " +
      "undated (shown separately, not bucketed). MSME flag only where a " +
      "vendor master carries msme/udyam data server-side; null = unavailable. " +
      "Control-ledger balances (e.g. Trade Payables) have no party split " +
      "server-side and are not aged here." };
}
function taxSummary(ds, f, matchers, kindLabel) {
  const byMonth = {}, ledgers = [];
  for (const ledger of ds.ledgers) {
    const rule = matchers.find((r) => r.name.test(ledger.name));
    if (!rule) continue;
    let periodDr = 0, periodCr = 0;
    for (const l of ds.lines.filter((x) => x.ledgerId === ledger.id
        && x.date >= f.from && x.date <= f.to)) {
      periodDr += l.debitPaise; periodCr += l.creditPaise;
      const month = l.date.slice(0, 7);
      const m = byMonth[month] = byMonth[month] || { month };
      const k = `${rule.kind}${rule.head ? ":" + rule.head : ""}`;
      m[k] = (m[k] || 0) + (rule.kind === "input" || rule.kind === "receivable"
        ? l.debitPaise - l.creditPaise : l.creditPaise - l.debitPaise);
    }
    const closing = openingSigned(ledger) + ds.lines
      .filter((l) => l.ledgerId === ledger.id && l.date <= f.to)
      .reduce((s, l) => s + l.debitPaise - l.creditPaise, 0);
    ledgers.push({ ledgerId: ledger.id, ledger: ledger.name, kind: rule.kind,
      head: rule.head || null, periodDebitPaise: periodDr,
      periodCreditPaise: periodCr, closingBalance: drCr(closing) });
  }
  return { kind: kindLabel, ledgers,
    months: Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)) };
}
function gstSummary(ds, f) {
  const base = taxSummary(ds, f, MAPPING.gstLedgers, "gst");
  const sumKind = (kind) => base.months.reduce((s, m) => s + Object.entries(m)
    .filter(([k]) => k.startsWith(kind + ":")).reduce((a, [, v]) => a + v, 0), 0);
  const outputPaise = sumKind("output"), inputPaise = sumKind("input");
  return { ...base, totals: { outputPaise, inputPaise,
      netPayablePaise: outputPaise - inputPaise },
    note: "From GL tax ledgers only (ties to GL by construction). Head split " +
      "(CGST/SGST/IGST) appears only if such ledgers exist; unsplit GST " +
      "Payable/Input GST ledgers report as 'GST (unsplit)'. Set-off rules " +
      "and returns data are not server-side — VERIFY WITH CA." };
}
function tdsSummary(ds, f) {
  const base = taxSummary(ds, f, MAPPING.tdsLedgers, "tds");
  const payable = base.ledgers.filter((l) => l.kind === "payable");
  return { ...base, totals: {
      deductedPaise: payable.reduce((s, l) => s + l.periodCreditPaise, 0),
      depositedPaise: payable.reduce((s, l) => s + l.periodDebitPaise, 0) },
    sections: null,
    note: "Section-wise breakup and due-date status are NOT available " +
      "server-side (no TDS section/deposit data in PostgreSQL yet); " +
      "figures are GL TDS Payable/Receivable movements only — VERIFY WITH CA." };
}
function p2pSummary(ds, f) {
  const figs = Object.fromEntries(ledgerFigures(ds, f)
    .map((g) => [g.ledger.name, g.closingPaise]));
  const docMasters = ds.masters.filter((m) =>
    ["pr", "po", "grn", "vendor-invoice", "purchase"].includes(m.entity));
  if (ds.p2pDashboard) return { available: true, funnel: ds.p2pDashboard.funnel,
    kpis: ds.p2pDashboard.kpis, alerts: ds.p2pDashboard.alerts,
    glBalances: { grniPaise: -(figs["GRNI - Goods Received Not Invoiced"] || 0),
      tradePayablesPaise: -(figs["Trade Payables"] || figs["Vendor Payable"] || 0),
      vendorAdvancePaise: figs["Vendor Advance"] || 0 },
    reason: null };
  return { available: docMasters.length > 0,
    funnel: null,
    glBalances: { grniPaise: -(figs["GRNI - Goods Received Not Invoiced"] || 0),
      tradePayablesPaise: -(figs["Trade Payables"] || figs["Vendor Payable"] || 0),
      vendorAdvancePaise: figs["Vendor Advance"] || 0 },
    reason: docMasters.length ? null
      : "P2P documents (PR/PO/GRN/invoices) live in frontend localStorage " +
        "state, not PostgreSQL; funnel/3-way-match/MSME ageing cannot be " +
        "computed server-side yet. GL balances above are real." };
}
function controlReconciliation(ds, f) {
  const figs = ledgerFigures(ds, f);
  const byName = Object.fromEntries(figs.map((g) => [g.ledger.name, g]));
  const rows = figs
    .filter((g) => g.ledger.isControl || CONTROL_NAMES.has(g.ledger.name))
    .map((g) => {
      const components = (MAPPING.controlComponents[g.ledger.name] || [])
        .filter((n) => byName[n]);
      if (!components.length) return { ledgerId: g.ledger.id, ledger: g.ledger.name,
        group: g.ledger.groupName, controlBalance: drCr(g.closingPaise),
        subLedgerTotalPaise: null, differencePaise: null, status: "not-verifiable",
        reason: "No sub-ledger/component data server-side for this control account" };
      const sub = components.reduce((s, n) => s + byName[n].closingPaise, 0);
      return { ledgerId: g.ledger.id, ledger: g.ledger.name, group: g.ledger.groupName,
        controlBalance: drCr(g.closingPaise), components,
        subLedgerTotalPaise: sub, differencePaise: g.closingPaise - sub,
        status: g.closingPaise === sub ? "pass" : "fail" };
    });
  return { asOf: f.to, rows,
    summary: { pass: rows.filter((r) => r.status === "pass").length,
      fail: rows.filter((r) => r.status === "fail").length,
      notVerifiable: rows.filter((r) => r.status === "not-verifiable").length } };
}
function verify(ds, f) {
  const tb = trialBalance(ds, { ...f, comparative: false });
  const bs = balanceSheet(ds, { ...f, comparative: false });
  const grossDr = ds.lines.filter((l) => l.date <= f.to)
    .reduce((s, l) => s + l.debitPaise, 0);
  const grossCr = ds.lines.filter((l) => l.date <= f.to)
    .reduce((s, l) => s + l.creditPaise, 0);
  const control = controlReconciliation(ds, f);
  return { asOf: f.to, source: ds.source,
    wholeDb: { grossDebitPaise: grossDr, grossCreditPaise: grossCr,
      balanced: grossDr === grossCr },
    trialBalance: { totalDebitPaise: tb.totals.totalDebitPaise,
      totalCreditPaise: tb.totals.totalCreditPaise, balanced: tb.check.balanced },
    balanceSheet: { assetsPaise: bs.totals.assetsPaise,
      liabilitiesEquityPaise: bs.totals.liabilitiesEquityPaise,
      balanced: bs.check.balanced },
    controlReconciliation: control.summary,
    auditChain: verifyAuditChain(ds.auditLog || []),
    booksStatus: { auditReady: false, openFindings: OPEN_FINDINGS,
      note: "Books are NOT audit-ready: findings F-08 to F-12 and F-19 " +
        "(opening voucher, numbering/idempotency, period/year-end, " +
        "sub-ledger reconciliation) remain open." } };
}
/* ---------------- KPIs / compare / trend / dashboard (M3) ----------------
   Computed server-side from the same profitLoss/balanceSheet/ageing
   outputs and MAPPING config, so KPI = report figure by construction.
   EBITDA policy (Kiran-approved default): other income EXCLUDED, i.e.
   EBITDA = PBT - otherIncome + financeCosts + depreciation.
   ebitda_incl_other_income = PBT + financeCosts + depreciation (other
   income already inside PBT, never added twice). BOTH are always
   returned, labelled, so a bare "EBITDA" figure is never ambiguous
   (Kiran M3 condition 3). */
function formatINR(paise) {
  if (paise === null || paise === undefined) return null;
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = String(Math.floor(abs / 100));
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3);
  const grouped = (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," : "") + last3;
  return `${sign}₹${grouped}.${String(abs % 100).padStart(2, "0")}`;
}
const round2 = (x) => Math.round(x * 100) / 100;
function computeKpis(ds, f) {
  const pl = profitLoss(ds, { ...f, comparative: false });
  const bs = balanceSheet(ds, { ...f, comparative: false });
  const age = ageing(ds, f);
  const line = Object.fromEntries(pl.lines.map((l) => [l.key, l]));
  const amt = (k) => line[k].amountPaise;
  const figs = ledgerFigures(ds, f);
  const groupBalance = (groups, sign) => {
    const rows = figs.filter((g) => groups.includes(g.ledger.groupName));
    return { amountPaise: sign * rows.reduce((s, g) => s + g.closingPaise, 0),
      ledgers: rows.filter((g) => g.closingPaise !== 0).map((g) => ({
        ledgerId: g.ledger.id, ledger: g.ledger.name, group: g.ledger.groupName,
        root: g.ledger.root, amountPaise: sign * g.closingPaise })) };
  };
  const receivables = groupBalance(MAPPING.receivableGroups, 1);
  const payables = groupBalance(MAPPING.payableGroups, -1);
  const debt = groupBalance(
    ["Loans (Liability)", "Secured Loans", "Unsecured Loans"], -1);
  const sectionSum = (cls) => bs.sections[cls].reduce((s, r) => s + r.amountPaise, 0);
  const currentAssetsPaise = sectionSum("currentAssets");
  const currentLiabilitiesPaise = sectionSum("currentLiabilities");
  const cashPaise = bs.totals.cashAndBankPaise;
  const revenuePaise = amt("revenueFromOperations");
  const otherIncomePaise = amt("otherIncome") + amt("otherIncomeUnmapped");
  const pbtPaise = pl.totals.profitBeforeTaxPaise;
  const ebitdaPaise = pbtPaise - otherIncomePaise
    + amt("financeCosts") + amt("depreciation");
  const ebitdaInclOtherIncomePaise = pbtPaise
    + amt("financeCosts") + amt("depreciation");
  const ebitPaise = ebitdaPaise - amt("depreciation");
  const grossProfitPaise = revenuePaise - amt("costOfMaterials");
  const periodDays = Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86400000) + 1;
  const warnings = [];
  const unmappedExpenseLedgers = line.otherExpenses.ledgers.map((l) => l.ledger);
  if (!line.depreciation.mappedLedgers.length)
    warnings.push("No depreciation ledger mapped (MAPPING.profitLossLines); " +
      "EBITDA adds back ₹0 depreciation — check mapping, not a guess. " +
      `Unmapped/other expense ledgers: ${unmappedExpenseLedgers.join(", ") || "none"}.`);
  else if (amt("depreciation") === 0)
    warnings.push("Depreciation is zero in this period (mapped ledgers: " +
      line.depreciation.mappedLedgers.map((l) => l.ledger).join(", ") + ").");
  if (!line.financeCosts.mappedLedgers.length)
    warnings.push("No finance-cost ledger mapped (MAPPING.profitLossLines); " +
      "EBITDA/interest-cover use ₹0 finance costs — check mapping. " +
      `Unmapped/other expense ledgers: ${unmappedExpenseLedgers.join(", ") || "none"}.`);
  else if (amt("financeCosts") === 0)
    warnings.push("Finance costs are zero in this period (mapped ledgers: " +
      line.financeCosts.mappedLedgers.map((l) => l.ledger).join(", ") + ").");
  if (amt("otherIncomeUnmapped") !== 0)
    warnings.push("Unmapped income ledgers present: " +
      line.otherIncomeUnmapped.ledgers.map((l) => l.ledger).join(", ") +
      " — counted in other income; map their group in MAPPING.");
  if (age.receivables.some((r) => r.undatedOpeningPaise)
      || age.payables.some((r) => r.undatedOpeningPaise))
    warnings.push("Receivables/payables include undated opening balances " +
      "(ageing buckets exclude them; see ageing report).");
  const pct = (num, den) => den ? round2(num / den * 100) : null;
  const ratio = (num, den) => den ? round2(num / den) : null;
  const days = (bal, flow) => flow ? round2(bal / flow * periodDays) : null;
  const money = (key, label, valuePaise, formula, included, extra = {}) =>
    ({ key, label, valuePaise, formatted: formatINR(valuePaise), unit: "paise",
       formula, included, warnings: [], ...extra });
  const derived = (key, label, value, unit, formula, included, reason, extra = {}) =>
    ({ key, label, value, valuePaise: null, formatted: value === null ? null
        : unit === "percent" ? `${value}%` : unit === "days" ? `${value} days` : String(value),
       unit, formula, included, reason: value === null ? reason : null,
       warnings: value === null ? [reason] : [], ...extra });
  const plInc = (...keys) => keys.flatMap((k) => line[k].ledgers);
  const kpis = [
    money("revenue", "Revenue", revenuePaise,
      "P&L line: Revenue from operations", plInc("revenueFromOperations")),
    money("grossProfit", "Gross profit", grossProfitPaise,
      "Revenue - Cost of materials consumed / contract cost",
      plInc("revenueFromOperations", "costOfMaterials")),
    derived("grossMarginPercent", "Gross margin %", pct(grossProfitPaise, revenuePaise),
      "percent", "Gross profit / Revenue x 100", [], "Revenue is zero; margin undefined (null)."),
    money("ebitda", "EBITDA (excl. other income)", ebitdaPaise,
      "PBT - Other income + Finance costs + Depreciation (other income excluded, default policy)",
      plInc("revenueFromOperations", "costOfMaterials", "employeeBenefits",
        "otherExpenses", "financeCosts", "depreciation"),
      { inputs: { pbtPaise, otherIncomePaise, financeCostsPaise: amt("financeCosts"),
          depreciationPaise: amt("depreciation"), otherIncomeExcluded: true,
          components: { otherIncome: plInc("otherIncome", "otherIncomeUnmapped"),
            financeCosts: plInc("financeCosts"), depreciation: plInc("depreciation"),
            taxExpense: plInc("taxExpense") } } }),
    money("ebitda_incl_other_income", "EBITDA (incl. other income)",
      ebitdaInclOtherIncomePaise,
      "PBT + Finance costs + Depreciation (other income included, already inside PBT; never added twice)",
      plInc("revenueFromOperations", "otherIncome", "otherIncomeUnmapped",
        "costOfMaterials", "employeeBenefits", "otherExpenses",
        "financeCosts", "depreciation"),
      { inputs: { pbtPaise, otherIncomePaise, financeCostsPaise: amt("financeCosts"),
          depreciationPaise: amt("depreciation"), otherIncomeExcluded: false } }),
    derived("ebitdaMarginPercent", "EBITDA margin %", pct(ebitdaPaise, revenuePaise),
      "percent", "EBITDA (excl. other income) / Revenue x 100", [], "Revenue is zero; margin undefined (null)."),
    money("ebit", "EBIT (excl. other income)", ebitPaise,
      "EBITDA (excl. other income) - Depreciation = PBT - Other income + Finance costs",
      plInc("financeCosts", "depreciation")),
    money("pbt", "Profit before tax", pbtPaise,
      "Total income - Expenses before tax (P&L report)", plInc(...pl.lines.map((l) => l.key))),
    money("pat", "Profit after tax", pl.totals.netProfitPaise,
      "PBT - Tax expense (P&L report net profit)", plInc("taxExpense")),
    derived("netMarginPercent", "Net margin %", pct(pl.totals.netProfitPaise, revenuePaise),
      "percent", "PAT / Revenue x 100", [], "Revenue is zero; margin undefined (null)."),
    money("cashAndBank", "Cash and bank", cashPaise,
      "Balance Sheet cash groups (Cash-in-Hand + Bank Accounts) as of period end",
      groupBalance(MAPPING.cashGroups, 1).ledgers),
    money("receivables", "Receivables", receivables.amountPaise,
      "Sundry Debtors closing balance as of period end", receivables.ledgers),
    money("payables", "Payables", payables.amountPaise,
      "Sundry Creditors closing balance as of period end (MSME split unavailable, F-29)",
      payables.ledgers),
    money("workingCapital", "Working capital", currentAssetsPaise - currentLiabilitiesPaise,
      "Current assets - Current liabilities (BS mapping classes)",
      [...bs.sections.currentAssets, ...bs.sections.currentLiabilities],
      { inputs: { currentAssetsPaise, currentLiabilitiesPaise } }),
    derived("currentRatio", "Current ratio", ratio(currentAssetsPaise, currentLiabilitiesPaise),
      "ratio", "Current assets (numerator) / Current liabilities (denominator), BS mapping classes",
      [...bs.sections.currentAssets.map((r) => ({ ...r, side: "numerator" })),
       ...bs.sections.currentLiabilities.map((r) => ({ ...r, side: "denominator" }))],
      "Current liabilities are zero; ratio undefined (null).",
      { inputs: { numeratorPaise: currentAssetsPaise,
          numeratorFormatted: formatINR(currentAssetsPaise),
          denominatorPaise: currentLiabilitiesPaise,
          denominatorFormatted: formatINR(currentLiabilitiesPaise),
          numeratorLedgers: bs.sections.currentAssets,
          denominatorLedgers: bs.sections.currentLiabilities,
          unclassifiedLedgers: bs.sections.unclassified,
          nonCurrentLedgers: [...bs.sections.nonCurrentAssets,
            ...bs.sections.nonCurrentLiabilities] } }),
    derived("dsoDays", "DSO (days)", days(receivables.amountPaise, revenuePaise),
      "days", `Receivables / Revenue x period days (${periodDays}, closing balance basis)`,
      receivables.ledgers, "Revenue is zero; DSO undefined (null)."),
    derived("dpoDays", "DPO (days)",
      days(payables.amountPaise, amt("costOfMaterials") + amt("otherExpenses")),
      "days", `Payables / (Cost of materials + Other expenses) x period days (${periodDays}); ` +
        "purchases not separate server-side until P2P (F-29)",
      payables.ledgers, "Cost base is zero; DPO undefined (null)."),
    money("debt", "Debt", debt.amountPaise,
      "Loans (Liability) + Secured Loans + Unsecured Loans closing balances", debt.ledgers),
    money("netDebt", "Net debt", debt.amountPaise - cashPaise,
      "Debt (Loans (Liability)+Secured+Unsecured loan groups) - Cash and bank (Cash-in-Hand+Bank Accounts)",
      [...debt.ledgers.map((l) => ({ ...l, side: "debt" })),
       ...groupBalance(MAPPING.cashGroups, 1).ledgers.map((l) => ({ ...l, side: "cash" }))],
      { inputs: { debtPaise: debt.amountPaise, cashAndBankPaise: cashPaise,
          debtLedgers: debt.ledgers,
          cashLedgers: groupBalance(MAPPING.cashGroups, 1).ledgers,
          excludedLedgers: figs.filter((g) => g.closingPaise !== 0
            && !["Loans (Liability)", "Secured Loans", "Unsecured Loans",
                 ...MAPPING.cashGroups].includes(g.ledger.groupName)
            && /loan|borrow|overdraft|lease|debenture|fixed deposit|\bfd\b|cash|bank/i
                 .test(g.ledger.name + " " + g.ledger.groupName))
            .map((g) => ({ ledgerId: g.ledger.id, ledger: g.ledger.name,
              group: g.ledger.groupName, root: g.ledger.root,
              closingPaise: g.closingPaise,
              reason: "name looks debt/cash-like but group is not in debt/cash mapping; excluded, not guessed" })),
          unclassifiedBsLedgers: bs.sections.unclassified } }),
    derived("interestCover", "Interest cover", ratio(ebitPaise, amt("financeCosts")),
      "ratio", "EBIT (excl. other income) / Finance costs", plInc("financeCosts"),
      "Finance costs are zero; interest cover undefined (null)."),
  ];
  return { kpis, warnings, periodDays,
    checks: { balanceSheetBalanced: bs.check.balanced,
      assetsPaise: bs.totals.assetsPaise,
      liabilitiesEquityPaise: bs.totals.liabilitiesEquityPaise },
    policy: { ebitdaDefault: "ebitda excludes other income; ebitda_incl_other_income also returned",
      dsoDpoBasis: "closing balance, period flow x period days",
      netDebtDefinition: "all loan-group balances - cash and bank" } };
}
function kpisReport(ds, f) {
  const main = computeKpis(ds, f);
  if (f.comparative) {
    const cf = comparativeRange(f);
    const prev = Object.fromEntries(computeKpis(ds, cf).kpis.map((k) => [k.key, k]));
    for (const k of main.kpis) {
      const p = prev[k.key];
      const cur = k.valuePaise !== null ? k.valuePaise : k.value;
      const old = p ? (p.valuePaise !== null ? p.valuePaise : p.value) : null;
      k.comparative = { from: cf.from, to: cf.to,
        valuePaise: p ? p.valuePaise : null, value: p ? p.value : null,
        change: (cur === null || old === null) ? null : cur - old,
        changePercent: (cur === null || !old) ? null : round2((cur - old) / Math.abs(old) * 100) };
    }
  }
  return { period: { from: f.from, to: f.to, fy: f.fy }, ...main,
    note: "KPIs computed server-side from P&L/BS/ageing outputs (same MAPPING); " +
      "figures are management information, books not audit-ready." };
}
const KPI_KEYS = ["revenue","grossProfit","grossMarginPercent","ebitda","ebitda_incl_other_income",
  "ebitdaMarginPercent","ebit","pbt","pat","netMarginPercent","cashAndBank",
  "receivables","payables","workingCapital","currentRatio","dsoDays","dpoDays",
  "debt","netDebt","interestCover"];
function metricValue(ds, f, metric) {
  const kpi = computeKpis(ds, f).kpis.find((k) => k.key === metric);
  if (kpi) return kpi;
  const pl = profitLoss(ds, { ...f, comparative: false });
  const line = pl.lines.find((l) => l.key === metric);
  if (line) return { key: line.key, label: line.label, valuePaise: line.amountPaise,
    formatted: formatINR(line.amountPaise), unit: "paise",
    formula: `P&L line: ${line.label}`, included: line.ledgers, warnings: [] };
  throw new HttpError(400, `Unknown metric "${metric}". KPI keys: ${KPI_KEYS.join(", ")}; ` +
    `or a P&L line key: ${pl.lines.map((l) => l.key).join(", ")}`);
}
function comparePeriods(ds, f) {
  for (const k of ["fromA", "toA", "fromB", "toB"])
    if (!f[k] || !DATE_RE.test(f[k]))
      throw new HttpError(400, `compare-periods needs ${k} (YYYY-MM-DD)`);
  if (!f.metric) throw new HttpError(400, "compare-periods needs metric");
  const a = metricValue(ds, { ...f, from: f.fromA, to: f.toA, comparative: false }, f.metric);
  const b = metricValue(ds, { ...f, from: f.fromB, to: f.toB, comparative: false }, f.metric);
  const val = (k) => k.valuePaise !== null && k.valuePaise !== undefined ? k.valuePaise : k.value;
  const change = (val(a) === null || val(b) === null) ? null : val(b) - val(a);
  const movers = (() => {
    const move = (from, to) => Object.fromEntries(
      ledgerFigures(ds, { ...f, from, to }).map((g) => [g.ledger.id,
        { ledger: g.ledger.name, group: g.ledger.groupName, root: g.ledger.root,
          movementPaise: g.periodDebitPaise - g.periodCreditPaise }]));
    const ma = move(f.fromA, f.toA), mb = move(f.fromB, f.toB);
    return Object.keys({ ...ma, ...mb }).map((id) => ({
      ledger: (mb[id] || ma[id]).ledger, group: (mb[id] || ma[id]).group,
      root: (mb[id] || ma[id]).root,
      periodAMovementPaise: ma[id] ? ma[id].movementPaise : 0,
      periodBMovementPaise: mb[id] ? mb[id].movementPaise : 0,
      changePaise: (mb[id] ? mb[id].movementPaise : 0) - (ma[id] ? ma[id].movementPaise : 0) }))
      .filter((r) => r.changePaise !== 0)
      .sort((x, y) => Math.abs(y.changePaise) - Math.abs(x.changePaise)).slice(0, 10);
  })();
  return { metric: f.metric,
    periodA: { from: f.fromA, to: f.toA, ...a },
    periodB: { from: f.fromB, to: f.toB, ...b },
    change, changeFormatted: a.unit === "paise" ? formatINR(change) : null,
    changePercent: (change === null || !val(a)) ? null
      : round2(change / Math.abs(val(a)) * 100),
    topMovers: movers,
    note: "Movers = ledger period movement (Dr-Cr) change B-A, top 10 by absolute change." };
}
function trend(ds, f) {
  if (!f.metric) throw new HttpError(400, "trend needs metric");
  const fy = f.fy || (() => { const y = Number(f.from.slice(0, 4));
    return `${y}-${String(y + 1).slice(2)}`; })();
  const startYear = Number(fyRange(fy).from.slice(0, 4));
  const series = [];
  for (let i = 0; i < 12; i++) {
    const y = startYear + Math.floor((3 + i) / 12), m = ((3 + i) % 12) + 1;
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const k = metricValue(ds, { ...f, from, to, fy, comparative: false }, f.metric);
    series.push({ month: from.slice(0, 7), from, to,
      valuePaise: k.valuePaise !== undefined ? k.valuePaise : null,
      value: k.value !== undefined ? k.value : null, formatted: k.formatted });
  }
  return { metric: f.metric, fy, series,
    note: "Flow KPIs per month; balance KPIs as of month end (closing balance)." };
}
function dashboard(ds, f) {
  const kind = f.kind || "executive";
  if (kind === "executive") {
    const k = kpisReport(ds, f), age = ageing(ds, f);
    return { kind, available: true, kpis: k.kpis, warnings: k.warnings,
      ageingTotals: age.totals, policy: k.policy,
      gst: gstSummary(ds, f).totals, tds: tdsSummary(ds, f).totals,
      note: "Executive payload from server reports (KPIs + ageing + GST/TDS GL totals)." };
  }
  if (kind === "controller") {
    const v = verify(ds, f);
    return { kind, available: true, verify: v,
      controlReconciliation: controlReconciliation(ds, f),
      booksStatus: v.booksStatus,
      note: "Controller payload: verify checks + control reconciliation; " +
        "not-verifiable controls stay visible (F-19)." };
  }
  if (kind === "approvals-audit" || kind === "approvals") {
    const v = verify(ds, f);
    return { kind: "approvals-audit", available: false,
      reason: "Pending-approvals queue is not exposed by a read-only API yet " +
        "(draft vouchers/change requests are not in the report dataset); " +
        "audit-chain status below is real, approvals list is not fabricated.",
      auditChain: v.auditChain, booksStatus: v.booksStatus };
  }
  throw new HttpError(400, "kind must be executive, controller or approvals-audit");
}
const REPORTS = { "trial-balance": trialBalance, "profit-loss": profitLoss,
  "balance-sheet": balanceSheet, "cash-flow": cashFlow, "ledger": ledgerReport,
  "group-summary": groupSummary, "day-book": dayBook, "ageing": ageing,
  "gst-summary": gstSummary, "tds-summary": tdsSummary, "p2p-summary": p2pSummary,
  "control-reconciliation": controlReconciliation, "verify": verify,
  "kpis": kpisReport, "compare-periods": comparePeriods, "trend": trend,
  "dashboard": dashboard };

module.exports = { MAPPING, VISIBILITY, BASIC_REPORTS, IND_AS_ONLY_ITEMS, OPEN_FINDINGS, parseFilters,
  datasetFromStore, fetchDataset, ledgerFigures, REPORTS, KPI_KEYS, formatINR,
  trialBalance, profitLoss, balanceSheet, cashFlow, verify, kpisReport,
  comparePeriods, trend, dashboard };
