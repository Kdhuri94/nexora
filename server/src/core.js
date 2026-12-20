"use strict";
/* Nexora server core: store, auth/RBAC, audit hash-chain, posting engine.
   No external deps. PostgreSQL schema in ../db/schema.sql; this in-memory
   adapter implements the same rules for tests/dev. Production must run the
   API against PostgreSQL (DATABASE_URL) — see README "Server deployment". */
const crypto = require("node:crypto");

const ROLES = ["Maker", "Checker", "Approver", "Auditor", "Admin", "Buyer", "Store", "AP"];
/* Policy defaults (Kiran can change): Maker create, Checker approve masters,
   Approver approve vouchers, Auditor read-only, Admin all except approve own.
   Session 8h; password >=10 upper/lower/digit/special; lockout 5 fails/15min. */
const POLICY = { sessionHours: 8, lockoutFails: 5, lockoutMinutes: 15 };
/* Per-company accounting framework setting (Kiran decision 2026-12-20):
   default "AS"; "Ind AS" only when the company's listing status / net
   worth requires it. Ind AS-only presentation items (Ind AS 115 contract
   assets, Ind AS 116 leases, Ind AS 12 deferred tax) stay behind this
   setting and are never enabled when framework is "AS". */
const FRAMEWORKS = ["AS", "Ind AS"];
const DEFAULT_FRAMEWORK = "AS";
const normalizeFramework = (v) => FRAMEWORKS.includes(v) ? v : DEFAULT_FRAMEWORK;
const frameworkFooter = (v) => `Framework: ${normalizeFramework(v)}. Presentation only; ` +
  "verify applicability (listing status, net worth) with the company's statutory auditor.";
const PERMISSIONS = {
  "voucher:create": ["Maker", "Approver", "Admin"],
  "voucher:approve": ["Approver", "Admin"],
  "voucher:reverse": ["Approver", "Admin"],
  "voucher:read": ROLES,
  "report:read": ROLES,
  /* Maker/Checker: Ledger, Day Book, Ageing only. Approver/Auditor/Admin:
     full read (all other reports incl. TB/P&L/BS/CF/group/GST/TDS/P2P/
     verify/control-reconciliation). */
  "report:basic": ROLES,
  "report:restricted": ["Approver", "Auditor", "Admin"],
  "master:request": ["Maker", "Checker", "Admin"],
  "master:approve": ["Checker", "Admin"],
  "p2p:read": ROLES,
  "p2p:master:create": ["Maker", "Checker", "Approver", "Admin", "Buyer", "AP"],
  "p2p:master:approve": ["Checker", "Approver", "Admin"],
  "p2p:config:write": ["Approver", "Admin"],
  /* Wave 1 QA-07 role segregation (master spec section 14): Buyer raises
     PR/PO, Store receives GRN/SES, AP books bills/notes/payments. None of
     the three can approve documents; AP cannot create PR/PO and Store
     cannot post bills. Generic doc:create is a legacy alias only. */
  "p2p:doc:create": ["Maker", "Checker", "Approver", "Admin"],
  "p2p:pr:create": ["Maker", "Checker", "Approver", "Admin", "Buyer"],
  "p2p:po:create": ["Maker", "Checker", "Approver", "Admin", "Buyer"],
  "p2p:grn:create": ["Maker", "Checker", "Approver", "Admin", "Store"],
  "p2p:ses:create": ["Maker", "Checker", "Approver", "Admin", "Store", "Buyer"],
  "p2p:bill:create": ["Maker", "Checker", "Approver", "Admin", "AP"],
  "p2p:note:create": ["Maker", "Checker", "Approver", "Admin", "AP"],
  "p2p:payment:create": ["Maker", "Checker", "Approver", "Admin", "AP"],
  "p2p:doc:approve": ["Checker", "Approver", "Admin"],
  "p2p:attachment:create": ["Maker", "Checker", "Approver", "Admin", "Buyer", "Store", "AP"],
  "p2p:bank:reveal": ["Approver", "Admin"],
  "audit:read": ["Auditor", "Admin"],
  "import": ["Admin"],
  "admin:reset": ["Admin"],
  "user:admin": ["Admin"]
};
const CONTROL_NAMES = new Set(["Trade Payables", "Vendor Payable",
  "GRNI - Goods Received Not Invoiced", "Input GST", "Input CGST", "Input SGST",
  "Input IGST", "Output CGST", "Output SGST", "Output IGST", "GST Payable",
  "TDS Payable", "TDS Receivable", "TCS Payable", "Inventory - Stock in Hand",
  "Inventory / WIP", "Vendor Advance", "Customer Advance", "Retention Payable"]);
const GROUP_ROOT = { "Cash-in-Hand": "Assets", "Bank Accounts": "Assets",
  "Sundry Debtors": "Assets", "Current Assets": "Assets", "Fixed Assets": "Assets",
  "Loans & Advances": "Assets", "Sundry Creditors": "Liabilities",
  "Current Liabilities": "Liabilities", "Duties & Taxes": "Liabilities",
  "Capital Account": "Equity", "Direct Income": "Income", "Indirect Income": "Income",
  "Direct Expenses": "Expenses", "Indirect Expenses": "Expenses" };

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code; }
}
const uid = () => crypto.randomUUID();
const nowISO = () => new Date().toISOString();
const fyOf = (date) => { const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1; return `${start}-${String(start + 1).slice(2)}`; };
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const csvCell = (v) => { let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s) || /(^|[\s\u00b7|])[=+\-@][A-Za-z0-9(]/.test(s)) s = "'" + s; // formula-injection guard (incl. mid-cell)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

/* ---------- passwords (scrypt; swap argon2id/bcrypt in production) ---------- */
function validatePassword(pw) {
  if (typeof pw !== "string" || pw.length < 10 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw)
      || !/\d/.test(pw) || !/[^A-Za-z0-9]/.test(pw))
    throw new HttpError(400, "Password must be >=10 chars with upper, lower, digit and special character");
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(pw, stored) {
  const [algo, salt, hash] = String(stored || "").split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const got = crypto.scryptSync(String(pw), salt, 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, "hex"));
}
/* ---------- JWT HS256 ---------- */
const b64u = (buf) => Buffer.from(buf).toString("base64url");
function signJwt(payload, secret, hours = POLICY.sessionHours) {
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ ...payload,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + hours * 3600 }));
  const sig = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
function verifyJwt(token, secret) {
  const [head, body, sig] = String(token || "").split(".");
  if (!head || !body || !sig) throw new HttpError(401, "Missing or invalid token");
  const expect = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect)))
    throw new HttpError(401, "Invalid token signature");
  let payload; try { payload = JSON.parse(Buffer.from(body, "base64url").toString()); }
  catch { throw new HttpError(401, "Invalid token payload"); }
  if (payload.exp * 1000 < Date.now()) throw new HttpError(401, "Token expired");
  return payload;
}

/* ---------- store (in-memory adapter; same rules as schema.sql) ---------- */
const canonical = (v) => Array.isArray(v) ? v.map(canonical)
  : (v && typeof v === "object")
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
const auditHash = (prev, row) => crypto.createHash("sha256")
  .update(prev + JSON.stringify(canonical({ ...row, hash: undefined }))).digest("hex");
class Store {
  constructor() {
    this.companies = []; this.users = []; this.ledgers = []; this.periods = [];
    this.vouchers = []; this.journalLines = []; this.changeRequests = [];
    this.masters = []; this.auditLog = []; this.revokedTokens = new Set();
    this.p2pVendors = []; this.p2pItems = []; this.p2pNumbering = [];
    this.p2pTolerances = []; this.p2pApprovalRules = []; this.p2pMasterChanges = [];
    this.p2pBranches = []; this.p2pBudgets = []; this.p2pPrs = []; this.p2pPrItems = [];
    this.p2pPos = []; this.p2pPoItems = []; this.p2pPoVersions = [];
    this.p2pGrns = []; this.p2pGrnItems = []; this.p2pSes = []; this.p2pSesItems = [];
    this.p2pSesMeasurements = []; this.p2pInventory = []; this.p2pInventoryLedger = [];
    this.p2pBills = []; this.p2pBillItems = []; this.p2pBillTdsBreakup = [];
    this.p2pRetentionLedger = []; this.p2pTdsSections = [];
    this.p2pNotes = []; this.p2pNoteItems = [];
    this.p2pPayments = []; this.p2pPaymentAllocs = [];
    this.p2pMigrationBatches = [];
    this.p2pAttachments = []; this.p2pDelegations = [];
    this.p2pSchemaReady = true;
  }
  addCompany(company) {
    company.framework = normalizeFramework(company.framework);
    this.companies.push(company); return company;
  }
  transaction(fn) {                       // one DB transaction equivalent
    /* Snapshot EVERY array collection (incl. notes/payments/migration,
       which a hand-listed snapshot previously missed on rollback). */
    const snapshot = {};
    for (const [k, v] of Object.entries(this))
      if (Array.isArray(v)) snapshot[k] = structuredClone(v);
    const revoked = new Set(this.revokedTokens || []);
    try { return fn(); } catch (e) {
      Object.assign(this, snapshot); this.revokedTokens = revoked; throw e;
    }
  }
  audit(user, action, entity, entityId, oldValue, newValue) {
    const prev = this.auditLog.length ? this.auditLog[this.auditLog.length - 1].hash : "GENESIS";
    const row = { seq: this.auditLog.length + 1, at: nowISO(),
      userId: user ? user.id : null, userEmail: user ? user.email : null,
      action, entity, entityId: entityId ?? null,
      oldValue: oldValue ?? null, newValue: newValue ?? null,
      requestId: this._requestId || null, prevHash: prev };
    row.hash = auditHash(prev, row);
    this.auditLog.push(row); return row;
  }
}
function verifyAuditChain(rows) {
  let prev = "GENESIS";
  for (const row of rows) {
    if (row.prevHash !== prev) return { ok: false, seq: row.seq, reason: "prev_hash mismatch (row edited/deleted)" };
    const expect = auditHash(prev, row);
    if (expect !== row.hash) return { ok: false, seq: row.seq, reason: "hash mismatch (row tampered)" };
    prev = row.hash;
  }
  return { ok: true, rows: rows.length };
}

/* ---------- posting engine (the ONLY way books are written) ---------- */
function postJournal(store, actor, doc) {
  return store.transaction(() => {
    const { companyId, date, series, type = "Journal", narration = "",
      source = "manual", lines, idempotencyKey = null, status = "Posted",
      reversalOf = null, failMidway = false } = doc;
    if (idempotencyKey) {
      const dup = store.vouchers.find((v) => v.companyId === companyId && v.idempotencyKey === idempotencyKey);
      if (dup) return dup;                                  // idempotent retry
    }
    if (!store.companies.some((c) => c.id === companyId)) throw new HttpError(400, "Unknown company");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new HttpError(400, "Invalid date");
    const period = store.periods.find((p) => p.companyId === companyId
      && date >= p.periodStart && date <= p.periodEnd);
    if (period && period.status !== "Open")
      throw new HttpError(409, `Period ${period.fy} ${period.periodStart} is ${period.status}; posting blocked`);
    if (!Array.isArray(lines) || lines.length < 2) throw new HttpError(400, "At least two journal lines required");
    let dr = 0, cr = 0;
    for (const l of lines) {
      const ledger = store.ledgers.find((x) => x.id === l.ledgerId && x.companyId === companyId);
      if (!ledger) throw new HttpError(400, `Unknown ledger ${l.ledgerId}`);
      if (!ledger.active) throw new HttpError(400, `Ledger ${ledger.name} is inactive`);
      if (!Number.isInteger(l.debitPaise) || !Number.isInteger(l.creditPaise)
          || l.debitPaise < 0 || l.creditPaise < 0)
        throw new HttpError(400, "Amounts must be non-negative integer paise");
      if (l.debitPaise > 0 && l.creditPaise > 0) throw new HttpError(400, "Line cannot be both Dr and Cr");
      if (l.debitPaise === 0 && l.creditPaise === 0) throw new HttpError(400, "Zero line not allowed");
      if (source === "manual" && (ledger.isControl || CONTROL_NAMES.has(ledger.name)))
        throw new HttpError(403, `Manual journal blocked on control ledger ${ledger.name}; use the module`);
      dr += l.debitPaise; cr += l.creditPaise;
    }
    if (dr !== cr || dr === 0) throw new HttpError(400, `Unbalanced journal: Dr ${dr} != Cr ${cr} paise`);
    const fy = fyOf(date);
    const number = doc.number ?? (Math.max(0, ...store.vouchers
      .filter((v) => v.companyId === companyId && v.series === series && v.fy === fy)
      .map((v) => v.number)) + 1);
    if (store.vouchers.some((v) => v.companyId === companyId && v.series === series
        && v.number === number && v.fy === fy))
      throw new HttpError(409, `Duplicate voucher ${series}-${number} in FY ${fy}`);
    const voucher = { id: uid(), companyId, series, number, fy, date, type, narration,
      source, status, createdBy: actor ? actor.id : null,
      approvedBy: status === "Posted" && actor ? actor.id : null,
      reversalOf, reversedBy: null, idempotencyKey, createdAt: nowISO() };
    store.vouchers.push(voucher);
    if (failMidway) throw new Error("forced failure mid-posting");   // test hook
    for (const l of lines) store.journalLines.push({ id: uid(), voucherId: voucher.id,
      ledgerId: l.ledgerId, debitPaise: l.debitPaise, creditPaise: l.creditPaise });
    store.audit(actor, status === "Posted" ? "voucher.post" : "voucher.create",
      "voucher", voucher.id, null, { series, number, fy, drPaise: dr, source });
    return voucher;
  });
}
function reverseVoucher(store, actor, voucherId, date) {
  const orig = store.vouchers.find((v) => v.id === voucherId);
  if (!orig) throw new HttpError(404, "Voucher not found");
  if (orig.status !== "Posted") throw new HttpError(409, "Only a posted voucher can be reversed");
  if (orig.reversalOf) throw new HttpError(409, "A reversal cannot be reversed");
  const lines = store.journalLines.filter((l) => l.voucherId === orig.id)
    .map((l) => ({ ledgerId: l.ledgerId, debitPaise: l.creditPaise, creditPaise: l.debitPaise }));
  const rev = postJournal(store, actor, { companyId: orig.companyId, date: date || orig.date,
    series: "REV", type: "Reversal", source: "system", reversalOf: orig.id,
    narration: `Reversal of ${orig.series}-${orig.number}`, lines });
  orig.status = "Reversed"; orig.reversedBy = rev.id;
  store.audit(actor, "voucher.reverse", "voucher", orig.id,
    { status: "Posted" }, { status: "Reversed", reversalId: rev.id });
  return rev;
}
/* ---------- reports (posted + reversed count; drafts excluded) ---------- */
function ledgerBalances(store, companyId) {
  const posted = new Set(store.vouchers
    .filter((v) => v.companyId === companyId && v.status !== "Draft").map((v) => v.id));
  const bal = new Map();
  for (const l of store.ledgers.filter((x) => x.companyId === companyId))
    bal.set(l.id, (l.openingType === "Dr" ? 1 : -1) * (l.openingBalancePaise || 0));
  for (const line of store.journalLines)
    if (posted.has(line.voucherId))
      bal.set(line.ledgerId, (bal.get(line.ledgerId) || 0) + line.debitPaise - line.creditPaise);
  return bal;
}
function reports(store, companyId) {
  const bal = ledgerBalances(store, companyId);
  const rows = store.ledgers.filter((l) => l.companyId === companyId).map((l) => ({
    ledger: l.name, group: l.groupName, root: l.root, balancePaise: bal.get(l.id) || 0 }));
  const tbDr = rows.filter((r) => r.balancePaise > 0).reduce((s, r) => s + r.balancePaise, 0);
  const tbCr = -rows.filter((r) => r.balancePaise < 0).reduce((s, r) => s + r.balancePaise, 0);
  const sum = (root, sign) => rows.filter((r) => r.root === root)
    .reduce((s, r) => s + sign * r.balancePaise, 0);
  const income = sum("Income", -1), expenses = sum("Expenses", 1);
  const assets = sum("Assets", 1), liabilities = sum("Liabilities", -1), equity = sum("Equity", -1);
  return { trialBalance: { rows, totalDebitPaise: tbDr, totalCreditPaise: tbCr },
    profitLoss: { incomePaise: income, expensesPaise: expenses, netProfitPaise: income - expenses },
    balanceSheet: { assetsPaise: assets, liabilitiesPaise: liabilities, equityPaise: equity,
      retainedPaise: income - expenses,
      liabilitiesEquityRetainedPaise: liabilities + equity + (income - expenses) } };
}
module.exports = { ROLES, POLICY, PERMISSIONS, FRAMEWORKS, DEFAULT_FRAMEWORK,
  normalizeFramework, frameworkFooter, CONTROL_NAMES, GROUP_ROOT, HttpError,
  uid, fyOf, escapeHtml, csvCell, validatePassword, hashPassword, verifyPassword,
  signJwt, verifyJwt, Store, verifyAuditChain, postJournal, reverseVoucher, reports };
