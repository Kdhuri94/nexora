"use strict";
/* Nexora v3.1 (formerly LedgerFlow) — static, local-first ERP finance dashboard.
   v3 adds Company Master, Project Master and User Management;
   vouchers carry companyId/projectId and reports filter by them.
   Accounting model: every voucher expands into balanced debit/credit
   entries (see voucherEntries). Amount is the value before GST/TDS.
   Receipt: Dr bank/cash (net), Dr TDS Receivable, Cr income/customer, Cr GST Payable.
   Payment: Dr expense/vendor, Dr Input GST, Cr TDS Payable, Cr bank/cash (net).
   Journal / Contra: Dr one ledger, Cr another (no GST/TDS). */

const STORAGE_KEY = "ledgerflow-state-v3";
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


const MODULES = ["Dashboard", "Companies", "Projects", "Vouchers", "Ledgers", "Reports", "Users", "Backup & Data"];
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
  return { version: 3, ledgers: defaultLedgers(), vouchers: [], companies, projects,
    users: seedUsers(companies, projects).slice(0, 1) };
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
  return { version: 3, ledgers, vouchers, companies, projects, users: seedUsers(companies, projects) };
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
        companyId, projectId
      };
    });
  return { version: 3, ledgers, vouchers, companies, projects, users };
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
  for (const key of [STORAGE_KEY, V2_STORAGE_KEY]) {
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

const VIEWS = ["dashboard", "companies", "projects", "vouchers", "ledgers", "reports", "users", "data"];
function showView(name) {
  const view = VIEWS.includes(name) ? name : "dashboard";
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  const crumb = $("#crumbView");
  if (crumb) crumb.textContent = { dashboard: "Dashboard", companies: "Companies", projects: "Projects",
    vouchers: "Vouchers", ledgers: "Ledgers", reports: "Reports", users: "Users", data: "Backup & Data" }[view] || "Dashboard";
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

init();

/* Exposed for automated tests (read-only helpers + state snapshot). */
window.Nexora = {
  get state() { return state; },
  sanitizeState, sampleState, emptyState, vouchersFor, taxSummary,
  ledgerBalances, voucherEntries, validateCompany, validateProject,
  validateUser, passwordPolicyError, hashPassword
};
/* Legacy alias for older backups/tests; storage keys are unchanged. */
window.LedgerFlow = window.Nexora;
