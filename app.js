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
  ["Inventory / WIP", "Current Assets", "Dr", ["Inventory - Stock in Hand"]],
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
  ["Depreciation Expense", "Indirect Expenses", "Dr", []],
  ["Interest Expense", "Indirect Expenses", "Dr", []],
  ["Admin Expenses", "Indirect Expenses", "Dr", []],
  ["Rounding Difference", "Indirect Expenses", "Dr", []]
];
const FINANCE_TABS = [["coa", "Chart of Accounts"], ["periods", "Periods"],
  ["bank", "Bank & BRS"], ["gst", "GST"], ["tds", "TDS"],
  ["assets", "Fixed Assets"], ["accruals", "Accruals"], ["yearend", "Year-End"]];
const P2P_LEDGERS = [
  ["Trade Payables", "Sundry Creditors", "Cr"],
  ["GRNI - Goods Received Not Invoiced", "Current Liabilities", "Cr"],
  ["Inventory - Stock in Hand", "Current Assets", "Dr"],
  ["Input CGST", "Current Assets", "Dr"],
  ["Input SGST", "Current Assets", "Dr"],
  ["Input IGST", "Current Assets", "Dr"],
  ["Vendor Advance", "Loans & Advances", "Dr"],
  ["Purchase Price Variance", "Indirect Expenses", "Dr"],
  ["Purchases", "Direct Expenses", "Dr"],
  ["Plant & Machinery", "Fixed Assets", "Dr"],
  ["Professional Fees", "Indirect Expenses", "Dr"]
];
const P2P_COLLECTIONS = ["vendors", "items", "purchaseRequisitions", "purchaseOrders",
  "grns", "vendorInvoices", "debitNotes", "vendorPayments", "auditTrail"];
/* P8: old localStorage P2P forms removed — Purchase is server-only.
   Legacy browser data moves via the Legacy Migration wizard tab. */
const PURCHASE_TABS = [
  ["p2pDashboard", "P2P Dashboard"], ["p2pReports", "P2P Reports (17)"],
  ["p2pWorklists", "P2P Worklists"],
  ["serverBranches", "Server Branches"], ["serverVendors", "Server Vendors"], ["serverItems", "Server Items"],
  ["serverPr", "Server PR"], ["serverPo", "Server PO"],
  ["serverGrn", "Server GRN"], ["serverSes", "Server SES / RA"], ["serverBills", "Server Bills"],
  ["serverNotes", "Server Notes (DN/CN)"], ["serverPayments", "Server Payments"],
  ["legacyMigration", "Legacy Migration"], ["p2pConfig", "P2P Config"]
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
  return withP2PDefaults({ version: 6, moneyUnit: "paise", ledgers: defaultLedgers(), vouchers: [], companies, projects,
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
  const st = withP2PDefaults({ version: 6, moneyUnit: "paise", ledgers, vouchers, companies, projects, users: seedUsers(companies, projects) });
  seedP2P(st);
  return st;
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
  return sanitizeP2P(raw, base);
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
  ensureTaxLedgers();
  ensureFinanceDefaults(state);
  renderFilterSelects();
  renderKpis();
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
  if (view === "ai") checkAiStatus();
  return view;
}
async function checkAiStatus() {
  const status = $("#aiStatus");
  if (!status) return;
  status.textContent = "Checking status…";
  try {
    const r = await fetch("https://erp-finance-dashboard.onrender.com/health");
    status.textContent = r.ok ? "MCP server is live ✓ (free tier may take ~1 minute to wake)" : "MCP server not responding";
  } catch { status.textContent = "MCP server not responding (it may be waking up — try again)"; }
}
async function aiAnswer(q) {
  const out = $("#aiAnswer");
  if (!q.trim()) { out.textContent = "Question liha."; return; }
  out.textContent = "Fetching from server… (free server waking asel tar ~1 minute)";
  try {
    if (!window.NexoraApi) throw new Error("API not ready");
    const c = await window.NexoraApi.api("/companies", { quiet: true });
    if (!c.res.ok) { out.textContent = c.res.status === 401 ? "Pahile Data page var server login kara, mag Ask vapra." : "Server error " + c.res.status; return; }
    const companyId = c.data.companies[0] && c.data.companies[0].id;
    const { res, data } = await window.NexoraApi.api("/api/assistant/ask", { method: "POST", quiet: true,
      body: JSON.stringify({ question: q, companyId }) });
    out.innerHTML = "";
    const meta = document.createElement("p"); meta.className = "muted";
    meta.textContent = `${data.period || ""} · Source: ${(data.source || []).join(", ") || "router"} · ${data.booksStatus || ""}`;
    out.append(meta);
    (data.blocks || []).forEach((b) => {
      const div = document.createElement("div"); div.className = "panel";
      const h = document.createElement("h3"); h.textContent = b.title; div.append(h);
      if (b.message) { const p = document.createElement("p"); p.textContent = b.message; div.append(p); }
      if (b.note) { const p = document.createElement("p"); p.className="muted"; p.textContent = b.note; div.append(p); }
      if (b.items) b.items.forEach((k) => { const p = document.createElement("p");
        p.textContent = `${k.label}: ${k.formatted || k.valuePaise || k.value} ${k.formula ? "(" + k.formula + ")" : ""}`; div.append(p); });
      if (b.chips) b.chips.forEach((chip) => { const btn = document.createElement("button");
        btn.className = "secondary"; btn.textContent = chip;
        btn.onclick = () => { $("#aiQuestion").value = chip; aiAnswer(chip); }; div.append(btn); });
      if (b.data) { const pre = document.createElement("pre");
        pre.textContent = JSON.stringify(b.data, null, 1).slice(0, 6000); div.append(pre); }
      out.append(div);
    });
    if (!res.ok && !(data.blocks || []).length) out.textContent = data.error || ("Error " + res.status);
  } catch (e) { out.textContent = "Server unreachable — waking asel, parat try kara."; }
}
function initAi() {
  const ask = $("#aiAsk"), q = $("#aiQuestion");
  if (ask) ask.addEventListener("click", () => { try { aiAnswer(q.value); } catch (e) { $("#aiAnswer").textContent = "Error: " + e.message; } });
  const trend = $("#aiTrend"); if (trend) trend.addEventListener("click", () => { q.value = "dashboard in trend"; aiAnswer(q.value); });
  const cf = $("#aiCashflow"); if (cf) cf.addEventListener("click", () => { q.value = "cashflow this month"; aiAnswer(q.value); });
  if (q) q.addEventListener("keydown", (e) => { if (e.key === "Enter") aiAnswer(q.value); });
  const copy = $("#aiCopy"), check = $("#aiCheck");
  if (check) check.addEventListener("click", checkAiStatus);
  if (copy) copy.addEventListener("click", async () => {
    const url = $("#aiUrl").textContent.trim();
    try { await navigator.clipboard.writeText(url); $("#aiCopyMsg").textContent = "Copied ✓"; }
    catch { $("#aiCopyMsg").textContent = url; }
  });
}
function viewFromHash() {
  return showView(window.location.hash.replace(/^#/, ""));
}

function init() {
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
  $("#closeP2PDialog")?.addEventListener("click", () => $("#p2pDialog").close());
  $("#closeFinanceDialog")?.addEventListener("click", () => $("#financeDialog").close());
  $("#financeForm")?.addEventListener("submit", (event) => { event.preventDefault(); submitFinanceDialog(); });
  ["#reportFrom", "#reportTo"].forEach((sel) => $(sel)?.addEventListener("change", renderReports));
  document.querySelectorAll("[data-report-export]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.dataset.reportExport;
      download(`nexora-${kind}.csv`, reportCsv(state, kind, reportOpts()), "text/csv;charset=utf-8;");
      toast("Report exported to CSV (opens in Excel).");
    }));
  $("#p2pForm")?.addEventListener("submit", (event) => { event.preventDefault(); submitP2PDialog(); });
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


/* ================= Procure-to-Pay (P2P) module =================
   Vendors are GLOBAL masters; company/project sit on documents.
   Only stock items post at GRN (Dr Inventory / Cr GRNI);
   expense & fixed-asset items post at vendor invoice.
   Posted documents are immutable: correction via debit note or reversal. */


function withP2PDefaults(st) {
  P2P_COLLECTIONS.forEach((key) => { if (!Array.isArray(st[key])) st[key] = []; });
  if (!st.periodLock || typeof st.periodLock !== "object") st.periodLock = { lockedUpto: "" };
  ensureP2PLedgers(st);
  ensureFinanceDefaults(st);
  return st;
}
function ensureP2PLedgers(st) {
  P2P_LEDGERS.forEach(([name, group, openingType]) => {
    if (!st.ledgers.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
      st.ledgers.push({ id: "ledger-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name, group, openingBalance: 0, openingType });
    }
  });
  if (!st.ledgers.some((l) => l.name === "TDS Payable")) {
    st.ledgers.push({ id: "ledger-tds-payable", name: "TDS Payable", group: "Duties & Taxes", openingBalance: 0, openingType: "Cr" });
  }
}
function sanitizeP2P(raw, base) {
  const st = withP2PDefaults(base);
  P2P_COLLECTIONS.forEach((key) => {
    if (Array.isArray(raw[key])) st[key] = raw[key].filter((d) => d && typeof d === "object");
  });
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
function p2pLedger(st, name) {
  ensureP2PLedgers(st);
  return st.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase());
}
function audit(st, action, docType, docId, detail) {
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
function vendorByIdIn(st, id) { return st.vendors.find((v) => v.id === id); }
function itemByIdIn(st, id) { return st.items.find((i) => i.id === id); }
function docLinesTotal(lines) { return round2(lines.reduce((s, l) => s + round2(l.qty * l.rate), 0)); }

function createVendor(st, data) {
  if (!str(data.name)) throw new Error("Vendor name is required.");
  if (data.gstin && !GSTIN_RE.test(str(data.gstin).toUpperCase())) throw new Error("Vendor GSTIN format looks invalid.");
  if (data.pan && !PAN_RE.test(str(data.pan).toUpperCase())) throw new Error("Vendor PAN format looks invalid.");
  const vendor = { id: data.id || uid(), code: str(data.code) || ("V" + String(st.vendors.length + 1).padStart(3, "0")),
    name: str(data.name), gstin: str(data.gstin).toUpperCase(), pan: str(data.pan).toUpperCase(),
    state: str(data.state), address: str(data.address), email: str(data.email), mobile: str(data.mobile),
    paymentTermsDays: Math.max(0, Math.floor(data.paymentTermsDays == null || data.paymentTermsDays === "" ? 30 : Number(data.paymentTermsDays) || 0)),
    tdsSection: str(data.tdsSection), tdsRate: Math.max(0, Number(data.tdsRate) || 0),
    bankName: str(data.bankName), bankAccount: str(data.bankAccount), ifsc: str(data.ifsc).toUpperCase(),
    status: data.status === "Inactive" ? "Inactive" : "Active" };
  const idx = st.vendors.findIndex((v) => v.id === vendor.id);
  if (idx >= 0) st.vendors[idx] = vendor; else st.vendors.push(vendor);
  audit(st, idx >= 0 ? "Update" : "Create", "Vendor", vendor.id, vendor.name);
  return vendor;
}
function createItem(st, data) {
  if (!str(data.name)) throw new Error("Item name is required.");
  const type = ["Stock", "Expense", "Fixed Asset"].includes(data.type) ? data.type : "Stock";
  let glLedgerId = data.glLedgerId || "";
  if (!glLedgerId || !st.ledgers.some((l) => l.id === glLedgerId)) {
    glLedgerId = p2pLedger(st, type === "Stock" ? "Inventory - Stock in Hand"
      : type === "Fixed Asset" ? "Plant & Machinery" : "Professional Fees").id;
  }
  const item = { id: data.id || uid(), code: str(data.code) || ("I" + String(st.items.length + 1).padStart(3, "0")),
    name: str(data.name), type, hsnSac: str(data.hsnSac), uom: str(data.uom) || "Nos",
    gstRate: Math.max(0, Number(data.gstRate) || 0), glLedgerId,
    status: data.status === "Inactive" ? "Inactive" : "Active" };
  const idx = st.items.findIndex((i) => i.id === item.id);
  if (idx >= 0) st.items[idx] = item; else st.items.push(item);
  audit(st, idx >= 0 ? "Update" : "Create", "Item", item.id, item.name);
  return item;
}
function cleanLines(st, lines, withRate) {
  const out = (lines || []).filter((l) => l && itemByIdIn(st, l.itemId) && Number(l.qty) > 0)
    .map((l) => ({ itemId: l.itemId, qty: Number(l.qty),
      rate: withRate ? round2(l.rate) : 0,
      gstRate: l.gstRate == null ? (itemByIdIn(st, l.itemId).gstRate || 0) : Number(l.gstRate),
      requiredDate: l.requiredDate || "", remarks: str(l.remarks) }));
  if (!out.length) throw new Error("Add at least one line with an item and quantity.");
  return out;
}
function createPR(st, data) {
  const pr = { id: uid(), number: nextDocNumber(st, "PR", "purchaseRequisitions"),
    date: data.date || todayISO(), companyId: data.companyId || st.companies[0]?.id,
    projectId: data.projectId || "", requestedBy: str(data.requestedBy) || "Admin",
    status: "Draft", lines: cleanLines(st, data.lines, false) };
  st.purchaseRequisitions.push(pr);
  audit(st, "Create", "PR", pr.id, pr.number);
  return pr;
}
function approvePR(st, id, approve) {
  const pr = st.purchaseRequisitions.find((d) => d.id === id);
  if (!pr) throw new Error("PR not found.");
  pr.status = approve === false ? "Rejected" : "Approved";
  audit(st, pr.status, "PR", pr.id, pr.number);
  return pr;
}
function createPO(st, data) {
  const vendor = vendorByIdIn(st, data.vendorId);
  if (!vendor) throw new Error("Select a vendor for the PO.");
  const lines = cleanLines(st, data.lines, true).map((l) => ({ ...l, receivedQty: 0, invoicedQty: 0 }));
  const taxable = docLinesTotal(lines);
  const gst = lines.reduce((s, l) => s + roundPaise(l.qty * l.rate * l.gstRate / 100), 0);
  const po = { id: uid(), number: nextDocNumber(st, "PO", "purchaseOrders"),
    date: data.date || todayISO(), vendorId: vendor.id,
    companyId: data.companyId || st.companies[0]?.id, projectId: data.projectId || "",
    prId: data.prId || "", status: "Draft", lines, taxable, gst, total: round2(taxable + gst) };
  st.purchaseOrders.push(po); /* commitment only: NO journal posting */
  audit(st, "Create", "PO", po.id, po.number);
  return po;
}
function approvePO(st, id) {
  const po = st.purchaseOrders.find((d) => d.id === id);
  if (!po) throw new Error("PO not found.");
  if (po.status === "Draft") po.status = "Approved";
  audit(st, "Approve", "PO", po.id, po.number);
  return po;
}
function createGRN(st, data) {
  const po = st.purchaseOrders.find((d) => d.id === data.poId);
  if (!po) throw new Error("Select a PO for the GRN.");
  if (!["Approved", "Partially Received"].includes(po.status)) throw new Error("PO must be approved before GRN.");
  const date = data.date || todayISO();
  checkPeriodLock(st, date);
  const lines = (data.lines || []).filter((l) => l && Number(l.acceptedQty) > 0).map((l) => {
    const poLine = po.lines.find((pl) => pl.itemId === l.itemId);
    if (!poLine) throw new Error("GRN item is not on the PO.");
    const accepted = Number(l.acceptedQty);
    if (poLine.receivedQty + accepted > poLine.qty) {
      throw new Error(`Received qty exceeds PO qty for ${itemByIdIn(st, l.itemId)?.name || "item"}.`);
    }
    return { itemId: l.itemId, receivedQty: Number(l.receivedQty) || accepted,
      acceptedQty: accepted, rejectedQty: Number(l.rejectedQty) || 0, rate: poLine.rate };
  });
  if (!lines.length) throw new Error("Add at least one accepted GRN line.");
  const stockValue = round2(lines.filter((l) => itemByIdIn(st, l.itemId)?.type === "Stock")
    .reduce((s, l) => s + l.acceptedQty * l.rate, 0));
  const grn = { id: uid(), number: nextDocNumber(st, "GRN", "grns"), date, poId: po.id,
    vendorId: po.vendorId, companyId: po.companyId, projectId: po.projectId,
    lines, status: "Posted", journalRef: "" };
  if (stockValue > 0) {
    grn.journalRef = postJournal(st, { date, number: grn.number, docType: "GRN", docId: grn.id,
      companyId: po.companyId, projectId: po.projectId, narration: `GRN ${grn.number} against ${po.number}`,
      lines: [
        { ledgerId: p2pLedger(st, "Inventory - Stock in Hand").id, debit: stockValue, credit: 0 },
        { ledgerId: p2pLedger(st, "GRNI - Goods Received Not Invoiced").id, debit: 0, credit: stockValue }
      ] });
  }
  lines.forEach((l) => { po.lines.find((pl) => pl.itemId === l.itemId).receivedQty += l.acceptedQty; });
  po.status = po.lines.every((l) => l.receivedQty >= l.qty) ? "Closed" : "Partially Received";
  st.grns.push(grn);
  audit(st, "Post", "GRN", grn.id, grn.number);
  return grn;
}
function gstSplit(st, vendor, companyId, gstAmount) {
  const company = st.companies.find((c) => c.id === companyId);
  const intra = vendor.state && company && company.state &&
    vendor.state.toLowerCase() === company.state.toLowerCase();
  if (intra) {
    const half = round2(gstAmount / 2);
    return { cgst: half, sgst: round2(gstAmount - half), igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: round2(gstAmount) };
}
function inputGstLines(st, split, sign) {
  const lines = [];
  if (split.cgst) lines.push({ ledgerId: p2pLedger(st, "Input CGST").id, debit: sign > 0 ? split.cgst : 0, credit: sign > 0 ? 0 : split.cgst });
  if (split.sgst) lines.push({ ledgerId: p2pLedger(st, "Input SGST").id, debit: sign > 0 ? split.sgst : 0, credit: sign > 0 ? 0 : split.sgst });
  if (split.igst) lines.push({ ledgerId: p2pLedger(st, "Input IGST").id, debit: sign > 0 ? split.igst : 0, credit: sign > 0 ? 0 : split.igst });
  return lines;
}
function createVendorInvoice(st, data) {
  const vendor = vendorByIdIn(st, data.vendorId);
  if (!vendor) throw new Error("Select a vendor for the invoice.");
  const date = data.billDate || data.date || todayISO();
  checkPeriodLock(st, date);
  const po = data.poId ? st.purchaseOrders.find((d) => d.id === data.poId) : null;
  if (data.poId && !po) throw new Error("PO not found.");
  const lines = cleanLines(st, data.lines, true);
  const companyId = data.companyId || po?.companyId || st.companies[0]?.id;
  const projectId = data.projectId || po?.projectId || "";
  const taxable = docLinesTotal(lines);
  const gstAmount = lines.reduce((s, l) => s + roundPaise(l.qty * l.rate * l.gstRate / 100), 0);
  const split = gstSplit(st, vendor, companyId, gstAmount);
  const tdsAmount = round2(taxable * (vendor.tdsRate || 0) / 100);
  const totalPayable = round2(taxable + gstAmount - tdsAmount);
  const journalLines = [];
  let matchStatus = po ? "Matched" : "No PO";
  lines.forEach((l) => {
    const item = itemByIdIn(st, l.itemId);
    const amount = round2(l.qty * l.rate);
    if (po && item.type === "Stock") {
      const poLine = po.lines.find((pl) => pl.itemId === l.itemId);
      if (!poLine) throw new Error(`Item ${item.name} is not on the PO.`);
      if (poLine.invoicedQty + l.qty > poLine.receivedQty) {
        throw new Error(`Over-billing blocked: invoiced qty exceeds GRN accepted qty for ${item.name} (3-way match).`);
      }
      const grniAmount = round2(l.qty * poLine.rate);
      journalLines.push({ ledgerId: p2pLedger(st, "GRNI - Goods Received Not Invoiced").id, debit: grniAmount, credit: 0 });
      const variance = round2(amount - grniAmount);
      if (variance > 0) { journalLines.push({ ledgerId: p2pLedger(st, "Purchase Price Variance").id, debit: variance, credit: 0 }); matchStatus = "Variance"; }
      if (variance < 0) { journalLines.push({ ledgerId: p2pLedger(st, "Purchase Price Variance").id, debit: 0, credit: -variance }); matchStatus = "Variance"; }
    } else {
      journalLines.push({ ledgerId: item.glLedgerId, debit: amount, credit: 0 });
    }
  });
  journalLines.push(...inputGstLines(st, split, 1));
  journalLines.push({ ledgerId: p2pLedger(st, "Trade Payables").id, debit: 0, credit: totalPayable });
  if (tdsAmount) journalLines.push({ ledgerId: p2pLedger(st, "TDS Payable").id, debit: 0, credit: tdsAmount });
  const due = new Date(date + "T00:00:00");
  due.setDate(due.getDate() + (vendor.paymentTermsDays || 0));
  const invoice = { id: uid(), number: nextDocNumber(st, "BILL", "vendorInvoices"),
    vendorBillNo: str(data.vendorBillNo), billDate: date, dueDate: due.toISOString().slice(0, 10),
    vendorId: vendor.id, poId: po?.id || "", grnId: data.grnId || "", companyId, projectId,
    lines, taxable, cgst: split.cgst, sgst: split.sgst, igst: split.igst,
    tdsAmount, totalPayable, paidAmount: 0, debitNoteAmount: 0,
    status: "Unpaid", matchStatus, journalRef: "" };
  invoice.journalRef = postJournal(st, { date, number: invoice.number, docType: "VendorInvoice",
    docId: invoice.id, companyId, projectId,
    narration: `Vendor bill ${invoice.vendorBillNo || invoice.number} - ${vendor.name}`, lines: journalLines });
  if (po) lines.forEach((l) => {
    const poLine = po.lines.find((pl) => pl.itemId === l.itemId);
    if (poLine) poLine.invoicedQty += l.qty;
  });
  st.vendorInvoices.push(invoice);
  audit(st, "Post", "VendorInvoice", invoice.id, invoice.number);
  return invoice;
}
function invoiceOutstanding(inv) {
  return round2(inv.totalPayable - (inv.paidAmount || 0) - (inv.debitNoteAmount || 0));
}
function refreshInvoiceStatus(inv) {
  const out = invoiceOutstanding(inv);
  inv.status = out <= 0 ? "Paid" : (inv.paidAmount > 0 || inv.debitNoteAmount > 0) ? "Partially Paid" : "Unpaid";
}
function createDebitNote(st, data) {
  const invoice = st.vendorInvoices.find((d) => d.id === data.invoiceId);
  if (!invoice) throw new Error("Select an invoice for the debit note.");
  if (invoice.status === "Reversed") throw new Error("Invoice is reversed.");
  const date = data.date || todayISO();
  checkPeriodLock(st, date);
  const lines = cleanLines(st, data.lines, true);
  const taxable = docLinesTotal(lines);
  const gstAmount = lines.reduce((s, l) => s + roundPaise(l.qty * l.rate * l.gstRate / 100), 0);
  const vendor = vendorByIdIn(st, invoice.vendorId);
  const split = gstSplit(st, vendor, invoice.companyId, gstAmount);
  const total = round2(taxable + gstAmount);
  if (total > invoiceOutstanding(invoice)  && invoiceOutstanding(invoice) <= 0) {
    throw new Error("Debit note exceeds invoice outstanding.");
  }
  const journalLines = [{ ledgerId: p2pLedger(st, "Trade Payables").id, debit: total, credit: 0 }];
  lines.forEach((l) => {
    const item = itemByIdIn(st, l.itemId);
    journalLines.push({ ledgerId: item.glLedgerId, debit: 0, credit: round2(l.qty * l.rate) });
  });
  journalLines.push(...inputGstLines(st, split, -1));
  const dn = { id: uid(), number: nextDocNumber(st, "DN", "debitNotes"), date,
    vendorId: invoice.vendorId, invoiceId: invoice.id, companyId: invoice.companyId,
    projectId: invoice.projectId, lines, taxable, gstReversal: gstAmount, total,
    reason: str(data.reason) || "Purchase return", status: "Posted", journalRef: "" };
  dn.journalRef = postJournal(st, { date, number: dn.number, docType: "DebitNote", docId: dn.id,
    companyId: dn.companyId, projectId: dn.projectId, narration: `Debit note ${dn.number} - ${dn.reason}`,
    lines: journalLines });
  invoice.debitNoteAmount = round2((invoice.debitNoteAmount || 0) + total);
  refreshInvoiceStatus(invoice);
  st.debitNotes.push(dn);
  audit(st, "Post", "DebitNote", dn.id, dn.number);
  return dn;
}
function vendorAdvanceBalance(st, vendorId) {
  let balance = 0;
  st.vendorPayments.filter((p) => p.vendorId === vendorId && p.status !== "Reversed").forEach((p) => {
    if (p.type === "Advance") balance += p.amount;
    balance += (p.excessToAdvance || 0) - (p.advanceAdjusted || 0);
  });
  return round2(balance);
}
function createVendorPayment(st, data) {
  const vendor = vendorByIdIn(st, data.vendorId);
  if (!vendor) throw new Error("Select a vendor for the payment.");
  const date = data.date || todayISO();
  checkPeriodLock(st, date);
  const amount = round2(data.amount);
  const advanceAdjusted = round2(data.advanceAdjusted);
  const type = data.type === "Advance" ? "Advance" : "Payment";
  if (type === "Advance" && amount <= 0) throw new Error("Enter an advance amount greater than zero.");
  if (type === "Payment" && amount + advanceAdjusted <= 0) throw new Error("Enter a payment amount.");
  if (!data.bankLedgerId || !st.ledgers.some((l) => l.id === data.bankLedgerId)) {
    throw new Error("Select a bank/cash ledger.");
  }
  if (advanceAdjusted > vendorAdvanceBalance(st, vendor.id) ) {
    throw new Error("Advance adjustment exceeds available vendor advance.");
  }
  const allocations = (data.allocations || []).filter((a) => a && round2(a.amount) > 0)
    .map((a) => ({ invoiceId: a.invoiceId, amount: round2(a.amount) }));
  const allocatedTotal = round2(allocations.reduce((s, a) => s + a.amount, 0));
  if (type === "Payment") {
    if (allocatedTotal > round2(amount + advanceAdjusted) ) {
      throw new Error("Allocations exceed payment amount (over-allocation blocked).");
    }
    allocations.forEach((a) => {
      const inv = st.vendorInvoices.find((d) => d.id === a.invoiceId);
      if (!inv || inv.vendorId !== vendor.id) throw new Error("Allocation invoice does not belong to this vendor.");
      if (a.amount > invoiceOutstanding(inv) ) {
        throw new Error(`Allocation exceeds outstanding of ${inv.number}.`);
      }
    });
  }
  const excessToAdvance = type === "Payment" ? round2(amount + advanceAdjusted - allocatedTotal) : 0;
  const journalLines = [];
  if (type === "Advance") {
    journalLines.push({ ledgerId: p2pLedger(st, "Vendor Advance").id, debit: amount, credit: 0 });
    journalLines.push({ ledgerId: data.bankLedgerId, debit: 0, credit: amount });
  } else {
    if (allocatedTotal) journalLines.push({ ledgerId: p2pLedger(st, "Trade Payables").id, debit: allocatedTotal, credit: 0 });
    if (excessToAdvance > 0) journalLines.push({ ledgerId: p2pLedger(st, "Vendor Advance").id, debit: excessToAdvance, credit: 0 });
    if (amount) journalLines.push({ ledgerId: data.bankLedgerId, debit: 0, credit: amount });
    if (advanceAdjusted) journalLines.push({ ledgerId: p2pLedger(st, "Vendor Advance").id, debit: 0, credit: advanceAdjusted });
  }
  const payment = { id: uid(), number: nextDocNumber(st, "PAY", "vendorPayments"), date,
    vendorId: vendor.id, type, bankLedgerId: data.bankLedgerId, amount, advanceAdjusted,
    allocations, excessToAdvance, companyId: data.companyId || st.companies[0]?.id,
    projectId: data.projectId || "", status: "Posted", journalRef: "" };
  payment.journalRef = postJournal(st, { date, number: payment.number, docType: "VendorPayment",
    docId: payment.id, companyId: payment.companyId, projectId: payment.projectId,
    narration: `${type} ${payment.number} - ${vendor.name}`, lines: journalLines });
  allocations.forEach((a) => {
    const inv = st.vendorInvoices.find((d) => d.id === a.invoiceId);
    inv.paidAmount = round2((inv.paidAmount || 0) + a.amount);
    refreshInvoiceStatus(inv);
  });
  st.vendorPayments.push(payment);
  audit(st, "Post", "VendorPayment", payment.id, payment.number);
  return payment;
}
function reverseP2PDocument(st, docType, id, date) {
  const collections = { GRN: "grns", VendorInvoice: "vendorInvoices", DebitNote: "debitNotes", VendorPayment: "vendorPayments" };
  const doc = (st[collections[docType]] || []).find((d) => d.id === id);
  if (!doc) throw new Error("Document not found.");
  if (doc.status === "Reversed") throw new Error("Document already reversed.");
  const reversalDate = date || todayISO();
  checkPeriodLock(st, reversalDate);
  if (docType === "VendorInvoice" && (doc.paidAmount > 0 || doc.debitNoteAmount > 0)) {
    throw new Error("Invoice has payments/debit notes; reverse those first.");
  }
  if (docType === "GRN") {
    const po = st.purchaseOrders.find((d) => d.id === doc.poId);
    if (po && doc.lines.some((l) => (po.lines.find((pl) => pl.itemId === l.itemId)?.invoicedQty || 0) > 0)) {
      throw new Error("GRN is already invoiced; reverse the invoice first.");
    }
  }
  const original = st.vouchers.find((v) => v.id === doc.journalRef);
  if (original && Array.isArray(original.lines)) {
    postJournal(st, { date: reversalDate, number: nextDocNumber(st, "REV", "vouchers"), docType: docType + "Reversal",
      docId: doc.id, companyId: doc.companyId, projectId: doc.projectId,
      narration: `Reversal of ${doc.number}`,
      lines: original.lines.map((l) => ({ ledgerId: l.ledgerId, debit: l.credit, credit: l.debit })) });
  }
  if (docType === "GRN") {
    const po = st.purchaseOrders.find((d) => d.id === doc.poId);
    if (po) {
      doc.lines.forEach((l) => { po.lines.find((pl) => pl.itemId === l.itemId).receivedQty -= l.acceptedQty; });
      po.status = po.lines.some((l) => l.receivedQty > 0) ? "Partially Received" : "Approved";
    }
  }
  if (docType === "VendorInvoice" && doc.poId) {
    const po = st.purchaseOrders.find((d) => d.id === doc.poId);
    if (po) doc.lines.forEach((l) => {
      const pl = po.lines.find((x) => x.itemId === l.itemId);
      if (pl) pl.invoicedQty -= l.qty;
    });
  }
  if (docType === "DebitNote") {
    const inv = st.vendorInvoices.find((d) => d.id === doc.invoiceId);
    if (inv) { inv.debitNoteAmount = round2(inv.debitNoteAmount - doc.total); refreshInvoiceStatus(inv); }
  }
  if (docType === "VendorPayment") {
    doc.allocations.forEach((a) => {
      const inv = st.vendorInvoices.find((d) => d.id === a.invoiceId);
      if (inv) { inv.paidAmount = round2(inv.paidAmount - a.amount); refreshInvoiceStatus(inv); }
    });
  }
  doc.status = "Reversed";
  audit(st, "Reverse", docType, doc.id, doc.number);
  return doc;
}
function vendorAgeing(st, asOf) {
  const today = new Date((asOf || todayISO()) + "T00:00:00");
  const rows = {};
  st.vendorInvoices.filter((inv) => inv.status !== "Reversed" && invoiceOutstanding(inv) > 0).forEach((inv) => {
    const vendor = vendorByIdIn(st, inv.vendorId);
    const key = inv.vendorId;
    if (!rows[key]) rows[key] = { vendorId: key, vendor: vendor?.name || "?", current: 0, d31: 0, d61: 0, d90: 0, total: 0 };
    const age = Math.floor((today - new Date(inv.dueDate + "T00:00:00")) / 86400000);
    const out = invoiceOutstanding(inv);
    if (age <= 30) rows[key].current += out;
    else if (age <= 60) rows[key].d31 += out;
    else if (age <= 90) rows[key].d61 += out;
    else rows[key].d90 += out;
    rows[key].total += out;
  });
  return Object.values(rows).map((r) => ({ ...r, current: round2(r.current), d31: round2(r.d31),
    d61: round2(r.d61), d90: round2(r.d90), total: round2(r.total) }));
}
function vendorLedger(st, vendorId) {
  const events = [];
  st.vendorInvoices.filter((i) => i.vendorId === vendorId && i.status !== "Reversed")
    .forEach((i) => events.push({ date: i.billDate, doc: i.number, type: "Invoice", debit: 0, credit: i.totalPayable }));
  st.debitNotes.filter((d) => d.vendorId === vendorId && d.status !== "Reversed")
    .forEach((d) => events.push({ date: d.date, doc: d.number, type: "Debit Note", debit: d.total, credit: 0 }));
  st.vendorPayments.filter((p) => p.vendorId === vendorId && p.status !== "Reversed").forEach((p) => {
    if (p.type === "Advance") events.push({ date: p.date, doc: p.number, type: "Advance", debit: p.amount, credit: 0 });
    else {
      const allocated = round2(p.allocations.reduce((s, a) => s + a.amount, 0));
      if (allocated) events.push({ date: p.date, doc: p.number, type: "Payment", debit: allocated, credit: 0 });
      if (p.excessToAdvance) events.push({ date: p.date, doc: p.number, type: "Advance (excess)", debit: p.excessToAdvance, credit: 0 });
    }
  });
  events.sort((a, b) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc));
  let balance = 0;
  events.forEach((e) => { balance = round2(balance + e.credit - e.debit); e.balance = balance; });
  return events;
}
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
function seedP2P(st) {
  try {
    const v1 = createVendor(st, { code: "V001", name: "Sharma Steel Traders", gstin: "27AAKCS1234F1Z5",
      pan: "AAKCS1234F", state: "Maharashtra", city: "Mumbai", paymentTermsDays: 30, tdsSection: "", tdsRate: 0 });
    const v2 = createVendor(st, { code: "V002", name: "CloudServe IT Solutions", gstin: "29AAKCC5678F1Z5",
      pan: "AAKCC5678F", state: "Karnataka", paymentTermsDays: 15, tdsSection: "194J", tdsRate: 10 });
    const steel = createItem(st, { code: "STK-001", name: "Steel Rod 12mm", type: "Stock", hsnSac: "7214", uom: "Kg", gstRate: 18 });
    const cement = createItem(st, { code: "STK-002", name: "Cement Bag 50kg", type: "Stock", hsnSac: "2523", uom: "Bag", gstRate: 28 });
    const support = createItem(st, { code: "SVC-001", name: "IT Support Service", type: "Expense", hsnSac: "9983", uom: "Month", gstRate: 18 });
    createItem(st, { code: "AST-001", name: "Laptop", type: "Fixed Asset", hsnSac: "8471", uom: "Nos", gstRate: 18 });
    const pr = createPR(st, { date: dateMonthsAgo(1, 2), companyId: "company-srel", projectId: "project-evio",
      requestedBy: "Site Engineer", lines: [{ itemId: steel.id, qty: 100 }, { itemId: cement.id, qty: 50 }] });
    approvePR(st, pr.id, true);
    const po = createPO(st, { date: dateMonthsAgo(1, 3), vendorId: v1.id, companyId: "company-srel",
      projectId: "project-evio", prId: pr.id,
      lines: [{ itemId: steel.id, qty: 100, rate: toPaise(500) }, { itemId: cement.id, qty: 50, rate: toPaise(350) }] });
    approvePO(st, po.id);
    createGRN(st, { date: dateMonthsAgo(1, 6), poId: po.id,
      lines: [{ itemId: steel.id, acceptedQty: 100 }, { itemId: cement.id, acceptedQty: 50 }] });
    const inv = createVendorInvoice(st, { vendorId: v1.id, poId: po.id, vendorBillNo: "SST/2026/101",
      billDate: dateMonthsAgo(1, 8), companyId: "company-srel", projectId: "project-evio",
      lines: [{ itemId: steel.id, qty: 100, rate: toPaise(500) }, { itemId: cement.id, qty: 50, rate: toPaise(350) }] });
    const bank = st.ledgers.find((l) => l.name === "Bank Account");
    createVendorPayment(st, { vendorId: v1.id, type: "Payment", date: dateMonthsAgo(0, 5),
      bankLedgerId: bank.id, amount: toPaise(40000), companyId: "company-srel", projectId: "project-evio",
      allocations: [{ invoiceId: inv.id, amount: toPaise(40000) }] });
    createVendorInvoice(st, { vendorId: v2.id, vendorBillNo: "CS-778", billDate: dateMonthsAgo(0, 4),
      companyId: "company-llp", projectId: "project-erp",
      lines: [{ itemId: support.id, qty: 1, rate: toPaise(20000) }] });
  } catch (err) { /* seed must never break sample data */ }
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
function p2pTable(headers, rows, emptyText) {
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
  const actions = el("div", "actions");
  const newLabels = { vendors: "＋ New vendor", items: "＋ New item", prs: "＋ New PR", pos: "＋ New PO",
    grns: "＋ New GRN", invoices: "＋ New invoice", debitNotes: "＋ Debit note", payments: "＋ Payment / Advance" };
  if (newLabels[purchaseTab]) {
    const btn = el("button", "primary", newLabels[purchaseTab]);
    btn.type = "button";
    btn.addEventListener("click", () => openP2PDialog(purchaseTab, null));
    actions.append(btn);
  }
  head.append(actions);
  bodyNode.append(head);
  if (["serverBranches", "serverVendors", "serverItems", "serverPr", "serverPo", "serverGrn", "serverSes", "serverBills", "serverNotes", "serverPayments", "p2pDashboard", "p2pReports", "p2pWorklists", "p2pConfig"].includes(purchaseTab)) {
    renderServerP2P(purchaseTab, bodyNode); return;
  }
  const vendorName = (id) => vendorByIdIn(state, id)?.name || "—";
  const cp = (d) => `${companyById(d.companyId)?.name || "—"} / ${projectById(d.projectId)?.name || "No project"}`;
  if (purchaseTab === "vendors") {
    bodyNode.append(p2pTable(
      [{ label: "VENDOR" }, { label: "GSTIN / PAN" }, { label: "STATE" }, { label: "TERMS" }, { label: "TDS" }, { label: "OUTSTANDING", right: true }, { label: "" }],
      state.vendors.filter((v) => !v.deleted).map((v) => {
        const out = round2(state.vendorInvoices.filter((i) => i.vendorId === v.id && i.status !== "Reversed")
          .reduce((s, i) => s + invoiceOutstanding(i), 0));
        return [`${v.code} · ${v.name}`, `${v.gstin || "—"} / ${v.pan || "—"}`, v.state || "—",
          `${v.paymentTermsDays} days`, v.tdsRate ? `${v.tdsSection} ${v.tdsRate}%` : "—",
          { text: money(out), right: true },
          actionCell([smallBtn("Edit", () => openP2PDialog("vendors", v)),
            smallBtn("Ledger", () => showVendorLedger(v)),
            smallBtn("Delete", () => { if (confirm(`Delete vendor "${v.name}"? (soft delete)`)) { softDeleteMaster(state, "vendors", v.id); save(); render(); } }, "danger")])];
      }), "No vendors yet."));
  } else if (purchaseTab === "items") {
    bodyNode.append(p2pTable(
      [{ label: "ITEM" }, { label: "TYPE" }, { label: "HSN/SAC" }, { label: "UOM" }, { label: "GST" }, { label: "GL ACCOUNT" }, { label: "" }],
      state.items.filter((i) => !i.deleted).map((i) => [`${i.code} · ${i.name}`, i.type, i.hsnSac || "—", i.uom, `${i.gstRate}%`,
        ledgerById(i.glLedgerId)?.name || "—",
        actionCell([smallBtn("Edit", () => openP2PDialog("items", i)),
          smallBtn("Delete", () => { if (confirm(`Delete item "${i.name}"? (soft delete)`)) { softDeleteMaster(state, "items", i.id); save(); render(); } }, "danger")])]), "No items yet."));
  } else if (purchaseTab === "prs") {
    bodyNode.append(p2pTable(
      [{ label: "PR" }, { label: "DATE" }, { label: "COMPANY / PROJECT" }, { label: "LINES" }, { label: "STATUS" }, { label: "" }],
      state.purchaseRequisitions.map((d) => [d.number, fmtDate(d.date), cp(d),
        d.lines.map((l) => `${itemByIdIn(state, l.itemId)?.name} × ${l.qty}`).join(", "), d.status,
        actionCell([d.status === "Draft" ? smallBtn("Approve", () => { approvePR(state, d.id, true); save(); render(); }) : null,
          d.status === "Draft" ? smallBtn("Reject", () => { approvePR(state, d.id, false); save(); render(); }, "danger") : null,
          d.status === "Approved" ? smallBtn("Create PO", () => openP2PDialog("pos", null, { prId: d.id })) : null])]),
      "No requisitions yet."));
  } else if (purchaseTab === "pos") {
    bodyNode.append(p2pTable(
      [{ label: "PO" }, { label: "DATE" }, { label: "VENDOR" }, { label: "COMPANY / PROJECT" }, { label: "TOTAL", right: true }, { label: "STATUS" }, { label: "" }],
      state.purchaseOrders.map((d) => [d.number, fmtDate(d.date), vendorName(d.vendorId), cp(d),
        { text: money(d.total), right: true }, d.status,
        actionCell([d.status === "Draft" ? smallBtn("Approve", () => { approvePO(state, d.id); save(); render(); }) : null,
          ["Approved", "Partially Received"].includes(d.status) ? smallBtn("GRN", () => openP2PDialog("grns", null, { poId: d.id })) : null,
          ["Approved", "Partially Received", "Closed"].includes(d.status) ? smallBtn("Invoice", () => openP2PDialog("invoices", null, { poId: d.id })) : null])]),
      "No purchase orders yet. PO is commitment only — no accounting entry."));
  } else if (purchaseTab === "grns") {
    bodyNode.append(p2pTable(
      [{ label: "GRN" }, { label: "DATE" }, { label: "PO" }, { label: "VENDOR" }, { label: "LINES" }, { label: "STATUS" }, { label: "" }],
      state.grns.map((d) => [d.number, fmtDate(d.date),
        state.purchaseOrders.find((p) => p.id === d.poId)?.number || "—", vendorName(d.vendorId),
        d.lines.map((l) => `${itemByIdIn(state, l.itemId)?.name} × ${l.acceptedQty}`).join(", "), d.status,
        actionCell([d.journalRef ? journalButton(d.journalRef) : null,
          d.status !== "Reversed" ? smallBtn("Reverse", () => reverseUi("GRN", d.id), "danger") : null])]),
      "No GRNs yet."));
  } else if (purchaseTab === "invoices") {
    bodyNode.append(p2pTable(
      [{ label: "INVOICE" }, { label: "BILL DATE / DUE" }, { label: "VENDOR" }, { label: "MATCH" },
       { label: "TAXABLE", right: true }, { label: "GST", right: true }, { label: "TDS", right: true },
       { label: "PAYABLE", right: true }, { label: "OUTSTANDING", right: true }, { label: "STATUS" }, { label: "" }],
      state.vendorInvoices.map((d) => [`${d.number}${d.vendorBillNo ? " · " + d.vendorBillNo : ""}`,
        `${fmtDate(d.billDate)} / ${fmtDate(d.dueDate)}`, vendorName(d.vendorId), d.matchStatus,
        { text: money(d.taxable), right: true },
        { text: money(round2(d.cgst + d.sgst + d.igst)), right: true },
        { text: money(d.tdsAmount), right: true },
        { text: money(d.totalPayable), right: true },
        { text: money(invoiceOutstanding(d)), right: true }, d.status,
        actionCell([journalButton(d.journalRef),
          invoiceOutstanding(d) > 0 && d.status !== "Reversed" ? smallBtn("Pay", () => openP2PDialog("payments", null, { vendorId: d.vendorId, invoiceId: d.id })) : null,
          d.status !== "Reversed" ? smallBtn("Debit note", () => openP2PDialog("debitNotes", null, { invoiceId: d.id })) : null,
          d.status !== "Reversed" ? smallBtn("Reverse", () => reverseUi("VendorInvoice", d.id), "danger") : null])]),
      "No vendor invoices yet."));
  } else if (purchaseTab === "debitNotes") {
    bodyNode.append(p2pTable(
      [{ label: "DEBIT NOTE" }, { label: "DATE" }, { label: "VENDOR" }, { label: "INVOICE" }, { label: "TOTAL", right: true }, { label: "STATUS" }, { label: "" }],
      state.debitNotes.map((d) => [d.number, fmtDate(d.date), vendorName(d.vendorId),
        state.vendorInvoices.find((i) => i.id === d.invoiceId)?.number || "—",
        { text: money(d.total), right: true }, d.status,
        actionCell([journalButton(d.journalRef),
          d.status !== "Reversed" ? smallBtn("Reverse", () => reverseUi("DebitNote", d.id), "danger") : null])]),
      "No debit notes yet."));
  } else if (purchaseTab === "payments") {
    bodyNode.append(p2pTable(
      [{ label: "PAYMENT" }, { label: "DATE" }, { label: "VENDOR" }, { label: "TYPE" }, { label: "BANK/CASH" }, { label: "AMOUNT", right: true }, { label: "STATUS" }, { label: "" }],
      state.vendorPayments.map((d) => [d.number, fmtDate(d.date), vendorName(d.vendorId), d.type,
        ledgerById(d.bankLedgerId)?.name || "—", { text: money(round2(d.amount + (d.advanceAdjusted || 0))), right: true }, d.status,
        actionCell([journalButton(d.journalRef),
          d.status !== "Reversed" ? smallBtn("Reverse", () => reverseUi("VendorPayment", d.id), "danger") : null])]),
      "No vendor payments yet."));
  } else if (purchaseTab === "outstanding") {
    const ageing = vendorAgeing(state);
    bodyNode.append(p2pTable(
      [{ label: "VENDOR" }, { label: "0–30", right: true }, { label: "31–60", right: true },
       { label: "61–90", right: true }, { label: "90+", right: true }, { label: "TOTAL", right: true }, { label: "ADVANCE", right: true }],
      ageing.map((r) => [r.vendor, { text: money(r.current), right: true }, { text: money(r.d31), right: true },
        { text: money(r.d61), right: true }, { text: money(r.d90), right: true },
        { text: money(r.total), right: true }, { text: money(vendorAdvanceBalance(state, r.vendorId)), right: true }]),
      "No outstanding vendor invoices."));
    const lockWrap = el("div", "p2p-lock");
    const lockLabel = el("label", "", "Period lock — block postings dated on/before ");
    const lockInput = document.createElement("input");
    lockInput.type = "date"; lockInput.id = "periodLockInput"; lockInput.value = state.periodLock.lockedUpto || "";
    const lockBtn = el("button", "secondary", "Save lock");
    lockBtn.type = "button";
    lockBtn.addEventListener("click", () => {
      state.periodLock.lockedUpto = lockInput.value;
      audit(state, "PeriodLock", "Settings", "", lockInput.value || "cleared");
      save(); toast(lockInput.value ? `Period locked up to ${lockInput.value}.` : "Period lock cleared.");
    });
    lockWrap.append(lockLabel, lockInput, lockBtn);
    bodyNode.append(lockWrap);
    const auditHead = el("h3", "report-sub", "Audit trail (latest 10)");
    bodyNode.append(auditHead);
    bodyNode.append(p2pTable([{ label: "WHEN" }, { label: "BY" }, { label: "ACTION" }, { label: "DOCUMENT" }, { label: "DETAIL" }],
      [...state.auditTrail].slice(-10).reverse().map((a) =>
        [String(a.at).slice(0, 16).replace("T", " "), a.by, a.action, a.docType, a.detail]),
      "No audit entries yet."));
  }
}
function reverseUi(docType, id) {
  if (!confirm("Reverse this posted document? A reversal journal will be created.")) return;
  try { reverseP2PDocument(state, docType, id); save(); render(); toast("Document reversed."); }
  catch (err) { toast(err.message); }
}
function showVendorLedger(vendor) {
  const events = vendorLedger(state, vendor.id);
  const text = events.map((e) =>
    `${fmtDate(e.date)}  ${e.doc}  ${e.type}  ${e.debit ? "Dr " + money(e.debit) : "Cr " + money(e.credit)}  Bal ${money(e.balance)}`).join("\n");
  alert(`Vendor ledger — ${vendor.name}\n\n${text || "No transactions."}\n\nAdvance balance: ${money(vendorAdvanceBalance(state, vendor.id))}`);
}

/* Generic P2P dialog: header fields + optional lines editor */
let p2pDialogContext = null;
function fieldHtml(container, key, label, type, options, value, prefix) {
  const wrap = el("div", "master-field");
  const lab = el("label", "", label); lab.htmlFor = (prefix || "p2p") + "-" + key;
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
  input.id = (prefix || "p2p") + "-" + key;
  wrap.append(input);
  container.append(wrap);
  return input;
}
function linesEditor(container, initialLines, mode) {
  const wrap = el("div", "p2p-lines span-2");
  wrap.append(el("h3", "report-sub", mode === "grn" ? "Received lines (accepted qty)" : "Lines"));
  const rowsNode = el("div", "p2p-line-rows");
  wrap.append(rowsNode);
  const addRow = (line) => {
    const row = el("div", "p2p-line-row");
    const itemSel = document.createElement("select");
    itemSel.className = "p2p-line-item";
    state.items.filter((i) => i.status !== "Inactive").forEach((i) => {
      const o = el("option", "", `${i.name} (${i.type}, GST ${i.gstRate}%)`); o.value = i.id; itemSel.append(o);
    });
    if (line?.itemId) itemSel.value = line.itemId;
    const qty = document.createElement("input");
    qty.type = "number"; qty.min = "0"; qty.step = "any"; qty.className = "p2p-line-qty";
    qty.placeholder = mode === "grn" ? "Accepted qty" : "Qty";
    qty.value = line ? (mode === "grn" ? (line.acceptedQty ?? line.qty ?? "") : (line.qty ?? "")) : "";
    row.append(itemSel, qty);
    if (mode !== "grn" && mode !== "pr") {
      const rate = document.createElement("input");
      rate.type = "number"; rate.min = "0"; rate.step = "any"; rate.className = "p2p-line-rate";
      rate.placeholder = "Rate ₹"; rate.value = line?.rate != null ? fromPaise(line.rate) : "";
      row.append(rate);
    }
    const remove = el("button", "icon-btn danger", "×");
    remove.type = "button";
    remove.addEventListener("click", () => row.remove());
    row.append(remove);
    rowsNode.append(row);
  };
  (initialLines && initialLines.length ? initialLines : [null]).forEach(addRow);
  const addBtn = el("button", "secondary", "＋ Add line");
  addBtn.type = "button";
  addBtn.addEventListener("click", () => addRow(null));
  wrap.append(addBtn);
  container.append(wrap);
  return () => [...rowsNode.querySelectorAll(".p2p-line-row")].map((row) => ({
    itemId: row.querySelector(".p2p-line-item").value,
    qty: Number(row.querySelector(".p2p-line-qty").value) || 0,
    acceptedQty: Number(row.querySelector(".p2p-line-qty").value) || 0,
    rate: toPaise(row.querySelector(".p2p-line-rate")?.value)
  })).filter((l) => l.itemId && l.qty > 0);
}
function openP2PDialog(tab, existing, preset) {
  preset = preset || {};
  const fields = $("#p2pFields");
  fields.innerHTML = "";
  $("#p2pError").textContent = "";
  const titles = { vendors: "Vendor", items: "Item", prs: "Purchase Requisition", pos: "Purchase Order",
    grns: "Goods Receipt Note", invoices: "Vendor Invoice", debitNotes: "Debit Note", payments: "Vendor Payment" };
  $("#p2pDialogTitle").textContent = (existing ? "Edit " : "New ") + titles[tab];
  $("#p2pSubmit").textContent = "Save";
  let readLines = null;
  const companyOptions = state.companies.map((c) => ({ value: c.id, label: c.name }));
  const projectOptions = [{ value: "", label: "No project" },
    ...state.projects.map((p) => ({ value: p.id, label: p.name }))];
  const vendorOptions = state.vendors.filter((v) => v.status !== "Inactive")
    .map((v) => ({ value: v.id, label: v.name }));
  if (tab === "vendors") {
    const v = existing || {};
    fieldHtml(fields, "name", "Vendor Name *", "text", null, v.name);
    fieldHtml(fields, "code", "Code", "text", null, v.code);
    fieldHtml(fields, "gstin", "GSTIN", "text", null, v.gstin);
    fieldHtml(fields, "pan", "PAN", "text", null, v.pan);
    fieldHtml(fields, "state", "State", "text", null, v.state);
    fieldHtml(fields, "paymentTermsDays", "Payment Terms (days)", "number", null, v.paymentTermsDays ?? 30);
    fieldHtml(fields, "tdsSection", "TDS Section", "text", null, v.tdsSection);
    fieldHtml(fields, "tdsRate", "TDS Rate %", "number", null, v.tdsRate ?? 0);
    fieldHtml(fields, "email", "Email", "email", null, v.email);
    fieldHtml(fields, "mobile", "Mobile", "text", null, v.mobile);
    fieldHtml(fields, "bankName", "Bank Name", "text", null, v.bankName);
    fieldHtml(fields, "bankAccount", "Bank Account", "text", null, v.bankAccount);
    fieldHtml(fields, "ifsc", "IFSC", "text", null, v.ifsc);
    fieldHtml(fields, "address", "Address", "text", null, v.address);
  } else if (tab === "items") {
    const i = existing || {};
    fieldHtml(fields, "name", "Item Name *", "text", null, i.name);
    fieldHtml(fields, "code", "Code", "text", null, i.code);
    fieldHtml(fields, "type", "Type", "select", opts(["Stock", "Expense", "Fixed Asset"]), i.type || "Stock");
    fieldHtml(fields, "hsnSac", "HSN/SAC", "text", null, i.hsnSac);
    fieldHtml(fields, "uom", "UOM", "text", null, i.uom || "Nos");
    fieldHtml(fields, "gstRate", "GST Rate %", "number", null, i.gstRate ?? 18);
    fieldHtml(fields, "glLedgerId", "GL Account", "select",
      [{ value: "", label: "Auto by type" },
       ...[...state.ledgers].sort((a, b) => a.name.localeCompare(b.name))
         .map((l) => ({ value: l.id, label: `${l.name} (${l.group})` }))], i.glLedgerId || "");
  } else if (tab === "prs") {
    fieldHtml(fields, "date", "Date", "date", null, todayISO());
    fieldHtml(fields, "companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    fieldHtml(fields, "projectId", "Project", "select", projectOptions, "");
    fieldHtml(fields, "requestedBy", "Requested By", "text", null, "Admin");
    readLines = linesEditor(fields, null, "pr");
  } else if (tab === "pos") {
    const pr = preset.prId ? state.purchaseRequisitions.find((d) => d.id === preset.prId) : null;
    fieldHtml(fields, "date", "Date", "date", null, todayISO());
    fieldHtml(fields, "vendorId", "Vendor", "select", vendorOptions, "");
    fieldHtml(fields, "companyId", "Company", "select", companyOptions, pr?.companyId || state.companies[0]?.id);
    fieldHtml(fields, "projectId", "Project", "select", projectOptions, pr?.projectId || "");
    readLines = linesEditor(fields, pr ? pr.lines : null, "po");
  } else if (tab === "grns") {
    const poOptions = state.purchaseOrders.filter((p) => ["Approved", "Partially Received"].includes(p.status))
      .map((p) => ({ value: p.id, label: `${p.number} · ${vendorByIdIn(state, p.vendorId)?.name || ""}` }));
    const poSel = fieldHtml(fields, "poId", "Purchase Order", "select", poOptions, preset.poId || "");
    fieldHtml(fields, "date", "GRN Date", "date", null, todayISO());
    const po = state.purchaseOrders.find((p) => p.id === (preset.poId || poSel.value));
    readLines = linesEditor(fields, po ? po.lines.map((l) => ({ itemId: l.itemId, acceptedQty: Math.max(0, l.qty - l.receivedQty) })) : null, "grn");
    poSel.addEventListener("change", () => openP2PDialog("grns", null, { poId: poSel.value }));
  } else if (tab === "invoices") {
    const po = preset.poId ? state.purchaseOrders.find((p) => p.id === preset.poId) : null;
    fieldHtml(fields, "vendorId", "Vendor", "select", vendorOptions, po?.vendorId || "");
    fieldHtml(fields, "poId", "PO (optional, for 3-way match)", "select",
      [{ value: "", label: "No PO (direct invoice)" },
       ...state.purchaseOrders.map((p) => ({ value: p.id, label: `${p.number} · ${vendorByIdIn(state, p.vendorId)?.name || ""}` }))],
      preset.poId || "");
    fieldHtml(fields, "vendorBillNo", "Vendor Bill No.", "text", null, "");
    fieldHtml(fields, "billDate", "Bill Date", "date", null, todayISO());
    fieldHtml(fields, "companyId", "Company", "select", companyOptions, po?.companyId || state.companies[0]?.id);
    fieldHtml(fields, "projectId", "Project", "select", projectOptions, po?.projectId || "");
    readLines = linesEditor(fields, po ? po.lines.map((l) => ({ itemId: l.itemId, qty: Math.max(0, l.receivedQty - l.invoicedQty), rate: l.rate })) : null, "invoice");
  } else if (tab === "debitNotes") {
    const invOptions = state.vendorInvoices.filter((i) => i.status !== "Reversed")
      .map((i) => ({ value: i.id, label: `${i.number} · ${vendorByIdIn(state, i.vendorId)?.name || ""} · ${money(invoiceOutstanding(i))}` }));
    const invSel = fieldHtml(fields, "invoiceId", "Invoice", "select", invOptions, preset.invoiceId || "");
    fieldHtml(fields, "date", "Date", "date", null, todayISO());
    fieldHtml(fields, "reason", "Reason", "text", null, "Purchase return");
    const inv = state.vendorInvoices.find((i) => i.id === (preset.invoiceId || invSel.value));
    readLines = linesEditor(fields, inv ? inv.lines : null, "invoice");
    invSel.addEventListener("change", () => openP2PDialog("debitNotes", null, { invoiceId: invSel.value }));
  } else if (tab === "payments") {
    fieldHtml(fields, "vendorId", "Vendor", "select", vendorOptions, preset.vendorId || "");
    fieldHtml(fields, "type", "Type", "select", opts(["Payment", "Advance"]), "Payment");
    fieldHtml(fields, "date", "Date", "date", null, todayISO());
    fieldHtml(fields, "bankLedgerId", "Bank/Cash Ledger", "select",
      state.ledgers.filter((l) => CASH_BANK_GROUPS.has(l.group))
        .map((l) => ({ value: l.id, label: l.name })),
      state.ledgers.find((l) => l.name === "Bank Account")?.id);
    fieldHtml(fields, "amount", "Amount (₹)", "number", null, "");
    fieldHtml(fields, "advanceAdjusted", "Adjust from Advance (₹)", "number", null, 0);
    fieldHtml(fields, "invoiceId", "Allocate to Invoice (optional)", "select",
      [{ value: "", label: "No allocation (excess goes to advance)" },
       ...state.vendorInvoices.filter((i) => i.status !== "Reversed" && invoiceOutstanding(i) > 0)
         .map((i) => ({ value: i.id, label: `${i.number} · ${vendorByIdIn(state, i.vendorId)?.name || ""} · ${money(invoiceOutstanding(i))}` }))],
      preset.invoiceId || "");
    fieldHtml(fields, "companyId", "Company", "select", companyOptions, state.companies[0]?.id);
    fieldHtml(fields, "projectId", "Project", "select", projectOptions, "");
  }
  p2pDialogContext = { tab, existingId: existing?.id || null, preset, readLines };
  $("#p2pDialog").showModal();
}
function p2pVal(key) { return $("#p2p-" + key)?.value ?? ""; }
function submitP2PDialog() {
  const ctx = p2pDialogContext;
  if (!ctx) return;
  const lines = ctx.readLines ? ctx.readLines() : [];
  try {
    if (ctx.tab === "vendors") {
      createVendor(state, { id: ctx.existingId, name: p2pVal("name"), code: p2pVal("code"),
        gstin: p2pVal("gstin"), pan: p2pVal("pan"), state: p2pVal("state"),
        paymentTermsDays: p2pVal("paymentTermsDays"), tdsSection: p2pVal("tdsSection"),
        tdsRate: p2pVal("tdsRate"), email: p2pVal("email"), mobile: p2pVal("mobile"),
        bankName: p2pVal("bankName"), bankAccount: p2pVal("bankAccount"), ifsc: p2pVal("ifsc"),
        address: p2pVal("address") });
    } else if (ctx.tab === "items") {
      createItem(state, { id: ctx.existingId, name: p2pVal("name"), code: p2pVal("code"),
        type: p2pVal("type"), hsnSac: p2pVal("hsnSac"), uom: p2pVal("uom"),
        gstRate: p2pVal("gstRate"), glLedgerId: p2pVal("glLedgerId") });
    } else if (ctx.tab === "prs") {
      createPR(state, { date: p2pVal("date"), companyId: p2pVal("companyId"),
        projectId: p2pVal("projectId"), requestedBy: p2pVal("requestedBy"), lines });
    } else if (ctx.tab === "pos") {
      createPO(state, { date: p2pVal("date"), vendorId: p2pVal("vendorId"),
        companyId: p2pVal("companyId"), projectId: p2pVal("projectId"),
        prId: ctx.preset.prId || "", lines });
    } else if (ctx.tab === "grns") {
      createGRN(state, { poId: p2pVal("poId"), date: p2pVal("date"), lines });
    } else if (ctx.tab === "invoices") {
      createVendorInvoice(state, { vendorId: p2pVal("vendorId"), poId: p2pVal("poId"),
        vendorBillNo: p2pVal("vendorBillNo"), billDate: p2pVal("billDate"),
        companyId: p2pVal("companyId"), projectId: p2pVal("projectId"), lines });
    } else if (ctx.tab === "debitNotes") {
      createDebitNote(state, { invoiceId: p2pVal("invoiceId"), date: p2pVal("date"),
        reason: p2pVal("reason"), lines });
    } else if (ctx.tab === "payments") {
      const amount = toPaise(p2pVal("amount"));
      const advanceAdjusted = toPaise(p2pVal("advanceAdjusted"));
      const invoiceId = p2pVal("invoiceId");
      const allocations = invoiceId
        ? [{ invoiceId, amount: Math.min(amount + advanceAdjusted,
            invoiceOutstanding(state.vendorInvoices.find((i) => i.id === invoiceId)) || 0) }] : [];
      createVendorPayment(state, { vendorId: p2pVal("vendorId"), type: p2pVal("type"),
        date: p2pVal("date"), bankLedgerId: p2pVal("bankLedgerId"), amount, advanceAdjusted,
        allocations, companyId: p2pVal("companyId"), projectId: p2pVal("projectId") });
    }
    save(); render();
    $("#p2pDialog").close();
    toast("Saved.");
  } catch (err) {
    $("#p2pError").textContent = err.message;
  }
}

/* ---- P2 server masters (PostgreSQL via API; local tabs stay until P8) ---- */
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
    bodyNode.append(p2pTable(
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
      return p2pTable(cols.map((c) => ({ label: c.replace(/([A-Z])/g, " $1").toUpperCase(),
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
      bodyNode.append(p2pTable(
        [{ label: "PR" }, { label: "BRANCH" }, { label: "ITEMS" }, { label: "ESTIMATE" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, branchName(d.branchId),
          d.items.map((i) => i.shortText + " " + i.qty + " " + i.uom + " (open " + i.openQty + ")").join("; "),
          money(d.totalEstimatedPaise), d.status,
          actionCell([["DRAFT", "RETURNED"].includes(d.status) ? smallBtn("Submit", act(`/api/p2p/pr/${d.id}/submit`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Approve", act(`/api/p2p/pr/${d.id}/approve`)) : null,
            d.status === "SUBMITTED" ? smallBtn("Return", act(`/api/p2p/pr/${d.id}/return`, { reason: "Returned from UI" })) : null].filter(Boolean))]),
        "No server PRs yet. Create below (Maker), Submit, Approver approves."));
      const form = el("div", "form-row");
      spField(form, "branchId", "Branch / Plant", "text", "", branchOptions);
      spField(form, "itemId", "Item", "text", "", itemOpts.length ? itemOpts : [["", "Create Server Item first"]]);
      spField(form, "qty", "Qty *", "number", ""); spField(form, "uom", "UoM", "text", "NOS");
      spField(form, "requiredBy", "Required By *", "date", "");
      spField(form, "projectId", "Project ID (optional)"); spField(form, "costCentre", "Cost Centre (optional)");
      spField(form, "estPrice", "Est. Price ₹", "number", "");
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
            estimatedPricePaise: toPaise(spVal("estPrice") || 0) }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "PR draft " + r2.data.pr.tmpNumber + " created."; renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    } else {
      bodyNode.append(p2pTable(
        [{ label: "PO" }, { label: "VENDOR" }, { label: "BRANCH" }, { label: "TAXABLE" }, { label: "GST" }, { label: "TOTAL" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [(d.number || d.tmpNumber) + " v" + d.versionNo,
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
      spField(form, "vendorId", "Vendor (approved)", "text", "", vendorOpts.length ? vendorOpts : [["", "Approve a Server Vendor first"]]);
      spField(form, "prItemId", "Open PR Item", "text", "", openOpts);
      spField(form, "itemId", "Item", "text", "", itemOpts.length ? itemOpts : [["", "Create Server Item first"]]);
      spField(form, "qty", "Qty *", "number", ""); spField(form, "uom", "UoM", "text", "NOS");
      spField(form, "price", "Net Price ₹ *", "number", "");
      spField(form, "gstRate", "GST % (blank = item rate)", "number", "");
      spField(form, "deliveryDate", "Delivery Date *", "date", "");
      spField(form, "projectId", "Project ID (optional)");
      const btn = el("button", "primary", "Create PO (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/po", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, branchId: spVal("branchId") || null, vendorId: spVal("vendorId"),
          projectId: spVal("projectId") || null,
          items: [{ prItemId: spVal("prItemId") || null, itemId: spVal("itemId") || null,
            qty: spVal("qty"), uom: spVal("uom"), deliveryDate: spVal("deliveryDate"),
            netPricePaise: toPaise(spVal("price") || 0),
            gstRatePercent: spVal("gstRate") || null,
            accountAssignmentCat: spVal("projectId") ? "PROJECT" : "STOCK",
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
      (o.poNumber || "") + " · " + o.shortText + " · open " + o.openQty + " " + o.uom]);
    const act = (path, body) => async () => {
      const r2 = await api(path, { method: "POST", quiet: true, body: JSON.stringify(body || {}) });
      if (!r2.res.ok) return showErr(r2.data, r2.res);
      renderPurchase();
    };
    status.textContent = docs.length + (isGrn ? " server GRNs" : " server SES/RA") +
      " · open PO items: " + ((openR.data.rows || []).length);
    if (isGrn) {
      bodyNode.append(p2pTable(
        [{ label: "GRN" }, { label: "PO" }, { label: "CHALLAN" }, { label: "ITEMS (acc/rej)" }, { label: "VALUE" }, { label: "STATUS" }, { label: "" }],
        docs.map((d) => [d.number || d.tmpNumber, d.poNumber || "—", d.challanNo,
          d.items.map((i) => i.shortText + " " + i.acceptedQty + "/" + i.rejectedQty + " " + i.uom).join("; "),
          money(d.totalValuePaise), d.status,
          actionCell([d.status === "DRAFT" ? smallBtn("Post", act(`/api/p2p/grn/${d.id}/post`)) : null,
            d.status === "POSTED" ? smallBtn("Reverse", act(`/api/p2p/grn/${d.id}/reverse`, { reason: "Reversed from UI" })) : null].filter(Boolean))]),
        "No server GRNs yet. Create below from an open PO item, then Post (GL: Dr Inventory/WIP, Cr GRNI)."));
      const inv = invR.data.rows || [];
      bodyNode.append(el("h3", "", "Inventory (MAP)"));
      bodyNode.append(p2pTable(
        [{ label: "ITEM" }, { label: "BRANCH" }, { label: "LOCATION" }, { label: "QTY" }, { label: "VALUE" }, { label: "MAP/UNIT" }],
        inv.map((i) => [i.shortText || i.itemKey, branchName(i.branchId), i.storageLocation,
          i.qtyOnHand + " " + i.uom, money(i.valuePaise), money(i.mapPaisePerUnit)]),
        "No stock yet — post a GRN."));
      const form = el("div", "form-row");
      spField(form, "poItemId", "Open PO Item *", "text", "", openOpts.length ? openOpts : [["", "Approve a Server PO first"]]);
      spField(form, "challanNo", "Challan No *"); spField(form, "vehicleNo", "Vehicle No");
      spField(form, "receivedQty", "Received Qty *", "number", "");
      spField(form, "acceptedQty", "Accepted Qty *", "number", "");
      spField(form, "rejectedQty", "Rejected Qty", "number", "0");
      spField(form, "rejectionReason", "Rejection Reason");
      spField(form, "storageLocation", "Storage Location", "text", "MAIN");
      const btn = el("button", "primary", "Create GRN (draft)"); btn.type = "button";
      btn.addEventListener("click", async () => {
        const r2 = await api("/api/p2p/grn", { method: "POST", quiet: true, body: JSON.stringify({
          companyId, challanNo: spVal("challanNo"), vehicleNo: spVal("vehicleNo"),
          items: [{ poItemId: spVal("poItemId"), receivedQty: spVal("receivedQty"),
            acceptedQty: spVal("acceptedQty"), rejectedQty: spVal("rejectedQty") || "0",
            rejectionReason: spVal("rejectionReason") || null,
            storageLocation: spVal("storageLocation") || null }] }) });
        if (!r2.res.ok) return showErr(r2.data, r2.res);
        status.textContent = "GRN draft " + r2.data.grn.tmpNumber + " created. Post it from the table.";
        renderPurchase();
      });
      form.append(btn); bodyNode.append(form);
    } else {
      bodyNode.append(p2pTable(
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
      spField(form, "poItemId", "Open PO/WO Item *", "text", "", openOpts.length ? openOpts : [["", "Approve a Server PO/WO first"]]);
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
    bodyNode.append(p2pTable(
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
    spField(form, "billVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Server Vendor first"]]);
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
    bodyNode.append(p2pTable(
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
    spField(form, "noteVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Server Vendor first"]]);
    spField(form, "noteBillItemIdx", "Bill Item *", "text", "",
      billItems.length ? billItems.map((x, i) => [String(i),
        (x.bill.number || x.bill.tmpNumber) + " · " + x.item.shortText + " · qty " + x.item.qty])
        : [["", "Post a Server Bill first"]]);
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
    bodyNode.append(p2pTable(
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
    spField(form, "payVendorId", "Vendor *", "text", "", vendOpts.length ? vendOpts : [["", "Create Server Vendor first"]]);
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
    bodyNode.append(p2pTable([{ label: "BRANCH" }, { label: "DOC" }, { label: "FY" }, { label: "PREFIX" }, { label: "NEXT" }],
      data.numbering.map((n) => [branchName(n.branchId), n.docType, n.fy || "—", n.prefix, String(n.nextNumber)]),
      "No numbering yet — seed defaults (Approver/Admin)."));
    bodyNode.append(el("h3", "", "Tolerances (editable master, not hard-coded)"));
    bodyNode.append(p2pTable([{ label: "KEY" }, { label: "%" }, { label: "AMOUNT (paise)" }, { label: "DAYS" }],
      data.tolerances.map((t) => [t.toleranceKey, t.percent ?? "—",
        t.amountPaise ?? "—", t.days ?? "—"]), "No tolerances yet."));
    bodyNode.append(el("h3", "", "Approval rules"));
    bodyNode.append(p2pTable([{ label: "DOC" }, { label: "LEVEL" }, { label: "APPROVER" }],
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
    bodyNode.append(p2pTable(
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
    spField(form, "state", "State *", "text", "Maharashtra"); spField(form, "stateCode", "State Code *", "text", "27");
    spField(form, "pin", "PIN *"); spField(form, "pan", "PAN"); spField(form, "gstin", "GSTIN");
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
        address: spVal("address"), city: spVal("city"), state: spVal("state"),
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
    bodyNode.append(p2pTable(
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
    bodyNode.append(p2pTable(
      [{ label: "ACCOUNT" }, { label: "TYPE" }, { label: "GROUP / ROOT" }, { label: "BALANCE", right: true }, { label: "STATUS" }],
      rows, "No chart of accounts yet."));
  } else if (financeTab === "periods") {
    const check = openingBalanceCheck(state);
    const note = el("p", "balance-note" + (check.balanced ? "" : " warn"),
      check.balanced
        ? `✓ Opening balances agree: Dr ${money(check.debit)} = Cr ${money(check.credit)}. FY can go live.`
        : `Opening balances do not agree: Dr ${money(check.debit)} vs Cr ${money(check.credit)} (difference ${money(Math.abs(check.diff))}). Fix ledger openings before go-live.`);
    bodyNode.append(note);
    bodyNode.append(p2pTable(
      [{ label: "FINANCIAL YEAR" }, { label: "COMPANY" }, { label: "FROM" }, { label: "TO" }, { label: "STATUS" }],
      state.financialYears.map((fy) => [fy.label, companyById(fy.companyId)?.name || "—",
        fmtDate(fy.startDate), fmtDate(fy.endDate), fy.status]),
      "No financial years yet."));
    bodyNode.append(el("h3", "report-sub", "Accounting periods"));
    bodyNode.append(p2pTable(
      [{ label: "PERIOD" }, { label: "COMPANY" }, { label: "FROM" }, { label: "TO" }, { label: "STATUS" }, { label: "" }],
      [...state.accountingPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((pr) => [
        pr.label, companyById(pr.companyId)?.name || "—", fmtDate(pr.startDate), fmtDate(pr.endDate), pr.status,
        actionCell(["Open", "Closed", "Locked"].filter((s) => s !== pr.status).map((s) =>
          smallBtn(s === "Open" ? "Reopen" : s, () => {
            try { setPeriodStatus(state, pr.id, s); save(); render(); } catch (err) { toast(err.message); }
          })))]),
      "No accounting periods yet."));
  } else if (financeTab === "bank") {
    bodyNode.append(p2pTable(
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
        bodyNode.append(p2pTable(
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
    bodyNode.append(p2pTable(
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
      bodyNode.append(p2pTable(
        [{ label: "DATE" }, { label: "TYPE" }, { label: "CHALLAN NO" }, { label: "SECTION" }, { label: "AMOUNT", right: true }, { label: "" }],
        state.taxChallans.map((c) => [fmtDate(c.date), c.type, c.challanNo || "—", c.section || "—",
          { text: money(c.amount), right: true },
          actionCell([c.journalRef ? journalButton(c.journalRef) : null])]),
        "No challans yet."));
    }
  } else if (financeTab === "assets") {
    bodyNode.append(p2pTable(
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
    bodyNode.append(p2pTable(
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
    bodyNode.append(p2pTable(
      [{ label: "FINANCIAL YEAR" }, { label: "COMPANY" }, { label: "STATUS" }, { label: "" }],
      state.financialYears.map((fy) => [fy.label, companyById(fy.companyId)?.name || "—", fy.status,
        actionCell([fy.status === "Open" ? smallBtn("Close FY", () => openFinanceDialog("yearEnd", fy)) : null])]),
      "No financial years yet."));
    if (state.yearEndClosings.length) {
      bodyNode.append(el("h3", "report-sub", "Closings"));
      bodyNode.append(p2pTable(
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
  setState(next) { state = withP2PDefaults(next); },
  p2p: { createVendor, createItem, createPR, approvePR, createPO, approvePO, createGRN,
    createVendorInvoice, createDebitNote, createVendorPayment, reverseP2PDocument,
    vendorAgeing, vendorLedger, vendorAdvanceBalance, invoiceOutstanding,
    balanceSheet, verifyBooks, ensureP2PLedgers },
  finance: { postJournal, createFinancialYear, setPeriodStatus, openingBalanceCheck,
    createAccountGroup, createBankAccount, importBankStatement, parseBankCsv,
    autoMatchBank, manualMatchBank, brsSummary, gstFinanceSummary, gstSetOff,
    gstr1Rows, gstr3bSummary, tdsFinanceSummary, payTaxChallan, form26qRows,
    createFixedAsset, depreciationAmount, assetNbv, runDepreciation,
    createAccrual, reverseAccrual, dueAccruals, closeFinancialYear, financeRole,
    trialBalanceRows, profitLossData, balanceSheetAsOf, cashFlowData, dayBookRows,
    groupSummaryRows, ledgerStatement, reportCsv, entriesFor, rootOfLedger,
    ensureFinanceDefaults },
  d3: { loadD3, d3LocalExecutive, d3LocalController, d3LocalApprovals, D3_KINDS },
  sanitizeState, validateImport, reverseVoucher, validateManualVoucher, softDeleteMaster,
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
    if ((opts.method || "GET") === "POST" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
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
  window.NexoraApi = { api, get user() { return currentUser; } };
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

