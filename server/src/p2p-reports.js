"use strict";
/* P7: server-side P2P reports (17), worklists, dashboard, full doc flow.
   Read-only over the P2-P6 server documents + GL journal lines.
   Every report ties to its GL control ledger where one exists and
   reports the difference honestly (opening/manual entries can differ).
   Amounts are integer paise. Statutory items VERIFY WITH CA. */
const { HttpError, csvCell } = require("./core");
const p2p = require("./p2p");

const REPORTS = [
  ["po-register", "PO register / open PO"],
  ["pr-to-bill-trace", "PR-to-Bill trace"],
  ["grir-ageing", "GR/IR (GRNI) & ageing"],
  ["pending-deliveries", "Pending deliveries / vendor delivery performance"],
  ["blocked-invoices", "Blocked invoices"],
  ["three-way-exceptions", "3-way match exceptions"],
  ["vendor-ledger-ageing", "Vendor ledger & ageing"],
  ["msme-dues", "MSME dues & 43B(h) risk"],
  ["purchase-itc-register", "Purchase register (GST) & ITC register"],
  ["tds-deducted", "TDS deducted (vendor/section-wise)"],
  ["spend-analysis", "Spend analysis"],
  ["budget-commitment-actual", "Budget vs commitment vs actual"],
  ["retention-sd-advances", "Retention, SD & advances"],
  ["cycle-time", "Procurement cycle time"],
  ["sod-override-log", "SoD & override log"],
  ["compliance-review", "Compliance Masters 90-day review"],
  ["rule37-itc", "Rule 37 (180-day ITC ageing & reversal)"],
];
const TITLES = Object.fromEntries(REPORTS);
const POSTED_BILL = ["POSTED", "POSTED_BLOCKED", "RELEASED", "PARTIALLY_PAID", "PAID"];
const OPEN_BILL = ["POSTED", "RELEASED", "PARTIALLY_PAID"];
const dayMs = 86400000;
const today = () => new Date().toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);
const addDays = (d, n) => new Date(Date.parse(d) + n * dayMs).toISOString().slice(0, 10);
const qty = (v) => Number(v || 0);
const sum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
function bucket(ageDays) {
  if (ageDays <= 30) return "0-30"; if (ageDays <= 60) return "31-60";
  if (ageDays <= 90) return "61-90"; if (ageDays <= 180) return "91-180";
  return "180+";
}
const BUCKETS = ["0-30", "31-60", "61-90", "91-180", "180+"];

function ctx(store, companyId, q = {}) {
  p2p.ensureP2P(store);
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(q.asOf || "") ? q.asOf : today();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || "") ? q.from : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || "") ? q.to : asOf;
  const inRange = (d) => d && (!from || d >= from) && d <= to;
  const mine = (rows) => (rows || []).filter((x) => x.companyId === companyId && !x.isDeleted
    && (!q.branchId || !x.branchId || x.branchId === q.branchId)
    && (!q.vendorId || !x.vendorId || x.vendorId === q.vendorId));
  const vendors = new Map(mine(store.p2pVendors).map((v) => [v.id, v]));
  const branches = new Map(mine(store.p2pBranches).map((b) => [b.id, b]));
  const vName = (id) => { const v = vendors.get(id); return v ? `${v.code} · ${v.name}` : null; };
  const bCode = (id) => { const b = branches.get(id); return b ? b.code : null; };
  /* GL balances (Dr positive) from posted/reversed vouchers + openings */
  const posted = new Set(store.vouchers.filter((v) => v.companyId === companyId
    && v.status !== "Draft" && v.date <= asOf).map((v) => v.id));
  const gl = new Map();
  for (const l of store.ledgers.filter((x) => x.companyId === companyId))
    gl.set(l.name, (l.openingType === "Dr" ? 1 : -1) * (l.openingBalancePaise || 0));
  const ledgerName = new Map(store.ledgers.map((l) => [l.id, l.name]));
  for (const line of store.journalLines) if (posted.has(line.voucherId)) {
    const name = ledgerName.get(line.ledgerId);
    if (name) gl.set(name, (gl.get(name) || 0) + line.debitPaise - line.creditPaise);
  }
  const glCr = (names) => -names.reduce((s, n) => s + (gl.get(n) || 0), 0); // credit balance +
  const glDr = (names) => names.reduce((s, n) => s + (gl.get(n) || 0), 0);
  const tie = (label, reportPaise, glPaise) => ({ label, reportPaise, glPaise,
    differencePaise: reportPaise - glPaise, tied: reportPaise === glPaise,
    note: reportPaise === glPaise ? "Ties to GL control ledger."
      : "Difference vs GL (opening balances / manual or non-P2P entries / notes timing) — investigate, do not force." });
  return { store, companyId, q, asOf, from, to, inRange, mine, vendors, branches,
    vName, bCode, gl, glCr, glDr, tie,
    prs: mine(store.p2pPrs), prItems: mine(store.p2pPrItems),
    pos: mine(store.p2pPos), poItems: mine(store.p2pPoItems),
    grns: mine(store.p2pGrns), grnItems: mine(store.p2pGrnItems),
    ses: mine(store.p2pSes), sesItems: mine(store.p2pSesItems),
    bills: mine(store.p2pBills), billItems: mine(store.p2pBillItems),
    notes: mine(store.p2pNotes), payments: mine(store.p2pPayments),
    allocs: mine(store.p2pPaymentAllocs), retention: mine(store.p2pRetentionLedger),
    budgets: mine(store.p2pBudgets), inventory: mine(store.p2pInventory) };
}
const openPaise = (b) => Math.max(0, (b.netPayablePaise || 0) - (b.paidAmountPaise || 0));
const poItemValue = (it, qnty) => Math.round((it.netPricePaise || 0) * qnty / (qty(it.priceUnit) || 1));

function build(name, c) {
  const { asOf } = c;
  switch (name) {
  case "po-register": {
    const rows = c.pos.filter((p) => c.inRange(p.date)).map((p) => {
      const items = c.poItems.filter((i) => i.poId === p.id);
      const openQty = items.reduce((s, i) => s + Math.max(0, qty(i.qty) - qty(i.receivedQty)), 0);
      const openValuePaise = items.reduce((s, i) =>
        s + poItemValue(i, Math.max(0, qty(i.qty) - qty(i.receivedQty))), 0);
      return { po: p.number || p.tmpNumber, date: p.date, vendor: c.vName(p.vendorId),
        branch: c.bCode(p.branchId), docType: p.docType, status: p.status,
        taxablePaise: p.taxablePaise || 0, gstPaise: (p.cgstPaise || 0) + (p.sgstPaise || 0) + (p.igstPaise || 0),
        totalPaise: p.totalPaise || 0, openQty, openValuePaise,
        projectId: p.projectId || null };
    });
    return { rows, totals: { count: rows.length, totalPaise: sum(rows, "totalPaise"),
      openValuePaise: sum(rows, "openValuePaise") } };
  }
  case "pr-to-bill-trace": {
    const rows = [];
    for (const pr of c.prs) for (const it of c.prItems.filter((i) => i.prId === pr.id)) {
      const poItems = c.poItems.filter((i) => i.prItemId === it.id);
      const chain = { pr: pr.number || pr.tmpNumber, prStatus: pr.status,
        item: it.shortText, requestedQty: qty(it.qty), uom: it.uom,
        orderedQty: qty(it.orderedQty), openQty: qty(it.openQty),
        pos: [], grns: [], bills: [], payments: [] };
      for (const pi of poItems) {
        const po = c.pos.find((p) => p.id === pi.poId);
        if (po) chain.pos.push(`${po.number || po.tmpNumber} (${po.status})`);
        for (const gi of c.grnItems.filter((g) => g.poItemId === pi.id)) {
          const g = c.grns.find((x) => x.id === gi.grnId);
          if (g) chain.grns.push(`${g.number || g.tmpNumber} (${g.status})`);
        }
        for (const bi of c.billItems.filter((b) => b.poItemId === pi.id)) {
          const b = c.bills.find((x) => x.id === bi.billId);
          if (b && !chain.bills.includes(b.number || b.tmpNumber)) {
            chain.bills.push(b.number || b.tmpNumber);
            for (const a of c.allocs.filter((x) => x.billId === b.id)) {
              const pay = c.payments.find((x) => x.id === a.paymentId);
              if (pay) chain.payments.push(pay.number || pay.tmpNumber);
            }
          }
        }
      }
      rows.push({ ...chain, pos: chain.pos.join(", ") || null,
        grns: chain.grns.join(", ") || null, bills: chain.bills.join(", ") || null,
        payments: chain.payments.join(", ") || null,
        stage: chain.payments.length ? "PAID/PART-PAID" : chain.bills.length ? "BILLED"
          : chain.grns.length ? "RECEIVED" : chain.pos.length ? "ORDERED" : "PR ONLY" });
    }
    return { rows, totals: { count: rows.length } };
  }
  case "grir-ageing": {
    const rows = [];
    for (const it of c.poItems) {
      const po = c.pos.find((p) => p.id === it.poId);
      if (!po || ["DRAFT", "CANCELLED", "REJECTED"].includes(po.status)) continue;
      const uninvoicedQty = qty(it.receivedQty) - qty(it.invoicedQty);
      if (uninvoicedQty <= 0) continue;
      const lastGrn = c.grns.filter((g) => g.poId === po.id && g.status === "POSTED")
        .sort((a, b) => String(b.postingDate).localeCompare(String(a.postingDate)))[0];
      const since = lastGrn ? lastGrn.postingDate : po.date;
      const ageDays = Math.max(0, daysBetween(since, asOf));
      rows.push({ po: po.number || po.tmpNumber, vendor: c.vName(po.vendorId),
        item: it.shortText, uninvoicedQty, uom: it.uom,
        valuePaise: poItemValue(it, uninvoicedQty), since, ageDays, bucket: bucket(ageDays) });
    }
    const total = sum(rows, "valuePaise");
    return { rows, totals: { valuePaise: total,
        buckets: Object.fromEntries(BUCKETS.map((b) =>
          [b, rows.filter((r) => r.bucket === b).reduce((s, r) => s + r.valuePaise, 0)])) },
      tieOut: c.tie("GRNI - Goods Received Not Invoiced (Cr)", total,
        c.glCr(["GRNI - Goods Received Not Invoiced"])) };
  }
  case "pending-deliveries": {
    const rows = [];
    for (const it of c.poItems) {
      const po = c.pos.find((p) => p.id === it.poId);
      if (!po || !["APPROVED", "SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(po.status)) continue;
      const openQty = qty(it.qty) - qty(it.receivedQty);
      if (openQty <= 0) continue;
      const overdueDays = it.deliveryDate ? daysBetween(it.deliveryDate, asOf) : 0;
      rows.push({ po: po.number || po.tmpNumber, vendor: c.vName(po.vendorId),
        item: it.shortText, openQty, uom: it.uom, deliveryDate: it.deliveryDate,
        overdueDays: Math.max(0, overdueDays), overdue: overdueDays > 0,
        openValuePaise: poItemValue(it, openQty) });
    }
    const byVendor = {};
    for (const g of c.grns.filter((x) => x.status === "POSTED")) {
      const v = byVendor[g.vendorId] = byVendor[g.vendorId] ||
        { vendor: c.vName(g.vendorId), grns: 0, onTime: 0, late: 0, rejectedQty: 0, acceptedQty: 0 };
      v.grns++;
      const po = c.pos.find((p) => p.id === g.poId);
      const due = po && c.poItems.filter((i) => i.poId === po.id)
        .map((i) => i.deliveryDate).filter(Boolean).sort()[0];
      if (due) { if (g.postingDate <= due) v.onTime++; else v.late++; }
      for (const gi of c.grnItems.filter((i) => i.grnId === g.id)) {
        v.acceptedQty += qty(gi.acceptedQty); v.rejectedQty += qty(gi.rejectedQty);
      }
    }
    return { rows, totals: { openLines: rows.length,
        overdueLines: rows.filter((r) => r.overdue).length,
        openValuePaise: sum(rows, "openValuePaise") },
      vendorPerformance: Object.values(byVendor).map((v) => ({ ...v,
        onTimePercent: v.onTime + v.late ? Math.round(1000 * v.onTime / (v.onTime + v.late)) / 10 : null })) };
  }
  case "blocked-invoices": {
    const rows = c.bills.filter((b) => b.status === "POSTED_BLOCKED" || b.paymentHold)
      .map((b) => ({ bill: b.number || b.tmpNumber, vendor: c.vName(b.vendorId),
        vendorInvoiceNo: b.vendorInvoiceNo, postingDate: b.postingDate,
        grossPaise: b.grossPaise || 0, netPayablePaise: b.netPayablePaise || 0,
        status: b.status, paymentHold: !!b.paymentHold,
        blockReasons: (b.blockReasons || []).join(", ") || null,
        ageDays: Math.max(0, daysBetween(b.postingDate, asOf)) }));
    return { rows, totals: { count: rows.length, grossPaise: sum(rows, "grossPaise") } };
  }
  case "three-way-exceptions": {
    const rows = c.bills.filter((b) => POSTED_BILL.includes(b.status)
      && ((b.variancePaise || 0) !== 0 || (b.blockReasons || []).length || (b.warnings || []).length))
      .map((b) => ({ bill: b.number || b.tmpNumber, vendor: c.vName(b.vendorId),
        status: b.status, poValuePaise: b.poValuePaise || 0, basicPaise: b.basicPaise || 0,
        variancePaise: b.variancePaise || 0,
        variancePercent: b.poValuePaise ? Math.round(10000 * (b.variancePaise || 0) / b.poValuePaise) / 100 : null,
        blockReasons: (b.blockReasons || []).join(", ") || null,
        warnings: (b.warnings || []).join("; ") || null }));
    return { rows, totals: { count: rows.length, variancePaise: sum(rows, "variancePaise") } };
  }
  case "vendor-ledger-ageing": {
    const rows = [];
    for (const v of c.vendors.values()) {
      const bills = c.bills.filter((b) => b.vendorId === v.id && OPEN_BILL.includes(b.status));
      const buckets = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
      let open = 0, overdue = 0;
      for (const b of bills) {
        const o = openPaise(b); open += o;
        const age = Math.max(0, daysBetween(b.dueDate || b.postingDate, asOf));
        buckets[bucket(age)] += o;
        if (b.dueDate && b.dueDate < asOf) overdue += o;
      }
      const advancesPaise = c.payments.filter((p) => p.vendorId === v.id
        && p.docType === "PAY-ADV" && ["POSTED", "CLEARED"].includes(p.status))
        .reduce((s, p) => s + (p.advanceBalancePaise || 0), 0);
      const retentionPaise = c.retention.filter((r) => r.vendorId === v.id
        && r.docType === "RETENTION").reduce((s, r) => s + (r.balancePaise || 0), 0);
      if (open || advancesPaise || retentionPaise)
        rows.push({ vendor: `${v.code} · ${v.name}`, msme: !!v.msme,
          openBills: bills.length, openPaise: open, overduePaise: overdue,
          buckets, advancesPaise, retentionPaise,
          netExposurePaise: open + retentionPaise - advancesPaise });
    }
    const total = sum(rows, "openPaise");
    return { rows, totals: { openPaise: total, overduePaise: sum(rows, "overduePaise"),
        advancesPaise: sum(rows, "advancesPaise"), retentionPaise: sum(rows, "retentionPaise") },
      tieOut: c.tie("Trade Payables (Cr) vs open bills", total,
        c.glCr(["Trade Payables", "Vendor Payable"])) };
  }
  case "msme-dues": {
    const rows = c.bills.filter((b) => OPEN_BILL.includes(b.status))
      .map((b) => { const v = c.vendors.get(b.vendorId); return { b, v }; })
      .filter(({ v }) => v && v.msme)
      .map(({ b, v }) => ({ bill: b.number || b.tmpNumber, vendor: `${v.code} · ${v.name}`,
        msmeType: v.msmeType || null, udyam: v.udyamNumber || null,
        writtenAgreement: v.hasWrittenAgreement !== false,
        invoiceDate: b.vendorInvoiceDate, msmeDueDate: b.msmeDueDate || b.dueDate,
        openPaise: openPaise(b),
        daysToDue: b.msmeDueDate ? daysBetween(asOf, b.msmeDueDate) : null,
        risk: b.msmeDueDate && b.msmeDueDate < asOf ? "OVERDUE 43B(h) RISK"
          : b.msmeDueDate && daysBetween(asOf, b.msmeDueDate) <= 7 ? "DUE IN 7 DAYS" : "OK" }));
    return { rows, totals: { count: rows.length, openPaise: sum(rows, "openPaise"),
        overduePaise: rows.filter((r) => r.risk.startsWith("OVERDUE"))
          .reduce((s, r) => s + r.openPaise, 0) },
      note: "MSME 45d written agreement / 15d without; 43B(h) disallowance risk — VERIFY WITH CA." };
  }
  case "purchase-itc-register": {
    const rows = [];
    for (const b of c.bills.filter((x) => POSTED_BILL.includes(x.status) && c.inRange(x.postingDate)))
      for (const it of c.billItems.filter((i) => i.billId === b.id))
        rows.push({ bill: b.number || b.tmpNumber, vendor: c.vName(b.vendorId),
          vendorGstin: (c.vendors.get(b.vendorId) || {}).gstin || null,
          vendorInvoiceNo: b.vendorInvoiceNo, invoiceDate: b.vendorInvoiceDate,
          postingDate: b.postingDate, item: it.shortText, hsnSac: it.hsnSac,
          basicPaise: it.basicPaise || 0, cgstPaise: it.cgstPaise || 0,
          sgstPaise: it.sgstPaise || 0, igstPaise: it.igstPaise || 0,
          gstPaise: it.gstPaise || 0, itcEligibility: it.itcEligibility,
          eligibleGstPaise: it.eligibleGstPaise || 0, blockedGstPaise: it.blockedGstPaise || 0,
          rcm: !!b.isRcm, irn: b.irn || null });
    const noteEligible = c.notes.filter((n) => n.status === "POSTED" && n.docType !== "SUB-DR")
      .reduce((s, n) => s + (n.eligibleGstPaise || 0), 0);
    const subDrEligible = c.notes.filter((n) => n.status === "POSTED" && n.docType === "SUB-DR")
      .reduce((s, n) => s + (n.eligibleGstPaise || 0), 0);
    const netEligible = sum(rows, "eligibleGstPaise") - noteEligible + subDrEligible;
    return { rows, totals: { basicPaise: sum(rows, "basicPaise"),
        gstPaise: sum(rows, "gstPaise"), eligibleGstPaise: sum(rows, "eligibleGstPaise"),
        blockedGstPaise: sum(rows, "blockedGstPaise"), netEligibleGstPaise: netEligible },
      tieOut: c.tie("Input CGST+SGST+IGST (Dr) vs net eligible ITC", netEligible,
        c.glDr(["Input CGST", "Input SGST", "Input IGST", "Input GST"])) };
  }
  case "tds-deducted": {
    const rows = [];
    for (const t of c.mine(c.store.p2pBillTdsBreakup)) {
      const b = c.bills.find((x) => x.id === t.billId);
      if (b && !POSTED_BILL.includes(b.status)) continue;
      rows.push({ source: "BILL", doc: b ? (b.number || b.tmpNumber) : t.billId,
        vendor: c.vName(t.vendorId), section: t.section, rateType: t.rateType,
        basePaise: t.basePaise || 0, ratePercent: t.ratePercent, taxPaise: t.taxPaise || 0,
        date: b ? b.postingDate : null });
    }
    for (const p of c.payments.filter((x) => ["POSTED", "CLEARED"].includes(x.status)
        && (x.tdsPaise || 0) > 0))
      rows.push({ source: p.docType, doc: p.number || p.tmpNumber, vendor: c.vName(p.vendorId),
        section: p.tdsSection || null, rateType: "PAYMENT",
        basePaise: p.tdsBaseCoveredPaise || p.amountPaise || 0,
        ratePercent: null, taxPaise: p.tdsPaise || 0, date: p.postingDate });
    const bySection = {};
    for (const r of rows) { const k = r.section || "(none)";
      bySection[k] = bySection[k] || { section: k, basePaise: 0, taxPaise: 0, count: 0 };
      bySection[k].basePaise += r.basePaise; bySection[k].taxPaise += r.taxPaise; bySection[k].count++; }
    const total = sum(rows, "taxPaise");
    return { rows, bySection: Object.values(bySection),
      totals: { basePaise: sum(rows, "basePaise"), taxPaise: total },
      tieOut: c.tie("TDS Payable (Cr) vs deducted (before challan deposits)", total,
        c.glCr(["TDS Payable"])),
      note: "Challan deposit / return filing is F-31 Phase-2; GL tie differs once deposits post. VERIFY WITH CA." };
  }
  case "spend-analysis": {
    const byVendor = {}, byMonth = {}, byBranch = {};
    for (const b of c.bills.filter((x) => POSTED_BILL.includes(x.status) && c.inRange(x.postingDate))) {
      const v = c.vName(b.vendorId) || b.vendorId;
      byVendor[v] = byVendor[v] || { vendor: v, bills: 0, basicPaise: 0, grossPaise: 0 };
      byVendor[v].bills++; byVendor[v].basicPaise += b.basicPaise || 0;
      byVendor[v].grossPaise += b.grossPaise || 0;
      const m = String(b.postingDate).slice(0, 7);
      byMonth[m] = byMonth[m] || { month: m, bills: 0, basicPaise: 0, grossPaise: 0 };
      byMonth[m].bills++; byMonth[m].basicPaise += b.basicPaise || 0; byMonth[m].grossPaise += b.grossPaise || 0;
      const br = c.bCode(b.branchId) || "MAIN";
      byBranch[br] = byBranch[br] || { branch: br, bills: 0, basicPaise: 0, grossPaise: 0 };
      byBranch[br].bills++; byBranch[br].basicPaise += b.basicPaise || 0; byBranch[br].grossPaise += b.grossPaise || 0;
    }
    const rows = Object.values(byVendor).sort((a, b) => b.grossPaise - a.grossPaise);
    const total = sum(rows, "grossPaise");
    rows.forEach((r) => { r.sharePercent = total ? Math.round(1000 * r.grossPaise / total) / 10 : 0; });
    return { rows, byMonth: Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)),
      byBranch: Object.values(byBranch),
      totals: { bills: sum(rows, "bills"), basicPaise: sum(rows, "basicPaise"), grossPaise: total } };
  }
  case "budget-commitment-actual": {
    const rows = c.budgets.filter((b) => b.active !== false).map((b) => {
      const matchPo = (p) => (!b.projectId || p.projectId === b.projectId)
        && (!b.costCentre || p.costCentre === b.costCentre)
        && (!b.branchId || p.branchId === b.branchId);
      const commitmentPaise = c.pos.filter((p) => matchPo(p)
        && ["APPROVED", "SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED", "PARTIALLY_INVOICED"].includes(p.status))
        .reduce((s, p) => s + c.poItems.filter((i) => i.poId === p.id)
          .reduce((s2, i) => s2 + poItemValue(i, Math.max(0, qty(i.qty) - qty(i.invoicedQty))), 0), 0);
      const actualPaise = c.bills.filter((x) => POSTED_BILL.includes(x.status))
        .filter((x) => c.billItems.some((bi) => bi.billId === x.id
          && ((!b.projectId || bi.projectId === b.projectId)
            && (!b.costCentre || bi.costCentre === b.costCentre))))
        .reduce((s, x) => s + (x.basicPaise || 0), 0);
      const availablePaise = (b.amountPaise || 0) - commitmentPaise - actualPaise;
      return { projectId: b.projectId || null, costCentre: b.costCentre || null,
        branch: c.bCode(b.branchId), fy: b.fy, budgetPaise: b.amountPaise || 0,
        commitmentPaise, actualPaise, availablePaise, hardStop: !!b.hardStop,
        utilisationPercent: b.amountPaise
          ? Math.round(1000 * (commitmentPaise + actualPaise) / b.amountPaise) / 10 : null,
        status: availablePaise < 0 ? "BREACHED" : availablePaise < (b.amountPaise || 0) * 0.1 ? "LOW" : "OK" };
    });
    return { rows, totals: { budgetPaise: sum(rows, "budgetPaise"),
      commitmentPaise: sum(rows, "commitmentPaise"), actualPaise: sum(rows, "actualPaise") },
      note: "Statistical control only — not a GL posting." };
  }
  case "retention-sd-advances": {
    const rows = [];
    for (const r of c.retention.filter((x) => x.docType === "RETENTION" && (x.balancePaise || 0) > 0)) {
      const b = c.bills.find((x) => x.id === r.billId);
      rows.push({ kind: "RETENTION", vendor: c.vName(r.vendorId),
        doc: b ? (b.number || b.tmpNumber) : r.billId, date: r.date,
        amountPaise: r.amountPaise || 0, balancePaise: r.balancePaise || 0, status: r.status });
    }
    for (const b of c.bills.filter((x) => POSTED_BILL.includes(x.status) && (x.securityDepositPaise || 0) > 0))
      rows.push({ kind: "SECURITY_DEPOSIT", vendor: c.vName(b.vendorId),
        doc: b.number || b.tmpNumber, date: b.postingDate,
        amountPaise: b.securityDepositPaise, balancePaise: b.securityDepositPaise, status: "HELD (bill)" });
    for (const p of c.payments.filter((x) => x.docType === "PAY-ADV"
        && ["POSTED", "CLEARED"].includes(x.status) && (x.advanceBalancePaise || 0) > 0))
      rows.push({ kind: "ADVANCE", vendor: c.vName(p.vendorId), doc: p.number || p.tmpNumber,
        date: p.postingDate, amountPaise: p.amountPaise || 0,
        balancePaise: p.advanceBalancePaise || 0, status: p.status });
    const byKind = (k) => rows.filter((r) => r.kind === k).reduce((s, r) => s + r.balancePaise, 0);
    return { rows, totals: { retentionPaise: byKind("RETENTION"),
        securityDepositPaise: byKind("SECURITY_DEPOSIT"), advancesPaise: byKind("ADVANCE") },
      tieOuts: [
        c.tie("Retention Payable (Cr)", byKind("RETENTION"), c.glCr(["Retention Payable"])),
        c.tie("Vendor Advance (Dr)", byKind("ADVANCE"), c.glDr(["Vendor Advance"])),
      ] };
  }
  case "cycle-time": {
    const stages = { prToPo: [], poToGrn: [], grnToBill: [], billToPayment: [], prToPayment: [] };
    for (const pi of c.poItems) {
      const po = c.pos.find((p) => p.id === pi.poId);
      const pri = pi.prItemId && c.prItems.find((i) => i.id === pi.prItemId);
      const pr = pri && c.prs.find((x) => x.id === pri.prId);
      if (po && pr && po.date && pr.date) stages.prToPo.push(daysBetween(pr.date, po.date));
      for (const gi of c.grnItems.filter((g) => g.poItemId === pi.id)) {
        const g = c.grns.find((x) => x.id === gi.grnId && x.status === "POSTED");
        if (g && po) stages.poToGrn.push(daysBetween(po.date, g.postingDate));
        for (const bi of c.billItems.filter((b) => b.grnItemId === gi.id)) {
          const b = c.bills.find((x) => x.id === bi.billId && POSTED_BILL.includes(x.status));
          if (b && g) stages.grnToBill.push(daysBetween(g.postingDate, b.postingDate));
        }
      }
    }
    for (const a of c.allocs) {
      const b = c.bills.find((x) => x.id === a.billId);
      const p = c.payments.find((x) => x.id === a.paymentId && ["POSTED", "CLEARED"].includes(x.status));
      if (b && p) stages.billToPayment.push(daysBetween(b.postingDate, p.postingDate));
    }
    const stat = (arr) => arr.length ? { count: arr.length,
      avgDays: Math.round(10 * arr.reduce((s, x) => s + x, 0) / arr.length) / 10,
      minDays: Math.min(...arr), maxDays: Math.max(...arr) }
      : { count: 0, avgDays: null, minDays: null, maxDays: null };
    const rows = Object.entries(stages).map(([stage, arr]) => ({ stage, ...stat(arr) }));
    return { rows, totals: { stages: rows.length } };
  }
  case "sod-override-log": {
    const rows = (c.store.auditLog || [])
      .filter((a) => /p2p\./.test(a.action || "")
        && /override|release|approve|reverse|bank|hold|short|budget/.test(a.action))
      .map((a) => ({ seq: a.seq, at: a.at, user: a.userEmail || a.userId,
        action: a.action, entity: a.entity, entityId: a.entityId,
        detail: JSON.stringify(a.newValue || {}).slice(0, 300) }));
    const blocked = c.bills.filter((b) => b.releasedBy)
      .map((b) => ({ seq: null, at: b.updatedAt, user: b.releasedBy,
        action: "p2p.bill.release (blocked)", entity: "bill",
        entityId: b.id, detail: b.releaseReason || "" }));
    return { rows: rows.concat(blocked), totals: { count: rows.length + blocked.length },
      note: "From hash-chained audit log; SoD violations are blocked at write time (403), attempts on documents surface here via transitions." };
  }
  case "compliance-review": {
    const rows = [];
    const review = (kind, name2, effectiveTo, extra) => {
      const daysLeft = effectiveTo ? daysBetween(asOf, effectiveTo) : null;
      rows.push({ kind, name: name2, effectiveTo: effectiveTo || null, daysLeft,
        status: daysLeft === null ? "NO EXPIRY SET — REVIEW" : daysLeft < 0 ? "EXPIRED"
          : daysLeft <= 90 ? "REVIEW DUE (<=90d)" : "OK", ...extra });
    };
    for (const t of c.mine(c.store.p2pTdsSections))
      review("TDS_SECTION", `${t.section} ${t.ratePercent}%`, t.effectiveTo, { effectiveFrom: t.effectiveFrom });
    for (const t of c.mine(c.store.p2pTolerances))
      review("TOLERANCE", t.toleranceKey, t.effectiveTo, { effectiveFrom: t.effectiveFrom });
    for (const t of c.mine(c.store.p2pApprovalRules))
      review("APPROVAL_RULE", `${t.docType} L${t.level} ${t.approverRole}`, t.effectiveTo, { effectiveFrom: t.effectiveFrom });
    for (const v of c.vendors.values()) if (v.lowerDeductionCertNo)
      review("VENDOR_LDC", `${v.code} · ${v.name} cert ${v.lowerDeductionCertNo}`,
        v.lowerDeductionValidTo, { ratePercent: v.lowerDeductionRatePercent });
    for (const i of c.mine(c.store.p2pItems))
      if (i.gstRateEffectiveFrom && daysBetween(i.gstRateEffectiveFrom, asOf) > 90)
        rows.push({ kind: "ITEM_GST_RATE", name: `${i.code} · ${i.name} ${i.gstRatePercent}%`,
          effectiveTo: null, daysLeft: null, status: "REVIEW DUE (rate >90d old)",
          effectiveFrom: i.gstRateEffectiveFrom });
    return { rows, totals: { count: rows.length,
        due: rows.filter((r) => r.status !== "OK").length },
      note: "Effective-dated masters review; statutory values VERIFY WITH CA." };
  }
  case "rule37-itc": {
    const rows = c.bills.filter((b) => OPEN_BILL.includes(b.status) && (b.eligibleGstPaise || 0) > 0)
      .map((b) => {
        const due180 = addDays(b.vendorInvoiceDate, 180);
        const daysLeft = daysBetween(asOf, due180);
        const open = openPaise(b);
        const itcAtRiskPaise = b.netPayablePaise
          ? Math.round((b.eligibleGstPaise || 0) * open / b.netPayablePaise) : 0;
        return { bill: b.number || b.tmpNumber, vendor: c.vName(b.vendorId),
          invoiceDate: b.vendorInvoiceDate, due180, daysLeft, openPaise: open,
          eligibleGstPaise: b.eligibleGstPaise || 0, itcAtRiskPaise,
          alert: daysLeft < 0 ? "REVERSE ITC NOW" : daysLeft <= 5 ? "175d ALERT"
            : daysLeft <= 15 ? "165d ALERT" : daysLeft <= 30 ? "150d ALERT" : "OK" };
      }).sort((a, b) => a.daysLeft - b.daysLeft);
    return { rows, totals: { count: rows.length,
        itcAtRiskPaise: sum(rows, "itcAtRiskPaise"),
        overduePaise: rows.filter((r) => r.daysLeft < 0).reduce((s, r) => s + r.itcAtRiskPaise, 0) },
      note: "Rule 37: ITC reversal if vendor unpaid in 180 days, re-credit on payment — VERIFY WITH CA." };
  }
  default: throw new HttpError(404, "P2P report not found");
  }
}

function report(store, companyId, name, q = {}) {
  if (!TITLES[name]) throw new HttpError(404, "P2P report not found");
  const c = ctx(store, companyId, q);
  const out = build(name, c);
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(q.pageSize) || 200));
  const totalRows = out.rows.length;
  return { available: true, report: name, title: TITLES[name], companyId,
    asOf: c.asOf, from: c.from, to: c.to, booksStatus: "NOT AUDIT-READY",
    generatedAt: new Date().toISOString(), ...out,
    rows: out.rows.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, totalRows,
      pages: Math.max(1, Math.ceil(totalRows / pageSize)) } };
}
function reportCsv(store, companyId, name, q = {}) {
  const r = report(store, companyId, name, { ...q, page: 1, pageSize: 500 });
  const cols = [...new Set(r.rows.flatMap((row) => Object.keys(row)))];
  const lines = [cols.map(csvCell).join(",")];
  for (const row of r.rows)
    lines.push(cols.map((col) => csvCell(
      typeof row[col] === "object" && row[col] !== null ? JSON.stringify(row[col]) : row[col])).join(","));
  return lines.join("\n") + "\n";
}

function worklists(store, companyId, user, q = {}) {
  const c = ctx(store, companyId, q);
  const item = (kind, doc, number, status, amountPaise, action, roles, extra = {}) =>
    ({ kind, id: doc.id, number: number || doc.tmpNumber, status, amountPaise,
       action, actionableFor: roles, mine: doc.createdBy === user.id, ...extra });
  const queues = {
    vendorApprovals: [...c.vendors.values()].filter((v) => v.approvalStatus === "PendingApproval")
      .map((v) => item("VENDOR", v, v.code, v.approvalStatus, null, "Approve vendor", ["Checker", "Approver", "Admin"])),
    masterChanges: c.mine(store.p2pMasterChanges).filter((x) => x.status === "Pending")
      .map((x) => item("MASTER_CHANGE", x, x.entity, x.status, null,
        x.bankChange ? "Approve bank change" : "Approve master change",
        x.bankChange ? ["Approver", "Admin"] : ["Checker", "Approver", "Admin"])),
    prApprovals: c.prs.filter((x) => x.status === "SUBMITTED")
      .map((x) => item("PR", x, x.number, x.status, x.totalEstimatedPaise, "Approve PR", ["Approver", "Admin"])),
    poApprovals: c.pos.filter((x) => x.status === "SUBMITTED")
      .map((x) => item("PO", x, x.number, x.status, x.totalPaise, "Approve PO", ["Approver", "Admin"])),
    sesCertifyAccept: c.ses.filter((x) => ["SUBMITTED", "CERTIFIED"].includes(x.status))
      .map((x) => item("SES", x, x.number, x.status, x.totalValuePaise,
        x.status === "SUBMITTED" ? "Certify SES" : "Accept SES", ["Checker", "Approver", "Admin"])),
    blockedBills: c.bills.filter((x) => x.status === "POSTED_BLOCKED")
      .map((x) => item("BILL", x, x.number, x.status, x.grossPaise, "Release blocked bill",
        ["Approver", "Admin"], { blockReasons: x.blockReasons || [] })),
    noteApprovals: c.notes.filter((x) => x.status === "SUBMITTED")
      .map((x) => item("NOTE", x, x.number, x.status, x.totalPaise, "Approve note", ["Approver", "Admin"])),
    paymentSteps: c.payments.filter((x) => ["SUBMITTED", "CHECKED", "APPROVED"].includes(x.status))
      .map((x) => item("PAYMENT", x, x.number, x.status, x.amountPaise,
        x.status === "SUBMITTED" ? "Check payment" : x.status === "CHECKED" ? "Approve payment" : "Post payment",
        x.status === "SUBMITTED" ? ["Checker", "Admin"] : x.status === "CHECKED" ? ["Approver", "Admin"] : ["Maker", "Checker", "Approver", "Admin"])),
    overdueDeliveries: build("pending-deliveries", c).rows.filter((r) => r.overdue)
      .map((r) => ({ kind: "PO_ITEM", number: r.po, status: "OVERDUE",
        amountPaise: r.openValuePaise, action: "Follow up delivery",
        actionableFor: ["Maker", "Checker", "Approver", "Admin"], ...r })),
    msmeDue: build("msme-dues", c).rows.filter((r) => r.risk !== "OK")
      .map((r) => ({ kind: "BILL", number: r.bill, status: r.risk, amountPaise: r.openPaise,
        action: "Pay MSME vendor", actionableFor: ["Maker", "Checker", "Approver", "Admin"], ...r })),
    rule37Alerts: build("rule37-itc", c).rows.filter((r) => r.alert !== "OK")
      .map((r) => ({ kind: "BILL", number: r.bill, status: r.alert,
        amountPaise: r.itcAtRiskPaise, action: "Pay vendor / reverse ITC",
        actionableFor: ["Approver", "Admin"], ...r })),
  };
  const counts = Object.fromEntries(Object.entries(queues).map(([k, v]) => [k, v.length]));
  const myQueue = Object.values(queues).flat()
    .filter((x) => x.actionableFor.includes(user.role) && !x.mine);
  return { available: true, companyId, asOf: c.asOf, role: user.role,
    queues, counts, myQueueCount: myQueue.length, myQueue };
}

function dashboard(store, companyId, q = {}) {
  const c = ctx(store, companyId, q);
  const funnelStage = (docs, statuses, amtKey) => ({
    count: docs.filter((d) => statuses.includes(d.status)).length,
    amountPaise: docs.filter((d) => statuses.includes(d.status))
      .reduce((s, d) => s + (d[amtKey] || 0), 0) });
  const grir = build("grir-ageing", c);
  const vendorAge = build("vendor-ledger-ageing", c);
  const msme = build("msme-dues", c);
  const blocked = build("blocked-invoices", c);
  const spend = build("spend-analysis", c);
  const ret = build("retention-sd-advances", c);
  return { available: true, companyId, asOf: c.asOf, booksStatus: "NOT AUDIT-READY",
    funnel: {
      pr: funnelStage(c.prs, ["APPROVED", "PARTIALLY_ORDERED", "FULLY_ORDERED", "CLOSED"], "totalEstimatedPaise"),
      po: funnelStage(c.pos, ["APPROVED", "SENT", "ACKNOWLEDGED", "PARTIALLY_RECEIVED", "PARTIALLY_INVOICED", "CLOSED"], "totalPaise"),
      grnSes: { count: c.grns.filter((g) => g.status === "POSTED").length
          + c.ses.filter((s) => s.status === "POSTED").length,
        amountPaise: c.grns.filter((g) => g.status === "POSTED").reduce((s, g) => s + (g.totalValuePaise || 0), 0)
          + c.ses.filter((s) => s.status === "POSTED").reduce((s, x) => s + (x.totalValuePaise || 0), 0) },
      bill: funnelStage(c.bills, POSTED_BILL, "grossPaise"),
      payment: funnelStage(c.payments, ["POSTED", "CLEARED"], "amountPaise"),
    },
    kpis: {
      openPoValuePaise: build("po-register", c).totals.openValuePaise,
      grniPaise: grir.totals.valuePaise, grniGlPaise: grir.tieOut.glPaise,
      grniTied: grir.tieOut.tied,
      payableOpenPaise: vendorAge.totals.openPaise,
      payableOverduePaise: vendorAge.totals.overduePaise,
      payableGlPaise: vendorAge.tieOut.glPaise, payableTied: vendorAge.tieOut.tied,
      blockedBills: blocked.totals.count, blockedGrossPaise: blocked.totals.grossPaise,
      msmeOverduePaise: msme.totals.overduePaise,
      retentionPaise: ret.totals.retentionPaise,
      advancesPaise: ret.totals.advancesPaise,
      spendGrossPaise: spend.totals.grossPaise,
      inventoryValuePaise: c.inventory.reduce((s, i) => s + (i.valuePaise || 0), 0),
    },
    ageingBuckets: vendorAge.rows.reduce((acc, r) => {
      for (const b of BUCKETS) acc[b] += r.buckets[b]; return acc;
    }, Object.fromEntries(BUCKETS.map((b) => [b, 0]))),
    topVendors: spend.rows.slice(0, 5),
    spendByMonth: spend.byMonth,
    alerts: { blocked: blocked.totals.count,
      msmeRisk: msme.rows.filter((r) => r.risk !== "OK").length,
      rule37: build("rule37-itc", c).rows.filter((r) => r.alert !== "OK").length,
      overdueDeliveries: build("pending-deliveries", c).totals.overdueLines },
  };
}

/* Full document-flow viewer: connected component over the whole chain. */
function docFlowFull(store, companyId, type, id) {
  const c = ctx(store, companyId, {});
  const nodes = new Map(), edges = [];
  const add = (t, doc, totalPaise) => {
    if (!doc) return null;
    const key = `${t}:${doc.id}`;
    if (!nodes.has(key)) nodes.set(key, { type: t, id: doc.id,
      number: doc.number || doc.tmpNumber || doc.code, status: doc.status,
      totalPaise: totalPaise ?? doc.totalPaise ?? doc.grossPaise ?? doc.amountPaise
        ?? doc.totalValuePaise ?? doc.totalEstimatedPaise ?? null,
      date: doc.postingDate || doc.date || doc.docDate || null,
      vendor: doc.vendorId ? c.vName(doc.vendorId) : null });
    return key;
  };
  const link = (a, b, extra = {}) => { if (a && b) edges.push({ from: a, to: b, ...extra }); };
  for (const pr of c.prs) add("PR", pr);
  for (const po of c.pos) add("PO", po);
  for (const g of c.grns) add("GRN", g);
  for (const s of c.ses) add("SES", s);
  for (const b of c.bills) add("BILL", b);
  for (const n of c.notes) add("NOTE", n);
  for (const p of c.payments) add("PAYMENT", p);
  for (const pi of c.poItems) if (pi.prItemId) {
    const pri = c.prItems.find((i) => i.id === pi.prItemId);
    if (pri) link(`PR:${pri.prId}`, `PO:${pi.poId}`, { qty: pi.qty, uom: pi.uom });
  }
  for (const g of c.grns) link(`PO:${g.poId}`, `GRN:${g.id}`);
  for (const s of c.ses) link(`PO:${s.poId}`, `SES:${s.id}`);
  for (const bi of c.billItems) {
    if (bi.grnItemId) { const gi = c.grnItems.find((i) => i.id === bi.grnItemId);
      if (gi) link(`GRN:${gi.grnId}`, `BILL:${bi.billId}`, { qty: bi.qty, uom: bi.uom }); }
    if (bi.sesItemId) { const si = c.sesItems.find((i) => i.id === bi.sesItemId);
      if (si) link(`SES:${si.sesId}`, `BILL:${bi.billId}`, { qty: bi.qty, uom: bi.uom }); }
    if (bi.poItemId && !bi.grnItemId && !bi.sesItemId) {
      const pi = c.poItems.find((i) => i.id === bi.poItemId);
      if (pi) link(`PO:${pi.poId}`, `BILL:${bi.billId}`, { qty: bi.qty, uom: bi.uom });
    }
  }
  for (const n of c.notes) if (n.originalBillId) link(`BILL:${n.originalBillId}`, `NOTE:${n.id}`);
  for (const a of c.allocs) {
    if (a.billId) link(`BILL:${a.billId}`, `PAYMENT:${a.paymentId}`, { amountPaise: a.amountPaise });
    if (a.advancePaymentId) link(`PAYMENT:${a.advancePaymentId}`, `PAYMENT:${a.paymentId}`,
      { amountPaise: a.amountPaise });
  }
  const start = `${type}:${id}`;
  if (!nodes.has(start)) throw new HttpError(404, "Not found");
  const seen = new Set([start]), queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const e of edges) {
      const next = e.from === cur ? e.to : e.to === cur ? e.from : null;
      if (next && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  const order = { PR: 1, PO: 2, GRN: 3, SES: 3, BILL: 4, NOTE: 5, PAYMENT: 6 };
  const outNodes = [...seen].map((k) => nodes.get(k))
    .sort((a, b) => (order[a.type] - order[b.type])
      || String(a.date).localeCompare(String(b.date)));
  const outEdges = edges.filter((e) => seen.has(e.from) && seen.has(e.to));
  const warnings = [];
  for (const n of outNodes) if (n.type === "PO")
    for (const it of c.poItems.filter((i) => i.poId === n.id)) {
      const open = qty(it.qty) - qty(it.receivedQty);
      if (open > 0) warnings.push(`Open to receive: ${open} ${it.uom} (${it.shortText}) on ${n.number}`);
      const uninvoiced = qty(it.receivedQty) - qty(it.invoicedQty);
      if (uninvoiced > 0) warnings.push(`Received not invoiced: ${uninvoiced} ${it.uom} (${it.shortText})`);
    }
  for (const n of outNodes) if (n.type === "BILL") {
    const b = c.bills.find((x) => x.id === n.id);
    if (b && openPaise(b) > 0 && OPEN_BILL.includes(b.status))
      warnings.push(`Bill ${n.number} open payable paise: ${openPaise(b)}`);
    if (b && b.status === "POSTED_BLOCKED")
      warnings.push(`Bill ${n.number} BLOCKED: ${(b.blockReasons || []).join(", ")}`);
  }
  return { available: true, root: { type, id }, nodes: outNodes, edges: outEdges, warnings };
}

module.exports = { REPORTS, TITLES, report, reportCsv, worklists, dashboard, docFlowFull };
