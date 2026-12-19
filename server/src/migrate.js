"use strict";
/* Migrate a Nexora localStorage JSON export into the server store.
   All-or-nothing: validates first (Round 1 F-05 rules), then inserts inside
   one transaction and prints TB/BS/P&L before vs after in paise. */
const { HttpError, uid, GROUP_ROOT, CONTROL_NAMES, postJournal, reports } = require("./core");

const toPaise = (state, v) => state.moneyUnit === "paise"
  ? Math.round(Number(v) || 0) : Math.round((Number(v) || 0) * 100);

/* Expand a frontend voucher to journal lines (same model as app.js). */
function expandVoucher(state, v, ledgerByName, ledgerById) {
  if (Array.isArray(v.lines) && v.lines.length)
    return v.lines.map((l) => ({ ledgerId: l.ledgerId,
      debitPaise: toPaise(state, l.debit ?? l.debitPaise ?? 0),
      creditPaise: toPaise(state, l.credit ?? l.creditPaise ?? 0) }));
  const amt = toPaise(state, v.amount), gst = Math.round(amt * (v.gstRate || 0) / 100),
    tds = Math.round(amt * (v.tdsRate || 0) / 100), net = amt + gst - tds;
  const L = (name) => ledgerByName(name).id;
  if (v.type === "Receipt") return [
    { ledgerId: v.debitLedgerId, debitPaise: net, creditPaise: 0 },
    ...(tds ? [{ ledgerId: L("TDS Receivable"), debitPaise: tds, creditPaise: 0 }] : []),
    { ledgerId: v.creditLedgerId, debitPaise: 0, creditPaise: amt },
    ...(gst ? [{ ledgerId: L("GST Payable"), debitPaise: 0, creditPaise: gst }] : [])];
  if (v.type === "Payment") return [
    { ledgerId: v.debitLedgerId, debitPaise: amt, creditPaise: 0 },
    ...(gst ? [{ ledgerId: L("Input GST"), debitPaise: gst, creditPaise: 0 }] : []),
    ...(tds ? [{ ledgerId: L("TDS Payable"), debitPaise: 0, creditPaise: tds }] : []),
    { ledgerId: v.creditLedgerId, debitPaise: 0, creditPaise: net }];
  return [{ ledgerId: v.debitLedgerId, debitPaise: amt, creditPaise: 0 },
          { ledgerId: v.creditLedgerId, debitPaise: 0, creditPaise: amt }];
}
function validateExport(state) {
  const errors = [];
  if (!state || typeof state !== "object") return ["export is not an object"];
  const ledgerIds = new Set((state.ledgers || []).map((l) => l.id));
  const companyIds = new Set((state.companies || []).map((c) => c.id));
  const seen = new Set();
  for (const v of state.vouchers || []) {
    if (!companyIds.has(v.companyId)) errors.push(`voucher ${v.number}: unknown company`);
    const key = `${v.companyId}|${v.number}`;
    if (seen.has(key)) errors.push(`duplicate voucher number ${v.number}`);
    seen.add(key);
    for (const id of [v.debitLedgerId, v.creditLedgerId])
      if (id && !ledgerIds.has(id)) errors.push(`voucher ${v.number}: orphan ledger ${id}`);
    for (const l of v.lines || []) {
      if (!ledgerIds.has(l.ledgerId)) errors.push(`voucher ${v.number}: orphan line ledger`);
      const d = Number(l.debit ?? l.debitPaise ?? 0), c = Number(l.credit ?? l.creditPaise ?? 0);
      if (d < 0 || c < 0) errors.push(`voucher ${v.number}: negative line`);
      if (d > 0 && c > 0) errors.push(`voucher ${v.number}: both-sided line`);
      if (d === 0 && c === 0) errors.push(`voucher ${v.number}: zero line`);
    }
  }
  return errors;
}
/* Before totals computed straight from the export (independent path). */
function beforeTotals(state) {
  const fake = { companies: [], ledgers: [], vouchers: [], journalLines: [] };
  const byName = new Map();
  for (const c of state.companies || []) fake.companies.push({ id: c.id });
  for (const l of state.ledgers || []) {
    const row = { id: l.id, companyId: (state.companies[0] || {}).id, name: l.name,
      groupName: l.group, root: GROUP_ROOT[l.group] || "Assets",
      openingBalancePaise: toPaise(state, l.openingBalance), openingType: l.openingType || "Dr" };
    fake.ledgers.push(row); byName.set(l.name, row);
  }
  const ensure = (name) => { if (!byName.has(name)) {
    const row = { id: "mig-" + name, companyId: fake.companies[0].id, name,
      groupName: "Duties & Taxes", root: "Liabilities", openingBalancePaise: 0, openingType: "Cr" };
    fake.ledgers.push(row); byName.set(name, row); } return byName.get(name); };
  // ledgers are company-less in the frontend; reports() is per company, so
  // compute all-company totals by temporarily attributing to first company
  // and including every voucher (frontend opening balances are global too).
  for (const v of state.vouchers || []) {
    if (v.status === "Draft") continue;
    fake.vouchers.push({ id: v.id, companyId: fake.companies[0].id, status: v.status || "Posted" });
    for (const line of expandVoucher(state, v, ensure))
      fake.journalLines.push({ voucherId: v.id, ...line });
  }
  return reports(fake, fake.companies[0].id);
}
function migrateExport(store, actor, state) {
  const errors = validateExport(state);
  if (errors.length) { const e = new HttpError(400, "Import rejected (all-or-nothing)");
    e.errors = errors; throw e; }
  const before = beforeTotals(state);
  store.transaction(() => {
    for (const c of state.companies || [])
      if (!store.companies.some((x) => x.id === c.id))
        store.companies.push({ id: c.id, code: c.code || c.id, name: c.name,
          gstin: c.gstin || null, pan: c.panNo || null, state: c.state || null,
          framework: c.framework === 'Ind AS' ? 'Ind AS' : 'AS' });
    const firstCompany = (state.companies[0] || {}).id;
    // Frontend ledgers are global; server ledgers are per-company: copy per company.
    const remap = new Map();
    for (const c of state.companies || []) for (const l of state.ledgers || []) {
      const id = `${l.id}@${c.id}`; remap.set(`${c.id}|${l.id}`, id);
      if (!store.ledgers.some((x) => x.id === id))
        store.ledgers.push({ id, companyId: c.id, name: l.name,
          groupName: l.group, root: GROUP_ROOT[l.group] || "Assets",
          isControl: Boolean(l.isControl) || CONTROL_NAMES.has(l.name),
          active: !l.deleted && l.status !== "Inactive",
          openingBalancePaise: c.id === firstCompany ? toPaise(state, l.openingBalance) : 0,
          openingType: l.openingType || "Dr" });
    }
    const byNameFor = (companyId) => (name) => {
      let row = store.ledgers.find((x) => x.name === name && x.companyId === companyId);
      if (!row) { row = { id: `mig-${name}@${companyId}`, companyId, name,
        groupName: "Duties & Taxes", root: "Liabilities", isControl: true, active: true,
        openingBalancePaise: 0, openingType: "Cr" }; store.ledgers.push(row); }
      return row; };
    for (const v of state.vouchers || []) {
      if (v.status === "Draft") continue;
      const m = String(v.number || "JV-1").match(/^([A-Z]+)-?(\d+)$/i);
      const lines = expandVoucher(state, v, byNameFor(v.companyId))
        .map((l) => ({ ...l, ledgerId: remap.get(`${v.companyId}|${l.ledgerId}`) || l.ledgerId }));
      postJournal(store, actor, { companyId: v.companyId, date: v.date,
        series: m ? m[1].toUpperCase() : "JV", number: m ? Number(m[2]) : undefined,
        type: v.type, narration: v.narration || "", source: "migration",
        idempotencyKey: `import:${v.id}`, lines });
    }
    store.audit(actor, "import.restore", "books", null, null,
      { vouchers: (state.vouchers || []).length });
  });
  const per = (state.companies || []).map((c) => reports(store, c.id));
  const agg = (fn) => per.reduce((s, r) => s + fn(r), 0);
  const after = { trialBalance: { totalDebitPaise: agg((r) => r.trialBalance.totalDebitPaise),
      totalCreditPaise: agg((r) => r.trialBalance.totalCreditPaise) },
    profitLoss: { netProfitPaise: agg((r) => r.profitLoss.netProfitPaise) },
    balanceSheet: { assetsPaise: agg((r) => r.balanceSheet.assetsPaise),
      liabilitiesEquityRetainedPaise: agg((r) => r.balanceSheet.liabilitiesEquityRetainedPaise) } };
  const diff = {
    tbDebitPaise: after.trialBalance.totalDebitPaise - before.trialBalance.totalDebitPaise,
    tbCreditPaise: after.trialBalance.totalCreditPaise - before.trialBalance.totalCreditPaise,
    assetsPaise: after.balanceSheet.assetsPaise - before.balanceSheet.assetsPaise,
    netProfitPaise: after.profitLoss.netProfitPaise - before.profitLoss.netProfitPaise };
  return { before, after, diff };
}
module.exports = { validateExport, migrateExport, expandVoucher, beforeTotals };
