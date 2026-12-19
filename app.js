"use strict";
/* Nexora v3.1 (formerly LedgerFlow) — static, local-first ERP finance dashboard.
   v3 adds Company Master, Project Master and User Management;
   vouchers carry companyId/projectId and reports filter by them.
   Accounting model: every voucher expands into balanced debit/credit
   entries (see voucherEntries). Amount is the value before GST/TDS.
   Receipt: Dr bank/cash (net), Dr TDS Receivable, Cr income/customer, Cr GST Payable.
   Payment: Dr expense/vendor, Dr Input GST, Cr TDS Payable, Cr bank/cash (net).
   Journal / Contra: Dr one ledger, Cr another (no GST/TDS). */

const STORAGE_KEY = "ledgerflow-state-v4";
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
const VOUCHER_PREFIX = { Receipt: "RV", Payment: "PV", Journal: "JV", Contra: "CV" };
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
const PURCHASE_TABS = [
  ["vendors", "Vendors"], ["items", "Items"], ["prs", "Requisitions"], ["pos", "Purchase Orders"],
  ["grns", "GRN"], ["invoices", "Vendor Invoices"], ["debitNotes", "Debit Notes"],
  ["payments", "Payments"], ["outstanding", "Outstanding / Ageing"]
];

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


const MODULES = ["Dashboard", "Companies", "Projects", "Vouchers", "Purchase", "Ledgers", "Reports", "Users", "Backup & Data"];
const PERMISSIONS = ["Admin", "HOD", "Approval", "Draft", "View"];
const COMPANY_STATUSES = ["Ltd Company", "Private Limited", "LLP", "Partnership", "Proprietorship", "Trust", "Society", "Other"];
const DEMO_HASHES = {
  admin: "e86f78a8a3caf0b60d8e74e5942aa6d86dc150cd3c03338aef25b7d2d7e3acc7",
  hod: "929b6c4715e939bd909aff4810b058e149c62f71155af7ef48e342194d8d4994",
  view: "59a915a50c0e7b25fcdb576c29846c263ef116b095fa75635fcd7dbcd611250e"
};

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
    { ...base, id: "user-admin", login: "admin", name: "Admin User", passwordHash: DEMO_HASHES.admin, hashAlgo: "SHA-256",
      mobile: "9000000001", email: "admin@example.com", permission: "Admin",
      accessCompanies: allCompanies, accessProjects: allProjects },
    { ...base, id: "user-hod", login: "hod", name: "HOD User", passwordHash: DEMO_HASHES.hod, hashAlgo: "SHA-256",
      mobile: "9000000002", email: "hod@example.com", permission: "HOD",
      accessCompanies: allCompanies.slice(0, 1), accessProjects: allProjects.slice(0, 2), frontPage: "Reports" },
    { ...base, id: "user-view", login: "view", name: "View User", passwordHash: DEMO_HASHES.view, hashAlgo: "SHA-256",
      mobile: "9000000003", email: "view@example.com", permission: "View", hideForms: ["Users", "Backup & Data"],
      accessCompanies: allCompanies.slice(0, 1), accessProjects: allProjects.slice(0, 1),
      dashboardBiCharts: "No", frontPage: "Dashboard" }
  ];
}
function sampleCompanies() {
  return [
    { ...defaultCompany(), id: "company-srel", name: "Strategic Real Estate Ltd", code: "SREL",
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
    { ...defaultProject("company-srel"), id: "project-evio", name: "Evio Project", code: "EVIO-001",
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
  return withP2PDefaults({ version: 4, ledgers: defaultLedgers(), vouchers: [], companies, projects,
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
      amount, gstRate, tdsRate, narration, companyId, projectId
    };
  };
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
  const st = withP2PDefaults({ version: 4, ledgers, vouchers, companies, projects, users: seedUsers(companies, projects) });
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
    status: c.status === "Inactive" ? "Inactive" : "Active"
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
    remarks: str(pr.remarks), status: pr.status === "Inactive" ? "Inactive" : "Active"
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
    maximumPendingTasks: Math.max(0, Math.floor(Number(u.maximumPendingTasks) || 0))
  }));
}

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
        type: ["Receipt", "Payment", "Journal", "Contra"].includes(t.type) ? t.type : "Journal",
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
        immutable: Boolean(t.immutable)
      };
    });
  const base = { version: 4, ledgers, vouchers, companies, projects, users };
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
        amount: round2(t.amount), gstRate: 0, tdsRate: 0,
        narration: String(t.ledger || ""),
        companyId: state.companies[0].id, projectId: state.projects[0].id
      });
    });
    return state.vouchers.length ? state : null;
  } catch { return null; }
}

function loadState() {
  for (const key of [STORAGE_KEY, V3_STORAGE_KEY, V2_STORAGE_KEY]) {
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
function dashVouchers() { return vouchersFor($("#dashCompanyFilter").value, $("#dashProjectFilter").value); }
function reportVouchers() { return vouchersFor($("#reportCompanyFilter").value, $("#reportProjectFilter").value); }

function renderKpis() {
  const vouchers = dashVouchers();
  const filtered = Boolean($("#dashCompanyFilter").value || $("#dashProjectFilter").value);
  const movements = ledgerBalances(false, vouchers);
  const withOpening = ledgerBalances(!filtered, vouchers);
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

  const tax = taxSummary(vouchers);
  $("#gstNet").textContent = money(tax.net);
  $("#gstDetail").textContent = `Output ${money(tax.output)} − input ${money(tax.input)}`;
  $("#tdsPayable").textContent = money(tax.tdsPayable);
  $("#tdsReceivable").textContent = money(tax.tdsReceivable);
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
  const now = new Date();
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
    if (v.immutable) { wrap.append(el("span", "tag", "P2P posted")); actions.append(wrap); tr.append(actions); body.append(tr); return; }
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
    (v) => v.debitLedgerId === ledger.id || v.creditLedgerId === ledger.id ||
      (Array.isArray(v.lines) && v.lines.some((l) => l.ledgerId === ledger.id)));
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
  const vouchers = reportVouchers();
  const filtered = Boolean($("#reportCompanyFilter").value || $("#reportProjectFilter").value);
  const balances = ledgerBalances(!filtered, vouchers);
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
    note.textContent = filtered
      ? `Difference of ${money(Math.abs(diff))} in this filtered view (opening balances are included only in the all-companies view).`
      : `Difference of ${money(Math.abs(diff))} — check opening balances (total Dr openings should equal total Cr openings).`;
    note.className = "balance-note warn";
  }

  const movements = ledgerBalances(false, vouchers);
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
  const tax = taxSummary(vouchers);
  $("#repGstOutput").textContent = money(tax.output);
  $("#repGstInput").textContent = money(tax.input);
  $("#repGstNet").textContent = money(tax.net);
  $("#repTdsPayable").textContent = money(tax.tdsPayable);
  $("#repTdsReceivable").textContent = money(tax.tdsReceivable);
  renderBalanceSheet();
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
  fillCompanySelect($("#voucherCompany"), { selected: voucher?.companyId || $("#voucherCompanyFilter").value || state.companies[0]?.id });
  fillProjectSelect($("#voucherProject"), $("#voucherCompany").value,
    { emptyLabel: "No project", selected: voucher?.projectId || "" });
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
  if (confirm(`Delete company "${company.name}"?`)) {
    state.companies = state.companies.filter((c) => c.id !== company.id);
    save(); render(); toast(`Company "${company.name}" deleted.`);
  }
}
function deleteProject(project) {
  if (state.vouchers.some((v) => v.projectId === project.id)) {
    toast(`"${project.name}" is used by vouchers and cannot be deleted.`);
    return;
  }
  if (confirm(`Delete project "${project.name}"?`)) {
    state.projects = state.projects.filter((pr) => pr.id !== project.id);
    save(); render(); toast(`Project "${project.name}" deleted.`);
  }
}
function deleteUser(user) {
  const activeAdmins = state.users.filter((u) => u.permission === "Admin" && u.active === "Yes");
  if (user.permission === "Admin" && user.active === "Yes" && activeAdmins.length <= 1) {
    toast("The last active Admin user cannot be deleted.");
    return;
  }
  if (confirm(`Delete user "${user.login}"?`)) {
    state.users = state.users.filter((u) => u.id !== user.id);
    save(); render(); toast(`User "${user.login}" deleted.`);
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
  buildMasterForm($("#companyFields"), companyFields(), company || { ...defaultCompany(), name: "", code: "" });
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
      v.amount, v.gstRate, gstOf(v), v.tdsRate, tdsOf(v), netOf(v), v.narration]);
  const csv = [header, ...rows]
    .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(","))
    .join("\n");
  download("nexora-vouchers.csv", csv, "text/csv;charset=utf-8;");
  toast("Vouchers exported to CSV.");
}

/* ---------- events ---------- */

const VIEWS = ["dashboard", "companies", "projects", "vouchers", "purchase", "ledgers", "reports", "users", "data"];
function showView(name) {
  const view = VIEWS.includes(name) ? name : "dashboard";
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  const crumb = $("#crumbView");
  if (crumb) crumb.textContent = { dashboard: "Dashboard", companies: "Companies", projects: "Projects",
    vouchers: "Vouchers", purchase: "Purchase", ledgers: "Ledgers", reports: "Reports", users: "Users", data: "Backup & Data" }[view] || "Dashboard";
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
  ["#dashCompanyFilter", "#dashProjectFilter", "#voucherCompanyFilter", "#voucherProjectFilter",
   "#reportCompanyFilter", "#reportProjectFilter"].forEach((sel) =>
    $(sel).addEventListener("change", render));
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
  $("#p2pForm")?.addEventListener("submit", (event) => { event.preventDefault(); submitP2PDialog(); });
  $("#printBtn").addEventListener("click", () => window.print());

  $("#voucherType").addEventListener("change", applyTypeDefaults);
  ["amount", "gstRate", "tdsRate"].forEach((id) =>
    $("#" + id).addEventListener("input", updateVoucherCalc));


  $("#companyForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const data = readMasterForm(companyFields());
    data.code = (data.code || companyCodeOf(data.name)).toUpperCase();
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
    const companyId = $("#voucherCompany").value;
    const projectId = $("#voucherProject").value;
    if (!companyId || !companyById(companyId)) {
      error.textContent = "Select a company."; return;
    }
    if (projectId && projectById(projectId)?.companyId !== companyId) {
      error.textContent = "Selected project does not belong to the selected company."; return;
    }
    const voucher = {
      id: editingVoucherId || uid(),
      date: $("#voucherDate").value || todayISO(),
      number, type, debitLedgerId, creditLedgerId, amount,
      gstRate: taxable ? Number($("#gstRate").value) : 0,
      tdsRate: taxable ? Number($("#tdsRate").value) : 0,
      narration: $("#narration").value.trim(),
      companyId, projectId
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
    if (!confirm("Load sample data? This replaces current companies, projects, users, ledgers and vouchers.")) return;
    state = sampleState();
    save(); render();
    toast("Sample data loaded.");
  };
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
      const restored = sanitizeState(JSON.parse(text));
      if (!restored) { toast("That file is not a valid Nexora backup."); return; }
      if (!confirm("Restore this backup? It replaces current companies, projects, users, ledgers and vouchers.")) return;
      state = restored;
      save(); render();
      toast("Backup restored.");
    }).catch(() => toast("Could not read that backup file."));
  });

  const crumbDate = $("#crumbDate");
  if (crumbDate) crumbDate.textContent = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  $("#topSearchBtn")?.addEventListener("click", () => {
    window.location.hash = "#vouchers";
    setTimeout(() => $("#searchInput")?.focus(), 60);
  });
  $("#topBellBtn")?.addEventListener("click", () => toast("No new notifications."));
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
function checkPeriodLock(st, date) {
  if (st.periodLock && st.periodLock.lockedUpto && date <= st.periodLock.lockedUpto) {
    throw new Error(`Period is locked up to ${st.periodLock.lockedUpto}; posting dated ${date} is blocked.`);
  }
}
/* Atomic balanced multi-line journal into the same voucher engine. */
function postJournal(st, doc) {
  checkPeriodLock(st, doc.date);
  const lines = doc.lines.filter((l) => l.ledgerId && (round2(l.debit) > 0 || round2(l.credit) > 0))
    .map((l) => ({ ledgerId: l.ledgerId, debit: round2(l.debit), credit: round2(l.credit) }));
  const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (!lines.length || totalDr <= 0) throw new Error("Journal has no posting lines.");
  if (totalDr !== totalCr) throw new Error(`Journal not balanced: Dr ${totalDr} vs Cr ${totalCr}.`);
  const firstDr = lines.find((l) => l.debit > 0), firstCr = lines.find((l) => l.credit > 0);
  const voucher = {
    id: uid(), date: doc.date, number: doc.number, type: "Journal",
    debitLedgerId: firstDr.ledgerId, creditLedgerId: firstCr.ledgerId,
    amount: totalDr, gstRate: 0, tdsRate: 0, narration: doc.narration || "",
    companyId: doc.companyId || st.companies[0]?.id || "", projectId: doc.projectId || "",
    lines, source: { docType: doc.docType, docId: doc.docId }, immutable: true
  };
  st.vouchers.push(voucher);
  return voucher.id;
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
  const gst = round2(lines.reduce((s, l) => s + l.qty * l.rate * l.gstRate / 100, 0));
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
  const gstAmount = round2(lines.reduce((s, l) => s + l.qty * l.rate * l.gstRate / 100, 0));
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
  const gstAmount = round2(lines.reduce((s, l) => s + l.qty * l.rate * l.gstRate / 100, 0));
  const vendor = vendorByIdIn(st, invoice.vendorId);
  const split = gstSplit(st, vendor, invoice.companyId, gstAmount);
  const total = round2(taxable + gstAmount);
  if (total > invoiceOutstanding(invoice) + 0.005 && invoiceOutstanding(invoice) <= 0) {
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
  if (advanceAdjusted > vendorAdvanceBalance(st, vendor.id) + 0.005) {
    throw new Error("Advance adjustment exceeds available vendor advance.");
  }
  const allocations = (data.allocations || []).filter((a) => a && round2(a.amount) > 0)
    .map((a) => ({ invoiceId: a.invoiceId, amount: round2(a.amount) }));
  const allocatedTotal = round2(allocations.reduce((s, a) => s + a.amount, 0));
  if (type === "Payment") {
    if (allocatedTotal > round2(amount + advanceAdjusted) + 0.005) {
      throw new Error("Allocations exceed payment amount (over-allocation blocked).");
    }
    allocations.forEach((a) => {
      const inv = st.vendorInvoices.find((d) => d.id === a.invoiceId);
      if (!inv || inv.vendorId !== vendor.id) throw new Error("Allocation invoice does not belong to this vendor.");
      if (a.amount > invoiceOutstanding(inv) + 0.005) {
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
    postJournal(st, { date: reversalDate, number: "REV-" + doc.number, docType: docType + "Reversal",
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
  const saved = state;
  /* ledgerBalances reads global state ledgers; temporarily point it at st */
  const balances = new Map(st.ledgers.map((l) => [l.id, 0]));
  if (includeOpening) st.ledgers.forEach((l) =>
    balances.set(l.id, l.openingType === "Dr" ? l.openingBalance : -l.openingBalance));
  (vouchers || st.vouchers).forEach((v) => {
    const entries = Array.isArray(v.lines) && v.lines.length ? v.lines : null;
    if (entries) entries.forEach((e) => {
      if (balances.has(e.ledgerId)) balances.set(e.ledgerId, balances.get(e.ledgerId) + e.debit - e.credit);
    });
    else if (st === saved) voucherEntries(v).forEach((e) => {
      if (balances.has(e.ledgerId)) balances.set(e.ledgerId, balances.get(e.ledgerId) + e.debit - e.credit);
    });
  });
  const movements = new Map(st.ledgers.map((l) => [l.id, 0]));
  (vouchers || st.vouchers).forEach((v) => {
    const entries = Array.isArray(v.lines) && v.lines.length ? v.lines
      : (st === saved ? voucherEntries(v) : []);
    entries.forEach((e) => {
      if (movements.has(e.ledgerId)) movements.set(e.ledgerId, movements.get(e.ledgerId) + e.debit - e.credit);
    });
  });
  const BS_GROUPS = new Set(["Capital Account", "Cash-in-Hand", "Bank Accounts", "Sundry Debtors",
    "Sundry Creditors", "Current Assets", "Current Liabilities", "Duties & Taxes",
    "Fixed Assets", "Loans & Advances"]);
  const assets = [], liabilities = [];
  let income = 0, expenses = 0;
  st.ledgers.forEach((l) => {
    if (INCOME_GROUPS.has(l.group)) income += -movements.get(l.id);
    if (EXPENSE_GROUPS.has(l.group)) expenses += movements.get(l.id);
    if (!BS_GROUPS.has(l.group)) return;
    const bal = round2(balances.get(l.id));
    if (!bal) return;
    if (bal > 0) assets.push({ name: l.name, group: l.group, amount: bal });
    else liabilities.push({ name: l.name, group: l.group, amount: -bal });
  });
  const retained = round2(income - expenses);
  const totalAssets = round2(assets.reduce((s, r) => s + r.amount, 0));
  const totalLiabilities = round2(liabilities.reduce((s, r) => s + r.amount, 0));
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
      lines: [{ itemId: steel.id, qty: 100, rate: 500 }, { itemId: cement.id, qty: 50, rate: 350 }] });
    approvePO(st, po.id);
    createGRN(st, { date: dateMonthsAgo(1, 6), poId: po.id,
      lines: [{ itemId: steel.id, acceptedQty: 100 }, { itemId: cement.id, acceptedQty: 50 }] });
    const inv = createVendorInvoice(st, { vendorId: v1.id, poId: po.id, vendorBillNo: "SST/2026/101",
      billDate: dateMonthsAgo(1, 8), companyId: "company-srel", projectId: "project-evio",
      lines: [{ itemId: steel.id, qty: 100, rate: 500 }, { itemId: cement.id, qty: 50, rate: 350 }] });
    const bank = st.ledgers.find((l) => l.name === "Bank Account");
    createVendorPayment(st, { vendorId: v1.id, type: "Payment", date: dateMonthsAgo(0, 5),
      bankLedgerId: bank.id, amount: 40000, companyId: "company-srel", projectId: "project-evio",
      allocations: [{ invoiceId: inv.id, amount: 40000 }] });
    createVendorInvoice(st, { vendorId: v2.id, vendorBillNo: "CS-778", billDate: dateMonthsAgo(0, 4),
      companyId: "company-llp", projectId: "project-erp",
      lines: [{ itemId: support.id, qty: 1, rate: 20000 }] });
  } catch (err) { /* seed must never break sample data */ }
}

/* ---------- Purchase UI ---------- */
let purchaseTab = "vendors";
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
  const title = PURCHASE_TABS.find(([k]) => k === purchaseTab)[1];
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
  const vendorName = (id) => vendorByIdIn(state, id)?.name || "—";
  const cp = (d) => `${companyById(d.companyId)?.name || "—"} / ${projectById(d.projectId)?.name || "No project"}`;
  if (purchaseTab === "vendors") {
    bodyNode.append(p2pTable(
      [{ label: "VENDOR" }, { label: "GSTIN / PAN" }, { label: "STATE" }, { label: "TERMS" }, { label: "TDS" }, { label: "OUTSTANDING", right: true }, { label: "" }],
      state.vendors.map((v) => {
        const out = round2(state.vendorInvoices.filter((i) => i.vendorId === v.id && i.status !== "Reversed")
          .reduce((s, i) => s + invoiceOutstanding(i), 0));
        return [`${v.code} · ${v.name}`, `${v.gstin || "—"} / ${v.pan || "—"}`, v.state || "—",
          `${v.paymentTermsDays} days`, v.tdsRate ? `${v.tdsSection} ${v.tdsRate}%` : "—",
          { text: money(out), right: true },
          actionCell([smallBtn("Edit", () => openP2PDialog("vendors", v)),
            smallBtn("Ledger", () => showVendorLedger(v))])];
      }), "No vendors yet."));
  } else if (purchaseTab === "items") {
    bodyNode.append(p2pTable(
      [{ label: "ITEM" }, { label: "TYPE" }, { label: "HSN/SAC" }, { label: "UOM" }, { label: "GST" }, { label: "GL ACCOUNT" }, { label: "" }],
      state.items.map((i) => [`${i.code} · ${i.name}`, i.type, i.hsnSac || "—", i.uom, `${i.gstRate}%`,
        ledgerById(i.glLedgerId)?.name || "—",
        actionCell([smallBtn("Edit", () => openP2PDialog("items", i))])]), "No items yet."));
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
function fieldHtml(container, key, label, type, options, value) {
  const wrap = el("div", "master-field");
  const lab = el("label", "", label); lab.htmlFor = "p2p-" + key;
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
  input.id = "p2p-" + key;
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
      rate.placeholder = "Rate ₹"; rate.value = line?.rate ?? "";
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
    rate: Number(row.querySelector(".p2p-line-rate")?.value) || 0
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
      const amount = Number(p2pVal("amount")) || 0;
      const advanceAdjusted = Number(p2pVal("advanceAdjusted")) || 0;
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
function renderBalanceSheet() {
  const assetsNode = $("#bsAssets"), liabNode = $("#bsLiabilities");
  if (!assetsNode || !liabNode) return;
  const vouchers = reportVouchers();
  const filtered = Boolean($("#reportCompanyFilter").value || $("#reportProjectFilter").value);
  const bs = balanceSheet(state, vouchers, !filtered);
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
  note.textContent = bs.balanced
    ? "✓ Balance sheet balances — Assets = Liabilities + Retained earnings."
    : filtered
      ? "Filtered view: opening balances are included only in the all-companies view, so this may not balance."
      : "Balance sheet does not balance — check opening balances.";
  note.className = "balance-note" + (bs.balanced ? "" : " warn");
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
  sanitizeState, sampleState, emptyState, vouchersFor, taxSummary,
  ledgerBalances, voucherEntries, validateCompany, validateProject,
  validateUser, passwordPolicyError, hashPassword
};
/* Legacy alias for older backups/tests; storage keys are unchanged. */
window.LedgerFlow = window.Nexora;
