"use strict";
/* Nexora v6.2 (formerly LedgerFlow) — static, local-first ERP finance dashboard.
   v3 adds Company Master, Project Master and User Management;
   vouchers carry companyId/projectId and reports filter by them.
   Accounting model: every voucher expands into balanced debit/credit
   entries (see voucherEntries). Amount is the value before GST/TDS.
   Receipt: Dr bank/cash (net), Dr TDS Receivable, Cr income/customer, Cr GST Payable.
   Payment: Dr expense/vendor, Dr Input GST, Cr TDS Payable, Cr bank/cash (net).
   Journal / Contra: Dr one ledger, Cr another (no GST/TDS). */

const STORAGE_KEY = "ledgerflow-state-v6";
const V5_STORAGE_KEY = "ledgerflow-state-v5";
const V4_STORAGE_KEY = "ledgerflow-state-v4";
const V3_STORAGE_KEY = "ledgerflow-state-v3";
const V2_STORAGE_KEY = "ledgerflow-state-v2";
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
const VOUCHER_PREFIX = { Receipt: "RV", Payment: "PV", Journal: "JV", Contra: "CV",
  Depreciation: "DEP", Opening: "OP", Closing: "CL", Reversal: "REV" };
/* F-06: control ledgers — manual journals blocked, module posting only. */
const CONTROL_LEDGER_NAMES = new Set(["Trade Payables", "Vendor Payable",
  "GRNI - Goods Received Not Invoiced", "Input GST", "Input CGST", "Input SGST",
  "Input IGST", "Output CGST", "Output SGST", "Output IGST", "GST Payable",
  "TDS Payable", "TDS Receivable", "TCS Payable", "Inventory - Stock in Hand",
  "Inventory / WIP", "Vendor Advance", "Customer Advance"]);
function isControlLedger(ledger) {
  return Boolean(ledger && (ledger.isControl || CONTROL_LEDGER_NAMES.has(ledger.name)));
}
const FINANCE_COLLECTIONS = ["accountGroups", "financialYears", "accountingPeriods",
  "bankAccounts", "bankStatements", "bankReconciliations", "fixedAssets", "accruals",
  "taxChallans", "yearEndClosings"];
const GROUP_ROOT = {
  "Cash-in-Hand": "Assets", "Bank Accounts": "Assets", "Sundry Debtors": "Assets",
  "Current Assets": "Assets", "Fixed Assets": "Assets", "Loans & Advances": "Assets",
  "Sundry Creditors": "Liabilities", "Current Liabilities": "Liabilities",
  "Duties & Taxes": "Liabilities", "Capital Account": "Equity",
  "Direct Income": "Income", "Indirect Income": "Income",
  "Direct Expenses": "Expenses", "Indirect Expenses": "Expenses"
};
const FINANCE_COA = [
  ["Cash in Hand", "Cash-in-Hand", "Dr", ["Cash"]],
  ["Bank Account", "Bank Accounts", "Dr", []],
  ["Trade Receivables", "Sundry Debtors", "Dr", []],
  ["Inventory - Stock in Hand", "Current Assets", "Dr", ["Inventory / WIP"]],
  ["Input CGST", "Current Assets", "Dr", []], ["Input SGST", "Current Assets", "Dr", []],
  ["Input IGST", "Current Assets", "Dr", []], ["Input GST", "Current Assets", "Dr", []],
  ["TDS Receivable", "Current Assets", "Dr", []],
  ["Vendor Advance", "Loans & Advances", "Dr", []],
  ["Plant & Machinery", "Fixed Assets", "Dr", []],
  ["Accumulated Depreciation", "Fixed Assets", "Cr", []],
  ["Prepaid Expenses", "Current Assets", "Dr", []],
  ["Trade Payables", "Sundry Creditors", "Cr", []],
  ["GRNI - Goods Received Not Invoiced", "Current Liabilities", "Cr", []],
  ["Output CGST", "Duties & Taxes", "Cr", []], ["Output SGST", "Duties & Taxes", "Cr", []],
  ["Output IGST", "Duties & Taxes", "Cr", []], ["GST Payable", "Duties & Taxes", "Cr", []],
  ["TDS Payable", "Duties & Taxes", "Cr", []], ["TCS Payable", "Duties & Taxes", "Cr", []],
  ["Salary Payable", "Current Liabilities", "Cr", []],
  ["Customer Advance", "Current Liabilities", "Cr", []],
  ["Loans", "Current Liabilities", "Cr", []],
  ["Capital Account", "Capital Account", "Cr", []],
  ["Retained Earnings", "Capital Account", "Cr", []],
  ["Sales Revenue", "Direct Income", "Cr", ["Sales Income"]],
  ["Service Income", "Indirect Income", "Cr", []],
  ["Other Income", "Indirect Income", "Cr", []],
  ["Purchases", "Direct Expenses", "Dr", []],
  ["Construction Cost", "Direct Expenses", "Dr", []],
  ["Salary Expense", "Indirect Expenses", "Dr", []],
  ["Rent", "Indirect Expenses", "Dr", ["Office Rent"]],
  ["Professional Fees", "Indirect Expenses", "Dr", []],
  ["Purchase Price Variance", "Indirect Expenses", "Dr", []],
  ["Depreciation Expense", "Indirect Expenses", "Dr", []],
  ["Interest Expense", "Indirect Expenses", "Dr", []],
  ["Admin Expenses", "Indirect Expenses", "Dr", []],
  ["Rounding Difference", "Indirect Expenses", "Dr", []]
];
const FINANCE_TABS = [["coa", "Chart of Accounts"], ["periods", "Periods"],
  ["bank", "Bank & BRS"], ["gst", "GST"], ["tds", "TDS"],
  ["assets", "Fixed Assets"], ["accruals", "Accruals"], ["yearend", "Year-End"]];
/* QA-08: old local P2P engine/forms/seed removed — Purchase is server-only.
   Pre-existing browser legacy arrays are preserved read-only (never created
   or mutated here) solely so the Legacy Migration wizard can import them. */
const LEGACY_P2P_KEYS = ["vendors", "items", "purchaseRequisitions", "purchaseOrders",
  "grns", "vendorInvoices", "debitNotes", "vendorPayments"];
const PURCHASE_TABS = [
  ["p2pDashboard", "P2P Dashboard"], ["p2pReports", "P2P Reports (17)"],
  ["p2pWorklists", "P2P Worklists"],
  ["serverBranches", "Branches"], ["serverVendors", "Vendors"], ["serverItems", "Items"],
  ["serverPr", "PR"], ["serverRfq", "RFQ"], ["serverComparative", "Comparative"], ["serverPo", "PO"],
  ["serverGrn", "GRN"], ["serverSes", "SES / RA"], ["serverBills", "Bills"],
  ["serverNotes", "Notes (DN/CN)"], ["serverPayments", "Payments"],
  ["documents", "Documents"], ["legacyMigration", "Legacy Migration"], ["p2pConfig", "P2P Config"]
];

const $ = (sel) => document.querySelector(sel);
/* F-03: ALL money is stored as integer paise. Display divides by 100.
   Rounding policy: round-half-up per line; residual difference (<= Rs 1)
   posts to the Rounding Difference ledger in postJournal. */
const roundPaise = (n) => { const x = Number(n) || 0;
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5); };
const round2 = roundPaise; /* legacy name: now rounds to integer paise */
const toPaise = (rupees) => {
  const text = String(rupees == null ? "" : rupees).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return roundPaise((Number(rupees) || 0) * 100);
  const frac = (m[3] || "") + "000";
  let paise = Number(m[2]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) paise += 1; /* round-half-up at 3rd decimal */
  return m[1] === "-" ? -paise : paise;
};
const fromPaise = (paise) => (Number(paise) || 0) / 100;
const rupees = (paise) => fromPaise(paise).toFixed(2);
const money = (paise) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2
}).format(fromPaise(paise));
/* Tile short form: lakh/crore. Exact figure stays in title/detail. */
const moneyShort = (paise) => {
  const r = fromPaise(paise), abs = Math.abs(r);
  if (abs >= 1e7) return `${r < 0 ? "−" : ""}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${r < 0 ? "−" : ""}₹${(abs / 1e5).toFixed(2)} L`;
  return money(paise);
};
const uid = () => "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
const todayISO = () => new Date().toISOString().slice(0, 10);
const fmtDate = (iso) => {
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

function defaultLedgers() {
  const rows = [
    ["Cash", "Cash-in-Hand", 1500000, "Dr"],
    ["Bank Account", "Bank Accounts", 10000000, "Dr"],
    ["Capital Account", "Capital Account", 11500000, "Cr"],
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
    name, group, openingBalance, openingType, isControl: CONTROL_LEDGER_NAMES.has(name)
  }));
}


const MODULES = ["Dashboard", "Companies", "Projects", "Vouchers", "Purchase", "Finance", "Ledgers", "Reports", "Users", "Backup & Data"];
const PERMISSIONS = ["Admin", "HOD", "Approval", "Draft", "View"];
const COMPANY_STATUSES = ["Ltd Company", "Private Limited", "LLP", "Partnership", "Proprietorship", "Trust", "Society", "Other"];
/* F-25: no demo credentials. Sample users are disabled placeholders;
   real login is server-side (server/) with scrypt + HttpOnly cookie. */

function companyCodeOf(name) {
  const words = String(name || "").replace(/[^A-Za-z ]/g, " ").split(/\s+/).filter(Boolean);
  const code = words.map((w) => w[0]).join("").toUpperCase().slice(0, 6);
  return code || "CO";
}
function defaultCompany() {
  return {
    id: "company-default", name: "My Company", code: "MC",
    communicationAddress: "", city: "", country: "India", state: "", pincode: "",
    phone: "", mobile: "", email: "", registeredAddress: "",
    erpGoLiveDate: todayISO(), booksBeginningFrom: todayISO(), msme: "NA",
    financialYear: "1st April - 31st March", amountFormat: "00,00,000.00",
    timezone: "Asia/Kolkata", companyStatus: "Private Limited", companyAddress: "",
    totalShares: 0, sharePrice: 0, tanNo: "", cessNo: "", cinNo: "",
    panNo: "", gstin: "", gstType: "Regular", remarks: "", status: "Active"
  };
}
function defaultProject(companyId) {
  return {
    id: "project-default", companyId, projectType: "General", clientName: "",
    name: "General Project", code: "GEN-001", budgetApplicable: "No", withGst: "Yes",
    hideGraphicalReportFields: false, startDate: todayISO(), projectManager: "",
    contactDetails: "", email: "", gstin: "", country: "India", state: "",
    projectAddress: "", location: "", city: "", pincode: "",
    financialEffectFromGrn: "No", financialEffectFromGin: "No",
    summaryPostingFromBills: "No", remarks: "", status: "Active"
  };
}
function seedUsers(companies, projects) {
  const allCompanies = companies.map((c) => c.id);
  const allProjects = projects.map((pr) => pr.id);
  const base = { telephoneExtension: "", hideForms: [], accessAccountGroups: [], accessLedgers: [],
    active: "Yes", dashboardBiCharts: "Yes", frontPage: "Dashboard", maximumPendingTasks: 0 };
  return [
    { ...base, id: "user-admin", login: "admin", name: "Admin User", passwordHash: "", hashAlgo: "none (server auth)", active: "No",
      mobile: "9000000001", email: "admin@example.com", permission: "Admin",
      accessCompanies: allCompanies, accessProjects: allProjects },
    { ...base, id: "user-hod", login: "hod", name: "HOD User", passwordHash: "", hashAlgo: "none (server auth)", active: "No",
      mobile: "9000000002", email: "hod@example.com", permission: "HOD",
      accessCompanies: allCompanies.slice(0, 1), accessProjects: allProjects.slice(0, 2), frontPage: "Reports" },
    { ...base, id: "user-view", login: "view", name: "View User", passwordHash: "", hashAlgo: "none (server auth)", active: "No",
      mobile: "9000000003", email: "view@example.com", permission: "View", hideForms: ["Users", "Backup & Data"],
      accessCompanies: allCompanies.slice(0, 1), accessProjects: allProjects.slice(0, 1),
      dashboardBiCharts: "No", frontPage: "Dashboard" }
  ];
}
function sampleCompanies() {
  return [
    { ...defaultCompany(), id: "company-srel", name: "Kiran Infra", code: "SREL",
      communicationAddress: "Head Office, Mumbai", city: "Mumbai", state: "Maharashtra", pincode: "400001",
      email: "info@srel.com", registeredAddress: "Head Office, Mumbai",
      erpGoLiveDate: "2026-04-01", booksBeginningFrom: "2012-04-01", companyStatus: "Ltd Company",
      companyAddress: "Head Office, Mumbai, Mumbai - 400001", gstType: "Regular" },
    { ...defaultCompany(), id: "company-llp", name: "Nexora Demo LLP", code: "NXDL",
      communicationAddress: "Demo Office, Pune", city: "Pune", state: "Maharashtra", pincode: "411001",
      email: "demo@nexora.example", registeredAddress: "Demo Office, Pune",
      erpGoLiveDate: "2026-04-01", booksBeginningFrom: "2026-04-01", companyStatus: "LLP",
      companyAddress: "Demo Office, Pune, Pune - 411001", gstType: "Regular" }
  ];
}
function sampleProjects() {
  return [
    { ...defaultProject("company-srel"), id: "project-evio", name: "The Classique", code: "EVIO-001",
      projectType: "Real Estate", clientName: "Evio Client", projectAddress: "Evio Site, Mumbai",
      location: "Mumbai", city: "Mumbai", state: "Maharashtra", pincode: "400001", withGst: "Yes" },
    { ...defaultProject("company-srel"), id: "project-skyline", name: "Skyline Heights", code: "SKY-002",
      projectType: "Real Estate", clientName: "Skyline Client", projectAddress: "Skyline Site, Thane",
      location: "Thane", city: "Thane", state: "Maharashtra", pincode: "400601", withGst: "Yes" },
    { ...defaultProject("company-llp"), id: "project-erp", name: "ERP Implementation", code: "ERP-003",
      projectType: "Services", clientName: "Demo Client", projectAddress: "Demo Office, Pune",
      location: "Pune", city: "Pune", state: "Maharashtra", pincode: "411001", withGst: "Yes" }
  ];
}

function emptyState() {
  const companies = [defaultCompany()];
  const projects = [defaultProject(companies[0].id)];
  return withStateDefaults({ version: 6, moneyUnit: "paise", ledgers: defaultLedgers(), vouchers: [], companies, projects,
    users: seedUsers(companies, projects).slice(0, 1) });
}

function dateMonthsAgo(monthsAgo, day) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, Math.min(day, 28));
  return d.toISOString().slice(0, 10);
}

function sampleState() {
  const ledgers = defaultLedgers();
  const id = (name) => ledgers.find((l) => l.name === name).id;
  const companies = sampleCompanies();
  const projects = sampleProjects();
  const assignment = {
    "RV-102": ["company-srel", "project-skyline"], "PV-202": ["company-srel", "project-skyline"],
    "RV-105": ["company-llp", "project-erp"], "JV-301": ["company-llp", "project-erp"],
    "RV-106": ["company-llp", "project-erp"], "PV-205": ["company-llp", "project-erp"]
  };
  const v = (monthsAgo, day, number, type, debit, credit, amount, gstRate, tdsRate, narration) => {
    const [companyId, projectId] = assignment[number] || ["company-srel", "project-evio"];
    return {
      id: uid() + number, date: dateMonthsAgo(monthsAgo, day), number, type,
      debitLedgerId: id(debit), creditLedgerId: id(credit),
      amount: toPaise(amount), gstRate, tdsRate, narration, companyId, projectId, status: "Posted"
    };
  };
  const vouchers = [
    v(8,5,"RV-090","Receipt","Bank Account","Service Income",150000,18,10,"The Classique booking advance"),
    v(7,10,"PV-190","Payment","Salary Expense","Bank Account",60000,0,0,"Site staff salary Apr"),
    v(6,8,"JV-290","Journal","Office Rent","Vendor Payable",35000,18,10,"Site office rent accrued"),
    v(5,15,"CV-390","Contra","Cash","Bank Account",25000,0,0,"Cash for site expenses"),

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
  return withStateDefaults({ version: 6, moneyUnit: "paise", ledgers, vouchers, companies, projects, users: seedUsers(companies, projects) });
}

/* ---------- state load / migrate / save ---------- */

const str = (v) => String(v == null ? "" : v).trim();
const strArray = (v) => Array.isArray(v) ? v.map(str).filter(Boolean) : [];

function sanitizeCompanies(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c) => c && str(c.name)).map((c) => ({
    ...defaultCompany(),
    id: String(c.id || uid()), name: str(c.name), code: str(c.code) || companyCodeOf(c.name),
    communicationAddress: str(c.communicationAddress), city: str(c.city), country: str(c.country) || "India",
    state: str(c.state), pincode: str(c.pincode), phone: str(c.phone), mobile: str(c.mobile),
    email: str(c.email), registeredAddress: str(c.registeredAddress),
    erpGoLiveDate: /^\d{4}-\d{2}-\d{2}$/.test(c.erpGoLiveDate) ? c.erpGoLiveDate : todayISO(),
    booksBeginningFrom: /^\d{4}-\d{2}-\d{2}$/.test(c.booksBeginningFrom) ? c.booksBeginningFrom : todayISO(),
    msme: ["NA", "Micro", "Small", "Medium"].includes(c.msme) ? c.msme : "NA",
    financialYear: str(c.financialYear) || "1st April - 31st March",
    amountFormat: str(c.amountFormat) || "00,00,000.00", timezone: str(c.timezone) || "Asia/Kolkata",
    companyStatus: str(c.companyStatus) || "Private Limited", companyAddress: str(c.companyAddress),
    totalShares: Math.max(0, Number(c.totalShares) || 0), sharePrice: Math.max(0, round2(c.sharePrice)),
    tanNo: str(c.tanNo).toUpperCase(), cessNo: str(c.cessNo), cinNo: str(c.cinNo).toUpperCase(),
    panNo: str(c.panNo).toUpperCase(), gstin: str(c.gstin).toUpperCase(),
    gstType: str(c.gstType) || "Regular", remarks: str(c.remarks),
    status: c.status === "Inactive" ? "Inactive" : "Active", deleted: Boolean(c.deleted)
  }));
}
function sanitizeProjects(raw, companies) {
  if (!Array.isArray(raw)) return [];
  const companyIds = new Set(companies.map((c) => c.id));
  return raw.filter((pr) => pr && str(pr.name) && companyIds.has(pr.companyId)).map((pr) => ({
    ...defaultProject(pr.companyId),
    id: String(pr.id || uid()), companyId: pr.companyId, projectType: str(pr.projectType),
    clientName: str(pr.clientName), name: str(pr.name), code: str(pr.code).toUpperCase(),
    budgetApplicable: pr.budgetApplicable === "Yes" ? "Yes" : "No",
    withGst: pr.withGst === "No" ? "No" : "Yes",
    hideGraphicalReportFields: Boolean(pr.hideGraphicalReportFields),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(pr.startDate) ? pr.startDate : todayISO(),
    projectManager: str(pr.projectManager), contactDetails: str(pr.contactDetails),
    email: str(pr.email), gstin: str(pr.gstin).toUpperCase(),
    country: str(pr.country) || "India", state: str(pr.state),
    projectAddress: str(pr.projectAddress), location: str(pr.location), city: str(pr.city),
    pincode: str(pr.pincode),
    financialEffectFromGrn: pr.financialEffectFromGrn === "Yes" ? "Yes" : "No",
    financialEffectFromGin: pr.financialEffectFromGin === "Yes" ? "Yes" : "No",
    summaryPostingFromBills: pr.summaryPostingFromBills === "Yes" ? "Yes" : "No",
    remarks: str(pr.remarks), status: pr.status === "Inactive" ? "Inactive" : "Active", deleted: Boolean(pr.deleted)
  }));
}
function sanitizeUsers(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((u) => u && str(u.login) && str(u.name)).map((u) => ({
    id: String(u.id || uid()), login: str(u.login), name: str(u.name),
    passwordHash: str(u.passwordHash), hashAlgo: str(u.hashAlgo) || "SHA-256",
    mobile: str(u.mobile), email: str(u.email), telephoneExtension: str(u.telephoneExtension),
    permission: PERMISSIONS.includes(u.permission) ? u.permission : "View",
    hideForms: strArray(u.hideForms), accessCompanies: strArray(u.accessCompanies),
    accessProjects: strArray(u.accessProjects), accessAccountGroups: strArray(u.accessAccountGroups),
    accessLedgers: strArray(u.accessLedgers),
    active: u.active === "No" ? "No" : "Yes",
    dashboardBiCharts: u.dashboardBiCharts === "No" ? "No" : "Yes",
    frontPage: MODULES.includes(u.frontPage) ? u.frontPage : "Dashboard",
    maximumPendingTasks: Math.max(0, Math.floor(Number(u.maximumPendingTasks) || 0)), deleted: Boolean(u.deleted)
  }));
}

/* F-03 migration: pre-v6 states stored rupees; convert money fields x100 once. */
const MONEY_KEYS = new Set(["amount", "openingBalance", "sharePrice", "debit", "credit",
  "taxable", "gst", "cgst", "sgst", "igst", "tdsAmount", "gstAmount", "gstReversal",
  "total", "totalPayable", "paidAmount", "debitNoteAmount", "advanceAdjusted",
  "excessToAdvance", "cost", "salvageValue", "accumulatedDepreciation", "balance",
  "bookBalance", "statementBalance", "difference", "unmatchedStatementAmount",
  "unmatchedBookAmount", "retained", "profit", "totalAssets", "totalLiabilities"]);
function convertMoneyToPaise(node) {
  if (Array.isArray(node)) { node.forEach(convertMoneyToPaise); return node; }
  if (node && typeof node === "object") {
    const isAsset = "method" in node && "lifeYears" in node; /* asset rate = % */
    Object.keys(node).forEach((key) => {
      const value = node[key];
      if (typeof value === "number" && (MONEY_KEYS.has(key) ||
          (key === "rate" && !isAsset && "itemId" in node))) {
        node[key] = toPaise(value);
      } else convertMoneyToPaise(value);
    });
  }
  return node;
}
/* F-05: strict all-or-nothing import validation. Returns error list;
   empty list = valid. Never silently drops/coerces financial rows. */
function validateImport(raw) {
  const errors = [];
  if (!raw || typeof raw !== "object") return ["Backup is not a JSON object."];
  if (!Array.isArray(raw.ledgers) || !raw.ledgers.length) errors.push("ledgers: missing or empty.");
  if (!Array.isArray(raw.vouchers)) errors.push("vouchers: missing.");
  if (errors.length) return errors;
  const ledgerIds = new Set();
  raw.ledgers.forEach((l, i) => {
    if (!l || !str(l.name)) { errors.push(`ledgers[${i}]: name missing.`); return; }
    const id = String(l.id || "");
    if (!id) errors.push(`ledgers[${i}] (${l.name}): id missing.`);
    if (ledgerIds.has(id)) errors.push(`ledgers[${i}] (${l.name}): duplicate id.`);
    ledgerIds.add(id);
    if (l.openingBalance != null && (!Number.isFinite(Number(l.openingBalance)) || Number(l.openingBalance) < 0))
      errors.push(`ledgers[${i}] (${l.name}): openingBalance negative/invalid.`);
  });
  const companyIds = new Set((raw.companies || []).map((c) => String(c.id)));
  const numbers = new Set();
  (raw.vouchers || []).forEach((v, i) => {
    const label = `vouchers[${i}] (${v?.number || "?"})`;
    if (!v || typeof v !== "object") { errors.push(`${label}: not an object.`); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date || "")) errors.push(`${label}: date invalid.`);
    if (!str(v.number)) errors.push(`${label}: number missing.`);
    if (numbers.has(String(v.number).toLowerCase())) errors.push(`${label}: duplicate voucher number.`);
    numbers.add(String(v.number).toLowerCase());
    if (!ledgerIds.has(v.debitLedgerId)) errors.push(`${label}: debit ledger orphan (${v.debitLedgerId}).`);
    if (!ledgerIds.has(v.creditLedgerId)) errors.push(`${label}: credit ledger orphan (${v.creditLedgerId}).`);
    if (v.companyId && companyIds.size && !companyIds.has(String(v.companyId)))
      errors.push(`${label}: company orphan (${v.companyId}).`);
    if (!(Number(v.amount) > 0)) errors.push(`${label}: amount must be > 0.`);
    if (Array.isArray(v.lines) && v.lines.length) {
      let dr = 0, cr = 0;
      v.lines.forEach((l, j) => {
        if (!ledgerIds.has(l?.ledgerId)) errors.push(`${label} lines[${j}]: ledger orphan.`);
        const d = Number(l?.debit) || 0, c = Number(l?.credit) || 0;
        if (d < 0 || c < 0) errors.push(`${label} lines[${j}]: negative amount.`);
        if (d > 0 && c > 0) errors.push(`${label} lines[${j}]: both debit and credit.`);
        if (d === 0 && c === 0) errors.push(`${label} lines[${j}]: zero line.`);
        dr += d; cr += c;
      });
      if (roundPaise(dr) !== roundPaise(cr))
        errors.push(`${label}: unbalanced journal Dr ${dr} vs Cr ${cr}.`);
    }
  });
  ["vendors", "items", "purchaseOrders", "vendorInvoices", "vendorPayments"].forEach((key) => {
    if (raw[key] != null && !Array.isArray(raw[key])) errors.push(`${key}: must be an array.`);
  });
  (raw.vendorInvoices || []).forEach((inv, i) => {
    if (inv && !(Number(inv.totalPayable) >= 0)) errors.push(`vendorInvoices[${i}]: totalPayable invalid.`);
  });
  return errors;
}
function sanitizeState(raw) {
  if (!raw || !Array.isArray(raw.ledgers) || !Array.isArray(raw.vouchers)) return null;
  if (raw.moneyUnit !== "paise") { raw = convertMoneyToPaise(JSON.parse(JSON.stringify(raw))); }
  const ledgers = raw.ledgers
    .filter((l) => l && typeof l.name === "string" && l.name.trim())
    .map((l) => ({
      id: String(l.id || uid()),
      name: l.name.trim(),
      group: GROUPS.includes(l.group) ? l.group : "Current Assets",
      openingBalance: Math.max(0, round2(l.openingBalance)),
      openingType: l.openingType === "Cr" ? "Cr" : "Dr",
      groupId: str(l.groupId), active: l.active === false ? false : true,
      isControl: Boolean(l.isControl) || CONTROL_LEDGER_NAMES.has(l.name.trim()),
      deleted: Boolean(l.deleted)
    }));
  const hadMasters = Array.isArray(raw.companies) && raw.companies.length > 0;
  let companies = sanitizeCompanies(raw.companies);
  if (!companies.length) companies = [defaultCompany()];
  let projects = sanitizeProjects(raw.projects, companies);
  if (!projects.length) projects = [defaultProject(companies[0].id)];
  let users = sanitizeUsers(raw.users);
  if (!users.length) users = seedUsers(companies, projects).slice(0, 1);
  const ids = new Set(ledgers.map((l) => l.id));
  const companyIds = new Set(companies.map((c) => c.id));
  const projectByIdMap = new Map(projects.map((pr) => [pr.id, pr]));
  const vouchers = raw.vouchers
    .filter((t) => t && ids.has(t.debitLedgerId) && ids.has(t.creditLedgerId) && Number(t.amount) > 0)
    .map((t) => {
      const companyId = companyIds.has(t.companyId) ? t.companyId : companies[0].id;
      let projectId = str(t.projectId);
      const project = projectByIdMap.get(projectId);
      if (!project || project.companyId !== companyId) {
        projectId = hadMasters ? "" : (projects.find((pr) => pr.companyId === companyId)?.id || "");
      }
      return {
        id: String(t.id || uid()),
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayISO(),
        number: String(t.number || "V-1").trim(),
        type: ["Receipt", "Payment", "Journal", "Contra", "Depreciation", "Opening", "Closing", "Reversal"].includes(t.type) ? t.type : "Journal",
        debitLedgerId: t.debitLedgerId,
        creditLedgerId: t.creditLedgerId,
        amount: round2(t.amount),
        gstRate: Math.max(0, Number(t.gstRate) || 0),
        tdsRate: Math.max(0, Number(t.tdsRate) || 0),
        narration: String(t.narration || ""),
        companyId, projectId,
        lines: Array.isArray(t.lines) ? t.lines.filter((l) => l && ids.has(l.ledgerId))
          .map((l) => ({ ledgerId: l.ledgerId, debit: round2(l.debit), credit: round2(l.credit) })) : undefined,
        source: t.source && typeof t.source === "object" ? { docType: str(t.source.docType), docId: str(t.source.docId) } : undefined,
        immutable: true, status: t.status === "Reversed" ? "Reversed" : "Posted",
        reversalOf: str(t.reversalOf), reversedBy: str(t.reversedBy)
      };
    });
  const base = { version: 6, moneyUnit: "paise", ledgers, vouchers, companies, projects, users };
  return sanitizeExtras(raw, base);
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
        amount: toPaise(t.amount), gstRate: 0, tdsRate: 0, status: "Posted",
        narration: String(t.ledger || ""),
        companyId: state.companies[0].id, projectId: state.projects[0].id
      });
    });
    return state.vouchers.length ? state : null;
  } catch { return null; }
}

function loadState() {
  for (const key of [STORAGE_KEY, V5_STORAGE_KEY, V4_STORAGE_KEY, V3_STORAGE_KEY, V2_STORAGE_KEY]) {
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = sanitizeState(JSON.parse(saved));
        if (parsed && (parsed.ledgers.length || parsed.vouchers.length)) return parsed;
        if (parsed) return sampleState();
      }
    } catch { /* try next source */ }
  }
  return migrateLegacy() || sampleState();
}

let state = loadState();
try{let c=state.companies.find(x=>x.id==="company-srel")||state.companies[0]; if(c)c.name="Kiran Infra"; let pr=state.projects.find(x=>x.id==="project-evio")||state.projects[0]; if(pr)pr.name="The Classique"; localStorage.setItem(STORAGE_KEY,JSON.stringify(state));}catch(e){}
let editingVoucherId = null;
let editingLedgerId = null;
let editingCompanyId = null;
let editingProjectId = null;
let editingUserId = null;

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full/blocked */ }
}

function ledgerById(id) { return state.ledgers.find((l) => l.id === id); }
function companyById(id) { return state.companies.find((c) => c.id === id); }
function projectById(id) { return state.projects.find((pr) => pr.id === id); }
function userById(id) { return state.users.find((u) => u.id === id); }
function projectsOfCompany(companyId) {
  return state.projects.filter((pr) => !companyId || pr.companyId === companyId);
}
function vouchersFor(companyId, projectId) {
  return state.vouchers.filter((v) =>
    (!companyId || v.companyId === companyId) && (!projectId || v.projectId === projectId));
}
function filterLabel(companyId, projectId) {
  const company = companyId ? (companyById(companyId)?.name || "Company") : "All companies";
  const project = projectId ? (projectById(projectId)?.name || "Project") : "All projects";
  return `${company} · ${project}`;
}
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
  if (Array.isArray(v.lines) && v.lines.length) {
    return v.lines.filter((l) => l.ledgerId && (l.debit > 0 || l.credit > 0))
      .map((l) => ({ ledgerId: l.ledgerId, debit: round2(l.debit), credit: round2(l.credit) }));
  }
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
function ledgerBalances(includeOpening, vouchers) {
  const balances = new Map(state.ledgers.map((l) => [l.id, 0]));
  if (includeOpening) {
    state.ledgers.forEach((l) => {
      balances.set(l.id, l.openingType === "Dr" ? l.openingBalance : -l.openingBalance);
    });
  }
  (vouchers || state.vouchers).forEach((v) => {
    voucherEntries(v).forEach((e) => {
      if (balances.has(e.ledgerId)) balances.set(e.ledgerId, balances.get(e.ledgerId) + e.debit - e.credit);
    });
  });
  balances.forEach((value, key) => balances.set(key, round2(value)));
  return balances;
}

function taxSummary(vouchers) {
  let output = 0, input = 0, tdsPayable = 0, tdsReceivable = 0;
  (vouchers || state.vouchers).forEach((v) => {
    if (Array.isArray(v.lines) && v.lines.length) {
      v.lines.forEach((l) => {
        const name = ledgerById(l.ledgerId)?.name || "";
        if (["Input GST", "Input CGST", "Input SGST", "Input IGST"].includes(name)) input += (l.debit || 0) - (l.credit || 0);
        if (name === "TDS Payable") tdsPayable += (l.credit || 0) - (l.debit || 0);
      });
      return;
    }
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


function fillCompanySelect(select, options) {
  const { allLabel = "", selected = select.value } = options || {};
  select.innerHTML = "";
  if (allLabel) { const o = el("option", "", allLabel); o.value = ""; select.append(o); }
  [...state.companies].sort((a, b) => a.name.localeCompare(b.name)).forEach((c) => {
    const o = el("option", "", c.status === "Inactive" ? `${c.name} (Inactive)` : c.name);
    o.value = c.id; select.append(o);
  });
  if ([...select.options].some((o) => o.value === selected)) select.value = selected;
  else if (select.options.length) select.selectedIndex = 0;
}
function fillProjectSelect(select, companyId, options) {
  const { emptyLabel = "All projects", selected = select.value } = options || {};
  select.innerHTML = "";
  const empty = el("option", "", emptyLabel); empty.value = ""; select.append(empty);
  projectsOfCompany(companyId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((pr) => {
      const label = companyId ? pr.name : `${pr.name} (${companyById(pr.companyId)?.name || ""})`;
      const o = el("option", "", pr.status === "Inactive" ? `${label} (Inactive)` : label);
      o.value = pr.id; select.append(o);
    });
  if ([...select.options].some((o) => o.value === selected)) select.value = selected;
  else select.value = "";
}
function renderFilterSelects() {
  [["#dashCompanyFilter", "#dashProjectFilter"],
   ["#voucherCompanyFilter", "#voucherProjectFilter"],
   ["#reportCompanyFilter", "#reportProjectFilter"]].forEach(([companySel, projectSel]) => {
    const companySelect = $(companySel), projectSelect = $(projectSel);
    fillCompanySelect(companySelect, { allLabel: "All companies" });
    fillProjectSelect(projectSelect, companySelect.value, { emptyLabel: "All projects" });
  });
  fillCompanySelect($("#projectCompanyFilter"), { allLabel: "All companies" });
  const dashLabel = filterLabel($("#dashCompanyFilter").value, $("#dashProjectFilter").value);
  $("#dashFilterNote").textContent = `Showing ${dashLabel}.`;
  const reportLabel = filterLabel($("#reportCompanyFilter").value, $("#reportProjectFilter").value);
  $("#reportFilterNote").textContent = `Showing ${reportLabel}.`;
  $("#reportTitle").textContent = reportLabel;
}
/* V3 period selector: filters dashboard figures by voucher date.
   "all" (default) preserves the pre-V3 figures exactly. FY = April-March.
   "asof" = FY-to-date up to the chosen date. Previous period = same span
   one FY/month earlier, used only for delta labels. */
function isoOf(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function dashPeriod() {
  const mode = $("#dashPeriodFilter")?.value || "all";
  const now = new Date();
  const fyStart = (d) => new Date(d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1, 3, 1);
  const fyLabel = (start) => `FY ${start.getFullYear()}-${String(start.getFullYear() + 1).slice(2)}`;
  if (mode === "fy") {
    const start = fyStart(now), prev = new Date(start.getFullYear() - 1, 3, 1);
    return { mode, from: isoOf(start), to: isoOf(now), label: fyLabel(start),
      prevFrom: isoOf(prev), prevTo: isoOf(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())) };
  }
  if (mode === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return { mode, from: isoOf(start), to: isoOf(now),
      label: now.toLocaleDateString("en-IN", { month: "long", year: "numeric" }),
      prevFrom: isoOf(prev), prevTo: isoOf(new Date(now.getFullYear(), now.getMonth(), 0)) };
  }
  if (mode === "asof") {
    const asOf = $("#dashAsOfDate")?.value || isoOf(now);
    const end = new Date(asOf + "T00:00:00"), start = fyStart(end);
    return { mode, from: isoOf(start), to: asOf, label: fyLabel(start),
      prevFrom: isoOf(new Date(start.getFullYear() - 1, 3, 1)),
      prevTo: isoOf(new Date(end.getFullYear() - 1, end.getMonth(), end.getDate())) };
  }
  return { mode: "all", from: "", to: "9999-12-31", label: "All time", prevFrom: "", prevTo: "" };
}
function dashBaseVouchers() { return vouchersFor($("#dashCompanyFilter").value, $("#dashProjectFilter").value); }
function inRange(v, from, to) { return (!from || v.date >= from) && v.date <= to; }
function dashVouchers() {
  const per = dashPeriod();
  return dashBaseVouchers().filter((v) => inRange(v, per.from, per.to));
}
function reportVouchers() { return vouchersFor($("#reportCompanyFilter").value, $("#reportProjectFilter").value); }

function kpiFigures(vouchersInPeriod, vouchersToDate, filtered) {
  const movements = ledgerBalances(false, vouchersInPeriod);
  const withOpening = ledgerBalances(!filtered, vouchersToDate);
  let income = 0, expenses = 0, cashBank = 0, cash = 0, bank = 0, receivables = 0, payables = 0;
  state.ledgers.forEach((l) => {
    if (INCOME_GROUPS.has(l.group)) income += -movements.get(l.id);
    if (EXPENSE_GROUPS.has(l.group)) expenses += movements.get(l.id);
    if (CASH_BANK_GROUPS.has(l.group)) cashBank += withOpening.get(l.id);
    if (l.group === "Cash-in-Hand") cash += withOpening.get(l.id);
    if (l.group === "Bank Accounts") bank += withOpening.get(l.id);
    if (l.group === "Sundry Debtors") receivables += withOpening.get(l.id);
    if (l.group === "Sundry Creditors") payables += -withOpening.get(l.id);
  });
  income = round2(income); expenses = round2(expenses);
  return { income, expenses, profit: round2(income - expenses),
    cashBank: round2(cashBank), cash: round2(cash), bank: round2(bank),
    receivables: round2(receivables), payables: round2(payables) };
}
function deltaLabel(current, previous, per) {
  if (per.mode === "all") return "Select FY / month for comparison";
  const diff = round2(current - previous);
  const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "＝";
  const pct = previous !== 0 ? ` (${diff >= 0 ? "+" : "−"}${Math.abs(diff / previous * 100).toFixed(1)}%)` : "";
  return `${arrow} ${money(Math.abs(diff))}${pct} vs previous period`;
}
function sparkline(id, values, label) {
  const host = $(id); if (!host) return;
  const max = Math.max(...values), min = Math.min(...values), span = (max - min) || 1;
  const pts = values.map((v, i) =>
    `${(i / (values.length - 1) * 96 + 2).toFixed(1)},${(26 - (v - min) / span * 22).toFixed(1)}`).join(" ");
  host.innerHTML = `<svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
  host.setAttribute("aria-label", `${label}: ${values.map((v) => money(v)).join(", ")}`);
}

/* Greeting follows IST clock, never hard-coded. */
function updateGreeting() {
  const h1 = $("#greetTitle"); if (!h1) return;
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(now));
  const word = hour >= 5 && hour < 12 ? "Good morning"
    : hour >= 12 && hour < 17 ? "Good afternoon"
    : hour >= 17 && hour < 21 ? "Good evening" : "Good night";
  const user = window.NexoraApi && window.NexoraApi.user;
  const first = user && user.name ? String(user.name).trim().split(/\s+/)[0] : "";
  h1.textContent = first ? `${word}, ${first}` : word;
  const dp = $("#dashDate");
  if (dp) dp.textContent = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(now);
}
setInterval(updateGreeting, 60000);
function renderKpis() {
  const per = dashPeriod();
  const base = dashBaseVouchers();
  const vouchers = base.filter((v) => inRange(v, per.from, per.to));
  const filtered = Boolean($("#dashCompanyFilter").value || $("#dashProjectFilter").value);
  const fig = kpiFigures(vouchers, base.filter((v) => v.date <= per.to), filtered);
  const prev = per.mode === "all" ? null : kpiFigures(
    base.filter((v) => inRange(v, per.prevFrom, per.prevTo)),
    base.filter((v) => v.date <= per.prevTo), filtered);

  const setTile = (id, value) => { const n = $(id); n.textContent = moneyShort(value); n.title = money(value); };
  setTile("#incomeTotal", fig.income);
  setTile("#expenseTotal", fig.expenses);
  setTile("#profitTotal", fig.profit);
  setTile("#cashBankTotal", fig.cashBank);
  setTile("#receivablesTotal", fig.receivables);
  setTile("#payablesTotal", fig.payables);
  const margin = fig.income !== 0 ? ` · margin ${(fig.profit / fig.income * 100).toFixed(1)}%` : "";
  $("#incomeDelta").textContent = prev ? deltaLabel(fig.income, prev.income, per) : deltaLabel(0, 0, per);
  $("#expenseDelta").textContent = prev ? deltaLabel(fig.expenses, prev.expenses, per) : deltaLabel(0, 0, per);
  $("#profitDelta").textContent = (prev ? deltaLabel(fig.profit, prev.profit, per) : "Income less expenses") + margin;
  $("#cashBankDetail").textContent = `Cash ${money(fig.cash)} · Bank ${money(fig.bank)}`;
  $("#receivablesDetail").textContent = prev
    ? deltaLabel(fig.receivables, prev.receivables, per) : "Sundry Debtors balance";
  $("#payablesDetail").textContent = prev
    ? deltaLabel(fig.payables, prev.payables, per) : "Sundry Creditors balance";

  /* Sparklines: last 6 months ending at the period end month. */
  const endRef = per.mode === "all" ? new Date() : new Date(per.to + "T00:00:00");
  const monthKeys = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(endRef.getFullYear(), endRef.getMonth() - i, 1);
    monthKeys.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      end: isoOf(new Date(d.getFullYear(), d.getMonth() + 1, 0)) });
  }
  const series = { income: [], expenses: [], profit: [], cashBank: [] };
  monthKeys.forEach(({ key, end }) => {
    const m = kpiFigures(base.filter((v) => String(v.date).slice(0, 7) === key),
      base.filter((v) => v.date <= end), filtered);
    series.income.push(m.income); series.expenses.push(m.expenses);
    series.profit.push(m.profit); series.cashBank.push(m.cashBank);
  });
  sparkline("#incomeSpark", series.income, "Income trend, last 6 months");
  sparkline("#expenseSpark", series.expenses, "Expenses trend, last 6 months");
  sparkline("#profitSpark", series.profit, "Net profit trend, last 6 months");
  sparkline("#cashSpark", series.cashBank, "Cash and bank trend, last 6 months");

  const label = filterLabel($("#dashCompanyFilter").value, $("#dashProjectFilter").value);
  const asOf = per.mode === "all" ? fmtDate(todayISO()) : fmtDate(per.to);
  $("#dashSubtitle").textContent = `${per.label} · ${label} · as of ${asOf}`;
  $("#dashFilterNote").textContent = per.mode === "all"
    ? `Showing ${label}, all time.`
    : `Showing ${label}, ${per.label} (${fmtDate(per.from)} to ${fmtDate(per.to)}). Balances are as of ${fmtDate(per.to)}.`;

  const tax = taxSummary(vouchers);
  $("#voucherCount").textContent = vouchers.length;
  $("#ledgerCount").textContent = `${state.ledgers.length} ledgers · ${state.companies.length} companies · ${state.projects.length} projects`;
  $("#gstOutput").textContent = money(tax.output);
  $("#gstInput").textContent = money(tax.input);
  $("#gstNet2").textContent = money(tax.net);
  $("#tdsPayable2").textContent = money(tax.tdsPayable);
  $("#tdsReceivable2").textContent = money(tax.tdsReceivable);
}
/* Cash/bank movement of a voucher from its actual Dr/Cr entries, so a
   Receipt debited to a debtor (or Payment credited to a payable) is not
   counted as cash flow, and multi-line vouchers are handled. */
function cashMovement(v) {
  let inflow = 0, outflow = 0;
  voucherEntries(v).forEach((e) => {
    const l = ledgerById(e.ledgerId);
    if (l && CASH_BANK_GROUPS.has(l.group)) { inflow += e.debit; outflow += e.credit; }
  });
  return { inflow: round2(inflow), outflow: round2(outflow), net: round2(inflow - outflow) };
}
/* v12.0 bento dashboard: every figure from real local books. */
function renderBento() {
  const esc = (x)=>String(x).replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const host = $("#bentoArea"); if (!host) return;
  const vouchers = dashVouchers();
  const per = dashPeriod();
  const now = per.mode === "all" ? new Date() : new Date(per.to + "T00:00:00");
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`,
      label: d.toLocaleDateString("en-IN",{month:"short"}), net: 0 });
  }
  /* Respect the period filter like every other bento card (v12.2 audit:
     previously the trend ignored it and could disagree with the bar
     chart below). Company/project filter is already in dashVouchers(). */
  vouchers.forEach((v) => {
    const m = months.find((x) => x.key === String(v.date).slice(0,7));
    if (m) m.net += cashMovement(v).net;
  });
  const vals = months.map((m)=>m.net);
  const max = Math.max(1,...vals), min = Math.min(0,...vals), span=(max-min)||1;
  const pts = vals.map((v,i)=>[i/(vals.length-1)*560+20, 150-((v-min)/span)*130]);
  const line = pts.map((p)=>p.map((n)=>n.toFixed(1)).join(",")).join(" ");
  const zeroY = (150-((0-min)/span)*130).toFixed(1);
  host.innerHTML = `<svg viewBox="0 0 600 170" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="bentoFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fafafa" stop-opacity=".32"/><stop offset="1" stop-color="#fafafa" stop-opacity="0"/>
    </linearGradient></defs>
    ${[30,70,110,150].map((y)=>`<line x1="20" x2="580" y1="${y}" y2="${y}" stroke="#262626"/>`).join("")}
    <line x1="20" x2="580" y1="${zeroY}" y2="${zeroY}" stroke="#525252" stroke-dasharray="4 4"/>
    <polygon points="20,${zeroY} ${line} 580,${zeroY}" fill="url(#bentoFill)"/>
    <polyline points="${line}" fill="none" stroke="#fafafa" stroke-width="2.5" stroke-linejoin="round"/>
    ${pts.map((p,i)=>`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.5" fill="#0a0a0a" stroke="#fafafa" stroke-width="2"><title>${months[i].label}: ${money(months[i].net)}</title></circle>`).join("")}
  </svg>`;
  host.setAttribute("aria-label","Monthly net cash flow: "+months.map((m)=>`${m.label} ${money(m.net)}`).join(", "));
  $("#bentoAxis").innerHTML = months.map((m)=>`<span>${m.label}</span>`).join("");
  const net6 = vals.reduce((a,b)=>a+b,0);
  $("#bentoNetTag").textContent = `6M net ${moneyShort(net6)}`;

  const rank = (rows, hostSel, emptySel) => {
    const top = rows.filter((r)=>r.value>0).sort((a,b)=>b.value-a.value).slice(0,4);
    const maxV = Math.max(1,...top.map((r)=>r.value));
    $(hostSel).innerHTML = top.map((r)=>`<li><span class="bento-rank-name">${esc(r.name)}</span>
      <span class="bento-rank-bar"><i style="width:${Math.round(r.value/maxV*100)}%"></i></span>
      <strong>${moneyShort(r.value)}</strong></li>`).join("");
    $(emptySel).hidden = top.length>0;
  };
  const byProject = new Map(), byLedger = new Map();
  vouchers.forEach((v)=>{
    /* Project value = net voucher value; multi-line vouchers use total
       debit (their amount field alone understates the entry). */
    const entries = voucherEntries(v);
    const val = (Array.isArray(v.lines) && v.lines.length)
      ? entries.reduce((s,e)=>s+e.debit,0) : Math.abs(netOf(v));
    const pn = projectById(v.projectId)?.name || "No project";
    byProject.set(pn,(byProject.get(pn)||0)+val);
    /* Ledger movement = actual Dr+Cr per entry (v12.2 audit: previously
       the net incl. GST/TDS was credited to income/expense ledgers, e.g.
       Service Income showed Rs 2.45L for Rs 2.27L of credits, and tax /
       multi-line ledgers were missing entirely). */
    entries.forEach((e)=>{
      const n = ledgerById(e.ledgerId)?.name;
      if(n) byLedger.set(n,(byLedger.get(n)||0)+e.debit+e.credit);
    });
  });
  rank([...byProject].map(([name,value])=>({name,value})),"#bentoProjects","#bentoProjectsEmpty");
  rank([...byLedger].map(([name,value])=>({name,value})),"#bentoLedgers","#bentoLedgersEmpty");

  const fig = kpiFigures(vouchers, dashBaseVouchers().filter((v)=>v.date<=per.to),
    Boolean($("#dashCompanyFilter").value||$("#dashProjectFilter").value));
  const margin = fig.income!==0 ? fig.profit/fig.income*100 : 0;
  const shown = Math.max(0,Math.min(100,margin));
  const circ = 2*Math.PI*52;
  $("#bentoRing").innerHTML = `<svg viewBox="0 0 128 128" aria-hidden="true">
    <circle cx="64" cy="64" r="52" fill="none" stroke="#262626" stroke-width="11"/>
    <circle cx="64" cy="64" r="52" fill="none" stroke="#fafafa" stroke-width="11" stroke-linecap="round"
      stroke-dasharray="${(circ*shown/100).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 64 64)"/>
    <text x="64" y="62" text-anchor="middle" fill="#fafafa" font-size="24" font-weight="700">${fig.income===0 ? "—" : margin.toFixed(1)+"%"}</text>
    <text x="64" y="82" text-anchor="middle" fill="#8a8a8a" font-size="10">MARGIN</text></svg>`;
  $("#bentoRing").setAttribute("aria-label",`Profit margin ${margin.toFixed(1)} percent`);
  $("#bentoRingNote").textContent = fig.income===0 ? "No income in this period yet."
    : `${moneyShort(fig.profit)} profit on ${moneyShort(fig.income)} income`;

  /* Footprint respects the company/project filter and excludes deleted
     masters (v12.2 audit: previously always showed global totals). */
  const fCompany = $("#dashCompanyFilter").value, fProject = $("#dashProjectFilter").value;
  const footCompanies = state.companies.filter((c)=>!c.deleted && (!fCompany || c.id===fCompany)).length;
  const footProjects = state.projects.filter((p)=>!p.deleted &&
    (!fCompany || p.companyId===fCompany) && (!fProject || p.id===fProject)).length;
  const footLedgers = state.ledgers.filter((l)=>!l.deleted).length;
  $("#bentoFootprint").textContent = `${footCompanies} companies · ${footProjects} projects`;
  $("#bentoFootStats").innerHTML =
    `<span><strong>${footCompanies}</strong> Companies</span>
     <span><strong>${footProjects}</strong> Projects</span>
     <span><strong>${footLedgers}</strong> Ledgers</span>`;

  /* Mix counts every voucher type present, not only the main four, so
     shares are of all vouchers in the period (v12.2 audit). */
  const types = ["Receipt","Payment","Journal","Contra",
    ...new Set(vouchers.map((v)=>v.type))].filter((t,i,a)=>a.indexOf(t)===i &&
    (i<4 || vouchers.some((v)=>v.type===t)));
  const counts = types.map((t)=>vouchers.filter((v)=>v.type===t).length);
  const total = Math.max(1,counts.reduce((a,b)=>a+b,0));
  $("#bentoMix").innerHTML = types.map((t,i)=>`<div class="bento-mix-row">
    <span>${t}</span><span class="bento-rank-bar"><i style="width:${Math.round(counts[i]/total*100)}%"></i></span>
    <strong>${counts[i]} · ${Math.round(counts[i]/total*100)}%</strong></div>`).join("");
}

function renderChart() {
  const chart = $("#chart");
  chart.innerHTML = "";
  const months = [];
  const per = dashPeriod();
  const now = per.mode === "all" ? new Date() : new Date(per.to + "T00:00:00");
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-IN", { month: "short" }),
      receipts: 0, payments: 0
    });
  }
  dashVouchers().forEach((v) => {
    const month = months.find((m) => m.key === String(v.date).slice(0, 7));
    if (!month) return;
    const cm = cashMovement(v);
    if (v.type === "Receipt") month.receipts += cm.inflow;
    if (v.type === "Payment") month.payments += cm.outflow;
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
  const rows = vouchersFor($("#voucherCompanyFilter").value, $("#voucherProjectFilter").value)
    .filter((v) => !type || v.type === type)
    .filter((v) => {
      if (!query) return true;
      const haystack = [v.number, v.type, v.date, v.narration,
        companyById(v.companyId)?.name, projectById(v.projectId)?.name,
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
    tr.append(el("td", "", companyById(v.companyId)?.name || "—"));
    tr.append(el("td", "", projectById(v.projectId)?.name || "—"));
    tr.append(el("td", "", `${ledgerById(v.debitLedgerId)?.name || "?"} → ${ledgerById(v.creditLedgerId)?.name || "?"}`));
    tr.append(el("td", "right amount", money(v.amount)));
    tr.append(el("td", "right", gstOf(v) ? money(gstOf(v)) : "—"));
    tr.append(el("td", "right", tdsOf(v) ? money(tdsOf(v)) : "—"));
    tr.append(el("td", "right amount", money(netOf(v))));
    const actions = el("td", "");
    const wrap = el("div", "row-actions");
    /* F-02: posted vouchers immutable — no edit, no hard delete. */
    if (v.status === "Reversed") wrap.append(el("span", "tag", "Reversed"));
    else if (v.type === "Reversal" || v.reversalOf) wrap.append(el("span", "tag", "Reversal"));
    else {
      const reverseBtn = el("button", "icon-btn", "Reverse");
      reverseBtn.type = "button";
      reverseBtn.setAttribute("aria-label", `Reverse voucher ${v.number}`);
      reverseBtn.addEventListener("click", () => {
        if (!confirm(`Reverse voucher ${v.number}? A linked REV voucher will be posted; the original stays.`)) return;
        try {
          const rev = reverseVoucher(state, v.id);
          save(); render(); toast(`Voucher ${v.number} reversed by ${rev.number}.`);
        } catch (err) { toast(err.message); }
      });
      wrap.append(reverseBtn);
    }
    actions.append(wrap);
    tr.append(actions);
    body.append(tr);
  });
  $("#emptyState").hidden = rows.length !== 0;
}

function renderRecentVouchers() {
  const rows = [...dashVouchers()]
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
    const cpCell = el("td", "", companyById(v.companyId)?.name || "—");
    cpCell.append(el("span", "sub", projectById(v.projectId)?.name || "No project"));
    tr.append(cpCell);
    tr.append(el("td", "", `${ledgerById(v.debitLedgerId)?.name || "?"} → ${ledgerById(v.creditLedgerId)?.name || "?"}`));
    tr.append(el("td", "right amount", money(netOf(v))));
    body.append(tr);
  });
  $("#recentEmpty").hidden = rows.length !== 0;
}

function renderLedgers() {
  const query = $("#ledgerSearch").value.trim().toLowerCase();
  const balances = ledgerBalances(true);
  const rows = state.ledgers.filter((l) => !l.deleted)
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
    (v) => v.debitLedgerId === ledger.id || v.creditLedgerId === ledger.id ||
      (Array.isArray(v.lines) && v.lines.some((l) => l.ledgerId === ledger.id)));
  const usedForTax = TAX_LEDGERS.includes(ledger.name) &&
    state.vouchers.some((v) => gstOf(v) > 0 || tdsOf(v) > 0);
  if (usedInVoucher || usedForTax) {
    toast(`"${ledger.name}" is used by existing vouchers and cannot be deleted.`);
    return;
  }
  if (confirm(`Delete ledger "${ledger.name}"? (soft delete — record retained)`)) {
    ledger.deleted = true; ledger.active = false;
    save(); render(); toast(`Ledger "${ledger.name}" deleted (soft).`);
  }
}

function reportOpts() {
  return { companyId: $("#reportCompanyFilter")?.value || "",
    projectId: $("#reportProjectFilter")?.value || "",
    from: $("#reportFrom")?.value || "", to: $("#reportTo")?.value || "" };
}
function renderReports() {
  const opts = reportOpts();
  const vouchers = filteredVouchers(state, opts);
  const tb = trialBalanceRows(state, opts);
  const body = $("#trialRows");
  body.innerHTML = "";
  tb.rows.sort((a, b) => a.root.localeCompare(b.root) || a.group.localeCompare(b.group) ||
    a.name.localeCompare(b.name)).forEach((row) => {
    const tr = document.createElement("tr");
    const nameCell = el("td", "amount", row.name);
    nameCell.title = "Click for ledger statement";
    nameCell.style.cursor = "pointer";
    nameCell.addEventListener("click", () => renderLedgerStatement(row.ledgerId));
    tr.append(nameCell, el("td", "", row.group),
      el("td", "right", row.opening ? `${money(Math.abs(row.opening))} ${row.opening > 0 ? "Dr" : "Cr"}` : "—"),
      el("td", "right", row.debit ? money(row.debit) : "—"),
      el("td", "right", row.credit ? money(row.credit) : "—"),
      el("td", "right amount", row.closing ? `${money(Math.abs(row.closing))} ${row.closing > 0 ? "Dr" : "Cr"}` : money(0)));
    body.append(tr);
  });
  if (!body.children.length) {
    const tr = document.createElement("tr");
    const td = el("td", "", "No balances yet.");
    td.colSpan = 6;
    tr.append(td);
    body.append(tr);
  }
  $("#trialDebitTotal").textContent = money(tb.totals.closingDebit);
  $("#trialCreditTotal").textContent = money(tb.totals.closingCredit);
  const note = $("#trialNote");
  note.textContent = tb.totals.agrees
    ? `✓ Trial balance agrees — closing Dr ${money(tb.totals.closingDebit)} = Cr ${money(tb.totals.closingCredit)} (opening + period Dr/Cr = closing).`
    : `Difference of ${money(Math.abs(tb.totals.closingDebit - tb.totals.closingCredit))} — check opening balances (total Dr openings should equal total Cr openings)${opts.companyId || opts.projectId ? "; filtered views exclude global opening balances" : ""}.`;
  note.className = "balance-note" + (tb.totals.agrees ? "" : " warn");

  const pl = profitLossData(state, opts);
  const prevOpts = previousPeriod(opts);
  const prevPl = prevOpts ? profitLossData(state, prevOpts) : null;
  const fillSection = (container, sections) => {
    container.innerHTML = "";
    sections.forEach(([label, section]) => {
      const head = document.createElement("div");
      head.append(el("dt", "", label), el("dd", "", money(section.total)));
      container.append(head);
      section.rows.forEach((row) => {
        const div = document.createElement("div");
        div.append(el("dt", "", `· ${row.name}`), el("dd", "", money(row.amount)));
        container.append(div);
      });
    });
  };
  fillSection($("#plIncome"), [["Direct Income", pl.directIncome], ["Indirect Income", pl.indirectIncome]]);
  fillSection($("#plExpenses"), [["Direct Expenses", pl.directExpenses], ["Indirect Expenses", pl.indirectExpenses]]);
  const grossNode = $("#plGross");
  if (grossNode) grossNode.textContent =
    `Gross profit ${money(pl.grossProfit)} · Net profit ${money(pl.netProfit)}` +
    (prevPl ? ` · Previous period net ${money(prevPl.netProfit)}` : "");
  $("#plResultLabel").textContent = pl.netProfit >= 0 ? "Net profit" : "Net loss";
  $("#plResult").textContent = money(Math.abs(pl.netProfit));
  const tax = taxSummary(vouchers);
  $("#repGstOutput").textContent = money(tax.output);
  $("#repGstInput").textContent = money(tax.input);
  $("#repGstNet").textContent = money(tax.net);
  $("#repTdsPayable").textContent = money(tax.tdsPayable);
  $("#repTdsReceivable").textContent = money(tax.tdsReceivable);
  renderBalanceSheet();
  renderCashFlow(opts);
  renderDayBook(opts);
  renderGroupSummary(opts);
}
function renderCashFlow(opts) {
  const node = $("#cashFlowRows");
  if (!node) return;
  const cf = cashFlowData(state, opts);
  node.innerHTML = "";
  const add = (label, value, total) => {
    const div = el("div", total ? "total" : "");
    div.append(el("dt", "", label), el("dd", "", money(value)));
    node.append(div);
  };
  add("Opening cash & bank", cf.openingCash);
  add("Net profit / (loss)", cf.netProfit);
  add("Add: Depreciation", cf.depreciation);
  cf.wcRows.forEach((r) => add(`Working capital: ${r.name}`, r.amount));
  add("Cash from operations", cf.operating, true);
  cf.invRows.forEach((r) => add(`Investing: ${r.name}`, r.amount));
  add("Cash from investing", cf.investing, true);
  cf.finRows.forEach((r) => add(`Financing: ${r.name}`, r.amount));
  add("Cash from financing", cf.financing, true);
  add("Net change in cash & bank", cf.netChange, true);
  add("Closing cash & bank", cf.closingCash, true);
  const note = $("#cashFlowNote");
  if (note) {
    note.textContent = cf.ties
      ? "✓ Cash flow ties: opening + net change = closing cash & bank."
      : "Cash flow does not tie — check opening balances / filters.";
    note.className = "balance-note" + (cf.ties ? "" : " warn");
  }
}
function renderDayBook(opts) {
  const body = $("#dayBookRows");
  if (!body) return;
  body.innerHTML = "";
  dayBookRows(state, opts).slice(-100).forEach((r) => {
    const tr = document.createElement("tr");
    const numberCell = el("td", "amount", r.number);
    numberCell.style.cursor = "pointer";
    numberCell.title = "Click for journal";
    numberCell.addEventListener("click", () => showJournal(r.id));
    tr.append(el("td", "", fmtDate(r.date)), numberCell, el("td", "", r.type),
      el("td", "", r.narration || "—"),
      el("td", "right", money(r.debit)), el("td", "right", money(r.credit)));
    body.append(tr);
  });
  if (!body.children.length) {
    const tr = document.createElement("tr");
    const td = el("td", "", "No vouchers in this period.");
    td.colSpan = 6; tr.append(td); body.append(tr);
  }
}
function renderGroupSummary(opts) {
  const body = $("#groupSummaryRows");
  if (!body) return;
  body.innerHTML = "";
  groupSummaryRows(state, opts).forEach((r) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "amount", r.group), el("td", "", r.root),
      el("td", "right", r.opening ? `${money(Math.abs(r.opening))} ${r.opening > 0 ? "Dr" : "Cr"}` : "—"),
      el("td", "right", money(r.debit)), el("td", "right", money(r.credit)),
      el("td", "right amount", r.closing ? `${money(Math.abs(r.closing))} ${r.closing > 0 ? "Dr" : "Cr"}` : money(0)));
    body.append(tr);
  });
}
function renderLedgerStatement(ledgerId) {
  const panel = $("#ledgerStatementPanel");
  if (!panel) return;
  const stmt = ledgerStatement(state, ledgerId, reportOpts());
  panel.hidden = false;
  $("#ledgerStatementTitle").textContent =
    `Ledger: ${stmt.ledger.name} (${stmt.ledger.group}) · Opening ${money(Math.abs(stmt.opening))} ${stmt.opening >= 0 ? "Dr" : "Cr"} · Closing ${money(Math.abs(stmt.closing))} ${stmt.closing >= 0 ? "Dr" : "Cr"}`;
  const body = $("#ledgerStatementRows");
  body.innerHTML = "";
  stmt.rows.forEach((r) => {
    const tr = document.createElement("tr");
    const numberCell = el("td", "amount", r.number);
    numberCell.style.cursor = "pointer";
    numberCell.addEventListener("click", () => showJournal(r.voucherId));
    tr.append(el("td", "", fmtDate(r.date)), numberCell, el("td", "", r.type),
      el("td", "", r.narration || "—"),
      el("td", "right", r.debit ? money(r.debit) : "—"),
      el("td", "right", r.credit ? money(r.credit) : "—"),
      el("td", "right amount", `${money(Math.abs(r.balance))} ${r.balance >= 0 ? "Dr" : "Cr"}`));
    body.append(tr);
  });
  if (!stmt.rows.length) {
    const tr = document.createElement("tr");
    const td = el("td", "", "No entries in this period.");
    td.colSpan = 7; tr.append(td); body.append(tr);
  }
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- D3 dashboards: Executive / Controller / Approvals-Audit ----------
   API-first: /api/reports/dashboard + kpis + trend + verify and
   /api/search/audit-log (cookie session via window.NexoraApi).
   Maker/Checker get no KPI dashboards (server report:restricted =
   Approver/Auditor/Admin); the 403 is shown, never worked around.
   When not logged into the API, figures come from local browser data
   and are labelled demo/local on every panel. No P2P / Statutory /
   Project dashboards here (F-29/F-30/F-31). */
const D3_KINDS = ["executive", "controller", "approvals"];
const d3Cache = { companies: null, probed: false, sessionLive: false };
const d3Fmt = (paise) => paise === null || paise === undefined ? "—" : money(paise);
function d3PeriodParams(kind) {
  const mode = $("#" + kind + "Period")?.value || "fy";
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  if (mode === "prevfy") {
    const y = fyStartYear - 1;
    return { query: `fy=${y}-${String(y + 1).slice(2)}`,
      from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `FY ${y}-${String(y + 1).slice(2)}` };
  }
  if (mode === "all")
    return { query: "from=0001-01-01&to=9999-12-31", from: "", to: "9999-12-31", label: "All time" };
  return { query: `fy=${fyStartYear}-${String(fyStartYear + 1).slice(2)}`,
    from: `${fyStartYear}-04-01`, to: todayISO(),
    label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(2)} to date` };
}
function d3Banner(kind, mode, extra) {
  const node = $("#" + kind + "Banner");
  if (!node) return;
  node.innerHTML = "";
  node.append(el("strong", "", "NOT AUDIT-READY"));
  node.append(el("span", "",
    "Management information only — books are not yet audit-ready " +
    "(open findings F-08 to F-12, F-19; P2P/project/TDS detail F-29/F-30/F-31). " +
    (mode === "api"
      ? "Figures are from the server books (PostgreSQL) via the report API."
      : "You are not logged into the server API, so figures below are " +
        "DEMO / LOCAL browser data — not server books. ") +
    (extra || "")));
  if (mode !== "api") {
    const a = el("a", "", "Login to server books");
    a.href = "#data";
    node.append(a);
  }
  const src = $("#" + kind + "Source");
  if (src) src.textContent = mode === "api" ? "Server books (API)" : "Demo / local data";
}
function d3Footer(kind, data) {
  const node = $("#" + kind + "Footer");
  if (!node) return;
  node.textContent = (data && data.footerNote)
    ? data.footerNote
    : "Framework: AS (default; per-company setting on the server). Presentation only; " +
      "verify applicability (listing status, net worth) with the company's statutory auditor. " +
      "Figures are management information from books that are not yet audit-ready; " +
      "statutory sign-off requires the company's statutory auditor.";
}
function d3Card(label, value, detail, drillHref, drillText) {
  const card = el("article", "d3-card");
  card.append(el("div", "d3-label", label));
  const v = el("strong", "d3-value", value);
  card.append(v);
  if (detail) card.append(el("small", "", detail));
  if (drillHref) {
    const a = el("a", "d3-drill", drillText || "Drill down →");
    a.href = drillHref;
    card.append(a);
  }
  return card;
}
function d3Panel(title, sub) {
  const panel = el("section", "panel");
  const head = el("div", "panel-heading wrap");
  const wrap = el("div");
  wrap.append(el("h3", "", title));
  if (sub) wrap.append(el("p", "muted", sub));
  head.append(wrap);
  panel.append(head);
  return panel;
}
function d3Table(headers, rows, emptyText) {
  const wrap = el("div", "table-wrap");
  const table = el("table", "d3-table");
  const thead = document.createElement("thead");
  const htr = document.createElement("tr");
  headers.forEach((h) => {
    const th = el("th", h.right ? "right" : "", h.label);
    htr.append(th);
  });
  thead.append(htr);
  const tbody = document.createElement("tbody");
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    row.forEach((cell, i) => {
      const td = el("td", headers[i] && headers[i].right ? "right" : "");
      if (cell && typeof cell === "object" && cell.nodeType) td.append(cell);
      else td.textContent = cell === null || cell === undefined ? "—" : String(cell);
      tr.append(td);
    });
    tbody.append(tr);
  });
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = el("td", "", emptyText || "No rows.");
    td.colSpan = headers.length;
    tr.append(td);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
  return wrap;
}
function d3Status(text, cls) {
  return el("span", "d3-status " + (cls || ""), text);
}
function d3LedgerLink(ledgerId, name) {
  if (!ledgerId || !ledgerById(ledgerId)) return name || "—";
  const btn = el("button", "d3-ledger-link", name);
  btn.type = "button";
  btn.title = "Open ledger statement in Reports";
  btn.addEventListener("click", () => {
    window.location.hash = "#reports";
    showView("reports");
    renderLedgerStatement(ledgerId);
  });
  return btn;
}
function d3Gate(kind, message) {
  const body = $("#" + kind + "Body");
  if (!body) return;
  body.innerHTML = "";
  const panel = d3Panel("403 — dashboard not available for your role",
    "Maker/Checker roles can use Ledger, Day Book and Ageing only. " +
    "Executive, Controller and Approvals/Audit dashboards need Approver, Auditor or Admin.");
  panel.classList.add("d3-gate");
  if (message) panel.append(el("p", "muted", message));
  const links = el("p", "");
  const a1 = el("a", "d3-drill", "Open Reports (Ledger / Day Book / Ageing) →");
  a1.href = "#reports";
  const a2 = el("a", "d3-drill", "  Server login →");
  a2.href = "#data";
  links.append(a1, a2);
  panel.append(links);
  body.append(panel);
  d3Banner(kind, "api");
  d3Footer(kind, null);
}
function d3WarningsPanel(warnings) {
  if (!warnings || !warnings.length) return null;
  const panel = d3Panel("Warnings", "Mapping / data-quality notes from the report engine — shown, not hidden.");
  const ul = el("ul", "d3-warnings");
  warnings.forEach((w) => ul.append(el("li", "", w)));
  panel.append(ul);
  return panel;
}
/* ----- local (demo) figures, same shapes the API renderers consume ----- */
function d3LocalExecutive(kind) {
  const per = d3PeriodParams(kind);
  const companyId = $("#" + kind + "Company")?.value || "";
  const base = vouchersFor(companyId, "");
  const inPer = base.filter((v) => inRange(v, per.from, per.to));
  const fig = kpiFigures(inPer, base.filter((v) => v.date <= per.to), Boolean(companyId));
  const balances = ledgerBalances(!companyId, base.filter((v) => v.date <= per.to));
  const movements = ledgerBalances(false, inPer);
  let otherIncome = 0, finance = 0, depreciation = 0, debt = 0;
  let currentAssets = 0, currentLiabilities = 0;
  state.ledgers.forEach((l) => {
    const bal = balances.get(l.id) || 0;
    const mov = movements.get(l.id) || 0;
    if (l.group === "Indirect Income") otherIncome += -mov;
    if (/interest|finance cost/i.test(l.name)) finance += mov;
    if (/deprecia/i.test(l.name) && EXPENSE_GROUPS.has(l.group)) depreciation += mov;
    if (/loan/i.test(l.name) && bal < 0) debt += -bal;
    if (["Cash-in-Hand", "Bank Accounts", "Sundry Debtors", "Current Assets"].includes(l.group))
      currentAssets += bal;
    if (["Sundry Creditors", "Current Liabilities", "Duties & Taxes"].includes(l.group))
      currentLiabilities += -bal;
  });
  const ebitda = round2(fig.profit - otherIncome + finance + depreciation);
  const kpi = (key, label, valuePaise, formula, formatted) =>
    ({ key, label, valuePaise, formatted: formatted || money(valuePaise), formula });
  const kpis = [
    kpi("revenue", "Revenue (local income)", fig.income, "Local income ledgers in period"),
    kpi("ebitda", "EBITDA (excl. other income)", ebitda,
      "Local approx: profit - other income + finance + depreciation"),
    kpi("ebitda_incl_other_income", "EBITDA (incl. other income)",
      round2(ebitda + otherIncome), "Local approx: EBITDA excl. + other income"),
    kpi("pat", "Net profit / (loss)", fig.profit, "Local income - expenses"),
    kpi("netMarginPercent", "Net margin %", null, "Net profit / income x 100",
      fig.income ? (fig.profit / fig.income * 100).toFixed(2) + "%" : "— (income zero)"),
    kpi("cashAndBank", "Cash and bank", fig.cashBank, "Cash + bank closing (local)"),
    kpi("receivables", "Receivables", fig.receivables, "Sundry Debtors (local)"),
    kpi("payables", "Payables", fig.payables, "Sundry Creditors (local)"),
    kpi("workingCapital", "Working capital", round2(currentAssets - currentLiabilities),
      "Current assets - current liabilities (local groups)"),
    kpi("currentRatio", "Current ratio", null, "Current assets / current liabilities (local)",
      currentLiabilities ? (currentAssets / currentLiabilities).toFixed(2) : "— (no current liabilities)"),
    kpi("netDebt", "Net debt", round2(debt - fig.cashBank), "Loan-name credit balances - cash & bank (local)"),
  ];
  const months = [];
  const endRef = per.to === "9999-12-31" ? new Date() : new Date(per.to + "T00:00:00");
  for (let i = 11; i >= 0; i--) {
    const d = new Date(endRef.getFullYear(), endRef.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const mFig = kpiFigures(base.filter((v) => String(v.date).slice(0, 7) === key),
      base.filter((v) => v.date <= isoOf(new Date(d.getFullYear(), d.getMonth() + 1, 0))),
      Boolean(companyId));
    months.push({ month: key, valuePaise: mFig.income, formatted: money(mFig.income) });
  }
  const tax = taxSummary(inPer);
  return { kpis, trend: months,
    ageingTotals: { receivablesPaise: fig.receivables, payablesPaise: fig.payables },
    gst: { outputPaise: tax.output, inputPaise: tax.input, netPayablePaise: tax.net },
    tds: { deductedPaise: tax.tdsPayable, depositedPaise: 0 },
    warnings: ["Local demo computation: EBITDA/current-ratio/net-debt are approximations " +
      "from browser data. Login to the server API for report-engine figures."] };
}
function d3RenderExecutive(kind, data, mode) {
  const body = $("#" + kind + "Body");
  body.innerHTML = "";
  const byKey = Object.fromEntries((data.kpis || []).map((k) => [k.key, k]));
  const pick = ["revenue", "ebitda", "ebitda_incl_other_income", "pat",
    "netMarginPercent", "cashAndBank", "receivables", "payables",
    "workingCapital", "currentRatio", "netDebt", "interestCover"];
  const grid = el("div", "d3-grid");
  pick.forEach((key) => {
    const k = byKey[key];
    if (!k) return;
    let detail = k.formula || "";
    if (k.comparative && k.comparative.changePercent !== null &&
        k.comparative.changePercent !== undefined)
      detail += ` · ${k.comparative.changePercent >= 0 ? "▲" : "▼"} ` +
        `${Math.abs(k.comparative.changePercent)}% vs previous period`;
    if (k.reason) detail += " · " + k.reason;
    grid.append(d3Card(k.label, k.formatted || d3Fmt(k.valuePaise), detail,
      "#reports", "Reports drill-down →"));
  });
  body.append(grid);
  if (data.trend && data.trend.length) {
    const panel = d3Panel("Revenue trend (monthly)",
      mode === "api" ? "From /api/reports/trend?metric=revenue" : "Local monthly income, last 12 months");
    const chart = el("div", "d3-trend");
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", "Monthly revenue: " +
      data.trend.map((t) => `${t.month} ${t.formatted || d3Fmt(t.valuePaise)}`).join(", "));
    const max = Math.max(1, ...data.trend.map((t) => Math.abs(t.valuePaise || 0)));
    data.trend.forEach((t) => {
      const col = el("div", "d3-trend-col");
      const bar = el("div", "d3-trend-bar" + ((t.valuePaise || 0) < 0 ? " neg" : ""));
      bar.style.height = Math.max(2, Math.round(Math.abs(t.valuePaise || 0) / max * 120)) + "px";
      bar.title = `${t.month}: ${t.formatted || d3Fmt(t.valuePaise)}`;
      col.append(bar, el("span", "d3-trend-label", String(t.month).slice(2)));
      chart.append(col);
    });
    panel.append(chart);
    body.append(panel);
  }
  const age = data.ageingTotals || {};
  const gst = data.gst || {}, tds = data.tds || {};
  const grid2 = el("div", "d3-grid-3");
  grid2.append(
    d3Card("Receivables ageing total", d3Fmt(age.receivablesPaise),
      "FIFO ageing total; buckets in Reports / ageing API", "#reports", "Ageing drill-down →"),
    d3Card("Payables ageing total", d3Fmt(age.payablesPaise),
      "Control-ledger balances are not party-aged (F-19/F-29)", "#reports", "Ageing drill-down →"),
    d3Card("GST net payable (GL)", d3Fmt(gst.netPayablePaise),
      `Output ${d3Fmt(gst.outputPaise)} - Input ${d3Fmt(gst.inputPaise)} · summary only, not a return`,
      "#reports", "GST summary →"),
    d3Card("TDS deducted (GL)", d3Fmt(tds.deductedPaise),
      "Section-wise breakup unavailable server-side (F-31)", "#reports", "TDS summary →"));
  body.append(grid2);
  const warn = d3WarningsPanel(data.warnings);
  if (warn) body.append(warn);
}
function d3RenderController(kind, data, mode) {
  const body = $("#" + kind + "Body");
  body.innerHTML = "";
  const v = data.verify || {};
  const grid = el("div", "d3-grid");
  const checkCard = (label, ok, detail) => {
    const card = d3Card(label, ok === null || ok === undefined ? "—" : ok ? "Balanced ✓" : "DIFFERENCE ✗",
      detail, "#reports", "Reports drill-down →");
    card.querySelector(".d3-value").classList.add(ok ? "d3-pos" : "d3-neg");
    return card;
  };
  grid.append(
    checkCard("Trial balance", v.trialBalance && v.trialBalance.balanced,
      `Dr ${d3Fmt(v.trialBalance && v.trialBalance.totalDebitPaise)} = ` +
      `Cr ${d3Fmt(v.trialBalance && v.trialBalance.totalCreditPaise)}`),
    checkCard("Balance sheet (A = L + E)", v.balanceSheet && v.balanceSheet.balanced,
      `Assets ${d3Fmt(v.balanceSheet && v.balanceSheet.assetsPaise)} · ` +
      `L+E ${d3Fmt(v.balanceSheet && v.balanceSheet.liabilitiesEquityPaise)}`),
    checkCard("Whole-DB gross Dr = Cr", v.wholeDb && v.wholeDb.balanced,
      `Gross Dr ${d3Fmt(v.wholeDb && v.wholeDb.grossDebitPaise)} · ` +
      `Gross Cr ${d3Fmt(v.wholeDb && v.wholeDb.grossCreditPaise)} (gross, not net TB)`),
    checkCard("Audit hash chain", v.auditChain && v.auditChain.ok,
      v.auditChain ? `${v.auditChain.rows ?? ""} rows checked` +
        (v.auditChain.ok ? "" : " · TAMPER / BREAK DETECTED") : "Unavailable in local demo"));
  body.append(grid);
  const bs = v.booksStatus || {};
  const statusPanel = d3Panel("Books status",
    bs.note || "Books are NOT audit-ready.");
  statusPanel.append(d3Status("NOT AUDIT-READY", "warn"),
    el("p", "muted", "Open findings: " +
      ((bs.openFindings || ["F-08", "F-09", "F-10", "F-11", "F-12", "F-19"]).join(", ")) +
      " · plus F-29 (P2P documents local), F-30 (no project dimension), F-31 (no TDS section data)."));
  body.append(statusPanel);
  const control = data.controlReconciliation || {};
  const panel = d3Panel("Control reconciliation",
    "Control ledger vs sub-ledger/components. not-verifiable stays visible (F-19) — never shown as pass.");
  const rows = (control.rows || []).map((r) => [
    d3LedgerLink(r.ledgerId, r.ledger), r.group,
    r.controlBalance ? `${d3Fmt(r.controlBalance.amountPaise)} ${r.controlBalance.side}` : "—",
    r.subLedgerTotalPaise === null || r.subLedgerTotalPaise === undefined
      ? "—" : d3Fmt(r.subLedgerTotalPaise),
    r.differencePaise === null || r.differencePaise === undefined
      ? "—" : d3Fmt(r.differencePaise),
    d3Status(r.status, r.status === "pass" ? "pass" : r.status === "fail" ? "fail" : "warn"),
    r.reason || (r.components ? r.components.join(" + ") : "")]);
  panel.append(d3Table(
    [{ label: "CONTROL LEDGER" }, { label: "GROUP" }, { label: "CONTROL", right: true },
     { label: "SUB-LEDGER", right: true }, { label: "DIFFERENCE", right: true },
     { label: "STATUS" }, { label: "NOTE" }],
    rows, mode === "api" ? "No control ledgers in this company." :
      "Control reconciliation is a server report — login to the API to see it. Local demo does not fabricate it."));
  if (control.summary)
    panel.append(el("p", "muted",
      `Pass ${control.summary.pass} · Fail ${control.summary.fail} · ` +
      `Not verifiable ${control.summary.notVerifiable}`));
  body.append(panel);
}
function d3LocalController(kind) {
  const per = d3PeriodParams(kind);
  const companyId = $("#" + kind + "Company")?.value || "";
  const opts = { companyId, projectId: "", from: per.from, to: per.to === "9999-12-31" ? "" : per.to };
  const tb = trialBalanceRows(state, opts);
  const bs = balanceSheetAsOf(state, opts);
  const gross = dayBookRows(state, opts).reduce(
    (s, r) => ({ dr: s.dr + r.debit, cr: s.cr + r.credit }), { dr: 0, cr: 0 });
  return { verify: {
      trialBalance: { balanced: tb.totals.agrees,
        totalDebitPaise: tb.totals.closingDebit, totalCreditPaise: tb.totals.closingCredit },
      balanceSheet: { balanced: bs.balanced, assetsPaise: bs.totalAssets,
        liabilitiesEquityPaise: bs.totalLiabEquity },
      wholeDb: { balanced: gross.dr === gross.cr,
        grossDebitPaise: gross.dr, grossCreditPaise: gross.cr },
      auditChain: null,
      booksStatus: { auditReady: false,
        openFindings: ["F-08", "F-09", "F-10", "F-11", "F-12", "F-19"],
        note: "Local demo checks only. Server verify + audit chain need API login." } },
    controlReconciliation: { rows: [], summary: null } };
}
function d3RenderApprovals(kind, data, mode) {
  const body = $("#" + kind + "Body");
  body.innerHTML = "";
  const grid = el("div", "d3-grid-3");
  const chain = data.auditChain || {};
  grid.append(
    d3Card("Pending approvals",
      data.available ? String((data.pending || []).length) : "Unavailable",
      data.available ? "Draft vouchers awaiting approval (API)"
        : (data.reason || "Pending-approvals queue is not exposed by a read-only API yet; not fabricated."),
      "#vouchers", "Vouchers →"),
    d3Card("Audit hash chain",
      chain.ok === undefined ? "—" : chain.ok ? "Verified ✓" : "BROKEN ✗",
      chain.rows !== undefined ? `${chain.rows} audit rows` : "Login as Auditor/Admin for audit log",
      "#approvals", "Audit activity below ↓"),
    d3Card("Books status", "NOT AUDIT-READY",
      (data.booksStatus && data.booksStatus.note) || "Open findings remain; see Controller dashboard.",
      "#controller", "Controller dashboard →"));
  body.append(grid);
  if (data.available && data.pending && data.pending.length) {
    const panel = d3Panel("Pending vouchers", "Approve/reject happens in the voucher workflow, not from this read-only dashboard.");
    panel.append(d3Table(
      [{ label: "DATE" }, { label: "VOUCHER" }, { label: "TYPE" },
       { label: "NARRATION (untrusted)" }, { label: "AMOUNT", right: true }, { label: "CREATED BY" }],
      data.pending.map((v) => [v.date, v.voucher || v.number, v.type,
        v.narration || "—", v.totalFormatted || d3Fmt(v.totalPaise),
        (v.createdBy && (v.createdBy.name || v.createdBy.id)) || "—"])));
    body.append(panel);
  }
  const panel = d3Panel("Recent audit activity",
    mode === "api" ? "From /api/search/audit-log (Auditor/Admin only). Values are untrusted text."
      : "Local audit trail from this browser (demo). Server audit log needs Auditor/Admin API login.");
  const rows = (data.auditRows || []).map((r) => [
    String(r.at || "").slice(0, 16).replace("T", " "),
    r.userEmail || r.by || "—", r.action, r.entity || r.docType || "—",
    r.entityId || r.docId || "—"]);
  panel.append(d3Table(
    [{ label: "WHEN" }, { label: "USER" }, { label: "ACTION" },
     { label: "ENTITY" }, { label: "ID" }],
    rows, data.auditNote || "No audit rows available."));
  if (data.auditNote) panel.append(el("p", "muted", data.auditNote));
  body.append(panel);
}
function d3LocalApprovals() {
  const pending = state.vouchers.filter((v) => v.status === "Draft");
  return { available: false,
    reason: "Local demo: no server pending-approvals queue. " +
      (pending.length ? `${pending.length} local draft voucher(s) exist in this browser.` :
        "No local draft vouchers either."),
    pending: [],
    auditChain: {},
    booksStatus: { note: "Local demo data — not server books." },
    auditRows: [...(state.auditTrail || [])].slice(-25).reverse() };
}
function d3PopulateCompanies(kind, companies, mode) {
  const select = $("#" + kind + "Company");
  if (!select) return;
  const selected = select.value;
  select.innerHTML = "";
  if (mode !== "api") {
    const all = el("option", "", "All companies (local)");
    all.value = "";
    select.append(all);
  }
  companies.forEach((c) => {
    const o = el("option", "", c.name);
    o.value = c.id;
    select.append(o);
  });
  if ([...select.options].some((o) => o.value === selected)) select.value = selected;
  else if (select.options.length) select.selectedIndex = 0;
}
async function loadD3(kind) {
  if (!D3_KINDS.includes(kind)) return;
  const body = $("#" + kind + "Body");
  if (!body) return;
  const api = window.NexoraApi;
  const user = api && api.user;
  if (user && ["Maker", "Checker"].includes(user.role)) {
    d3PopulateCompanies(kind, state.companies, "local");
    d3Gate(kind, `Signed in as ${user.email} (${user.role}). Server returned 403 for restricted reports.`);
    return;
  }
  body.innerHTML = "";
  body.append(el("p", "muted", "Loading…"));
  let companies = null;
  if (api) {
    try {
      const c = await api.api("/companies", { quiet: true });
      if (c.res.ok && c.data.companies && c.data.companies.length) {
        companies = c.data.companies;
        d3Cache.companies = companies;
        d3Cache.sessionLive = true;
      } else if (c.res.status === 403) {
        d3Gate(kind, "Server returned 403 for this account.");
        return;
      }
    } catch { /* unreachable: local fallback below */ }
  }
  if (!companies) { d3Cache.sessionLive = false; d3RenderLocal(kind); return; }
  d3PopulateCompanies(kind, companies, "api");
  const companyId = $("#" + kind + "Company").value || companies[0].id;
  const per = d3PeriodParams(kind);
  const q = `companyId=${encodeURIComponent(companyId)}&${per.query}`;
  try {
    let data = null, metaData = null;
    if (kind === "executive") {
      const [dash, kpis, trend] = await Promise.all([
        api.api(`/api/reports/dashboard?kind=executive&${q}`, { quiet: true }),
        api.api(`/api/reports/kpis?comparative=1&${q}`, { quiet: true }),
        api.api(`/api/reports/trend?metric=revenue&${q}`, { quiet: true })]);
      if (dash.res.status === 403 || kpis.res.status === 403) {
        d3Gate(kind, "Server returned 403: restricted reports need Approver/Auditor/Admin.");
        return;
      }
      if (!dash.res.ok) throw new Error(dash.data.error || ("HTTP " + dash.res.status));
      metaData = dash.data;
      data = { ...dash.data,
        kpis: kpis.res.ok ? kpis.data.kpis : dash.data.kpis,
        warnings: [...(dash.data.warnings || []),
          ...(kpis.res.ok ? (kpis.data.warnings || []) : [])],
        trend: trend.res.ok ? trend.data.series : [] };
      d3RenderExecutive(kind, data, "api");
    } else if (kind === "controller") {
      const [dash, verify] = await Promise.all([
        api.api(`/api/reports/dashboard?kind=controller&${q}`, { quiet: true }),
        api.api(`/api/reports/verify?${q}`, { quiet: true })]);
      if (dash.res.status === 403 || verify.res.status === 403) {
        d3Gate(kind, "Server returned 403: restricted reports need Approver/Auditor/Admin.");
        return;
      }
      if (!dash.res.ok) throw new Error(dash.data.error || ("HTTP " + dash.res.status));
      metaData = dash.data;
      data = { ...dash.data, verify: verify.res.ok ? verify.data : dash.data.verify };
      d3RenderController(kind, data, "api");
    } else {
      const dash = await api.api(`/api/reports/dashboard?kind=approvals-audit&${q}`, { quiet: true });
      if (dash.res.status === 403) {
        d3Gate(kind, "Server returned 403: restricted reports need Approver/Auditor/Admin.");
        return;
      }
      if (!dash.res.ok) throw new Error(dash.data.error || ("HTTP " + dash.res.status));
      metaData = dash.data;
      data = { ...dash.data, auditRows: [], auditNote: null };
      const audit = await api.api(
        `/api/search/audit-log?companyId=${encodeURIComponent(companyId)}&pageSize=25`,
        { quiet: true });
      if (audit.res.ok) {
        data.auditRows = audit.data.rows || [];
        if (audit.data.chain) data.auditChain = audit.data.chain;
      } else if (audit.res.status === 403) {
        data.auditNote = "Audit log needs Auditor/Admin (audit:read). " +
          "Approver can see chain status above but not audit rows.";
      } else {
        data.auditNote = "Audit log unavailable (HTTP " + audit.res.status + ").";
      }
      d3RenderApprovals(kind, data, "api");
    }
    d3Banner(kind, "api");
    d3Footer(kind, metaData);
    const meta = $("#" + kind + "Meta");
    if (meta) meta.textContent = `${per.label} · source ${metaData.source || "postgresql"} · ` +
      `framework ${metaData.framework || "AS"} · generated ${metaData.generatedAt || ""}` +
      (metaData.generatedBy ? ` by ${metaData.generatedBy}` : "");
  } catch (err) {
    d3Cache.sessionLive = false;
    d3RenderLocal(kind, `API error: ${err.message}. Showing local demo data instead.`);
  }
}
function d3RenderLocal(kind, bannerExtra) {
  d3PopulateCompanies(kind, state.companies, "local");
  d3Banner(kind, "local", bannerExtra);
  d3Footer(kind, null);
  const meta = $("#" + kind + "Meta");
  if (meta) meta.textContent = `${d3PeriodParams(kind).label} · demo/local browser data · ` +
    "login in Backup & Data → Server books (API) for server figures.";
  if (kind === "executive") d3RenderExecutive(kind, d3LocalExecutive(kind), "local");
  else if (kind === "controller") d3RenderController(kind, d3LocalController(kind), "local");
  else d3RenderApprovals(kind, d3LocalApprovals(), "local");
}
function initD3() {
  D3_KINDS.forEach((kind) => {
    d3PopulateCompanies(kind, state.companies, "local");
    $("#" + kind + "Refresh")?.addEventListener("click", () => loadD3(kind));
    $("#" + kind + "Company")?.addEventListener("change", () => loadD3(kind));
    $("#" + kind + "Period")?.addEventListener("change", () => loadD3(kind));
  });
  document.addEventListener("nexora-api-session", () => {
    const current = window.location.hash.replace(/^#/, "");
    if (D3_KINDS.includes(current)) loadD3(current);
  });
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
  updateGreeting();
  if (typeof sbUpdateBadges === "function") sbUpdateBadges();
  ensureTaxLedgers();
  ensureFinanceDefaults(state);
  renderFilterSelects();
  renderKpis();
  renderBento();
  renderChart();
  renderVouchers();
  renderRecentVouchers();
  renderCompanies();
  renderProjects();
  renderUsers();
  renderLedgers();
  renderPurchase();
  renderFinance();
  renderReports();
  fillLedgerSelect($("#debitLedger"));
  fillLedgerSelect($("#creditLedger"));
  const d3Current = window.location.hash.replace(/^#/, "");
  if (D3_KINDS.includes(d3Current) && !d3Cache.sessionLive &&
      !(window.NexoraApi && window.NexoraApi.user &&
        ["Maker", "Checker"].includes(window.NexoraApi.user.role)))
    d3RenderLocal(d3Current);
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
  const amount = toPaise($("#amount").value);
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

function openVoucherDialog(voucher,presetType) {
  if (voucher) { toast("Posted vouchers cannot be edited. Use Reverse, then create a fresh voucher."); return; }
  editingVoucherId = null;
  $("#voucherEyebrow").textContent = voucher ? "EDIT ENTRY" : "NEW ENTRY";
  $("#voucherDialogTitle").textContent = voucher ? `Edit voucher ${voucher.number}` : "Create voucher";
  $("#voucherSubmit").textContent = voucher ? "Save changes" : "Save voucher";
  $("#formError").textContent = "";
  fillCompanySelect($("#voucherCompany"), { selected: voucher?.companyId || $("#voucherCompanyFilter").value || state.companies[0]?.id });
  fillProjectSelect($("#voucherProject"), $("#voucherCompany").value,
    { emptyLabel: "No project", selected: voucher?.projectId || "" });
  fillLedgerSelect($("#debitLedger"), voucher?.debitLedgerId);
  fillLedgerSelect($("#creditLedger"), voucher?.creditLedgerId);
  $("#voucherType").value = voucher ? voucher.type : (presetType||"Receipt");
  $("#voucherDate").value = voucher ? voucher.date : todayISO();
  $("#voucherNo").value = voucher ? voucher.number : nextVoucherNumber(presetType||"Receipt");
  $("#amount").value = "";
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
  $("#openingBalance").value = ledger ? fromPaise(ledger.openingBalance) : 0;
  $("#openingType").value = ledger ? ledger.openingType : "Dr";
  $("#ledgerDialog").showModal();
  $("#ledgerName").focus();
}


/* ---------- company / project / user masters ---------- */

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateCompany(data, excludeId) {
  const required = [["name", "Company Name"], ["communicationAddress", "Communication Address"],
    ["city", "City"], ["country", "Country"], ["state", "State"], ["pincode", "Pincode"],
    ["registeredAddress", "Registered Address"], ["erpGoLiveDate", "ERP Go-Live Date"],
    ["booksBeginningFrom", "Books Beginning From"], ["companyStatus", "Company Status"]];
  for (const [key, label] of required) if (!str(data[key])) return `${label} is required.`;
  if (state.companies.some((c) => c.id !== excludeId && c.name.toLowerCase() === data.name.toLowerCase()))
    return "A company with this name already exists.";
  if (data.panNo && !PAN_RE.test(data.panNo.toUpperCase())) return "PAN format looks invalid (e.g. AAAAA1111A).";
  if (data.gstin && !GSTIN_RE.test(data.gstin.toUpperCase())) return "GSTIN format looks invalid (15 characters, e.g. 27AAAAA1111A1Z5).";
  if (data.email && !EMAIL_RE.test(data.email)) return "Email format looks invalid.";
  return "";
}
function validateProject(data, excludeId) {
  const required = [["companyId", "Name of Company"], ["name", "Project Name"], ["code", "Project Code"],
    ["withGst", "With GST"], ["startDate", "Project Start Date"], ["country", "Country"],
    ["state", "State"], ["projectAddress", "Project Address"], ["location", "Location"],
    ["summaryPostingFromBills", "Summary Posting from Bills"]];
  for (const [key, label] of required) if (!str(data[key])) return `${label} is required.`;
  if (!companyById(data.companyId)) return "Select a valid company.";
  if (state.projects.some((pr) => pr.id !== excludeId && pr.code.toLowerCase() === data.code.toLowerCase()))
    return "A project with this Project Code already exists.";
  if (data.gstin && !GSTIN_RE.test(data.gstin.toUpperCase())) return "GSTIN format looks invalid (15 characters).";
  if (data.email && !EMAIL_RE.test(data.email)) return "Email format looks invalid.";
  return "";
}
function passwordPolicyError(password) {
  if (password.length < 8) return "Password must contain minimum 8 characters.";
  if (!/[A-Z]/.test(password)) return "Password must contain an uppercase letter.";
  if (!/[a-z]/.test(password)) return "Password must contain a lowercase letter.";
  if (!/[0-9]/.test(password)) return "Password must contain a number.";
  if (!/[^A-Za-z0-9]/.test(password)) return "Password must contain a special character.";
  return "";
}
function validateUser(data, excludeId, isEdit) {
  const required = [["login", "User Login"], ["name", "User Name / Surname"],
    ["mobile", "Mobile No."], ["email", "Email ID"], ["permission", "Permissions"]];
  for (const [key, label] of required) if (!str(data[key])) return `${label} is required.`;
  if (state.users.some((u) => u.id !== excludeId && u.login.toLowerCase() === data.login.toLowerCase()))
    return "A user with this login already exists.";
  if (!EMAIL_RE.test(data.email)) return "Email format looks invalid.";
  if (!isEdit || data.password) {
    if (!data.password) return "Enter Password is required.";
    const policy = passwordPolicyError(data.password);
    if (policy) return policy;
    if (data.password !== data.passwordConfirm) return "Enter Password and Re-enter Password do not match.";
  }
  return "";
}
async function hashPassword(password) {
  try {
    if (window.crypto?.subtle) {
      const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return { passwordHash: hex, hashAlgo: "SHA-256" };
    }
  } catch { /* fall through to simple hash */ }
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < password.length; i++) {
    h1 = Math.imul(h1 ^ password.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + password.charCodeAt(i) * (i + 7), 0x85ebca6b) >>> 0;
  }
  return { passwordHash: `fnv-${h1.toString(16)}-${h2.toString(16)}`, hashAlgo: "FNV (fallback)" };
}

/* Generic master form: fields = [{key,label,type,options,required,readonly,placeholder,span}] */
function buildMasterForm(container, fields, values) {
  container.innerHTML = "";
  fields.forEach((field) => {
    const wrap = el("div", "master-field" + (field.span ? " span-2" : ""));
    const label = el("label", "", field.label + (field.required ? " *" : ""));
    label.htmlFor = "mf-" + field.key;
    wrap.append(label);
    const value = values[field.key];
    if (field.type === "multicheck") {
      const box = el("div", "check-box");
      box.id = "mf-" + field.key;
      (field.options || []).forEach((option) => {
        const item = el("label", "check-item");
        const input = document.createElement("input");
        input.type = "checkbox"; input.value = option.value;
        input.dataset.field = field.key;
        input.checked = Array.isArray(value) && value.includes(option.value);
        item.append(input, document.createTextNode(option.label));
        box.append(item);
      });
      if (!(field.options || []).length) box.append(el("span", "muted", "Nothing to select yet."));
      wrap.append(box);
    } else if (field.type === "checkbox") {
      const item = el("label", "check-item single-check");
      const input = document.createElement("input");
      input.type = "checkbox"; input.id = "mf-" + field.key; input.checked = Boolean(value);
      item.append(input, document.createTextNode(field.checkLabel || field.label));
      wrap.append(item);
    } else if (field.type === "select") {
      const select = document.createElement("select");
      select.id = "mf-" + field.key;
      (field.options || []).forEach((option) => {
        const o = el("option", "", option.label); o.value = option.value; select.append(o);
      });
      select.value = value == null ? "" : String(value);
      if (field.readonly) select.disabled = true;
      wrap.append(select);
    } else if (field.type === "textarea") {
      const input = document.createElement("textarea");
      input.id = "mf-" + field.key; input.rows = 2; input.value = value || "";
      if (field.readonly) input.readOnly = true;
      wrap.append(input);
    } else {
      const input = document.createElement("input");
      input.type = field.type || "text";
      input.id = "mf-" + field.key;
      input.value = value == null ? "" : value;
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.readonly) input.readOnly = true;
      if (field.type === "number") { input.min = "0"; input.step = "any"; }
      wrap.append(input);
    }
    container.append(wrap);
  });
}
function readMasterForm(fields) {
  const data = {};
  fields.forEach((field) => {
    if (field.type === "multicheck") {
      data[field.key] = [...document.querySelectorAll(`input[data-field="${field.key}"]:checked`)]
        .map((input) => input.value);
    } else if (field.type === "checkbox") {
      data[field.key] = $("#mf-" + field.key).checked;
    } else if (field.type === "number") {
      data[field.key] = Math.max(0, Number($("#mf-" + field.key).value) || 0);
    } else {
      data[field.key] = $("#mf-" + field.key).value.trim();
    }
  });
  return data;
}
const opts = (values) => values.map((v) => ({ value: v, label: v }));

function companyFields() {
  return [
    { key: "name", label: "Company Name", required: true, span: true },
    { key: "code", label: "Company Code", placeholder: "Auto from name if blank" },
    { key: "companyStatus", label: "Company Status", type: "select", required: true, options: opts(COMPANY_STATUSES) },
    { key: "communicationAddress", label: "Communication Address", type: "textarea", required: true, span: true },
    { key: "city", label: "City", required: true },
    { key: "country", label: "Country", required: true },
    { key: "state", label: "State", required: true },
    { key: "pincode", label: "Pincode", required: true },
    { key: "phone", label: "Phone No" },
    { key: "mobile", label: "Mobile No" },
    { key: "email", label: "Email", type: "email" },
    { key: "registeredAddress", label: "Registered Address", type: "textarea", required: true, span: true },
    { key: "companyAddress", label: "Company Address (auto)", readonly: true, span: true },
    { key: "erpGoLiveDate", label: "ERP Go-Live Date", type: "date", required: true },
    { key: "booksBeginningFrom", label: "Books Beginning From", type: "date", required: true },
    { key: "msme", label: "MSME", type: "select", options: opts(["NA", "Micro", "Small", "Medium"]) },
    { key: "financialYear", label: "Financial Year", type: "select", options: opts(["1st April - 31st March", "1st January - 31st December"]) },
    { key: "amountFormat", label: "Amount Format", type: "select", options: opts(["00,00,000.00", "0,000,000.00"]) },
    { key: "timezone", label: "Timezone", type: "select", options: opts(["Asia/Kolkata", "Asia/Dubai", "UTC"]) },
    { key: "totalShares", label: "Total No. of Shares", type: "number" },
    { key: "sharePrice", label: "Share Price", type: "number" },
    { key: "tanNo", label: "TAN No.", placeholder: "MMMM11111M" },
    { key: "cessNo", label: "Cess No." },
    { key: "cinNo", label: "CIN No." },
    { key: "panNo", label: "PAN / IT No", placeholder: "AAAAA1111A" },
    { key: "gstin", label: "GSTIN", placeholder: "27AAAAA1111A1Z5" },
    { key: "gstType", label: "GST Type", type: "select", options: opts(["Regular", "Composition", "Unregistered", "SEZ", "Casual"]) },
    { key: "status", label: "Status", type: "select", options: opts(["Active", "Inactive"]) },
    { key: "remarks", label: "Remarks", type: "textarea", span: true }
  ];
}
function projectFields() {
  return [
    { key: "companyId", label: "Name of Company", type: "select", required: true,
      options: state.companies.map((c) => ({ value: c.id, label: c.name })) },
    { key: "companyCode", label: "Company Code (auto)", readonly: true },
    { key: "projectType", label: "Project Type", type: "select",
      options: opts(["", "Real Estate", "Construction", "Services", "Manufacturing", "Trading", "General"]) },
    { key: "clientName", label: "Name of Client" },
    { key: "name", label: "Project Name", required: true },
    { key: "code", label: "Project Code", required: true, placeholder: "e.g. PRJ-001" },
    { key: "budgetApplicable", label: "Budget Applicable", type: "select", options: opts(["No", "Yes"]) },
    { key: "withGst", label: "With GST", type: "select", required: true, options: opts(["Yes", "No"]) },
    { key: "hideGraphicalReportFields", label: "Graphical Reports", type: "checkbox", checkLabel: "Hide Graphical Report Fields" },
    { key: "startDate", label: "Project Start Date", type: "date", required: true },
    { key: "projectManager", label: "Project Manager" },
    { key: "contactDetails", label: "Contact Details" },
    { key: "email", label: "Email ID", type: "email" },
    { key: "gstin", label: "GSTIN No.", placeholder: "27AAAAA1111A1Z5" },
    { key: "country", label: "Country", required: true },
    { key: "state", label: "State", required: true },
    { key: "projectAddress", label: "Project Address", type: "textarea", required: true, span: true },
    { key: "location", label: "Location", required: true },
    { key: "city", label: "City" },
    { key: "pincode", label: "Pincode" },
    { key: "financialEffectFromGrn", label: "Financial Effect From GRN", type: "select", options: opts(["No", "Yes"]) },
    { key: "financialEffectFromGin", label: "Financial Effect From GIN", type: "select", options: opts(["No", "Yes"]) },
    { key: "summaryPostingFromBills", label: "Summary Posting from Bills", type: "select", required: true, options: opts(["No", "Yes"]) },
    { key: "status", label: "Status", type: "select", options: opts(["Active", "Inactive"]) },
    { key: "remarks", label: "Remarks", type: "textarea", span: true }
  ];
}
function userFields(accessCompanyIds) {
  const projectOptions = state.projects
    .filter((pr) => !accessCompanyIds || !accessCompanyIds.length || accessCompanyIds.includes(pr.companyId))
    .map((pr) => ({ value: pr.id, label: `${pr.name} (${companyById(pr.companyId)?.name || ""})` }));
  return [
    { key: "login", label: "User Login", required: true },
    { key: "name", label: "User Name / Surname", required: true },
    { key: "password", label: editingUserId ? "Enter Password (blank = keep current)" : "Enter Password", type: "password", required: !editingUserId },
    { key: "passwordConfirm", label: "Re-enter Password", type: "password", required: !editingUserId },
    { key: "mobile", label: "Mobile No.", required: true },
    { key: "email", label: "Email ID", type: "email", required: true },
    { key: "telephoneExtension", label: "Telephone Extension" },
    { key: "permission", label: "Permissions", type: "select", required: true, options: opts(PERMISSIONS) },
    { key: "hideForms", label: "Hide Forms", type: "multicheck", span: true, options: opts(MODULES) },
    { key: "accessCompanies", label: "Access To Companies", type: "multicheck", span: true,
      options: state.companies.map((c) => ({ value: c.id, label: c.name })) },
    { key: "accessProjects", label: "Access To Projects", type: "multicheck", span: true, options: projectOptions },
    { key: "accessAccountGroups", label: "Access To Account Groups", type: "multicheck", span: true, options: opts(GROUPS) },
    { key: "accessLedgers", label: "Access To Ledgers", type: "multicheck", span: true,
      options: [...state.ledgers].sort((a, b) => a.name.localeCompare(b.name))
        .map((l) => ({ value: l.id, label: l.name })) },
    { key: "active", label: "Active", type: "select", options: opts(["Yes", "No"]) },
    { key: "dashboardBiCharts", label: "Dashboard BI Charts", type: "select", options: opts(["Yes", "No"]) },
    { key: "frontPage", label: "Front Page", type: "select", options: opts(MODULES) },
    { key: "maximumPendingTasks", label: "Maximum Pending Tasks", type: "number" }
  ];
}

function rowActions(editLabel, onEdit, onDelete) {
  const actions = el("td", "");
  const wrap = el("div", "row-actions");
  const editBtn = el("button", "icon-btn", "Edit");
  editBtn.type = "button"; editBtn.setAttribute("aria-label", editLabel);
  editBtn.addEventListener("click", onEdit);
  const deleteBtn = el("button", "icon-btn danger", "Delete");
  deleteBtn.type = "button"; deleteBtn.setAttribute("aria-label", editLabel.replace("Edit", "Delete"));
  deleteBtn.addEventListener("click", onDelete);
  wrap.append(editBtn, deleteBtn); actions.append(wrap);
  return actions;
}
function renderCompanies() {
  const query = $("#companySearch").value.trim().toLowerCase();
  const rows = state.companies
    .filter((c) => !query || [c.name, c.code, c.city, c.state, c.gstin, c.companyStatus].join(" ").toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name));
  $("#companyCount").textContent = `${state.companies.length} companies`;
  const body = $("#companyRows"); body.innerHTML = "";
  rows.forEach((c) => {
    const tr = document.createElement("tr");
    const nameCell = el("td", "amount", c.name);
    nameCell.append(el("span", "sub", c.companyStatus));
    tr.append(nameCell, el("td", "", c.code), el("td", "", [c.city, c.state].filter(Boolean).join(", ") || "—"),
      el("td", "", c.gstin || "—"), el("td", "", c.status),
      rowActions(`Edit company ${c.name}`, () => openCompanyDialog(c), () => deleteCompany(c)));
    body.append(tr);
  });
  $("#companyEmpty").hidden = rows.length !== 0;
}
function renderProjects() {
  const query = $("#projectSearch").value.trim().toLowerCase();
  const companyId = $("#projectCompanyFilter").value;
  const rows = state.projects
    .filter((pr) => !companyId || pr.companyId === companyId)
    .filter((pr) => !query || [pr.name, pr.code, pr.clientName, companyById(pr.companyId)?.name].join(" ").toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name));
  $("#projectCount").textContent = `${state.projects.length} projects`;
  const body = $("#projectRows"); body.innerHTML = "";
  rows.forEach((pr) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "amount", pr.name), el("td", "", pr.code),
      el("td", "", companyById(pr.companyId)?.name || "—"), el("td", "", pr.clientName || "—"),
      el("td", "", pr.withGst), el("td", "", pr.status),
      rowActions(`Edit project ${pr.name}`, () => openProjectDialog(pr), () => deleteProject(pr)));
    body.append(tr);
  });
  $("#projectEmpty").hidden = rows.length !== 0;
}
function renderUsers() {
  const query = $("#userSearch").value.trim().toLowerCase();
  const rows = state.users
    .filter((u) => !query || [u.login, u.name, u.permission, u.email, u.mobile].join(" ").toLowerCase().includes(query))
    .sort((a, b) => a.login.localeCompare(b.login));
  $("#userCount").textContent = `${state.users.length} users`;
  const body = $("#userRows"); body.innerHTML = "";
  rows.forEach((u) => {
    const tr = document.createElement("tr");
    tr.append(el("td", "amount", u.login), el("td", "", u.name), el("td", "", u.permission),
      el("td", "", u.mobile || "—"), el("td", "", u.email || "—"), el("td", "", u.active),
      rowActions(`Edit user ${u.login}`, () => openUserDialog(u), () => deleteUser(u)));
    body.append(tr);
  });
  $("#userEmpty").hidden = rows.length !== 0;
}
function deleteCompany(company) {
  if (state.companies.length <= 1) {
    toast("At least one company is required for vouchers.");
    return;
  }
  if (state.projects.some((pr) => pr.companyId === company.id) ||
      state.vouchers.some((v) => v.companyId === company.id)) {
    toast(`"${company.name}" is used by projects/vouchers and cannot be deleted.`);
    return;
  }
  if (confirm(`Delete company "${company.name}"? (soft delete — record retained)`)) {
    company.deleted = true; company.status = "Inactive";
    save(); render(); toast(`Company "${company.name}" deleted (soft).`);
  }
}
function deleteProject(project) {
  if (state.vouchers.some((v) => v.projectId === project.id)) {
    toast(`"${project.name}" is used by vouchers and cannot be deleted.`);
    return;
  }
  if (confirm(`Delete project "${project.name}"? (soft delete — record retained)`)) {
    project.deleted = true; project.status = "Inactive";
    save(); render(); toast(`Project "${project.name}" deleted (soft).`);
  }
}
function deleteUser(user) {
  const activeAdmins = state.users.filter((u) => u.permission === "Admin" && u.active === "Yes");
  if (user.permission === "Admin" && user.active === "Yes" && activeAdmins.length <= 1) {
    toast("The last active Admin user cannot be deleted.");
    return;
  }
  if (confirm(`Delete user "${user.login}"? (soft delete — record retained)`)) {
    user.deleted = true; user.active = "No";
    save(); render(); toast(`User "${user.login}" deleted (soft).`);
  }
}
function syncCompanyAddress() {
  const registered = $("#mf-registeredAddress")?.value.trim();
  const city = $("#mf-city")?.value.trim();
  const pincode = $("#mf-pincode")?.value.trim();
  const target = $("#mf-companyAddress");
  if (target) target.value = [registered, city, pincode ? `Pincode-${pincode}` : ""].filter(Boolean).join(", ");
}
function openCompanyDialog(company) {
  editingCompanyId = company ? company.id : null;
  $("#companyDialogTitle").textContent = company ? `Edit ${company.name}` : "Create company";
  $("#companySubmit").textContent = company ? "Save changes" : "Save company";
  $("#companyError").textContent = "";
  buildMasterForm($("#companyFields"), companyFields(), company ? { ...company, sharePrice: fromPaise(company.sharePrice) } : { ...defaultCompany(), name: "", code: "" });
  ["registeredAddress", "city", "pincode"].forEach((key) =>
    $("#mf-" + key).addEventListener("input", syncCompanyAddress));
  syncCompanyAddress();
  $("#companyDialog").showModal();
  $("#mf-name").focus();
}
function openProjectDialog(project) {
  editingProjectId = project ? project.id : null;
  $("#projectDialogTitle").textContent = project ? `Edit ${project.name}` : "Create project";
  $("#projectSubmit").textContent = project ? "Save changes" : "Save project";
  $("#projectError").textContent = "";
  const values = project
    ? { ...project, companyCode: companyById(project.companyId)?.code || "" }
    : { ...defaultProject(state.companies[0]?.id || ""), name: "", code: "",
        companyCode: state.companies[0]?.code || "" };
  buildMasterForm($("#projectFields"), projectFields(), values);
  $("#mf-companyId").addEventListener("change", (event) => {
    $("#mf-companyCode").value = companyById(event.target.value)?.code || "";
  });
  $("#projectDialog").showModal();
  $("#mf-name").focus();
}
function openUserDialog(user) {
  editingUserId = user ? user.id : null;
  $("#userDialogTitle").textContent = user ? `Edit user ${user.login}` : "Create user";
  $("#userSubmit").textContent = user ? "Save changes" : "Save user";
  $("#userError").textContent = "";
  const values = user ? { ...user, password: "", passwordConfirm: "" }
    : { login: "", name: "", password: "", passwordConfirm: "", mobile: "", email: "",
        telephoneExtension: "", permission: "View", hideForms: [], accessCompanies: [],
        accessProjects: [], accessAccountGroups: [], accessLedgers: [], active: "Yes",
        dashboardBiCharts: "Yes", frontPage: "Dashboard", maximumPendingTasks: 0 };
  buildMasterForm($("#userFields"), userFields(values.accessCompanies), values);
  document.querySelectorAll('input[data-field="accessCompanies"]').forEach((input) =>
    input.addEventListener("change", () => {
      const current = readMasterForm(userFields());
      buildMasterForm($("#userFields"), userFields(current.accessCompanies), current);
      document.querySelectorAll('input[data-field="accessCompanies"]').forEach((box) =>
        box.addEventListener("change", () => openUserDialogRefresh()));
    }));
  $("#userDialog").showModal();
  $("#mf-login").focus();
}
function openUserDialogRefresh() {
  const current = readMasterForm(userFields());
  buildMasterForm($("#userFields"), userFields(current.accessCompanies), current);
  document.querySelectorAll('input[data-field="accessCompanies"]').forEach((box) =>
    box.addEventListener("change", openUserDialogRefresh));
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
  const header = ["Date", "Voucher Number", "Type", "Company", "Project", "Debit Ledger", "Credit Ledger",
    "Amount", "GST Rate %", "GST Amount", "TDS Rate %", "TDS Amount", "Net Amount", "Narration"];
  const rows = [...state.vouchers]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((v) => [v.date, v.number, v.type,
      companyById(v.companyId)?.name || "", projectById(v.projectId)?.name || "",
      ledgerById(v.debitLedgerId)?.name || "", ledgerById(v.creditLedgerId)?.name || "",
      rupees(v.amount), v.gstRate, rupees(gstOf(v)), v.tdsRate, rupees(tdsOf(v)), rupees(netOf(v)), v.narration]);
  const csv = [header, ...rows]
    .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(","))
    .join("\n");
  download("nexora-vouchers.csv", csv, "text/csv;charset=utf-8;");
  toast("Vouchers exported to CSV.");
}

/* ---------- events ---------- */

const VIEWS = ["dashboard", "executive", "controller", "approvals", "companies", "projects", "vouchers", "purchase", "finance", "ledgers", "reports", "users", "ai", "data"];
function showView(name) {
  const view = VIEWS.includes(name) ? name : "dashboard";
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  const crumb = $("#crumbView");
  if (crumb) crumb.textContent = { dashboard: "Dashboard", executive: "Executive",
    controller: "Finance Controller", approvals: "Approvals / Audit",
    companies: "Companies", projects: "Projects",
    vouchers: "Vouchers", purchase: "Purchase", finance: "Finance", ledgers: "Ledgers", reports: "Reports", users: "Users", ai: "AI Assistant", data: "Backup & Data" }[view] || "Dashboard";
  document.querySelectorAll(".nav[data-view]").forEach((link) => {
    const active = link.dataset.view === view;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (typeof D3_KINDS !== "undefined" && D3_KINDS.includes(view)) loadD3(view);
  if (view === "ai") { checkAiStatus(); aiLoadContext(); }
  return view;
}
const AI_MCP_URL = "https://erp-finance-dashboard.onrender.com/mcp";
let aiAbort = null, aiLastQ = "", aiCompany = null;
function aiFyLabel(d = new Date()) {
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `FY ${String(y).slice(2)}-${String(y + 1).slice(2)}`;
}
async function aiLoadContext() {
  const ctx = $("#aiContext"); if (!ctx) return;
  const role = window.NexoraApi && window.NexoraApi.user ? window.NexoraApi.user.role : null;
  try {
    const c = await window.NexoraApi.api("/companies", { quiet: true });
    if (c.res.ok && c.data.companies && c.data.companies[0]) {
      aiCompany = c.data.companies[0];
      ctx.textContent = `Read-only · Company: ${aiCompany.code || aiCompany.name} · ${aiFyLabel()}${role ? " · " + role : ""}`;
      return;
    }
  } catch (_) { /* not logged in / waking */ }
  ctx.textContent = `Read-only · ${aiFyLabel()} · login via Backup & Data`;
}
async function checkAiStatus() {
  const status = $("#aiStatus"), badge = $("#aiMcpBadge");
  if (!status) return;
  status.textContent = "Checking status…";
  const t0 = performance.now();
  try {
    const r = await fetch("https://erp-finance-dashboard.onrender.com/health");
    const ms = Math.round(performance.now() - t0);
    status.textContent = r.ok
      ? `● Online (${ms} ms) · Streamable HTTP`
      : "● Not responding — free tier may be waking (~1 minute), Test again";
    if (badge) badge.textContent = r.ok ? "MCP: ON" : "MCP: …";
  } catch {
    status.textContent = "● Not responding — it may be waking up, Test again";
    if (badge) badge.textContent = "MCP: …";
  }
}
/* AI Ask answer renderer: KPI cards / tables / bar charts — never raw JSON. */
function aiEl(tag, cls, text) { const e = document.createElement(tag);
  if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
function aiMoney(p) { if (p === null || p === undefined || isNaN(p)) return "—";
  const sign = p < 0 ? "-" : ""; return sign + "₹" +
    (Math.abs(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function aiLabel(k) { return String(k).replace(/Paise$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()); }
function aiVal(k, v) { if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number" && /Paise$/.test(k)) return aiMoney(v);
  if (typeof v === "number" && /Percent$/.test(k)) return v + "%";
  if (typeof v === "object") { if (v.formatted) return v.formatted;
    if (v.amountPaise !== undefined) return aiMoney(v.amountPaise) + (v.type ? " " + v.type : "");
    return Object.entries(v).filter(([, x]) => x === null || typeof x !== "object")
      .map(([a, x]) => aiLabel(a) + ": " + aiVal(a, x)).join(" · ") || "—"; }
  return String(v); }
function aiCards(items) { const grid = aiEl("div", "ai-kpi-grid");
  items.forEach((k) => { const c = aiEl("div", "ai-kpi-card");
    c.append(aiEl("span", "ai-kpi-label", k.label || aiLabel(k.key || "")));
    c.append(aiEl("strong", "ai-kpi-value",
      k.formatted || (k.valuePaise !== null && k.valuePaise !== undefined ? aiMoney(k.valuePaise)
        : k.value !== null && k.value !== undefined ? String(k.value) : "—")));
    if (k.formula) c.append(aiEl("small", "muted", k.formula));
    (k.warnings || []).forEach((w) => c.append(aiEl("small", "ai-warn", w)));
    grid.append(c); });
  return grid; }
function aiTotalsCards(totals, skip) { const items = Object.entries(totals || {})
  .filter(([k, v]) => typeof v === "number" && !(skip || []).includes(k))
  .map(([k, v]) => ({ key: k, label: aiLabel(k), formatted: aiVal(k, v) }));
  return items.length ? aiCards(items) : null; }
function aiTable(cols, rows) { const wrap = aiEl("div", "ai-table-wrap");
  const t = aiEl("table", "ai-table"), thead = aiEl("thead"), htr = aiEl("tr");
  cols.forEach((c) => htr.append(aiEl("th", typeof c === "object" && c.num ? "right" : "", typeof c === "object" ? c.label : c)));
  thead.append(htr); t.append(thead);
  const tb = aiEl("tbody");
  if (!rows.length) { const tr = aiEl("tr"), td = aiEl("td", "muted", "No rows — nothing outstanding / no data for this period.");
    td.colSpan = cols.length; tr.append(td); tb.append(tr); }
  rows.forEach((r) => { const tr = aiEl("tr");
    r.forEach((v, i) => tr.append(aiEl("td", cols[i] && cols[i].num ? "right" : "", v)));
    tb.append(tr); });
  t.append(tb); wrap.append(t); return wrap; }
function aiGenericTable(rows, limit) { rows = (rows || []).slice(0, limit || 25);
  if (!rows.length) return aiTable(["—"], []);
  const skip = /^(id|ledgerId|voucherId|companyId|createdBy|included|mappedLedgers|ledgers|lines|buckets|components)$/;
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r || {})))]
    .filter((k) => !skip.test(k) && rows.some((r) => r[k] === null || typeof r[k] !== "object" ||
      (r[k] && r[k].amountPaise !== undefined))).slice(0, 8);
  return aiTable(keys.map((k) => ({ label: aiLabel(k), num: /Paise$|amount|total|balance/i.test(k) })),
    rows.map((r) => keys.map((k) => aiVal(k, r[k])))); }
function aiBars(series, labelKey, valKey) { const box = aiEl("div", "ai-chart");
  const vals = series.map((s) => Math.abs(s[valKey] || 0)), max = Math.max(...vals, 1);
  series.forEach((s) => { const row = aiEl("div", "ai-bar-row");
    row.append(aiEl("span", "ai-bar-label", s[labelKey]));
    const track = aiEl("div", "ai-bar-track"), bar = aiEl("div", "ai-bar");
    bar.style.width = Math.max(1, Math.round(Math.abs(s[valKey] || 0) / max * 100)) + "%";
    if ((s[valKey] || 0) < 0) bar.classList.add("neg");
    track.append(bar); row.append(track);
    row.append(aiEl("span", "ai-bar-value", s.formatted || aiMoney(s[valKey])));
    box.append(row); });
  return box; }
function aiAgeingTable(rows, buckets) { buckets = buckets || ["0-30", "31-60", "61-90", "91-180", "180+"];
  return aiTable([{ label: "Party / Ledger" }, ...buckets.map((b) => ({ label: b + " d", num: 1 })),
      { label: "Total", num: 1 }, { label: "Opening (undated)", num: 1 }],
    (rows || []).map((r) => [r.ledger, ...buckets.map((b) => aiMoney((r.buckets || {})[b] || 0)),
      aiMoney(r.totalPaise), aiMoney(r.undatedOpeningPaise)])); }
function aiRenderData(div, d) {
  if (!d || typeof d !== "object") { if (d !== undefined) div.append(aiEl("p", "", String(d))); return; }
  const add = (node) => { if (node) div.append(node); };
  const note = (n) => { if (n) div.append(aiEl("p", "muted", n)); };
  if (d.available === false && d.reason) note(d.reason);
  if (Array.isArray(d.items) && d.items.length) add(aiCards(d.items));
  if (Array.isArray(d.kpis) && d.kpis.length) add(aiCards(d.kpis));
  else if (d.kpis && typeof d.kpis === "object") add(aiTotalsCards(d.kpis));
  if (d.ageingBuckets) { div.append(aiEl("h4", "ai-subhead", "Payable ageing buckets"));
    add(aiCards(Object.entries(d.ageingBuckets).map(([b, v]) =>
      ({ label: b + " days", formatted: aiMoney(v) })))); }
  if (Array.isArray(d.topVendors) && d.topVendors.length) {
    div.append(aiEl("h4", "ai-subhead", "Top vendors")); add(aiGenericTable(d.topVendors)); }
  if (Array.isArray(d.series) && d.series.length) {
    div.append(aiEl("h4", "ai-subhead", "Monthly trend"));
    add(aiBars(d.series, "month", "valuePaise"));
    add(aiTable([{ label: "Month" }, { label: "Amount", num: 1 }],
      d.series.map((s) => [s.month, s.formatted || aiMoney(s.valuePaise)]))); }
  if (d.kind === "monthly-receivable" || d.kind === "monthly-payable") {
    div.append(aiEl("h4", "ai-subhead", "Ageing by party" + (d.asOf ? " (as of " + d.asOf + ")" : "")));
    add(aiAgeingTable(d.rows, d.buckets)); note(d.note); return; }
  if (Array.isArray(d.receivables) || Array.isArray(d.payables)) {
    if (d.totals) add(aiTotalsCards({ receivablesPaise: d.totals.receivablesPaise,
      payablesPaise: d.totals.payablesPaise }));
    div.append(aiEl("h4", "ai-subhead", "Receivables ageing"));
    add(aiAgeingTable(d.receivables, d.buckets));
    div.append(aiEl("h4", "ai-subhead", "Payables ageing"));
    add(aiAgeingTable(d.payables, d.buckets)); note(d.note); return; }
  if (d.ageingTotals) { div.append(aiEl("h4", "ai-subhead", "Ageing"));
    add(aiTotalsCards({ receivablesPaise: d.ageingTotals.receivablesPaise,
      payablesPaise: d.ageingTotals.payablesPaise })); }
  if (d.gst) { div.append(aiEl("h4", "ai-subhead", "GST")); add(aiTotalsCards(d.gst)); }
  if (d.tds) { div.append(aiEl("h4", "ai-subhead", "TDS")); add(aiTotalsCards(d.tds)); }
  if (Array.isArray(d.lines) && d.lines.length)
    add(aiTable([{ label: "Line" }, { label: "Amount", num: 1 }],
      d.lines.map((l) => [l.label, aiMoney(l.amountPaise)])));
  if (d.sections && typeof d.sections === "object")
    Object.entries(d.sections).forEach(([name, rows]) => { if (!rows || !rows.length) return;
      div.append(aiEl("h4", "ai-subhead", aiLabel(name)));
      add(aiTable([{ label: "Ledger" }, { label: "Group" }, { label: "Amount", num: 1 }],
        rows.map((r) => [r.ledger, r.group || "", aiMoney(
          r.amountPaise !== undefined ? r.amountPaise : r.cashEffectPaise)]))); });
  if (Array.isArray(d.rows) && d.rows.length) add(aiGenericTable(d.rows));
  else if (Array.isArray(d.rows)) add(aiGenericTable(d.rows));
  if (Array.isArray(d.vouchers)) add(aiGenericTable(d.vouchers));
  if (Array.isArray(d.parties)) add(aiGenericTable(d.parties));
  if (Array.isArray(d.matches)) add(aiGenericTable(d.matches));
  if (Array.isArray(d.ledgers) && d.ledgers.length) add(aiGenericTable(d.ledgers));
  if (Array.isArray(d.months) && d.months.length) add(aiGenericTable(d.months));
  if (Array.isArray(d.topMovers) && d.topMovers.length) {
    div.append(aiEl("h4", "ai-subhead", "Top movers"));
    add(aiTable([{ label: "Ledger" }, { label: "Group" }, { label: "Change", num: 1 }],
      d.topMovers.map((r) => [r.ledger, r.group, aiMoney(r.changePaise)]))); }
  if (d.periodA && d.periodB) add(aiCards([
    { label: "Previous (" + d.periodA.from + ")", formatted: d.periodA.formatted || aiMoney(d.periodA.valuePaise) },
    { label: "Current (" + d.periodB.from + ")", formatted: d.periodB.formatted || aiMoney(d.periodB.valuePaise) },
    { label: "Change", formatted: (d.changeFormatted || aiMoney(d.change)) +
      (d.changePercent !== null && d.changePercent !== undefined ? " (" + d.changePercent + "%)" : "") }]));
  if (d.funnel) { const rows = Array.isArray(d.funnel) ? d.funnel
      : Object.entries(d.funnel).map(([k, v]) => ({ stage: aiLabel(k), count: typeof v === "object" ? (v.count ?? v.total ?? "") : v,
          amountPaise: typeof v === "object" ? v.amountPaise : undefined }));
    div.append(aiEl("h4", "ai-subhead", "P2P funnel")); add(aiGenericTable(rows)); }
  if (Array.isArray(d.alerts) && d.alerts.length) {
    div.append(aiEl("h4", "ai-subhead", "Alerts"));
    const ul = aiEl("ul", "ai-alerts");
    d.alerts.forEach((a) => ul.append(aiEl("li", "", typeof a === "string" ? a
      : [a.title, a.message, a.label].filter(Boolean).join(" — ") || aiVal("alert", a))));
    div.append(ul); }
  if (d.glBalances) { div.append(aiEl("h4", "ai-subhead", "GL balances")); add(aiTotalsCards(d.glBalances)); }
  if (d.wholeDb || d.trialBalance || d.balanceSheet || d.auditChain) {
    const items = [];
    if (d.wholeDb) items.push({ label: "Books balanced (Dr = Cr)", formatted: d.wholeDb.balanced ? "Yes ✓" : "No ✗" },
      { label: "Gross debit", formatted: aiMoney(d.wholeDb.grossDebitPaise) },
      { label: "Gross credit", formatted: aiMoney(d.wholeDb.grossCreditPaise) });
    if (d.trialBalance) items.push({ label: "Trial balance", formatted: d.trialBalance.balanced ? "Balanced ✓" : "Not balanced ✗" });
    if (d.balanceSheet) items.push({ label: "Balance sheet", formatted: d.balanceSheet.balanced ? "Balanced ✓" : "Not balanced ✗" },
      { label: "Assets", formatted: aiMoney(d.balanceSheet.assetsPaise) });
    if (d.controlReconciliation) items.push({ label: "Control checks pass / fail / not verifiable",
      formatted: [d.controlReconciliation.pass, d.controlReconciliation.fail,
        d.controlReconciliation.notVerifiable].join(" / ") });
    if (d.auditChain) items.push({ label: "Audit chain", formatted: aiVal("auditChain", d.auditChain) });
    add(aiCards(items));
    if (d.booksStatus && d.booksStatus.note) note(d.booksStatus.note);
    if (d.booksStatus && d.booksStatus.openFindings) note("Open findings: " +
      (Array.isArray(d.booksStatus.openFindings) ? d.booksStatus.openFindings.join(", ")
        : d.booksStatus.openFindings));
  }
  if (d.totals && !d.receivables && !d.payables) add(aiTotalsCards(d.totals));
  if (d.check) note("Check: " + Object.entries(d.check)
    .map(([k, v]) => aiLabel(k) + " = " + aiVal(k, v)).join(" · "));
  (d.warnings || []).forEach((w) => div.append(aiEl("p", "ai-warn", "⚠ " + w)));
  if (d.method) note("Method: " + d.method);
  if (d.policy) note(Object.values(d.policy).join(" · "));
  note(d.note);
  if (div.childElementCount <= 1 && !d.items && !d.kpis) {
    const flat = Object.entries(d).filter(([, v]) => v === null || typeof v !== "object");
    if (flat.length) add(aiCards(flat.map(([k, v]) => ({ label: aiLabel(k), formatted: aiVal(k, v) }))));
    else note("No data returned for this question."); }
}

async function aiAnswer(q) {
  const out = $("#aiAnswer"), tools = $("#aiAnswerTools"),
    cancel = $("#aiCancel"), msg = $("#aiAnswerMsg");
  if (!q || !q.trim()) { out.textContent = "Question liha."; return; }
  aiLastQ = q.trim();
  if (tools) tools.hidden = false;
  if (cancel) cancel.hidden = false;
  if (msg) msg.textContent = "";
  out.innerHTML = "";
  const spin = document.createElement("p"); spin.className = "ai-loading";
  spin.innerHTML = '<span class="ai-spinner" aria-hidden="true"></span> Fetching from server… (free server waking asel tar ~1 minute)';
  out.append(spin);
  aiAbort = new AbortController();
  try {
    if (!window.NexoraApi) throw new Error("API not ready");
    const c = await window.NexoraApi.api("/companies", { quiet: true, signal: aiAbort.signal });
    if (!c.res.ok) { out.textContent = c.res.status === 401 ? "Pahile Backup & Data page var server login kara, mag Ask vapra." : "Server error " + c.res.status; return; }
    aiCompany = c.data.companies[0] || aiCompany;
    aiLoadContext();
    const companyId = aiCompany && aiCompany.id;
    const { res, data } = await window.NexoraApi.api("/api/assistant/ask", { method: "POST", quiet: true,
      signal: aiAbort.signal, body: JSON.stringify({ question: aiLastQ, companyId }) });
    out.innerHTML = "";
    const meta = document.createElement("p"); meta.className = "muted";
    meta.textContent = `${data.period || ""} · Source: ${(data.source || []).join(", ") || "router"} · ${data.booksStatus || ""}`;
    out.append(meta);
    (data.blocks || []).forEach((b) => {
      const div = document.createElement("div"); div.className = "panel";
      const h = document.createElement("h3"); h.textContent = b.title; div.append(h);
      if (b.message) { const p = document.createElement("p"); p.textContent = b.message; div.append(p); }
      if (b.note) { const p = document.createElement("p"); p.className = "muted"; p.textContent = b.note; div.append(p); }
      if (b.items && b.items.length) div.append(aiCards(b.items));
      if (b.chips) b.chips.forEach((chip) => { const btn = document.createElement("button");
        btn.className = "secondary"; btn.textContent = chip;
        btn.onclick = () => { $("#aiQuestion").value = chip; aiAnswer(chip); }; div.append(btn); });
      if (b.data) aiRenderData(div, b.data);
      out.append(div);
    });
    if (!res.ok && !(data.blocks || []).length) out.textContent = data.error || ("Error " + res.status);
  } catch (e) {
    out.textContent = e && e.name === "AbortError" ? "Cancelled."
      : "Server unreachable — waking asel, Retry kara.";
  } finally { if (cancel) cancel.hidden = true; aiAbort = null; }
}
function aiSnippetText(kind) {
  if (kind === "code") return `claude mcp add --transport http nexora ${AI_MCP_URL}\n# then sign in with your Nexora login when prompted\n# Bearer-token clients: add header  Authorization: Bearer <your nxr_mcp_ token>`;
  if (kind === "cursor") return JSON.stringify({ mcpServers: { nexora: {
    url: AI_MCP_URL,
    headers: { Authorization: "Bearer <your nxr_mcp_ token>" } } } }, null, 2);
  return `Claude → Settings → Connectors → Add custom connector\nName: Nexora\nServer URL: ${AI_MCP_URL}\nThen Connect and sign in with your Nexora login (OAuth).`;
}
async function aiLoadToken() {
  const masked = $("#aiTokenMasked"), meta = $("#aiTokenMeta"), msg = $("#aiTokenMsg");
  if (!masked) return;
  try {
    const { res, data } = await window.NexoraApi.api("/api/mcp/token", { quiet: true });
    if (!res.ok) { masked.textContent = res.status === 401 ? "Login required" : "Unavailable";
      meta.textContent = res.status === 401 ? "— Backup & Data → Server books login" : "";
      if (msg && res.status === 404) msg.textContent = "Token API not deployed yet on the server — try after deploy.";
      return; }
    if (!data.token) { masked.textContent = "No token yet"; meta.textContent = ""; return; }
    masked.textContent = data.token.masked;
    meta.textContent = `${data.token.companyName || ""} · ${data.token.role || ""}` +
      (data.token.lastUsedAt ? ` · Last used: ${new Date(data.token.lastUsedAt).toLocaleString("en-IN")}` : " · Never used");
  } catch (_) { masked.textContent = "Server unreachable"; }
}
async function aiTokenAction(action) {
  const msg = $("#aiTokenMsg"), once = $("#aiTokenOnce"), raw = $("#aiTokenRaw");
  if (msg) msg.textContent = "Working… (free server waking asel tar ~1 minute)";
  try {
    if (!aiCompany) await aiLoadContext();
    const path = action === "revoke" ? "/api/mcp/token/revoke" : "/api/mcp/token";
    const { res, data } = await window.NexoraApi.api(path, { method: "POST", quiet: true,
      body: JSON.stringify({ companyId: aiCompany && aiCompany.id }) });
    if (!res.ok) { if (msg) msg.textContent = res.status === 401
      ? "Pahile Backup & Data var server login kara."
      : (data.error || ("Failed (" + res.status + ")")); return; }
    if (action === "revoke") { if (once) once.hidden = true;
      if (msg) msg.textContent = "Token revoked ✓"; }
    else { if (raw) raw.textContent = data.token; if (once) once.hidden = false;
      if (msg) msg.textContent = (action === "rotate" ? "Rotated ✓ " : "Generated ✓ ") + (data.note || ""); }
    aiLoadToken();
  } catch (_) { if (msg) msg.textContent = "Server unreachable — parat try kara."; }
}
async function aiLoadActivity() {
  const tb = $("#aiActivity"); if (!tb) return;
  try {
    const { res, data } = await window.NexoraApi.api("/api/mcp/activity", { quiet: true });
    if (!res.ok) { tb.innerHTML = `<tr><td colspan="4" class="muted">${res.status === 401 ? "Login required." : "Activity unavailable (" + res.status + ")."}</td></tr>`; return; }
    if (!data.rows.length) { tb.innerHTML = '<tr><td colspan="4" class="muted">No MCP calls yet.</td></tr>'; return; }
    tb.innerHTML = "";
    data.rows.forEach((r) => { const tr = document.createElement("tr");
      [r.at ? new Date(r.at).toLocaleString("en-IN") : "", r.user || "", r.tool || "",
       r.status == null ? "" : String(r.status)].forEach((v) => {
        const td = document.createElement("td"); td.textContent = v; tr.append(td); });
      tb.append(tr); });
  } catch (_) { tb.innerHTML = '<tr><td colspan="4" class="muted">Server unreachable.</td></tr>'; }
}
function initAi() {
  const q = $("#aiQuestion"), form = $("#aiForm");
  if (form) form.addEventListener("submit", (e) => { e.preventDefault(); aiAnswer(q.value); });
  document.querySelectorAll(".ai-chip").forEach((chip) =>
    chip.addEventListener("click", () => { q.value = chip.textContent.trim(); aiAnswer(chip.dataset.q); }));
  const cancel = $("#aiCancel");
  if (cancel) cancel.addEventListener("click", () => { if (aiAbort) aiAbort.abort(); });
  const retry = $("#aiRetry");
  if (retry) retry.addEventListener("click", () => { if (aiLastQ) aiAnswer(aiLastQ); });
  const copyAns = $("#aiCopyAnswer");
  if (copyAns) copyAns.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#aiAnswer").innerText);
      $("#aiAnswerMsg").textContent = "Copied ✓"; }
    catch { $("#aiAnswerMsg").textContent = "Copy failed — select text manually."; } });
  const tabs = [["#aiTabAsk", "#aiPanelAsk"], ["#aiTabMcp", "#aiPanelMcp"]];
  tabs.forEach(([tabSel, panelSel]) => { const tab = $(tabSel); if (!tab) return;
    tab.addEventListener("click", () => {
      tabs.forEach(([t, p]) => { const on = t === tabSel;
        $(t).classList.toggle("active", on); $(t).setAttribute("aria-selected", String(on));
        $(p).hidden = !on; });
      if (tabSel === "#aiTabMcp") { checkAiStatus(); aiLoadContext(); aiLoadToken(); aiLoadActivity(); }
    }); });
  const copy = $("#aiCopy"), check = $("#aiCheck");
  if (check) check.addEventListener("click", checkAiStatus);
  if (copy) copy.addEventListener("click", async () => {
    const url = $("#aiUrl").textContent.trim();
    try { await navigator.clipboard.writeText(url); $("#aiCopyMsg").textContent = "Copied ✓"; }
    catch { $("#aiCopyMsg").textContent = url; } });
  const gen = $("#aiTokenGen"), rot = $("#aiTokenRotate"), rev = $("#aiTokenRevoke");
  if (gen) gen.addEventListener("click", () => aiTokenAction("generate"));
  if (rot) rot.addEventListener("click", () => aiTokenAction("rotate"));
  if (rev) rev.addEventListener("click", () => aiTokenAction("revoke"));
  const tokCopy = $("#aiTokenCopy");
  if (tokCopy) tokCopy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#aiTokenRaw").textContent.trim());
      $("#aiTokenMsg").textContent = "Token copied ✓"; } catch (_) {} });
  let setupKind = "claude";
  const snip = $("#aiSnippet"); if (snip) snip.textContent = aiSnippetText(setupKind);
  document.querySelectorAll("[data-setup]").forEach((b) =>
    b.addEventListener("click", () => { setupKind = b.dataset.setup;
      document.querySelectorAll("[data-setup]").forEach((x) =>
        x.classList.toggle("active", x === b));
      if (snip) snip.textContent = aiSnippetText(setupKind); }));
  const snipCopy = $("#aiSnippetCopy");
  if (snipCopy) snipCopy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(aiSnippetText(setupKind));
      $("#aiSnippetMsg").textContent = "Snippet copied ✓"; } catch (_) {} });
  aiLoadContext();
}

/* ---- Sidebar (v11.3, reference-matched): real-state badges only, never hard-coded ---- */
let sbServerCompanies = null;
function sbInitials(name) {
  const parts = String(name || "").replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  return (parts.slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "—");
}
function sbUpdateBadges() {
  const badge = $("#sbApprovalsBadge");
  if (badge) {
    const drafts = (state.vouchers || []).filter((v) => v.status === "Draft").length;
    badge.hidden = drafts === 0;
    badge.textContent = drafts ? drafts + " Pending" : "";
    badge.title = drafts + " draft voucher(s) in local books awaiting posting";
    badge.setAttribute("aria-label", badge.title);
  }
  const fy = $("#sbFy");
  if (fy) { const d=new Date(), y=d.getMonth()>=3?d.getFullYear():d.getFullYear()-1; fy.textContent = "FY " + y + "-" + String(y+1).slice(2); }
}
function sbFillCompanies(companies, source) {
  const sel = $("#sbCompany");
  if (!sel) return;
  const saved = (() => { try { return localStorage.getItem("nexora-sidebar-company") || ""; } catch { return ""; } })();
  const current = sel.value || saved;
  sel.innerHTML = "";
  (companies || []).forEach((c) => {
    const o = el("option", "", c.code ? `${c.name} (${c.code})` : c.name);
    o.value = c.id; sel.append(o);
  });
  if (!sel.options.length) { const o = el("option", "", "No company yet"); o.value = ""; sel.append(o); }
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
  sel.classList.toggle("sb-single", sel.options.length <= 1);
  sel.title = source === "server" ? "Server companies (your login access)" : "Local companies in this browser";
}
async function sbRefreshContext() {
  sbUpdateBadges(); updateGreeting();
  const user = window.NexoraApi && window.NexoraApi.user;
  const nameEl = $("#sbUserName"), roleEl = $("#sbUserRole"), av = $("#sbAvatar");
  const storage = $("#sbStorage"), noteT = $("#sbNoteTitle"), noteX = $("#sbNoteText");
  const storageText = $("#sbStorageText"), storageDot = $("#sbStorageDot");
  const purchasePill = $("#sbPurchasePill"), presence = $("#sbPresence");
  let serverOk = false;
  if (window.NexoraApi) {
    try {
      const c = await window.NexoraApi.api("/companies", { quiet: true });
      if (c.res.ok && c.data.companies && c.data.companies.length) {
        serverOk = true; sbServerCompanies = c.data.companies;
      }
    } catch { /* server waking/offline: local fallback below */ }
  }
  if (serverOk) {
    sbFillCompanies(sbServerCompanies, "server");
    if (storageText) storageText.textContent = "Hybrid";
    if (storageDot) storageDot.className = "sb-dot online";
    if (storage) storage.title = "P2P on Server · Other books Local";
    if (purchasePill) { purchasePill.hidden = false; purchasePill.textContent = "Live"; purchasePill.title = "Purchase (P2P) reads server books"; }
    if (presence) presence.classList.add("online");
    if (noteT) noteT.textContent = "Server books connected";
    if (noteX) noteX.textContent = "Purchase, AI and reports read server books. Accounts/Ledgers stay local until migrated.";
  } else {
    sbFillCompanies(state.companies, "local");
    if (storageText) storageText.textContent = "Local";
    if (storageDot) storageDot.className = "sb-dot local";
    if (storage) storage.title = "Not signed in to server books";
    if (purchasePill) { purchasePill.hidden = true; purchasePill.title = "Not signed in — Purchase (P2P) needs server books"; }
    if (presence) presence.classList.remove("online");
    if (noteT) noteT.textContent = "Local books";
    if (noteX) noteX.textContent = "Data stays in this browser. Export a JSON backup regularly.";
  }
  if (user) {
    const label = user.name || user.email || "Signed in";
    if (nameEl) nameEl.textContent = label;
    if (roleEl) { const sel = $("#sbCompany"); const co = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.replace(/\s*\([^)]*\)\s*$/, "") : "";
      roleEl.textContent = (user.role || "User") + (co ? " · " + co : ""); roleEl.title = user.email || ""; }
    if (av) av.title = label;
  } else if (serverOk) {
    if (nameEl) nameEl.textContent = "Server session";
    if (roleEl) roleEl.textContent = "Signed in (cookie session)";
    if (av) av.title = "Server session";
  } else {
    if (nameEl) nameEl.textContent = "Not signed in";
    if (roleEl) roleEl.textContent = "Local books";
    if (av) av.title = "Not signed in";
  }
}
async function sbCheckMcp() {
  const dot = $("#sbMcpDot"), text = $("#sbMcpText"), pill = $("#sbMcpPill");
  if (!dot || !text) return;
  const set = (cls, label, title) => { dot.className = "sb-dot " + cls; text.textContent = label;
    if (pill) pill.title = title; };
  set("waking", "MCP Waking", "MCP status: checking / free tier waking");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch("https://erp-finance-dashboard.onrender.com/health", { signal: ctrl.signal });
    if (r.ok) set("online", "MCP Connected", "MCP connector online (read-only)");
    else set("idle", "Offline", "MCP not responding (HTTP " + r.status + ") — free tier may be waking");
  } catch {
    set("idle", "Offline", "MCP unreachable — free tier may be waking (~1 minute)");
  } finally { clearTimeout(timer); }
}
function initSidebar() {
  const sidebar = $("#sidebar");
  if (!sidebar) return;
  const setCollapsed = (on, savePref) => {
    document.body.classList.toggle("sb-collapsed", on);
    const btn = $("#sbCollapse");
    if (btn) { btn.setAttribute("aria-expanded", String(!on));
      btn.setAttribute("aria-label", on ? "Expand sidebar" : "Collapse sidebar"); }
    if (savePref) { try { localStorage.setItem("nexora-sidebar-v118", on ? "1" : "0"); } catch { /* UI pref only */ } }
  };
  try { setCollapsed(localStorage.getItem("nexora-sidebar-v118") !== "0", false); } catch { setCollapsed(true, false); } /* v11.8: v11.6 72px black icon rail is the default; toggle expands to 272px sidebar */
  const kbd = $("#sbKbd"); if (kbd && !/Mac|iPhone|iPad/.test(navigator.platform || "")) kbd.textContent = "Ctrl K";
  $("#sbCollapse")?.addEventListener("click", () =>
    setCollapsed(!document.body.classList.contains("sb-collapsed"), true));
  const backdrop = $("#sbBackdrop"), menuBtn = $("#sbMenuBtn");
  const setDrawer = (open) => {
    document.body.classList.toggle("sb-open", open);
    if (backdrop) backdrop.hidden = !open;
    if (menuBtn) menuBtn.setAttribute("aria-expanded", String(open));
  };
  menuBtn?.addEventListener("click", () => setDrawer(!document.body.classList.contains("sb-open")));
  backdrop?.addEventListener("click", () => setDrawer(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setDrawer(false); });
  sidebar.querySelectorAll(".nav").forEach((a) =>
    a.addEventListener("click", () => setDrawer(false)));
  const sbSearch = $("#sbSearch");
  if (sbSearch) {
    const filterNav = () => {
      const q = sbSearch.value.trim().toLowerCase();
      let any = false;
      sidebar.querySelectorAll(".sb-nav .nav").forEach((a) => {
        const hit = !q || a.textContent.toLowerCase().includes(q) || (a.dataset.view || "").includes(q);
        a.style.display = hit ? "" : "none"; if (hit) any = true;
      });
      sidebar.querySelectorAll(".sb-nav .nav-label").forEach((l) => {
        let n = l.nextElementSibling, show = false;
        while (n && !n.classList.contains("nav-label")) { if (n.classList.contains("nav") && n.style.display !== "none") show = true; n = n.nextElementSibling; }
        l.style.display = show ? "" : "none";
      });
      const none = $("#sbNoResults"); if (none) none.hidden = any;
    };
    sbSearch.addEventListener("input", filterNav);
    sbSearch.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const first = [...sidebar.querySelectorAll(".sb-nav .nav")].find((a) => a.style.display !== "none");
        if (first) { window.location.hash = first.getAttribute("href"); sbSearch.value = ""; filterNav(); setDrawer(false); } }
      if (e.key === "Escape") { sbSearch.value = ""; filterNav(); sbSearch.blur(); }
    });
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault();
        if (window.innerWidth <= 900) setDrawer(true);
        if (document.body.classList.contains("sb-collapsed")) setCollapsed(false, true);
        sbSearch.focus(); sbSearch.select(); }
    });
  }
  $("#sbCompany")?.addEventListener("change", (e) => {
    const id = e.target.value;
    try { localStorage.setItem("nexora-sidebar-company", id); } catch { /* UI pref only */ }
    ["#dashCompanyFilter", "#executiveCompany", "#controllerCompany", "#approvalsCompany"]
      .forEach((sel) => { const f = $(sel);
        if (f && [...f.options].some((o) => o.value === id)) {
          f.value = id; f.dispatchEvent(new Event("change", { bubbles: true })); } });
  });
  document.addEventListener("nexora-api-session", () => { sbRefreshContext(); sbCheckMcp(); });
  sbFillCompanies(state.companies, "local");
  sbUpdateBadges();
  /* NexoraApi is defined after init(); probe once it exists. */
  setTimeout(() => { sbRefreshContext(); sbCheckMcp(); }, 60);
}

function viewFromHash() {
  return showView(window.location.hash.replace(/^#/, ""));
}

function init() {
  initSidebar();
  initD3();
  initAi();
  const groupSelect = $("#ledgerGroup");
  GROUPS.forEach((group) => {
    const option = el("option", "", group);
    option.value = group;
    groupSelect.append(option);
  });

  $("#newVoucherBtn").addEventListener("click", () => openVoucherDialog(null));
  $("#newVoucherBtn2").addEventListener("click", () => openVoucherDialog(null));
  document.querySelectorAll("[data-entry-type]").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();openVoucherDialog(null,b.dataset.entryType)}));
  $("#closeDialog").addEventListener("click", () => $("#voucherDialog").close());
  $("#newLedgerBtn").addEventListener("click", () => openLedgerDialog(null));
  $("#closeLedgerDialog").addEventListener("click", () => $("#ledgerDialog").close());
  $("#searchInput").addEventListener("input", renderVouchers);
  $("#typeFilter").addEventListener("change", renderVouchers);
  ["#dashCompanyFilter", "#dashProjectFilter", "#voucherCompanyFilter", "#voucherProjectFilter",
   "#reportCompanyFilter", "#reportProjectFilter"].forEach((sel) =>
    $(sel).addEventListener("change", render));
  $("#dashPeriodFilter")?.addEventListener("change", () => {
    $("#dashAsOfWrap").hidden = $("#dashPeriodFilter").value !== "asof";
    render();
  });
  $("#dashAsOfDate")?.addEventListener("change", render);
  $("#companySearch").addEventListener("input", renderCompanies);
  $("#projectSearch").addEventListener("input", renderProjects);
  $("#projectCompanyFilter").addEventListener("change", renderProjects);
  $("#userSearch").addEventListener("input", renderUsers);
  $("#newCompanyBtn").addEventListener("click", () => openCompanyDialog(null));
  $("#newProjectBtn").addEventListener("click", () => openProjectDialog(null));
  $("#newUserBtn").addEventListener("click", () => openUserDialog(null));
  $("#closeCompanyDialog").addEventListener("click", () => $("#companyDialog").close());
  $("#closeProjectDialog").addEventListener("click", () => $("#projectDialog").close());
  $("#closeUserDialog").addEventListener("click", () => $("#userDialog").close());
  $("#voucherCompany").addEventListener("change", (event) =>
    fillProjectSelect($("#voucherProject"), event.target.value, { emptyLabel: "No project", selected: "" }));
  $("#ledgerSearch").addEventListener("input", renderLedgers);
  $("#exportBtn").addEventListener("click", exportCsv);
  $("#closeFinanceDialog")?.addEventListener("click", () => $("#financeDialog").close());
  $("#financeForm")?.addEventListener("submit", (event) => { event.preventDefault(); submitFinanceDialog(); });
  ["#reportFrom", "#reportTo"].forEach((sel) => $(sel)?.addEventListener("change", renderReports));
  document.querySelectorAll("[data-report-export]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.dataset.reportExport;
      download(`nexora-${kind}.csv`, reportCsv(state, kind, reportOpts()), "text/csv;charset=utf-8;");
      toast("Report exported to CSV (opens in Excel).");
    }));
  $("#printBtn").addEventListener("click", () => window.print());

  $("#voucherType").addEventListener("change", applyTypeDefaults);
  ["amount", "gstRate", "tdsRate"].forEach((id) =>
    $("#" + id).addEventListener("input", updateVoucherCalc));


  $("#companyForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const data = readMasterForm(companyFields());
    data.code = (data.code || companyCodeOf(data.name)).toUpperCase();
    if (data.sharePrice != null) data.sharePrice = toPaise(data.sharePrice);
    data.panNo = data.panNo.toUpperCase(); data.gstin = data.gstin.toUpperCase();
    data.tanNo = data.tanNo.toUpperCase(); data.cinNo = data.cinNo.toUpperCase();
    syncCompanyAddress();
    data.companyAddress = $("#mf-companyAddress").value;
    const error = validateCompany(data, editingCompanyId);
    if (error) { $("#companyError").textContent = error; return; }
    const company = { ...data, id: editingCompanyId || uid() };
    if (editingCompanyId) state.companies = state.companies.map((c) => c.id === editingCompanyId ? company : c);
    else state.companies.push(company);
    save(); render(); $("#companyDialog").close();
    toast(`Company "${company.name}" saved.`);
  });

  $("#projectForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const data = readMasterForm(projectFields());
    delete data.companyCode;
    data.code = data.code.toUpperCase(); data.gstin = data.gstin.toUpperCase();
    const error = validateProject(data, editingProjectId);
    if (error) { $("#projectError").textContent = error; return; }
    const project = { ...data, id: editingProjectId || uid() };
    if (editingProjectId) state.projects = state.projects.map((pr) => pr.id === editingProjectId ? project : pr);
    else state.projects.push(project);
    save(); render(); $("#projectDialog").close();
    toast(`Project "${project.name}" saved.`);
  });

  $("#userForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = readMasterForm(userFields());
    const error = validateUser(data, editingUserId, Boolean(editingUserId));
    if (error) { $("#userError").textContent = error; return; }
    const existing = editingUserId ? userById(editingUserId) : null;
    const hashed = data.password ? await hashPassword(data.password)
      : { passwordHash: existing.passwordHash, hashAlgo: existing.hashAlgo };
    const { password, passwordConfirm, ...rest } = data;
    const user = { ...rest, ...hashed, id: editingUserId || uid() };
    if (editingUserId) state.users = state.users.map((u) => u.id === editingUserId ? user : u);
    else state.users.push(user);
    save(); render(); $("#userDialog").close();
    toast(`User "${user.login}" saved.`);
  });

  $("#voucherForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const error = $("#formError");
    const type = $("#voucherType").value;
    const number = $("#voucherNo").value.trim();
    const amount = toPaise($("#amount").value);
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
    const companyId = $("#voucherCompany").value;
    const projectId = $("#voucherProject").value;
    if (!companyId || !companyById(companyId)) {
      error.textContent = "Select a company."; return;
    }
    if (projectId && projectById(projectId)?.companyId !== companyId) {
      error.textContent = "Selected project does not belong to the selected company."; return;
    }
    try {
      checkPeriodLock(state, $("#voucherDate").value || todayISO(), companyId);
      validateManualVoucher(state, debitLedgerId, creditLedgerId);
    } catch (err) { error.textContent = err.message; return; }
    if (editingVoucherId) { error.textContent = "Posted vouchers cannot be edited. Use Reverse."; return; }
    const voucher = {
      id: uid(), status: "Posted", immutable: true,
      date: $("#voucherDate").value || todayISO(),
      number, type, debitLedgerId, creditLedgerId, amount,
      gstRate: taxable ? Number($("#gstRate").value) : 0,
      tdsRate: taxable ? Number($("#tdsRate").value) : 0,
      narration: $("#narration").value.trim(),
      companyId, projectId
    };
    state.vouchers.push(voucher);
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
    const existingLedger = editingLedgerId ? ledgerById(editingLedgerId) : null;
    const ledger = {
      id: editingLedgerId || uid(),
      name,
      group: $("#ledgerGroup").value,
      openingBalance: Math.max(0, toPaise($("#openingBalance").value)),
      openingType: $("#openingType").value,
      groupId: existingLedger?.group === $("#ledgerGroup").value ? (existingLedger.groupId || "") : "",
      active: existingLedger ? existingLedger.active !== false : true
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
    if (!confirm("Load sample data? This replaces current companies, projects, users, ledgers and vouchers.")) return;
    state = sampleState();
    save(); render();
    toast("Sample data loaded.");
  };
  // V2: sample data is demo-only — hidden unless ?demo=1 or UI pref nexora-demo=1
  if (new URLSearchParams(location.search).get("demo") === "1" || localStorage.getItem("nexora-demo") === "1") {
    document.querySelectorAll("[data-demo-only]").forEach((el) => { el.hidden = false; });
  }
  $("#sampleBtn").addEventListener("click", loadSample);
  $("#sampleBtn2").addEventListener("click", loadSample);

  $("#resetBtn").addEventListener("click", () => {
    if (!confirm("Reset all data? Masters and ledgers return to defaults and all vouchers are removed.")) return;
    state = emptyState();
    save(); render();
    toast("All data reset.");
  });

  $("#backupBtn").addEventListener("click", () => {
    download(`nexora-backup-${todayISO()}.json`,
      JSON.stringify({ app: "Nexora", exportedAt: new Date().toISOString(), ...state }, null, 2),
      "application/json");
    toast("JSON backup downloaded.");
  });

  $("#restoreInput").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    file.text().then((text) => {
      const parsed = JSON.parse(text);
      const errors = validateImport(parsed);
      if (errors.length) {
        toast(`Restore rejected (${errors.length} errors): ${errors.slice(0, 3).join(" ")}`);
        console.error("Nexora restore validation errors:", errors);
        return;
      }
      const restored = sanitizeState(parsed);
      if (!restored) { toast("That file is not a valid Nexora backup."); return; }
      if (!confirm("Restore this backup? It replaces current companies, projects, users, ledgers and vouchers.")) return;
      state = restored;
      save(); render();
      toast("Backup restored.");
    }).catch(() => toast("Could not read that backup file."));
  });

  /* Theme is a UI preference only (never books data). */
  try {
    const savedTheme = localStorage.getItem("nexora-theme");
    if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  } catch { /* storage blocked */ }
  $("#themeToggleBtn")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("nexora-theme", next); } catch { /* storage blocked */ }
  });
  $("#topSearchBtn")?.addEventListener("click", () => {
    window.location.hash = "#vouchers";
    setTimeout(() => $("#searchInput")?.focus(), 60);
  });
  window.addEventListener("hashchange", viewFromHash);
  viewFromHash();

  save();
  render();
}


/* ================= Accounts posting engine =================
   Shared by manual vouchers and Finance: central postJournal, period
   lock, control-ledger guard, reversal, balance sheet / verify.
   Purchase (P2P) itself is server-only (see renderServerP2P); the only
   local trace is read-only legacy arrays kept for the migration wizard. */
function withStateDefaults(st) {
  if (!Array.isArray(st.auditTrail)) st.auditTrail = [];
  if (!st.periodLock || typeof st.periodLock !== "object") st.periodLock = { lockedUpto: "" };
  ensureFinanceDefaults(st);
  return st;
}
function sanitizeExtras(raw, base) {
  const st = withStateDefaults(base);
  /* Read-only: keep pre-existing legacy P2P arrays untouched for the
     Legacy Migration wizard; never seed or mutate them. */
  LEGACY_P2P_KEYS.forEach((key) => {
    if (Array.isArray(raw[key])) st[key] = raw[key].filter((d) => d && typeof d === "object");
  });
  if (Array.isArray(raw.auditTrail)) {
    st.auditTrail = raw.auditTrail.filter((d) => d && typeof d === "object");
  }
  FINANCE_COLLECTIONS.forEach((key) => {
    if (Array.isArray(raw[key]) && raw[key].length) {
      st[key] = raw[key].filter((d) => d && typeof d === "object");
    }
  });
  ensureFinanceDefaults(st);
  if (raw.periodLock && /^\d{4}-\d{2}-\d{2}$/.test(raw.periodLock.lockedUpto || "")) {
    st.periodLock = { lockedUpto: raw.periodLock.lockedUpto };
  }
  return st;
}
function audit(st, action, docType, docId, detail) {
  if (!Array.isArray(st.auditTrail)) st.auditTrail = [];
  st.auditTrail.push({ at: new Date().toISOString(), by: "Admin", action, docType, docId, detail: detail || "" });
}
function nextDocNumber(st, prefix, collection) {
  let max = 0;
  (st[collection] || []).forEach((d) => {
    const m = new RegExp("^" + prefix + "-(\\d+)$").exec(d.number || "");
    if (m) max = Math.max(max, Number(m[1]));
  });
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}
function checkPeriodLock(st, date, companyId) {
  if (st.periodLock && st.periodLock.lockedUpto && date <= st.periodLock.lockedUpto) {
    throw new Error(`Period is locked up to ${st.periodLock.lockedUpto}; posting dated ${date} is blocked.`);
  }
  const period = (st.accountingPeriods || []).find((pr) =>
    (!companyId || pr.companyId === companyId) && date >= pr.startDate && date <= pr.endDate);
  if (period && period.status !== "Open") {
    throw new Error(`Accounting period ${period.label} is ${period.status}; posting dated ${date} is blocked.`);
  }
}
/* Central posting engine: the ONE service every module posts through.
   Validates everything before mutating state (atomic), Dr = Cr > 0,
   period open / not locked, ledgers exist and are active. Posted
   journals are immutable; correction is via reversal / debit note. */
function postJournal(st, doc) {
  const date = doc.date || todayISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Posting date is invalid.");
  const companyId = doc.companyId || st.companies[0]?.id || "";
  checkPeriodLock(st, date, companyId);
  const rawLines = doc.lines || [];
  const lines = rawLines.filter((l) => l && l.ledgerId && (round2(l.debit) > 0 || round2(l.credit) > 0))
    .map((l) => ({ ledgerId: l.ledgerId, debit: round2(l.debit), credit: round2(l.credit) }));
  if (lines.length !== rawLines.filter((l) => l && (round2(l.debit) > 0 || round2(l.credit) > 0)).length) {
    throw new Error("Journal line is missing a ledger.");
  }
  const isManual = doc.manual === true || doc.sourceType === "Manual" || doc.docType === "Manual";
  lines.forEach((l) => {
    const ledger = st.ledgers.find((x) => x.id === l.ledgerId);
    if (!ledger) throw new Error("Journal line ledger does not exist.");
    if (ledger.active === false || ledger.deleted) throw new Error(`Ledger "${ledger.name}" is inactive; posting blocked.`);
    if (l.debit > 0 && l.credit > 0) throw new Error("A journal line cannot be both debit and credit.");
    if (l.debit < 0 || l.credit < 0) throw new Error("Journal line amount cannot be negative.");
    if (isManual && isControlLedger(ledger)) {
      throw new Error(`"${ledger.name}" is a control ledger; manual journal posting is blocked. Post through the module (Purchase/Finance).`);
    }
  });
  let totalDr = round2(lines.reduce((sum, l) => sum + l.debit, 0));
  let totalCr = round2(lines.reduce((sum, l) => sum + l.credit, 0));
  if (!lines.length || totalDr <= 0) throw new Error("Journal has no posting lines.");
  if (totalDr !== totalCr) {
    const diff = totalCr - totalDr; /* paise */
    if (Math.abs(diff) > 100) {
      throw new Error(`Journal not balanced: Dr ${money(totalDr)} vs Cr ${money(totalCr)}.`);
    }
    /* F-03 rounding policy: residual <= Rs 1 to Rounding Difference. */
    const rd = financeLedger(st, "Rounding Difference");
    lines.push(diff > 0 ? { ledgerId: rd.id, debit: diff, credit: 0 }
                        : { ledgerId: rd.id, debit: 0, credit: -diff });
    totalDr = round2(lines.reduce((sum, l) => sum + l.debit, 0));
    totalCr = round2(lines.reduce((sum, l) => sum + l.credit, 0));
  }
  const firstDr = lines.find((l) => l.debit > 0), firstCr = lines.find((l) => l.credit > 0);
  const docType = doc.sourceType || doc.docType || "Journal";
  const docId = doc.sourceId || doc.docId || "";
  const voucher = {
    id: uid(), date, number: doc.number || nextDocNumber(st, VOUCHER_PREFIX[doc.type] || "JV", "vouchers"),
    type: doc.type || "Journal",
    debitLedgerId: firstDr.ledgerId, creditLedgerId: firstCr.ledgerId,
    amount: totalDr, gstRate: 0, tdsRate: 0, narration: doc.narration || "",
    companyId, projectId: doc.projectId || "",
    lines, source: { docType, docId }, immutable: true, status: "Posted",
    reversalOf: doc.reversalOf || "", reversedBy: ""
  };
  st.vouchers.push(voucher);
  audit(st, "Post", docType, docId || voucher.id, voucher.number);
  return voucher.id;
}
/* F-06: manual voucher form validation (control ledgers blocked). */
function validateManualVoucher(st, debitLedgerId, creditLedgerId) {
  [debitLedgerId, creditLedgerId].forEach((id) => {
    const ledger = st.ledgers.find((l) => l.id === id);
    if (ledger && isControlLedger(ledger)) {
      throw new Error(`"${ledger.name}" is a control ledger; manual journal posting is blocked. Post through the module (Purchase/Finance).`);
    }
  });
}
/* F-02: posted vouchers are immutable. Correction only by linked
   reversal voucher (REV- gapless series) + a fresh voucher. */
function reverseVoucher(st, voucherId, date) {
  const original = st.vouchers.find((v) => v.id === voucherId);
  if (!original) throw new Error("Voucher not found.");
  if (original.status === "Reversed" || original.reversedBy) {
    throw new Error(`Voucher ${original.number} is already reversed.`);
  }
  if (original.type === "Reversal" || original.reversalOf) {
    throw new Error("A reversal voucher cannot be reversed; create a fresh voucher instead.");
  }
  const reversalDate = date || todayISO();
  checkPeriodLock(st, reversalDate, original.companyId);
  const entries = entriesFor(st, original);
  if (!entries.length) throw new Error("Voucher has no entries to reverse.");
  const number = nextDocNumber(st, "REV", "vouchers");
  const id = postJournal(st, { date: reversalDate, number, type: "Reversal",
    docType: "Reversal", docId: original.id, reversalOf: original.id,
    companyId: original.companyId, projectId: original.projectId,
    narration: `Reversal of ${original.number}`,
    lines: entries.map((e) => ({ ledgerId: e.ledgerId, debit: e.credit, credit: e.debit })) });
  original.status = "Reversed";
  original.reversedBy = id;
  audit(st, "Reverse", "Voucher", original.id, `${original.number} -> ${number}`);
  return st.vouchers.find((v) => v.id === id);
}
function softDeleteMaster(st, collection, id) {
  const doc = (st[collection] || []).find((d) => d.id === id);
  if (!doc) throw new Error("Master not found.");
  doc.deleted = true;
  if ("status" in doc) doc.status = "Inactive";
  if ("active" in doc) doc.active = collection === "users" ? "No" : false;
  audit(st, "SoftDelete", collection, id, doc.name || doc.login || "");
  return doc;
}
/* Read-only lookup into preserved legacy vendors (Finance TDS summaries). */
function vendorByIdIn(st, id) { return (st.vendors || []).find((v) => v.id === id); }

function balanceSheet(st, vouchers, includeOpening) {
  const list = vouchers || st.vouchers;
  const balances = new Map(st.ledgers.map((l) => [l.id, 0]));
  if (includeOpening) st.ledgers.forEach((l) =>
    balances.set(l.id, l.openingType === "Dr" ? l.openingBalance : -l.openingBalance));
  list.forEach((v) => entriesFor(st, v).forEach((e) => {
    if (balances.has(e.ledgerId)) balances.set(e.ledgerId, balances.get(e.ledgerId) + e.debit - e.credit);
  }));
  const movements = new Map(st.ledgers.map((l) => [l.id, 0]));
  list.forEach((v) => entriesFor(st, v).forEach((e) => {
    if (movements.has(e.ledgerId)) movements.set(e.ledgerId, movements.get(e.ledgerId) + e.debit - e.credit);
  }));
  const assets = [], liabilities = [];
  let income = 0, expenses = 0;
  st.ledgers.forEach((l) => {
    const root = rootOfLedger(st, l);
    if (root === "Income") income += -movements.get(l.id);
    if (root === "Expenses") expenses += movements.get(l.id);
    if (root !== "Assets" && root !== "Liabilities" && root !== "Equity") return;
    const bal = round2(balances.get(l.id));
    if (!bal) return;
    /* Contra accounts (e.g. Accumulated Depreciation, Cr in Assets) net
       against their side as a negative row. */
    if (root === "Assets") assets.push({ name: l.name, group: l.group, amount: bal });
    else liabilities.push({ name: l.name, group: l.group, amount: -bal });
  });
  const retained = round2(income - expenses);
  const totalAssets = round2(assets.reduce((sum, r) => sum + r.amount, 0));
  const totalLiabilities = round2(liabilities.reduce((sum, r) => sum + r.amount, 0));
  return { assets, liabilities, retained, income: round2(income), expenses: round2(expenses),
    totalAssets, totalLiabilities,
    totalLiabEquity: round2(totalLiabilities + retained),
    balanced: round2(totalAssets - totalLiabilities - retained) === 0 };
}
function verifyBooks(st) {
  const journalErrors = [];
  st.vouchers.forEach((v) => {
    if (Array.isArray(v.lines) && v.lines.length) {
      const dr = round2(v.lines.reduce((s, l) => s + l.debit, 0));
      const cr = round2(v.lines.reduce((s, l) => s + l.credit, 0));
      if (dr !== cr) journalErrors.push(v.number);
    }
  });
  const bs = balanceSheet(st, st.vouchers, true);
  return { journalErrors, balanceSheet: bs };
}
/* ================= Finance & Accounting module =================
   Central GL: COA (5 roots), FY/periods, bank reconciliation, GST/TDS,
   fixed assets & depreciation, accruals, year-end closing, and reports
   (TB / P&L / BS / Cash Flow / Day Book / Group Summary) that all read
   the same voucher engine Purchase posts into. INR only; FY April-March. */

function financeLedger(st, name) {
  ensureFinanceLedgers(st);
  return st.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase()) ||
    st.ledgers.find((l) => FINANCE_COA.some(([n, , , aliases]) =>
      n.toLowerCase() === name.toLowerCase() &&
      aliases.some((a) => a.toLowerCase() === l.name.toLowerCase())));
}
function ensureFinanceLedgers(st) {
  /* Tax-credit ledgers are assets even if created under Duties & Taxes. */
  st.ledgers.forEach((l) => {
    if (["Input GST", "Input CGST", "Input SGST", "Input IGST", "TDS Receivable"]
      .includes(l.name) && l.group === "Duties & Taxes") l.group = "Current Assets";
  });
  FINANCE_COA.forEach(([name, group, openingType, aliases]) => {
    const exists = st.ledgers.some((l) => l.name.toLowerCase() === name.toLowerCase() ||
      aliases.some((a) => a.toLowerCase() === l.name.toLowerCase()));
    if (!exists) {
      st.ledgers.push({ id: "ledger-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name, group, openingBalance: 0, openingType, active: true });
    }
  });
}
function ensureAccountGroups(st) {
  if (!Array.isArray(st.accountGroups)) st.accountGroups = [];
  ["Assets", "Liabilities", "Equity", "Income", "Expenses"].forEach((root) => {
    if (!st.accountGroups.some((g) => g.name === root && !g.parentId)) {
      st.accountGroups.push({ id: "group-root-" + root.toLowerCase(), name: root, parentId: "", root });
    }
  });
  GROUPS.forEach((group) => {
    if (!st.accountGroups.some((g) => g.name === group && g.parentId)) {
      const root = GROUP_ROOT[group] || "Assets";
      st.accountGroups.push({ id: "group-" + group.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name: group, parentId: "group-root-" + root.toLowerCase(), root });
    }
  });
}
function rootOfGroup(group) { return GROUP_ROOT[group] || "Assets"; }
function rootOfLedger(st, ledger) {
  if (ledger.groupId && Array.isArray(st.accountGroups)) {
    let group = st.accountGroups.find((g) => g.id === ledger.groupId);
    while (group && group.parentId) group = st.accountGroups.find((g) => g.id === group.parentId);
    if (group) return group.name;
  }
  return rootOfGroup(ledger.group);
}
function fyStartYear(dateISO) {
  const d = new Date((dateISO || todayISO()) + "T00:00:00");
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
}
function createFinancialYear(st, data) {
  const companyId = data.companyId || st.companies[0]?.id;
  const startYear = Math.floor(Number(data.startYear) || fyStartYear(data.date));
  const label = `${startYear}-${String(startYear + 1).slice(2)}`;
  if (st.financialYears.some((fy) => fy.companyId === companyId && fy.label === label)) {
    throw new Error(`Financial year ${label} already exists for this company.`);
  }
  const fy = { id: uid(), companyId, label,
    startDate: `${startYear}-04-01`, endDate: `${startYear + 1}-03-31`, status: "Open" };
  st.financialYears.push(fy);
  const monthNames = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
  for (let i = 0; i < 12; i++) {
    const month = (3 + i) % 12, year = startYear + Math.floor((3 + i) / 12);
    const lastDay = new Date(year, month + 1, 0).getDate();
    const mm = String(month + 1).padStart(2, "0");
    st.accountingPeriods.push({ id: uid(), fyId: fy.id, companyId,
      label: `${monthNames[i]} ${year}`, startDate: `${year}-${mm}-01`,
      endDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`, status: "Open" });
  }
  audit(st, "Create", "FinancialYear", fy.id, label);
  return fy;
}
function ensureFinanceDefaults(st) {
  FINANCE_COLLECTIONS.forEach((key) => { if (!Array.isArray(st[key])) st[key] = []; });
  ensureFinanceLedgers(st);
  ensureAccountGroups(st);
  st.ledgers.forEach((l) => {
    if (l.active == null) l.active = true;
    if (!l.groupId) {
      const group = st.accountGroups.find((g) => g.name === l.group && g.parentId);
      if (group) l.groupId = group.id;
    }
  });
  (st.companies || []).forEach((company) => {
    if (!st.financialYears.some((fy) => fy.companyId === company.id)) {
      try { createFinancialYear(st, { companyId: company.id }); } catch { /* already exists */ }
    }
  });
  if (!st.bankAccounts.length) {
    const bank = st.ledgers.find((l) => l.name === "Bank Account");
    if (bank) st.bankAccounts.push({ id: uid(), name: "Bank Account", bankName: "",
      accountNo: "", ifsc: "", ledgerId: bank.id, companyId: st.companies[0]?.id || "", status: "Active" });
  }
  return st;
}
function setPeriodStatus(st, periodId, status) {
  const period = st.accountingPeriods.find((pr) => pr.id === periodId);
  if (!period) throw new Error("Accounting period not found.");
  if (!["Open", "Closed", "Locked"].includes(status)) throw new Error("Invalid period status.");
  period.status = status;
  audit(st, "Period" + status, "AccountingPeriod", period.id, period.label);
  return period;
}
function openingBalanceCheck(st) {
  let debit = 0, credit = 0;
  st.ledgers.forEach((l) => {
    if (l.openingType === "Dr") debit += l.openingBalance || 0;
    else credit += l.openingBalance || 0;
  });
  debit = round2(debit); credit = round2(credit);
  return { debit, credit, diff: round2(debit - credit), balanced: round2(debit - credit) === 0 };
}
function createAccountGroup(st, data) {
  const name = str(data.name);
  if (!name) throw new Error("Group name is required.");
  const parent = st.accountGroups.find((g) => g.id === data.parentId) ||
    st.accountGroups.find((g) => g.name === (data.root || "Assets") && !g.parentId);
  if (!parent) throw new Error("Select a parent group.");
  if (st.accountGroups.some((g) => g.name.toLowerCase() === name.toLowerCase() && g.parentId === parent.id)) {
    throw new Error("A group with this name already exists under the parent.");
  }
  let rootGroup = parent;
  while (rootGroup.parentId) rootGroup = st.accountGroups.find((g) => g.id === rootGroup.parentId);
  const group = { id: uid(), name, parentId: parent.id, root: rootGroup.name };
  st.accountGroups.push(group);
  audit(st, "Create", "AccountGroup", group.id, name);
  return group;
}

/* Entries of a voucher resolved against a specific state (tax ledgers too). */
function entriesFor(st, v) {
  if (Array.isArray(v.lines) && v.lines.length) {
    return v.lines.filter((l) => l.ledgerId && (l.debit > 0 || l.credit > 0))
      .map((l) => ({ ledgerId: l.ledgerId, debit: round2(l.debit), credit: round2(l.credit) }));
  }
  const gst = gstOf(v), tds = tdsOf(v), net = netOf(v);
  const byName = (name) => st.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase())?.id;
  const entries = [];
  const add = (ledgerId, debit, credit) => {
    if (ledgerId && (debit > 0 || credit > 0)) entries.push({ ledgerId, debit: round2(debit), credit: round2(credit) });
  };
  if (v.type === "Receipt") {
    add(v.debitLedgerId, net, 0);
    if (tds) add(byName("TDS Receivable"), tds, 0);
    add(v.creditLedgerId, 0, v.amount);
    if (gst) add(byName("GST Payable"), 0, gst);
  } else if (v.type === "Payment") {
    add(v.debitLedgerId, v.amount, 0);
    if (gst) add(byName("Input GST"), gst, 0);
    if (tds) add(byName("TDS Payable"), 0, tds);
    add(v.creditLedgerId, 0, net);
  } else {
    add(v.debitLedgerId, v.amount, 0);
    add(v.creditLedgerId, 0, v.amount);
  }
  return entries;
}
function filteredVouchers(st, opts) {
  const o = opts || {};
  return st.vouchers.filter((v) =>
    (!o.companyId || v.companyId === o.companyId) &&
    (!o.projectId || v.projectId === o.projectId) &&
    (!o.from || v.date >= o.from) && (!o.to || v.date <= o.to));
}
function movementMap(st, vouchers) {
  const map = new Map(st.ledgers.map((l) => [l.id, { debit: 0, credit: 0 }]));
  vouchers.forEach((v) => entriesFor(st, v).forEach((e) => {
    const row = map.get(e.ledgerId);
    if (row) { row.debit = round2(row.debit + e.debit); row.credit = round2(row.credit + e.credit); }
  }));
  return map;
}
function signedOpening(ledger) {
  return ledger.openingType === "Dr" ? (ledger.openingBalance || 0) : -(ledger.openingBalance || 0);
}

/* ---------- reports data ---------- */
function trialBalanceRows(st, opts) {
  const o = opts || {};
  const unfiltered = !o.companyId && !o.projectId;
  const before = o.from ? filteredVouchers(st, { ...o, from: "", to: prevDay(o.from) }) : [];
  const period = filteredVouchers(st, o);
  const beforeMap = movementMap(st, before);
  const periodMap = movementMap(st, period);
  const rows = st.ledgers.map((l) => {
    const opening = round2((unfiltered && o.includeOpening !== false ? signedOpening(l) : 0) +
      beforeMap.get(l.id).debit - beforeMap.get(l.id).credit);
    const debit = periodMap.get(l.id).debit, credit = periodMap.get(l.id).credit;
    const closing = round2(opening + debit - credit);
    return { ledgerId: l.id, name: l.name, group: l.group, root: rootOfLedger(st, l),
      opening, debit, credit, closing };
  }).filter((r) => r.opening || r.debit || r.credit || r.closing);
  const totals = {
    openingDebit: round2(rows.filter((r) => r.opening > 0).reduce((s, r) => s + r.opening, 0)),
    openingCredit: round2(rows.filter((r) => r.opening < 0).reduce((s, r) => s - r.opening, 0)),
    debit: round2(rows.reduce((s, r) => s + r.debit, 0)),
    credit: round2(rows.reduce((s, r) => s + r.credit, 0)),
    closingDebit: round2(rows.filter((r) => r.closing > 0).reduce((s, r) => s + r.closing, 0)),
    closingCredit: round2(rows.filter((r) => r.closing < 0).reduce((s, r) => s - r.closing, 0))
  };
  totals.agrees = totals.closingDebit === totals.closingCredit;
  return { rows, totals };
}
function prevDay(iso) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}
function previousPeriod(opts) {
  const o = opts || {};
  if (!o.from || !o.to) return null;
  const from = new Date(o.from + "T00:00:00"), to = new Date(o.to + "T00:00:00");
  const days = Math.round((to - from) / 86400000) + 1;
  const prevTo = new Date(from); prevTo.setDate(prevTo.getDate() - 1);
  const prevFrom = new Date(prevTo); prevFrom.setDate(prevFrom.getDate() - days + 1);
  const iso = (d) => d.toISOString().slice(0, 10);
  return { ...o, from: iso(prevFrom), to: iso(prevTo) };
}
function profitLossData(st, opts) {
  const map = movementMap(st, filteredVouchers(st, opts));
  const section = (group) => {
    const rows = st.ledgers.filter((l) => l.group === group)
      .map((l) => ({ name: l.name, amount: round2(
        rootOfLedger(st, l) === "Income"
          ? map.get(l.id).credit - map.get(l.id).debit
          : map.get(l.id).debit - map.get(l.id).credit) }))
      .filter((r) => r.amount !== 0);
    return { rows, total: round2(rows.reduce((s, r) => s + r.amount, 0)) };
  };
  const directIncome = section("Direct Income"), directExpenses = section("Direct Expenses");
  const indirectIncome = section("Indirect Income"), indirectExpenses = section("Indirect Expenses");
  const grossProfit = round2(directIncome.total - directExpenses.total);
  const netProfit = round2(grossProfit + indirectIncome.total - indirectExpenses.total);
  return { directIncome, directExpenses, indirectIncome, indirectExpenses, grossProfit, netProfit,
    income: round2(directIncome.total + indirectIncome.total),
    expenses: round2(directExpenses.total + indirectExpenses.total) };
}
function balanceSheetAsOf(st, opts) {
  const o = opts || {};
  const vouchers = filteredVouchers(st, { ...o, from: "" });
  const unfiltered = !o.companyId && !o.projectId;
  return balanceSheet(st, vouchers, unfiltered);
}
function cashFlowData(st, opts) {
  const o = opts || {};
  const cashLedgers = st.ledgers.filter((l) => CASH_BANK_GROUPS.has(l.group));
  const cashIds = new Set(cashLedgers.map((l) => l.id));
  const unfiltered = !o.companyId && !o.projectId;
  const openingOf = (ledger) => {
    let bal = unfiltered ? signedOpening(ledger) : 0;
    if (o.from) filteredVouchers(st, { ...o, from: "", to: prevDay(o.from) })
      .forEach((v) => entriesFor(st, v).forEach((e) => {
        if (e.ledgerId === ledger.id) bal += e.debit - e.credit;
      }));
    return round2(bal);
  };
  const periodMap = movementMap(st, filteredVouchers(st, o));
  const changeOf = (ledger) => round2(periodMap.get(ledger.id).debit - periodMap.get(ledger.id).credit);
  const openingCash = round2(cashLedgers.reduce((s, l) => s + openingOf(l), 0));
  const closingCash = round2(openingCash + cashLedgers.reduce((s, l) => s + changeOf(l), 0));
  const pl = profitLossData(st, o);
  const depreciation = round2(st.ledgers
    .filter((l) => l.name.toLowerCase() === "depreciation expense")
    .reduce((s, l) => s + changeOf(l), 0));
  let workingCapital = 0, investing = 0, financing = 0;
  const wcRows = [], invRows = [], finRows = [];
  st.ledgers.forEach((l) => {
    if (cashIds.has(l.id)) return;
    const root = rootOfLedger(st, l);
    if (root === "Income" || root === "Expenses") return;
    const change = changeOf(l);
    if (!change) return;
    const contribution = round2(-change);
    if (l.name.toLowerCase() === "accumulated depreciation") return; /* via depreciation add-back */
    if (l.group === "Fixed Assets") { investing += contribution; invRows.push({ name: l.name, amount: contribution }); }
    else if (l.group === "Capital Account" || /loan/i.test(l.name)) {
      financing += contribution; finRows.push({ name: l.name, amount: contribution });
    } else { workingCapital += contribution; wcRows.push({ name: l.name, amount: contribution }); }
  });
  const operating = round2(pl.netProfit + depreciation + workingCapital);
  investing = round2(investing); financing = round2(financing);
  const netChange = round2(operating + investing + financing);
  return { openingCash, closingCash, netProfit: pl.netProfit, depreciation,
    workingCapital: round2(workingCapital), wcRows, operating,
    investing, invRows, financing, finRows, netChange,
    ties: round2(openingCash + netChange) === closingCash };
}
function dayBookRows(st, opts) {
  return filteredVouchers(st, opts)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number))
    .map((v) => ({ id: v.id, date: v.date, number: v.number, type: v.type,
      narration: v.narration, company: st.companies.find((c) => c.id === v.companyId)?.name || "",
      project: st.projects.find((pr) => pr.id === v.projectId)?.name || "",
      debit: round2(entriesFor(st, v).reduce((s, e) => s + e.debit, 0)),
      credit: round2(entriesFor(st, v).reduce((s, e) => s + e.credit, 0)) }));
}
function groupSummaryRows(st, opts) {
  const tb = trialBalanceRows(st, opts);
  const byGroup = {};
  tb.rows.forEach((r) => {
    if (!byGroup[r.group]) byGroup[r.group] = { group: r.group, root: r.root, opening: 0, debit: 0, credit: 0, closing: 0 };
    const g = byGroup[r.group];
    g.opening = round2(g.opening + r.opening); g.debit = round2(g.debit + r.debit);
    g.credit = round2(g.credit + r.credit); g.closing = round2(g.closing + r.closing);
  });
  return Object.values(byGroup).sort((a, b) => a.root.localeCompare(b.root) || a.group.localeCompare(b.group));
}
function ledgerStatement(st, ledgerId, opts) {
  const o = opts || {};
  const ledger = st.ledgers.find((l) => l.id === ledgerId);
  if (!ledger) throw new Error("Ledger not found.");
  const unfiltered = !o.companyId && !o.projectId;
  let balance = unfiltered ? signedOpening(ledger) : 0;
  if (o.from) filteredVouchers(st, { ...o, from: "", to: prevDay(o.from) })
    .forEach((v) => entriesFor(st, v).forEach((e) => {
      if (e.ledgerId === ledgerId) balance += e.debit - e.credit;
    }));
  balance = round2(balance);
  const opening = balance;
  const rows = [];
  filteredVouchers(st, o)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number))
    .forEach((v) => entriesFor(st, v).forEach((e) => {
      if (e.ledgerId !== ledgerId) return;
      balance = round2(balance + e.debit - e.credit);
      rows.push({ voucherId: v.id, date: v.date, number: v.number, type: v.type,
        narration: v.narration, debit: e.debit, credit: e.credit, balance });
    }));
  return { ledger, opening, rows, closing: balance };
}
const csvCell = (v) => `"${String(v == null ? "" : v).replaceAll('"', '""')}"`;
function toCsv(rows) { return rows.map((r) => r.map(csvCell).join(",")).join("\n"); }
function reportCsv(st, kind, opts) {
  const R = rupees;
  if (kind === "trial") {
    const tb = trialBalanceRows(st, opts);
    return toCsv([["Ledger", "Group", "Root", "Opening Dr", "Opening Cr", "Period Debit", "Period Credit", "Closing Dr", "Closing Cr"],
      ...tb.rows.map((r) => [r.name, r.group, r.root,
        r.opening > 0 ? R(r.opening) : 0, r.opening < 0 ? R(-r.opening) : 0, R(r.debit), R(r.credit),
        r.closing > 0 ? R(r.closing) : 0, r.closing < 0 ? R(-r.closing) : 0]),
      ["Total", "", "", R(tb.totals.openingDebit), R(tb.totals.openingCredit), R(tb.totals.debit),
        R(tb.totals.credit), R(tb.totals.closingDebit), R(tb.totals.closingCredit)]]);
  }
  if (kind === "pl") {
    const pl = profitLossData(st, opts);
    const rows = [["Section", "Ledger", "Amount"]];
    [["Direct Income", pl.directIncome], ["Direct Expenses", pl.directExpenses],
     ["Indirect Income", pl.indirectIncome], ["Indirect Expenses", pl.indirectExpenses]]
      .forEach(([label, section]) => {
        section.rows.forEach((r) => rows.push([label, r.name, R(r.amount)]));
        rows.push([label, "Total", R(section.total)]);
      });
    rows.push(["Gross Profit", "", R(pl.grossProfit)], ["Net Profit", "", R(pl.netProfit)]);
    return toCsv(rows);
  }
  if (kind === "bs") {
    const bs = balanceSheetAsOf(st, opts);
    return toCsv([["Side", "Ledger", "Group", "Amount"],
      ...bs.assets.map((r) => ["Assets", r.name, r.group, R(r.amount)]),
      ["Assets", "Total assets", "", R(bs.totalAssets)],
      ...bs.liabilities.map((r) => ["Liabilities & Equity", r.name, r.group, R(r.amount)]),
      ["Liabilities & Equity", "Retained earnings (P&L)", "", R(bs.retained)],
      ["Liabilities & Equity", "Total liabilities + retained", "", R(bs.totalLiabEquity)]]);
  }
  if (kind === "daybook") {
    return toCsv([["Date", "Voucher", "Type", "Company", "Project", "Narration", "Debit", "Credit"],
      ...dayBookRows(st, opts).map((r) => [r.date, r.number, r.type, r.company, r.project, r.narration, R(r.debit), R(r.credit)])]);
  }
  throw new Error("Unknown report export.");
}

/* ---------- bank & BRS ---------- */
function createBankAccount(st, data) {
  const ledger = st.ledgers.find((l) => l.id === data.ledgerId) ||
    financeLedger(st, "Bank Account");
  const account = { id: data.id || uid(), name: str(data.name) || ledger.name,
    bankName: str(data.bankName), accountNo: str(data.accountNo),
    ifsc: str(data.ifsc).toUpperCase(), ledgerId: ledger.id,
    companyId: data.companyId || st.companies[0]?.id || "", status: "Active" };
  const idx = st.bankAccounts.findIndex((b) => b.id === account.id);
  if (idx >= 0) st.bankAccounts[idx] = account; else st.bankAccounts.push(account);
  audit(st, idx >= 0 ? "Update" : "Create", "BankAccount", account.id, account.name);
  return account;
}
function parseBankCsv(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = [];
  lines.forEach((line, index) => {
    const cells = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (index === 0 && /date/i.test(cells[0])) return; /* header */
    let date = cells[0] || "";
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(date);
    if (dmy) date = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const description = cells[1] || "";
    let amount = 0;
    if (cells.length >= 4) amount = toPaise((Number(cells[3]) || 0) - (Number(cells[2]) || 0));
    else amount = toPaise(Number(cells[2]) || 0);
    if (amount) rows.push({ date, description, amount });
  });
  return rows;
}
function importBankStatement(st, data) {
  const account = st.bankAccounts.find((b) => b.id === data.bankAccountId);
  if (!account) throw new Error("Select a bank account.");
  const rows = parseBankCsv(data.csvText);
  if (!rows.length) throw new Error("No statement lines found. CSV format: Date,Description,Debit,Credit (or Date,Description,Amount).");
  const imported = rows.map((r) => ({ id: uid(), bankAccountId: account.id, ...r,
    status: "Unmatched", matchedVoucherId: "" }));
  st.bankStatements.push(...imported);
  audit(st, "Import", "BankStatement", account.id, `${imported.length} lines`);
  return imported;
}
function bankBookEntries(st, account) {
  const entries = [];
  st.vouchers.forEach((v) => entriesFor(st, v).forEach((e) => {
    if (e.ledgerId !== account.ledgerId) return;
    entries.push({ voucherId: v.id, number: v.number, date: v.date,
      amount: round2(e.debit - e.credit), narration: v.narration });
  }));
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}
function autoMatchBank(st, bankAccountId) {
  const account = st.bankAccounts.find((b) => b.id === bankAccountId);
  if (!account) throw new Error("Select a bank account.");
  const alreadyMatched = new Set(st.bankStatements
    .filter((l) => l.bankAccountId === bankAccountId && l.matchedVoucherId)
    .map((l) => l.matchedVoucherId + "|" + l.amount));
  const book = bankBookEntries(st, account);
  let matched = 0;
  st.bankStatements.filter((l) => l.bankAccountId === bankAccountId && l.status !== "Matched")
    .forEach((line) => {
      const candidates = book.filter((e) => e.amount === line.amount &&
        !alreadyMatched.has(e.voucherId + "|" + e.amount))
        .sort((a, b) => Math.abs(new Date(a.date) - new Date(line.date)) -
          Math.abs(new Date(b.date) - new Date(line.date)));
      const best = candidates[0];
      if (best && Math.abs(new Date(best.date) - new Date(line.date)) <= 7 * 86400000) {
        line.status = "Matched"; line.matchedVoucherId = best.voucherId;
        alreadyMatched.add(best.voucherId + "|" + best.amount);
        matched++;
        st.bankReconciliations.push({ id: uid(), bankAccountId, statementLineId: line.id,
          voucherId: best.voucherId, matchedAt: new Date().toISOString(), method: "Auto" });
      }
    });
  audit(st, "AutoMatch", "BankReconciliation", bankAccountId, `${matched} matched`);
  return matched;
}
function manualMatchBank(st, statementLineId, voucherId) {
  const line = st.bankStatements.find((l) => l.id === statementLineId);
  if (!line) throw new Error("Statement line not found.");
  if (!voucherId) {
    line.status = "Unmatched"; line.matchedVoucherId = "";
    st.bankReconciliations = st.bankReconciliations.filter((r) => r.statementLineId !== statementLineId);
    return line;
  }
  line.status = "Matched"; line.matchedVoucherId = voucherId;
  st.bankReconciliations.push({ id: uid(), bankAccountId: line.bankAccountId,
    statementLineId, voucherId, matchedAt: new Date().toISOString(), method: "Manual" });
  audit(st, "ManualMatch", "BankReconciliation", line.bankAccountId, line.description);
  return line;
}
function brsSummary(st, bankAccountId) {
  const account = st.bankAccounts.find((b) => b.id === bankAccountId);
  if (!account) throw new Error("Select a bank account.");
  const ledger = st.ledgers.find((l) => l.id === account.ledgerId);
  const bookBalance = round2(signedOpening(ledger) +
    bankBookEntries(st, account).reduce((s, e) => s + e.amount, 0));
  const lines = st.bankStatements.filter((l) => l.bankAccountId === bankAccountId);
  const statementBalance = round2(lines.reduce((s, l) => s + l.amount, 0));
  const unmatchedLines = lines.filter((l) => l.status !== "Matched");
  const matchedVoucherIds = new Set(lines.filter((l) => l.matchedVoucherId).map((l) => l.matchedVoucherId));
  const unmatchedBook = bankBookEntries(st, account).filter((e) => !matchedVoucherIds.has(e.voucherId));
  return { bookBalance, statementBalance,
    difference: round2(bookBalance - statementBalance),
    unmatchedStatementCount: unmatchedLines.length,
    unmatchedStatementAmount: round2(unmatchedLines.reduce((s, l) => s + l.amount, 0)),
    unmatchedBookCount: unmatchedBook.length,
    unmatchedBookAmount: round2(unmatchedBook.reduce((s, e) => s + e.amount, 0)),
    matchedCount: lines.length - unmatchedLines.length };
}

/* ---------- GST / TDS ---------- */
function ledgerMovementByName(st, name, opts) {
  const ledger = st.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (!ledger) return 0;
  const map = movementMap(st, filteredVouchers(st, opts));
  const row = map.get(ledger.id);
  return round2(row.debit - row.credit);
}
function gstFinanceSummary(st, opts) {
  const input = {
    cgst: ledgerMovementByName(st, "Input CGST", opts),
    sgst: ledgerMovementByName(st, "Input SGST", opts),
    igst: ledgerMovementByName(st, "Input IGST", opts),
    legacy: ledgerMovementByName(st, "Input GST", opts)
  };
  const output = {
    cgst: round2(-ledgerMovementByName(st, "Output CGST", opts)),
    sgst: round2(-ledgerMovementByName(st, "Output SGST", opts)),
    igst: round2(-ledgerMovementByName(st, "Output IGST", opts)),
    legacy: round2(-ledgerMovementByName(st, "GST Payable", opts))
  };
  const totalInput = round2(input.cgst + input.sgst + input.igst + input.legacy);
  const totalOutput = round2(output.cgst + output.sgst + output.igst + output.legacy);
  return { input, output, totalInput, totalOutput, netPayable: round2(totalOutput - totalInput) };
}
function gstSetOff(st, data) {
  const date = data.date || todayISO();
  const summary = gstFinanceSummary(st, { companyId: data.companyId, projectId: data.projectId, to: date });
  const pairs = [["Output CGST", "Input CGST", summary.output.cgst, summary.input.cgst],
    ["Output SGST", "Input SGST", summary.output.sgst, summary.input.sgst],
    ["Output IGST", "Input IGST", summary.output.igst, summary.input.igst],
    ["GST Payable", "Input GST", summary.output.legacy, summary.input.legacy]];
  const lines = [];
  let setOffTotal = 0;
  pairs.forEach(([outName, inName, outAmt, inAmt]) => {
    const amount = round2(Math.min(Math.max(outAmt, 0), Math.max(inAmt, 0)));
    if (amount > 0) {
      lines.push({ ledgerId: financeLedger(st, outName).id, debit: amount, credit: 0 });
      lines.push({ ledgerId: financeLedger(st, inName).id, debit: 0, credit: amount });
      setOffTotal = round2(setOffTotal + amount);
    }
  });
  if (!lines.length) throw new Error("Nothing to set off: input credit or output liability is zero.");
  const challan = { id: uid(), type: "GST Set-off", date, amount: setOffTotal,
    challanNo: str(data.challanNo), section: "", companyId: data.companyId || st.companies[0]?.id,
    projectId: data.projectId || "", journalRef: "" };
  challan.journalRef = postJournal(st, { date, number: nextDocNumber(st, "GST", "taxChallans"),
    sourceType: "GSTSetOff", sourceId: challan.id, companyId: challan.companyId,
    projectId: challan.projectId, narration: "GST input credit set-off against output liability", lines });
  st.taxChallans.push(challan);
  audit(st, "SetOff", "GST", challan.id, money(setOffTotal));
  return challan;
}
function gstr1Rows(st, opts) {
  return filteredVouchers(st, opts).filter((v) => v.type === "Receipt" && gstOf(v) > 0)
    .map((v) => ({ date: v.date, number: v.number,
      party: st.ledgers.find((l) => l.id === v.creditLedgerId)?.name || "",
      taxable: v.amount, gstRate: v.gstRate, gst: gstOf(v), total: round2(v.amount + gstOf(v)) }));
}
function gstr3bSummary(st, opts) {
  const gst = gstFinanceSummary(st, opts);
  return { outwardTaxable: round2(gstr1Rows(st, opts).reduce((s, r) => s + r.taxable, 0)),
    outputGst: gst.totalOutput, inputGst: gst.totalInput, netPayable: gst.netPayable,
    cgst: gst, note: "Summary of entered data only; not a filed return." };
}
function tdsFinanceSummary(st, opts) {
  const bySection = {};
  (st.vendorInvoices || []).filter((inv) => inv.status !== "Reversed" && inv.tdsAmount > 0)
    .filter((inv) => (!opts?.companyId || inv.companyId === opts.companyId) &&
      (!opts?.from || inv.billDate >= opts.from) && (!opts?.to || inv.billDate <= opts.to))
    .forEach((inv) => {
      const vendor = vendorByIdIn(st, inv.vendorId);
      const section = vendor?.tdsSection || "Unspecified";
      if (!bySection[section]) bySection[section] = { section, taxable: 0, tds: 0, count: 0 };
      bySection[section].taxable = round2(bySection[section].taxable + inv.taxable);
      bySection[section].tds = round2(bySection[section].tds + inv.tdsAmount);
      bySection[section].count++;
    });
  filteredVouchers(st, opts).filter((v) => v.type === "Payment" && tdsOf(v) > 0).forEach((v) => {
    const section = "Unspecified (voucher)";
    if (!bySection[section]) bySection[section] = { section, taxable: 0, tds: 0, count: 0 };
    bySection[section].taxable = round2(bySection[section].taxable + v.amount);
    bySection[section].tds = round2(bySection[section].tds + tdsOf(v));
    bySection[section].count++;
  });
  return { sections: Object.values(bySection),
    payableBalance: round2(-ledgerMovementByName(st, "TDS Payable", opts)),
    receivable: round2(ledgerMovementByName(st, "TDS Receivable", opts)) };
}
function payTaxChallan(st, data) {
  const date = data.date || todayISO();
  const amount = round2(data.amount);
  if (amount <= 0) throw new Error("Enter a challan amount greater than zero.");
  const bankLedgerId = data.bankLedgerId || financeLedger(st, "Bank Account").id;
  if (!st.ledgers.some((l) => l.id === bankLedgerId)) throw new Error("Select a bank/cash ledger.");
  const type = data.type === "GST" ? "GST Challan" : "TDS Challan";
  const debitLedger = type === "GST Challan" ? financeLedger(st, "GST Payable")
    : financeLedger(st, "TDS Payable");
  const challan = { id: uid(), type, date, amount, challanNo: str(data.challanNo),
    section: str(data.section), bankLedgerId,
    companyId: data.companyId || st.companies[0]?.id, projectId: data.projectId || "", journalRef: "" };
  challan.journalRef = postJournal(st, { date,
    number: nextDocNumber(st, type === "GST Challan" ? "GST" : "TDS", "taxChallans"),
    sourceType: type, sourceId: challan.id, companyId: challan.companyId,
    projectId: challan.projectId,
    narration: `${type} payment ${challan.challanNo || ""} ${challan.section || ""}`.trim(),
    lines: [{ ledgerId: debitLedger.id, debit: amount, credit: 0 },
            { ledgerId: bankLedgerId, debit: 0, credit: amount }] });
  st.taxChallans.push(challan);
  audit(st, "Challan", type, challan.id, challan.challanNo || money(amount));
  return challan;
}
function form26qRows(st, opts) {
  return (st.vendorInvoices || []).filter((inv) => inv.status !== "Reversed" && inv.tdsAmount > 0)
    .filter((inv) => (!opts?.companyId || inv.companyId === opts.companyId) &&
      (!opts?.from || inv.billDate >= opts.from) && (!opts?.to || inv.billDate <= opts.to))
    .map((inv) => {
      const vendor = vendorByIdIn(st, inv.vendorId);
      return { date: inv.billDate, vendor: vendor?.name || "", pan: vendor?.pan || "",
        section: vendor?.tdsSection || "", taxable: inv.taxable,
        rate: vendor?.tdsRate || 0, tds: inv.tdsAmount, invoice: inv.number };
    });
}

/* ---------- fixed assets & depreciation ---------- */
function createFixedAsset(st, data) {
  if (!str(data.name)) throw new Error("Asset name is required.");
  const cost = round2(data.cost);
  if (cost <= 0) throw new Error("Asset cost must be greater than zero.");
  const asset = { id: data.id || uid(), code: str(data.code) || ("FA-" + String(st.fixedAssets.length + 1).padStart(3, "0")),
    name: str(data.name), category: str(data.category) || "Plant & Machinery",
    purchaseDate: data.purchaseDate || todayISO(), cost,
    salvageValue: Math.max(0, round2(data.salvageValue)),
    method: data.method === "WDV" ? "WDV" : "SLM",
    rate: Math.max(0, Number(data.rate) || 0),
    lifeYears: Math.max(0, Number(data.lifeYears) || 0),
    accumulatedDepreciation: Math.max(0, round2(data.accumulatedDepreciation)),
    lastDepreciationDate: data.lastDepreciationDate || "",
    glLedgerId: data.glLedgerId || financeLedger(st, "Plant & Machinery").id,
    companyId: data.companyId || st.companies[0]?.id || "", projectId: data.projectId || "",
    status: data.status === "Disposed" ? "Disposed" : "Active" };
  const idx = st.fixedAssets.findIndex((a) => a.id === asset.id);
  if (idx >= 0) st.fixedAssets[idx] = asset; else st.fixedAssets.push(asset);
  audit(st, idx >= 0 ? "Update" : "Create", "FixedAsset", asset.id, asset.name);
  return asset;
}
function assetNbv(asset) { return round2(asset.cost - (asset.accumulatedDepreciation || 0)); }
function depreciationAmount(asset, months) {
  const nbv = assetNbv(asset);
  const depreciable = Math.max(0, round2(nbv - (asset.salvageValue || 0)));
  if (!depreciable || months <= 0) return 0;
  let amount;
  if (asset.method === "WDV") amount = nbv * (asset.rate || 0) / 100 * months / 12;
  else {
    const life = asset.lifeYears > 0 ? asset.lifeYears : (asset.rate > 0 ? 100 / asset.rate : 0);
    if (!life) return 0;
    amount = (asset.cost - (asset.salvageValue || 0)) / life * months / 12;
  }
  return round2(Math.min(amount, depreciable));
}
function runDepreciation(st, data) {
  const date = data.date || todayISO();
  const months = Math.max(1, Math.floor(Number(data.months) || 1));
  const assets = st.fixedAssets.filter((a) => a.status !== "Disposed" &&
    (!data.companyId || a.companyId === data.companyId) && a.purchaseDate <= date);
  const lines = [];
  let total = 0;
  const details = [];
  assets.forEach((asset) => {
    const amount = depreciationAmount(asset, months);
    if (amount > 0) { details.push({ asset, amount }); total = round2(total + amount); }
  });
  if (!total) throw new Error("No depreciation due for the selected period/assets.");
  lines.push({ ledgerId: financeLedger(st, "Depreciation Expense").id, debit: total, credit: 0 });
  lines.push({ ledgerId: financeLedger(st, "Accumulated Depreciation").id, debit: 0, credit: total });
  const journalRef = postJournal(st, { date, type: "Depreciation",
    number: nextDocNumber(st, "DEP", "vouchers"), sourceType: "Depreciation", sourceId: "",
    companyId: data.companyId || st.companies[0]?.id, projectId: data.projectId || "",
    narration: `Depreciation for ${months} month(s) on ${details.length} asset(s)`, lines });
  details.forEach(({ asset, amount }) => {
    asset.accumulatedDepreciation = round2((asset.accumulatedDepreciation || 0) + amount);
    asset.lastDepreciationDate = date;
  });
  audit(st, "DepreciationRun", "FixedAsset", "", `${money(total)} · ${details.length} assets`);
  return { journalRef, total, details: details.map((d) => ({ name: d.asset.name, amount: d.amount })) };
}

/* ---------- accruals / prepaid / provisions ---------- */
function createAccrual(st, data) {
  const date = data.date || todayISO();
  const amount = round2(data.amount);
  if (amount <= 0) throw new Error("Enter an amount greater than zero.");
  const type = ["Prepaid", "Provision", "Accrual"].includes(data.type) ? data.type : "Provision";
  const expenseLedgerId = data.expenseLedgerId || financeLedger(st, "Admin Expenses").id;
  const bankLedgerId = data.bankLedgerId || financeLedger(st, "Bank Account").id;
  const accrual = { id: uid(), number: nextDocNumber(st, "ACC", "accruals"), type, date, amount,
    narration: str(data.narration) || type, expenseLedgerId, bankLedgerId,
    reversalDate: data.reversalDate || "", status: "Open",
    companyId: data.companyId || st.companies[0]?.id, projectId: data.projectId || "", journalRef: "" };
  const lines = type === "Prepaid"
    ? [{ ledgerId: financeLedger(st, "Prepaid Expenses").id, debit: amount, credit: 0 },
       { ledgerId: bankLedgerId, debit: 0, credit: amount }]
    : [{ ledgerId: expenseLedgerId, debit: amount, credit: 0 },
       { ledgerId: financeLedger(st, "Salary Payable").id, debit: 0, credit: amount }];
  accrual.journalRef = postJournal(st, { date, number: accrual.number, sourceType: "Accrual",
    sourceId: accrual.id, companyId: accrual.companyId, projectId: accrual.projectId,
    narration: `${type}: ${accrual.narration}`, lines });
  st.accruals.push(accrual);
  audit(st, "Create", "Accrual", accrual.id, accrual.number);
  return accrual;
}
function reverseAccrual(st, id, date) {
  const accrual = st.accruals.find((a) => a.id === id);
  if (!accrual) throw new Error("Accrual not found.");
  if (accrual.status === "Reversed") throw new Error("Accrual already reversed.");
  const reversalDate = date || accrual.reversalDate || todayISO();
  const original = st.vouchers.find((v) => v.id === accrual.journalRef);
  if (!original) throw new Error("Original accrual journal not found.");
  const journalRef = postJournal(st, { date: reversalDate, number: "REV-" + accrual.number,
    sourceType: "AccrualReversal", sourceId: accrual.id, companyId: accrual.companyId,
    projectId: accrual.projectId, narration: `Reversal of ${accrual.number}`,
    lines: entriesFor(st, original).map((e) => ({ ledgerId: e.ledgerId, debit: e.credit, credit: e.debit })) });
  accrual.status = "Reversed";
  accrual.reversalJournalRef = journalRef;
  audit(st, "Reverse", "Accrual", accrual.id, accrual.number);
  return accrual;
}
function dueAccruals(st, asOf) {
  return st.accruals.filter((a) => a.status === "Open" && a.reversalDate &&
    a.reversalDate <= (asOf || todayISO()));
}

/* ---------- year-end closing ---------- */
function closeFinancialYear(st, data) {
  const fy = st.financialYears.find((f) => f.id === data.fyId) ||
    st.financialYears.find((f) => f.companyId === (data.companyId || st.companies[0]?.id) && f.status === "Open");
  if (!fy) throw new Error("Select an open financial year to close.");
  if (fy.status === "Closed") throw new Error(`Financial year ${fy.label} is already closed.`);
  const date = data.date || fy.endDate;
  const opts = { companyId: fy.companyId, from: fy.startDate, to: fy.endDate };
  const map = movementMap(st, filteredVouchers(st, opts));
  const lines = [];
  let plNet = 0;
  st.ledgers.forEach((l) => {
    const root = rootOfLedger(st, l);
    if (root !== "Income" && root !== "Expenses") return;
    const balance = round2(map.get(l.id).debit - map.get(l.id).credit);
    if (!balance) return;
    plNet = round2(plNet - balance);
    lines.push(balance > 0
      ? { ledgerId: l.id, debit: 0, credit: balance }
      : { ledgerId: l.id, debit: -balance, credit: 0 });
  });
  if (!lines.length) throw new Error("No profit & loss balances to close for this financial year.");
  const retained = financeLedger(st, "Retained Earnings");
  if (plNet > 0) lines.push({ ledgerId: retained.id, debit: 0, credit: plNet });
  else if (plNet < 0) lines.push({ ledgerId: retained.id, debit: -plNet, credit: 0 });
  const closing = { id: uid(), fyId: fy.id, companyId: fy.companyId, date,
    profit: plNet, journalRef: "", openingBalances: [] };
  closing.journalRef = postJournal(st, { date, type: "Closing",
    number: nextDocNumber(st, "CL", "vouchers"), sourceType: "YearEndClosing",
    sourceId: closing.id, companyId: fy.companyId, projectId: "",
    narration: `Year-end closing FY ${fy.label}: P&L transferred to Retained Earnings`, lines });
  const tb = trialBalanceRows(st, { companyId: fy.companyId, to: fy.endDate, includeOpening: false });
  closing.openingBalances = tb.rows
    .filter((r) => ["Assets", "Liabilities", "Equity"].includes(r.root) && r.closing !== 0)
    .map((r) => ({ ledgerId: r.ledgerId, name: r.name, balance: r.closing,
      type: r.closing > 0 ? "Dr" : "Cr" }));
  fy.status = "Closed";
  st.accountingPeriods.filter((pr) => pr.fyId === fy.id).forEach((pr) => { pr.status = "Locked"; });
  st.yearEndClosings.push(closing);
  const nextStartYear = Number(fy.startDate.slice(0, 4)) + 1;
  if (!st.financialYears.some((f) => f.companyId === fy.companyId &&
      f.startDate === `${nextStartYear}-04-01`)) {
    createFinancialYear(st, { companyId: fy.companyId, startYear: nextStartYear });
  }
  audit(st, "Close", "FinancialYear", fy.id, fy.label);
  return closing;
}
function financeRole(permission) {
  return { Admin: "Approver", HOD: "Checker", Approval: "Approver",
    Draft: "Maker", View: "Auditor" }[permission] || "Auditor";
}


/* ---------- Purchase UI ---------- */
let purchaseTab = "p2pDashboard";
function journalButton(journalRef) {
  const btn = el("button", "icon-btn", "Journal");
  btn.type = "button";
  btn.addEventListener("click", () => showJournal(journalRef));
  return btn;
}
function showJournal(journalRef) {
  const v = state.vouchers.find((x) => x.id === journalRef);
  if (!v) { toast("No journal posted for this document."); return; }
  const lines = voucherEntries(v).map((e) =>
    `${ledgerById(e.ledgerId)?.name || "?"}  ${e.debit ? "Dr " + money(e.debit) : "Cr " + money(e.credit)}`).join("\n");
  alert(`${v.number} · ${fmtDate(v.date)}\n${v.narration}\n\n${lines}`);
}
function dataTable(headers, rows, emptyText) {
  const wrap = el("div", "table-wrap");
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const htr = document.createElement("tr");
  headers.forEach((h) => htr.append(el("th", h.right ? "right" : "", h.label)));
  thead.append(htr);
  const tbody = document.createElement("tbody");
  rows.forEach((cells) => {
    const tr = document.createElement("tr");
    cells.forEach((cell) => {
      if (cell instanceof Node) { const td = document.createElement("td"); td.append(cell); tr.append(td); }
      else tr.append(el("td", cell && cell.right ? "right amount" : "", cell && cell.text != null ? cell.text : String(cell ?? "—")));
    });
    tbody.append(tr);
  });
  table.append(thead, tbody);
  wrap.append(table);
  if (!rows.length) wrap.append(el("div", "empty", emptyText));
  return wrap;
}
function actionCell(buttons) {
  const wrap = el("div", "row-actions");
  buttons.filter(Boolean).forEach((b) => wrap.append(b));
  return wrap;
}
function smallBtn(label, fn, cls) {
  const btn = el("button", "icon-btn" + (cls ? " " + cls : ""), label);
  btn.type = "button";
  btn.addEventListener("click", fn);
  return btn;
}
function renderPurchase() {
  const tabsNode = $("#purchaseTabs");
  const bodyNode = $("#purchaseBody");
  if (!tabsNode || !bodyNode) return;
  tabsNode.innerHTML = "";
  PURCHASE_TABS.forEach(([key, label]) => {
    const btn = el("button", "p2p-tab" + (purchaseTab === key ? " active" : ""), label);
    btn.type = "button";
    btn.addEventListener("click", () => { purchaseTab = key; renderPurchase(); });
    tabsNode.append(btn);
  });
  bodyNode.innerHTML = "";
  const head = el("div", "panel-heading wrap");
  const title = (PURCHASE_TABS.find(([k]) => k === purchaseTab) || PURCHASE_TABS[0])[1];
  const titleWrap = el("div");
  titleWrap.append(el("h2", "", title), el("p", "muted", "Procure-to-Pay · postings flow into Trial Balance, P&L and Balance Sheet"));
  head.append(titleWrap);
  bodyNode.append(head);
  /* QA-12: every Purchase tab is server-rendered, Legacy Migration included. */
  if (["serverBranches", "serverVendors", "serverItems", "serverPr", "serverRfq", "serverComparative", "serverPo", "serverGrn", "serverSes", "serverBills", "serverNotes", "serverPayments", "p2pDashboard", "p2pReports", "p2pWorklists", "documents", "legacyMigration", "p2pConfig"].includes(purchaseTab)) {
    renderServerP2P(purchaseTab, bodyNode); return;
  }
  purchaseTab = "p2pDashboard";
  renderServerP2P(purchaseTab, bodyNode);
}
/* Generic dialog field builder (Finance dialog). */
function fieldHtml(container, key, label, type, options, value, prefix) {
  const wrap = el("div", "master-field");
  const lab = el("label", "", label); lab.htmlFor = (prefix || "field") + "-" + key;
  wrap.append(lab);
  let input;
  if (type === "select") {
    input = document.createElement("select");
    (options || []).forEach((o) => { const opt = el("option", "", o.label); opt.value = o.value; input.append(opt); });
    input.value = value == null ? "" : String(value);
  } else {
    input = document.createElement("input");
    input.type = type || "text";
    input.value = value == null ? "" : value;
    if (type === "number") { input.min = "0"; input.step = "any"; }
  }
  input.id = (prefix || "field") + "-" + key;
  wrap.append(input);
  container.append(wrap);
  return input;
}
/* ---- Server P2P (PostgreSQL via API; Purchase is server-only) ---- */
function spField(parent, id, label, type = "text", value = "", options = null) {
  const wrap = el("label", "", label);
  let input;
  if (options) { input = document.createElement("select");
    options.forEach(([v, t]) => { const o = document.createElement("option");
      o.value = v; o.textContent = t; input.append(o); }); }
  else { input = document.createElement("input"); input.type = type; }
  input.id = "sp-" + id; input.value = value;
  wrap.append(input); parent.append(wrap); return input;
}
const spVal = (id) => document.getElementById("sp-" + id)?.value.trim() ?? "";
async function renderServerP2P(tab, bodyNode) {
  const note = el("p", "muted",
    "Server master (PostgreSQL, multiple plants/branches). Login in Backup & Data → Server books first. " +
    "Vendor create = PendingApproval; bank details are masked and changes need approval.");
  bodyNode.append(note);
  const status = el("p", "muted small-note", "Loading…"); status.setAttribute("aria-live", "polite");
  bodyNode.append(status);
  if (!window.NexoraApi) { status.textContent = "API not ready."; return; }
  let companyId = "";
  try {
    const c = await window.NexoraApi.api("/companies", { quiet: true });
    if (!c.res.ok || !c.data.companies?.length) {
      status.textContent = "Server login required (Backup & Data → Server books), or no company on server.";
      return;
    }
    companyId = c.data.companies[0].id;
  } catch { status.textContent = "Server unreachable — free instance may be waking up (~50s). Retry."; return; }
  const api = window.NexoraApi.api;
  let branches = [];
  try { const br = await api("/api/p2p/branches?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true });
    if (br.res.ok) branches = br.data.rows || []; } catch { /* status shows on use */ }
  const branchOptions = branches.length
    ? branches.map((b) => [b.id, b.code + " · " + b.name + (b.gstin ? " · " + b.gstin : "")])
    : [["", "Default branch (MAIN)"]];
  const branchName = (id, plant) => branches.find((b) => b.id === id)?.code || plant || "MAIN";
  const showErr = (data, res) => { status.textContent = data.error || ("Request failed (" + res.status + ")"); };


  if (tab === "documents") {
    const lang = localStorage.getItem("nexora-p2p-lang") || "en";
    let t = {};
    try { const r0 = await api("/api/p2p/i18n/" + lang, { quiet: true });
      if (r0.res.ok) t = r0.data.messages || {}; } catch { /* English fallback labels below */ }
    const L = (k, fallback) => t[k] || fallback;
    status.textContent = L("documents.help", "Attachments (PDF/PNG/JPEG/XLSX, max 10 MB), approval delegations and document PDFs.");
    const langForm = el("div", "form-row");
    spField(langForm, "docLang", L("language", "Language"), "text", lang,
      [["en", "English"], ["mr", "मराठी"], ["hi", "हिन्दी"]]);
    const langBtn = el("button", "secondary", L("language.apply", "Apply language")); langBtn.type = "button";
    langBtn.addEventListener("click", () => {
      localStorage.setItem("nexora-p2p-lang", spVal("docLang")); renderPurchase(); });
    langForm.append(langBtn); bodyNode.append(langForm);

    const att = await api("/api/p2p/attachments?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true });
    const attRows = att.res.ok ? (att.data.rows || []) : [];
    bodyNode.append(el("h3", "", L("attachments.title", "Attachments")));
    bodyNode.append(dataTable(
      [{ label: L("attachments.file", "FILE") }, { label: L("attachments.document", "DOCUMENT") },
       { label: L("attachments.size", "SIZE") }, { label: L("common.actions", "ACTIONS") }],
      attRows.map((a) => [a.filename, a.docType + " " + a.docId, a.sizeBytes + " B",
        actionCell([
          smallBtn(L("common.download", "Download"), async () => {
            try { await window.NexoraApi.download(
              "/api/p2p/attachments/" + a.id + "/download?companyId=" + encodeURIComponent(companyId), a.filename); }
            catch (e) { status.textContent = e.message; } }),
          smallBtn(L("common.delete", "Delete"), async () => {
            const r2 = await api("/api/p2p/attachments/" + a.id + "?companyId=" + encodeURIComponent(companyId),
              { method: "DELETE", quiet: true });
            if (!r2.res.ok) return showErr(r2.data, r2.res);
            status.textContent = L("attachments.deleted", "Attachment deleted."); renderPurchase(); }),
        ])]),
      L("attachments.empty", "No attachments yet.")));
    const form = el("div", "form-row");
    spField(form, "attDocType", L("attachments.docType", "Document type"), "text", "PO",
      [["PR","PR"],["PO","PO"],["GRN","GRN"],["SES","SES"],["BILL","BILL"],["NOTE","NOTE"],["PAYMENT","PAYMENT"],["VENDOR","VENDOR"],["ITEM","ITEM"]]);
    spField(form, "attDocId", L("attachments.docId", "Document ID *"));
    const fileWrap = el("label", "", L("attachments.file", "File *"));
    const fileInput = document.createElement("input"); fileInput.type = "file";
    fileInput.accept = ".pdf,.png,.jpg,.jpeg,.xlsx"; fileInput.id = "sp-attFile";
    fileWrap.append(fileInput); form.append(fileWrap);
    const upBtn = el("button", "primary", L("attachments.upload", "Upload attachment")); upBtn.type = "button";
    upBtn.addEventListener("click", async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) { status.textContent = L("attachments.chooseFile", "Choose a file first."); return; }
      if (f.size > 10 * 1024 * 1024) { status.textContent = "Max 10 MB."; return; }
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = ""; buf.forEach((b) => { bin += String.fromCharCode(b); });
      const r2 = await api("/api/p2p/attachments", { method: "POST", quiet: true,
        body: JSON.stringify({ companyId, docType: spVal("attDocType"), docId: spVal("attDocId"),
          filename: f.name, mimeType: f.type || undefined, contentBase64: btoa(bin) }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = L("attachments.uploaded", "Attachment uploaded."); renderPurchase();
    });
    form.append(upBtn); bodyNode.append(form);

    bodyNode.append(el("h3", "", L("pdf.title", "Document PDF")));
    const pdfForm = el("div", "form-row");
    spField(pdfForm, "pdfType", L("attachments.docType", "Document type"), "text", "PO",
      [["PO","PO"],["GRN","GRN"],["BILL","BILL"],["PAYMENT","PAYMENT"]]);
    spField(pdfForm, "pdfId", L("attachments.docId", "Document ID *"));
    const pdfBtn = el("button", "primary", L("pdf.download", "Download PDF")); pdfBtn.type = "button";
    pdfBtn.addEventListener("click", async () => {
      try { await window.NexoraApi.download("/api/p2p/documents/" + spVal("pdfType") + "/"
        + encodeURIComponent(spVal("pdfId")) + "/pdf?companyId=" + encodeURIComponent(companyId),
        spVal("pdfType") + ".pdf"); }
      catch (e) { status.textContent = e.message; } });
    pdfForm.append(pdfBtn); bodyNode.append(pdfForm);

    bodyNode.append(el("h3", "", L("delegations.title", "Approval delegations")));
    const dels = await api("/api/p2p/delegations?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true });
    const delRows = dels.res.ok ? (dels.data.rows || []) : [];
    bodyNode.append(dataTable(
      [{ label: L("delegations.delegate", "DELEGATE") }, { label: L("delegations.scope", "SCOPE") },
       { label: L("delegations.validity", "VALIDITY") }, { label: L("common.status", "STATUS") },
       { label: L("common.actions", "ACTIONS") }],
      delRows.map((d) => [d.delegateId, (d.docTypes || []).join(",") + " / " + (d.actions || []).join(","),
        d.validFrom + " → " + d.validTo, d.status,
        actionCell([d.status === "ACTIVE" ? smallBtn(L("delegations.revoke", "Revoke"), async () => {
          const r2 = await api("/api/p2p/delegations/" + d.id + "/revoke",
            { method: "POST", quiet: true, body: "{}" });
          if (!r2.res.ok) return showErr(r2.data, r2.res);
          status.textContent = L("delegations.revoked", "Delegation revoked."); renderPurchase(); }) : null])]),
      L("delegations.empty", "No delegations.")));
    const dForm = el("div", "form-row");
    spField(dForm, "delUser", L("delegations.delegateId", "Delegate user ID *"));
    spField(dForm, "delDocs", L("delegations.docTypes", "Doc types (comma, or ALL)"), "text", "ALL");
    spField(dForm, "delActions", L("delegations.actions", "Actions (comma, or ALL)"), "text", "approve");
    spField(dForm, "delFrom", L("delegations.validFrom", "Valid from"), "date");
    spField(dForm, "delTo", L("delegations.validTo", "Valid to *"), "date");
    spField(dForm, "delReason", L("common.reason", "Reason"));
    const dBtn = el("button", "primary", L("delegations.create", "Create delegation")); dBtn.type = "button";
    dBtn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/delegations", { method: "POST", quiet: true,
        body: JSON.stringify({ companyId, delegateId: spVal("delUser"),
          docTypes: spVal("delDocs").split(",").map((x) => x.trim()).filter(Boolean),
          actions: spVal("delActions").split(",").map((x) => x.trim()).filter(Boolean),
          validFrom: spVal("delFrom") || undefined, validTo: spVal("delTo"),
          reason: spVal("delReason") }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = L("delegations.created", "Delegation created."); renderPurchase();
    });
    dForm.append(dBtn); bodyNode.append(dForm);
    return;
  }

  if (tab === "legacyMigration") {
    status.textContent = "Admin only. Reads this browser's legacy P2P data, dry-run first. " +
      "Masters import as legacy/PendingApproval; documents stay unlinked legacy, no GL posting.";
    const out = el("pre", "muted small-note", ""); out.setAttribute("aria-live", "polite");
    const legacyData = () => ({ vendors: state.vendors || [], items: state.items || [],
      purchaseRequisitions: state.purchaseRequisitions || [], purchaseOrders: state.purchaseOrders || [],
      grns: state.grns || [], vendorInvoices: state.vendorInvoices || [],
      debitNotes: state.debitNotes || [], vendorPayments: state.vendorPayments || [] });
    const run = async (dryRun) => {
      const r2 = await api("/api/p2p/migration/import-legacy" + (dryRun ? "?dryRun=true" : ""),
        { method: "POST", quiet: true, body: JSON.stringify({ companyId, data: legacyData(),
          idempotencyKey: "legacy-" + companyId }) });
      out.textContent = JSON.stringify(r2.data, null, 2);
      status.textContent = r2.res.ok ? (dryRun ? "Dry-run complete — nothing imported."
        : "Legacy import complete (idempotent).") : (r2.data.error || "Failed " + r2.res.status);
    };
    const dry = el("button", "secondary", "Dry-run (preview)"); dry.type = "button";
    dry.addEventListener("click", () => run(true));
    const imp = el("button", "primary", "Import legacy data"); imp.type = "button";
    imp.addEventListener("click", () => { if (confirm("Import legacy masters to server? Documents stay unlinked, no GL posting.")) run(false); });
    const backup = el("button", "secondary", "Download legacy backup JSON"); backup.type = "button";
    backup.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(legacyData(), null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = "nexora-legacy-p2p-backup.json"; a.click(); URL.revokeObjectURL(a.href); });
    bodyNode.append(dry, imp, backup, out);
    return;
  }

  if (tab === "serverBranches") {
    status.textContent = branches.length + " branches/plants";
    bodyNode.append(dataTable(
      [{ label: "CODE" }, { label: "BRANCH" }, { label: "STATE" }, { label: "GSTIN" }, { label: "DEFAULT" }, { label: "ACTIVE" }],
      branches.map((b) => [b.code, b.name, (b.state || "—") + " (" + (b.stateCode || "—") + ")",
        b.gstin || "—", b.isDefault ? "Yes" : "—", b.active === false ? "No" : "Yes"]),
      "No branches yet. Create below (Approver/Admin)."));
    const form = el("div", "form-row");
    spField(form, "bCode", "Branch Code * (e.g. PUNE)"); spField(form, "bName", "Branch Name *");
    spField(form, "bAddress", "Address"); spField(form, "bCity", "City");
    spField(form, "bState", "State *", "text", "Maharashtra"); spField(form, "bStateCode", "State Code *", "text", "27");
    spField(form, "bPin", "PIN *"); spField(form, "bGstin", "Branch GSTIN");
    spField(form, "bStorage", "Default Storage Location");
    spField(form, "bDefault", "Default branch?", "text", "", [["", "No"], ["true", "Yes"]]);
    const btn = el("button", "primary", "Create branch"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/branches", { method: "POST", quiet: true, body: JSON.stringify({
        companyId, code: spVal("bCode"), name: spVal("bName"), address: spVal("bAddress"),
        city: spVal("bCity"), state: spVal("bState"), stateCode: spVal("bStateCode"),
        pin: spVal("bPin"), gstin: spVal("bGstin"), gstRegistered: !!spVal("bGstin"),
        defaultStorageLocation: spVal("bStorage"), isDefault: spVal("bDefault") === "true" }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Branch " + r2.data.branch.code + " created."; renderPurchase();
    });
    form.append(btn); bodyNode.append(form);
    return;
  }



  /* P7: dashboard + 17 reports + worklists + document-flow viewer */
  if (["p2pDashboard", "p2pReports", "p2pWorklists"].includes(tab)) {
    const fmtVal = (k, v) => v === null || v === undefined ? "—"
      : /Paise$/.test(k) && typeof v === "number" ? money(v)
      : typeof v === "object" ? JSON.stringify(v) : String(v);
    const genericTable = (rows, empty) => {
      const cols = [...new Set((rows || []).flatMap((r) => Object.keys(r)))].slice(0, 9);
      return dataTable(cols.map((c) => ({ label: c.replace(/([A-Z])/g, " $1").toUpperCase(),
          right: /Paise$|Percent$|Days$|Qty$/.test(c) })),
        (rows || []).map((r) => cols.map((c) => fmtVal(c, r[c]))), empty);
    };
    if (tab === "p2pDashboard") {
      const [dR, poR, billR] = await Promise.all([
        api("/api/p2p/dashboard?companyId=" + encodeURIComponent(companyId), { quiet: true }),
        api("/api/p2p/po?companyId=" + encodeURIComponent(companyId) + "&pageSize=20", { quiet: true }),
        api("/api/p2p/bills?companyId=" + encodeURIComponent(companyId) + "&pageSize=20", { quiet: true })]);
      if (!dR.res.ok) return showErr(dR.data, dR.res);
      const d = dR.data;
      status.textContent = "P2P dashboard as of " + d.asOf + " · " + d.booksStatus +
        " · GRNI tied to GL: " + (d.kpis.grniTied ? "Yes" : "No — see GR/IR report") +
        " · Payables tied: " + (d.kpis.payableTied ? "Yes" : "No — see vendor ageing");
      bodyNode.append(el("h3", "", "Funnel PR → PO → GRN/SES → Bill → Payment"));
      bodyNode.append(genericTable(Object.entries(d.funnel).map(([stage, v]) =>
        ({ stage: stage.toUpperCase(), count: v.count, amountPaise: v.amountPaise })), "No documents yet."));
      bodyNode.append(el("h3", "", "KPIs (tie to GL control ledgers)"));
      bodyNode.append(genericTable(Object.entries(d.kpis).map(([kpi, v]) =>
        ({ kpi, value: fmtVal(kpi, v) })), "—"));
      bodyNode.append(el("h3", "", "Alerts"));
      bodyNode.append(genericTable(Object.entries(d.alerts).map(([alert, count]) =>
        ({ alert, count })), "No alerts."));
      bodyNode.append(el("h3", "", "Top vendors by spend"));
      bodyNode.append(genericTable(d.topVendors, "No bills yet."));
      bodyNode.append(el("h3", "", "Document flow viewer"));
      const form = el("div", "form-row");
      const docOpts = [].concat(
        (poR.data.rows || []).map((x) => ["PO:" + x.id, "PO " + (x.number || x.tmpNumber)]),
        (billR.data.rows || []).map((x) => ["BILL:" + x.id, "BILL " + (x.number || x.tmpNumber)]));
      spField(form, "flowDoc", "Document", "text", "", docOpts.length ? docOpts : [["", "No PO/Bill yet"]]);
      const btn = el("button", "primary", "Show flow"); btn.type = "button";
      const out = el("div", "");
      btn.addEventListener("click", async () => {
        const [type, id] = spVal("flowDoc").split(":");
        if (!id) return;
        const r2 = await api(`/api/p2p/documents/${type}/${id}/flow?companyId=` +
          encodeURIComponent(companyId), { quiet: true });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        out.innerHTML = "";
        out.append(el("p", "muted", r2.data.nodes.map((n) =>
          n.type + " " + n.number + " (" + n.status + ")").join("  →  ")));
        out.append(genericTable(r2.data.nodes, "No linked documents."));
        (r2.data.warnings || []).forEach((w) => out.append(el("p", "muted small-note", "⚠ " + w)));
      });
      form.append(btn); bodyNode.append(form, out);
      return;
    }
    if (tab === "p2pWorklists") {
      const r = await api("/api/p2p/worklists?companyId=" + encodeURIComponent(companyId), { quiet: true });
      if (!r.res.ok) return showErr(r.data, r.res);
      status.textContent = "My queue (" + r.data.role + "): " + r.data.myQueueCount +
        " actionable (own documents excluded — SoD)";
      bodyNode.append(el("h3", "", "Queue counts"));
      bodyNode.append(genericTable(Object.entries(r.data.counts).map(([queue, count]) =>
        ({ queue, count })), "All clear."));
      bodyNode.append(el("h3", "", "My queue"));
      bodyNode.append(genericTable((r.data.myQueue || []).map((x) => ({
        kind: x.kind, number: x.number, status: x.status, action: x.action,
        amountPaise: x.amountPaise })), "Nothing waiting for your role."));
      for (const [queue, items] of Object.entries(r.data.queues)) {
        if (!items.length) continue;
        bodyNode.append(el("h3", "", queue + " (" + items.length + ")"));
        bodyNode.append(genericTable(items.map((x) => ({ kind: x.kind, number: x.number,
          status: x.status, action: x.action, amountPaise: x.amountPaise,
          actionableFor: (x.actionableFor || []).join("/") })), "—"));
      }
      return;
    }
    /* p2pReports */
    const listR = await api("/api/p2p/reports?companyId=" + encodeURIComponent(companyId), { quiet: true });
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const form = el("div", "form-row");
    spField(form, "reportKey", "Report (17)", "text", "po-register",
      (listR.data.reports || []).map((r) => [r.key, r.title]));
    spField(form, "reportAsOf", "As of", "date", "");
    const btn = el("button", "primary", "Run report"); btn.type = "button";
    const out = el("div", "");
    const run = async () => {
      const key = spVal("reportKey");
      const qs = "?companyId=" + encodeURIComponent(companyId) + "&pageSize=200" +
        (spVal("reportAsOf") ? "&asOf=" + spVal("reportAsOf") : "");
      const r2 = await api("/api/p2p/reports/" + key + qs, { quiet: true });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      const d = r2.data;
      status.textContent = d.title + " · as of " + d.asOf + " · rows " +
        d.pagination.totalRows + " · " + d.booksStatus;
      out.innerHTML = "";
      if (d.tieOut) out.append(el("p", "muted small-note",
        "GL tie-out: " + d.tieOut.label + " — report " + money(d.tieOut.reportPaise) +
        " vs GL " + money(d.tieOut.glPaise) + " · " +
        (d.tieOut.tied ? "TIED ✓" : "difference " + money(d.tieOut.differencePaise))));
      (d.tieOuts || []).forEach((t) => out.append(el("p", "muted small-note",
        "GL tie-out: " + t.label + " — " + (t.tied ? "TIED ✓" : "difference " + money(t.differencePaise)))));
      if (d.note) out.append(el("p", "muted small-note", d.note));
      out.append(el("h3", "", "Totals"));
      out.append(genericTable([Object.fromEntries(Object.entries(d.totals || {})
        .filter(([, v]) => typeof v !== "object"))], "—"));
      out.append(genericTable(d.rows, "No rows for this report yet."));
      if (d.vendorPerformance) { out.append(el("h3", "", "Vendor delivery performance"));
        out.append(genericTable(d.vendorPerformance, "—")); }
      if (d.byMonth) { out.append(el("h3", "", "By month")); out.append(genericTable(d.byMonth, "—")); }
      if (d.bySection) { out.append(el("h3", "", "By section")); out.append(genericTable(d.bySection, "—")); }
    };
    btn.addEventListener("click", run);
    form.append(btn); bodyNode.append(form, out);
    await run();
    return;
  }


  /* Purchase Flow Phase 1 (education): RFQ + Comparative */
  if (tab === "serverRfq" || tab === "serverComparative") {
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    const transitionBtns = (basePath, d, actions) => actionCell(actions.map((a) =>
      smallBtn(a[0].toUpperCase() + a.slice(1), act(basePath + "/" + d.id + "/" + a))));
    if (tab === "serverRfq") {
      const [listR, openR, vendorsR] = await Promise.all([
        api("/api/p2p/rfq?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
        api("/api/p2p/rfq/open-pr-items?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
        api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
      if (!listR.res.ok) return showErr(listR.data, listR.res);
      const docs = listR.data.rows || [];
      const openRows = openR.data.rows || [];
      status.textContent = docs.length + " RFQs · PR Balance = PR Qty − Close PR − already quoted Qty + PO Close Qty (fakt balance > 0)";
      bodyNode.append(dataTable(
        [{ label: "RFQ" }, { label: "PROCESS" }, { label: "DATE" }, { label: "DUE DATE" },
         { label: "ITEMS" }, { label: "SUPPLIERS" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, d.processType, d.date, d.dueDateSubmission || "—",
          (d.items || []).map((i) => i.shortText + " " + i.qty + " " + i.unit).join("; "),
          (d.suppliers || []).map((x) => x.vendorCode || "").join(", "), d.status,
          transitionBtns("/api/p2p/rfq", d,
            ["DRAFT", "RETURNED"].includes(d.status) ? ["submit", "cancel"]
            : d.status === "SUBMITTED" ? ["approve", "reject", "return"]
            : d.status === "APPROVED" ? ["cancel"] : [])]),
        "No RFQ yet. Approved PR pasun khali RFQ banva."));
      const form = el("div", "form-row");
      spField(form, "rfqProcess", "Process Type *", "text", "RFQ",
        [["RFQ", "Request For Quotation"], ["PROJECT_TRANSFER", "Project Transfer"],
         ["DIRECT_PO", "Direct PO"], ["AMEND_PO", "Amend PO"]]);
      spField(form, "rfqBranch", "Branch *", "text", "", branchOptions);
      spField(form, "rfqDate", "RFQ Date *", "date", new Date().toISOString().slice(0, 10));
      spField(form, "rfqDue", "Due Date of Submission * (RFQ)", "date");
      spField(form, "rfqFromProject", "From Project * (Project Transfer)");
      spField(form, "rfqFromGodown", "From Godown * (Project Transfer)");
      spField(form, "rfqAmendPo", "Amend PO ID * (Amend PO)");
      const prSel = spField(form, "rfqPrItem", "PR Item (balance > 0) *", "text", "",
        openRows.length ? openRows.map((o) => [o.prItemId,
          (o.prNumber || "") + " · " + o.shortText + " · Bal " + o.rfqBalanceQty + " " + (o.uom || "")])
          : [["", "No open PR balance"]]);
      const qtyInp = spField(form, "rfqQty", "Qty *", "number",
        openRows.length ? openRows[0].rfqBalanceQty : "");
      prSel.addEventListener("change", () => {
        const o = openRows.find((x) => x.prItemId === prSel.value);
        if (o) qtyInp.value = o.rfqBalanceQty; });
      const supWrap = el("label", "", "Suppliers * (Ctrl/Cmd click)");
      const supSel = document.createElement("select");
      supSel.id = "sp-rfqVendors"; supSel.multiple = true; supSel.size = 4;
      (vendorsR.data.rows || []).filter((v) => v.approvalStatus === "Approved")
        .forEach((v) => { const o = document.createElement("option");
          o.value = v.id; o.textContent = v.code + " · " + v.name; supSel.append(o); });
      supWrap.append(supSel); form.append(supWrap);
      spField(form, "rfqAddr", "Delivery Address");
      spField(form, "rfqNarr", "Narration");
      const btn = el("button", "primary", "Create RFQ (Draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/rfq", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, branchId: spVal("rfqBranch") || undefined,
          processType: spVal("rfqProcess"), date: spVal("rfqDate"),
          dueDateSubmission: spVal("rfqDue") || null,
          fromProjectId: spVal("rfqFromProject") || null,
          fromGodownId: spVal("rfqFromGodown") || null,
          amendPoId: spVal("rfqAmendPo") || null,
          deliveryAddress: spVal("rfqAddr") || null, narration: spVal("rfqNarr") || null,
          vendorIds: [...supSel.selectedOptions].map((o) => o.value),
          items: [{ prItemId: spVal("rfqPrItem") || null, qty: spVal("rfqQty") }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "RFQ draft " + r2.data.rfq.tmpNumber + " banla. Submit kara, dusra user approve karel.";
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
      return;
    }
    /* Comparative */
    const [listR, rfqR, vendorsR] = await Promise.all([
      api("/api/p2p/comparative?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/rfq?companyId=" + encodeURIComponent(companyId) + "&status=APPROVED&pageSize=100", { quiet: true }),
      api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [];
    const rfqs = rfqR.data.rows || [];
    const vendorLabel = (id) => { const v = (vendorsR.data.rows || []).find((x) => x.id === id);
      return v ? v.code + " " + v.name : "—"; };
    status.textContent = docs.length + " comparative statements · Effective Rate = Total ÷ Qty (discount + freight/loading/other + GST sahit)";
    bodyNode.append(dataTable(
      [{ label: "CS" }, { label: "RFQ" }, { label: "DATE" }, { label: "SELECTED VENDOR" },
       { label: "REASON" }, { label: "VENDOR TOTALS" }, { label: "STATUS" }, { label: "" }],
      docs.map((d) => [d.number || d.tmpNumber, d.rfqNumber || "—", d.date,
        d.selectedVendorId ? vendorLabel(d.selectedVendorId) : "—", d.selectionReason || "—",
        (d.vendorTotals || []).map((t) => (t.vendorCode || "") + ": " + money(t.totalPaise)).join(" | "),
        d.status,
        actionCell([].concat(
          ["DRAFT", "RETURNED"].includes(d.status)
            ? [smallBtn("Submit", act("/api/p2p/comparative/" + d.id + "/submit")),
               smallBtn("Cancel", act("/api/p2p/comparative/" + d.id + "/cancel"))] : [],
          d.status === "SUBMITTED"
            ? [smallBtn("Approve", act("/api/p2p/comparative/" + d.id + "/approve")),
               smallBtn("Reject", act("/api/p2p/comparative/" + d.id + "/reject")),
               smallBtn("Return", act("/api/p2p/comparative/" + d.id + "/return"))] : [],
          d.status === "APPROVED"
            ? [smallBtn("Create PO", async () => {
                const r2 = await api("/api/p2p/comparative/" + d.id + "/create-po",
                  { method: "POST", quiet: true, body: JSON.stringify({ date: new Date().toISOString().slice(0, 10) }) });
                if (!r2.res.ok) return showErr(r2.data, r2.res);
                status.textContent = "PO draft " + r2.data.po.tmpNumber + " banla. PO tab madhe submit/approve kara.";
                renderPurchase(); })] : []))]),
      "No comparative yet. RFQ approve zhalyavar khali banva."));
    /* vendor selection with reason (per comparative) */
    docs.filter((d) => ["DRAFT", "RETURNED", "SUBMITTED"].includes(d.status)).forEach((d) => {
      const form = el("div", "form-row");
      spField(form, "csSelVendor-" + d.id, "Select vendor for " + (d.number || d.tmpNumber) + " *",
        "text", d.selectedVendorId || "",
        (d.vendorTotals || []).map((t) => [t.vendorId, (t.vendorCode || "") + " · " + money(t.totalPaise)]));
      spField(form, "csSelReason-" + d.id, "Selection reason *", "text", d.selectionReason || "");
      const btn = el("button", "secondary", "Select vendor"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/comparative/" + d.id + "/select", { method: "POST", quiet: true,
          body: JSON.stringify({ selectedVendorId: spVal("csSelVendor-" + d.id),
            selectionReason: spVal("csSelReason-" + d.id) }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    });
    /* create comparative from approved RFQ */
    const form = el("div", "form-row");
    const rfqSel = spField(form, "csRfq", "Approved RFQ *", "text", "",
      rfqs.length ? rfqs.map((r) => [r.id, (r.number || r.tmpNumber) + " · " +
        (r.items || []).map((i) => i.shortText).join(", ")]) : [["", "No approved RFQ"]]);
    spField(form, "csDate", "Date *", "date", new Date().toISOString().slice(0, 10));
    bodyNode.append(form);
    const linesBox = el("div", ""); bodyNode.append(linesBox);
    const drawLines = () => {
      linesBox.innerHTML = "";
      const rfq = rfqs.find((r) => r.id === rfqSel.value);
      if (!rfq) return;
      (rfq.items || []).forEach((it) => (rfq.suppliers || []).forEach((sup) => {
        const row = el("div", "form-row");
        row.dataset.csLine = "1"; row.dataset.rfqItem = it.id; row.dataset.vendor = sup.vendorId;
        const tag = "cs-" + it.id.slice(0, 8) + "-" + sup.vendorId.slice(0, 8) + "-";
        spField(row, tag + "label", "Item / Supplier", "text",
          it.shortText + " · " + (sup.vendorCode || "") + " " + (sup.vendorName || ""));
        spField(row, tag + "qty", "Qty *", "number", it.qty);
        spField(row, tag + "basicRate", "Basic Rate ₹ *", "number");
        spField(row, tag + "discount", "Discount %", "number", "0");
        spField(row, tag + "freight", "Freight ₹", "number", "0");
        spField(row, tag + "loading", "Loading ₹", "number", "0");
        spField(row, tag + "other", "Other ₹", "number", "0");
        spField(row, tag + "gst", "GST %", "number", "18");
        spField(row, tag + "payDays", "Payment Days", "number", "30");
        spField(row, tag + "delDays", "Delivery Days", "number", "7");
        row.dataset.tag = tag;
        linesBox.append(row);
      }));
    };
    rfqSel.addEventListener("change", drawLines); drawLines();
    const btn = el("button", "primary", "Create Comparative (Draft)"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const items = [...linesBox.querySelectorAll("[data-cs-line]")].map((row) => {
        const f = (n) => spVal(row.dataset.tag + n);
        return { rfqItemId: row.dataset.rfqItem, vendorId: row.dataset.vendor,
          qty: f("qty"), basicRatePaise: toPaise(f("basicRate")),
          discountPercent: f("discount") || "0", freightPaise: toPaise(f("freight")),
          loadingPaise: toPaise(f("loading")), otherPaise: toPaise(f("other")),
          gstPercent: f("gst") || "0", paymentDays: Number(f("payDays") || 0),
          deliveryDays: Number(f("delDays") || 0) };
      }).filter((x) => x.basicRatePaise > 0);
      if (!items.length) { status.textContent = "Kiman 1 supplier cha Basic Rate taka."; return; }
      const r2 = await api("/api/p2p/comparative", { method: "POST", quiet: true,
        body: JSON.stringify({ companyId, rfqId: spVal("csRfq"), date: spVal("csDate"), items }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Comparative draft " + r2.data.comparative.tmpNumber +
        " banla. Vendor select + reason taka, submit kara, dusra user approve karel.";
      renderPurchase();
    });
    bodyNode.append(btn);
    return;
  }

  if (tab === "serverPr" || tab === "serverPo") {
    const isPr = tab === "serverPr";
    const [listR, itemsR, vendorsR, openR] = await Promise.all([
      api((isPr ? "/api/p2p/pr" : "/api/p2p/po") + "?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/items?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/pr/open-items?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [];
    const itemOpts = (itemsR.data.rows || []).map((i) => [i.id, i.code + " · " + i.name]);
    const vendorOpts = (vendorsR.data.rows || []).filter((v) => v.approvalStatus === "Approved")
      .map((v) => [v.id, v.code + " · " + v.name]);
    const openOpts = [["", "No PR link"]].concat((openR.data.rows || [])
      .map((o) => [o.prItemId, (o.prNumber || "") + " · " + o.shortText + " · open " + o.openQty + " " + o.uom]));
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + (isPr ? " server PRs" : " server POs") +
      " · open PR items: " + ((openR.data.rows || []).length);
    if (isPr) {
      bodyNode.append(dataTable(
        [{ label: "PR" }, { label: "BRANCH" }, { label: "ITEMS" }, { label: "ESTIMATE" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, branchName(d.branchId),
          d.items.map((i) => i.shortText + " " + i.qty + " " + i.uom + " (open " + i.openQty +
            (i.activityCode ? ", Act " + i.activityCode : "") +
            ", Est " + (i.estQty || "0") + ", Ind " + (i.indQty || "0") +
            ", Bal " + (i.balQty || "0") + ")").join("; "),
          money(d.totalEstimatedPaise), d.status,
          actionCell([["DRAFT", "RETURNED"].includes(d.status) ? smallBtn("Submit", act(`/api/p2p/pr/${d.id}/submit`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Approve", act(`/api/p2p/pr/${d.id}/approve`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Return", act(`/api/p2p/pr/${d.id}/return`, { reason: "Returned from UI" })) : null].filter(Boolean))]),
        "No server PRs yet. Create below (Maker), Submit, Approver approves."));
      const form = el("div", "form-row");
      spField(form, "branchId", "Branch / Plant", "text", "", branchOptions);
      spField(form, "itemId", "Item", "text", "", itemOpts.length ? itemOpts : [["", "Create Item first"]]);
      spField(form, "qty", "Qty *", "number", ""); spField(form, "uom", "UoM", "text", "NOS");
      spField(form, "requiredBy", "Required By *", "date", "");
      spField(form, "projectId", "Project ID (optional)"); spField(form, "costCentre", "Cost Centre (optional)");
      spField(form, "estPrice", "Est. Price ₹", "number", "");
      spField(form, "activityCode", "Activity Code"); spField(form, "brand", "Brand");
      spField(form, "estQty", "Est Qty", "number", "");
      spField(form, "extraAdjustQty", "Extra Adjust Qty", "number", "");
      spField(form, "closePrQty", "Close PR Qty", "number", "");
      spField(form, "extraReceivedQty", "Extra Received Qty", "number", "");
      spField(form, "leadPeriodDays", "Lead Period Days", "number", "");
      spField(form, "secondaryUnit", "Secondary Unit");
      spField(form, "secondaryQty", "Secondary Qty", "number", "");
      const btn = el("button", "primary", "Create PR (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/pr", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, branchId: spVal("branchId") || null,
          docType: spVal("projectId") ? "PR-PRJ" : "PR-STK",
          projectId: spVal("projectId") || null, costCentre: spVal("costCentre") || null,
          items: [{ itemId: spVal("itemId") || null, qty: spVal("qty"), uom: spVal("uom"),
            requiredBy: spVal("requiredBy"),
            accountAssignmentCat: spVal("projectId") ? "PROJECT" : spVal("costCentre") ? "COST_CENTRE" : "STOCK",
            projectId: spVal("projectId") || null, costCentre: spVal("costCentre") || null,
            estimatedPricePaise: toPaise(spVal("estPrice") || 0),
            estimatedRatePaise: toPaise(spVal("estPrice") || 0),
            activityCode: spVal("activityCode") || null, brand: spVal("brand") || null,
            estQty: spVal("estQty") || "0", extraAdjustQty: spVal("extraAdjustQty") || "0",
            closePrQty: spVal("closePrQty") || "0",
            extraReceivedQty: spVal("extraReceivedQty") || "0",
            leadPeriodDays: spVal("leadPeriodDays") || null,
            secondaryUnit: spVal("secondaryUnit") || null,
            secondaryQty: spVal("secondaryQty") || null }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "PR draft " + r2.data.pr.tmpNumber + " created."; renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    } else {
      bodyNode.append(dataTable(
        [{ label: "PO" }, { label: "VENDOR" }, { label: "BRANCH" }, { label: "TAXABLE" }, { label: "GST" }, { label: "TOTAL" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [(d.number || d.tmpNumber) + " v" + d.versionNo +
          (d.items && d.items.length ? " · " + d.items.map((i) =>
            i.shortText + " Cur PO Qty " + (i.curPoQty ?? "—") +
            " Open " + (i.openFlag || "N") +
            (i.poOpenTillDate ? " till " + i.poOpenTillDate : "") +
            " Est " + money(i.estimatedRatePaise || 0) +
            " Prev " + money(i.previousRatePaise || 0)).join("; ") : ""),
          (d.vendorCode || "") + " " + (d.vendorName || ""), branchName(d.branchId),
          money(d.taxablePaise), money(d.cgstPaise + d.sgstPaise + d.igstPaise),
          money(d.totalPaise), d.status + (d.posRuleUsed ? " · " + d.posRuleUsed : ""),
          actionCell([["DRAFT", "RETURNED", "REVISION_PENDING"].includes(d.status) ? smallBtn("Submit", act(`/api/p2p/po/${d.id}/submit`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Approve", act(`/api/p2p/po/${d.id}/approve`)) : null,
            d.status === "APPROVED" ? smallBtn("Send", act(`/api/p2p/po/${d.id}/send`)) : null,
            ["APPROVED", "SENT"].includes(d.status) ? smallBtn("Short-close", act(`/api/p2p/po/${d.id}/short-close`, { reason: "Short-closed from UI", releasePrQty: true })) : null].filter(Boolean))]),
        "No server POs yet. Create below from an open PR item (Maker), Submit, Approver approves."));
      const form = el("div", "form-row");
      spField(form, "branchId", "Ship-to Branch / Plant", "text", "", branchOptions);
      spField(form, "vendorId", "Vendor (approved)", "text", "", vendorOpts.length ? vendorOpts : [["", "Approve a Vendor first"]]);
      spField(form, "prItemId", "Open PR Item", "text", "", openOpts);
      spField(form, "itemId", "Item", "text", "", itemOpts.length ? itemOpts : [["", "Create Item first"]]);
      spField(form, "qty", "Qty *", "number", ""); spField(form, "uom", "UoM", "text", "NOS");
      spField(form, "price", "Net Price ₹ *", "number", "");
      spField(form, "gstRate", "GST % (blank = item rate)", "number", "");
      spField(form, "deliveryDate", "Delivery Date *", "date", "");
      spField(form, "headerDiscount", "Header Discount ₹", "number", "");
      spField(form, "freight", "Freight ₹ (vendor)", "number", "");
      spField(form, "plannedFreight", "Planned Freight ₹ (GTA/FR1)", "number", "");
      spField(form, "projectId", "Project ID (optional)");
      spField(form, "activityCode", "Activity Code");
      spField(form, "openFlag", "Open (Y/N)", "text", "", [["N", "N"], ["Y", "Y"]]);
      spField(form, "poOpenTillDate", "PO Open Till Date (Open Y *)", "date", "");
      spField(form, "dueOn", "Due On", "date", "");
      spField(form, "purchaseCategory", "Purchase Category", "text", "",
        [["Material", "Material"], ["Asset", "Asset"]]);
      spField(form, "closePoQty", "Close PO Qty", "number", "");
      const btn = el("button", "primary", "Create PO (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/po", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, branchId: spVal("branchId") || null, vendorId: spVal("vendorId"),
          headerDiscountPaise: toPaise(spVal("headerDiscount") || 0),
          projectId: spVal("projectId") || null,
          items: [{ prItemId: spVal("prItemId") || null, itemId: spVal("itemId") || null,
            qty: spVal("qty"), uom: spVal("uom"), deliveryDate: spVal("deliveryDate"),
            netPricePaise: toPaise(spVal("price") || 0),
            freightPaise: toPaise(spVal("freight") || 0),
            plannedFreightPaise: toPaise(spVal("plannedFreight") || 0),
            gstRatePercent: spVal("gstRate") || null,
            accountAssignmentCat: spVal("projectId") ? "PROJECT" : "STOCK",
            activityCode: spVal("activityCode") || null,
            openFlag: spVal("openFlag") || "N",
            poOpenTillDate: spVal("poOpenTillDate") || null,
            dueOn: spVal("dueOn") || null,
            purchaseCategory: spVal("purchaseCategory") || "Material",
            closePoQty: spVal("closePoQty") || "0",
            projectId: spVal("projectId") || null }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "PO draft " + r2.data.po.tmpNumber + " · " + r2.data.po.posRuleUsed;
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    }
    return;
  }


  if (tab === "serverGrn" || tab === "serverSes") {
    const isGrn = tab === "serverGrn";
    const [listR, openR, invR] = await Promise.all([
      api((isGrn ? "/api/p2p/grn" : "/api/p2p/ses") + "?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/po/open-items?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/inventory?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [];
    const openOpts = (openR.data.rows || []).map((o) => [o.poItemId,
      (o.poNumber || "") + " · " + o.shortText + " · open " + o.openQty + " " + o.uom +
      (isGrn ? " · Cur PO Qty " + (o.curPoQty ?? "—") +
        " · Balance Allowed " + (o.balanceQtyAllowed ?? "—") +
        " · Open " + (o.openFlag || "N") +
        (o.poOpenTillDate ? " till " + o.poOpenTillDate : "") : "")]);
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + (isGrn ? " server GRNs" : " server SES/RA") +
      " · open PO items: " + ((openR.data.rows || []).length);
    if (isGrn) {
      bodyNode.append(dataTable(
        [{ label: "GRN" }, { label: "PO" }, { label: "CHALLAN" }, { label: "ITEMS (acc/rej)" }, { label: "VALUE" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, d.poNumber || "—", d.challanNo,
          d.items.map((i) => i.shortText + " " + i.acceptedQty + "/" + i.rejectedQty + " " + i.uom +
            " · Challan " + (i.challanQty || i.receivedQty) +
            " · Allowed " + (i.balanceQtyAllowed || "—") +
            " · Stock " + (i.grnStockQty ?? i.acceptedQty)).join("; ") +
            (d.volumeBrass ? " · Volume " + d.volumeBrass + " brass" : "") +
            (d.weightDifference ? " · Wt Diff " + d.weightDifference : ""),
          money(d.totalValuePaise), d.status,
          actionCell([d.status === "DRAFT" ? smallBtn("Post", act(`/api/p2p/grn/${d.id}/post`)) : null,
            d.status === "POSTED" ? smallBtn("Reverse", act(`/api/p2p/grn/${d.id}/reverse`, { reason: "Reversed from UI" })) : null].filter(Boolean))]),
        "No server GRNs yet. Create below from an open PO item, then Post (GL: Dr Inventory/WIP, Cr GRNI)."));
      const inv = invR.data.rows || [];
      bodyNode.append(el("h3", "", "Inventory (MAP)"));
      bodyNode.append(dataTable(
        [{ label: "ITEM" }, { label: "BRANCH" }, { label: "LOCATION" }, { label: "QTY" }, { label: "VALUE" }, { label: "MAP/UNIT" }],
        inv.map((i) => [i.shortText || i.itemKey, branchName(i.branchId), i.storageLocation,
          i.qtyOnHand + " " + i.uom, money(i.valuePaise), money(i.mapPaisePerUnit)]),
        "No stock yet — post a GRN."));
      const form = el("div", "form-row");
      spField(form, "poItemId", "Open PO Item *", "text", "", openOpts.length ? openOpts : [["", "Approve a PO first"]]);
      spField(form, "challanNo", "Challan No *"); spField(form, "vehicleNo", "Vehicle No");
      spField(form, "receivedQty", "Received Qty *", "number", "");
      spField(form, "acceptedQty", "Accepted Qty *", "number", "");
      spField(form, "rejectedQty", "Rejected Qty", "number", "0");
      spField(form, "rejectionReason", "Rejection Reason");
      spField(form, "storageLocation", "Storage Location", "text", "MAIN");
      spField(form, "formType", "Form Type", "text", "", [["GRN", "GRN"], ["QC", "QC"]]);
      spField(form, "challanQty", "Challan Qty", "number", "");
      spField(form, "transporterName", "Transporter Name");
      spField(form, "ewayBillNo", "E-Way Bill No");
      spField(form, "ewayBillDate", "E-Way Bill Date", "date", "");
      spField(form, "gatePassNo", "Gate Pass No");
      spField(form, "gatePassDateTime", "Gate Pass Date/Time");
      spField(form, "vehicleMeasure", "Vehicle Measure", "text", "", [["N", "No"], ["Y", "Yes"]]);
      spField(form, "lengthInches", "Length (inches)", "number", "");
      spField(form, "breadthInches", "Breadth (inches)", "number", "");
      spField(form, "heightInches", "Height (inches, measure Yes *)", "number", "");
      spField(form, "weightRequired", "Weight Required", "text", "", [["N", "No"], ["Y", "Yes"]]);
      spField(form, "inWt1", "In Wt 1", "number", ""); spField(form, "outWt1", "Out Wt 1", "number", "");
      spField(form, "inWt2", "In Wt 2", "number", ""); spField(form, "outWt2", "Out Wt 2", "number", "");
      spField(form, "allowWtDifference", "Allow Wt Difference", "number", "0.05");
      spField(form, "binName", "Bin Name"); spField(form, "godownCode", "Godown Code");
      spField(form, "expiryDate", "Expiry Date (expiry item *)", "date", "");
      spField(form, "testReportNo", "Test Report No");
      spField(form, "directIssue", "Direct Issue (Y/N)", "text", "", [["N", "N"], ["Y", "Y"]]);
      spField(form, "qcApprovedQty", "QC Approved Qty (QC form)", "number", "");
      spField(form, "deviation", "Deviation (QC form)");
      spField(form, "qcRemarks", "QC Remarks (QC form)");
      const btn = el("button", "primary", "Create GRN (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/grn", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, challanNo: spVal("challanNo"), vehicleNo: spVal("vehicleNo"),
          formType: spVal("formType") || "GRN",
          transporterName: spVal("transporterName") || null,
          ewayBillNo: spVal("ewayBillNo") || null,
          ewayBillDate: spVal("ewayBillDate") || null,
          gatePassNo: spVal("gatePassNo") || null,
          gatePassDateTime: spVal("gatePassDateTime") || null,
          vehicleMeasureRequired: spVal("vehicleMeasure") === "Y",
          lengthInches: spVal("lengthInches") || null,
          breadthInches: spVal("breadthInches") || null,
          heightInches: spVal("heightInches") || null,
          weightRequired: spVal("weightRequired") === "Y",
          inWt1: spVal("inWt1") || null, outWt1: spVal("outWt1") || null,
          inWt2: spVal("inWt2") || null, outWt2: spVal("outWt2") || null,
          allowWtDifference: spVal("allowWtDifference") || null,
          items: [{ poItemId: spVal("poItemId"), receivedQty: spVal("receivedQty"),
            acceptedQty: spVal("acceptedQty"), rejectedQty: spVal("rejectedQty") || "0",
            rejectionReason: spVal("rejectionReason") || null,
            challanQty: spVal("challanQty") || null,
            binName: spVal("binName") || null, godownCode: spVal("godownCode") || null,
            expiryDate: spVal("expiryDate") || null,
            testReportNo: spVal("testReportNo") || null,
            directIssue: spVal("directIssue") || "N",
            qcApprovedQty: spVal("formType") === "QC" ? (spVal("qcApprovedQty") || null) : null,
            deviation: spVal("formType") === "QC" ? (spVal("deviation") || null) : null,
            qcRemarks: spVal("formType") === "QC" ? (spVal("qcRemarks") || null) : null,
            storageLocation: spVal("storageLocation") || null }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "GRN draft " + r2.data.grn.tmpNumber + " created. Post it from the table.";
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    } else {
      bodyNode.append(dataTable(
        [{ label: "SES" }, { label: "PO" }, { label: "TYPE/RA" }, { label: "PERIOD" }, { label: "ITEMS (this/cum)" }, { label: "VALUE" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, d.poNumber || "—",
          d.docType + (d.raSeq ? " RA-" + d.raSeq : ""), d.periodFrom + " → " + d.periodTo,
          d.items.map((i) => i.shortText + " " + i.thisQty + "/" + i.upToDateQty + " " + i.uom).join("; "),
          money(d.totalValuePaise), d.status,
          actionCell([d.status === "DRAFT" ? smallBtn("Submit", act(`/api/p2p/ses/${d.id}/submit`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Certify", act(`/api/p2p/ses/${d.id}/certify`)) : null,
            d.status === "CERTIFIED" ? smallBtn("Accept", act(`/api/p2p/ses/${d.id}/accept`)) : null,
            d.status === "ACCEPTED" ? smallBtn("Post", act(`/api/p2p/ses/${d.id}/post`)) : null,
            d.status === "POSTED" ? smallBtn("Reverse", act(`/api/p2p/ses/${d.id}/reverse`, { reason: "Reversed from UI" })) : null].filter(Boolean))]),
        "No server SES/RA yet. Create below, Submit → Certify (Checker) → Accept (Approver) → Post."));
      const form = el("div", "form-row");
      spField(form, "poItemId", "Open PO/WO Item *", "text", "", openOpts.length ? openOpts : [["", "Approve a PO/WO first"]]);
      spField(form, "docType", "Type", "text", "", [["SES-RA", "SES-RA (RA bill)"], ["SES-STD", "SES-STD"]]);
      spField(form, "periodFrom", "Period From *", "date", "");
      spField(form, "periodTo", "Period To *", "date", "");
      spField(form, "measurementRef", "MB / Measurement Ref (RA *)");
      spField(form, "thisQty", "This Bill Qty *", "number", "");
      spField(form, "fimIssuedQty", "FIM Issued Qty", "number", "");
      spField(form, "fimReturnedQty", "FIM Returned Qty", "number", "");
      spField(form, "fimRecovery", "FIM Recovery ₹", "number", "");
      const btn = el("button", "primary", "Create SES/RA (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/ses", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, docType: spVal("docType"), periodFrom: spVal("periodFrom"),
          periodTo: spVal("periodTo"), measurementRef: spVal("measurementRef") || null,
          items: [{ poItemId: spVal("poItemId"), thisQty: spVal("thisQty"),
            fimIssuedQty: spVal("fimIssuedQty") || "0",
            fimReturnedQty: spVal("fimReturnedQty") || "0",
            fimRecoveryPaise: toPaise(spVal("fimRecovery") || 0) }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "SES draft " + r2.data.ses.tmpNumber + " created.";
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    }
    return;
  }

  if (tab === "serverBills") {
    const [listR, openR, vendR] = await Promise.all([
      api("/api/p2p/bills?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/bills/open-items?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [], open = openR.data.rows || [];
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + " server bills · open GRN/SES items: " + open.length +
      " · blocked bills need Approver release (not poster)";
    bodyNode.append(dataTable(
      [{ label: "BILL" }, { label: "VENDOR / INV" }, { label: "BASIC" }, { label: "GST (ITC ok/blocked)" },
       { label: "TDS" }, { label: "RETENTION" }, { label: "NET PAYABLE" }, { label: "DUE" }, { label: "STATUS" }, { label: "" }],
      docs.map((d) => [d.number || d.tmpNumber, (d.vendorName || "") + " · " + d.vendorInvoiceNo,
        money(d.basicPaise), money(d.gstPaise) + " (" + money(d.eligibleGstPaise) + "/" + money(d.blockedGstPaise) + ")",
        money(d.tdsPaise), money(d.retentionPaise), money(d.netPayablePaise), d.dueDate || "—",
        d.status + (d.blockReasons && d.blockReasons.length ? " [" + d.blockReasons.join(",") + "]" : "")
          + (d.paymentHold ? " HOLD" : ""),
        actionCell([d.status === "DRAFT" ? smallBtn("Post", act(`/api/p2p/bills/${d.id}/post`)) : null,
          d.status === "POSTED_BLOCKED" ? smallBtn("Release", act(`/api/p2p/bills/${d.id}/release`,
            { reason: "Released from UI after review" })) : null,
          ["POSTED", "RELEASED"].includes(d.status) && !d.paymentHold
            ? smallBtn("Hold", act(`/api/p2p/bills/${d.id}/hold`)) : null,
          d.paymentHold ? smallBtn("Unhold", act(`/api/p2p/bills/${d.id}/unhold`)) : null,
          ["POSTED", "POSTED_BLOCKED", "RELEASED"].includes(d.status)
            ? smallBtn("Reverse", act(`/api/p2p/bills/${d.id}/reverse`, { reason: "Reversed from UI" })) : null
        ].filter(Boolean))]),
      "No server bills yet. Pick an open GRN/SES item below, Simulate (3-way match), then create + Post."));
    const form = el("div", "form-row");
    const vendOpts = (vendR.data.rows || []).map((v) => [v.id, v.code + " · " + v.name]);
    spField(form, "billVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Vendor first"]]);
    const openOpts = open.map((o, i) => [String(i),
      o.source + " " + (o.grnNumber || o.sesNumber || "") + " · " + o.shortText +
      " · open " + o.openQty + " " + o.uom]);
    spField(form, "billOpenIdx", "Open GRN / SES Item *", "text", "",
      openOpts.length ? openOpts : [["", "Post a GRN/SES first"]]);
    spField(form, "vendorInvoiceNo", "Vendor Invoice No *");
    spField(form, "vendorInvoiceDate", "Vendor Invoice Date *", "date", "");
    spField(form, "billQty", "Qty (blank = full open)", "number", "");
    spField(form, "billRate", "Rate ₹/unit (blank = PO rate)", "number", "");
    spField(form, "retentionPercent", "Retention %", "number", "");
    spField(form, "advanceRecovery", "Advance Recovery ₹", "number", "");
    const simOut = el("div", ""); simOut.id = "billSimOut";
    const billBody = () => {
      const o = open[Number(spVal("billOpenIdx"))] || {};
      return { companyId, vendorId: spVal("billVendorId"),
        vendorInvoiceNo: spVal("vendorInvoiceNo"), vendorInvoiceDate: spVal("vendorInvoiceDate"),
        retentionPercent: spVal("retentionPercent") || null,
        advanceRecoveryPaise: toPaise(spVal("advanceRecovery") || 0),
        items: [{ grnItemId: o.grnItemId || null, sesItemId: o.sesItemId || null,
          qty: spVal("billQty") || undefined,
          unitPricePaise: spVal("billRate") ? toPaise(spVal("billRate")) : undefined }] };
    };
    const simBtn = el("button", "", "Simulate (3-way match)"); simBtn.type = "button";
    simBtn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/bills/simulate", { method: "POST", quiet: true,
        body: JSON.stringify(billBody()) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      const t = r2.data.totals;
      simOut.textContent = (r2.data.willBlock ? "WILL BLOCK [" + r2.data.blockReasons.join(",") + "] · " : "Clean · ")
        + "Basic " + money(t.basicPaise) + " · GST " + money(t.gstPaise)
        + " (CGST " + money(t.cgstPaise||0) + " · SGST " + money(t.sgstPaise||0) + " · IGST " + money(t.igstPaise||0) + ")"
        + " · TDS " + money(t.tdsPaise) + " · Retention " + money(t.retentionPaise)
        + " · Net payable " + money(t.netPayablePaise) + " · Due " + r2.data.dueDate
        + (r2.data.warnings.length ? " · " + r2.data.warnings.join(" ") : "");
    });
    const btn = el("button", "primary", "Create Bill (draft)"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/bills", { method: "POST", quiet: true,
        body: JSON.stringify(billBody()) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Bill draft " + r2.data.bill.tmpNumber + " created"
        + (r2.data.willBlock ? " (will BLOCK: " + r2.data.bill.blockReasons.join(",") + ")" : "")
        + ". Post it from the table.";
      renderPurchase();
    });
    form.append(simBtn, btn); bodyNode.append(form, simOut);
    return;
  }

  if (tab === "serverNotes") {
    const [listR, billR, vendR] = await Promise.all([
      api("/api/p2p/notes?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/bills?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [];
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + " server notes (DN/CN/SUB) · Draft → Submitted → Approved (Approver, not creator) → Posted";
    bodyNode.append(dataTable(
      [{ label: "NOTE" }, { label: "TYPE" }, { label: "VENDOR" }, { label: "BASIC" }, { label: "GST REV" },
       { label: "TOTAL" }, { label: "REASON" }, { label: "STATUS" }, { label: "" }],
      docs.map((d) => [d.number || d.tmpNumber, d.docType, d.vendorName || "",
        money(d.basicPaise), money(d.gstPaise), money(d.totalPaise), d.reason, d.status,
        actionCell([d.status === "DRAFT" ? smallBtn("Submit", act(`/api/p2p/notes/${d.id}/submit`)) : null,
          d.status === "SUBMITTED" ? smallBtn("Approve", act(`/api/p2p/notes/${d.id}/approve`)) : null,
          d.status === "APPROVED" ? smallBtn("Post", act(`/api/p2p/notes/${d.id}/post`)) : null,
          d.status === "POSTED" ? smallBtn("Reverse", act(`/api/p2p/notes/${d.id}/reverse`)) : null
        ].filter(Boolean))]),
      "No server notes yet. Create a DN/CN/SUB against a posted bill below."));
    const bills = (billR.data.rows || []).filter((b) => ["POSTED", "RELEASED", "PARTIALLY_PAID", "PAID"].includes(b.status));
    const billItems = [];
    bills.forEach((b) => (b.items || []).forEach((it) => billItems.push(
      { bill: b, item: it })));
    const form = el("div", "form-row");
    spField(form, "noteType", "Note Type *", "text", "",
      [["DN-PRICE", "DN-PRICE (rate diff)"], ["DN-QTY", "DN-QTY (short qty)"],
       ["DN-RET", "DN-RET (return after bill)"], ["CN-PRICE", "CN-PRICE (vendor credit)"],
       ["SUB-DR", "SUB-DR (rate hike, payable up)"], ["SUB-CR", "SUB-CR (payable down)"]]);
    const vendOpts = (vendR.data.rows || []).map((v) => [v.id, v.code + " · " + v.name]);
    spField(form, "noteVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Vendor first"]]);
    spField(form, "noteBillItemIdx", "Bill Item *", "text", "",
      billItems.length ? billItems.map((x, i) => [String(i),
        (x.bill.number || x.bill.tmpNumber) + " · " + x.item.shortText + " · qty " + x.item.qty])
        : [["", "Post a Bill first"]]);
    spField(form, "noteQty", "Qty", "number", "1");
    spField(form, "noteRate", "Rate ₹/unit *", "number", "");
    spField(form, "noteGst", "GST %", "number", "18");
    spField(form, "noteReason", "Reason *");
    const btn = el("button", "primary", "Create Note (draft)"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const x = billItems[Number(spVal("noteBillItemIdx"))] || {};
      const r2 = await api("/api/p2p/notes", { method: "POST", quiet: true, body: JSON.stringify({
        companyId, vendorId: spVal("noteVendorId"), docType: spVal("noteType"),
        reason: spVal("noteReason"),
        items: [{ billItemId: x.item && x.item.id, qty: spVal("noteQty") || "1",
          unitPricePaise: toPaise(spVal("noteRate") || 0), gstRatePercent: spVal("noteGst") || "0" }] }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Note draft " + r2.data.note.tmpNumber + " created. Submit → Approve → Post.";
      renderPurchase();
    });
    form.append(btn); bodyNode.append(form);
    return;
  }

  if (tab === "serverPayments") {
    const [listR, billR, advR, vendR] = await Promise.all([
      api("/api/p2p/payments?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/bills/open-for-payment?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/payments/open-advances?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true }),
      api("/api/p2p/vendors?companyId=" + encodeURIComponent(companyId) + "&pageSize=100", { quiet: true })]);
    if (!listR.res.ok) return showErr(listR.data, listR.res);
    const docs = listR.data.rows || [], openBills = billR.data.rows || [], advances = advR.data.rows || [];
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + " server payments · 3-step Maker → Checker → Approver · open bills: "
      + openBills.length + " · open advances: " + advances.length;
    bodyNode.append(dataTable(
      [{ label: "PAYMENT" }, { label: "TYPE" }, { label: "VENDOR" }, { label: "AMOUNT" }, { label: "TDS" },
       { label: "NET CASH" }, { label: "ADV BALANCE" }, { label: "UTR" }, { label: "STATUS" }, { label: "" }],
      docs.map((d) => [d.number || d.tmpNumber, d.docType, d.vendorName || "",
        money(d.amountPaise), money(d.tdsPaise), money(d.netCashPaise),
        d.docType === "PAY-ADV" ? money(d.advanceBalancePaise) : "—", d.utrNo || "—", d.status,
        actionCell([d.status === "DRAFT" ? smallBtn("Submit", act(`/api/p2p/payments/${d.id}/submit`)) : null,
          d.status === "SUBMITTED" ? smallBtn("Check", act(`/api/p2p/payments/${d.id}/check`)) : null,
          d.status === "CHECKED" ? smallBtn("Approve", act(`/api/p2p/payments/${d.id}/approve`)) : null,
          d.status === "APPROVED" ? smallBtn("Post", act(`/api/p2p/payments/${d.id}/post`)) : null,
          d.status === "POSTED" ? smallBtn("Clear", act(`/api/p2p/payments/${d.id}/clear`)) : null,
          d.status === "POSTED" ? smallBtn("Reverse", act(`/api/p2p/payments/${d.id}/reverse`)) : null
        ].filter(Boolean))]),
      "No server payments yet. Create advance / bill payment / 0-cash advance adjustment below."));
    const form = el("div", "form-row");
    spField(form, "payType", "Payment Type *", "text", "",
      [["PAY-BILL", "PAY-BILL (against bill)"], ["PAY-ADV", "PAY-ADV (advance)"],
       ["PAY-ONACC", "PAY-ONACC (on account)"], ["PAY-ADV-ADJ", "PAY-ADV-ADJ (0-cash clearing)"]]);
    const vendOpts = (vendR.data.rows || []).map((v) => [v.id, v.code + " · " + v.name]);
    spField(form, "payVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Vendor first"]]);
    spField(form, "payAmount", "Amount ₹ *", "number", "");
    spField(form, "payMode", "Mode", "text", "",
      [["NEFT", "NEFT"], ["RTGS", "RTGS"], ["IMPS", "IMPS"], ["UPI", "UPI"], ["CHEQUE", "CHEQUE"], ["CASH", "CASH"], ["CLEARING", "CLEARING (0-cash)"]]);
    spField(form, "payUtr", "UTR / Instrument No");
    spField(form, "payBank", "Bank Ledger Name", "text", "HDFC Bank");
    spField(form, "payTdsRate", "TDS % (advance)", "number", "");
    spField(form, "payBillIdx", "Open Bill (PAY-BILL / ADV-ADJ)", "text", "",
      openBills.length ? openBills.map((b, i) => [String(i),
        (b.number || b.tmpNumber) + " · " + (b.vendorName || "") + " · open " + money(b.openPaise)])
        : [["", "No open bills"]]);
    spField(form, "payAdvIdx", "Open Advance (ADV-ADJ)", "text", "",
      advances.length ? advances.map((a, i) => [String(i),
        (a.number || a.tmpNumber) + " · balance " + money(a.advanceBalancePaise)])
        : [["", "No open advances"]]);
    const btn = el("button", "primary", "Create Payment (draft)"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const type = spVal("payType"), amt = toPaise(spVal("payAmount") || 0);
      const allocs = [];
      if (type === "PAY-BILL" || type === "PAY-ADV-ADJ") {
        const b = openBills[Number(spVal("payBillIdx"))];
        if (b) allocs.push({ billId: b.id, amountPaise: amt });
      }
      if (type === "PAY-ADV-ADJ") {
        const a = advances[Number(spVal("payAdvIdx"))];
        if (a) allocs.push({ advancePaymentId: a.id, amountPaise: amt });
      }
      const r2 = await api("/api/p2p/payments", { method: "POST", quiet: true, body: JSON.stringify({
        companyId, vendorId: spVal("payVendorId"), docType: type, amountPaise: amt,
        mode: type === "PAY-ADV-ADJ" ? "CLEARING" : spVal("payMode"),
        utrNo: spVal("payUtr") || null, bankLedgerName: spVal("payBank"),
        tdsRatePercent: spVal("payTdsRate") || null, allocations: allocs }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Payment draft " + r2.data.payment.tmpNumber
        + " created. Submit → Check → Approve → Post.";
      renderPurchase();
    });
    form.append(btn); bodyNode.append(form);
    return;
  }

  if (tab === "p2pConfig") {
    const seedBtn = el("button", "primary", "Seed numbering / tolerance / approval defaults");
    seedBtn.type = "button";
    seedBtn.addEventListener("click", async () => {
      const { res, data } = await api("/api/p2p/config/seed-defaults",
        { method: "POST", quiet: true, body: JSON.stringify({ companyId }) });
      if (!res.ok) return showErr(data, res);
      status.textContent = "Defaults seeded (" + data.created + " created). Reloading…";
      renderPurchase();
    });
    bodyNode.append(seedBtn);
    const { res, data } = await api("/api/p2p/config?companyId=" + encodeURIComponent(companyId), { quiet: true });
    if (!res.ok) return showErr(data, res);
    status.textContent = "Plants: " + ((data.plants || []).join(", ") || "MAIN") + " · Numbering " + data.numbering.length +
      " · Tolerances " + data.tolerances.length + " · Approval rules " + data.approvalRules.length;
    bodyNode.append(el("h3", "", "Numbering (per company / branch / doc type / FY)"));
    bodyNode.append(dataTable([{ label: "BRANCH" }, { label: "DOC" }, { label: "FY" }, { label: "PREFIX" }, { label: "NEXT" }],
      data.numbering.map((n) => [branchName(n.branchId), n.docType, n.fy || "—", n.prefix, String(n.nextNumber)]),
      "No numbering yet — seed defaults (Approver/Admin)."));
    bodyNode.append(el("h3", "", "Tolerances (editable master, not hard-coded)"));
    bodyNode.append(dataTable([{ label: "KEY" }, { label: "%" }, { label: "AMOUNT (paise)" }, { label: "DAYS" }],
      data.tolerances.map((t) => [t.toleranceKey, t.percent ?? "—",
        t.amountPaise ?? "—", t.days ?? "—"]), "No tolerances yet."));
    bodyNode.append(el("h3", "", "Approval rules"));
    bodyNode.append(dataTable([{ label: "DOC" }, { label: "LEVEL" }, { label: "APPROVER" }],
      data.approvalRules.map((a) => [a.docType, String(a.level), a.approverRole]),
      "No approval rules yet."));
    const form = el("div", "form-row");
    spField(form, "tolKey", "Tolerance key", "text", "PRICE_VAR");
    spField(form, "tolPercent", "Percent", "number", "2");
    spField(form, "tolAmount", "Amount (paise)", "number", "50000");
    const save = el("button", "primary", "Save tolerance"); save.type = "button";
    save.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/config/tolerances", { method: "POST", quiet: true,
        body: JSON.stringify({ companyId, toleranceKey: spVal("tolKey"),
          percent: spVal("tolPercent") || null,
          amountPaise: spVal("tolAmount") ? Number(spVal("tolAmount")) : null }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Tolerance saved."; renderPurchase();
    });
    form.append(save); bodyNode.append(form);
    return;
  }

  const isVendor = tab === "serverVendors";
  const listPath = (isVendor ? "/api/p2p/vendors" : "/api/p2p/items")
    + "?companyId=" + encodeURIComponent(companyId) + "&pageSize=100";
  const { res, data } = await api(listPath, { quiet: true });
  if (!res.ok) return showErr(data, res);
  status.textContent = data.total + (isVendor ? " server vendors" : " server items") + " · plants: " + ((data.plants || []).join(", ") || "MAIN");
  if (isVendor) {
    bodyNode.append(dataTable(
      [{ label: "VENDOR" }, { label: "BRANCH" }, { label: "GSTIN / PAN" }, { label: "MSME" }, { label: "BANK" }, { label: "APPROVAL" }, { label: "" }],
      data.rows.map((v) => [`${v.code} · ${v.name}`, branchName(v.branchId, v.plant), `${v.gstin || "—"} / ${v.pan || "—"}`,
        v.msme ? v.msmeType : "—", v.bankAccountMasked || "—", v.approvalStatus,
        v.approvalStatus === "PendingApproval"
          ? actionCell([smallBtn("Approve", async () => {
              const r2 = await api(`/api/p2p/vendors/${v.id}/approve`,
                { method: "POST", quiet: true, body: "{}" });
              if (!r2.res.ok) return showErr(r2.data, r2.res);
              renderPurchase();
            })]) : ""]),
      "No server vendors yet. Create below (Maker), then Checker/Approver approves."));
    const form = el("div", "form-row");
    spField(form, "name", "Vendor Name *");
    spField(form, "branchId", "Branch / Plant", "text", "", branchOptions);
    spField(form, "vendorGroup", "Vendor Group", "text", "DOMESTIC");
    spField(form, "address", "Address *"); spField(form, "city", "City");
    spField(form, "country", "Country (IN/US…)", "text", "IN");
    spField(form, "state", "State (IN *)", "text", "Maharashtra"); spField(form, "stateCode", "State Code (IN *)", "text", "27");
    spField(form, "pin", "PIN / Postal Code (IN *)"); spField(form, "pan", "PAN"); spField(form, "gstin", "GSTIN");
    spField(form, "regType", "GST Registration", "text", "", [["regular","Regular"],["composition","Composition"],["unregistered","Unregistered"],["sez","SEZ"],["import","Import"]]);
    spField(form, "udyam", "Udyam No. (MSME)"); spField(form, "msmeType", "MSME Type", "text", "", [["","Not MSME"],["micro","Micro"],["small","Small"],["medium","Medium"]]);
    spField(form, "tdsSection", "TDS Section"); spField(form, "terms", "Payment Terms (days)", "number", "30");
    spField(form, "bankName", "Bank Name"); spField(form, "beneficiary", "Beneficiary Name");
    spField(form, "bankAccount", "Bank Account (masked after save)");
    spField(form, "ifsc", "IFSC"); spField(form, "email", "Email", "email"); spField(form, "phone", "Mobile");
    const btn = el("button", "primary", "Create vendor (pending approval)"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/vendors", { method: "POST", quiet: true, body: JSON.stringify({
        companyId, branchId: spVal("branchId") || null, name: spVal("name"), vendorGroup: spVal("vendorGroup"),
        address: spVal("address"), city: spVal("city"), country: spVal("country") || "IN", state: spVal("state"),
        stateCode: spVal("stateCode"), pin: spVal("pin"), pan: spVal("pan"), gstin: spVal("gstin"),
        gstRegistrationType: spVal("regType"), msme: !!spVal("msmeType"),
        udyamNumber: spVal("udyam"), msmeType: spVal("msmeType") || null,
        tdsApplicable: !!spVal("tdsSection"), tdsSection: spVal("tdsSection"),
        paymentTermsDays: Number(spVal("terms") || 30), bankName: spVal("bankName"),
        beneficiaryName: spVal("beneficiary"), bankAccount: spVal("bankAccount"),
        ifsc: spVal("ifsc"), email: spVal("email"), phone: spVal("phone") }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Created " + r2.data.vendor.code + " (PendingApproval).";
      renderPurchase();
    });
    form.append(btn); bodyNode.append(form);
  } else {
    bodyNode.append(dataTable(
      [{ label: "ITEM" }, { label: "BRANCH" }, { label: "TYPE" }, { label: "HSN/SAC" }, { label: "UOM" }, { label: "GST %" }, { label: "ITC" }],
      data.rows.map((i) => [`${i.code} · ${i.name}`, branchName(i.branchId, i.plant), i.type, i.hsnSac, i.baseUom,
        String(i.gstRatePercent), i.itcEligibility]),
      "No server items yet. Create below."));
    const form = el("div", "form-row");
    spField(form, "name", "Item Name *");
    spField(form, "branchId", "Branch / Plant", "text", "", branchOptions);
    spField(form, "type", "Type", "text", "", [["stock","Stock"],["consumable","Consumable"],["service","Service"],["asset","Asset"],["project_material","Project material"]]);
    spField(form, "materialGroup", "Material Group *"); spField(form, "hsnSac", "HSN/SAC *");
    spField(form, "baseUom", "Base UoM", "text", "NOS"); spField(form, "purchaseUom", "Purchase UoM", "text", "NOS");
    spField(form, "gstRate", "GST Rate % *", "number", "18");
    spField(form, "itc", "ITC Eligibility", "text", "", [["eligible","Eligible"],["blocked_17_5","Blocked 17(5)"],["partial","Partial"]]);
    spField(form, "itcPercent", "ITC % (partial)", "number", "");
    spField(form, "valuation", "Valuation", "text", "", [["weighted_average","Weighted average"],["fifo","FIFO"],["standard","Standard"]]);
    spField(form, "storage", "Storage Location", "text", "MAIN");
    const btn = el("button", "primary", "Create item"); btn.type = "button";
    btn.addEventListener("click", async () => {
      const r2 = await api("/api/p2p/items", { method: "POST", quiet: true, body: JSON.stringify({
        companyId, branchId: spVal("branchId") || null, name: spVal("name"), type: spVal("type"),
        materialGroup: spVal("materialGroup"), hsnSac: spVal("hsnSac"),
        baseUom: spVal("baseUom"), purchaseUom: spVal("purchaseUom"),
        gstRatePercent: spVal("gstRate"), itcEligibility: spVal("itc"),
        itcPercent: spVal("itcPercent") || null, valuationMethod: spVal("valuation"),
        storageLocation: spVal("storage") }) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      status.textContent = "Created " + r2.data.item.code + ".";
      renderPurchase();
    });
    form.append(btn); bodyNode.append(form);
  }
}
function renderBalanceSheet() {
  const assetsNode = $("#bsAssets"), liabNode = $("#bsLiabilities");
  if (!assetsNode || !liabNode) return;
  const opts = reportOpts();
  const bs = balanceSheetAsOf(state, opts);
  const prevOpts = previousPeriod(opts);
  const prevBs = prevOpts ? balanceSheetAsOf(state, { ...prevOpts, to: prevOpts.to }) : null;
  const fill = (node, rows, extra) => {
    node.innerHTML = "";
    rows.forEach((r) => {
      const div = document.createElement("div");
      div.append(el("dt", "", r.name), el("dd", "", money(r.amount)));
      node.append(div);
    });
    if (extra) {
      const div = document.createElement("div");
      div.append(el("dt", "", extra.label), el("dd", "", money(extra.amount)));
      node.append(div);
    }
    if (!node.children.length) {
      const div = document.createElement("div");
      div.append(el("dt", "", "None"), el("dd", "", money(0)));
      node.append(div);
    }
  };
  fill(assetsNode, bs.assets, null);
  fill(liabNode, bs.liabilities, { label: "Retained earnings (P&L)", amount: bs.retained });
  $("#bsTotalAssets").textContent = money(bs.totalAssets);
  $("#bsTotalLiab").textContent = money(bs.totalLiabEquity);
  const note = $("#bsNote");
  note.textContent = (bs.balanced
    ? "✓ Balance sheet balances — Assets = Liabilities + Equity (incl. current profit)."
    : (opts.companyId || opts.projectId)
      ? "Filtered view: opening balances are included only in the all-companies view, so this may not balance."
      : "Balance sheet does not balance — check opening balances.") +
    (prevBs ? ` Previous period: Assets ${money(prevBs.totalAssets)}.` : "");
  note.className = "balance-note" + (bs.balanced ? "" : " warn");
}

/* ---------- Finance UI ---------- */
let financeTab = "coa";
let financeDialogContext = null;
function financeVal(key) { return $("#fin-" + key)?.value ?? ""; }
function renderFinance() {
  const tabsNode = $("#financeTabs"), bodyNode = $("#financeBody");
  if (!tabsNode || !bodyNode) return;
  tabsNode.innerHTML = "";
  FINANCE_TABS.forEach(([key, label]) => {
    const btn = el("button", "p2p-tab" + (financeTab === key ? " active" : ""), label);
    btn.type = "button";
    btn.addEventListener("click", () => { financeTab = key; renderFinance(); });
    tabsNode.append(btn);
  });
  bodyNode.innerHTML = "";
  const head = el("div", "panel-heading wrap");
  const titleWrap = el("div");
  const roles = state.users.map((u) => `${u.login}: ${financeRole(u.permission)}`).join(" · ");
  titleWrap.append(el("h2", "", FINANCE_TABS.find(([k]) => k === financeTab)[1]),
    el("p", "muted", `Central General Ledger · roles (display only, no login enforcement): ${roles}`));
  head.append(titleWrap);
  const actions = el("div", "actions");
  const newLabels = { coa: "＋ New group", periods: "＋ New FY", bank: "＋ Bank account",
    assets: "＋ Fixed asset", accruals: "＋ Accrual / Prepaid" };
  if (newLabels[financeTab]) {
    const btn = el("button", "primary", newLabels[financeTab]);
    btn.type = "button";
    btn.addEventListener("click", () => openFinanceDialog(financeTab));
    actions.append(btn);
  }
  if (financeTab === "coa") {
    const btn = el("button", "secondary", "＋ New ledger");
    btn.type = "button";
    btn.addEventListener("click", () => openLedgerDialog(null));
    actions.append(btn);
  }
  head.append(actions);
  bodyNode.append(head);

  if (financeTab === "coa") {
    const balances = ledgerBalances(true);
    const rows = [];
    const walk = (parentId, depth) => {
      state.accountGroups.filter((g) => g.parentId === parentId)
        .sort((a, b) => a.name.localeCompare(b.name)).forEach((g) => {
          rows.push([`${"— ".repeat(depth)}${g.name}`, g.parentId ? "Sub-group" : "Root",
            rootOfGroup(g.name) === g.name ? g.name : (g.root || ""), "", ""]);
          state.ledgers.filter((l) => l.groupId === g.id)
            .sort((a, b) => a.name.localeCompare(b.name)).forEach((l) => {
              const bal = balances.get(l.id) || 0;
              rows.push([`${"— ".repeat(depth + 1)}${l.name}`, "Ledger", l.group,
                { text: bal === 0 ? money(0) : `${money(Math.abs(bal))} ${bal > 0 ? "Dr" : "Cr"}`, right: true },
                l.active === false ? "Inactive" : "Active"]);
            });
          walk(g.id, depth + 1);
        });
    };
    walk("", 0);
    bodyNode.append(dataTable(
      [{ label: "ACCOUNT" }, { label: "TYPE" }, { label: "GROUP / ROOT" }, { label: "BALANCE", right: true }, { label: "STATUS" }],
      rows, "No chart of accounts yet."));
  } else if (financeTab === "periods") {
    const check = openingBalanceCheck(state);
    const note = el("p", "balance-note" + (check.balanced ? "" : " warn"),
      check.balanced
        ? `✓ Opening balances agree: Dr ${money(check.debit)} = Cr ${money(check.credit)}. FY can go live.`
        : `Opening balances do not agree: Dr ${money(check.debit)} vs Cr ${money(check.credit)} (difference ${money(Math.abs(check.diff))}). Fix ledger openings before go-live.`);
    bodyNode.append(note);
    bodyNode.append(dataTable(
      [{ label: "FINANCIAL YEAR" }, { label: "COMPANY" }, { label: "FROM" }, { label: "TO" }, { label: "STATUS" }],
      state.financialYears.map((fy) => [fy.label, companyById(fy.companyId)?.name || "—",
        fmtDate(fy.startDate), fmtDate(fy.endDate), fy.status]),
      "No financial years yet."));
    bodyNode.append(el("h3", "report-sub", "Accounting periods"));
    bodyNode.append(dataTable(
      [{ label: "PERIOD" }, { label: "COMPANY" }, { label: "FROM" }, { label: "TO" }, { label: "STATUS" }, { label: "" }],
      [...state.accountingPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((pr) => [
        pr.label, companyById(pr.companyId)?.name || "—", fmtDate(pr.startDate), fmtDate(pr.endDate), pr.status,
        actionCell(["Open", "Closed", "Locked"].filter((s) => s !== pr.status).map((s) =>
          smallBtn(s === "Open" ? "Reopen" : s, () => {
            try { setPeriodStatus(state, pr.id, s); save(); render(); } catch (err) { toast(err.message); }
          })))]),
      "No accounting periods yet."));
    /* Period lock (moved from the removed local P2P outstanding tab):
       blocks manual/Finance postings dated on/before the lock date. */
    const lockWrap = el("div", "p2p-lock");
    const lockLabel = el("label", "", "Period lock — block postings dated on/before ");
    const lockInput = document.createElement("input");
    lockInput.type = "date"; lockInput.id = "periodLockInput";
    lockInput.value = (state.periodLock && state.periodLock.lockedUpto) || "";
    const lockBtn = el("button", "secondary", "Save lock");
    lockBtn.type = "button";
    lockBtn.addEventListener("click", () => {
      if (!state.periodLock || typeof state.periodLock !== "object") state.periodLock = { lockedUpto: "" };
      state.periodLock.lockedUpto = lockInput.value;
      audit(state, "PeriodLock", "Settings", "", lockInput.value || "cleared");
      save(); toast(lockInput.value ? `Period locked up to ${lockInput.value}.` : "Period lock cleared.");
    });
    lockWrap.append(lockLabel, lockInput, lockBtn);
    bodyNode.append(lockWrap);
  } else if (financeTab === "bank") {
    bodyNode.append(dataTable(
      [{ label: "BANK ACCOUNT" }, { label: "BANK" }, { label: "ACCOUNT NO" }, { label: "LEDGER" }, { label: "" }],
      state.bankAccounts.map((b) => [b.name, b.bankName || "—", b.accountNo || "—",
        ledgerById(b.ledgerId)?.name || "—",
        actionCell([smallBtn("Import CSV", () => openFinanceDialog("bankImport", b)),
          smallBtn("Auto-match", () => {
            try { const n = autoMatchBank(state, b.id); save(); render(); toast(`${n} statement line(s) matched.`); }
            catch (err) { toast(err.message); }
          })])]),
      "No bank accounts yet."));
    state.bankAccounts.forEach((b) => {
      const summary = brsSummary(state, b.id);
      bodyNode.append(el("h3", "report-sub", `BRS — ${b.name}`));
      const dl = el("dl", "summary-list");
      [["Book balance", summary.bookBalance], ["Statement balance (imported lines)", summary.statementBalance],
       ["Difference (book − statement)", summary.difference],
       [`Unmatched statement lines (${summary.unmatchedStatementCount})`, summary.unmatchedStatementAmount],
       [`Unmatched book entries (${summary.unmatchedBookCount})`, summary.unmatchedBookAmount]]
        .forEach(([label, value]) => {
          const div = document.createElement("div");
          div.append(el("dt", "", label), el("dd", "", money(value)));
          dl.append(div);
        });
      bodyNode.append(dl);
      const lines = state.bankStatements.filter((l) => l.bankAccountId === b.id);
      if (lines.length) {
        bodyNode.append(dataTable(
          [{ label: "DATE" }, { label: "DESCRIPTION" }, { label: "AMOUNT", right: true }, { label: "STATUS" }, { label: "" }],
          lines.map((l) => [fmtDate(l.date), l.description, { text: money(l.amount), right: true }, l.status,
            actionCell([l.status === "Matched"
              ? smallBtn("Unmatch", () => { manualMatchBank(state, l.id, ""); save(); render(); })
              : smallBtn("Match", () => openFinanceDialog("bankMatch", l))])]),
          "No statement lines."));
      }
    });
  } else if (financeTab === "gst") {
    const gst = gstFinanceSummary(state, {});
    const dl = el("dl", "summary-list");
    [["Input CGST", gst.input.cgst], ["Input SGST", gst.input.sgst], ["Input IGST", gst.input.igst],
     ["Input GST (legacy)", gst.input.legacy], ["Total input credit", gst.totalInput],
     ["Output CGST", gst.output.cgst], ["Output SGST", gst.output.sgst], ["Output IGST", gst.output.igst],
     ["Output GST / GST Payable (legacy)", gst.output.legacy], ["Total output liability", gst.totalOutput],
     ["Net GST payable / (credit carry-forward)", gst.netPayable]]
      .forEach(([label, value]) => {
        const div = document.createElement("div");
        div.append(el("dt", "", label), el("dd", "", money(value)));
        dl.append(div);
      });
    bodyNode.append(dl);
    const row = el("div", "data-actions");
    const setOffBtn = el("button", "primary", "Post GST set-off journal");
    setOffBtn.type = "button";
    setOffBtn.addEventListener("click", () => openFinanceDialog("gstSetOff"));
    const challanBtn = el("button", "secondary", "Pay GST challan");
    challanBtn.type = "button";
    challanBtn.addEventListener("click", () => openFinanceDialog("gstChallan"));
    const gstr1Btn = el("button", "secondary", "Export GSTR-1 data CSV");
    gstr1Btn.type = "button";
    gstr1Btn.addEventListener("click", () => {
      download("nexora-gstr1.csv", toCsv([["Date", "Voucher", "Party", "Taxable", "GST Rate %", "GST", "Total"],
        ...gstr1Rows(state, {}).map((r) => [r.date, r.number, r.party, rupees(r.taxable), r.gstRate, rupees(r.gst), rupees(r.total)])]),
        "text/csv;charset=utf-8;");
      toast("GSTR-1 data exported (summary of entered data).");
    });
    const gstr3bBtn = el("button", "secondary", "Export GSTR-3B summary CSV");
    gstr3bBtn.type = "button";
    gstr3bBtn.addEventListener("click", () => {
      const s = gstr3bSummary(state, {});
      download("nexora-gstr3b.csv", toCsv([["Particulars", "Amount"],
        ["Outward taxable supplies", rupees(s.outwardTaxable)], ["Output GST", rupees(s.outputGst)],
        ["Input GST credit", rupees(s.inputGst)], ["Net GST payable", rupees(s.netPayable)]]),
        "text/csv;charset=utf-8;");
      toast("GSTR-3B summary exported (summary of entered data).");
    });
    row.append(setOffBtn, challanBtn, gstr1Btn, gstr3bBtn);
    bodyNode.append(row);
    bodyNode.append(el("p", "muted small-note",
      "Set-off posts Dr Output GST / Cr Input GST component-wise (CGST/SGST/IGST/legacy). GST figures summarise entered data; Nexora does not file returns."));
  } else if (financeTab === "tds") {
    const tds = tdsFinanceSummary(state, {});
    bodyNode.append(dataTable(
      [{ label: "SECTION" }, { label: "ENTRIES", right: true }, { label: "TAXABLE", right: true }, { label: "TDS", right: true }],
      tds.sections.map((s) => [s.section, { text: String(s.count), right: true },
        { text: money(s.taxable), right: true }, { text: money(s.tds), right: true }]),
      "No TDS deductions recorded yet."));
    const dl = el("dl", "summary-list");
    [["TDS payable balance", tds.payableBalance], ["TDS receivable", tds.receivable]]
      .forEach(([label, value]) => {
        const div = document.createElement("div");
        div.append(el("dt", "", label), el("dd", "", money(value)));
        dl.append(div);
      });
    bodyNode.append(dl);
    const row = el("div", "data-actions");
    const challanBtn = el("button", "primary", "Pay TDS challan");
    challanBtn.type = "button";
    challanBtn.addEventListener("click", () => openFinanceDialog("tdsChallan"));
    const exportBtn = el("button", "secondary", "Export 26Q data CSV");
    exportBtn.type = "button";
    exportBtn.addEventListener("click", () => {
      download("nexora-26q.csv", toCsv([["Date", "Vendor", "PAN", "Section", "Taxable", "Rate %", "TDS", "Invoice"],
        ...form26qRows(state, {}).map((r) => [r.date, r.vendor, r.pan, r.section, rupees(r.taxable), r.rate, rupees(r.tds), r.invoice])]),
        "text/csv;charset=utf-8;");
      toast("26Q data exported (summary of entered data).");
    });
    row.append(challanBtn, exportBtn);
    bodyNode.append(row);
    if (state.taxChallans.length) {
      bodyNode.append(el("h3", "report-sub", "Tax challans / set-offs"));
      bodyNode.append(dataTable(
        [{ label: "DATE" }, { label: "TYPE" }, { label: "CHALLAN NO" }, { label: "SECTION" }, { label: "AMOUNT", right: true }, { label: "" }],
        state.taxChallans.map((c) => [fmtDate(c.date), c.type, c.challanNo || "—", c.section || "—",
          { text: money(c.amount), right: true },
          actionCell([c.journalRef ? journalButton(c.journalRef) : null])]),
        "No challans yet."));
    }
  } else if (financeTab === "assets") {
    bodyNode.append(dataTable(
      [{ label: "ASSET" }, { label: "CATEGORY" }, { label: "PURCHASED" }, { label: "METHOD" },
       { label: "COST", right: true }, { label: "ACCUM. DEP.", right: true }, { label: "NBV", right: true }, { label: "STATUS" }],
      state.fixedAssets.map((a) => [`${a.code} · ${a.name}`, a.category, fmtDate(a.purchaseDate),
        a.method === "WDV" ? `WDV ${a.rate}%` : `SLM ${a.lifeYears ? a.lifeYears + " yrs" : a.rate + "%"}`,
        { text: money(a.cost), right: true },
        { text: money(a.accumulatedDepreciation), right: true },
        { text: money(assetNbv(a)), right: true }, a.status]),
      "No fixed assets registered yet."));
    const row = el("div", "data-actions");
    const runBtn = el("button", "primary", "Run depreciation");
    runBtn.type = "button";
    runBtn.addEventListener("click", () => openFinanceDialog("depreciation"));
    row.append(runBtn);
    bodyNode.append(row);
    bodyNode.append(el("p", "muted small-note",
      "Depreciation run posts Dr Depreciation Expense / Cr Accumulated Depreciation (voucher type Depreciation). Registering an asset does not post its purchase — buy it through Purchase (Fixed Asset item) or a payment voucher."));
  } else if (financeTab === "accruals") {
    const due = dueAccruals(state);
    if (due.length) bodyNode.append(el("p", "balance-note warn",
      `${due.length} accrual(s) due for auto-reversal on/before today.`));
    bodyNode.append(dataTable(
      [{ label: "NUMBER" }, { label: "TYPE" }, { label: "DATE" }, { label: "NARRATION" },
       { label: "AMOUNT", right: true }, { label: "REVERSAL DATE" }, { label: "STATUS" }, { label: "" }],
      state.accruals.map((a) => [a.number, a.type, fmtDate(a.date), a.narration,
        { text: money(a.amount), right: true }, a.reversalDate ? fmtDate(a.reversalDate) : "—", a.status,
        actionCell([journalButton(a.journalRef),
          a.status === "Open" ? smallBtn("Reverse now", () => {
            try { reverseAccrual(state, a.id, todayISO()); save(); render(); toast("Accrual reversed."); }
            catch (err) { toast(err.message); }
          }) : null])]),
      "No accruals yet."));
  } else if (financeTab === "yearend") {
    bodyNode.append(dataTable(
      [{ label: "FINANCIAL YEAR" }, { label: "COMPANY" }, { label: "STATUS" }, { label: "" }],
      state.financialYears.map((fy) => [fy.label, companyById(fy.companyId)?.name || "—", fy.status,
        actionCell([fy.status === "Open" ? smallBtn("Close FY", () => openFinanceDialog("yearEnd", fy)) : null])]),
      "No financial years yet."));
    if (state.yearEndClosings.length) {
      bodyNode.append(el("h3", "report-sub", "Closings"));
      bodyNode.append(dataTable(
        [{ label: "DATE" }, { label: "COMPANY" }, { label: "PROFIT / (LOSS)", right: true }, { label: "OPENING BALANCES CARRIED" }, { label: "" }],
        state.yearEndClosings.map((c) => [fmtDate(c.date), companyById(c.companyId)?.name || "—",
          { text: money(c.profit), right: true },
          c.openingBalances.map((o) => `${o.name} ${money(o.balance)} ${o.type}`).join("; ") || "—",
          actionCell([journalButton(c.journalRef)])]),
        "No closings yet."));
    }
    bodyNode.append(el("p", "muted small-note",
      "Closing posts P&L balances to Retained Earnings (voucher type Closing), locks the FY periods and creates the next FY. Balance-sheet opening balances are snapshotted above; reports are date-filtered, so next-FY trial balance starts from carried balances."));
  }
}
function openFinanceDialog(kind, existing) {
  const fields = $("#financeFields");
  fields.innerHTML = "";
  $("#financeError").textContent = "";
  const titles = { coa: "New account group", periods: "New financial year", bank: "Bank account",
    bankImport: "Import bank statement CSV", bankMatch: "Match statement line",
    gstSetOff: "GST set-off", gstChallan: "GST challan payment", tdsChallan: "TDS challan payment",
    assets: "Fixed asset", depreciation: "Run depreciation", accruals: "Accrual / Prepaid / Provision",
    yearEnd: "Close financial year" };
  $("#financeDialogTitle").textContent = titles[kind] || "Finance";
  $("#financeSubmit").textContent = "Save";
  const companyOptions = state.companies.map((c) => ({ value: c.id, label: c.name }));
  const projectOptions = [{ value: "", label: "No project" },
    ...state.projects.map((p) => ({ value: p.id, label: p.name }))];
  const bankLedgerOptions = state.ledgers.filter((l) => CASH_BANK_GROUPS.has(l.group))
    .map((l) => ({ value: l.id, label: l.name }));
  const expenseOptions = state.ledgers.filter((l) => rootOfLedger(state, l) === "Expenses")
    .map((l) => ({ value: l.id, label: l.name }));
  const F = (key, label, type, options, value) => fieldHtml(fields, key, label, type, options, value, "fin");
  if (kind === "coa") {
    F("name", "Group Name *", "text", null, "");
    F("parentId", "Parent Group", "select",
      state.accountGroups.map((g) => ({ value: g.id, label: g.parentId ? `${g.root} / ${g.name}` : g.name })),
      "group-root-assets");
  } else if (kind === "periods") {
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("startYear", "FY Start Year (April)", "number", null, fyStartYear(todayISO()) + 1);
  } else if (kind === "bank") {
    F("name", "Account Name *", "text", null, "");
    F("bankName", "Bank Name", "text", null, "");
    F("accountNo", "Account No", "text", null, "");
    F("ifsc", "IFSC", "text", null, "");
    F("ledgerId", "GL Ledger", "select", bankLedgerOptions, bankLedgerOptions[0]?.value);
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
  } else if (kind === "bankImport") {
    const wrap = el("div", "master-field span-2");
    const lab = el("label", "", "Paste CSV: Date,Description,Debit,Credit (or Date,Description,Amount)");
    lab.htmlFor = "fin-csvText";
    const area = document.createElement("textarea");
    area.id = "fin-csvText"; area.rows = 8;
    area.placeholder = "2026-12-01,Customer receipt,,50000\n2026-12-05,Office rent,25000,";
    wrap.append(lab, area);
    fields.append(wrap);
    const fileWrap = el("div", "master-field span-2");
    const fileLab = el("label", "", "…or choose a CSV file");
    fileLab.htmlFor = "fin-csvFile";
    const file = document.createElement("input");
    file.type = "file"; file.id = "fin-csvFile"; file.accept = ".csv,text/csv";
    file.addEventListener("change", () => {
      const chosen = file.files[0];
      if (chosen) chosen.text().then((text) => { area.value = text; });
    });
    fileWrap.append(fileLab, file);
    fields.append(fileWrap);
  } else if (kind === "bankMatch") {
    const account = state.bankAccounts.find((b) => b.id === existing.bankAccountId);
    F("voucherId", "Book entry (same amount)", "select",
      bankBookEntries(state, account).filter((e) => e.amount === existing.amount)
        .map((e) => ({ value: e.voucherId, label: `${e.number} · ${fmtDate(e.date)} · ${money(e.amount)}` })), "");
  } else if (kind === "gstSetOff") {
    F("date", "Set-off Date", "date", null, todayISO());
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("projectId", "Project", "select", projectOptions, "");
  } else if (kind === "gstChallan" || kind === "tdsChallan") {
    F("date", "Payment Date", "date", null, todayISO());
    F("amount", "Amount (₹)", "number", null, "");
    F("challanNo", "Challan No", "text", null, "");
    if (kind === "tdsChallan") F("section", "TDS Section", "text", null, "");
    F("bankLedgerId", "Bank/Cash Ledger", "select", bankLedgerOptions, bankLedgerOptions[0]?.value);
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("projectId", "Project", "select", projectOptions, "");
  } else if (kind === "assets") {
    F("name", "Asset Name *", "text", null, "");
    F("code", "Code", "text", null, "");
    F("category", "Category", "text", null, "Plant & Machinery");
    F("purchaseDate", "Purchase Date", "date", null, todayISO());
    F("cost", "Cost (₹)", "number", null, "");
    F("salvageValue", "Salvage Value (₹)", "number", null, 0);
    F("method", "Method", "select", opts(["SLM", "WDV"]), "SLM");
    F("lifeYears", "Useful Life (years, SLM)", "number", null, 5);
    F("rate", "Rate % (WDV)", "number", null, 15);
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("projectId", "Project", "select", projectOptions, "");
  } else if (kind === "depreciation") {
    F("date", "Depreciation Date", "date", null, todayISO());
    F("months", "Months", "number", null, 1);
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("projectId", "Project", "select", projectOptions, "");
  } else if (kind === "accruals") {
    F("type", "Type", "select", opts(["Provision", "Accrual", "Prepaid"]), "Provision");
    F("date", "Date", "date", null, todayISO());
    F("amount", "Amount (₹)", "number", null, "");
    F("narration", "Narration", "text", null, "");
    F("expenseLedgerId", "Expense Ledger (provision/accrual)", "select", expenseOptions, expenseOptions[0]?.value);
    F("bankLedgerId", "Bank/Cash Ledger (prepaid)", "select", bankLedgerOptions, bankLedgerOptions[0]?.value);
    F("reversalDate", "Auto-reversal Date", "date", null, "");
    F("companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    F("projectId", "Project", "select", projectOptions, "");
  } else if (kind === "yearEnd") {
    F("date", "Closing Date", "date", null, existing.endDate);
    const wrap = el("div", "master-field span-2");
    wrap.append(el("p", "hint",
      `Close FY ${existing.label}? P&L balances move to Retained Earnings, periods lock, next FY is created. This cannot be undone except by reversal journal.`));
    fields.append(wrap);
  }
  financeDialogContext = { kind, existingId: existing?.id || null };
  $("#financeDialog").showModal();
}
function submitFinanceDialog() {
  const ctx = financeDialogContext;
  if (!ctx) return;
  try {
    if (ctx.kind === "coa") createAccountGroup(state, { name: financeVal("name"), parentId: financeVal("parentId") });
    else if (ctx.kind === "periods") createFinancialYear(state, { companyId: financeVal("companyId"), startYear: financeVal("startYear") });
    else if (ctx.kind === "bank") createBankAccount(state, { name: financeVal("name"), bankName: financeVal("bankName"),
      accountNo: financeVal("accountNo"), ifsc: financeVal("ifsc"), ledgerId: financeVal("ledgerId"),
      companyId: financeVal("companyId") });
    else if (ctx.kind === "bankImport") importBankStatement(state, { bankAccountId: ctx.existingId, csvText: financeVal("csvText") });
    else if (ctx.kind === "bankMatch") manualMatchBank(state, ctx.existingId, financeVal("voucherId"));
    else if (ctx.kind === "gstSetOff") gstSetOff(state, { date: financeVal("date"),
      companyId: financeVal("companyId"), projectId: financeVal("projectId") });
    else if (ctx.kind === "gstChallan" || ctx.kind === "tdsChallan") payTaxChallan(state, {
      type: ctx.kind === "gstChallan" ? "GST" : "TDS", date: financeVal("date"),
      amount: toPaise(financeVal("amount")), challanNo: financeVal("challanNo"), section: financeVal("section"),
      bankLedgerId: financeVal("bankLedgerId"), companyId: financeVal("companyId"),
      projectId: financeVal("projectId") });
    else if (ctx.kind === "assets") createFixedAsset(state, { name: financeVal("name"), code: financeVal("code"),
      category: financeVal("category"), purchaseDate: financeVal("purchaseDate"), cost: toPaise(financeVal("cost")),
      salvageValue: toPaise(financeVal("salvageValue")), method: financeVal("method"),
      lifeYears: financeVal("lifeYears"), rate: financeVal("rate"),
      companyId: financeVal("companyId"), projectId: financeVal("projectId") });
    else if (ctx.kind === "depreciation") runDepreciation(state, { date: financeVal("date"),
      months: financeVal("months"), companyId: financeVal("companyId"), projectId: financeVal("projectId") });
    else if (ctx.kind === "accruals") createAccrual(state, { type: financeVal("type"), date: financeVal("date"),
      amount: toPaise(financeVal("amount")), narration: financeVal("narration"),
      expenseLedgerId: financeVal("expenseLedgerId"), bankLedgerId: financeVal("bankLedgerId"),
      reversalDate: financeVal("reversalDate"), companyId: financeVal("companyId"),
      projectId: financeVal("projectId") });
    else if (ctx.kind === "yearEnd") closeFinancialYear(state, { fyId: ctx.existingId, date: financeVal("date") });
    save(); render();
    $("#financeDialog").close();
    toast("Saved.");
  } catch (err) {
    $("#financeError").textContent = err.message;
  }
}


init();

/* Exposed for automated tests (read-only helpers + state snapshot). */
window.Nexora = {
  get state() { return state; },
  setState(next) { state = withStateDefaults(next); },
  finance: { postJournal, createFinancialYear, setPeriodStatus, openingBalanceCheck,
    createAccountGroup, createBankAccount, importBankStatement, parseBankCsv,
    autoMatchBank, manualMatchBank, brsSummary, gstFinanceSummary, gstSetOff,
    gstr1Rows, gstr3bSummary, tdsFinanceSummary, payTaxChallan, form26qRows,
    createFixedAsset, depreciationAmount, assetNbv, runDepreciation,
    createAccrual, reverseAccrual, dueAccruals, closeFinancialYear, financeRole,
    trialBalanceRows, profitLossData, balanceSheetAsOf, cashFlowData, dayBookRows,
    groupSummaryRows, ledgerStatement, reportCsv, entriesFor, rootOfLedger,
    ensureFinanceDefaults, balanceSheet, verifyBooks },
  d3: { loadD3, d3LocalExecutive, d3LocalController, d3LocalApprovals, D3_KINDS },
  sanitizeState, validateImport, reverseVoucher, validateManualVoucher, softDeleteMaster,
  balanceSheet, verifyBooks, checkPeriodLock,
  toPaise, fromPaise, roundPaise, money, isControlLedger, sampleState, emptyState, vouchersFor, taxSummary,
  ledgerBalances, voucherEntries, validateCompany, validateProject,
  validateUser, passwordPolicyError, hashPassword
};
/* Legacy alias for older backups/tests; storage keys are unchanged. */
window.LedgerFlow = window.Nexora;

/* ---- Server API panel: cookie session, CSRF on every POST, no books in localStorage ---- */
(function () {
  let csrfToken = "";
  let currentUser = null;
  const $ = (id) => document.getElementById(id);
  const status = (m) => { const el = $("apiStatus"); if (el) el.textContent = m; };
  const base = () => ($("apiUrl").value || "").replace(/\/$/, "");
  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json" };
    if (["POST", "PATCH", "DELETE"].includes(opts.method || "GET") && csrfToken) headers["X-CSRF-Token"] = csrfToken;
    let res;
    try { res = await fetch(base() + path, { ...opts, headers, credentials: "include" }); }
    catch { if (!opts.quiet) status("Server unreachable — free instance may be waking up (~50s). Try again."); throw new Error("unreachable"); }
    const data = await res.json().catch(() => ({}));
    if (opts.quiet) { /* D3 dashboards handle their own messages */ }
    else if (res.status === 401) status("Session expired or wrong email/password. Please login again.");
    else if (res.status === 423) status("Account locked after too many wrong passwords. Wait 15 minutes.");
    else if (!res.ok) status(data.error || ("Request failed (" + res.status + ")"));
    return { res, data };
  }
  /* Shared with D3 dashboards: same cookie session + CSRF handling.
     Books data is never stored in localStorage. */
  async function download(path, filename) {
    const res = await fetch(base() + path, { credentials: "include" });
    if (!res.ok) throw new Error("Download failed (" + res.status + ")");
    const blob = await res.blob();
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = filename || "download"; a.click(); URL.revokeObjectURL(a.href);
  }
  window.NexoraApi = { api, download, get user() { return currentUser; } };
  const initialView = window.location.hash.replace(/^#/, "");
  if (["executive", "controller", "approvals"].includes(initialView) &&
      window.Nexora && window.Nexora.d3) window.Nexora.d3.loadD3(initialView);
  document.addEventListener("DOMContentLoaded", () => {
    if (!$("apiLoginBtn")) return;
    $("apiLoginBtn").addEventListener("click", async () => {
      const { res, data } = await api("/auth/login", { method: "POST",
        body: JSON.stringify({ email: $("apiEmail").value.trim(), password: $("apiPassword").value }) });
      $("apiPassword").value = "";
      if (res.ok) { csrfToken = data.csrfToken || ""; currentUser = data.user || null;
        document.dispatchEvent(new CustomEvent("nexora-api-session"));
        status("Logged in as " + data.user.email + " (" + data.user.role + ")" +
          (data.user.mustChangePassword ? " — please change your bootstrap password." : "")); }
    });
    $("apiTbBtn").addEventListener("click", async () => {
      const c = await api("/companies");
      if (!c.res.ok || !c.data.companies.length) { if (c.res.ok) status("No company on server yet."); return; }
      const { res, data } = await api("/reports/trial-balance?companyId=" + encodeURIComponent(c.data.companies[0].id));
      if (!res.ok) return;
      const tb = data.trialBalance;
      $("apiTbRows").innerHTML = tb.rows.map((r) =>
        "<tr><td>" + r.ledger.replace(/[<>&"]/g, "") + "</td><td>" + r.group.replace(/[<>&"]/g, "") +
        '</td><td class="right">' + (r.balancePaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 }) + "</td></tr>").join("");
      status("Server TB Dr ₹" + (tb.totalDebitPaise / 100).toLocaleString("en-IN") +
        " = Cr ₹" + (tb.totalCreditPaise / 100).toLocaleString("en-IN"));
    });
    $("apiLogoutBtn").addEventListener("click", async () => {
      const { res } = await api("/auth/logout", { method: "POST", body: "{}" });
      if (res.ok) { csrfToken = ""; currentUser = null;
        document.dispatchEvent(new CustomEvent("nexora-api-session"));
        $("apiTbRows").innerHTML = ""; status("Logged out. Server session invalidated."); }
    });
  });
})();

