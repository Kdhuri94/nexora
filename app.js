"use strict";
/* LedgerFlow v2.1 — static, local-first ERP finance dashboard.
   Accounting model: every voucher expands into balanced debit/credit
   entries (see voucherEntries). Amount is the value before GST/TDS.
   Receipt: Dr bank/cash (net), Dr TDS Receivable, Cr income/customer, Cr GST Payable.
   Payment: Dr expense/vendor, Dr Input GST, Cr TDS Payable, Cr bank/cash (net).
   Journal / Contra: Dr one ledger, Cr another (no GST/TDS). */

const STORAGE_KEY = "ledgerflow-state-v2";
const LEGACY_KEY = "ledgerflow-transactions-v1";

const GROUPS = [
  "Capital Account", "Cash-in-Hand", "Bank Accounts", "Sundry Debtors",
  "Sundry Creditors", "Current Assets", "Current Liabilities",
  "Duties & Taxes", "Direct Income", "Indirect Income",
  "Direct Expenses", "Indirect Expenses", "Fixed Assets", "Loans & Advances"
];
const INCOME_GROUPS = new Set(["Direct Income", "Indirect Income"]);
const EXPENSE_GROUPS = new Set(["Direct Expenses", "Indirect Expenses"]);
const CASH_BANK_GROUPS = new Set(["Cash-in-Hand", "Bank Accounts"]);
const TAX_LEDGERS = ["GST Payable", "Input GST", "TDS Payable", "TDS Receivable"];
const VOUCHER_PREFIX = { Receipt: "RV", Payment: "PV", Journal: "JV", Contra: "CV" };

const $ = (sel) => document.querySelector(sel);
const money = (n) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2
}).format(Number(n) || 0);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const uid = () => "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
const todayISO = () => new Date().toISOString().slice(0, 10);
const fmtDate = (iso) => {
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

function defaultLedgers() {
  const rows = [
    ["Cash", "Cash-in-Hand", 15000, "Dr"],
    ["Bank Account", "Bank Accounts", 100000, "Dr"],
    ["Capital Account", "Capital Account", 115000, "Cr"],
    ["Customer - ABC Ltd", "Sundry Debtors", 0, "Dr"],
    ["Vendor Payable", "Sundry Creditors", 0, "Cr"],
    ["Sales Income", "Direct Income", 0, "Cr"],
    ["Service Income", "Indirect Income", 0, "Cr"],
    ["Office Rent", "Indirect Expenses", 0, "Dr"],
    ["Salary Expense", "Indirect Expenses", 0, "Dr"],
    ["Internet & Utilities", "Indirect Expenses", 0, "Dr"],
    ["GST Payable", "Duties & Taxes", 0, "Cr"],
    ["Input GST", "Duties & Taxes", 0, "Dr"],
    ["TDS Payable", "Duties & Taxes", 0, "Cr"],
    ["TDS Receivable", "Current Assets", 0, "Dr"]
  ];
  return rows.map(([name, group, openingBalance, openingType]) => ({
    id: "ledger-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name, group, openingBalance, openingType
  }));
}

function emptyState() {
  return { version: 2, ledgers: defaultLedgers(), vouchers: [] };
}

function dateMonthsAgo(monthsAgo, day) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, Math.min(day, 28));
  return d.toISOString().slice(0, 10);
}

function sampleState() {
  const ledgers = defaultLedgers();
  const id = (name) => ledgers.find((l) => l.name === name).id;
  const v = (monthsAgo, day, number, type, debit, credit, amount, gstRate, tdsRate, narration) => ({
    id: uid() + number, date: dateMonthsAgo(monthsAgo, day), number, type,
    debitLedgerId: id(debit), creditLedgerId: id(credit),
    amount, gstRate, tdsRate, narration
  });
  const vouchers = [
    v(5, 6, "RV-101", "Receipt", "Bank Account", "Service Income", 60000, 18, 10, "Implementation services"),
    v(5, 9, "PV-201", "Payment", "Office Rent", "Bank Account", 25000, 18, 10, "Office rent"),
    v(4, 5, "RV-102", "Receipt", "Bank Account", "Sales Income", 85000, 18, 0, "Product sale - ABC Ltd"),
    v(4, 12, "PV-202", "Payment", "Salary Expense", "Bank Account", 45000, 0, 0, "Staff salary"),
    v(3, 7, "RV-103", "Receipt", "Bank Account", "Service Income", 72000, 18, 10, "Support contract"),
    v(3, 15, "PV-203", "Payment", "Internet & Utilities", "Bank Account", 4800, 18, 0, "Internet and utilities"),
    v(2, 4, "RV-104", "Receipt", "Cash", "Sales Income", 32000, 12, 0, "Cash sales"),
    v(2, 11, "PV-204", "Payment", "Office Rent", "Bank Account", 25000, 18, 10, "Office rent"),
    v(1, 6, "RV-105", "Receipt", "Bank Account", "Customer - ABC Ltd", 50000, 0, 0, "Payment received from ABC Ltd"),
    v(1, 14, "JV-301", "Journal", "Salary Expense", "Vendor Payable", 18000, 0, 0, "Contractor cost accrued"),
    v(0, 3, "RV-106", "Receipt", "Bank Account", "Service Income", 95000, 18, 10, "ERP implementation milestone"),
    v(0, 8, "PV-205", "Payment", "Salary Expense", "Bank Account", 48000, 0, 0, "Staff salary"),
    v(0, 10, "CV-401", "Contra", "Cash", "Bank Account", 10000, 0, 0, "Cash withdrawn for office use")
  ];
  return { version: 2, ledgers, vouchers };
}

/* ---------- state load / migrate / save ---------- */

function sanitizeState(raw) {
  if (!raw || !Array.isArray(raw.ledgers) || !Array.isArray(raw.vouchers)) return null;
  const ledgers = raw.ledgers
    .filter((l) => l && typeof l.name === "string" && l.name.trim())
    .map((l) => ({
      id: String(l.id || uid()),
      name: l.name.trim(),
      group: GROUPS.includes(l.group) ? l.group : "Current Assets",
      openingBalance: Math.max(0, round2(l.openingBalance)),
      openingType: l.openingType === "Cr" ? "Cr" : "Dr"
    }));
  const ids = new Set(ledgers.map((l) => l.id));
  const vouchers = raw.vouchers
    .filter((t) => t && ids.has(t.debitLedgerId) && ids.has(t.creditLedgerId) && Number(t.amount) > 0)
    .map((t) => ({
      id: String(t.id || uid()),
      date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayISO(),
      number: String(t.number || "V-1").trim(),
      type: ["Receipt", "Payment", "Journal", "Contra"].includes(t.type) ? t.type : "Journal",
      debitLedgerId: t.debitLedgerId,
      creditLedgerId: t.creditLedgerId,
      amount: round2(t.amount),
      gstRate: Math.max(0, Number(t.gstRate) || 0),
      tdsRate: Math.max(0, Number(t.tdsRate) || 0),
      narration: String(t.narration || "")
    }));
  return { version: 2, ledgers, vouchers };
}

function migrateLegacy() {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const old = JSON.parse(raw);
    if (!Array.isArray(old) || !old.length) return null;
    const state = emptyState();
    const bank = state.ledgers.find((l) => l.name === "Bank Account");
    const findOrCreate = (name, type) => {
      let ledger = state.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!ledger) {
        ledger = {
          id: uid(), name,
          group: type === "Receipt" ? "Indirect Income" : "Indirect Expenses",
          openingBalance: 0, openingType: type === "Receipt" ? "Cr" : "Dr"
        };
        state.ledgers.push(ledger);
      }
      return ledger;
    };
    old.forEach((t) => {
      if (!t || !(Number(t.amount) > 0)) return;
      const other = findOrCreate(String(t.ledger || "General"), t.type);
      const isReceipt = t.type !== "Payment";
      state.vouchers.push({
        id: uid(),
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayISO(),
        number: String(t.number || "V-1"),
        type: isReceipt ? "Receipt" : "Payment",
        debitLedgerId: isReceipt ? bank.id : other.id,
        creditLedgerId: isReceipt ? other.id : bank.id,
        amount: round2(t.amount), gstRate: 0, tdsRate: 0,
        narration: String(t.ledger || "")
      });
    });
    return state.vouchers.length ? state : null;
  } catch { return null; }
}

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = sanitizeState(JSON.parse(saved));
      if (parsed && (parsed.ledgers.length || parsed.vouchers.length)) return parsed;
      if (parsed) return sampleState();
    }
  } catch { /* fall through */ }
  return migrateLegacy() || sampleState();
}

let state = loadState();
let editingVoucherId = null;
let editingLedgerId = null;

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full/blocked */ }
}

function ledgerById(id) { return state.ledgers.find((l) => l.id === id); }
function ledgerByName(name) {
  return state.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase());
}
function ensureTaxLedgers() {
  TAX_LEDGERS.forEach((name) => {
    if (!ledgerByName(name)) {
      state.ledgers.push({
        id: uid(), name,
        group: name === "TDS Receivable" ? "Current Assets" : "Duties & Taxes",
        openingBalance: 0, openingType: name.includes("Payable") ? "Cr" : "Dr"
      });
    }
  });
}

/* ---------- accounting engine ---------- */

const gstOf = (v) => round2(v.amount * (v.gstRate || 0) / 100);
const tdsOf = (v) => round2(v.amount * (v.tdsRate || 0) / 100);
const netOf = (v) => (v.type === "Receipt" || v.type === "Payment")
  ? round2(v.amount + gstOf(v) - tdsOf(v)) : round2(v.amount);

/* Expand a voucher into balanced Dr/Cr entries: [{ledgerId, debit, credit}] */
function voucherEntries(v) {
  const gst = gstOf(v), tds = tdsOf(v), net = netOf(v);
  const entries = [];
  const add = (ledgerId, debit, credit) => {
    if (ledgerId && (debit > 0 || credit > 0)) entries.push({ ledgerId, debit: round2(debit), credit: round2(credit) });
  };
  if (v.type === "Receipt") {
    add(v.debitLedgerId, net, 0);
    if (tds) add(ledgerByName("TDS Receivable")?.id, tds, 0);
    add(v.creditLedgerId, 0, v.amount);
    if (gst) add(ledgerByName("GST Payable")?.id, 0, gst);
  } else if (v.type === "Payment") {
    add(v.debitLedgerId, v.amount, 0);
    if (gst) add(ledgerByName("Input GST")?.id, gst, 0);
    if (tds) add(ledgerByName("TDS Payable")?.id, 0, tds);
    add(v.creditLedgerId, 0, net);
  } else { /* Journal / Contra */
    add(v.debitLedgerId, v.amount, 0);
    add(v.creditLedgerId, 0, v.amount);
  }
  return entries;
}

/* Signed balance per ledger (positive = debit). includeOpening for trial balance / cash-bank. */
function ledgerBalances(includeOpening) {
  const balances = new Map(state.ledgers.map((l) => [l.id, 0]));
  if (includeOpening) {
    state.ledgers.forEach((l) => {
      balances.set(l.id, l.openingType === "Dr" ? l.openingBalance : -l.openingBalance);
    });
  }
  state.vouchers.forEach((v) => {
    voucherEntries(v).forEach((e) => {
      if (balances.has(e.ledgerId)) balances.set(e.ledgerId, balances.get(e.ledgerId) + e.debit - e.credit);
    });
  });
  balances.forEach((value, key) => balances.set(key, round2(value)));
  return balances;
}

function taxSummary() {
  let output = 0, input = 0, tdsPayable = 0, tdsReceivable = 0;
  state.vouchers.forEach((v) => {
    if (v.type === "Receipt") { output += gstOf(v); tdsReceivable += tdsOf(v); }
    if (v.type === "Payment") { input += gstOf(v); tdsPayable += tdsOf(v); }
  });
  return {
    output: round2(output), input: round2(input), net: round2(output - input),
    tdsPayable: round2(tdsPayable), tdsReceivable: round2(tdsReceivable)
  };
}

/* ---------- rendering ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function renderKpis() {
  const movements = ledgerBalances(false);
  const withOpening = ledgerBalances(true);
  let income = 0, expenses = 0, cashBank = 0;
  state.ledgers.forEach((l) => {
    if (INCOME_GROUPS.has(l.group)) income += -movements.get(l.id);
    if (EXPENSE_GROUPS.has(l.group)) expenses += movements.get(l.id);
    if (CASH_BANK_GROUPS.has(l.group)) cashBank += withOpening.get(l.id);
  });
  income = round2(income); expenses = round2(expenses);
  $("#incomeTotal").textContent = money(income);
  $("#expenseTotal").textContent = money(expenses);
  const profit = round2(income - expenses);
  $("#profitTotal").textContent = money(profit);
  $("#cashBankTotal").textContent = money(cashBank);
  const cash = state.ledgers.filter((l) => l.group === "Cash-in-Hand")
    .reduce((s, l) => s + withOpening.get(l.id), 0);
  const bank = state.ledgers.filter((l) => l.group === "Bank Accounts")
    .reduce((s, l) => s + withOpening.get(l.id), 0);
  $("#cashBankDetail").textContent = `Cash ${money(cash)} · Bank ${money(bank)}`;

  const tax = taxSummary();
  $("#gstNet").textContent = money(tax.net);
  $("#gstDetail").textContent = `Output ${money(tax.output)} − input ${money(tax.input)}`;
  $("#tdsPayable").textContent = money(tax.tdsPayable);
  $("#tdsReceivable").textContent = money(tax.tdsReceivable);
  $("#voucherCount").textContent = state.vouchers.length;
  $("#ledgerCount").textContent = `${state.ledgers.length} ledgers`;
  $("#gstOutput").textContent = money(tax.output);
  $("#gstInput").textContent = money(tax.input);
  $("#gstNet2").textContent = money(tax.net);
  $("#tdsPayable2").textContent = money(tax.tdsPayable);
  $("#tdsReceivable2").textContent = money(tax.tdsReceivable);
}

function renderChart() {
  const chart = $("#chart");
  chart.innerHTML = "";
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-IN", { month: "short" }),
      receipts: 0, payments: 0
    });
  }
  state.vouchers.forEach((v) => {
    const month = months.find((m) => m.key === String(v.date).slice(0, 7));
    if (!month) return;
    if (v.type === "Receipt") month.receipts += netOf(v);
    if (v.type === "Payment") month.payments += netOf(v);
  });
  const max = Math.max(1, ...months.flatMap((m) => [m.receipts, m.payments]));
  const hasData = months.some((m) => m.receipts || m.payments);
  $("#chartEmpty").hidden = hasData;
  chart.hidden = !hasData;
  months.forEach((m) => {
    const col = el("div", "chart-col");
    const bars = el("div", "chart-bars");
    [["receipt-bar", m.receipts, "Receipts"], ["payment-bar", m.payments, "Payments"]].forEach(([cls, value, label]) => {
      const bar = el("div", "bar " + cls);
      bar.style.height = Math.max(2, Math.round(value / max * 150)) + "px";
      bar.title = `${m.label} ${label}: ${money(value)}`;
      bars.append(bar);
    });
    col.append(bars, el("span", "chart-label", m.label));
    chart.append(col);
  });
  chart.setAttribute("aria-label",
    "Monthly cash flow. " + months.map((m) =>
      `${m.label}: receipts ${money(m.receipts)}, payments ${money(m.payments)}`).join(". "));
}

function renderVouchers() {
  const query = $("#searchInput").value.trim().toLowerCase();
  const type = $("#typeFilter").value;
  const rows = state.vouchers
    .filter((v) => !type || v.type === type)
    .filter((v) => {
      if (!query) return true;
      const haystack = [v.number, v.type, v.date, v.narration,
        ledgerById(v.debitLedgerId)?.name, ledgerById(v.creditLedgerId)?.name]
        .join(" ").toLowerCase();
      return haystack.includes(query);
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const body = $("#transactionRows");
  body.innerHTML = "";
  rows.forEach((v) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "", fmtDate(v.date)));
    const numberCell = el("td", "amount", v.number);
    if (v.narration) numberCell.append(el("span", "sub", v.narration));
    tr.append(numberCell);
    const typeCell = document.createElement("td");
    typeCell.append(el("span", "type " + v.type.toLowerCase(), v.type));
    tr.append(typeCell);
    tr.append(el("td", "", `${ledgerById(v.debitLedgerId)?.name || "?"} → ${ledgerById(v.creditLedgerId)?.name || "?"}`));
    tr.append(el("td", "right amount", money(v.amount)));
    tr.append(el("td", "right", gstOf(v) ? money(gstOf(v)) : "—"));
    tr.append(el("td", "right", tdsOf(v) ? money(tdsOf(v)) : "—"));
    tr.append(el("td", "right amount", money(netOf(v))));
    const actions = el("td", "");
    const wrap = el("div", "row-actions");
    const editBtn = el("button", "icon-btn", "Edit");
    editBtn.type = "button";
    editBtn.setAttribute("aria-label", `Edit voucher ${v.number}`);
    editBtn.addEventListener("click", () => openVoucherDialog(v));
    const deleteBtn = el("button", "icon-btn danger", "Delete");
    deleteBtn.type = "button";
    deleteBtn.setAttribute("aria-label", `Delete voucher ${v.number}`);
    deleteBtn.addEventListener("click", () => {
      if (confirm(`Delete voucher ${v.number}? This cannot be undone.`)) {
        state.vouchers = state.vouchers.filter((x) => x.id !== v.id);
        save(); render(); toast(`Voucher ${v.number} deleted.`);
      }
    });
    wrap.append(editBtn, deleteBtn);
    actions.append(wrap);
    tr.append(actions);
    body.append(tr);
  });
  $("#emptyState").hidden = rows.length !== 0;
}

function renderRecentVouchers() {
  const rows = [...state.vouchers]
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
    .slice(0, 5);
  const body = $("#recentRows");
  body.innerHTML = "";
  rows.forEach((v) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "", fmtDate(v.date)));
    tr.append(el("td", "amount", v.number));
    const typeCell = document.createElement("td");
    typeCell.append(el("span", "type " + v.type.toLowerCase(), v.type));
    tr.append(typeCell);
    tr.append(el("td", "", `${ledgerById(v.debitLedgerId)?.name || "?"} → ${ledgerById(v.creditLedgerId)?.name || "?"}`));
    tr.append(el("td", "right amount", money(netOf(v))));
    body.append(tr);
  });
  $("#recentEmpty").hidden = rows.length !== 0;
}

function renderLedgers() {
  const query = $("#ledgerSearch").value.trim().toLowerCase();
  const balances = ledgerBalances(true);
  const rows = state.ledgers
    .filter((l) => !query || (l.name + " " + l.group).toLowerCase().includes(query))
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  const body = $("#ledgerRows");
  body.innerHTML = "";
  rows.forEach((l) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "amount", l.name));
    tr.append(el("td", "", l.group));
    tr.append(el("td", "right", l.openingBalance ? `${money(l.openingBalance)} ${l.openingType}` : "—"));
    const balance = balances.get(l.id);
    tr.append(el("td", "right amount", balance === 0 ? money(0) : `${money(Math.abs(balance))} ${balance > 0 ? "Dr" : "Cr"}`));
    const actions = el("td", "");
    const wrap = el("div", "row-actions");
    const editBtn = el("button", "icon-btn", "Edit");
    editBtn.type = "button";
    editBtn.setAttribute("aria-label", `Edit ledger ${l.name}`);
    editBtn.addEventListener("click", () => openLedgerDialog(l));
    const deleteBtn = el("button", "icon-btn danger", "Delete");
    deleteBtn.type = "button";
    deleteBtn.setAttribute("aria-label", `Delete ledger ${l.name}`);
    deleteBtn.addEventListener("click", () => deleteLedger(l));
    wrap.append(editBtn, deleteBtn);
    actions.append(wrap);
    tr.append(actions);
    body.append(tr);
  });
  $("#ledgerEmpty").hidden = rows.length !== 0;
}

function deleteLedger(ledger) {
  const usedInVoucher = state.vouchers.some(
    (v) => v.debitLedgerId === ledger.id || v.creditLedgerId === ledger.id);
  const usedForTax = TAX_LEDGERS.includes(ledger.name) &&
    state.vouchers.some((v) => gstOf(v) > 0 || tdsOf(v) > 0);
  if (usedInVoucher || usedForTax) {
    toast(`"${ledger.name}" is used by existing vouchers and cannot be deleted.`);
    return;
  }
  if (confirm(`Delete ledger "${ledger.name}"?`)) {
    state.ledgers = state.ledgers.filter((l) => l.id !== ledger.id);
    save(); render(); toast(`Ledger "${ledger.name}" deleted.`);
  }
}

function renderReports() {
  const balances = ledgerBalances(true);
  const body = $("#trialRows");
  body.innerHTML = "";
  let debitTotal = 0, creditTotal = 0;
  state.ledgers
    .map((l) => ({ ledger: l, balance: balances.get(l.id) }))
    .filter((row) => row.balance !== 0)
    .sort((a, b) => a.ledger.group.localeCompare(b.ledger.group) || a.ledger.name.localeCompare(b.ledger.name))
    .forEach(({ ledger, balance }) => {
      const tr = document.createElement("tr");
      tr.append(el("td", "amount", ledger.name));
      tr.append(el("td", "", ledger.group));
      tr.append(el("td", "right", balance > 0 ? money(balance) : "—"));
      tr.append(el("td", "right", balance < 0 ? money(-balance) : "—"));
      body.append(tr);
      if (balance > 0) debitTotal += balance; else creditTotal += -balance;
    });
  if (!body.children.length) {
    const tr = document.createElement("tr");
    const td = el("td", "", "No balances yet.");
    td.colSpan = 4;
    tr.append(td);
    body.append(tr);
  }
  $("#trialDebitTotal").textContent = money(debitTotal);
  $("#trialCreditTotal").textContent = money(creditTotal);
  const diff = round2(debitTotal - creditTotal);
  const note = $("#trialNote");
  if (diff === 0) {
    note.textContent = "✓ Trial balance agrees — total debits equal total credits.";
    note.className = "balance-note";
  } else {
    note.textContent = `Difference of ${money(Math.abs(diff))} — check opening balances (total Dr openings should equal total Cr openings).`;
    note.className = "balance-note warn";
  }

  const movements = ledgerBalances(false);
  const fillPl = (container, groups, sign) => {
    container.innerHTML = "";
    let total = 0;
    state.ledgers
      .filter((l) => groups.has(l.group))
      .map((l) => ({ name: l.name, value: round2(sign * movements.get(l.id)) }))
      .filter((row) => row.value !== 0)
      .sort((a, b) => b.value - a.value)
      .forEach((row) => {
        total += row.value;
        const div = document.createElement("div");
        div.append(el("dt", "", row.name), el("dd", "", money(row.value)));
        container.append(div);
      });
    if (!container.children.length) {
      const div = document.createElement("div");
      div.append(el("dt", "", "None recorded"), el("dd", "", money(0)));
      container.append(div);
    }
    const totalDiv = el("div", "total");
    totalDiv.append(el("dt", "", "Total"), el("dd", "", money(total)));
    container.append(totalDiv);
    return round2(total);
  };
  const income = fillPl($("#plIncome"), INCOME_GROUPS, -1);
  const expenses = fillPl($("#plExpenses"), EXPENSE_GROUPS, 1);
  const result = round2(income - expenses);
  $("#plResultLabel").textContent = result >= 0 ? "Net profit" : "Net loss";
  $("#plResult").textContent = money(Math.abs(result));
}

function fillLedgerSelect(select, selectedId) {
  const current = selectedId || select.value;
  select.innerHTML = "";
  [...state.ledgers]
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((l) => {
      const option = el("option", "", `${l.name} (${l.group})`);
      option.value = l.id;
      select.append(option);
    });
  if ([...select.options].some((o) => o.value === current)) select.value = current;
}

function render() {
  ensureTaxLedgers();
  renderKpis();
  renderChart();
  renderVouchers();
  renderRecentVouchers();
  renderLedgers();
  renderReports();
  fillLedgerSelect($("#debitLedger"));
  fillLedgerSelect($("#creditLedger"));
}

let toastTimer = null;
function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3400);
}

/* ---------- voucher dialog ---------- */

const HINTS = {
  Receipt: "Money received: debit Cash/Bank, credit the income or customer ledger. GST is output GST; TDS is deducted from you.",
  Payment: "Money paid: debit the expense or vendor ledger, credit Cash/Bank. GST is input GST; TDS is deducted by you.",
  Journal: "Adjustment entry between any two ledgers (no cash/bank, no GST/TDS).",
  Contra: "Transfer between Cash and Bank ledgers."
};
const DEFAULT_PAIRS = {
  Receipt: ["Bank Account", "Service Income"],
  Payment: ["Office Rent", "Bank Account"],
  Journal: ["Salary Expense", "Vendor Payable"],
  Contra: ["Bank Account", "Cash"]
};

function nextVoucherNumber(type) {
  const prefix = VOUCHER_PREFIX[type];
  let max = 0;
  state.vouchers.forEach((v) => {
    const match = new RegExp("^" + prefix + "-(\\d+)$", "i").exec(v.number);
    if (match) max = Math.max(max, Number(match[1]));
  });
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

function updateVoucherCalc() {
  const type = $("#voucherType").value;
  const amount = Number($("#amount").value) || 0;
  const taxable = type === "Receipt" || type === "Payment";
  $("#taxRow").style.display = taxable ? "" : "none";
  $("#voucherHint").textContent = HINTS[type];
  const calc = $("#voucherCalc");
  if (!taxable || amount <= 0) { calc.textContent = ""; return; }
  const gst = round2(amount * Number($("#gstRate").value) / 100);
  const tds = round2(amount * Number($("#tdsRate").value) / 100);
  const net = round2(amount + gst - tds);
  calc.textContent = `Amount ${money(amount)} + GST ${money(gst)} − TDS ${money(tds)} = Net ${type === "Receipt" ? "received" : "paid"} ${money(net)}`;
}

function applyTypeDefaults() {
  const type = $("#voucherType").value;
  const [debitName, creditName] = DEFAULT_PAIRS[type];
  const debit = ledgerByName(debitName);
  const credit = ledgerByName(creditName);
  if (debit) $("#debitLedger").value = debit.id;
  if (credit) $("#creditLedger").value = credit.id;
  if (!editingVoucherId) $("#voucherNo").value = nextVoucherNumber(type);
  updateVoucherCalc();
}

function openVoucherDialog(voucher) {
  editingVoucherId = voucher ? voucher.id : null;
  $("#voucherEyebrow").textContent = voucher ? "EDIT ENTRY" : "NEW ENTRY";
  $("#voucherDialogTitle").textContent = voucher ? `Edit voucher ${voucher.number}` : "Create voucher";
  $("#voucherSubmit").textContent = voucher ? "Save changes" : "Save voucher";
  $("#formError").textContent = "";
  fillLedgerSelect($("#debitLedger"), voucher?.debitLedgerId);
  fillLedgerSelect($("#creditLedger"), voucher?.creditLedgerId);
  $("#voucherType").value = voucher ? voucher.type : "Receipt";
  $("#voucherDate").value = voucher ? voucher.date : todayISO();
  $("#voucherNo").value = voucher ? voucher.number : nextVoucherNumber("Receipt");
  $("#amount").value = voucher ? voucher.amount : "";
  $("#gstRate").value = voucher ? String(voucher.gstRate) : "0";
  $("#tdsRate").value = voucher ? String(voucher.tdsRate) : "0";
  $("#narration").value = voucher ? voucher.narration : "";
  if (!voucher) applyTypeDefaults(); else updateVoucherCalc();
  $("#voucherDialog").showModal();
  $("#amount").focus();
}

/* ---------- ledger dialog ---------- */

function openLedgerDialog(ledger) {
  editingLedgerId = ledger ? ledger.id : null;
  $("#ledgerEyebrow").textContent = ledger ? "EDIT LEDGER" : "LEDGER MASTER";
  $("#ledgerDialogTitle").textContent = ledger ? `Edit ${ledger.name}` : "Create ledger";
  $("#ledgerSubmit").textContent = ledger ? "Save changes" : "Save ledger";
  $("#ledgerError").textContent = "";
  $("#ledgerName").value = ledger ? ledger.name : "";
  $("#ledgerGroup").value = ledger ? ledger.group : "Indirect Expenses";
  $("#openingBalance").value = ledger ? ledger.openingBalance : 0;
  $("#openingType").value = ledger ? ledger.openingType : "Dr";
  $("#ledgerDialog").showModal();
  $("#ledgerName").focus();
}

/* ---------- export / backup ---------- */

function download(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function exportCsv() {
  const header = ["Date", "Voucher Number", "Type", "Debit Ledger", "Credit Ledger",
    "Amount", "GST Rate %", "GST Amount", "TDS Rate %", "TDS Amount", "Net Amount", "Narration"];
  const rows = [...state.vouchers]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((v) => [v.date, v.number, v.type,
      ledgerById(v.debitLedgerId)?.name || "", ledgerById(v.creditLedgerId)?.name || "",
      v.amount, v.gstRate, gstOf(v), v.tdsRate, tdsOf(v), netOf(v), v.narration]);
  const csv = [header, ...rows]
    .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(","))
    .join("\n");
  download("ledgerflow-vouchers.csv", csv, "text/csv;charset=utf-8;");
  toast("Vouchers exported to CSV.");
}

/* ---------- events ---------- */

const VIEWS = ["dashboard", "vouchers", "ledgers", "reports", "data"];
function showView(name) {
  const view = VIEWS.includes(name) ? name : "dashboard";
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  document.querySelectorAll(".nav[data-view]").forEach((link) => {
    const active = link.dataset.view === view;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  return view;
}
function viewFromHash() {
  return showView(window.location.hash.replace(/^#/, ""));
}

function init() {
  const groupSelect = $("#ledgerGroup");
  GROUPS.forEach((group) => {
    const option = el("option", "", group);
    option.value = group;
    groupSelect.append(option);
  });

  $("#newVoucherBtn").addEventListener("click", () => openVoucherDialog(null));
  $("#newVoucherBtn2").addEventListener("click", () => openVoucherDialog(null));
  $("#closeDialog").addEventListener("click", () => $("#voucherDialog").close());
  $("#newLedgerBtn").addEventListener("click", () => openLedgerDialog(null));
  $("#closeLedgerDialog").addEventListener("click", () => $("#ledgerDialog").close());
  $("#searchInput").addEventListener("input", renderVouchers);
  $("#typeFilter").addEventListener("change", renderVouchers);
  $("#ledgerSearch").addEventListener("input", renderLedgers);
  $("#exportBtn").addEventListener("click", exportCsv);
  $("#printBtn").addEventListener("click", () => window.print());

  $("#voucherType").addEventListener("change", applyTypeDefaults);
  ["amount", "gstRate", "tdsRate"].forEach((id) =>
    $("#" + id).addEventListener("input", updateVoucherCalc));

  $("#voucherForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const error = $("#formError");
    const type = $("#voucherType").value;
    const number = $("#voucherNo").value.trim();
    const amount = round2($("#amount").value);
    const debitLedgerId = $("#debitLedger").value;
    const creditLedgerId = $("#creditLedger").value;
    const taxable = type === "Receipt" || type === "Payment";
    if (!number) { error.textContent = "Enter a voucher number."; return; }
    if (state.vouchers.some((v) => v.id !== editingVoucherId &&
        v.number.toLowerCase() === number.toLowerCase())) {
      error.textContent = "This voucher number already exists."; return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      error.textContent = "Enter an amount greater than zero."; return;
    }
    if (!debitLedgerId || !creditLedgerId) {
      error.textContent = "Select debit and credit ledgers."; return;
    }
    if (debitLedgerId === creditLedgerId) {
      error.textContent = "Debit and credit ledgers must be different."; return;
    }
    const voucher = {
      id: editingVoucherId || uid(),
      date: $("#voucherDate").value || todayISO(),
      number, type, debitLedgerId, creditLedgerId, amount,
      gstRate: taxable ? Number($("#gstRate").value) : 0,
      tdsRate: taxable ? Number($("#tdsRate").value) : 0,
      narration: $("#narration").value.trim()
    };
    if (editingVoucherId) {
      state.vouchers = state.vouchers.map((v) => (v.id === editingVoucherId ? voucher : v));
    } else {
      state.vouchers.push(voucher);
    }
    save(); render();
    $("#voucherDialog").close();
    toast(`Voucher ${number} saved.`);
  });

  $("#ledgerForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const error = $("#ledgerError");
    const name = $("#ledgerName").value.trim();
    if (!name) { error.textContent = "Enter a ledger name."; return; }
    if (state.ledgers.some((l) => l.id !== editingLedgerId &&
        l.name.toLowerCase() === name.toLowerCase())) {
      error.textContent = "A ledger with this name already exists."; return;
    }
    const ledger = {
      id: editingLedgerId || uid(),
      name,
      group: $("#ledgerGroup").value,
      openingBalance: Math.max(0, round2($("#openingBalance").value)),
      openingType: $("#openingType").value
    };
    if (editingLedgerId) {
      state.ledgers = state.ledgers.map((l) => (l.id === editingLedgerId ? ledger : l));
    } else {
      state.ledgers.push(ledger);
    }
    save(); render();
    $("#ledgerDialog").close();
    toast(`Ledger "${name}" saved.`);
  });

  const loadSample = () => {
    if (!confirm("Load sample data? This replaces current ledgers and vouchers.")) return;
    state = sampleState();
    save(); render();
    toast("Sample data loaded.");
  };
  $("#sampleBtn").addEventListener("click", loadSample);
  $("#sampleBtn2").addEventListener("click", loadSample);

  $("#resetBtn").addEventListener("click", () => {
    if (!confirm("Reset all data? Ledgers return to defaults and all vouchers are removed.")) return;
    state = emptyState();
    save(); render();
    toast("All data reset.");
  });

  $("#backupBtn").addEventListener("click", () => {
    download(`ledgerflow-backup-${todayISO()}.json`,
      JSON.stringify({ app: "LedgerFlow", exportedAt: new Date().toISOString(), ...state }, null, 2),
      "application/json");
    toast("JSON backup downloaded.");
  });

  $("#restoreInput").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    file.text().then((text) => {
      const restored = sanitizeState(JSON.parse(text));
      if (!restored) { toast("That file is not a valid LedgerFlow backup."); return; }
      if (!confirm("Restore this backup? It replaces current ledgers and vouchers.")) return;
      state = restored;
      save(); render();
      toast("Backup restored.");
    }).catch(() => toast("Could not read that backup file."));
  });

  window.addEventListener("hashchange", viewFromHash);
  viewFromHash();

  save();
  render();
}

init();
