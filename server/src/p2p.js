"use strict";
/* P2: server-side P2P masters + configuration (multiple plants/branches,
   Kiran 2026-12-20 master spec: branch-level GSTIN + state code).
   Branch/Vendor/Item masters, numbering, tolerance and approval masters.
   Documents (PR/PO/GRN/Bill/Payment) are P3+ and intentionally absent. */
const crypto = require("node:crypto");
const { HttpError, uid, fyOf, postJournal, reverseVoucher } = require("./core");
const wave2 = require("./p2p-wave2");

const PLANT = "MAIN"; // legacy default branch code; multiple branches allowed
const nowISO = () => new Date().toISOString();
const str = (v, max = 500) => String(v ?? "").trim().slice(0, max);
const upper = (v, max = 500) => str(v, max).toUpperCase();
const bool = (v) => v === true || v === "true" || v === "Yes" || v === 1;
const intPaise = (v, field) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${field} must be non-negative integer paise`);
  return n;
};
const decimal = (v, field, { min = 0, max = 1000000 } = {}) => {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).trim();
  if (!/^\d+(\.\d{1,4})?$/.test(s) || Number(s) < min || Number(s) > max)
    throw new HttpError(400, `${field} must be a decimal between ${min} and ${max}`);
  return s;
};
const dateOrNull = (v, field) => {
  const s = str(v, 10);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + "T00:00:00Z")))
    throw new HttpError(400, `${field} must be YYYY-MM-DD`);
  return s;
};
const oneOf = (v, allowed, field, fallback) => {
  const s = str(v, 80) || fallback;
  if (!allowed.includes(s)) throw new HttpError(400, `${field} must be one of: ${allowed.join(", ")}`);
  return s;
};

/* GSTIN checksum (mod-36, standard GSTN algorithm). */
function gstinChecksumOk(gstin) {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let factor = 2, sum = 0;
  for (let i = gstin.length - 2; i >= 0; i--) {
    const digit = factor * chars.indexOf(gstin[i]);
    factor = factor === 2 ? 1 : 2;
    sum += Math.floor(digit / 36) + (digit % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === gstin[gstin.length - 1];
}
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PIN_RE = /^[1-9][0-9]{5}$/;
const UDYAM_RE = /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/;

function bankKey(secret) {
  const material = process.env.P2P_BANK_ENCRYPTION_KEY || secret || "";
  if (!material) throw new HttpError(500, "Bank encryption key not configured");
  return crypto.createHash("sha256").update("nexora-p2p-bank:" + material).digest();
}
function encryptBank(secret, account) {
  if (!account) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", bankKey(secret), iv);
  const enc = Buffer.concat([cipher.update(account, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"),
    enc.toString("base64")].join(".");
}
const maskAccount = (account) => account ? "****" + String(account).slice(-4) : null;
/* QA-13 blind index: HMAC (keyed, separate domain) for duplicate-bank
   detection without decrypting or storing plaintext. */
function bankHmac(secret, account) {
  if (!account) return null;
  return crypto.createHmac("sha256", bankKey(secret))
    .update("nexora-p2p-bank-hmac:" + String(account).replace(/\s/g, "")).digest("hex");
}
function decryptBank(secret, encrypted) {
  if (!encrypted) return null;
  const [, iv, tag, enc] = String(encrypted).split(".");
  const decipher = crypto.createDecipheriv("aes-256-gcm", bankKey(secret), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64")), decipher.final()]).toString("utf8");
}
function revealVendorBank(store, actor, companyId, vendorId, data, secret) {
  ensureP2P(store);
  if (!["Approver", "Admin"].includes(actor.role))
    throw new HttpError(403, "Unmasked bank reveal needs Approver/Admin (view_unmasked_bank)");
  if (!str(data && data.reason, 500)) throw new HttpError(400, "reason is required for unmasked bank reveal");
  const v = store.p2pVendors.find((x) => x.id === vendorId && x.companyId === companyId && !x.isDeleted);
  if (!v) throw new HttpError(404, "Not found");
  const account = decryptBank(secret, v.bankAccountEncrypted);
  store.audit(actor, "bank_unmasked_view", "p2p_vendor", v.id, null,
    { code: v.code, bankAccount: v.bankAccountMasked, reason: str(data.reason, 500) });
  return { vendorId: v.id, code: v.code, bankAccount: account, bankAccountMasked: v.bankAccountMasked };
}
function publicVendor(v) {
  if (!v) return v;
  const { bankAccountEncrypted, bankAccountHmac, idempotencyKey, requestHash: _requestHash, ...rest } = v;
  return { ...rest, bankAccountMasked: v.bankAccountMasked || null,
    bankAccountOnFile: !!bankAccountEncrypted };
}
const redactChanges = (changes) => {
  const out = { ...changes };
  if (out.bankAccount) out.bankAccount = maskAccount(out.bankAccount);
  delete out.bankAccountEncrypted; delete out.bankAccountHmac;
  return out;
};


/* Wave 1 QA-03/QA-04: canonical request hash for idempotency and
   optimistic-lock version checks. The hash excludes the key itself and
   expectedVersion; sensitive values contribute only through the hash. */
function canonicalValue(v) {
  if (Array.isArray(v)) return v.map(canonicalValue);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (["idempotencyKey", "expectedVersion", "ifMatch"].includes(k)) continue;
      if (v[k] !== undefined) out[k] = canonicalValue(v[k]);
    }
    return out;
  }
  return v;
}
function requestHash(data) {
  return crypto.createHash("sha256")
    .update(JSON.stringify(canonicalValue(data || {}))).digest("hex");
}
function checkIdempotent(rows, companyId, data) {
  if (!data || !data.idempotencyKey) return null;
  const dup = rows.find((x) => x.companyId === companyId
    && x.idempotencyKey === data.idempotencyKey && !x.isDeleted);
  if (!dup) return null;
  const hash = requestHash(data);
  if (dup.requestHash && dup.requestHash !== hash)
    throw new HttpError(409,
      "Idempotency-Key was already used with a different payload",
      "P2P_IDEMPOTENCY_MISMATCH");
  if (!dup.requestHash) dup.requestHash = hash; // pre-Wave-1 row backfill
  return dup;
}
function assertVersion(row, data) {
  if (!data) return;
  const raw = data.expectedVersion !== undefined ? data.expectedVersion : data.ifMatch;
  if (raw === undefined || raw === null || raw === "") return;
  const expected = Number(String(raw).replace(/^W\//, "").replace(/^"|"$/g, ""));
  if (!Number.isInteger(expected) || expected !== (row.version || 1))
    throw new HttpError(409,
      `Stale version: expected ${raw}, current ${row.version || 1}; reload and retry`,
      "P2P_CONFLICT_VERSION");
}

function ensureP2P(store) {
  store.p2pBranches = store.p2pBranches || [];
  store.p2pVendors = store.p2pVendors || [];
  store.p2pItems = store.p2pItems || [];
  store.p2pNumbering = store.p2pNumbering || [];
  store.p2pTolerances = store.p2pTolerances || [];
  store.p2pApprovalRules = store.p2pApprovalRules || [];
  store.p2pMasterChanges = store.p2pMasterChanges || [];
  store.p2pBudgets = store.p2pBudgets || [];
  store.p2pPrs = store.p2pPrs || []; store.p2pPrItems = store.p2pPrItems || [];
  store.p2pPos = store.p2pPos || []; store.p2pPoItems = store.p2pPoItems || [];
  store.p2pPoVersions = store.p2pPoVersions || [];
  store.p2pGrns = store.p2pGrns || []; store.p2pGrnItems = store.p2pGrnItems || [];
  store.p2pSes = store.p2pSes || []; store.p2pSesItems = store.p2pSesItems || [];
  store.p2pSesMeasurements = store.p2pSesMeasurements || [];
  store.p2pInventory = store.p2pInventory || [];
  store.p2pInventoryLedger = store.p2pInventoryLedger || [];
  store.p2pBills = store.p2pBills || []; store.p2pBillItems = store.p2pBillItems || [];
  store.p2pBillTdsBreakup = store.p2pBillTdsBreakup || [];
  store.p2pRetentionLedger = store.p2pRetentionLedger || [];
  store.p2pTdsSections = store.p2pTdsSections || [];
  store.p2pNotes = store.p2pNotes || []; store.p2pNoteItems = store.p2pNoteItems || [];
  store.p2pPayments = store.p2pPayments || []; store.p2pPaymentAllocs = store.p2pPaymentAllocs || [];
  store.p2pMigrationBatches = store.p2pMigrationBatches || [];
  store.p2pRfqs = store.p2pRfqs || []; store.p2pRfqItems = store.p2pRfqItems || [];
  store.p2pRfqSuppliers = store.p2pRfqSuppliers || [];
  store.p2pComparatives = store.p2pComparatives || [];
  store.p2pComparativeItems = store.p2pComparativeItems || [];
  wave2.ensureWave2(store);
  return store;
}

/* ---- branches/plants: own GSTIN + state code (master spec §7.0) ---- */
function validateBranchInput(store, companyId, data, existing = null) {
  const v = { ...(existing || {}), ...data };
  const code = upper(v.code, 20).replace(/\s/g, "");
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) throw new HttpError(400, "branch code invalid (A-Z 0-9 _ -, max 20)");
  const name = str(v.name, 200); if (!name) throw new HttpError(400, "branch name is required");
  const state = str(v.state, 80), stateCode = str(v.stateCode, 2);
  if (!state) throw new HttpError(400, "branch state is required");
  if (!/^\d{2}$/.test(stateCode)) throw new HttpError(400, "branch stateCode must be 2 digits");
  const pin = str(v.pin, 6);
  if (!PIN_RE.test(pin)) throw new HttpError(400, "branch pin must be a valid Indian PIN");
  const gstin = upper(v.gstin, 15);
  const gstRegistered = v.gstRegistered === undefined ? !!gstin : bool(v.gstRegistered);
  if (gstRegistered && !gstin) throw new HttpError(400, "branch GSTIN is required when GST-registered");
  if (gstin) {
    if (!GSTIN_RE.test(gstin)) throw new HttpError(400, "branch gstin format invalid");
    if (!gstinChecksumOk(gstin)) throw new HttpError(400, "branch gstin checksum invalid");
    if (gstin.slice(0, 2) !== stateCode) throw new HttpError(400, "branch GSTIN state code must match stateCode");
    const company = (store.companies || []).find((c) => c.id === companyId);
    if (company && company.pan && gstin.slice(2, 12) !== String(company.pan).toUpperCase())
      throw new HttpError(400, "branch GSTIN PAN must equal company PAN");
  }
  const dup = store.p2pBranches.some((x) => x.companyId === companyId && !x.isDeleted
    && x.id !== (existing && existing.id)
    && (x.code === code || (gstin && x.gstin === gstin)));
  if (dup) throw new HttpError(409, "branch code or GSTIN already exists for this company");
  return { code, name, address: str(v.address, 500) || null, city: str(v.city, 100) || null,
    state, stateCode, pin, country: upper(v.country, 2) || "IN",
    gstin: gstin || null, gstRegistered,
    defaultStorageLocation: str(v.defaultStorageLocation, 80) || code,
    isDefault: bool(v.isDefault), active: v.active === undefined ? true : bool(v.active) };
}
function createBranch(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dupBranch = checkIdempotent(store.p2pBranches, companyId, data);
    if (dupBranch) return { branch: dupBranch, idempotent: true };
    const fields = validateBranchInput(store, companyId, data);
    if (fields.isDefault)
      store.p2pBranches.forEach((x) => { if (x.companyId === companyId) x.isDefault = false; });
    if (!store.p2pBranches.some((x) => x.companyId === companyId && !x.isDeleted))
      fields.isDefault = true;
    const branch = { id: uid(), companyId, ...fields, createdBy: actor.id,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pBranches.push(branch);
    store.audit(actor, "p2p.branch.create", "p2p_branch", branch.id, null,
      { code: branch.code, name: branch.name, stateCode: branch.stateCode, gstin: branch.gstin });
    return { branch };
  });
}
function updateBranch(store, actor, companyId, branchId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const row = store.p2pBranches.find((x) => x.id === branchId
      && x.companyId === companyId && !x.isDeleted);
    if (!row) throw new HttpError(404, "Not found");
    assertVersion(row, data);
    const fields = validateBranchInput(store, companyId, { ...data, code: row.code }, row);
    if (fields.isDefault)
      store.p2pBranches.forEach((x) => { if (x.companyId === companyId && x.id !== row.id) x.isDefault = false; });
    const old = { ...row };
    Object.assign(row, fields, { version: (row.version || 1) + 1, updatedAt: nowISO() });
    store.audit(actor, "p2p.branch.update", "p2p_branch", row.id, old, { ...row });
    return { branch: row };
  });
}
/* Resolve branch by id or code; absent = default branch (auto MAIN legacy). */
function resolveBranch(store, companyId, ref) {
  ensureP2P(store);
  const rows = store.p2pBranches.filter((x) => x.companyId === companyId && !x.isDeleted);
  if (ref) {
    const hit = rows.find((x) => x.id === ref || x.code === String(ref).toUpperCase());
    if (!hit) throw new HttpError(400, `Unknown branch ${ref} for this company`);
    if (hit.active === false) throw new HttpError(400, `Branch ${hit.code} is inactive`);
    return hit;
  }
  let def = rows.find((x) => x.isDefault && x.active !== false)
    || rows.find((x) => x.active !== false);
  if (!def) {
    def = { id: uid(), companyId, code: PLANT, name: "Main Plant", address: null,
      city: null, state: null, stateCode: null, pin: null, country: "IN",
      gstin: null, gstRegistered: false, defaultStorageLocation: PLANT,
      isDefault: true, active: true, createdBy: null, idempotencyKey: null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pBranches.push(def);
  }
  return def;
}

/* ---- numbering master: per company + doc type + FY, gapless allocation
   inside the store transaction (single-process; DB unique constraint is
   the backstop). Draft/final-number split for documents arrives in P3+. */
const DOC_TYPES = ["VENDOR", "ITEM", "PR", "RFQ", "COMPARATIVE", "PO", "GRN", "SES", "BILL", "DN", "CN", "PAYMENT"];
const DEFAULT_NUMBERING = [
  ["VENDOR", "VND-", null], ["ITEM", "ITM-", null],
  ["PR", "PR/", "fy"], ["RFQ", "RFQ/", "fy"], ["COMPARATIVE", "CS/", "fy"], ["PO", "PO/", "fy"], ["GRN", "GRN/", "fy"],
  ["SES", "SES/", "fy"], ["BILL", "PB/", "fy"], ["DN", "DN/", "fy"],
  ["CN", "CN/", "fy"], ["PAYMENT", "PAY/", "fy"]];
function numberingRow(store, companyId, docType, fy, branchId = null) {
  return store.p2pNumbering.find((n) => n.companyId === companyId && n.docType === docType
    && (n.fy || null) === (fy || null) && (n.branchId || null) === (branchId || null)
    && n.active !== false);
}
function allocateNumber(store, companyId, docType, dateISO, branchId = null) {
  const fy = ["VENDOR", "ITEM"].includes(docType) ? null : fyOf(dateISO || nowISO().slice(0, 10));
  const scopedBranch = ["VENDOR", "ITEM"].includes(docType) ? null : branchId;
  let row = numberingRow(store, companyId, docType, fy, scopedBranch);
  if (!row) {
    const def = DEFAULT_NUMBERING.find(([d]) => d === docType);
    if (!def) throw new HttpError(400, `Unknown document type ${docType}`);
    row = { id: uid(), companyId, branchId: scopedBranch, docType, typeCode: docType, fy,
      prefix: def[1], suffix: "", padding: 5, nextNumber: 1, active: true,
      createdAt: nowISO(), updatedAt: nowISO(), version: 1 };
    store.p2pNumbering.push(row);
  }
  const number = row.nextNumber;
  row.nextNumber += 1; row.updatedAt = nowISO(); row.version = (row.version || 1) + 1;
  const formatted = row.prefix + (fy ? fy + "/" : "")
    + String(number).padStart(row.padding || 5, "0") + (row.suffix || "");
  return { number, formatted, fy, numberingId: row.id };
}

/* Defaults from spec Part 2 §E — configurable masters, NOT hard-coded
   behaviour; Kiran to confirm values (P2P_DECISIONS.md). */
const DEFAULT_TOLERANCES = [
  ["PRICE_VAR", "2", 50000, null], ["QTY_VAR", "0", null, null],
  ["DATE_VAR", null, null, 0], ["SMALL_DIFF", null, 100, null],
  ["ITEM_AMT_NOREF", null, null, null], ["ITEM_AMT_REF", null, null, null],
  ["COND_VAR", null, null, null], ["MAP_VAR", null, null, null],
  ["OVER_DELIV", "5", null, null], ["UNDER_DELIV", "5", null, null]];
function seedDefaults(store, actor, companyId) {
  ensureP2P(store);
  let created = 0;
  const hadBranch = store.p2pBranches.some((x) => x.companyId === companyId && !x.isDeleted);
  resolveBranch(store, companyId, null);
  if (!hadBranch) created++;
  const branches = store.p2pBranches.filter((x) => x.companyId === companyId
    && !x.isDeleted && x.active !== false);
  for (const [docType, prefix, fyKind] of DEFAULT_NUMBERING) {
    const fy = fyKind ? fyOf(nowISO().slice(0, 10)) : null;
    const scopes = ["VENDOR", "ITEM"].includes(docType) ? [null] : branches.map((b) => b.id);
    for (const branchId of scopes) {
      if (!numberingRow(store, companyId, docType, fy, branchId)) {
        store.p2pNumbering.push({ id: uid(), companyId, branchId, docType, typeCode: docType, fy,
          prefix, suffix: "", padding: 5, nextNumber: 1, active: true,
          createdAt: nowISO(), updatedAt: nowISO(), version: 1 }); created++;
      }
    }
  }
  for (const [key, percent, amountPaise, days] of DEFAULT_TOLERANCES) {
    if (!store.p2pTolerances.some((t) => t.companyId === companyId && t.toleranceKey === key
        && !t.vendorGroup && !t.itemCategory && !t.role && t.active !== false)) {
      store.p2pTolerances.push({ id: uid(), companyId, toleranceKey: key,
        percent, amountPaise, days, vendorGroup: null, itemCategory: null, role: null,
        effectiveFrom: nowISO().slice(0, 10), effectiveTo: null, active: true,
        createdAt: nowISO(), updatedAt: nowISO(), version: 1 }); created++;
    }
  }
  if (!store.p2pApprovalRules.some((r) => r.companyId === companyId)) {
    for (const docType of ["PR", "PO", "BILL", "PAYMENT", "VENDOR", "VENDOR_BANK"]) {
      store.p2pApprovalRules.push({ id: uid(), companyId, docType, level: 1,
        minAmountPaise: 0, maxAmountPaise: null,
        approverRole: ["VENDOR_BANK", "PR", "PO"].includes(docType) ? "Approver" : "Checker",
        effectiveFrom: nowISO().slice(0, 10), effectiveTo: null, active: true,
        createdAt: nowISO(), updatedAt: nowISO(), version: 1 }); created++;
    }
  }
  if (created) store.audit(actor, "p2p.config.seed_defaults", "p2p_config", companyId, null, { created });
  return created;
}

function validateVendorInput(store, companyId, data, existing = null, secret = null) {
  const v = { ...(existing || {}), ...data };
  const errors = [];
  const name = str(v.name, 200);
  if (!name) errors.push("name is required (V01)");
  const country = upper(v.country, 2) || "IN";
  const foreign = country !== "IN";
  const state = str(v.state, 80), stateCode = str(v.stateCode, 2);
  if (!foreign && !state) errors.push("state is required (V01)");
  if (!foreign && !/^\d{2}$/.test(stateCode)) errors.push("stateCode must be 2 digits (V01)");
  if (foreign && stateCode && !/^\d{2}$/.test(stateCode)) errors.push("stateCode must be 2 digits when supplied");
  if (!str(v.address, 500)) errors.push("address is required (V01)");
  const pin = str(v.pin, 20);
  if (!foreign && !PIN_RE.test(pin)) errors.push("pin must be a valid Indian PIN (V01)");
  if (foreign && pin && pin.length > 20) errors.push("postal code too long");
  const regType = oneOf(v.gstRegistrationType,
    ["regular", "composition", "unregistered", "sez", "import"], "gstRegistrationType",
    foreign ? "import" : "regular");
  if (foreign && !["import", "unregistered", "sez"].includes(regType))
    errors.push("foreign vendor gstRegistrationType must be import/unregistered/sez (T075)");
  const gstin = upper(v.gstin, 15), pan = upper(v.pan, 10);
  if (regType === "unregistered" && gstin)
    errors.push("unregistered vendor must not have GSTIN; RCM logic applies (V03)");
  if (["regular", "composition", "sez"].includes(regType)) {
    if (!GSTIN_RE.test(gstin)) errors.push("gstin format invalid (V02)");
    else if (!gstinChecksumOk(gstin)) errors.push("gstin checksum invalid (V02)");
    else {
      if (gstin.slice(0, 2) !== stateCode) errors.push("gstin state code must match stateCode (V02)");
      if (pan && gstin.slice(2, 12) !== pan) errors.push("PAN inside GSTIN must equal pan (V02)");
    }
  }
  const tdsApplicable = bool(v.tdsApplicable);
  if (!foreign && pan && !PAN_RE.test(pan)) errors.push("pan format invalid (V04)");
  if (foreign && pan && pan.length > 20) errors.push("foreign tax id too long");
  if (!foreign && tdsApplicable && !pan && !bool(v.panMissing))
    errors.push("pan is required when TDS applicable, or set panMissing (V04)");
  const ifsc = upper(v.ifsc, 34);
  if (!foreign && ifsc && !IFSC_RE.test(ifsc)) errors.push("ifsc format invalid (V05)");
  if (foreign && ifsc && !/^[A-Z0-9-]{4,34}$/.test(ifsc))
    errors.push("foreign bank code (SWIFT/IBAN bank code) format invalid");
  const bankAccount = str(v.bankAccount, 34).replace(/\s/g, "");
  if (!foreign && bankAccount && !/^\d{9,18}$/.test(bankAccount))
    errors.push("bankAccount must be 9-18 digits (V05)");
  if (foreign && bankAccount && !/^[A-Z0-9-]{4,34}$/i.test(bankAccount))
    errors.push("foreign bank account/IBAN format invalid");
  const msme = foreign ? false : bool(v.msme);
  const udyam = upper(v.udyamNumber, 30);
  if (msme) {
    if (!UDYAM_RE.test(udyam)) errors.push("udyamNumber format invalid (V08)");
    if (!["micro", "small", "medium"].includes(str(v.msmeType)))
      errors.push("msmeType micro|small|medium required when msme (V08)");
  }
  const email = str(v.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("email invalid");
  const phone = str(v.phone, 20).replace(/[\s-]/g, "");
  if (!foreign && phone && !/^(\+91)?[6-9]\d{9}$/.test(phone)) errors.push("phone must be Indian mobile");
  if (foreign && phone && !/^\+?\d{7,15}$/.test(phone)) errors.push("phone format invalid");
  const certFrom = dateOrNull(v.lowerDeductionValidFrom, "lowerDeductionValidFrom");
  const certTo = dateOrNull(v.lowerDeductionValidTo, "lowerDeductionValidTo");
  if (certFrom && certTo && certTo < certFrom)
    errors.push("lower-deduction certificate validity range invalid (V10)");
  if (errors.length) { const e = new HttpError(400, errors.join("; ")); e.errors = errors; throw e; }
  const warnings = [];
  const others = store.p2pVendors.filter((x) => x.companyId === companyId
    && x.id !== (existing && existing.id) && !x.isDeleted);
  if (pan && others.some((x) => x.pan === pan)) warnings.push("duplicate PAN exists (V07)");
  if (gstin && others.some((x) => x.gstin === gstin)) warnings.push("duplicate GSTIN exists (V07)");
  const acctHmac = bankAccount && secret ? bankHmac(secret, bankAccount) : null;
  if (acctHmac && others.some((x) => x.bankAccountHmac && x.bankAccountHmac === acctHmac))
    warnings.push("duplicate bank account exists on another vendor (V07 blind index)");
  else if (bankAccount && others.some((x) => x.bankAccountMasked === maskAccount(bankAccount)
      && x.bankAccountLast4 === bankAccount.slice(-4)))
    warnings.push("same bank account last-4 exists on another vendor; verify (V07)");
  if (v.beneficiaryName && name && str(v.beneficiaryName).toLowerCase() !== name.toLowerCase())
    warnings.push("beneficiary name differs from vendor legal name (V05)");
  return { warnings, fields: {
    name, searchTerm: str(v.searchTerm, 100) || null,
    vendorGroup: str(v.vendorGroup, 80) || "DOMESTIC",
    status: oneOf(v.status, ["Active", "Blocked", "Inactive"], "status", "Active"),
    postingBlock: bool(v.postingBlock), purchasingBlock: bool(v.purchasingBlock),
    address: str(v.address, 500), city: str(v.city, 100) || null, state: state || null,
    stateCode: stateCode || null, pin: pin || null, country, phone: phone || null, email: email || null,
    contactPerson: str(v.contactPerson, 200) || null,
    pan: pan || null, gstin: gstin || null, gstRegistrationType: regType,
    msme, udyamNumber: udyam || null, msmeType: msme ? str(v.msmeType) : null,
    tdsApplicable, tdsSection: str(v.tdsSection, 20) || null,
    tdsNature: str(v.tdsNature, 100) || null,
    lowerDeductionCertNo: str(v.lowerDeductionCertNo, 50) || null,
    lowerDeductionRatePercent: decimal(v.lowerDeductionRatePercent, "lowerDeductionRatePercent", { max: 100 }),
    lowerDeductionValidFrom: certFrom, lowerDeductionValidTo: certTo,
    lowerDeductionLimitPaise: intPaise(v.lowerDeductionLimitPaise, "lowerDeductionLimitPaise"),
    panMissing: bool(v.panMissing),
    paymentTermsDays: (() => { const n = Number(v.paymentTermsDays ?? 30);
      if (!Number.isInteger(n) || n < 0 || n > 365) throw new HttpError(400, "paymentTermsDays 0-365");
      return n; })(),
    paymentMethod: oneOf(v.paymentMethod, ["NEFT", "RTGS", "UPI", "CHEQUE", "CASH", "SWIFT", "WIRE"], "paymentMethod", foreign ? "SWIFT" : "NEFT"),
    currency: upper(v.currency, 3) || "INR",
    creditLimitPaise: intPaise(v.creditLimitPaise, "creditLimitPaise"),
    bankName: str(v.bankName, 200) || null, beneficiaryName: str(v.beneficiaryName, 200) || null,
    ifsc: ifsc || null,
    reconciliationLedgerId: str(v.reconciliationLedgerId, 80) || null,
    advanceLedgerId: str(v.advanceLedgerId, 80) || null,
    incoterms: str(v.incoterms, 50) || null,
    grBasedIv: v.grBasedIv === undefined ? true : bool(v.grBasedIv),
    purchasingGroup: str(v.purchasingGroup, 80) || null,
    bankChangeHold: bool(v.bankChangeHold),
    bankChangeHoldReason: str(v.bankChangeHoldReason, 500) || null,
    bankChangeHoldSince: v.bankChangeHoldSince || null,
    approvedVendor: bool(v.approvedVendor),
    evaluationScore: decimal(v.evaluationScore, "evaluationScore", { max: 100 }),
    branchId: resolveBranch(store, companyId, v.branchId || v.branchCode || v.plant).id,
    plant: resolveBranch(store, companyId, v.branchId || v.branchCode || v.plant).code } };
}

function createVendor(store, actor, companyId, data, secret) {
  ensureP2P(store);
  return store.transaction(() => {
    const dupVendor = checkIdempotent(store.p2pVendors, companyId, data);
    if (dupVendor) return { vendor: publicVendor(dupVendor), warnings: [], idempotent: true };
    const { fields, warnings } = validateVendorInput(store, companyId, data, null, secret);
    for (const ledgerId of [fields.reconciliationLedgerId, fields.advanceLedgerId])
      if (ledgerId && !store.ledgers.some((l) => l.id === ledgerId && l.companyId === companyId))
        throw new HttpError(400, `Unknown ledger ${ledgerId} for this company`);
    const code = str(data.code, 30).toUpperCase().replace(/\s/g, "")
      || allocateNumber(store, companyId, "VENDOR").formatted;
    if (store.p2pVendors.some((x) => x.companyId === companyId && x.code === code && !x.isDeleted))
      throw new HttpError(409, `Vendor code ${code} already exists`);
    const bankAccount = str(data.bankAccount, 34).replace(/\s/g, "");
    const vendor = { id: uid(), companyId, code, ...fields,
      bankAccountEncrypted: encryptBank(secret, bankAccount),
      bankAccountHmac: bankHmac(secret, bankAccount),
      bankAccountMasked: maskAccount(bankAccount),
      bankAccountLast4: bankAccount ? bankAccount.slice(-4) : null,
      approvalStatus: "PendingApproval", createdBy: actor.id, approvedBy: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pVendors.push(vendor);
    store.audit(actor, "p2p.vendor.create", "p2p_vendor", vendor.id, null,
      { code, name: vendor.name, approvalStatus: vendor.approvalStatus,
        bankAccount: vendor.bankAccountMasked, warnings });
    return { vendor: publicVendor(vendor), warnings };
  });
}

const ITEM_TYPES = ["stock", "consumable", "service", "asset", "project_material"];
function validateItemInput(store, companyId, data, existing = null) {
  const v = { ...(existing || {}), ...data };
  const name = str(v.name, 200);
  if (!name) throw new HttpError(400, "name is required");
  const type = oneOf(v.type, ITEM_TYPES, "type", "stock");
  const hsnSac = str(v.hsnSac, 10);
  if (!/^\d{4,8}$/.test(hsnSac)) throw new HttpError(400, "hsnSac must be 4-8 digits");
  const gstRate = decimal(v.gstRatePercent, "gstRatePercent", { max: 100 });
  if (gstRate === null) throw new HttpError(400, "gstRatePercent is required (effective-dated master value)");
  const itc = oneOf(v.itcEligibility, ["eligible", "blocked_17_5", "partial"], "itcEligibility", "eligible");
  const fields = {
    name, description: str(v.description, 1000) || null, type,
    baseUom: upper(v.baseUom, 10) || "NOS", purchaseUom: upper(v.purchaseUom, 10) || upper(v.baseUom, 10) || "NOS",
    conversionNumerator: decimal(v.conversionNumerator ?? "1", "conversionNumerator"),
    conversionDenominator: decimal(v.conversionDenominator ?? "1", "conversionDenominator"),
    materialGroup: str(v.materialGroup, 80) || (() => { throw new HttpError(400, "materialGroup is required"); })(),
    hsnSac, gstRatePercent: gstRate,
    gstRateEffectiveFrom: dateOrNull(v.gstRateEffectiveFrom, "gstRateEffectiveFrom") || nowISO().slice(0, 10),
    taxCode: str(v.taxCode, 30) || null, itcEligibility: itc,
    itcPercent: itc === "partial" ? decimal(v.itcPercent, "itcPercent", { max: 100 })
      : itc === "eligible" ? "100" : "0",
    valuationMethod: oneOf(v.valuationMethod, ["weighted_average", "fifo", "standard"], "valuationMethod", "weighted_average"),
    valuationClass: str(v.valuationClass, 80) || null,
    defaultGlLedgerId: str(v.defaultGlLedgerId, 80) || null,
    defaultCostCentre: str(v.defaultCostCentre, 80) || null,
    defaultProjectId: str(v.defaultProjectId, 80) || null,
    batchManaged: bool(v.batchManaged), serialManaged: bool(v.serialManaged),
    shelfLifeDays: v.shelfLifeDays == null || v.shelfLifeDays === "" ? null
      : (() => { const n = Number(v.shelfLifeDays);
          if (!Number.isInteger(n) || n < 0) throw new HttpError(400, "shelfLifeDays invalid"); return n; })(),
    reorderLevel: decimal(v.reorderLevel, "reorderLevel"),
    branchId: resolveBranch(store, companyId, v.branchId || v.branchCode || v.plant).id,
    plant: resolveBranch(store, companyId, v.branchId || v.branchCode || v.plant).code,
    storageLocation: str(v.storageLocation, 80)
      || resolveBranch(store, companyId, v.branchId || v.branchCode || v.plant).defaultStorageLocation || "MAIN",
    leadTimeDays: (v.leadTimeDays ?? v.leadPeriodDays) == null || (v.leadTimeDays ?? v.leadPeriodDays) === "" ? null
      : (() => { const n = Number(v.leadTimeDays ?? v.leadPeriodDays);
          if (!Number.isInteger(n) || n < 0) throw new HttpError(400, "leadTimeDays invalid"); return n; })(),
    preferredVendorId: str(v.preferredVendorId, 80) || null,
    toleranceLimitPercent: decimal(v.toleranceLimitPercent ?? "5", "toleranceLimitPercent", { max: 100 }),
    leadPeriodDays: (v.leadPeriodDays ?? v.leadTimeDays) == null || (v.leadPeriodDays ?? v.leadTimeDays) === "" ? null
      : (() => { const n = Number(v.leadPeriodDays ?? v.leadTimeDays);
          if (!Number.isInteger(n) || n < 0) throw new HttpError(400, "leadPeriodDays invalid"); return n; })(),
    expiryItem: bool(v.expiryItem),
    lastPoPricePaise: intPaise(v.lastPoPricePaise, "lastPoPricePaise"),
    status: oneOf(v.status, ["Active", "Blocked", "Inactive"], "status", "Active") };
  if (Number(fields.conversionNumerator) <= 0 || Number(fields.conversionDenominator) <= 0)
    throw new HttpError(400, "UoM conversion must be > 0");
  if (itc === "partial" && fields.itcPercent === null)
    throw new HttpError(400, "itcPercent required for partial ITC");
  if (fields.defaultGlLedgerId && !store.ledgers.some((l) =>
      l.id === fields.defaultGlLedgerId && l.companyId === companyId))
    throw new HttpError(400, "defaultGlLedgerId unknown for this company");
  if (fields.preferredVendorId && !store.p2pVendors.some((x) =>
      x.id === fields.preferredVendorId && x.companyId === companyId && !x.isDeleted))
    throw new HttpError(400, "preferredVendorId unknown for this company");
  return fields;
}
function createItem(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dupItem = checkIdempotent(store.p2pItems, companyId, data);
    if (dupItem) return { item: dupItem, idempotent: true };
    const fields = validateItemInput(store, companyId, data);
    const code = str(data.code, 30).toUpperCase().replace(/\s/g, "")
      || allocateNumber(store, companyId, "ITEM").formatted;
    if (store.p2pItems.some((x) => x.companyId === companyId && x.code === code && !x.isDeleted))
      throw new HttpError(409, `Item code ${code} already exists`);
    const item = { id: uid(), companyId, code, ...fields, createdBy: actor.id,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pItems.push(item);
    store.audit(actor, "p2p.item.create", "p2p_item", item.id, null,
      { code, name: item.name, type: item.type });
    return { item };
  });
}

/* Master changes: never edit in place from the API. A change request is
   approved by a different user; bank changes need Approver/Admin (spec M). */
function requestChange(store, actor, companyId, entity, entityId, changes) {
  ensureP2P(store);
  const coll = entity === "vendor" ? store.p2pVendors : store.p2pItems;
  const row = coll.find((x) => x.id === entityId && x.companyId === companyId && !x.isDeleted);
  if (!row) throw new HttpError(404, "Not found");
  assertVersion(row, changes || {});
  if (!changes || typeof changes !== "object" || !Object.keys(changes).length)
    throw new HttpError(400, "changes required");
  const bankChange = entity === "vendor" && ["bankAccount", "ifsc", "bankName", "beneficiaryName"]
    .some((k) => k in changes);
  const cr = { id: uid(), companyId, entity, entityId, changes,
    bankChange, status: "Pending", requestedBy: actor.id, decidedBy: null,
    reason: str(changes._reason, 500) || null,
    createdAt: nowISO(), decidedAt: null, version: 1 };
  store.p2pMasterChanges.push(cr);
  if (bankChange) {
    row.bankChangeHold = true;
    row.bankChangeHoldReason = "Vendor bank change pending approval (T056)";
    row.bankChangeHoldSince = nowISO();
    row.version = (row.version || 1) + 1; row.updatedAt = nowISO();
  }
  store.audit(actor, "p2p.master.change.request", "p2p_" + entity, entityId, null,
    { changeRequestId: cr.id, bankChange, changes: redactChanges(changes) });
  return { ...cr, changes: redactChanges(changes) };
}
function decideChange(store, actor, changeId, approve, secret) {
  ensureP2P(store);
  return store.transaction(() => {
    const cr = store.p2pMasterChanges.find((x) => x.id === changeId);
    if (!cr) throw new HttpError(404, "Not found");
    if (cr.status !== "Pending") throw new HttpError(409, "Change request already decided");
    if (cr.requestedBy === actor.id)
      throw new HttpError(403, "Maker-checker: requester cannot approve own master change");
    if (cr.bankChange && !["Approver", "Admin"].includes(actor.role))
      throw new HttpError(403, "Vendor bank change approval needs Approver/Admin");
    if (!cr.bankChange && !["Checker", "Approver", "Admin"].includes(actor.role))
      throw new HttpError(403, "Master change approval needs Checker/Approver/Admin");
    const coll = cr.entity === "vendor" ? store.p2pVendors : store.p2pItems;
    const row = coll.find((x) => x.id === cr.entityId && x.companyId === cr.companyId);
    if (!row) throw new HttpError(404, "Not found");
    const old = cr.entity === "vendor" ? publicVendor(row) : { ...row };
    if (approve) {
      const { _reason, code, id, companyId, expectedVersion, ifMatch, ...changes } = cr.changes;
      if (cr.entity === "vendor") {
        const { fields } = validateVendorInput(store, cr.companyId, changes, row, secret);
        Object.assign(row, fields);
        if (changes.bankAccount) {
          const acct = String(changes.bankAccount).replace(/\s/g, "");
          row.bankAccountEncrypted = encryptBank(secret, acct);
          row.bankAccountHmac = bankHmac(secret, acct);
          row.bankAccountMasked = maskAccount(acct);
          row.bankAccountLast4 = acct.slice(-4);
        }
      } else Object.assign(row, validateItemInput(store, cr.companyId, changes, row));
      row.version = (row.version || 1) + 1; row.updatedAt = nowISO();
    }
    if (cr.bankChange && cr.entity === "vendor") {
      row.bankChangeHold = false; row.bankChangeHoldReason = null;
      row.bankChangeHoldSince = null;
    }
    cr.status = approve ? "Approved" : "Rejected";
    cr.decidedBy = actor.id; cr.decidedAt = nowISO();
    store.audit(actor, approve ? "p2p.master.change.approve" : "p2p.master.change.reject",
      "p2p_" + cr.entity, cr.entityId, old,
      cr.entity === "vendor" ? publicVendor(row) : { ...row });
    return { changeRequest: { ...cr, changes: redactChanges(cr.changes) },
      master: cr.entity === "vendor" ? publicVendor(row) : row };
  });
}
function approveVendor(store, actor, companyId, vendorId, data = {}) {
  ensureP2P(store);
  const v = store.p2pVendors.find((x) => x.id === vendorId && x.companyId === companyId && !x.isDeleted);
  if (!v) throw new HttpError(404, "Not found");
  assertVersion(v, data);
  wave2.assertApprovalAuthority(store, actor, v, "VENDOR", "approve");
  if (v.createdBy === actor.id)
    throw new HttpError(403, "Maker-checker: creator cannot approve own vendor");
  if (v.approvalStatus !== "PendingApproval") throw new HttpError(409, "Vendor is not pending approval");
  v.approvalStatus = "Approved"; v.approvedBy = actor.id;
  v.version = (v.version || 1) + 1; v.updatedAt = nowISO();
  store.audit(actor, "p2p.vendor.approve", "p2p_vendor", v.id,
    { approvalStatus: "PendingApproval" }, { approvalStatus: "Approved", code: v.code });
  return publicVendor(v);
}

function upsertConfig(store, actor, companyId, kind, data) {
  ensureP2P(store);
  return store.transaction(() => {
    let row, coll, keyFields;
    if (kind === "numbering") {
      const docType = oneOf(data.docType, DOC_TYPES, "docType");
      const fy = ["VENDOR", "ITEM"].includes(docType) ? null
        : (str(data.fy, 7) || fyOf(nowISO().slice(0, 10)));
      if (fy && !/^\d{4}-\d{2}$/.test(fy)) throw new HttpError(400, "fy must be YYYY-YY");
      const branchId = ["VENDOR", "ITEM"].includes(docType) ? null
        : resolveBranch(store, companyId, data.branchId || data.branchCode).id;
      coll = store.p2pNumbering;
      row = coll.find((x) => x.companyId === companyId && x.docType === docType
        && (x.fy || null) === fy && (x.branchId || null) === branchId);
      const next = data.nextNumber === undefined ? (row ? row.nextNumber : 1) : Number(data.nextNumber);
      if (!Number.isInteger(next) || next < 1) throw new HttpError(400, "nextNumber must be >= 1");
      if (row && next < row.nextNumber)
        throw new HttpError(409, "nextNumber cannot move backwards (gapless series)");
      keyFields = { branchId, docType, typeCode: str(data.typeCode, 30) || docType, fy,
        prefix: str(data.prefix, 30), suffix: str(data.suffix, 30),
        padding: Math.min(10, Math.max(1, Number(data.padding) || 5)),
        nextNumber: next, active: data.active === undefined ? true : bool(data.active) };
    } else if (kind === "tolerances") {
      const key = upper(data.toleranceKey, 40);
      if (!/^[A-Z_]{3,40}$/.test(key)) throw new HttpError(400, "toleranceKey invalid");
      const tolBranchId = data.branchId || data.branchCode
        ? resolveBranch(store, companyId, data.branchId || data.branchCode).id : null;
      coll = store.p2pTolerances;
      row = coll.find((x) => x.companyId === companyId && x.toleranceKey === key
        && (x.branchId || null) === tolBranchId
        && (x.vendorGroup || null) === (str(data.vendorGroup, 80) || null)
        && (x.itemCategory || null) === (str(data.itemCategory, 80) || null)
        && (x.role || null) === (str(data.role, 30) || null));
      keyFields = { branchId: tolBranchId, toleranceKey: key,
        percent: decimal(data.percent, "percent", { max: 1000 }),
        amountPaise: intPaise(data.amountPaise, "amountPaise"),
        days: data.days == null || data.days === "" ? null : Number(data.days),
        vendorGroup: str(data.vendorGroup, 80) || null,
        itemCategory: str(data.itemCategory, 80) || null,
        role: str(data.role, 30) || null,
        effectiveFrom: dateOrNull(data.effectiveFrom, "effectiveFrom") || nowISO().slice(0, 10),
        effectiveTo: dateOrNull(data.effectiveTo, "effectiveTo"),
        active: data.active === undefined ? true : bool(data.active) };
      if (keyFields.days !== null && (!Number.isInteger(keyFields.days) || keyFields.days < 0))
        throw new HttpError(400, "days must be non-negative integer");
    } else if (kind === "approval-rules") {
      const docType = upper(data.docType, 30);
      if (!docType) throw new HttpError(400, "docType required");
      const level = Number(data.level || 1);
      const ruleBranchId = data.branchId || data.branchCode
        ? resolveBranch(store, companyId, data.branchId || data.branchCode).id : null;
      coll = store.p2pApprovalRules;
      row = coll.find((x) => x.companyId === companyId && x.docType === docType
        && x.level === level && (x.branchId || null) === ruleBranchId);
      keyFields = { branchId: ruleBranchId, docType, level,
        minAmountPaise: intPaise(data.minAmountPaise ?? 0, "minAmountPaise"),
        maxAmountPaise: intPaise(data.maxAmountPaise, "maxAmountPaise"),
        approverRole: oneOf(data.approverRole, ["Checker", "Approver", "Admin"], "approverRole", "Approver"),
        effectiveFrom: dateOrNull(data.effectiveFrom, "effectiveFrom") || nowISO().slice(0, 10),
        effectiveTo: dateOrNull(data.effectiveTo, "effectiveTo"),
        active: data.active === undefined ? true : bool(data.active) };
      if (keyFields.maxAmountPaise !== null && keyFields.maxAmountPaise < keyFields.minAmountPaise)
        throw new HttpError(400, "maxAmountPaise < minAmountPaise");
    } else throw new HttpError(404, "Unknown config kind");
    const old = row ? { ...row } : null;
    if (row) Object.assign(row, keyFields, { updatedAt: nowISO(), version: (row.version || 1) + 1 });
    else { row = { id: uid(), companyId, ...keyFields, createdAt: nowISO(), updatedAt: nowISO(), version: 1 };
      coll.push(row); }
    store.audit(actor, "p2p.config.upsert", "p2p_config", row.id, old, { kind, ...keyFields });
    return row;
  });
}

function listPage(rows, q) {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(q.pageSize) || 50));
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize),
    page, pageSize, total: rows.length };
}

/* ===== P3: PR & PO linked documents (master spec §6, §7.3-7.4, §8) =====
   Number on first Submit (gapless, branch+FY series). Approvals from
   p2p_approval_rules slabs; creator/submitter can never approve (SoD).
   Pricing integer paise, round-half-up per line; GST POS = vendor state
   vs ship-to branch state (SEZ/import = IGST; composition/unregistered
   vendor charges no GST on PO estimate). Budget/commitment basic:
   Available = Budget - approved PO commitments (same project/CC/FY). */
const qtyMilli = (v, field = "qty") => {
  const s = String(v ?? "").trim();
  if (!/^\d+(\.\d{1,3})?$/.test(s)) throw new HttpError(400, `${field} must be a quantity (max 3 decimals)`);
  const [a, b = ""] = s.split(".");
  const milli = Number(a) * 1000 + Number((b + "000").slice(0, 3));
  if (milli <= 0) throw new HttpError(400, `${field} must be > 0`);
  return milli;
};
const fmtQty = (milli) => {
  const a = Math.floor(milli / 1000), b = milli % 1000;
  return b ? `${a}.${String(b).padStart(3, "0").replace(/0+$/, "")}` : String(a);
};
const roundHalfUpDiv = (num, den) => Math.floor((num * 2 + den) / (den * 2));
/* FX: amounts in documents are foreign minor units (cents) when currency
   != INR; exchangeRate = INR per 1 foreign unit. INR paise = minor x rate
   (100 minor = 1 unit; rate INR = rate*100 paise; per minor = rate paise). */
function fxRate(data, currency) {
  const cur = upper(currency || (data && data.currency), 3) || "INR";
  const raw = data && (data.exchangeRate ?? data.fxRate);
  if (cur === "INR") return { currency: cur, exchangeRate: "1", rateScaled: 10000 };
  const rate = decimal(raw, "exchangeRate", { max: 100000 });
  if (rate === null || Number(rate) <= 0)
    throw new HttpError(400, `exchangeRate (INR per ${cur}) is required for foreign currency`);
  return { currency: cur, exchangeRate: rate, rateScaled: Math.round(Number(rate) * 10000) };
}
const fxToInrPaise = (minor, rateScaled) => roundHalfUpDiv(minor * rateScaled, 10000);
function approvalChain(store, companyId, docType, amountPaise, branchId) {
  const rules = store.p2pApprovalRules.filter((r) => r.companyId === companyId
    && r.docType === docType && r.active !== false
    && (!r.branchId || r.branchId === branchId)
    && amountPaise >= (r.minAmountPaise || 0)
    && (r.maxAmountPaise === null || r.maxAmountPaise === undefined || amountPaise <= r.maxAmountPaise))
    .sort((a, b) => a.level - b.level);
  if (!rules.length) return [{ level: 1, approverRole: "Approver" }];
  const byLevel = new Map();
  for (const r of rules) if (!byLevel.has(r.level) || r.branchId) byLevel.set(r.level, r);
  return [...byLevel.values()].sort((a, b) => a.level - b.level);
}
function budgetCheck(store, companyId, { projectId, costCentre, fy, amountPaise, excludePoId }) {
  const budgets = store.p2pBudgets.filter((b) => b.companyId === companyId && b.active !== false
    && (!b.fy || b.fy === fy)
    && ((projectId && b.projectId === projectId) || (costCentre && b.costCentre === costCentre)));
  if (!budgets.length) return { checked: false, warnings: [] };
  const warnings = [];
  for (const b of budgets) {
    const committed = store.p2pPos.filter((po) => po.companyId === companyId && po.id !== excludePoId
      && ["APPROVED", "SENT", "ACKNOWLEDGED"].includes(po.status)
      && ((b.projectId && po.projectId === b.projectId) || (b.costCentre && po.costCentre === b.costCentre)))
      .reduce((sum, po) => sum + (po.totalPaise || 0), 0);
    const available = b.amountPaise - committed;
    if (amountPaise > available) {
      const msg = `Budget exceeded: available ${available} paise, document ${amountPaise} paise (R04/P09)`;
      if (b.hardStop) throw new HttpError(422, msg);
      warnings.push(msg);
    }
  }
  return { checked: true, warnings };
}
function upsertBudget(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const amountPaise = intPaise(data.amountPaise, "amountPaise");
    if (amountPaise === null) throw new HttpError(400, "amountPaise is required");
    const branchId = data.branchId || data.branchCode
      ? resolveBranch(store, companyId, data.branchId || data.branchCode).id : null;
    let row = data.id ? store.p2pBudgets.find((b) => b.id === data.id && b.companyId === companyId) : null;
    const fields = { branchId, projectId: str(data.projectId, 80) || null,
      costCentre: str(data.costCentre, 80) || null,
      fy: str(data.fy, 7) || fyOf(nowISO().slice(0, 10)), amountPaise,
      hardStop: data.hardStop === undefined ? true : bool(data.hardStop),
      active: data.active === undefined ? true : bool(data.active) };
    if (!fields.projectId && !fields.costCentre)
      throw new HttpError(400, "budget needs projectId or costCentre");
    if (row) Object.assign(row, fields, { version: (row.version || 1) + 1, updatedAt: nowISO() });
    else { row = { id: uid(), companyId, ...fields, createdBy: actor.id,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
      store.p2pBudgets.push(row); }
    store.audit(actor, "p2p.budget.upsert", "p2p_budget", row.id, null, fields);
    return row;
  });
}
const prItemsOf = (store, prId) => store.p2pPrItems.filter((i) => i.prId === prId && !i.isDeleted)
  .sort((a, b) => a.itemNo - b.itemNo);
const poItemsOf = (store, poId) => store.p2pPoItems.filter((i) => i.poId === poId && !i.isDeleted)
  .sort((a, b) => a.itemNo - b.itemNo);
function reservedMilli(store, prItemId, excludePoId = null) {
  let total = 0;
  for (const it of store.p2pPoItems) {
    if (it.prItemId !== prItemId || it.isDeleted || it.poId === excludePoId) continue;
    const po = store.p2pPos.find((x) => x.id === it.poId);
    if (!po || ["REJECTED", "CANCELLED"].includes(po.status)) continue;
    if (po.status === "SHORT_CLOSED" && it.releasePrQty !== false)
      total += Math.round(Number(it.receivedQty || 0) * 1000);
    else total += qtyMilli(it.qty);
  }
  return total;
}
function refreshPrStatus(store, pr) {
  if (!["APPROVED", "PARTIALLY_ORDERED", "FULLY_ORDERED"].includes(pr.status)) return;
  const items = prItemsOf(store, pr.id);
  let any = false, all = items.length > 0;
  for (const it of items) {
    const ordered = reservedMilli(store, it.id);
    it.orderedQty = fmtQty(ordered);
    it.openQty = fmtQty(Math.max(0, qtyMilli(it.qty) - ordered));
    it.status = ordered >= qtyMilli(it.qty) ? "FULLY_ORDERED" : ordered > 0 ? "PARTIALLY_ORDERED" : "OPEN";
    if (ordered > 0) any = true;
    if (ordered < qtyMilli(it.qty)) all = false;
  }
  pr.status = all ? "FULLY_ORDERED" : any ? "PARTIALLY_ORDERED" : "APPROVED";
}

/* ===== Purchase Flow Phase 2 (education): PR/PO/GRN field controls ===== */
const qtyAllowZeroMilli = (v, field = "qty") => {
  if (v === undefined || v === null || v === "") return 0;
  const t = String(v).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(t)) throw new HttpError(400, `${field} must be a quantity (max 3 decimals)`);
  const [a, b = ""] = t.split("."); return Number(a) * 1000 + Number((b + "000").slice(0, 3));
};
const fmtQtySigned = (milli) => (milli < 0 ? "-" : "") + fmtQty(Math.abs(milli));
/* Ind Qty = sum(previous PR Quantity + Extra Adjust Qty - Close PR)
   for same activity + item; cancelled/rejected and current PR excluded. */
function indQtyMilli(store, companyId, { activityCode, itemId, shortText, excludePrId }) {
  let total = 0;
  for (const it of store.p2pPrItems) {
    if (it.companyId !== companyId || it.isDeleted || it.prId === excludePrId) continue;
    if ((it.activityCode || "") !== (activityCode || "")) continue;
    const sameItem = itemId ? it.itemId === itemId
      : !it.itemId && (it.shortText || "").toLowerCase() === String(shortText || "").toLowerCase();
    if (!sameItem) continue;
    const pr = store.p2pPrs.find((x) => x.id === it.prId);
    if (!pr || ["CANCELLED", "REJECTED"].includes(pr.status)) continue;
    total += qtyMilli(it.qty) + qtyAllowZeroMilli(it.extraAdjustQty)
      - qtyAllowZeroMilli(it.closePrQty);
  }
  return total;
}
/* Bal Qty = Est - Ind - Extra Adjust - Quantity + Close PR; Est 0 => Quantity. */
function prBalQtyMilli(store, companyId, line, excludePrId) {
  const est = qtyAllowZeroMilli(line.estQty);
  if (!est) return { indMilli: indQtyMilli(store, companyId, { ...line, excludePrId }),
    balMilli: qtyMilli(line.qty) };
  const ind = indQtyMilli(store, companyId, { ...line, excludePrId });
  return { indMilli: ind, balMilli: est - ind - qtyAllowZeroMilli(line.extraAdjustQty)
    - qtyMilli(line.qty) + qtyAllowZeroMilli(line.closePrQty) };
}
function previousPoRatePaise(store, companyId, itemId, excludePoId) {
  if (!itemId) return 0;
  let best = null;
  for (const it of store.p2pPoItems) {
    if (it.companyId !== companyId || it.isDeleted || it.itemId !== itemId || it.poId === excludePoId) continue;
    const po = store.p2pPos.find((x) => x.id === it.poId);
    if (!po || !["APPROVED", "SENT", "ACKNOWLEDGED", "SHORT_CLOSED", "CLOSED"].includes(po.status)) continue;
    if (!best || String(it.createdAt || "") >= String(best.createdAt || "")) best = it;
  }
  if (best) return best.netPricePaise || 0;
  const item = store.p2pItems.find((x) => x.id === itemId && x.companyId === companyId);
  return (item && item.lastPoPricePaise) || 0;
}
/* Cur PO Qty = Approved - GRN Received - Close PO Qty. */
const curPoQtyMilli = (it) => qtyMilli(it.qty)
  - qtyAllowZeroMilli(it.receivedQty) - qtyAllowZeroMilli(it.closePoQty);
/* Goods return qty posted against a PO item (GRN-RET). receivedQty on the
   PO item is already net of posted returns, so balance below does not
   add returns again (that would double-count). */
function returnQtyMilli(store, poItemId) {
  let total = 0;
  for (const gi of store.p2pGrnItems) {
    if (gi.poItemId !== poItemId || gi.isDeleted) continue;
    const g = store.p2pGrns.find((x) => x.id === gi.grnId);
    if (g && g.docType === "GRN-RET" && g.status === "POSTED")
      total += qtyAllowZeroMilli(gi.acceptedQty);
  }
  return total;
}
/* GRN Balance = Approved - GRN Received (net of returns) - GRN Closing. */
const grnBalanceMilli = (it) => curPoQtyMilli(it);
/* Balance Quantity Allowed: Open Y -> Challan Qty (till-date cutoff only,
   not unlimited); Open N -> (100 + Tolerance %) x GRN Balance / 100. */
function balanceQtyAllowedMilli(store, poItem, challanMilli) {
  if ((poItem.openFlag || "N") === "Y") return challanMilli;
  const item = poItem.itemId
    ? store.p2pItems.find((x) => x.id === poItem.itemId) : null;
  const tol = Number((item && item.toleranceLimitPercent)
    ?? poItem.overDeliveryTolPercent ?? 5);
  return Math.floor(grnBalanceMilli(poItem) * (100 + tol) / 100);
}
function validatePrItems(store, companyId, items, header) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, "PR needs at least 1 item (R01)");
  const mapped = items.map((raw, idx) => {
    const item = raw.itemId ? store.p2pItems.find((x) => x.id === raw.itemId
      && x.companyId === companyId && !x.isDeleted) : null;
    if (raw.itemId && !item) throw new HttpError(400, `items[${idx}].itemId unknown for this company`);
    const shortText = str(raw.shortText, 200) || (item && item.name);
    if (!shortText) throw new HttpError(400, `items[${idx}].shortText is required`);
    const qty = fmtQty(qtyMilli(raw.qty, `items[${idx}].qty`));
    const requiredBy = dateOrNull(raw.requiredBy, "requiredBy");
    if (!requiredBy) throw new HttpError(400, `items[${idx}].requiredBy is required`);
    if (requiredBy < header.date) throw new HttpError(400, "requiredBy cannot be before PR date (R02)");
    const cat = oneOf(raw.accountAssignmentCat,
      ["STOCK", "COST_CENTRE", "PROJECT", "ASSET", "ORDER"], "accountAssignmentCat", "STOCK");
    const projectId = str(raw.projectId, 80) || header.projectId || null;
    const costCentre = str(raw.costCentre, 80) || header.costCentre || null;
    if (cat === "PROJECT" && !projectId) throw new HttpError(400, "PROJECT assignment needs projectId");
    if (cat === "COST_CENTRE" && !costCentre) throw new HttpError(400, "COST_CENTRE assignment needs costCentre");
    if (cat === "ASSET" && !str(raw.assetId, 80)) throw new HttpError(400, "ASSET assignment needs assetId");
    return { itemId: item ? item.id : null, shortText, qty,
      uom: upper(raw.uom, 10) || (item && item.purchaseUom) || "NOS",
      requiredBy, materialGroup: str(raw.materialGroup, 80) || (item && item.materialGroup)
        || (() => { throw new HttpError(400, `items[${idx}].materialGroup is required (R06)`); })(),
      storageLocation: str(raw.storageLocation, 80) || null,
      accountAssignmentCat: cat, glLedgerId: str(raw.glLedgerId, 80) || (item && item.defaultGlLedgerId) || null,
      costCentre, projectId, assetId: str(raw.assetId, 80) || null,
      estimatedPricePaise: intPaise(raw.estimatedRatePaise ?? raw.estimatedPricePaise, "estimatedPricePaise") || 0,
      estimatedRatePaise: intPaise(raw.estimatedRatePaise ?? raw.estimatedPricePaise, "estimatedRatePaise") || 0,
      currency: upper(raw.currency, 3) || "INR",
      desiredVendorId: str(raw.desiredVendorId, 80) || null,
      activityCode: str(raw.activityCode, 80) || null,
      brand: str(raw.brand, 80) || null,
      estQty: fmtQty(qtyAllowZeroMilli(raw.estQty, "estQty")),
      extraReceivedQty: fmtQty(qtyAllowZeroMilli(raw.extraReceivedQty, "extraReceivedQty")),
      extraAdjustQty: fmtQty(qtyAllowZeroMilli(raw.extraAdjustQty, "extraAdjustQty")),
      closePrQty: fmtQty(qtyAllowZeroMilli(raw.closePrQty, "closePrQty")),
      leadPeriodDays: raw.leadPeriodDays === undefined || raw.leadPeriodDays === null || raw.leadPeriodDays === ""
        ? (item && (item.leadPeriodDays ?? item.leadTimeDays)) ?? null
        : (() => { const n = Number(raw.leadPeriodDays);
            if (!Number.isInteger(n) || n < 0) throw new HttpError(400, "leadPeriodDays invalid"); return n; })(),
      requiredDate: requiredBy,
      secondaryUnit: upper(raw.secondaryUnit, 10) || null,
      secondaryQty: raw.secondaryQty === undefined || raw.secondaryQty === null || raw.secondaryQty === ""
        ? null : fmtQty(qtyAllowZeroMilli(raw.secondaryQty, "secondaryQty")),
      itemText: str(raw.itemText, 1000) || null };
  });
  /* Duplicate PR line: Activity + Item + Required Date + Brand. */
  const seen = new Set();
  for (const it of mapped) {
    if (!it.activityCode) continue;
    const key = [it.activityCode, it.itemId || it.shortText.toLowerCase(),
      it.requiredBy, (it.brand || "").toLowerCase()].join("|");
    if (seen.has(key)) throw new HttpError(400,
      "Duplicate PR line: same Activity + Item + Required Date + Brand");
    seen.add(key);
  }
  return mapped;
}
function createPR(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dupPr = checkIdempotent(store.p2pPrs, companyId, data);
    if (dupPr) return { pr: prView(store, dupPr), idempotent: true };
    const branch = resolveBranch(store, companyId, data.branchId || data.branchCode);
    const header = { date: dateOrNull(data.date, "date") || nowISO().slice(0, 10),
      projectId: str(data.projectId, 80) || null, costCentre: str(data.costCentre, 80) || null };
    const docType = oneOf(data.docType, ["PR-STK", "PR-SVC", "PR-AST", "PR-PRJ"], "docType", "PR-STK");
    if (docType === "PR-PRJ" && !header.projectId) throw new HttpError(400, "PR-PRJ needs projectId");
    const items = validatePrItems(store, companyId, data.items, header);
    const total = items.reduce((s, i) => s + roundHalfUpDiv(qtyMilli(i.qty) * i.estimatedPricePaise, 1000), 0);
    const pr = { id: uid(), companyId, branchId: branch.id, docType, number: null,
      tmpNumber: "TMP-PR-" + uid().slice(0, 8).toUpperCase(), date: header.date,
      department: str(data.department, 100) || null, costCentre: header.costCentre,
      projectId: header.projectId, priority: str(data.priority, 20) || null,
      headerText: str(data.headerText, 500) || null, status: "DRAFT",
      totalEstimatedPaise: total, createdBy: actor.id, submittedBy: null,
      approvedBy: null, approvalLevel: 0, rejectReason: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pPrs.push(pr);
    items.forEach((it, idx) => { const c = prBalQtyMilli(store, companyId, it, pr.id);
      store.p2pPrItems.push({ id: uid(), companyId, prId: pr.id,
      itemNo: idx + 1, ...it, indQty: fmtQtySigned(c.indMilli), balQty: fmtQtySigned(c.balMilli),
      orderedQty: "0", openQty: it.qty, status: "OPEN",
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() }); });
    store.audit(actor, "p2p.pr.create", "p2p_pr", pr.id, null,
      { tmpNumber: pr.tmpNumber, items: items.length, totalEstimatedPaise: total });
    return { pr: prView(store, pr) };
  });
}
const publicDoc=(row)=>{ const {requestHash,input,...rest}=row; return rest; };
function prView(store, pr) {
  return { ...publicDoc(pr), items: prItemsOf(store, pr.id).map((i) => {
    const c = prBalQtyMilli(store, pr.companyId, i, pr.id);
    return { ...i, indQty: fmtQtySigned(c.indMilli), balQty: fmtQtySigned(c.balMilli),
      orderedQty: fmtQty(reservedMilli(store, i.id)),
      openQty: fmtQty(Math.max(0, qtyMilli(i.qty) - reservedMilli(store, i.id))) }; }) };
}
function transitionDoc(store, actor, doc, action, chain, amountPaise) {
  if (action === "approve") {
    if (doc.createdBy === actor.id || doc.submittedBy === actor.id)
      throw new HttpError(403, "SoD: creator/submitter cannot approve own document (R05/P08)");
    const step = chain[doc.approvalLevel || 0];
    if (!step) throw new HttpError(409, "No approval step pending");
    if (actor.role !== step.approverRole && actor.role !== "Admin") {
      const docType = doc.totalEstimatedPaise !== undefined ? "PR" : "PO";
      try { wave2.assertApprovalAuthority(store, actor, doc, docType, "approve",
        [step.approverRole, "Admin"]); }
      catch { throw new HttpError(403, `Approval level ${step.level} needs role ${step.approverRole}`); }
    }
    doc.approvalLevel = (doc.approvalLevel || 0) + 1;
    if (doc.approvalLevel >= chain.length) { doc.status = "APPROVED"; doc.approvedBy = actor.id; }
    else doc.status = "SUBMITTED";
  }
}
function transitionPR(store, actor, prId, action, data = {}) {
  ensureP2P(store);
  return store.transaction(() => {
    const pr = store.p2pPrs.find((x) => x.id === prId && !x.isDeleted);
    if (!pr) throw new HttpError(404, "Not found");
    assertVersion(pr, data);
    const old = pr.status;
    if (action === "submit") {
      if (!["DRAFT", "RETURNED"].includes(pr.status)) throw new HttpError(409, `Cannot submit PR in ${pr.status}`);
      if (!pr.number) pr.number = allocateNumber(store, pr.companyId, "PR", pr.date, pr.branchId).formatted;
      pr.status = "SUBMITTED"; pr.submittedBy = actor.id; pr.approvalLevel = 0; pr.rejectReason = null;
    } else if (action === "approve") {
      wave2.assertApprovalAuthority(store, actor, pr, "PR", "approve");
      if (pr.status !== "SUBMITTED") throw new HttpError(409, `Cannot approve PR in ${pr.status}`);
      const chain = approvalChain(store, pr.companyId, "PR", pr.totalEstimatedPaise, pr.branchId);
      budgetCheck(store, pr.companyId, { projectId: pr.projectId, costCentre: pr.costCentre,
        fy: fyOf(pr.date), amountPaise: pr.totalEstimatedPaise });
      transitionDoc(store, actor, pr, action, chain, pr.totalEstimatedPaise);
      if (pr.status === "APPROVED") refreshPrStatus(store, pr);
    } else if (action === "reject" || action === "return") {
      wave2.assertApprovalAuthority(store, actor, pr, "PR", action);
      if (pr.status !== "SUBMITTED") throw new HttpError(409, `Cannot ${action} PR in ${pr.status}`);
      if (pr.createdBy === actor.id) throw new HttpError(403, "SoD: creator cannot reject/return own PR");
      pr.status = action === "reject" ? "REJECTED" : "RETURNED";
      pr.rejectReason = str(data.reason, 500) || null;
    } else if (action === "cancel") {
      if (["FULLY_ORDERED", "CANCELLED"].includes(pr.status)) throw new HttpError(409, `Cannot cancel PR in ${pr.status}`);
      if (prItemsOf(store, pr.id).some((i) => reservedMilli(store, i.id) > 0))
        throw new HttpError(409, "PR has ordered quantity; cancel/short-close the PO first");
      pr.status = "CANCELLED"; pr.rejectReason = str(data.reason, 500) || null;
    } else throw new HttpError(404, "Unknown PR action");
    pr.version = (pr.version || 1) + 1; pr.updatedAt = nowISO();
    store.audit(actor, "p2p.pr." + action, "p2p_pr", pr.id, { status: old },
      { status: pr.status, number: pr.number, approvalLevel: pr.approvalLevel });
    return { pr: prView(store, pr) };
  });
}
function openPrItems(store, companyId, q = {}) {
  ensureP2P(store);
  const rows = [];
  for (const pr of store.p2pPrs) {
    if (pr.companyId !== companyId || pr.isDeleted) continue;
    if (!["APPROVED", "PARTIALLY_ORDERED"].includes(pr.status)) continue;
    if (q.branchId && pr.branchId !== q.branchId) continue;
    if (q.projectId && pr.projectId !== q.projectId) continue;
    for (const it of prItemsOf(store, pr.id)) {
      const open = qtyMilli(it.qty) - reservedMilli(store, it.id);
      if (open <= 0) continue;
      if (q.itemId && it.itemId !== q.itemId) continue;
      rows.push({ prId: pr.id, prNumber: pr.number, prItemId: it.id, itemNo: it.itemNo,
        itemId: it.itemId, shortText: it.shortText, qty: it.qty, uom: it.uom,
        orderedQty: fmtQty(reservedMilli(store, it.id)), openQty: fmtQty(open),
        requiredBy: it.requiredBy, projectId: it.projectId, costCentre: it.costCentre,
        activityCode: it.activityCode || null, brand: it.brand || null,
        estQty: it.estQty || "0", balQty: fmtQtySigned(prBalQtyMilli(store, companyId, it, pr.id).balMilli),
        indQty: fmtQtySigned(indQtyMilli(store, companyId, { ...it, excludePrId: pr.id })),
        branchId: pr.branchId, estimatedPricePaise: it.estimatedPricePaise,
        estimatedRatePaise: it.estimatedRatePaise ?? it.estimatedPricePaise });
    }
  }
  return rows;
}
/* ---- PO pricing ---- */
function pricePo(store, companyId, branch, vendor, rawItems, headerDiscountPaise, fx = { currency: "INR", exchangeRate: "1", rateScaled: 10000 }) {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new HttpError(400, "PO needs at least 1 item");
  const posState = branch.stateCode || null;
  const intra = vendor.stateCode && posState && vendor.stateCode === posState
    && !["sez", "import"].includes(vendor.gstRegistrationType);
  const noGst = ["composition", "unregistered"].includes(vendor.gstRegistrationType);
  const lines = rawItems.map((raw, idx) => {
    const item = raw.itemId ? store.p2pItems.find((x) => x.id === raw.itemId
      && x.companyId === companyId && !x.isDeleted) : null;
    if (raw.itemId && !item) throw new HttpError(400, `items[${idx}].itemId unknown for this company`);
    const shortText = str(raw.shortText, 200) || (item && item.name);
    if (!shortText) throw new HttpError(400, `items[${idx}].shortText is required`);
    const qty = fmtQty(qtyMilli(raw.qty, `items[${idx}].qty`));
    const netPricePaise = intPaise(raw.netPricePaise, "netPricePaise");
    if (netPricePaise === null) throw new HttpError(400, `items[${idx}].netPricePaise is required`);
    const isFoc = bool(raw.isFoc);
    if (netPricePaise === 0 && !isFoc) throw new HttpError(400, "Zero price needs isFoc=true (P02)");
    const priceUnit = Number(raw.priceUnit || 1);
    if (!Number.isInteger(priceUnit) || priceUnit < 1) throw new HttpError(400, "priceUnit must be integer >= 1");
    const deliveryDate = dateOrNull(raw.deliveryDate, "deliveryDate");
    if (!deliveryDate) throw new HttpError(400, `items[${idx}].deliveryDate is required`);
    const gstRatePercent = noGst ? "0"
      : (decimal(raw.gstRatePercent, "gstRatePercent", { max: 100 })
        ?? (item ? String(item.gstRatePercent) : null));
    if (gstRatePercent === null) throw new HttpError(400, `items[${idx}].gstRatePercent required (no item master rate)`);
    const taxInclusive = bool(raw.taxInclusive ?? raw.priceIncludesTax);
    /* Foreign minor units -> INR paise at PO rate (J.7 GRN valuation). */
    const grossForeign = isFoc ? 0 : roundHalfUpDiv(qtyMilli(qty) * netPricePaise, 1000 * priceUnit);
    const gross = fxToInrPaise(grossForeign, fx.rateScaled);
    const discountPercent = decimal(raw.discountPercent ?? "0", "discountPercent", { max: 100 });
    const discount = roundHalfUpDiv(gross * Math.round(Number(discountPercent) * 10000), 1000000);
    const freightPaise = fxToInrPaise(intPaise(raw.freightPaise, "freightPaise") || 0, fx.rateScaled);
    const plannedFreightPaise = fxToInrPaise(
      intPaise(raw.plannedFreightPaise, "plannedFreightPaise") || 0, fx.rateScaled);
    let netPaise = gross - discount;
    if (taxInclusive && Number(gstRatePercent) > 0) {
      /* T069: back-calculate taxable value from tax-inclusive price. */
      const rateScaled = Math.round(Number(gstRatePercent) * 10000);
      netPaise = roundHalfUpDiv(netPaise * 1000000, 1000000 + rateScaled);
    }
    return { raw, item, shortText, qty, netPricePaise, foreignNetPricePaise: netPricePaise,
      priceUnit, isFoc, deliveryDate, taxInclusive,
      grossPaise: gross, discountPercent, discountPaise: discount, freightPaise,
      plannedFreightPaise, netPaise, gstRatePercent };
  });
  /* Header discount pro-rata on net item value, largest remainder. */
  headerDiscountPaise = fxToInrPaise(headerDiscountPaise || 0, fx.rateScaled);
  const totalNet = lines.reduce((s, l) => s + l.netPaise, 0);
  if (headerDiscountPaise > totalNet) throw new HttpError(400, "headerDiscountPaise exceeds item net value");
  let allocated = 0;
  const shares = lines.map((l, i) => {
    if (!headerDiscountPaise || !totalNet) return { i, share: 0, rem: 0 };
    const exact = headerDiscountPaise * l.netPaise;
    const share = Math.floor(exact / totalNet);
    allocated += share;
    return { i, share, rem: exact - share * totalNet };
  });
  shares.sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; allocated < headerDiscountPaise && shares.length; k = (k + 1) % shares.length) {
    shares[k].share++; allocated++;
  }
  const shareByIdx = Object.fromEntries(shares.map((s) => [s.i, s.share]));
  return lines.map((l, idx) => {
    const headerShare = shareByIdx[idx] || 0;
    const taxablePaise = l.netPaise - headerShare + l.freightPaise + l.plannedFreightPaise;
    const gstPaise = roundHalfUpDiv(taxablePaise * Math.round(Number(l.gstRatePercent) * 10000), 1000000);
    const cgstPaise = intra ? Math.ceil(gstPaise / 2) : 0;
    const sgstPaise = intra ? gstPaise - cgstPaise : 0;
    const igstPaise = intra ? 0 : gstPaise;
    return { ...l, headerDiscountSharePaise: headerShare, taxablePaise,
      cgstPaise, sgstPaise, igstPaise, totalPaise: taxablePaise + gstPaise,
      placeOfSupplyStateCode: posState,
      posRuleUsed: noGst ? "vendor composition/unregistered: no GST charged"
        : ["sez", "import"].includes(vendor.gstRegistrationType) ? "SEZ/import: IGST"
        : intra ? "vendor state = ship-to branch state: CGST+SGST"
        : "vendor state != ship-to branch state: IGST" };
  });
}
function validatePoLinks(store, companyId, priced, excludePoId) {
  for (const [idx, l] of priced.entries()) {
    const prItemId = str(l.raw.prItemId, 80) || null;
    if (!prItemId) continue;
    const prItem = store.p2pPrItems.find((x) => x.id === prItemId && x.companyId === companyId && !x.isDeleted);
    if (!prItem) throw new HttpError(400, `items[${idx}].prItemId unknown for this company`);
    const pr = store.p2pPrs.find((x) => x.id === prItem.prId);
    if (!pr || !["APPROVED", "PARTIALLY_ORDERED", "FULLY_ORDERED"].includes(pr.status))
      throw new HttpError(409, "Linked PR is not approved (P03)");
    const open = qtyMilli(prItem.qty) - reservedMilli(store, prItemId, excludePoId);
    const sameDoc = priced.filter((x) => str(x.raw.prItemId, 80) === prItemId)
      .reduce((s, x) => s + qtyMilli(x.qty), 0);
    if (sameDoc > open)
      throw new HttpError(422, `PO qty exceeds open PR qty ${fmtQty(Math.max(0, open))} (P03)`);
    l.prItem = prItem; l.pr = pr;
  }
}
function buildPoItems(store, companyId, po, priced) {
  priced.forEach((l, idx) => {
    const raw = l.raw;
    const cat = oneOf(raw.accountAssignmentCat,
      ["STOCK", "COST_CENTRE", "PROJECT", "ASSET", "ORDER"], "accountAssignmentCat",
      l.prItem ? l.prItem.accountAssignmentCat : "STOCK");
    const projectId = str(raw.projectId, 80) || (l.prItem && l.prItem.projectId) || po.projectId || null;
    const costCentre = str(raw.costCentre, 80) || (l.prItem && l.prItem.costCentre) || po.costCentre || null;
    if (cat === "PROJECT" && !projectId) throw new HttpError(400, "PROJECT assignment needs projectId");
    if (cat === "COST_CENTRE" && !costCentre) throw new HttpError(400, "COST_CENTRE assignment needs costCentre");
    store.p2pPoItems.push({ id: uid(), companyId, poId: po.id, itemNo: idx + 1,
      prItemId: l.prItem ? l.prItem.id : null,
      itemId: l.item ? l.item.id : (l.prItem && l.prItem.itemId) || null,
      shortText: l.shortText, qty: l.qty, uom: upper(raw.uom, 10) || (l.item && l.item.purchaseUom) || "NOS",
      deliveryDate: l.deliveryDate, netPricePaise: l.netPricePaise, priceUnit: l.priceUnit,
      isFoc: l.isFoc, discountPercent: l.discountPercent, discountPaise: l.discountPaise,
      freightPaise: l.freightPaise, plannedFreightPaise: l.plannedFreightPaise || 0,
      taxInclusive: !!l.taxInclusive, foreignNetPricePaise: l.foreignNetPricePaise,
      headerDiscountSharePaise: l.headerDiscountSharePaise,
      taxablePaise: l.taxablePaise, gstRatePercent: l.gstRatePercent,
      cgstPaise: l.cgstPaise, sgstPaise: l.sgstPaise, igstPaise: l.igstPaise,
      totalPaise: l.totalPaise, hsnSac: str(raw.hsnSac, 10) || (l.item && l.item.hsnSac) || null,
      accountAssignmentCat: cat,
      glLedgerId: str(raw.glLedgerId, 80) || (l.item && l.item.defaultGlLedgerId) || null,
      costCentre, projectId, assetId: str(raw.assetId, 80) || null,
      storageLocation: str(raw.storageLocation, 80) || null,
      overDeliveryTolPercent: decimal(raw.overDeliveryTolPercent ?? "5", "overDeliveryTolPercent", { max: 100 }),
      underDeliveryTolPercent: decimal(raw.underDeliveryTolPercent ?? "5", "underDeliveryTolPercent", { max: 100 }),
      grRequired: raw.grRequired === undefined ? true : bool(raw.grRequired),
      grBasedIv: raw.grBasedIv === undefined ? true : bool(raw.grBasedIv),
      activityCode: str(raw.activityCode, 80) || (l.prItem && l.prItem.activityCode) || null,
      estimatedRatePaise: intPaise(raw.estimatedRatePaise, "estimatedRatePaise")
        ?? (l.prItem ? (l.prItem.estimatedRatePaise ?? l.prItem.estimatedPricePaise ?? 0)
          : (l.item && l.item.lastPoPricePaise) || 0),
      previousRatePaise: previousPoRatePaise(store, companyId,
        l.item ? l.item.id : (l.prItem && l.prItem.itemId) || null, po.id),
      openFlag: (() => { const f = upper(raw.openFlag ?? raw.open, 1) || "N";
        if (!["Y", "N"].includes(f)) throw new HttpError(400, "openFlag must be Y or N"); return f; })(),
      poOpenTillDate: (() => { const f = upper(raw.openFlag ?? raw.open, 1) || "N";
        const d = dateOrNull(raw.poOpenTillDate, "poOpenTillDate");
        if (f === "Y" && !d) throw new HttpError(400,
          "poOpenTillDate is required when Open = Y (GRN cutoff date)");
        return f === "Y" ? d : null; })(),
      dueOn: dateOrNull(raw.dueOn, "dueOn") || l.deliveryDate,
      purchaseCategory: (() => { const c = str(raw.purchaseCategory, 20) || "Material";
        const norm = c.toLowerCase() === "asset" ? "Asset" : c.toLowerCase() === "material" ? "Material" : null;
        if (!norm) throw new HttpError(400, "purchaseCategory must be Material or Asset"); return norm; })(),
      closePoQty: fmtQty(qtyAllowZeroMilli(raw.closePoQty, "closePoQty")),
      receivedQty: "0", invoicedQty: "0", status: "OPEN", releasePrQty: true,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() });
  });
}
function poTotals(priced) {
  const sum = (k) => priced.reduce((s, l) => s + (l[k] || 0), 0);
  return { taxablePaise: sum("taxablePaise"), cgstPaise: sum("cgstPaise"),
    sgstPaise: sum("sgstPaise"), igstPaise: sum("igstPaise"), totalPaise: sum("totalPaise"),
    freightPaise: sum("freightPaise"), plannedFreightPaise: sum("plannedFreightPaise") };
}
function poDownstream(store, po) {
  const itemIds = new Set(poItemsOf(store, po.id).map((i) => i.id));
  const grns = store.p2pGrns.filter((g) => g.poId === po.id && !g.isDeleted && g.status !== "REVERSED");
  const ses = store.p2pSes.filter((x) => x.poId === po.id && !x.isDeleted && x.status !== "REVERSED");
  const bills = store.p2pBills.filter((b) => !b.isDeleted && b.status !== "REVERSED"
    && store.p2pBillItems.some((bi) => bi.billId === b.id && !bi.isDeleted && itemIds.has(bi.poItemId)));
  const advances = store.p2pPayments.filter((pay) => !pay.isDeleted && pay.status !== "REVERSED"
    && pay.docType === "PAY-ADV" && pay.poId === po.id);
  return { grns, ses, bills, advances,
    any: grns.length + ses.length + bills.length + advances.length > 0 };
}
function createPO(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dupPo = checkIdempotent(store.p2pPos, companyId, data);
    if (dupPo) return { po: poView(store, dupPo), idempotent: true };
    const branch = resolveBranch(store, companyId, data.branchId || data.branchCode);
    const vendor = store.p2pVendors.find((x) => x.id === data.vendorId
      && x.companyId === companyId && !x.isDeleted);
    if (!vendor) throw new HttpError(400, "vendorId unknown for this company");
    if (vendor.approvalStatus !== "Approved") throw new HttpError(409, "Vendor is not approved (P01)");
    if (vendor.status !== "Active" || vendor.purchasingBlock)
      throw new HttpError(409, "Vendor is blocked for purchasing (V09/P01)");
    const headerDiscountPaise = intPaise(data.headerDiscountPaise, "headerDiscountPaise") || 0;
    const fx = fxRate(data, data.currency || vendor.currency);
    const priced = pricePo(store, companyId, branch, vendor, data.items, headerDiscountPaise, fx);
    validatePoLinks(store, companyId, priced, null);
    const totals = poTotals(priced);
    const po = { id: uid(), companyId, branchId: branch.id, vendorId: vendor.id,
      docType: oneOf(data.docType, ["PO-STD", "PO-SVC", "PO-AST", "PO-PRJ", "PO-BLK", "PO-REL", "PO-VAR"], "docType", "PO-STD"),
      number: null, tmpNumber: "TMP-PO-" + uid().slice(0, 8).toUpperCase(),
      date: dateOrNull(data.date, "date") || nowISO().slice(0, 10),
      currency: fx.currency, exchangeRate: fx.exchangeRate,
      paymentTermsDays: data.paymentTermsDays === undefined ? vendor.paymentTermsDays
        : Number(data.paymentTermsDays),
      incoterms: str(data.incoterms, 50) || vendor.incoterms || null,
      shipToBranchId: branch.id,
      placeOfSupplyStateCode: priced[0].placeOfSupplyStateCode,
      posRuleUsed: priced[0].posRuleUsed,
      projectId: str(data.projectId, 80) || null, costCentre: str(data.costCentre, 80) || null,
      rfqId: str(data.rfqId, 80) || null, comparativeId: str(data.comparativeId, 80) || null,
      headerText: str(data.headerText, 500) || null,
      headerDiscountPaise: fxToInrPaise(headerDiscountPaise, fx.rateScaled),
      ...totals, status: "DRAFT", versionNo: 1, createdBy: actor.id, submittedBy: null,
      approvedBy: null, approvalLevel: 0, rejectReason: null, shortCloseReason: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    if (!Number.isInteger(po.paymentTermsDays) || po.paymentTermsDays < 0)
      throw new HttpError(400, "paymentTermsDays invalid (P10)");
    store.p2pPos.push(po);
    buildPoItems(store, companyId, po, priced);
    for (const l of priced) if (l.pr) refreshPrStatus(store, l.pr);
    store.audit(actor, "p2p.po.create", "p2p_po", po.id, null,
      { tmpNumber: po.tmpNumber, vendorId: vendor.id, totalPaise: po.totalPaise,
        posRuleUsed: po.posRuleUsed });
    return { po: poView(store, po) };
  });
}
function poView(store, po) {
  const vendor = store.p2pVendors.find((x) => x.id === po.vendorId);
  return { ...publicDoc(po), vendorCode: vendor && vendor.code, vendorName: vendor && vendor.name,
    items: poItemsOf(store, po.id).map((i) => ({ ...i,
      curPoQty: fmtQtySigned(curPoQtyMilli(i)),
      grnBalanceQty: fmtQtySigned(grnBalanceMilli(i)),
      returnQty: fmtQty(returnQtyMilli(store, i.id)) })) };
}
function updatePO(store, actor, poId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const po = store.p2pPos.find((x) => x.id === poId && !x.isDeleted);
    if (!po) throw new HttpError(404, "Not found");
    assertVersion(po, data);
    if (!["DRAFT", "RETURNED", "APPROVED", "SENT", "ACKNOWLEDGED"].includes(po.status))
      throw new HttpError(409, `Cannot edit PO in ${po.status}`);
    const wasApproved = ["APPROVED", "SENT", "ACKNOWLEDGED"].includes(po.status);
    const branch = resolveBranch(store, po.companyId, data.branchId || po.branchId);
    const vendor = store.p2pVendors.find((x) => x.id === (data.vendorId || po.vendorId)
      && x.companyId === po.companyId && !x.isDeleted);
    if (!vendor) throw new HttpError(400, "vendorId unknown for this company");
    const downstream = poDownstream(store, po);
    /* T049: vendor/branch/currency cannot change once any downstream
       GRN/SES/Bill/Advance exists (drafts included). */
    if (vendor.id !== po.vendorId && downstream.any)
      throw new HttpError(409, "Vendor cannot change after GRN/SES/Bill/Advance exists (T049)");
    if (branch.id !== po.branchId && downstream.any)
      throw new HttpError(409, "Branch cannot change after GRN/SES/Bill/Advance exists (T049)");
    const fx = fxRate({ currency: data.currency || po.currency,
      exchangeRate: data.exchangeRate ?? po.exchangeRate }, data.currency || po.currency);
    if ((fx.currency !== (po.currency || "INR") || fx.exchangeRate !== String(po.exchangeRate || "1"))
        && downstream.any)
      throw new HttpError(409, "Currency/exchange rate cannot change after downstream documents (T049)");
    const existing = poItemsOf(store, po.id);
    const rawItems = data.items || existing.map((i) => ({ ...i, id: i.id,
      netPricePaise: i.foreignNetPricePaise ?? i.netPricePaise,
      freightPaise: i.freightPaise, plannedFreightPaise: i.plannedFreightPaise || 0 }));
    const headerDiscountPaise = data.headerDiscountPaise === undefined
      ? Math.round((po.headerDiscountPaise || 0) * 10000 / fx.rateScaled)
      : intPaise(data.headerDiscountPaise, "headerDiscountPaise") || 0;
    const priced = pricePo(store, po.companyId, branch, vendor, rawItems, headerDiscountPaise, fx);
    validatePoLinks(store, po.companyId, priced, po.id);
    /* Match priced lines to existing items (id, then prItemId+itemId, then
       itemNo) so identity + received/invoiced qty survive a revision. */
    const used = new Set();
    const matchFor = (l, idx) => {
      const raw = l.raw || {};
      let hit = existing.find((i) => !used.has(i.id)
        && (raw.id === i.id || raw.poItemId === i.id));
      if (!hit && raw.prItemId) hit = existing.find((i) => !used.has(i.id)
        && i.prItemId === raw.prItemId
        && (!raw.itemId || i.itemId === raw.itemId));
      if (!hit) hit = existing.find((i) => !used.has(i.id) && i.itemNo === idx + 1
        && (!raw.itemId || i.itemId === raw.itemId));
      if (hit) used.add(hit.id);
      return hit || null;
    };
    const matches = priced.map((l, idx) => matchFor(l, idx));
    priced.forEach((l, idx) => {
      const old = matches[idx];
      if (!old) return;
      const received = qtyMilliAllowZero(old.receivedQty);
      const invoiced = qtyMilliAllowZero(old.invoicedQty);
      const floor = Math.max(received, invoiced);
      /* T050: qty cannot go below GREATEST(received, invoiced). */
      if (qtyMilli(l.qty) < floor)
        throw new HttpError(422,
          `PO qty ${l.qty} is below received/invoiced qty ${fmtQty(floor)} (T050)`);
      /* Billed price is immutable on the PO: use DN/CN/SUB note. */
      if (invoiced > 0 && (l.foreignNetPricePaise !== (old.foreignNetPricePaise ?? old.netPricePaise)
          || l.priceUnit !== old.priceUnit
          || String(l.discountPercent) !== String(old.discountPercent)
          || l.freightPaise !== (old.freightPaise || 0)
          || (l.plannedFreightPaise || 0) !== (old.plannedFreightPaise || 0)
          || String(l.gstRatePercent) !== String(old.gstRatePercent)
          || !!l.taxInclusive !== !!old.taxInclusive))
        throw new HttpError(409,
          "PO price cannot change after billing; use DN/CN/SUB note (QA-04)");
      if (received > 0 && ((l.item ? l.item.id : null) !== (old.itemId || null)
          || (l.prItem ? l.prItem.id : null) !== (old.prItemId || null)))
        throw new HttpError(409, "PO item/PR link cannot change after GRN/SES (T049)");
    });
    for (const old of existing) {
      if (used.has(old.id)) continue;
      if (qtyMilliAllowZero(old.receivedQty) > 0 || qtyMilliAllowZero(old.invoicedQty) > 0)
        throw new HttpError(409,
          "PO item with received/invoiced qty cannot be removed (T050)");
    }
    if (wasApproved) {
      store.p2pPoVersions.push({ id: uid(), companyId: po.companyId, poId: po.id,
        versionNo: po.versionNo, reason: str(data.changeReason, 500) || "Revision",
        snapshot: JSON.stringify(poView(store, po)), createdBy: actor.id,
        createdAt: nowISO(), updatedAt: nowISO(), version: 1, isDeleted: false });
      po.versionNo += 1; po.status = "REVISION_PENDING"; po.approvalLevel = 0;
    }
    po.branchId = branch.id; po.shipToBranchId = branch.id; po.vendorId = vendor.id;
    po.currency = fx.currency; po.exchangeRate = fx.exchangeRate;
    po.headerDiscountPaise = fxToInrPaise(headerDiscountPaise, fx.rateScaled);
    po.placeOfSupplyStateCode = priced[0].placeOfSupplyStateCode;
    po.posRuleUsed = priced[0].posRuleUsed;
    Object.assign(po, poTotals(priced));
    if (data.headerText !== undefined) po.headerText = str(data.headerText, 500) || null;
    if (data.projectId !== undefined) po.projectId = str(data.projectId, 80) || null;
    if (data.costCentre !== undefined) po.costCentre = str(data.costCentre, 80) || null;
    /* Update matched items in place; soft-delete removed (no downstream);
       insert genuinely new lines. */
    const beforeCount = store.p2pPoItems.length;
    buildPoItems(store, po.companyId, po, priced);
    const built = store.p2pPoItems.slice(beforeCount);
    priced.forEach((l, idx) => {
      const old = matches[idx], fresh = built[idx];
      if (!old) return;
      const keep = { id: old.id, receivedQty: old.receivedQty,
        invoicedQty: old.invoicedQty, status: old.status,
        closePoQty: fresh.closePoQty !== "0" ? fresh.closePoQty : (old.closePoQty || "0"),
        releasePrQty: old.releasePrQty, createdAt: old.createdAt,
        version: (old.version || 1) + 1 };
      Object.assign(old, fresh, keep, { isDeleted: false, updatedAt: nowISO() });
      fresh.isDeleted = true; // the duplicate built row never becomes visible
    });
    for (const old of existing) if (!used.has(old.id)) {
      old.isDeleted = true; old.version = (old.version || 1) + 1; old.updatedAt = nowISO();
    }
    for (const l of priced) if (l.pr) refreshPrStatus(store, l.pr);
    po.version = (po.version || 1) + 1; po.updatedAt = nowISO();
    store.audit(actor, "p2p.po.update", "p2p_po", po.id, null,
      { status: po.status, versionNo: po.versionNo, totalPaise: po.totalPaise });
    return { po: poView(store, po) };
  });
}
function transitionPO(store, actor, poId, action, data = {}) {
  ensureP2P(store);
  return store.transaction(() => {
    const po = store.p2pPos.find((x) => x.id === poId && !x.isDeleted);
    if (!po) throw new HttpError(404, "Not found");
    assertVersion(po, data);
    const old = po.status;
    let warnings = [];
    if (action === "submit") {
      if (!["DRAFT", "RETURNED", "REVISION_PENDING"].includes(po.status))
        throw new HttpError(409, `Cannot submit PO in ${po.status}`);
      if (!po.number) po.number = allocateNumber(store, po.companyId, "PO", po.date, po.branchId).formatted;
      po.status = "SUBMITTED"; po.submittedBy = actor.id; po.approvalLevel = 0; po.rejectReason = null;
    } else if (action === "approve") {
      wave2.assertApprovalAuthority(store, actor, po, "PO", "approve");
      if (po.status !== "SUBMITTED") throw new HttpError(409, `Cannot approve PO in ${po.status}`);
      warnings = budgetCheck(store, po.companyId, { projectId: po.projectId,
        costCentre: po.costCentre, fy: fyOf(po.date), amountPaise: po.totalPaise,
        excludePoId: po.id }).warnings;
      const chain = approvalChain(store, po.companyId, "PO", po.totalPaise, po.branchId);
      transitionDoc(store, actor, po, action, chain, po.totalPaise);
      if (po.status === "APPROVED") {
        for (const it of poItemsOf(store, po.id)) {
          const item = store.p2pItems.find((x) => x.id === it.itemId);
          if (item) item.lastPoPricePaise = it.netPricePaise;
          if (it.prItemId) {
            const prItem = store.p2pPrItems.find((x) => x.id === it.prItemId);
            const pr = prItem && store.p2pPrs.find((x) => x.id === prItem.prId);
            if (pr) refreshPrStatus(store, pr);
          }
        }
      }
    } else if (action === "reject" || action === "return") {
      wave2.assertApprovalAuthority(store, actor, po, "PO", action);
      if (po.status !== "SUBMITTED") throw new HttpError(409, `Cannot ${action} PO in ${po.status}`);
      if (po.createdBy === actor.id) throw new HttpError(403, "SoD: creator cannot reject/return own PO");
      po.status = action === "reject" ? "REJECTED" : "RETURNED";
      po.rejectReason = str(data.reason, 500) || null;
    } else if (action === "send") {
      if (po.status !== "APPROVED") throw new HttpError(409, `Cannot send PO in ${po.status}`);
      po.status = "SENT";
    } else if (action === "acknowledge") {
      if (po.status !== "SENT") throw new HttpError(409, `Cannot acknowledge PO in ${po.status}`);
      po.status = "ACKNOWLEDGED";
    } else if (action === "short-close") {
      if (!["APPROVED", "SENT", "ACKNOWLEDGED"].includes(po.status))
        throw new HttpError(409, `Cannot short-close PO in ${po.status}`);
      if (!str(data.reason, 500)) throw new HttpError(400, "short-close reason is required (P12)");
      po.status = "SHORT_CLOSED"; po.shortCloseReason = str(data.reason, 500);
      const release = data.releasePrQty === undefined ? true : bool(data.releasePrQty);
      for (const it of poItemsOf(store, po.id)) {
        it.releasePrQty = release; it.status = "SHORT_CLOSED";
        it.closePoQty = fmtQty(Math.max(0, qtyMilli(it.qty)
          - qtyAllowZeroMilli(it.receivedQty)));
        if (it.prItemId) {
          const prItem = store.p2pPrItems.find((x) => x.id === it.prItemId);
          const pr = prItem && store.p2pPrs.find((x) => x.id === prItem.prId);
          if (pr) { if (pr.status === "FULLY_ORDERED") pr.status = "APPROVED"; refreshPrStatus(store, pr); }
        }
      }
    } else if (action === "cancel") {
      if (["SHORT_CLOSED", "CANCELLED"].includes(po.status)) throw new HttpError(409, `Cannot cancel PO in ${po.status}`);
      if (poItemsOf(store, po.id).some((i) => Number(i.receivedQty) > 0 || Number(i.invoicedQty) > 0))
        throw new HttpError(409, "PO has received/invoiced quantity; short-close open part instead");
      po.status = "CANCELLED"; po.rejectReason = str(data.reason, 500) || null;
    for (const it of poItemsOf(store, po.id)) if (it.prItemId) {
        const prItem = store.p2pPrItems.find((x) => x.id === it.prItemId);
        const pr = prItem && store.p2pPrs.find((x) => x.id === prItem.prId);
        if (pr) { if (pr.status === "FULLY_ORDERED") pr.status = "APPROVED"; refreshPrStatus(store, pr); }
      }
    } else throw new HttpError(404, "Unknown PO action");
    po.version = (po.version || 1) + 1; po.updatedAt = nowISO();
    store.audit(actor, "p2p.po." + action, "p2p_po", po.id, { status: old },
      { status: po.status, number: po.number, approvalLevel: po.approvalLevel, warnings });
    return { po: poView(store, po), warnings };
  });
}
function openPoItems(store, companyId, q = {}) {
  ensureP2P(store);
  const rows = [];
  for (const po of store.p2pPos) {
    if (po.companyId !== companyId || po.isDeleted) continue;
    if (!["APPROVED", "SENT", "ACKNOWLEDGED"].includes(po.status)) continue;
    if (q.vendorId && po.vendorId !== q.vendorId) continue;
    if (q.branchId && po.branchId !== q.branchId) continue;
    const grnDate = q.grnDate || q.date || null;
    if (grnDate && po.date > grnDate) continue; // PO date must be <= GRN date
    for (const it of poItemsOf(store, po.id)) {
      const balance = grnBalanceMilli(it); // Approved - Received(net) - Closing
      const isOpen = (it.openFlag || "N") === "Y";
      if (balance < 1 && !isOpen) continue; // balance >= 0.0005 or Open Y
      if (isOpen && it.poOpenTillDate && grnDate && it.poOpenTillDate < grnDate) continue;
      rows.push({ poId: po.id, poNumber: po.number, poDate: po.date, poItemId: it.id, itemNo: it.itemNo,
        vendorId: po.vendorId, branchId: po.branchId, itemId: it.itemId,
        shortText: it.shortText, qty: it.qty, uom: it.uom,
        openQty: fmtQtySigned(balance), grnBalanceQty: fmtQtySigned(balance),
        curPoQty: fmtQtySigned(curPoQtyMilli(it)),
        closePoQty: it.closePoQty || "0", returnQty: fmtQty(returnQtyMilli(store, it.id)),
        openFlag: it.openFlag || "N", poOpenTillDate: it.poOpenTillDate || null,
        activityCode: it.activityCode || null, dueOn: it.dueOn || it.deliveryDate,
        purchaseCategory: it.purchaseCategory || "Material",
        estimatedRatePaise: it.estimatedRatePaise || 0,
        previousRatePaise: it.previousRatePaise || 0,
        balanceQtyAllowed: fmtQtySigned(balanceQtyAllowedMilli(store, it, Math.max(balance, 0))),
        receivedQty: it.receivedQty, invoicedQty: it.invoicedQty,
        netPricePaise: it.netPricePaise, deliveryDate: it.deliveryDate,
        grRequired: it.grRequired, grBasedIv: it.grBasedIv, projectId: it.projectId,
        accountAssignmentCat: it.accountAssignmentCat, taxablePaise: it.taxablePaise,
        overDeliveryTolPercent: it.overDeliveryTolPercent, storageLocation: it.storageLocation });
    }
  }
  return rows;
}
function docFlow(store, companyId, type, id) {
  ensureP2P(store);
  const nodes = [], edges = [];
  const addPr = (pr) => { if (pr && !nodes.some((n) => n.type === "PR" && n.id === pr.id))
    nodes.push({ type: "PR", id: pr.id, number: pr.number || pr.tmpNumber, status: pr.status,
      totalPaise: pr.totalEstimatedPaise }); };
  const addPo = (po) => { if (po && !nodes.some((n) => n.type === "PO" && n.id === po.id))
    nodes.push({ type: "PO", id: po.id, number: po.number || po.tmpNumber, status: po.status,
      totalPaise: po.totalPaise, versionNo: po.versionNo }); };
  if (type === "PR") {
    const pr = store.p2pPrs.find((x) => x.id === id && x.companyId === companyId && !x.isDeleted);
    if (!pr) throw new HttpError(404, "Not found");
    addPr(pr);
    for (const it of prItemsOf(store, pr.id))
      for (const poIt of store.p2pPoItems.filter((x) => x.prItemId === it.id && !x.isDeleted)) {
        const po = store.p2pPos.find((x) => x.id === poIt.poId);
        addPo(po);
        if (po) edges.push({ from: "PR:" + pr.id, to: "PO:" + po.id, qty: poIt.qty, uom: poIt.uom });
      }
  } else if (type === "PO") {
    const po = store.p2pPos.find((x) => x.id === id && x.companyId === companyId && !x.isDeleted);
    if (!po) throw new HttpError(404, "Not found");
    addPo(po);
    ensureP2P(store);
    for (const g of store.p2pGrns.filter((x)=>x.poId===po.id && !x.isDeleted)) {
      nodes.push({type:"GRN",id:g.id,number:g.number||g.tmpNumber,status:g.status,totalPaise:g.totalValuePaise});
      edges.push({from:"PO:"+po.id,to:"GRN:"+g.id}); }
    for (const x of store.p2pSes.filter((y)=>y.poId===po.id && !y.isDeleted)) {
      nodes.push({type:"SES",id:x.id,number:x.number||x.tmpNumber,status:x.status,totalPaise:x.totalValuePaise});
      edges.push({from:"PO:"+po.id,to:"SES:"+x.id}); }
    for (const b of (store.p2pBills||[]).filter((x)=>x.companyId===companyId && !x.isDeleted
        && (store.p2pBillItems||[]).some((bi)=>bi.billId===x.id && poItemsOf(store,po.id).some((pi)=>pi.id===bi.poItemId)))) {
      nodes.push({type:"BILL",id:b.id,number:b.number||b.tmpNumber,status:b.status,totalPaise:b.grossPaise});
      edges.push({from:"PO:"+po.id,to:"BILL:"+b.id}); }
    for (const it of poItemsOf(store, po.id)) if (it.prItemId) {
      const prItem = store.p2pPrItems.find((x) => x.id === it.prItemId);
      const pr = prItem && store.p2pPrs.find((x) => x.id === prItem.prId);
      addPr(pr);
      if (pr) edges.push({ from: "PR:" + pr.id, to: "PO:" + po.id, qty: it.qty, uom: it.uom });
    }
  } else if (type === "BILL") {
    ensureP2P(store);
    const b = store.p2pBills.find((x)=>x.id===id && x.companyId===companyId && !x.isDeleted);
    if (!b) throw new HttpError(404, "Not found");
    nodes.push({type:"BILL",id:b.id,number:b.number||b.tmpNumber,status:b.status,totalPaise:b.grossPaise});
    for (const bi of store.p2pBillItems.filter((x)=>x.billId===b.id && !x.isDeleted)) {
      if (bi.grnItemId) { const gi=store.p2pGrnItems.find((x)=>x.id===bi.grnItemId);
        const g=gi&&store.p2pGrns.find((x)=>x.id===gi.grnId);
        if (g && !nodes.some((n)=>n.id===g.id)) { nodes.push({type:"GRN",id:g.id,number:g.number||g.tmpNumber,status:g.status,totalPaise:g.totalValuePaise});
          edges.push({from:"GRN:"+g.id,to:"BILL:"+b.id,qty:bi.qty,uom:bi.uom}); } }
      if (bi.sesItemId) { const si=store.p2pSesItems.find((x)=>x.id===bi.sesItemId);
        const x=si&&store.p2pSes.find((y)=>y.id===si.sesId);
        if (x && !nodes.some((n)=>n.id===x.id)) { nodes.push({type:"SES",id:x.id,number:x.number||x.tmpNumber,status:x.status,totalPaise:x.totalValuePaise});
          edges.push({from:"SES:"+x.id,to:"BILL:"+b.id,qty:bi.qty,uom:bi.uom}); } }
      if (bi.poItemId) { const pi=store.p2pPoItems.find((x)=>x.id===bi.poItemId);
        const po=pi&&store.p2pPos.find((x)=>x.id===pi.poId); addPo(po);
        if (po) edges.push({from:"PO:"+po.id,to:"BILL:"+b.id,qty:bi.qty,uom:bi.uom}); }
    }
  } else if (type === "NOTE") {
    ensureP2P(store);
    const n = store.p2pNotes.find((x)=>x.id===id && x.companyId===companyId && !x.isDeleted);
    if (!n) throw new HttpError(404, "Not found");
    nodes.push({type:"NOTE",id:n.id,number:n.number||n.tmpNumber,status:n.status,totalPaise:n.totalPaise});
    if (n.originalBillId) { const b=store.p2pBills.find((x)=>x.id===n.originalBillId);
      if (b) { nodes.push({type:"BILL",id:b.id,number:b.number||b.tmpNumber,status:b.status,totalPaise:b.grossPaise});
        edges.push({from:"BILL:"+b.id,to:"NOTE:"+n.id}); } }
  } else if (type === "PAYMENT") {
    ensureP2P(store);
    const pay = store.p2pPayments.find((x)=>x.id===id && x.companyId===companyId && !x.isDeleted);
    if (!pay) throw new HttpError(404, "Not found");
    nodes.push({type:"PAYMENT",id:pay.id,number:pay.number||pay.tmpNumber,status:pay.status,totalPaise:pay.amountPaise});
    for (const a of store.p2pPaymentAllocs.filter((x)=>x.paymentId===pay.id && !x.isDeleted)) {
      if (a.billId) { const b=store.p2pBills.find((x)=>x.id===a.billId);
        if (b && !nodes.some((n)=>n.id===b.id)) { nodes.push({type:"BILL",id:b.id,number:b.number||b.tmpNumber,status:b.status,totalPaise:b.grossPaise});
          edges.push({from:"BILL:"+b.id,to:"PAYMENT:"+pay.id,amountPaise:a.amountPaise}); } }
      if (a.advancePaymentId) { const adv=store.p2pPayments.find((x)=>x.id===a.advancePaymentId);
        if (adv && !nodes.some((n)=>n.id===adv.id)) { nodes.push({type:"PAYMENT",id:adv.id,number:adv.number||adv.tmpNumber,status:adv.status,totalPaise:adv.amountPaise});
          edges.push({from:"PAYMENT:"+adv.id,to:"PAYMENT:"+pay.id,amountPaise:a.amountPaise}); } }
    }
  } else throw new HttpError(404, "Document flow type must be PR, PO, BILL, NOTE or PAYMENT");
  return { nodes, edges };
}

/* ===== P4: GRN / SES-RA / inventory MAP (master spec §6-7.6, §11-12) =====
   GRN linked to open PO items; accepted qty only hits stock/GRNI/GL.
   Posting via central postJournal (source p2p, control ledgers allowed
   for module): Dr Inventory/WIP/Expense  Cr GRNI. SES/RA cumulative
   BOQ qty, MB measurements, FIM basic fields + reconciliation.
   Reversal = linked reversal document + reversal voucher, original
   marked REVERSED, quantities/stock restored at exact original value. */
const qtyMilliAllowZero = (v, field="qty") => {
  if (v === undefined || v === null || v === "") return 0;
  const s = String(v).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(s)) throw new HttpError(400, `${field} must be a quantity (max 3 decimals)`);
  const [a,b=""] = s.split("."); return Number(a)*1000 + Number((b+"000").slice(0,3));
};
function ensureLedger(store, companyId, name, groupName, root, isControl=true) {
  let l = store.ledgers.find((x)=>x.companyId===companyId && x.name===name);
  if (!l) { l = { id: uid(), companyId, name, groupName, root, isControl,
    active:true, openingBalancePaise:0, openingType: root==="Liabilities"?"Cr":"Dr" };
    store.ledgers.push(l); }
  return l;
}
function debitLedgerFor(store, companyId, poItem) {
  const cat = poItem.accountAssignmentCat || "STOCK";
  if (cat === "STOCK" && poItem.glLedgerId) {
    const l = store.ledgers.find((x)=>x.id===poItem.glLedgerId && x.companyId===companyId);
    if (l) return l;
  }
  if (cat==="PROJECT") return ensureLedger(store,companyId,"Inventory / WIP","Current Assets","Assets");
  if (cat==="ASSET") return ensureLedger(store,companyId,"Plant & Machinery","Fixed Assets","Assets",false);
  if (cat==="COST_CENTRE" || cat==="ORDER")
    return ensureLedger(store,companyId,"Purchases","Direct Expenses","Expenses",false);
  return ensureLedger(store,companyId,"Inventory - Stock in Hand","Current Assets","Assets");
}
const grniLedger = (store, companyId) =>
  ensureLedger(store,companyId,"GRNI - Goods Received Not Invoiced","Current Liabilities","Liabilities");
const freightClearingLedger = (store, companyId) =>
  ensureLedger(store,companyId,"Freight Clearing (FR1)","Current Liabilities","Liabilities");
const plannedFreightShare = (poItem, milli) => poItem.isFoc ? 0
  : roundHalfUpDiv((poItem.plannedFreightPaise||0) * milli, qtyMilli(poItem.qty));
const lineValuePaise = (poItem, milli) =>
  poItem.isFoc ? 0 : roundHalfUpDiv((poItem.taxablePaise||0) * milli, qtyMilli(poItem.qty));
function poAndItem(store, companyId, poItemId) {
  const it = store.p2pPoItems.find((x)=>x.id===poItemId && x.companyId===companyId && !x.isDeleted);
  if (!it) throw new HttpError(400, "poItemId unknown for this company");
  const po = store.p2pPos.find((x)=>x.id===it.poId && x.companyId===companyId && !x.isDeleted);
  if (!po) throw new HttpError(404, "Not found");
  if (!["APPROVED","SENT","ACKNOWLEDGED"].includes(po.status))
    throw new HttpError(409, `PO is ${po.status}; GRN/SES needs APPROVED/SENT/ACKNOWLEDGED PO (G01)`);
  return { po, it };
}
function checkOverDelivery(actor, poItem, cumulativeMilli, override, reason) {
  const ordered = qtyMilli(poItem.qty);
  const tol = Number(poItem.overDeliveryTolPercent ?? 5);
  const limit = Math.floor(ordered * (100 + tol) / 100);
  if (cumulativeMilli > limit) {
    if (!override) throw new HttpError(422,
      `Accepted qty exceeds PO qty + ${tol}% over-delivery tolerance (G02)`);
    if (!["Approver","Admin"].includes(actor.role))
      throw new HttpError(403, "Over-delivery override needs Approver/Admin (G02)");
    if (!str(reason,500)) throw new HttpError(400, "Over-delivery override reason is required");
  }
}
function refreshPoItemReceipt(it) {
  const ordered = qtyMilli(it.qty), received = qtyMilliAllowZero(it.receivedQty);
  it.status = received >= ordered ? "FULLY_RECEIVED" : received > 0 ? "PARTIALLY_RECEIVED" : "OPEN";
}
function inventoryMove(store, actor, { companyId, branchId, storageLocation, itemId, itemKey,
    shortText, uom, qtyMilliDelta, valuePaiseDelta, docType, docId, date }) {
  if (!qtyMilliDelta && !valuePaiseDelta) return null;
  const loc = storageLocation || "MAIN";
  let row = store.p2pInventory.find((x)=>x.companyId===companyId && x.branchId===branchId
    && x.storageLocation===loc && x.itemKey===itemKey && !x.isDeleted);
  if (!row) { row = { id: uid(), companyId, branchId, storageLocation: loc, itemId: itemId||null,
    itemKey, shortText, uom: uom||"NOS", qtyOnHand:"0", valuePaise:0, mapPaisePerUnit:0,
    isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pInventory.push(row); }
  const newQty = qtyMilliAllowZero(row.qtyOnHand) + qtyMilliDelta;
  if (newQty < 0) throw new HttpError(422, "Insufficient stock for reversal/return (negative stock blocked)");
  let newValue = (row.valuePaise||0) + valuePaiseDelta;
  if (newQty === 0) newValue = 0;              // residual written off via reversal value
  if (newValue < 0) newValue = 0;
  row.qtyOnHand = fmtQty(newQty); row.valuePaise = newValue;
  row.mapPaisePerUnit = newQty ? roundHalfUpDiv(newValue*1000, newQty) : 0;
  row.version=(row.version||1)+1; row.updatedAt=nowISO();
  store.p2pInventoryLedger.push({ id: uid(), companyId, branchId, storageLocation: loc,
    itemId: itemId||null, itemKey, docType, docId, date,
    qtyDelta: (qtyMilliDelta<0?"-":"") + fmtQty(Math.abs(qtyMilliDelta)),
    valuePaiseDelta, qtyOnHandAfter: row.qtyOnHand, valuePaiseAfter: newValue,
    mapPaisePerUnitAfter: row.mapPaisePerUnit, createdBy: actor.id,
    isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() });
  return row;
}
const grnItemsOf = (store,id)=>store.p2pGrnItems.filter((i)=>i.grnId===id && !i.isDeleted)
  .sort((a,b)=>a.itemNo-b.itemNo);
const sesItemsOf = (store,id)=>store.p2pSesItems.filter((i)=>i.sesId===id && !i.isDeleted)
  .sort((a,b)=>a.itemNo-b.itemNo);
function grnView(store,g){ const po=store.p2pPos.find((x)=>x.id===g.poId);
  return { ...publicDoc(g), poNumber: po && po.number, items: grnItemsOf(store,g.id) }; }
function sesView(store,s){ const po=store.p2pPos.find((x)=>x.id===s.poId);
  return { ...publicDoc(s), poNumber: po && po.number, items: sesItemsOf(store,s.id),
    measurements: store.p2pSesMeasurements.filter((m)=>m.sesId===s.id && !m.isDeleted) }; }
function createGRN(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const dupGrn=checkIdempotent(store.p2pGrns,companyId,data);
    if (dupGrn) return { grn: grnView(store,dupGrn), idempotent:true };
    if (!Array.isArray(data.items) || !data.items.length)
      throw new HttpError(400,"GRN needs at least 1 item");
    const challanNo = str(data.challanNo,100);
    if (!challanNo) throw new HttpError(400,"challanNo is required (G06)");
    const docDate = dateOrNull(data.docDate,"docDate") || nowISO().slice(0,10);
    const postingDate = dateOrNull(data.postingDate,"postingDate") || docDate;
    if (docDate > postingDate) throw new HttpError(400,"docDate cannot be after postingDate (G04)");
    if (postingDate > nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future (G04)");
    const lines = data.items.map((raw,idx)=>{
      const {po,it} = poAndItem(store,companyId,raw.poItemId);
      if (data.vendorId && data.vendorId!==po.vendorId)
        throw new HttpError(400,"GRN vendor does not match PO vendor (G01)");
      if (it.grRequired===false) throw new HttpError(422,"PO item grRequired=false cannot use GRN (G07)");
      const received=qtyMilli(raw.receivedQty,`items[${idx}].receivedQty`);
      const accepted=qtyMilliAllowZero(raw.acceptedQty ?? raw.receivedQty,`items[${idx}].acceptedQty`);
      const rejected=qtyMilliAllowZero(raw.rejectedQty,`items[${idx}].rejectedQty`);
      if (accepted+rejected!==received)
        throw new HttpError(400,"acceptedQty + rejectedQty must equal receivedQty (G03)");
      if (rejected>0 && !str(raw.rejectionReason,500))
        throw new HttpError(400,"rejectionReason required when rejectedQty > 0 (G03)");
      /* Phase 2 GRN controls (balance-allowed checked first for clear error) */
      /* PO date <= GRN date is a selection-list filter (openPoItems);
         backdated GRN entry against an approved PO stays allowed. */
      if ((it.openFlag || "N") === "Y" && it.poOpenTillDate && it.poOpenTillDate < docDate)
        throw new HttpError(422,
          `PO Open Till Date ${it.poOpenTillDate} crossed; GRN cannot be done after till date`);
      const challan = raw.challanQty === undefined || raw.challanQty === null || raw.challanQty === ""
        ? received : qtyAllowZeroMilli(raw.challanQty, `items[${idx}].challanQty`);
      const allowed = balanceQtyAllowedMilli(store, it, challan);
      if (received > allowed) {
        if (!bool(raw.overDeliveryOverrideApproved)) throw new HttpError(422,
          `Received qty ${fmtQty(received)} exceeds Balance Quantity Allowed ${fmtQtySigned(allowed)} (Open ${it.openFlag || "N"}, tolerance applied)`);
        if (!["Approver","Admin"].includes(actor.role))
          throw new HttpError(403, "Over-delivery override needs Approver/Admin (G02)");
        if (!str(raw.overrideReason,500)) throw new HttpError(400, "Over-delivery override reason is required");
      }
      const cumulative = qtyMilliAllowZero(it.receivedQty)+accepted;
      checkOverDelivery(actor,it,cumulative,bool(raw.overDeliveryOverrideApproved),
        raw.overrideReason);
      const item = it.itemId ? store.p2pItems.find((x)=>x.id===it.itemId && x.companyId===companyId) : null;
      const expiryDate = dateOrNull(raw.expiryDate, "expiryDate");
      if (item && item.expiryItem && !expiryDate)
        throw new HttpError(400, "expiryDate is required for expiry item");
      const formType = oneOf(data.formType, ["GRN","QC"], "formType", "GRN");
      if (formType !== "QC" && (raw.qcApprovedQty !== undefined && raw.qcApprovedQty !== null && raw.qcApprovedQty !== ""
          || str(raw.qcRemarks,500) || (raw.deviation !== undefined && raw.deviation !== null && raw.deviation !== "")))
        throw new HttpError(400, "QC fields are read-only unless form type is QC");
      const directIssue = (() => { const f = upper(raw.directIssue,1) || "N";
        if (!["Y","N"].includes(f)) throw new HttpError(400, "directIssue must be Y or N"); return f; })();
      return {raw,po,it,received,accepted,rejected,challan,allowed,expiryDate,formType,directIssue,
        valuePaise: lineValuePaise(it,accepted),
        plannedFreightPaise: plannedFreightShare(it,accepted)};
    });
    const firstPo = lines[0].po;
    if (lines.some((l)=>l.po.id!==firstPo.id))
      throw new HttpError(400,"One GRN = one PO (items from multiple POs not allowed)");
    const warnings=[];
    if (store.p2pGrns.some((g)=>g.companyId===companyId && g.vendorId===firstPo.vendorId
        && g.challanNo===challanNo && g.status!=="REVERSED"))
      warnings.push("Duplicate challan number for this vendor (G06)");
    /* Phase 2 header: vehicle measure + weight */
    const numOrNull = (v, field) => { if (v===undefined||v===null||v==="") return null;
      const n = Number(v); if (!Number.isFinite(n) || n < 0)
        throw new HttpError(400, `${field} must be a non-negative number`); return n; };
    const fmt3 = (n) => n===null ? null : String(Math.round(n*1000)/1000);
    const vehicleMeasureRequired = bool(data.vehicleMeasureRequired);
    const lengthInches = numOrNull(data.lengthInches,"lengthInches");
    const breadthInches = numOrNull(data.breadthInches,"breadthInches");
    const heightInches = numOrNull(data.heightInches,"heightInches");
    if (vehicleMeasureRequired && !heightInches)
      throw new HttpError(400, "heightInches is required when vehicle measure = Yes");
    const volumeBrass = (lengthInches && breadthInches && heightInches)
      ? fmt3((lengthInches/12)*(breadthInches/12)*(heightInches/12)/100) : null;
    const weightRequired = bool(data.weightRequired);
    const inWt1 = numOrNull(data.inWt1 ?? data.inWt,"inWt1");
    const outWt1 = numOrNull(data.outWt1 ?? data.outWt,"outWt1");
    const inWt2 = numOrNull(data.inWt2,"inWt2");
    const outWt2 = numOrNull(data.outWt2,"outWt2");
    const netWt1 = inWt1!==null && outWt1!==null ? inWt1-outWt1 : numOrNull(data.netWt,"netWt");
    const netWt2 = inWt2!==null && outWt2!==null ? inWt2-outWt2 : null;
    const avgWt = netWt1!==null && netWt2!==null ? (netWt1+netWt2)/2 : netWt1;
    const grnWeight = lines.reduce((sum,l)=>sum+l.challan,0)/1000;
    const allowWtDifference = numOrNull(data.allowWtDifference,"allowWtDifference") ?? 0.05;
    const weightDifference = weightRequired && avgWt!==null ? avgWt-grnWeight : null;
    const netWtDifference = weightDifference===null ? null
      : weightDifference > allowWtDifference ? weightDifference-allowWtDifference
      : weightDifference < -allowWtDifference ? weightDifference+allowWtDifference : 0;
    const grn={ id:uid(), companyId, branchId:firstPo.branchId, poId:firstPo.id,
      vendorId:firstPo.vendorId, docType: oneOf(data.docType,["GRN-STD"],"docType","GRN-STD"),
      number:null, tmpNumber:"TMP-GRN-"+uid().slice(0,8).toUpperCase(),
      docDate, postingDate, challanNo,
      challanDate: dateOrNull(data.challanDate,"challanDate")||docDate,
      vehicleNo: upper(data.vehicleNo,20).replace(/\s/g,"")||null,
      transporter: str(data.transporterName ?? data.transporter,200)||null, lrNo: str(data.lrNo,100)||null,
      ewayBillNo: str(data.ewayBillNo,20)||null, gateEntryNo: str(data.gateEntryNo ?? data.gatePassNo,100)||null,
      formType: oneOf(data.formType,["GRN","QC"],"formType","GRN"),
      ewayBillDate: dateOrNull(data.ewayBillDate,"ewayBillDate"),
      gatePassNo: str(data.gatePassNo ?? data.gateEntryNo,100)||null,
      gatePassDateTime: str(data.gatePassDateTime,40)||null,
      transporterName: str(data.transporterName ?? data.transporter,200)||null,
      vehicleMeasureRequired, lengthInches: fmt3(lengthInches),
      breadthInches: fmt3(breadthInches), heightInches: fmt3(heightInches),
      volumeBrass, weightRequired,
      inWt1: fmt3(inWt1), outWt1: fmt3(outWt1), netWt1: fmt3(netWt1),
      inWt2: fmt3(inWt2), outWt2: fmt3(outWt2), netWt2: fmt3(netWt2),
      avgWt: fmt3(avgWt), grnWeight: fmt3(grnWeight),
      weightDifference: fmt3(weightDifference),
      allowWtDifference: fmt3(allowWtDifference),
      netWtDifference: fmt3(netWtDifference),
      headerText: str(data.headerText,500)||null, status:"DRAFT",
      totalValuePaise: lines.reduce((s,l)=>s+l.valuePaise,0), voucherId:null,
      reversalOfId:null, reversedById:null, createdBy:actor.id, postedBy:null,
      idempotencyKey: str(data.idempotencyKey,100)||null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pGrns.push(grn);
    lines.forEach((l,idx)=>store.p2pGrnItems.push({ id:uid(), companyId, grnId:grn.id,
      itemNo:idx+1, poItemId:l.it.id, originalGrnItemId:null, itemId:l.it.itemId||null,
      shortText:l.it.shortText, uom:l.it.uom, poQty:l.it.qty,
      receivedQty:fmtQty(l.received), acceptedQty:fmtQty(l.accepted),
      rejectedQty:fmtQty(l.rejected), rejectionReason:str(l.raw.rejectionReason,500)||null,
      storageLocation:str(l.raw.storageLocation,80)||l.it.storageLocation||"MAIN",
      batchNo:str(l.raw.batchNo,80)||null, serialNo:str(l.raw.serialNo,80)||null,
      stockType: oneOf(l.raw.stockType,["UNRESTRICTED","QUALITY_INSPECTION","BLOCKED"],"stockType","UNRESTRICTED"),
      unitCostPaise: l.accepted?roundHalfUpDiv(l.valuePaise*1000,l.accepted):0,
      valuePaise:l.valuePaise, plannedFreightPaise:l.plannedFreightPaise||0, invoicedQty:"0",
      overDeliveryOverrideApproved: bool(l.raw.overDeliveryOverrideApproved),
      overrideReason: str(l.raw.overrideReason,500)||null,
      challanQty: fmtQty(l.challan),
      secondaryUnit: upper(l.raw.secondaryUnit,10)||null,
      secondaryQty: fmtQty(Math.round(weightRequired && grnWeight > 0 && netWtDifference!==null
        ? l.challan*(1+netWtDifference/grnWeight) : l.challan)),
      balanceQtyAllowed: fmtQtySigned(l.allowed),
      qcApprovedQty: l.formType==="QC" && l.raw.qcApprovedQty!==undefined && l.raw.qcApprovedQty!==null && l.raw.qcApprovedQty!==""
        ? fmtQty(qtyAllowZeroMilli(l.raw.qcApprovedQty,"qcApprovedQty")) : null,
      deviation: l.formType==="QC" ? str(l.raw.deviation,100)||null : null,
      qcRemarks: l.formType==="QC" ? str(l.raw.qcRemarks,500)||null : null,
      binName: str(l.raw.binName,80)||null,
      godownCode: str(l.raw.godownCode,80)||null,
      expiryDate: l.expiryDate,
      testReportNo: str(l.raw.testReportNo,100)||null,
      directIssue: l.directIssue,
      grnStockQty: l.directIssue==="Y" ? "0" : fmtQty(l.accepted),
      remarks:str(l.raw.remarks,500)||null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() }));
    store.audit(actor,"p2p.grn.create","p2p_grn",grn.id,null,
      {tmpNumber:grn.tmpNumber,poId:firstPo.id,totalValuePaise:grn.totalValuePaise,warnings});
    return { grn: grnView(store,grn), warnings };
  });
}
function postGRN(store, actor, grnId, data = {}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const grn=store.p2pGrns.find((x)=>x.id===grnId && !x.isDeleted);
    if (!grn) throw new HttpError(404,"Not found");
    assertVersion(grn, data);
    if (grn.status!=="DRAFT") throw new HttpError(409,`Cannot post GRN in ${grn.status}`);
    const items=grnItemsOf(store,grn.id);
    // re-validate cumulative (another GRN may have posted meanwhile)
    for (const gi of items) { const {it}=poAndItem(store,grn.companyId,gi.poItemId);
      checkOverDelivery(actor,it,qtyMilliAllowZero(it.receivedQty)+qtyMilliAllowZero(gi.acceptedQty),
        gi.overDeliveryOverrideApproved, gi.overrideReason); }
    if (!grn.number) grn.number=allocateNumber(store,grn.companyId,"GRN",grn.postingDate,grn.branchId).formatted;
    // GL: aggregate Dr by ledger, Cr GRNI total
    const drByLedger=new Map();
    for (const gi of items) { if (!gi.valuePaise) continue;
      const it=store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      /* Direct Issue Y: GRN Stock 0, value debited to Material Consumption
         instead of Inventory; GRNI credit unchanged. */
      const led = gi.directIssue==="Y" && (it.accountAssignmentCat||"STOCK")==="STOCK"
        ? ensureLedger(store,grn.companyId,"Material Consumption","Direct Expenses","Expenses",false)
        : debitLedgerFor(store,grn.companyId,it);
      drByLedger.set(led.id,(drByLedger.get(led.id)||0)+gi.valuePaise); }
    let voucher=null;
    if (grn.totalValuePaise>0) {
      const lines=[...drByLedger.entries()].map(([ledgerId,amt])=>
        ({ledgerId,debitPaise:amt,creditPaise:0}));
      /* J.6: inventory includes planned freight; GRNI clears material
         only, planned freight credits FR1 until BILL-FRT arrives. */
      const plannedTotal=items.reduce((sum,gi)=>sum+(gi.plannedFreightPaise||0),0);
      if (grn.totalValuePaise-plannedTotal>0)
        lines.push({ledgerId:grniLedger(store,grn.companyId).id,debitPaise:0,
          creditPaise:grn.totalValuePaise-plannedTotal});
      if (plannedTotal>0)
        lines.push({ledgerId:freightClearingLedger(store,grn.companyId).id,debitPaise:0,
          creditPaise:plannedTotal});
      voucher=postJournal(store,actor,{companyId:grn.companyId,date:grn.postingDate,
        series:"GRN",type:"Goods Receipt",source:"p2p",
        narration:`GRN ${grn.number} challan ${grn.challanNo}`,lines,
        idempotencyKey:"grn:"+grn.id});
      grn.voucherId=voucher.id;
    }
    for (const gi of items) {
      const it=store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      it.receivedQty=fmtQty(qtyMilliAllowZero(it.receivedQty)+qtyMilliAllowZero(gi.acceptedQty));
      refreshPoItemReceipt(it); it.version=(it.version||1)+1; it.updatedAt=nowISO();
      if (qtyMilliAllowZero(gi.acceptedQty)>0 && gi.directIssue!=="Y" && (it.accountAssignmentCat||"STOCK")==="STOCK")
        inventoryMove(store,actor,{companyId:grn.companyId,branchId:grn.branchId,
          storageLocation:gi.storageLocation,itemId:gi.itemId,
          itemKey:gi.itemId||("TXT:"+gi.shortText.toUpperCase()),shortText:gi.shortText,
          uom:gi.uom,qtyMilliDelta:qtyMilliAllowZero(gi.acceptedQty),
          valuePaiseDelta:gi.valuePaise,docType:"GRN",docId:grn.id,date:grn.postingDate});
    }
    grn.status="POSTED"; grn.postedBy=actor.id;
    grn.version=(grn.version||1)+1; grn.updatedAt=nowISO();
    store.audit(actor,"p2p.grn.post","p2p_grn",grn.id,{status:"DRAFT"},
      {status:"POSTED",number:grn.number,totalValuePaise:grn.totalValuePaise,voucherId:grn.voucherId});
    return { grn: grnView(store,grn), voucher };
  });
}
function reverseGRN(store, actor, grnId, data={}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const grn=store.p2pGrns.find((x)=>x.id===grnId && !x.isDeleted);
    if (!grn) throw new HttpError(404,"Not found");
    assertVersion(grn, data);
    if (grn.status!=="POSTED") throw new HttpError(409,`Cannot reverse GRN in ${grn.status}`);
    const items=grnItemsOf(store,grn.id);
    if (items.some((i)=>qtyMilliAllowZero(i.invoicedQty)>0))
      throw new HttpError(409,"GRN already invoiced; use debit note/return instead (G10)");
    const rev={ ...grn, id:uid(), docType:"GRN-REV",
      number:allocateNumber(store,grn.companyId,"GRN",grn.postingDate,grn.branchId).formatted,
      tmpNumber:"TMP-GRN-"+uid().slice(0,8).toUpperCase(), status:"POSTED",
      reversalOfId:grn.id, reversedById:null, voucherId:null,
      headerText:str(data.reason,500)||"Reversal of "+grn.number,
      idempotencyKey:null, requestHash:null, createdBy:actor.id, postedBy:actor.id,
      version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pGrns.push(rev);
    for (const gi of items) store.p2pGrnItems.push({ ...gi, id:uid(), grnId:rev.id,
      originalGrnItemId:gi.id, version:1, createdAt:nowISO(), updatedAt:nowISO() });
    let voucher=null;
    if (grn.voucherId) { voucher=reverseVoucher(store,actor,grn.voucherId,
      dateOrNull(data.date,"date")||grn.postingDate); rev.voucherId=voucher.id; }
    for (const gi of items) {
      const it=store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      it.receivedQty=fmtQty(Math.max(0,qtyMilliAllowZero(it.receivedQty)-qtyMilliAllowZero(gi.acceptedQty)));
      refreshPoItemReceipt(it); it.version=(it.version||1)+1; it.updatedAt=nowISO();
      if (qtyMilliAllowZero(gi.acceptedQty)>0 && gi.directIssue!=="Y" && (it.accountAssignmentCat||"STOCK")==="STOCK")
        inventoryMove(store,actor,{companyId:grn.companyId,branchId:grn.branchId,
          storageLocation:gi.storageLocation,itemId:gi.itemId,
          itemKey:gi.itemId||("TXT:"+gi.shortText.toUpperCase()),shortText:gi.shortText,
          uom:gi.uom,qtyMilliDelta:-qtyMilliAllowZero(gi.acceptedQty),
          valuePaiseDelta:-gi.valuePaise,docType:"GRN-REV",docId:rev.id,date:rev.postingDate});
    }
    grn.status="REVERSED"; grn.reversedById=rev.id;
    grn.version=(grn.version||1)+1; grn.updatedAt=nowISO();
    store.audit(actor,"p2p.grn.reverse","p2p_grn",grn.id,{status:"POSTED"},
      {status:"REVERSED",reversalId:rev.id,number:rev.number});
    return { grn: grnView(store,grn), reversal: grnView(store,rev), voucher };
  });
}
/* Stock issue/consumption at MAP (needed for J.1c issued qty): Dr
   consumption ledger Cr Inventory, stock qty/value out at MAP. */
function issueStock(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const branch=resolveBranch(store,companyId,data.branchId||data.branchCode);
    const itemKey=str(data.itemKey,120)||(data.itemId?String(data.itemId):null);
    if (!itemKey) throw new HttpError(400,"itemId or itemKey is required");
    const loc=str(data.storageLocation,80)||"MAIN";
    const inv=store.p2pInventory.find((x)=>x.companyId===companyId&&x.branchId===branch.id
      &&x.storageLocation===loc&&x.itemKey===itemKey&&!x.isDeleted);
    if (!inv) throw new HttpError(404,"No stock row for item/location");
    const qty=qtyMilli(data.qty,"qty");
    const onHand=qtyMilliAllowZero(inv.qtyOnHand);
    if (qty>onHand) throw new HttpError(422,
      `Issue qty ${fmtQty(qty)} exceeds stock on hand ${inv.qtyOnHand} (T065)`);
    const postingDate=dateOrNull(data.postingDate,"postingDate")||nowISO().slice(0,10);
    if (postingDate>nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future");
    const valuePaise=onHand?roundHalfUpDiv(inv.valuePaise*qty,onHand):0;
    let voucher=null;
    if (valuePaise>0) {
      const consumption=ensureLedger(store,companyId,
        str(data.glLedgerName,120)||"Material Consumption","Direct Expenses","Expenses",false);
      const stockLed=ensureLedger(store,companyId,"Inventory - Stock in Hand",
        "Current Assets","Assets");
      voucher=postJournal(store,actor,{companyId,date:postingDate,series:"GI",
        type:"Goods Issue",source:"p2p",
        narration:`Stock issue ${inv.shortText} qty ${fmtQty(qty)}`,
        lines:[{ledgerId:consumption.id,debitPaise:valuePaise,creditPaise:0},
               {ledgerId:stockLed.id,debitPaise:0,creditPaise:valuePaise}],
        idempotencyKey:data.idempotencyKey?"gi:"+data.idempotencyKey:null});
    }
    inventoryMove(store,actor,{companyId,branchId:branch.id,storageLocation:loc,
      itemId:inv.itemId,itemKey,shortText:inv.shortText,uom:inv.uom,
      qtyMilliDelta:-qty,valuePaiseDelta:-valuePaise,docType:"GI",
      docId:voucher?voucher.id:null,date:postingDate});
    store.audit(actor,"p2p.inventory.issue","p2p_inventory",inv.id,null,
      {qty:fmtQty(qty),valuePaise,voucherId:voucher&&voucher.id});
    return { inventory:inv, issuedQty:fmtQty(qty), valuePaise, voucher };
  });
}
/* ---- SES / RA ---- */
function createSES(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const dupSes=checkIdempotent(store.p2pSes,companyId,data);
    if (dupSes) return { ses: sesView(store,dupSes), idempotent:true };
    if (!Array.isArray(data.items) || !data.items.length)
      throw new HttpError(400,"SES needs at least 1 item");
    const docType=oneOf(data.docType,["SES-STD","SES-RA"],"docType","SES-STD");
    const periodFrom=dateOrNull(data.periodFrom,"periodFrom");
    const periodTo=dateOrNull(data.periodTo,"periodTo");
    if (!periodFrom||!periodTo) throw new HttpError(400,"periodFrom and periodTo are required");
    if (periodTo<periodFrom) throw new HttpError(400,"periodTo cannot be before periodFrom");
    if (docType==="SES-RA" && !str(data.measurementRef,200))
      throw new HttpError(400,"measurementRef (MB) is required for RA bill (S04)");
    const lines=data.items.map((raw,idx)=>{
      const {po,it}=poAndItem(store,companyId,raw.poItemId);
      const thisQty=qtyMilli(raw.thisQty,`items[${idx}].thisQty`);
      const prev=qtyMilliAllowZero(it.receivedQty);
      checkOverDelivery(actor,it,prev+thisQty,bool(raw.overDeliveryOverrideApproved),raw.overrideReason);
      const mb=(raw.measurements||[]).map((mm)=>{
        const nos=Number(mm.nos||1), L=Number(mm.length||0), B=Number(mm.breadth||0), H=Number(mm.height||0);
        if ([nos,L,B,H].some((n)=>Number.isNaN(n)||n<0)) throw new HttpError(400,"MB measurement values invalid");
        const computed = (L||B||H) ? nos*(L||1)*(B||1)*(H||1) : nos;
        return { location:str(mm.location,200)||null, nos:String(nos),
          length:mm.length==null?null:String(mm.length), breadth:mm.breadth==null?null:String(mm.breadth),
          height:mm.height==null?null:String(mm.height),
          computedQty: fmtQty(Math.round(computed*1000)), unit: upper(mm.unit,10)||it.uom,
          measuredBy:str(mm.measuredBy,200)||null, checkedBy:str(mm.checkedBy,200)||null,
          date:dateOrNull(mm.date,"measurement date")||periodTo };
      });
      return {raw,po,it,thisQty,prev,mb,valuePaise:lineValuePaise(it,thisQty),
        plannedFreightPaise:plannedFreightShare(it,thisQty)};
    });
    const firstPo=lines[0].po;
    if (lines.some((l)=>l.po.id!==firstPo.id))
      throw new HttpError(400,"One SES = one PO/work order");
    const raSeq = docType==="SES-RA"
      ? store.p2pSes.filter((s)=>s.poId===firstPo.id && s.docType==="SES-RA" && s.status!=="REVERSED").length+1
      : null;
    const ses={ id:uid(), companyId, branchId:firstPo.branchId, poId:firstPo.id,
      vendorId:firstPo.vendorId, docType, number:null,
      tmpNumber:"TMP-SES-"+uid().slice(0,8).toUpperCase(), raSeq,
      periodFrom, periodTo, docDate:dateOrNull(data.docDate,"docDate")||periodTo,
      postingDate:dateOrNull(data.postingDate,"postingDate")||periodTo,
      measurementRef:str(data.measurementRef,200)||null,
      isFinalBill:bool(data.isFinalBill), status:"DRAFT",
      totalValuePaise:lines.reduce((s,l)=>s+l.valuePaise,0), voucherId:null,
      reversalOfId:null, reversedById:null, createdBy:actor.id,
      submittedBy:null, certifiedBy:null, acceptedBy:null, postedBy:null,
      remarks:str(data.remarks,500)||null,
      idempotencyKey:str(data.idempotencyKey,100)||null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    if (ses.postingDate>nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future");
    store.p2pSes.push(ses);
    lines.forEach((l,idx)=>{
      const item={ id:uid(), companyId, sesId:ses.id, itemNo:idx+1, poItemId:l.it.id,
        itemId:l.it.itemId||null, shortText:l.it.shortText, uom:l.it.uom,
        contractQty:l.it.qty, upToPrevQty:fmtQty(l.prev), thisQty:fmtQty(l.thisQty),
        upToDateQty:fmtQty(l.prev+l.thisQty),
        balanceQty:fmtQty(Math.max(0,qtyMilli(l.it.qty)-l.prev-l.thisQty)),
        ratePaise:l.it.netPricePaise, valuePaise:l.valuePaise,
        plannedFreightPaise:l.plannedFreightPaise||0,
        completionPercent: decimal(l.raw.completionPercent,"completionPercent",{max:100}),
        fimIssuedQty: fmtQty(qtyMilliAllowZero(l.raw.fimIssuedQty)),
        fimReturnedQty: fmtQty(qtyMilliAllowZero(l.raw.fimReturnedQty)),
        fimWastageQty: fmtQty(qtyMilliAllowZero(l.raw.fimWastageQty)),
        fimRecoveryPaise: intPaise(l.raw.fimRecoveryPaise,"fimRecoveryPaise")||0, invoicedQty:"0",
        isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
      store.p2pSesItems.push(item);
      for (const mm of l.mb) store.p2pSesMeasurements.push({ id:uid(), companyId,
        sesId:ses.id, sesItemId:item.id, ...mm,
        isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() });
    });
    store.audit(actor,"p2p.ses.create","p2p_ses",ses.id,null,
      {tmpNumber:ses.tmpNumber,docType,raSeq,totalValuePaise:ses.totalValuePaise});
    return { ses: sesView(store,ses) };
  });
}
function transitionSES(store, actor, sesId, action, data={}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const ses=store.p2pSes.find((x)=>x.id===sesId && !x.isDeleted);
    if (!ses) throw new HttpError(404,"Not found");
    assertVersion(ses, data);
    const old=ses.status; let voucher=null;
    if (action==="submit") {
      if (ses.status!=="DRAFT") throw new HttpError(409,`Cannot submit SES in ${ses.status}`);
      ses.status="SUBMITTED"; ses.submittedBy=actor.id;
    } else if (action==="certify") {
      wave2.assertApprovalAuthority(store, actor, ses, "SES", "certify");
      if (ses.status!=="SUBMITTED") throw new HttpError(409,`Cannot certify SES in ${ses.status}`);
      if (ses.createdBy===actor.id) throw new HttpError(403,"SoD: creator cannot certify own SES (S03)");
      ses.status="CERTIFIED"; ses.certifiedBy=actor.id;
    } else if (action==="accept") {
      wave2.assertApprovalAuthority(store, actor, ses, "SES", "accept");
      if (ses.status!=="CERTIFIED") throw new HttpError(409,`Cannot accept SES in ${ses.status}`);
      if (ses.certifiedBy===actor.id) throw new HttpError(403,"SoD: certifier cannot accept own SES (S03)");
      ses.status="ACCEPTED"; ses.acceptedBy=actor.id;
    } else if (action==="post") {
      if (ses.status!=="ACCEPTED") throw new HttpError(409,`Cannot post SES in ${ses.status}; certify + accept first`);
      const items=sesItemsOf(store,ses.id);
      for (const si of items) { const {it}=poAndItem(store,ses.companyId,si.poItemId);
        checkOverDelivery(actor,it,qtyMilliAllowZero(it.receivedQty)+qtyMilliAllowZero(si.thisQty),false); }
      if (!ses.number) ses.number=allocateNumber(store,ses.companyId,"SES",ses.postingDate,ses.branchId).formatted;
      const drByLedger=new Map();
      for (const si of items) { if (!si.valuePaise) continue;
        const it=store.p2pPoItems.find((x)=>x.id===si.poItemId);
        const led=debitLedgerFor(store,ses.companyId,it);
        drByLedger.set(led.id,(drByLedger.get(led.id)||0)+si.valuePaise); }
      if (ses.totalValuePaise>0) {
        const lines=[...drByLedger.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:amt,creditPaise:0}));
        const plannedTotal=items.reduce((sum,si)=>sum+(si.plannedFreightPaise||0),0);
        if (ses.totalValuePaise-plannedTotal>0)
          lines.push({ledgerId:grniLedger(store,ses.companyId).id,debitPaise:0,
            creditPaise:ses.totalValuePaise-plannedTotal});
        if (plannedTotal>0)
          lines.push({ledgerId:freightClearingLedger(store,ses.companyId).id,debitPaise:0,
            creditPaise:plannedTotal});
        voucher=postJournal(store,actor,{companyId:ses.companyId,date:ses.postingDate,
          series:"SES",type:"Service Entry",source:"p2p",
          narration:`${ses.docType} ${ses.number}${ses.raSeq?" RA-"+ses.raSeq:""}`,lines,
          idempotencyKey:"ses:"+ses.id});
        ses.voucherId=voucher.id;
      }
      for (const si of items) { const it=store.p2pPoItems.find((x)=>x.id===si.poItemId);
        it.receivedQty=fmtQty(qtyMilliAllowZero(it.receivedQty)+qtyMilliAllowZero(si.thisQty));
        refreshPoItemReceipt(it); it.version=(it.version||1)+1; it.updatedAt=nowISO(); }
      ses.status="POSTED"; ses.postedBy=actor.id;
    } else if (action==="reverse") {
      if (ses.status!=="POSTED") throw new HttpError(409,`Cannot reverse SES in ${ses.status}`);
      const items=sesItemsOf(store,ses.id);
      if (items.some((i)=>qtyMilliAllowZero(i.invoicedQty)>0))
        throw new HttpError(409,"SES already invoiced; use debit/credit note instead");
      const rev={ ...ses, id:uid(),
        number:allocateNumber(store,ses.companyId,"SES",ses.postingDate,ses.branchId).formatted,
        tmpNumber:"TMP-SES-"+uid().slice(0,8).toUpperCase(), status:"POSTED",
        reversalOfId:ses.id, reversedById:null, voucherId:null,
        remarks:str(data.reason,500)||"Reversal of "+ses.number, idempotencyKey:null, requestHash:null,
        createdBy:actor.id, postedBy:actor.id, version:1, createdAt:nowISO(), updatedAt:nowISO() };
      store.p2pSes.push(rev);
      for (const si of items) store.p2pSesItems.push({ ...si, id:uid(), sesId:rev.id,
        version:1, createdAt:nowISO(), updatedAt:nowISO() });
      if (ses.voucherId) { voucher=reverseVoucher(store,actor,ses.voucherId,
        dateOrNull(data.date,"date")||ses.postingDate); rev.voucherId=voucher.id; }
      for (const si of items) { const it=store.p2pPoItems.find((x)=>x.id===si.poItemId);
        it.receivedQty=fmtQty(Math.max(0,qtyMilliAllowZero(it.receivedQty)-qtyMilliAllowZero(si.thisQty)));
        refreshPoItemReceipt(it); it.version=(it.version||1)+1; it.updatedAt=nowISO(); }
      ses.status="REVERSED"; ses.reversedById=rev.id;
      ses.version=(ses.version||1)+1; ses.updatedAt=nowISO();
      store.audit(actor,"p2p.ses.reverse","p2p_ses",ses.id,{status:old},
        {status:"REVERSED",reversalId:rev.id,number:rev.number});
      return { ses: sesView(store,ses), reversal: sesView(store,rev), voucher };
    } else throw new HttpError(404,"Unknown SES action");
    ses.version=(ses.version||1)+1; ses.updatedAt=nowISO();
    store.audit(actor,"p2p.ses."+action,"p2p_ses",ses.id,{status:old},
      {status:ses.status,number:ses.number,totalValuePaise:ses.totalValuePaise,voucherId:ses.voucherId});
    return { ses: sesView(store,ses), voucher };
  });
}
function fimReconciliation(store, companyId, poId) {
  ensureP2P(store);
  const po=store.p2pPos.find((x)=>x.id===poId && x.companyId===companyId && !x.isDeleted);
  if (!po) throw new HttpError(404,"Not found");
  const rows=store.p2pSes.filter((s)=>s.poId===poId && s.status==="POSTED")
    .flatMap((s)=>sesItemsOf(store,s.id));
  const sumQ=(k)=>fmtQty(rows.reduce((a,r)=>a+qtyMilliAllowZero(r[k]),0));
  return { poId, poNumber:po.number, sesCount:new Set(rows.map((r)=>r.sesId)).size,
    fimIssuedQty:sumQ("fimIssuedQty"), fimReturnedQty:sumQ("fimReturnedQty"),
    fimWastageQty:sumQ("fimWastageQty"),
    fimRecoveryPaise:rows.reduce((a,r)=>a+(r.fimRecoveryPaise||0),0),
    note:"FIM basic (P4): issued/returned/wastage/recovery from posted SES/RA; GST on FIM recovery VERIFY WITH CA" };
}

/* ===== P5: Vendor Bill / 3-way match (master spec §7.7, §8.2, §9 B01-B16,
   §12 fixtures J.1/J.2, §13 TDS/MSME) =====
   Bill linked to GRN/SES items (or PO item if gr_based_iv=false, or
   BILL-NPO free). Simulate = same computation, no persistence.
   Post: Dr GRNI (PO value) + Dr/Cr Price Difference (variance) +
   Dr Input GST (eligible ITC; blocked 17(5) portion to cost) ;
   Cr Trade Payables (net) + TDS + Retention + SD + Vendor Advance
   recovery + other recoveries (+ GST RCM Payable when RCM).
   Tolerance breach -> POSTED_BLOCKED, release by Approver with reason.
   TDS: section master (effective-dated, editable) retroactive vs
   incremental threshold, LDC split-rate, no-PAN rate, advance base
   already taxed excluded from base (J.2 no double TDS). */
const billItemsOf = (store,id)=>store.p2pBillItems.filter((i)=>i.billId===id && !i.isDeleted)
  .sort((a,b)=>a.itemNo-b.itemNo);
function billView(store,b){ const vendor=store.p2pVendors.find((x)=>x.id===b.vendorId);
  return { ...publicDoc(b), vendorCode:vendor&&vendor.code, vendorName:vendor&&vendor.name,
    items:billItemsOf(store,b.id),
    tdsBreakup:store.p2pBillTdsBreakup.filter((x)=>x.billId===b.id && !x.isDeleted),
    openPaise:["POSTED","RELEASED","PARTIALLY_PAID"].includes(b.status) && !b.paymentHold
      ? Math.max(0,(b.netPayablePaise||0)-(b.paidAmountPaise||0)) : 0 }; }
function toleranceFor(store,companyId,key,branchId){
  ensureP2P(store);
  const rows=store.p2pTolerances.filter((t)=>t.companyId===companyId
    && t.toleranceKey===key && t.active!==false && !t.vendorGroup && !t.itemCategory && !t.role);
  const hit=rows.find((t)=>t.branchId===branchId) || rows.find((t)=>!t.branchId);
  if (hit) return hit;
  const d=DEFAULT_TOLERANCES.find(([k])=>k===key);
  return d ? { toleranceKey:key, percent:d[1], amountPaise:d[2], days:d[3] } : null;
}
const pctOfPaise=(amt,percent)=>percent===null||percent===undefined?0:
  roundHalfUpDiv(amt*Math.round(Number(percent)*10000),1000000);
function upsertTdsSection(store,actor,companyId,data){
  ensureP2P(store);
  return store.transaction(()=>{
    const section=upper(data.section,20);
    if (!section) throw new HttpError(400,"section is required");
    const fields={ section, nature:str(data.nature,100)||null,
      ratePercent:decimal(data.ratePercent,"ratePercent",{max:100}),
      thresholdPaise:intPaise(data.thresholdPaise,"thresholdPaise")||0,
      singleThresholdPaise:intPaise(data.singleThresholdPaise,"singleThresholdPaise"),
      thresholdMode:oneOf(data.thresholdMode,["RETROACTIVE","INCREMENTAL"],"thresholdMode","RETROACTIVE"),
      noPanRatePercent:decimal(data.noPanRatePercent,"noPanRatePercent",{max:100}),
      effectiveFrom:dateOrNull(data.effectiveFrom,"effectiveFrom")||nowISO().slice(0,10),
      effectiveTo:dateOrNull(data.effectiveTo,"effectiveTo"),
      active:data.active===undefined?true:bool(data.active) };
    if (fields.ratePercent===null) throw new HttpError(400,"ratePercent is required (VERIFY WITH CA master)");
    let row=store.p2pTdsSections.find((x)=>x.companyId===companyId && x.section===section
      && x.effectiveFrom===fields.effectiveFrom && !x.isDeleted);
    if (row) Object.assign(row,fields,{version:(row.version||1)+1,updatedAt:nowISO()});
    else { row={id:uid(),companyId,...fields,createdBy:actor.id,isDeleted:false,version:1,
      createdAt:nowISO(),updatedAt:nowISO()}; store.p2pTdsSections.push(row); }
    store.audit(actor,"p2p.tds_section.upsert","p2p_tds_section",row.id,null,fields);
    return row;
  });
}
function tdsSectionFor(store,companyId,section,date){
  ensureP2P(store);
  return store.p2pTdsSections.filter((x)=>x.companyId===companyId && x.section===section
    && x.active!==false && !x.isDeleted && x.effectiveFrom<=date
    && (!x.effectiveTo || x.effectiveTo>=date))
    .sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0]||null;
}
const POSTED_BILL_STATUSES=["POSTED","POSTED_BLOCKED","RELEASED","PARTIALLY_PAID","PAID"];
function computeTds(store,{companyId,vendor,section,data,postingDate,basicPaise,advanceRecoveryPaise,excludeBillId}){
  const applicable = data.tdsApplicable!==undefined ? bool(data.tdsApplicable)
    : vendor.tdsApplicable;
  if (!applicable || !section) return { tdsPaise:0, tdsBasePaise:0, breakup:[], warnings:[] };
  const master=tdsSectionFor(store,companyId,section,postingDate);
  const ratePercent = data.tdsRatePercent!==undefined&&data.tdsRatePercent!==null
    ? decimal(data.tdsRatePercent,"tdsRatePercent",{max:100})
    : master ? String(master.ratePercent) : null;
  if (ratePercent===null)
    throw new HttpError(400,`TDS section ${section} has no rate master; create p2p tds-section (VERIFY WITH CA) or pass tdsRatePercent`);
  const thresholdPaise = data.tdsThresholdPaise!==undefined&&data.tdsThresholdPaise!==null
    ? intPaise(data.tdsThresholdPaise,"tdsThresholdPaise")
    : master ? (master.thresholdPaise||0) : 0;
  const mode = data.tdsThresholdMode || (master&&master.thresholdMode) || "RETROACTIVE";
  if (!["RETROACTIVE","INCREMENTAL"].includes(mode)) throw new HttpError(400,"tdsThresholdMode invalid");
  /* Base excludes advance recovery already taxed at advance stage (J.2). */
  const basePaise = data.tdsBasePaise!==undefined&&data.tdsBasePaise!==null
    ? intPaise(data.tdsBasePaise,"tdsBasePaise")
    : Math.max(0,basicPaise-(advanceRecoveryPaise||0));
  const fy=fyOf(postingDate);
  const prior=store.p2pBills.filter((b)=>b.companyId===companyId && b.vendorId===vendor.id
    && b.tdsSection===section && b.id!==excludeBillId && !b.isDeleted
    && POSTED_BILL_STATUSES.includes(b.status) && fyOf(b.postingDate)===fy);
  const priorBase=prior.reduce((s,b)=>s+(b.tdsBasePaise||0),0);
  const cum=priorBase+basePaise;
  let taxableBase=0;
  if (cum>thresholdPaise) {
    taxableBase = mode==="RETROACTIVE"
      ? (priorBase>thresholdPaise ? basePaise : cum)
      : Math.max(0,cum-thresholdPaise)-Math.max(0,priorBase-thresholdPaise);
  }
  const warnings=[]; const breakup=[];
  if (taxableBase>0) {
    let remaining=taxableBase;
    const ldcRate=vendor.lowerDeductionRatePercent;
    const ldcValid=ldcRate!==null&&ldcRate!==undefined&&vendor.lowerDeductionCertNo
      && (!vendor.lowerDeductionValidFrom||vendor.lowerDeductionValidFrom<=postingDate)
      && (!vendor.lowerDeductionValidTo||vendor.lowerDeductionValidTo>=postingDate);
    if (ldcValid && vendor.lowerDeductionLimitPaise) {
      const consumed=store.p2pBillTdsBreakup.filter((x)=>x.companyId===companyId
        && x.vendorId===vendor.id && x.rateType==="LDC" && !x.isDeleted
        && x.billId!==excludeBillId
        && POSTED_BILL_STATUSES.includes((store.p2pBills.find((b)=>b.id===x.billId)||{}).status))
        .reduce((s,x)=>s+(x.basePaise||0),0);
      const ldcBase=Math.min(remaining,Math.max(0,vendor.lowerDeductionLimitPaise-consumed));
      if (ldcBase>0) { breakup.push({rateType:"LDC",basePaise:ldcBase,
        ratePercent:String(ldcRate),taxPaise:pctOfPaise(ldcBase,ldcRate),
        certNo:vendor.lowerDeductionCertNo}); remaining-=ldcBase; }
    } else if (vendor.lowerDeductionCertNo && !ldcValid)
      warnings.push("Lower-deduction certificate expired/not valid on posting date; normal rate applied (V10)");
    if (remaining>0) {
      const noPan=!vendor.pan;
      const noPanRate=data.tdsNoPanRatePercent!==undefined&&data.tdsNoPanRatePercent!==null
        ? decimal(data.tdsNoPanRatePercent,"tdsNoPanRatePercent",{max:100})
        : master&&master.noPanRatePercent!==null&&master.noPanRatePercent!==undefined
          ? String(master.noPanRatePercent) : null;
      const effRate=noPan&&noPanRate!==null&&Number(noPanRate)>Number(ratePercent)?noPanRate:ratePercent;
      if (noPan) warnings.push(noPanRate===null
        ? "Vendor PAN missing; no-PAN higher rate not in master (VERIFY WITH CA), normal rate applied"
        : "Vendor PAN missing; higher no-PAN rate applied");
      breakup.push({rateType:noPan&&effRate!==ratePercent?"NO_PAN":"NORMAL",
        basePaise:remaining,ratePercent:String(effRate),taxPaise:pctOfPaise(remaining,effRate),
        certNo:null});
    }
  }
  return { tdsPaise:breakup.reduce((s,x)=>s+x.taxPaise,0), tdsBasePaise:basePaise,
    taxableBasePaise:taxableBase, priorBasePaise:priorBase, thresholdPaise,
    thresholdMode:mode, ratePercent:String(ratePercent), breakup, warnings };
}
/* J.1c MAP split: price variance on qty still on hand capitalises to
   inventory (BSX); variance on issued/consumed qty goes to PRD. */
function varianceSplit(store,companyId,branchId,lines){
  let bsx=0;
  for (const l of lines) {
    l.bsxVariancePaise=0;
    if (!l.grnItem||!l.poItem||(l.poItem.accountAssignmentCat||"STOCK")!=="STOCK"
        ||!l.priceVariancePaise) continue;
    const itemKey=l.grnItem.itemId||("TXT:"+String(l.grnItem.shortText).toUpperCase());
    const inv=store.p2pInventory.find((x)=>x.companyId===companyId
      &&x.branchId===branchId&&x.storageLocation===(l.grnItem.storageLocation||"MAIN")
      &&x.itemKey===itemKey&&!x.isDeleted);
    if (!inv) continue;
    const onHand=Math.min(qtyMilliAllowZero(inv.qtyOnHand),l.qtyMilli);
    if (onHand<=0) continue;
    l.bsxVariancePaise=roundHalfUpDiv(l.priceVariancePaise*onHand,l.qtyMilli);
    bsx+=l.bsxVariancePaise;
  }
  return bsx;
}
function computeBill(store,companyId,data,excludeBillId=null){
  ensureP2P(store);
  const vendor=store.p2pVendors.find((x)=>x.id===data.vendorId && x.companyId===companyId && !x.isDeleted);
  if (!vendor) throw new HttpError(400,"vendorId unknown for this company");
  if (vendor.approvalStatus!=="Approved") throw new HttpError(409,"Vendor is not approved");
  if (vendor.status!=="Active"||vendor.postingBlock)
    throw new HttpError(409,"Vendor is blocked for posting (V09)");
  const branch=resolveBranch(store,companyId,data.branchId||data.branchCode);
  const fx=fxRate(data,data.currency||vendor.currency);
  const docType=oneOf(data.docType,["BILL-PO","BILL-NPO","BILL-RCM","BILL-FRT"],"docType","BILL-PO");
  const isFreightBill=docType==="BILL-FRT";
  const isRcm=docType==="BILL-RCM"||bool(data.isRcm);
  const vendorInvoiceNo=str(data.vendorInvoiceNo,100);
  if (!vendorInvoiceNo) throw new HttpError(400,"vendorInvoiceNo is required (B01)");
  const vendorInvoiceDate=dateOrNull(data.vendorInvoiceDate,"vendorInvoiceDate");
  if (!vendorInvoiceDate) throw new HttpError(400,"vendorInvoiceDate is required");
  const postingDate=dateOrNull(data.postingDate,"postingDate")||nowISO().slice(0,10);
  if (vendorInvoiceDate>postingDate) throw new HttpError(400,"vendorInvoiceDate cannot be after postingDate (B02)");
  if (postingDate>nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future (B02)");
  const vendorInvoiceFy=fyOf(vendorInvoiceDate);
  const dup=store.p2pBills.find((b)=>b.companyId===companyId && b.vendorId===vendor.id
    && b.id!==excludeBillId && !b.isDeleted && b.status!=="REVERSED" && b.status!=="CANCELLED"
    && String(b.vendorInvoiceNo).trim().toUpperCase()===vendorInvoiceNo.toUpperCase()
    && b.vendorInvoiceFy===vendorInvoiceFy);
  if (dup) throw new HttpError(409,`Duplicate vendor invoice ${vendorInvoiceNo} in FY ${vendorInvoiceFy} (B01a)`);
  const irn=upper(data.irn,64)||null;
  if (irn && !/^[0-9A-F]{64}$/.test(irn)) throw new HttpError(400,"irn must be 64 hex characters (B07)");
  if (irn && store.p2pBills.some((b)=>b.companyId===companyId && b.irn===irn
      && b.id!==excludeBillId && b.status!=="REVERSED" && !b.isDeleted))
    throw new HttpError(409,"Duplicate IRN (B07)");
  if (!Array.isArray(data.items)||!data.items.length) throw new HttpError(400,"Bill needs at least 1 item");
  const warnings=[], blockReasons=[];
  if (store.p2pBills.some((b)=>b.companyId===companyId && b.vendorId===vendor.id
      && b.id!==excludeBillId && b.status!=="REVERSED" && !b.isDeleted
      && b.vendorInvoiceDate===vendorInvoiceDate
      && String(b.vendorInvoiceNo).trim().toUpperCase()!==vendorInvoiceNo.toUpperCase()))
    warnings.push("Same vendor + invoice date exists with different invoice no; verify duplicate (B01b)");
  const intra=vendor.stateCode&&branch.stateCode&&vendor.stateCode===branch.stateCode
    && !["sez","import"].includes(vendor.gstRegistrationType);
  const noGst=!isRcm&&["composition","unregistered"].includes(vendor.gstRegistrationType);
  if (vendor.gstRegistrationType==="unregistered"&&!isRcm)
    warnings.push("Unregistered vendor: consider RCM bill (B08, VERIFY WITH CA)");
  const priceTol=toleranceFor(store,companyId,"PRICE_VAR",branch.id);
  let acceptanceDate=vendorInvoiceDate;
  const lines=data.items.map((raw,idx)=>{
    let poItem=null,grnItem=null,sesItem=null,item=null,poSharePaise=0,openMilli=null,shortText=str(raw.shortText,200);
    if (raw.grnItemId) {
      grnItem=store.p2pGrnItems.find((x)=>x.id===raw.grnItemId && x.companyId===companyId && !x.isDeleted);
      if (!grnItem) throw new HttpError(400,`items[${idx}].grnItemId unknown for this company`);
      const grn=store.p2pGrns.find((x)=>x.id===grnItem.grnId);
      if (!grn||grn.status!=="POSTED") throw new HttpError(409,"GRN is not POSTED; bill needs posted GRN (B03)");
      if (grn.vendorId!==vendor.id) throw new HttpError(400,"GRN vendor does not match bill vendor");
      acceptanceDate=grn.postingDate>acceptanceDate?grn.postingDate:acceptanceDate;
      poItem=store.p2pPoItems.find((x)=>x.id===grnItem.poItemId);
      openMilli=qtyMilliAllowZero(grnItem.acceptedQty)-qtyMilliAllowZero(grnItem.invoicedQty);
    } else if (raw.sesItemId) {
      sesItem=store.p2pSesItems.find((x)=>x.id===raw.sesItemId && x.companyId===companyId && !x.isDeleted);
      if (!sesItem) throw new HttpError(400,`items[${idx}].sesItemId unknown for this company`);
      const ses=store.p2pSes.find((x)=>x.id===sesItem.sesId);
      if (!ses||ses.status!=="POSTED") throw new HttpError(409,"SES is not POSTED; bill needs posted SES/RA (B03)");
      if (ses.vendorId!==vendor.id) throw new HttpError(400,"SES vendor does not match bill vendor");
      acceptanceDate=ses.postingDate>acceptanceDate?ses.postingDate:acceptanceDate;
      poItem=store.p2pPoItems.find((x)=>x.id===sesItem.poItemId);
      openMilli=qtyMilliAllowZero(sesItem.thisQty)-qtyMilliAllowZero(sesItem.invoicedQty);
    } else if (raw.poItemId) {
      poItem=store.p2pPoItems.find((x)=>x.id===raw.poItemId && x.companyId===companyId && !x.isDeleted);
      if (!poItem) throw new HttpError(400,`items[${idx}].poItemId unknown for this company`);
      const po=store.p2pPos.find((x)=>x.id===poItem.poId);
      if (!po||po.vendorId!==vendor.id) throw new HttpError(400,"PO vendor does not match bill vendor");
      if (poItem.grBasedIv!==false && docType!=="BILL-NPO" && !isFreightBill)
        throw new HttpError(422,"PO item is GR-based IV; bill must reference GRN/SES item (B03)");
      openMilli=isFreightBill?null:qtyMilli(poItem.qty)-qtyMilliAllowZero(poItem.invoicedQty);
    } else if (docType!=="BILL-NPO"&&docType!=="BILL-RCM"&&!isFreightBill)
      throw new HttpError(400,`items[${idx}] needs grnItemId/sesItemId/poItemId reference (B03); use BILL-NPO for no-PO`);
    if (poItem&&poItem.itemId) item=store.p2pItems.find((x)=>x.id===poItem.itemId);
    if (raw.itemId) item=store.p2pItems.find((x)=>x.id===raw.itemId && x.companyId===companyId && !x.isDeleted)
      ||(()=>{throw new HttpError(400,`items[${idx}].itemId unknown`);})();
    shortText=shortText||(poItem&&poItem.shortText)||(item&&item.name);
    if (!shortText) throw new HttpError(400,`items[${idx}].shortText is required`);
    const qtyMilliVal=raw.qty===undefined&&openMilli!==null?openMilli:qtyMilli(raw.qty,`items[${idx}].qty`);
    if (qtyMilliVal<=0) throw new HttpError(422,"Nothing open to invoice on referenced item (B03)");
    if (openMilli!==null&&qtyMilliVal>openMilli)
      throw new HttpError(422,`Invoice qty ${fmtQty(qtyMilliVal)} exceeds open qty ${fmtQty(openMilli)} (B03)`);
    const unitPricePaise=intPaise(raw.unitPricePaise,"unitPricePaise")
      ?? (poItem?(fx.currency!=="INR"
          ? (poItem.foreignNetPricePaise??poItem.netPricePaise) : poItem.netPricePaise):null);
    if (unitPricePaise===null) throw new HttpError(400,`items[${idx}].unitPricePaise is required`);
    const priceUnit=Number(raw.priceUnit||(poItem&&poItem.priceUnit)||1);
    const gstRatePercent=noGst?"0":(decimal(raw.gstRatePercent,"gstRatePercent",{max:100})
      ??(poItem?String(poItem.gstRatePercent):item?String(item.gstRatePercent):null));
    if (gstRatePercent===null) throw new HttpError(400,`items[${idx}].gstRatePercent required`);
    const taxInclusive=bool(raw.taxInclusive??raw.priceIncludesTax);
    /* Foreign minor units -> INR paise at bill rate (J.7). T069
       tax-inclusive: back-calculate taxable value, GST = gross-basic. */
    const grossForeignPaise=roundHalfUpDiv(qtyMilliVal*unitPricePaise,1000*priceUnit);
    let foreignBasicPaise=grossForeignPaise;
    if (taxInclusive&&Number(gstRatePercent)>0) {
      const rateScaled=Math.round(Number(gstRatePercent)*10000);
      foreignBasicPaise=roundHalfUpDiv(grossForeignPaise*1000000,1000000+rateScaled);
    }
    const basicPaise=fxToInrPaise(foreignBasicPaise,fx.rateScaled);
    const gstPaise=taxInclusive
      ? fxToInrPaise(grossForeignPaise,fx.rateScaled)-basicPaise
      : pctOfPaise(basicPaise,gstRatePercent);
    /* PO/GRNI share excludes planned freight (FR1, J.6). */
    let plannedFreightPaise=0;
    if (grnItem) { poSharePaise=roundHalfUpDiv(grnItem.valuePaise*qtyMilliVal,qtyMilliAllowZero(grnItem.acceptedQty));
      plannedFreightPaise=roundHalfUpDiv((grnItem.plannedFreightPaise||0)*qtyMilliVal,qtyMilliAllowZero(grnItem.acceptedQty));
      poSharePaise-=plannedFreightPaise; }
    else if (sesItem) { poSharePaise=roundHalfUpDiv(sesItem.valuePaise*qtyMilliVal,qtyMilliAllowZero(sesItem.thisQty));
      plannedFreightPaise=roundHalfUpDiv((sesItem.plannedFreightPaise||0)*qtyMilliVal,qtyMilliAllowZero(sesItem.thisQty));
      poSharePaise-=plannedFreightPaise; }
    else if (poItem&&!isFreightBill) { poSharePaise=lineValuePaise(poItem,qtyMilliVal);
      plannedFreightPaise=plannedFreightShare(poItem,qtyMilliVal);
      poSharePaise-=plannedFreightPaise; }
    else poSharePaise=0;
    const freightClearingPaise=isFreightBill?basicPaise:0;
    const variancePaise=(grnItem||sesItem||poItem)&&!isFreightBill?basicPaise-poSharePaise:0;
    /* J.7: split variance into price (at PO rate) vs exchange (KDM). */
    let priceVariancePaise=variancePaise, fxVariancePaise=0;
    if (fx.currency!=="INR"&&poItem&&!isFreightBill) {
      const poFx=fxRate({currency:fx.currency,
        exchangeRate:(store.p2pPos.find((x)=>x.id===poItem.poId)||{}).exchangeRate},fx.currency);
      const expectedAtPoRate=fxToInrPaise(foreignBasicPaise,poFx.rateScaled);
      fxVariancePaise=basicPaise-expectedAtPoRate;
      priceVariancePaise=expectedAtPoRate-poSharePaise;
    }
    if ((grnItem||sesItem||poItem)&&!isFreightBill&&priceTol) {
      const byPct=priceTol.percent!==null&&priceTol.percent!==undefined?pctOfPaise(poSharePaise,priceTol.percent):null;
      const byAmt=priceTol.amountPaise!==null&&priceTol.amountPaise!==undefined?priceTol.amountPaise:null;
      const allowed=byPct!==null&&byAmt!==null?Math.min(byPct,byAmt):byPct!==null?byPct:byAmt;
      if (allowed!==null&&Math.abs(priceVariancePaise)>allowed&&!blockReasons.includes("PRICE"))
        blockReasons.push("PRICE");
    }
    const amtTol=toleranceFor(store,companyId,(grnItem||sesItem||poItem)?"ITEM_AMT_REF":"ITEM_AMT_NOREF",branch.id);
    if (amtTol&&amtTol.amountPaise&&basicPaise>amtTol.amountPaise&&!blockReasons.includes("AMOUNT"))
      blockReasons.push("AMOUNT");
    const dateTol=toleranceFor(store,companyId,"DATE_VAR",branch.id);
    if (poItem&&dateTol&&dateTol.days!==null&&dateTol.days!==undefined&&poItem.deliveryDate&&!isFreightBill) {
      const diff=Math.round((Date.parse(vendorInvoiceDate)-Date.parse(poItem.deliveryDate))/86400000);
      if (diff>dateTol.days&&!blockReasons.includes("DATE")) blockReasons.push("DATE");
    }
    const cgstPaise=intra?Math.ceil(gstPaise/2):0, sgstPaise=intra?gstPaise-cgstPaise:0;
    const igstPaise=intra?0:gstPaise;
    const itcEligibility=oneOf(raw.itcEligibility,["eligible","blocked_17_5","partial"],
      "itcEligibility",item?item.itcEligibility:"eligible");
    const itcPercent=itcEligibility==="partial"
      ? (decimal(raw.itcPercent,"itcPercent",{max:100})??(item?String(item.itcPercent):null))
      : itcEligibility==="eligible"?"100":"0";
    if (itcPercent===null) throw new HttpError(400,"itcPercent required for partial ITC");
    const elig=(comp)=>pctOfPaise(comp,itcPercent);
    const eligibleCgstPaise=elig(cgstPaise),eligibleSgstPaise=elig(sgstPaise),eligibleIgstPaise=elig(igstPaise);
    const eligibleGstPaise=eligibleCgstPaise+eligibleSgstPaise+eligibleIgstPaise;
    return { raw,poItem,grnItem,sesItem,item,shortText,qty:fmtQty(qtyMilliVal),qtyMilli:qtyMilliVal,
      uom:upper(raw.uom,10)||(poItem&&poItem.uom)||"NOS",unitPricePaise,priceUnit,basicPaise,
      foreignBasicPaise,taxInclusive,plannedFreightPaise,freightClearingPaise,
      priceVariancePaise,fxVariancePaise,isFreight:isFreightBill,
      poId:poItem?poItem.poId:null,
      poValuePaise:poSharePaise,variancePaise,gstRatePercent,cgstPaise,sgstPaise,igstPaise,gstPaise,
      itcEligibility,itcPercent,eligibleCgstPaise,eligibleSgstPaise,eligibleIgstPaise,
      eligibleGstPaise,blockedGstPaise:gstPaise-eligibleGstPaise,
      hsnSac:str(raw.hsnSac,10)||(poItem&&poItem.hsnSac)||(item&&item.hsnSac)||null,
      accountAssignmentCat:oneOf(raw.accountAssignmentCat,["STOCK","COST_CENTRE","PROJECT","ASSET","ORDER"],
        "accountAssignmentCat",poItem?poItem.accountAssignmentCat:"COST_CENTRE"),
      glLedgerId:str(raw.glLedgerId,80)||(poItem&&poItem.glLedgerId)||(item&&item.defaultGlLedgerId)||null,
      costCentre:str(raw.costCentre,80)||(poItem&&poItem.costCentre)||null,
      projectId:str(raw.projectId,80)||(poItem&&poItem.projectId)||null,
      itemText:str(raw.itemText,1000)||null };
  });
  if (isFreightBill) for (const l of lines) {
    if (!l.poItem) continue;
    const planned=l.poItem.plannedFreightPaise||0;
    const prior=store.p2pBillItems.filter((bi)=>bi.poItemId===l.poItem.id&&!bi.isDeleted
      &&bi.isFreight&&bi.billId!==excludeBillId
      &&["POSTED","POSTED_BLOCKED","RELEASED","PARTIALLY_PAID","PAID"].includes(
        (store.p2pBills.find((b)=>b.id===bi.billId)||{}).status))
      .reduce((sum,bi)=>sum+(bi.freightClearingPaise||0),0);
    if (planned>0&&prior+l.freightClearingPaise>planned)
      throw new HttpError(422,
        `Freight bill exceeds planned freight FR1 balance ${planned-prior} paise (J.6)`);
    if (!planned) warnings.push("Freight bill with no planned freight on PO item; FR1 will go debit-balance");
  }
  const sum=(k)=>lines.reduce((s,l)=>s+(l[k]||0),0);
  const basicPaise=sum("basicPaise"),gstPaise=sum("gstPaise");
  const grossPaise=basicPaise+(isRcm?0:gstPaise);
  const retentionPercent=decimal(data.retentionPercent,"retentionPercent",{max:100});
  const retentionPaise=intPaise(data.retentionPaise,"retentionPaise")
    ??(retentionPercent!==null?pctOfPaise(basicPaise,retentionPercent):0);
  const securityDepositPaise=intPaise(data.securityDepositPaise,"securityDepositPaise")||0;
  let advanceRecoveryPaise=intPaise(data.advanceRecoveryPaise,"advanceRecoveryPaise")||0;
  const isFinalBill=bool(data.isFinalBill)||lines.some((l)=>l.sesItem
    &&(store.p2pSes.find((x)=>x.id===l.sesItem.sesId)||{}).isFinalBill);
  if (isFinalBill) {
    /* T078: final bill recovers 100% of open advance for vendor/PO. */
    const poIds=new Set(lines.map((l)=>l.poId).filter(Boolean));
    const openAdvance=store.p2pPayments.filter((pay)=>pay.companyId===companyId
      &&pay.vendorId===vendor.id&&pay.docType==="PAY-ADV"&&!pay.isDeleted
      &&["POSTED","CLEARED"].includes(pay.status)&&(pay.advanceBalancePaise||0)>0
      &&(!pay.poId||poIds.has(pay.poId)))
      .reduce((sum,pay)=>sum+pay.advanceBalancePaise,0);
    if (openAdvance>0&&advanceRecoveryPaise!==openAdvance) {
      warnings.push(`Final bill: advance recovery set to 100% open advance ${openAdvance} paise (T078)`);
      advanceRecoveryPaise=openAdvance;
    }
  }
  const fimRecoveryPaise=intPaise(data.fimRecoveryPaise,"fimRecoveryPaise")||0;
  const otherRecoveriesPaise=(intPaise(data.otherRecoveriesPaise,"otherRecoveriesPaise")||0)
    +(intPaise(data.penaltyPaise,"penaltyPaise")||0);
  const section=upper(data.tdsSection||vendor.tdsSection||"",20)||null;
  const tds=computeTds(store,{companyId,vendor,section,data,postingDate,basicPaise,
    advanceRecoveryPaise,excludeBillId});
  warnings.push(...tds.warnings);
  const netPayablePaise=grossPaise-retentionPaise-securityDepositPaise-advanceRecoveryPaise
    -fimRecoveryPaise-otherRecoveriesPaise-tds.tdsPaise;
  if (netPayablePaise<0) throw new HttpError(422,"Deductions exceed bill gross; net payable negative");
  const enteredGrossPaise=intPaise(data.enteredGrossPaise,"enteredGrossPaise");
  const smallDiff=toleranceFor(store,companyId,"SMALL_DIFF",branch.id);
  const smallLimit=smallDiff&&smallDiff.amountPaise!==null&&smallDiff.amountPaise!==undefined
    ? smallDiff.amountPaise:100;
  const enteredDiffPaise=enteredGrossPaise===null?0:enteredGrossPaise-grossPaise;
  if (enteredGrossPaise!==null&&Math.abs(enteredDiffPaise)>smallLimit)
    warnings.push(`Entered gross differs from calculated by ${enteredDiffPaise} paise, above SMALL_DIFF ${smallLimit} (B05)`);
  const paymentTermsDays=data.paymentTermsDays===undefined?vendor.paymentTermsDays:Number(data.paymentTermsDays);
  if (!Number.isInteger(paymentTermsDays)||paymentTermsDays<0) throw new HttpError(400,"paymentTermsDays invalid");
  const addDays=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
  let dueDate=addDays(vendorInvoiceDate,paymentTermsDays), msmeDueDate=null;
  if (vendor.msme&&["micro","small"].includes(vendor.msmeType)) {
    const cap=data.hasWrittenAgreement===false?15:45;
    msmeDueDate=addDays(acceptanceDate,cap);
    if (msmeDueDate<dueDate) { warnings.push(`MSME due date capped at ${cap} days from acceptance: ${msmeDueDate} (VERIFY WITH CA)`);
      dueDate=msmeDueDate; }
  }
  const bsxVariancePaise=varianceSplit(store,companyId,branch.id,lines);
  const totals={ basicPaise,poValuePaise:sum("poValuePaise"),variancePaise:sum("variancePaise"),
    priceVariancePaise:sum("priceVariancePaise"),fxVariancePaise:sum("fxVariancePaise"),
    bsxVariancePaise,prdVariancePaise:sum("priceVariancePaise")-bsxVariancePaise,
    freightClearingPaise:sum("freightClearingPaise"),
    plannedFreightPaise:sum("plannedFreightPaise"),
    cgstPaise:sum("cgstPaise"),sgstPaise:sum("sgstPaise"),igstPaise:sum("igstPaise"),gstPaise,
    eligibleGstPaise:sum("eligibleGstPaise"),blockedGstPaise:sum("blockedGstPaise"),
    grossPaise,retentionPaise,securityDepositPaise,advanceRecoveryPaise,fimRecoveryPaise,
    otherRecoveriesPaise,tdsPaise:tds.tdsPaise,netPayablePaise,
    rcmGstPaise:isRcm?gstPaise:0 };
  const journalPreview=[];
  const jp=(glKey,dr,cr)=>{ if(dr||cr) journalPreview.push({glKey,drPaise:dr,crPaise:cr}); };
  jp("WRX (GRNI)",totals.poValuePaise,0);
  jp("FR1 (Freight Clearing)",totals.freightClearingPaise,0);
  if (!lines.some((l)=>l.grnItem||l.sesItem||l.poItem)) jp("Expense/Asset (NPO)",basicPaise,0);
  if (totals.bsxVariancePaise>0) jp("BSX (Inventory MAP)",totals.bsxVariancePaise,0);
  if (totals.bsxVariancePaise<0) jp("BSX (Inventory MAP)",0,-totals.bsxVariancePaise);
  if (totals.prdVariancePaise>0) jp("PRD (Price Difference)",totals.prdVariancePaise,0);
  if (totals.prdVariancePaise<0) jp("PRD (Price Difference)",0,-totals.prdVariancePaise);
  if (totals.fxVariancePaise>0) jp("KDM (Exchange Difference)",totals.fxVariancePaise,0);
  if (totals.fxVariancePaise<0) jp("KDM (Exchange Difference)",0,-totals.fxVariancePaise);
  jp("TXI Input CGST",sum("eligibleCgstPaise"),0); jp("TXI Input SGST",sum("eligibleSgstPaise"),0);
  jp("TXI Input IGST",sum("eligibleIgstPaise"),0);
  jp("Blocked ITC to cost (17(5))",totals.blockedGstPaise,0);
  jp("REC (Trade Payables)",0,netPayablePaise); jp("TDS Payable",0,tds.tdsPaise);
  jp("RET (Retention Payable)",0,retentionPaise); jp("SD (Security Deposit)",0,securityDepositPaise);
  jp("ADV (Vendor Advance recovery)",0,advanceRecoveryPaise);
  jp("FIM/Other recoveries",0,fimRecoveryPaise+otherRecoveriesPaise);
  jp("TXR (GST RCM Payable)",0,totals.rcmGstPaise);
  return { vendor,branch,docType,isRcm,fx,isFinalBill,vendorInvoiceNo,vendorInvoiceDate,vendorInvoiceFy,
    postingDate,irn,lines,totals,tds,blockReasons,warnings,enteredGrossPaise,enteredDiffPaise,
    smallLimit,paymentTermsDays,dueDate,msmeDueDate,acceptanceDate,retentionPercent,
    placeOfSupplyStateCode:branch.stateCode||null,
    posRuleUsed:noGst?"vendor composition/unregistered: no GST charged"
      :["sez","import"].includes(vendor.gstRegistrationType)?"SEZ/import: IGST"
      :intra?"vendor state = ship-to branch state: CGST+SGST":"vendor state != ship-to branch state: IGST",
    journalPreview };
}
function simulateBill(store,companyId,data,excludeBillId=null){
  const c=computeBill(store,companyId,data,excludeBillId);
  return { willBlock:c.blockReasons.length>0,blockReasons:c.blockReasons,warnings:c.warnings,
    totals:c.totals,tdsBreakup:c.tds.breakup,tdsBasePaise:c.tds.tdsBasePaise,
    dueDate:c.dueDate,msmeDueDate:c.msmeDueDate,posRuleUsed:c.posRuleUsed,
    enteredDiffPaise:c.enteredDiffPaise,journalPreview:c.journalPreview,
    items:c.lines.map((l)=>({shortText:l.shortText,qty:l.qty,uom:l.uom,basicPaise:l.basicPaise,
      poValuePaise:l.poValuePaise,variancePaise:l.variancePaise,gstPaise:l.gstPaise,
      eligibleGstPaise:l.eligibleGstPaise,blockedGstPaise:l.blockedGstPaise})) };
}
function billFieldsFromComputed(c,data){
  return { docType:c.docType,isRcm:c.isRcm,vendorInvoiceNo:c.vendorInvoiceNo,
    vendorInvoiceDate:c.vendorInvoiceDate,vendorInvoiceFy:c.vendorInvoiceFy,
    postingDate:c.postingDate,irn:c.irn,irnDate:dateOrNull(data.irnDate,"irnDate"),
    currency:c.fx.currency,exchangeRate:c.fx.exchangeRate,isFinalBill:c.isFinalBill,
    paymentTermsDays:c.paymentTermsDays,
    dueDate:c.dueDate,msmeDueDate:c.msmeDueDate,
    placeOfSupplyStateCode:c.placeOfSupplyStateCode,posRuleUsed:c.posRuleUsed,
    enteredGrossPaise:c.enteredGrossPaise,...c.totals,
    retentionPercent:c.retentionPercent,tdsSection:upper(data.tdsSection||c.vendor.tdsSection||"",20)||null,
    tdsBasePaise:c.tds.tdsBasePaise,blockReasons:c.blockReasons,warnings:c.warnings,
    headerText:str(data.headerText,500)||null };
}
function storeBillLines(store,companyId,bill,c){
  store.p2pBillItems.forEach((i)=>{ if(i.billId===bill.id) i.isDeleted=true; });
  c.lines.forEach((l,idx)=>store.p2pBillItems.push({ id:uid(),companyId,billId:bill.id,
    itemNo:idx+1,poItemId:l.poItem?l.poItem.id:null,
    grnItemId:l.grnItem?l.grnItem.id:null,sesItemId:l.sesItem?l.sesItem.id:null,
    itemId:l.item?l.item.id:(l.poItem&&l.poItem.itemId)||null,shortText:l.shortText,
    qty:l.qty,uom:l.uom,unitPricePaise:l.unitPricePaise,priceUnit:l.priceUnit,
    basicPaise:l.basicPaise,foreignBasicPaise:l.foreignBasicPaise,taxInclusive:!!l.taxInclusive,
    plannedFreightPaise:l.plannedFreightPaise||0,freightClearingPaise:l.freightClearingPaise||0,
    priceVariancePaise:l.priceVariancePaise||0,fxVariancePaise:l.fxVariancePaise||0,
    bsxVariancePaise:l.bsxVariancePaise||0,isFreight:!!l.isFreight,
    poValuePaise:l.poValuePaise,variancePaise:l.variancePaise,
    gstRatePercent:l.gstRatePercent,cgstPaise:l.cgstPaise,sgstPaise:l.sgstPaise,
    igstPaise:l.igstPaise,gstPaise:l.gstPaise,itcEligibility:l.itcEligibility,
    itcPercent:l.itcPercent,eligibleGstPaise:l.eligibleGstPaise,
    blockedGstPaise:l.blockedGstPaise,hsnSac:l.hsnSac,
    accountAssignmentCat:l.accountAssignmentCat,glLedgerId:l.glLedgerId,
    costCentre:l.costCentre,projectId:l.projectId,itemText:l.itemText,
    isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO() }));
  store.p2pBillTdsBreakup.forEach((x)=>{ if(x.billId===bill.id) x.isDeleted=true; });
  c.tds.breakup.forEach((x)=>store.p2pBillTdsBreakup.push({ id:uid(),companyId,
    billId:bill.id,vendorId:bill.vendorId,section:bill.tdsSection,...x,
    isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO() }));
}
function createBill(store,actor,companyId,data){
  ensureP2P(store);
  return store.transaction(()=>{
    const dupBill=checkIdempotent(store.p2pBills,companyId,data);
    if (dupBill) return { bill:billView(store,dupBill), idempotent:true };
    const c=computeBill(store,companyId,data);
    const bill={ id:uid(),companyId,branchId:c.branch.id,vendorId:c.vendor.id,
      number:null,tmpNumber:"TMP-BILL-"+uid().slice(0,8).toUpperCase(),
      ...billFieldsFromComputed(c,data),status:"DRAFT",paymentHold:bool(data.paymentHold),
      paidAmountPaise:0,voucherId:null,reversalOfId:null,reversedById:null,
      createdBy:actor.id,postedBy:null,releasedBy:null,releaseReason:null,
      input:data,idempotencyKey:str(data.idempotencyKey,100)||null,requestHash:data.idempotencyKey?requestHash(data):null,
      isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO() };
    store.p2pBills.push(bill); storeBillLines(store,companyId,bill,c);
    store.audit(actor,"p2p.bill.create","p2p_bill",bill.id,null,
      {tmpNumber:bill.tmpNumber,vendorInvoiceNo:bill.vendorInvoiceNo,grossPaise:bill.grossPaise,
       netPayablePaise:bill.netPayablePaise,blockReasons:bill.blockReasons,warnings:bill.warnings});
    return { bill:billView(store,bill),warnings:c.warnings,willBlock:c.blockReasons.length>0 };
  });
}
function refreshPoItemInvoiced(it){
  const ordered=qtyMilli(it.qty),received=qtyMilliAllowZero(it.receivedQty),
    invoiced=qtyMilliAllowZero(it.invoicedQty);
  it.status=invoiced>=ordered?"FULLY_INVOICED":invoiced>0?"PARTIALLY_INVOICED"
    :received>=ordered?"FULLY_RECEIVED":received>0?"PARTIALLY_RECEIVED":"OPEN";
}
function postBill(store,actor,billId,opts={}){
  ensureP2P(store);
  return store.transaction(()=>{
    const bill=store.p2pBills.find((x)=>x.id===billId && !x.isDeleted);
    if (!bill) throw new HttpError(404,"Not found");
    assertVersion(bill, opts);
    if (bill.status!=="DRAFT") throw new HttpError(409,`Cannot post bill in ${bill.status}`);
    const data=bill.input||{};
    const c=computeBill(store,bill.companyId,{...data,vendorId:bill.vendorId,
      branchId:bill.branchId},bill.id);
    if (c.enteredGrossPaise!==null&&Math.abs(c.enteredDiffPaise)>c.smallLimit)
      throw new HttpError(422,`Entered gross differs by ${c.enteredDiffPaise} paise, above SMALL_DIFF ${c.smallLimit} (B05)`);
    Object.assign(bill,billFieldsFromComputed(c,data));
    storeBillLines(store,bill.companyId,bill,c);
    if (!bill.number) bill.number=allocateNumber(store,bill.companyId,"BILL",bill.postingDate,bill.branchId).formatted;
    const cid=bill.companyId,t=c.totals;
    const led=(name,group,root,control=true)=>ensureLedger(store,cid,name,group,root,control);
    const dr=new Map(),cr=new Map();
    const add=(map,ledger,amt)=>{ if(amt) map.set(ledger.id,(map.get(ledger.id)||0)+amt); };
    if (t.poValuePaise) add(dr,grniLedger(store,cid),t.poValuePaise);
    if (!c.lines.some((l)=>l.grnItem||l.sesItem||l.poItem))
      for (const l of c.lines) add(dr,l.glLedgerId
        ? store.ledgers.find((x)=>x.id===l.glLedgerId&&x.companyId===cid)
          || led("Purchases","Direct Expenses","Expenses",false)
        : debitLedgerFor(store,cid,{accountAssignmentCat:l.accountAssignmentCat,glLedgerId:l.glLedgerId}),
        l.basicPaise);
    const prd=led("Purchase Price Variance","Indirect Expenses","Expenses",false);
    if (t.freightClearingPaise) add(dr,freightClearingLedger(store,cid),t.freightClearingPaise);
    /* J.1c BSX/PRD split; J.7 KDM exchange difference. */
    for (const l of c.lines) if (l.bsxVariancePaise) {
      const invLed=debitLedgerFor(store,cid,l.poItem);
      if (l.bsxVariancePaise>0) add(dr,invLed,l.bsxVariancePaise);
      else add(cr,invLed,-l.bsxVariancePaise);
    }
    if (t.prdVariancePaise>0) add(dr,prd,t.prdVariancePaise);
    if (t.prdVariancePaise<0) add(cr,prd,-t.prdVariancePaise);
    const kdm=led("Exchange Gain/Loss (KDM)","Indirect Expenses","Expenses",false);
    if (t.fxVariancePaise>0) add(dr,kdm,t.fxVariancePaise);
    if (t.fxVariancePaise<0) add(cr,kdm,-t.fxVariancePaise);
    add(dr,led("Input CGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleCgstPaise,0));
    add(dr,led("Input SGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleSgstPaise,0));
    add(dr,led("Input IGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleIgstPaise,0));
    add(dr,prd,t.blockedGstPaise);
    const recLedger=c.vendor.reconciliationLedgerId
      ? store.ledgers.find((x)=>x.id===c.vendor.reconciliationLedgerId&&x.companyId===cid) : null;
    add(cr,recLedger||led("Trade Payables","Sundry Creditors","Liabilities"),t.netPayablePaise);
    add(cr,led("TDS Payable","Duties & Taxes","Liabilities"),t.tdsPaise);
    add(cr,led("Retention Payable","Current Liabilities","Liabilities"),t.retentionPaise);
    add(cr,led("Security Deposit Payable","Current Liabilities","Liabilities"),t.securityDepositPaise);
    add(cr,led("Vendor Advance","Loans & Advances","Assets"),t.advanceRecoveryPaise);
    add(cr,led("Other Recoveries Payable","Current Liabilities","Liabilities"),
      t.fimRecoveryPaise+t.otherRecoveriesPaise);
    add(cr,led("GST RCM Payable","Duties & Taxes","Liabilities"),t.rcmGstPaise);
    const lines=[...dr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:amt,creditPaise:0}))
      .concat([...cr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:0,creditPaise:amt})));
    const voucher=postJournal(store,actor,{companyId:cid,date:bill.postingDate,series:"PB",
      type:"Vendor Bill",source:"p2p",
      narration:`Bill ${bill.number} vendor inv ${bill.vendorInvoiceNo}`,lines,
      idempotencyKey:"bill:"+bill.id});
    bill.voucherId=voucher.id;
    for (const l of c.lines) {
      if (l.isFreight) continue;   // freight bill does not consume material qty
      if (l.grnItem) { l.grnItem.invoicedQty=fmtQty(qtyMilliAllowZero(l.grnItem.invoicedQty)+l.qtyMilli);
        l.grnItem.version=(l.grnItem.version||1)+1; l.grnItem.updatedAt=nowISO(); }
      if (l.sesItem) { l.sesItem.invoicedQty=fmtQty(qtyMilliAllowZero(l.sesItem.invoicedQty)+l.qtyMilli);
        l.sesItem.version=(l.sesItem.version||1)+1; l.sesItem.updatedAt=nowISO(); }
      if (l.poItem) { l.poItem.invoicedQty=fmtQty(qtyMilliAllowZero(l.poItem.invoicedQty)+l.qtyMilli);
        refreshPoItemInvoiced(l.poItem); l.poItem.version=(l.poItem.version||1)+1;
        l.poItem.updatedAt=nowISO(); }
    }
    /* BSX inventory value adjustment (qty unchanged, MAP revalues). */
    for (const l of c.lines) if (l.bsxVariancePaise&&l.grnItem)
      inventoryMove(store,actor,{companyId:cid,branchId:bill.branchId,
        storageLocation:l.grnItem.storageLocation,itemId:l.grnItem.itemId,
        itemKey:l.grnItem.itemId||("TXT:"+String(l.grnItem.shortText).toUpperCase()),
        shortText:l.grnItem.shortText,uom:l.grnItem.uom,qtyMilliDelta:0,
        valuePaiseDelta:l.bsxVariancePaise,docType:"BILL-VAR",docId:bill.id,
        date:bill.postingDate});
    /* Advance recovery consumes open advance balances (FIFO); reversal
       restores from bill.advanceAllocations. */
    bill.advanceAllocations=[];
    if (t.advanceRecoveryPaise>0) {
      let remaining=t.advanceRecoveryPaise;
      const poIds=new Set(c.lines.map((l)=>l.poId).filter(Boolean));
      const openAdvances=store.p2pPayments.filter((pay)=>pay.companyId===cid
        &&pay.vendorId===bill.vendorId&&pay.docType==="PAY-ADV"&&!pay.isDeleted
        &&["POSTED","CLEARED"].includes(pay.status)&&(pay.advanceBalancePaise||0)>0
        &&(!pay.poId||poIds.has(pay.poId)))
        .sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
      if (data.advancePaymentId) openAdvances.sort((a,b)=>
        (b.id===data.advancePaymentId)-(a.id===data.advancePaymentId));
      for (const adv of openAdvances) {
        if (remaining<=0) break;
        const take=Math.min(remaining,adv.advanceBalancePaise);
        adv.advanceBalancePaise-=take; adv.version=(adv.version||1)+1; adv.updatedAt=nowISO();
        bill.advanceAllocations.push({advancePaymentId:adv.id,amountPaise:take});
        remaining-=take;
      }
      if (remaining>0) c.warnings.push(
        `Advance recovery ${remaining} paise has no open advance balance (unlinked)`);
    }
    if (t.retentionPaise) store.p2pRetentionLedger.push({ id:uid(),companyId:cid,
      billId:bill.id,vendorId:bill.vendorId,docType:"RETENTION",amountPaise:t.retentionPaise,
      balancePaise:t.retentionPaise,status:"HELD",date:bill.postingDate,
      isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO() });
    bill.status=c.blockReasons.length?"POSTED_BLOCKED":"POSTED";
    bill.postedBy=actor.id; bill.version=(bill.version||1)+1; bill.updatedAt=nowISO();
    store.audit(actor,"p2p.bill.post","p2p_bill",bill.id,{status:"DRAFT"},
      {status:bill.status,number:bill.number,grossPaise:bill.grossPaise,
       netPayablePaise:bill.netPayablePaise,tdsPaise:bill.tdsPaise,
       blockReasons:bill.blockReasons,voucherId:bill.voucherId});
    return { bill:billView(store,bill),voucher,warnings:c.warnings };
  });
}
function transitionBill(store,actor,billId,action,data={}){
  ensureP2P(store);
  return store.transaction(()=>{
    const bill=store.p2pBills.find((x)=>x.id===billId && !x.isDeleted);
    if (!bill) throw new HttpError(404,"Not found");
    assertVersion(bill, data);
    const old=bill.status; let voucher=null;
    if (action==="release") {
      wave2.assertApprovalAuthority(store, actor, bill, "BILL", "release", ["Approver","Admin"]);
      if (bill.status!=="POSTED_BLOCKED") throw new HttpError(409,`Cannot release bill in ${bill.status}`);
      if (bill.postedBy===actor.id) throw new HttpError(403,"SoD: poster cannot release own blocked bill (B12)");
      if (!str(data.reason,500)) throw new HttpError(400,"release reason is required");
      bill.status="RELEASED"; bill.releasedBy=actor.id; bill.releaseReason=str(data.reason,500);
    } else if (action==="hold"||action==="unhold") {
      if (!POSTED_BILL_STATUSES.includes(bill.status)) throw new HttpError(409,`Cannot ${action} bill in ${bill.status}`);
      bill.paymentHold=action==="hold";
    } else if (action==="reverse") {
      if (!["POSTED","POSTED_BLOCKED","RELEASED"].includes(bill.status))
        throw new HttpError(409,`Cannot reverse bill in ${bill.status}`);
      if ((bill.paidAmountPaise||0)>0) throw new HttpError(409,"Bill has payments; use credit/debit note (P6)");
      wave2.assertApprovalAuthority(store, actor, bill, "BILL", "reverse", ["Approver","Admin"]);
      for (const bi of billItemsOf(store,bill.id)) {
        if (bi.isFreight) continue;
        const q=qtyMilliAllowZero(bi.qty);
        const gi=bi.grnItemId&&store.p2pGrnItems.find((x)=>x.id===bi.grnItemId);
        if (gi) gi.invoicedQty=fmtQty(Math.max(0,qtyMilliAllowZero(gi.invoicedQty)-q));
        const si=bi.sesItemId&&store.p2pSesItems.find((x)=>x.id===bi.sesItemId);
        if (si) si.invoicedQty=fmtQty(Math.max(0,qtyMilliAllowZero(si.invoicedQty)-q));
        const pi=bi.poItemId&&store.p2pPoItems.find((x)=>x.id===bi.poItemId);
        if (pi) { pi.invoicedQty=fmtQty(Math.max(0,qtyMilliAllowZero(pi.invoicedQty)-q));
          refreshPoItemInvoiced(pi); }
      }
      if (bill.voucherId) voucher=reverseVoucher(store,actor,bill.voucherId,
        dateOrNull(data.date,"date")||bill.postingDate);
      if (bill.retentionPaise) store.p2pRetentionLedger.push({ id:uid(),companyId:bill.companyId,
        billId:bill.id,vendorId:bill.vendorId,docType:"RETENTION_REVERSAL",
        amountPaise:-bill.retentionPaise,balancePaise:0,status:"REVERSED",
        date:bill.postingDate,isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO() });
      for (const alloc of bill.advanceAllocations||[]) {
        const adv=store.p2pPayments.find((x)=>x.id===alloc.advancePaymentId);
        if (adv) { adv.advanceBalancePaise=(adv.advanceBalancePaise||0)+alloc.amountPaise;
          adv.version=(adv.version||1)+1; adv.updatedAt=nowISO(); }
      }
      bill.status="REVERSED"; bill.reversedById=voucher?voucher.id:null;
    } else throw new HttpError(404,"Unknown bill action");
    bill.version=(bill.version||1)+1; bill.updatedAt=nowISO();
    store.audit(actor,"p2p.bill."+action,"p2p_bill",bill.id,{status:old},
      {status:bill.status,paymentHold:bill.paymentHold,reason:str(data.reason,500)||null});
    return { bill:billView(store,bill),voucher };
  });
}
function openBillableItems(store,companyId,q={}){
  ensureP2P(store); const rows=[];
  for (const g of store.p2pGrns) {
    if (g.companyId!==companyId||g.isDeleted||g.status!=="POSTED") continue;
    if (q.vendorId&&g.vendorId!==q.vendorId) continue;
    for (const gi of grnItemsOf(store,g.id)) {
      const open=qtyMilliAllowZero(gi.acceptedQty)-qtyMilliAllowZero(gi.invoicedQty);
      if (open<=0) continue;
      const pi=store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      rows.push({source:"GRN",grnId:g.id,grnNumber:g.number,grnItemId:gi.id,
        poItemId:gi.poItemId,vendorId:g.vendorId,branchId:g.branchId,shortText:gi.shortText,
        openQty:fmtQty(open),uom:gi.uom,unitPricePaise:pi?pi.netPricePaise:gi.unitCostPaise,
        gstRatePercent:pi?pi.gstRatePercent:null});
    }
  }
  for (const s of store.p2pSes) {
    if (s.companyId!==companyId||s.isDeleted||s.status!=="POSTED") continue;
    if (q.vendorId&&s.vendorId!==q.vendorId) continue;
    for (const si of sesItemsOf(store,s.id)) {
      const open=qtyMilliAllowZero(si.thisQty)-qtyMilliAllowZero(si.invoicedQty);
      if (open<=0) continue;
      const pi=store.p2pPoItems.find((x)=>x.id===si.poItemId);
      rows.push({source:"SES",sesId:s.id,sesNumber:s.number,raSeq:s.raSeq,sesItemId:si.id,
        poItemId:si.poItemId,vendorId:s.vendorId,branchId:s.branchId,shortText:si.shortText,
        openQty:fmtQty(open),uom:si.uom,unitPricePaise:si.ratePaise,
        gstRatePercent:pi?pi.gstRatePercent:null});
    }
  }
  return rows;
}

/* ===== P6: Returns, DN/CN/SUB notes, Advances, Payments, Retention =====
   Return to vendor pre-bill (GRN-RET 122): Dr GRNI Cr Inventory/WIP/Exp,
   stock out, PO received qty restored. Post-bill DN-RET nets the same
   via Dr Trade Payables Cr Inventory + Price Variance + Input GST rev.
   DN/CN/SUB-CR reduce payable; SUB-DR increases it (value only,
   affectsQty=false). Payments 3-step Maker->Checker->Approver SoD,
   bill-wise allocation, advance with TDS at payment stage,
   PAY-ADV-ADJ 0-cash clearing Dr REC Cr Vendor Advance (J.4).
   Retention partial release Dr Retention Payable Cr Bank/REC. */
const NOTE_TYPES = ["DN-QTY","DN-PRICE","DN-RET","CN-PRICE","SUB-DR","SUB-CR"];
const PAY_TYPES = ["PAY-ADV","PAY-BILL","PAY-ONACC","PAY-ADV-ADJ"];
function p6Vendor(store, companyId, vendorId) {
  const vendor = store.p2pVendors.find((x)=>x.id===vendorId && x.companyId===companyId && !x.isDeleted);
  if (!vendor) throw new HttpError(400,"vendorId unknown for this company");
  if (vendor.approvalStatus!=="Approved") throw new HttpError(409,"Vendor is not approved");
  return vendor;
}
function recLedgerFor(store, companyId, vendor) {
  const l = vendor.reconciliationLedgerId
    ? store.ledgers.find((x)=>x.id===vendor.reconciliationLedgerId && x.companyId===companyId) : null;
  return l || ensureLedger(store,companyId,"Trade Payables","Sundry Creditors","Liabilities");
}
function bankLedgerFor(store, companyId, data) {
  const ref = str(data.bankLedgerId || data.bankLedgerName, 120);
  if (!ref) throw new HttpError(400,"bankLedgerId (or bankLedgerName) is required for cash payment (Y03)");
  const byId = store.ledgers.find((x)=>x.id===ref && x.companyId===companyId);
  if (byId) return byId;
  return ensureLedger(store,companyId,ref,"Bank Accounts","Assets",false);
}
const billOpenPaise = (b) => Math.max(0,(b.netPayablePaise||0)-(b.paidAmountPaise||0));
function refreshBillPaidStatus(bill) {
  if (!["POSTED","RELEASED","PARTIALLY_PAID","PAID"].includes(bill.status)) return;
  const paid = bill.paidAmountPaise||0;
  bill.status = paid<=0 ? (bill.status==="PAID"||bill.status==="PARTIALLY_PAID" ? "POSTED" : bill.status)
    : paid >= (bill.netPayablePaise||0) ? "PAID" : "PARTIALLY_PAID";
}
/* ---- Return to vendor (pre-bill, GRN-RET) ---- */
function createReturn(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const dupReturn=checkIdempotent(store.p2pGrns,companyId,data);
    if (dupReturn) return { grn: grnView(store,dupReturn), idempotent:true };
    if (!Array.isArray(data.items) || !data.items.length)
      throw new HttpError(400,"Return needs at least 1 item");
    const docDate = dateOrNull(data.docDate,"docDate") || nowISO().slice(0,10);
    const postingDate = dateOrNull(data.postingDate,"postingDate") || docDate;
    if (docDate > postingDate) throw new HttpError(400,"docDate cannot be after postingDate");
    if (postingDate > nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future");
    if (!str(data.reason,500)) throw new HttpError(400,"return reason is required (N02)");
    const lines = data.items.map((raw,idx)=>{
      const gi = store.p2pGrnItems.find((x)=>x.id===raw.grnItemId && x.companyId===companyId && !x.isDeleted);
      if (!gi) throw new HttpError(400,`items[${idx}].grnItemId unknown for this company`);
      const grn = store.p2pGrns.find((x)=>x.id===gi.grnId);
      if (!grn || grn.status!=="POSTED") throw new HttpError(409,"Original GRN is not POSTED (N01)");
      const qty = qtyMilli(raw.qty, `items[${idx}].qty`);
      const priorRet = store.p2pGrnItems.filter((x)=>x.originalGrnItemId===gi.id && !x.isDeleted
        && (store.p2pGrns.find((g)=>g.id===x.grnId)||{}).status==="POSTED"
        && (store.p2pGrns.find((g)=>g.id===x.grnId)||{}).docType==="GRN-RET")
        .reduce((s,x)=>s+qtyMilliAllowZero(x.acceptedQty),0);
      const open = qtyMilliAllowZero(gi.acceptedQty)-qtyMilliAllowZero(gi.invoicedQty)-priorRet;
      if (qty > open) throw new HttpError(422,
        `Return qty ${fmtQty(qty)} exceeds uninvoiced accepted qty ${fmtQty(Math.max(0,open))} (N01); billed qty needs DN-RET`);
      const poItem = store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      const valuePaise = qtyMilliAllowZero(gi.acceptedQty)
        ? roundHalfUpDiv(gi.valuePaise*qty, qtyMilliAllowZero(gi.acceptedQty)) : 0;
      const plannedFreightPaise = qtyMilliAllowZero(gi.acceptedQty)
        ? roundHalfUpDiv((gi.plannedFreightPaise||0)*qty, qtyMilliAllowZero(gi.acceptedQty)) : 0;
      return { raw, gi, grn, poItem, qty, valuePaise, plannedFreightPaise };
    });
    const first = lines[0].grn;
    if (lines.some((l)=>l.grn.poId!==first.poId))
      throw new HttpError(400,"One return = one PO");
    const ret = { id:uid(), companyId, branchId:first.branchId, poId:first.poId,
      vendorId:first.vendorId, docType:"GRN-RET", number:null,
      tmpNumber:"TMP-RET-"+uid().slice(0,8).toUpperCase(), docDate, postingDate,
      challanNo: str(data.challanNo,100)||("RET-"+first.challanNo),
      challanDate: docDate, vehicleNo: upper(data.vehicleNo,20).replace(/\s/g,"")||null,
      transporter: str(data.transporter,200)||null, lrNo: str(data.lrNo,100)||null,
      ewayBillNo: str(data.ewayBillNo,20)||null, gateEntryNo: null,
      headerText: str(data.reason,500), status:"DRAFT",
      totalValuePaise: lines.reduce((s,l)=>s+l.valuePaise,0), voucherId:null,
      reversalOfId:first.id, reversedById:null, createdBy:actor.id, postedBy:null,
      idempotencyKey: str(data.idempotencyKey,100)||null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pGrns.push(ret);
    lines.forEach((l,idx)=>store.p2pGrnItems.push({ id:uid(), companyId, grnId:ret.id,
      itemNo:idx+1, poItemId:l.gi.poItemId, originalGrnItemId:l.gi.id,
      itemId:l.gi.itemId||null, shortText:l.gi.shortText, uom:l.gi.uom, poQty:l.gi.poQty,
      receivedQty:fmtQty(l.qty), acceptedQty:fmtQty(l.qty), rejectedQty:"0",
      rejectionReason:null, storageLocation:l.gi.storageLocation,
      batchNo:l.gi.batchNo, serialNo:l.gi.serialNo, stockType:l.gi.stockType,
      unitCostPaise: l.qty?roundHalfUpDiv(l.valuePaise*1000,l.qty):0,
      valuePaise:l.valuePaise, plannedFreightPaise:l.plannedFreightPaise||0, invoicedQty:"0",
      overDeliveryOverrideApproved:false, overrideReason:null,
      remarks:str(data.reason,500), isDeleted:false, version:1,
      createdAt:nowISO(), updatedAt:nowISO() }));
    store.audit(actor,"p2p.return.create","p2p_grn",ret.id,null,
      {tmpNumber:ret.tmpNumber,totalValuePaise:ret.totalValuePaise,reason:ret.headerText});
    return { grn: grnView(store,ret) };
  });
}
function postReturn(store, actor, grnId, data = {}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const ret = store.p2pGrns.find((x)=>x.id===grnId && !x.isDeleted);
    if (!ret) throw new HttpError(404,"Not found");
    assertVersion(ret, data);
    if (ret.docType!=="GRN-RET") throw new HttpError(409,"Not a return document; use GRN post");
    if (ret.status!=="DRAFT") throw new HttpError(409,`Cannot post return in ${ret.status}`);
    const items = grnItemsOf(store,ret.id);
    if (!ret.number) ret.number = allocateNumber(store,ret.companyId,"GRN",ret.postingDate,ret.branchId).formatted;
    const crByLedger = new Map();
    for (const gi of items) { if (!gi.valuePaise) continue;
      const it = store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      const led = debitLedgerFor(store,ret.companyId,it);
      crByLedger.set(led.id,(crByLedger.get(led.id)||0)+gi.valuePaise); }
    let voucher = null;
    if (ret.totalValuePaise>0) {
      const plannedTotal=items.reduce((sum,gi)=>sum+(gi.plannedFreightPaise||0),0);
      const lines = [];
      if (ret.totalValuePaise-plannedTotal>0)
        lines.push({ledgerId:grniLedger(store,ret.companyId).id,
          debitPaise:ret.totalValuePaise-plannedTotal, creditPaise:0});
      if (plannedTotal>0)
        lines.push({ledgerId:freightClearingLedger(store,ret.companyId).id,
          debitPaise:plannedTotal, creditPaise:0});
      lines.push(...[...crByLedger.entries()].map(([ledgerId,amt])=>
          ({ledgerId,debitPaise:0,creditPaise:amt})));
      voucher = postJournal(store,actor,{companyId:ret.companyId,date:ret.postingDate,
        series:"GRN",type:"Return to Vendor",source:"p2p",
        narration:`Return ${ret.number} ${ret.headerText||""}`,lines,
        idempotencyKey:"return:"+ret.id});
      ret.voucherId = voucher.id;
    }
    for (const gi of items) {
      const it = store.p2pPoItems.find((x)=>x.id===gi.poItemId);
      it.receivedQty = fmtQty(Math.max(0,qtyMilliAllowZero(it.receivedQty)-qtyMilliAllowZero(gi.acceptedQty)));
      refreshPoItemReceipt(it); it.version=(it.version||1)+1; it.updatedAt=nowISO();
      if (qtyMilliAllowZero(gi.acceptedQty)>0 && gi.directIssue!=="Y" && (it.accountAssignmentCat||"STOCK")==="STOCK")
        inventoryMove(store,actor,{companyId:ret.companyId,branchId:ret.branchId,
          storageLocation:gi.storageLocation,itemId:gi.itemId,
          itemKey:gi.itemId||("TXT:"+gi.shortText.toUpperCase()),shortText:gi.shortText,
          uom:gi.uom,qtyMilliDelta:-qtyMilliAllowZero(gi.acceptedQty),
          valuePaiseDelta:-gi.valuePaise,docType:"GRN-RET",docId:ret.id,date:ret.postingDate});
    }
    ret.status="POSTED"; ret.postedBy=actor.id;
    ret.version=(ret.version||1)+1; ret.updatedAt=nowISO();
    store.audit(actor,"p2p.return.post","p2p_grn",ret.id,{status:"DRAFT"},
      {status:"POSTED",number:ret.number,totalValuePaise:ret.totalValuePaise,voucherId:ret.voucherId});
    return { grn: grnView(store,ret), voucher };
  });
}
/* ---- DN / CN / SUB notes ---- */
const noteItemsOf = (store,id)=>store.p2pNoteItems.filter((i)=>i.noteId===id && !i.isDeleted)
  .sort((a,b)=>a.itemNo-b.itemNo);
function noteView(store,n){ const vendor=store.p2pVendors.find((x)=>x.id===n.vendorId);
  return { ...publicDoc(n), vendorCode:vendor&&vendor.code, vendorName:vendor&&vendor.name,
    items:noteItemsOf(store,n.id) }; }
function computeNote(store, companyId, data, excludeNoteId=null) {
  ensureP2P(store);
  const vendor = p6Vendor(store, companyId, data.vendorId);
  const branch = resolveBranch(store, companyId, data.branchId||data.branchCode);
  const docType = oneOf(data.docType, NOTE_TYPES, "docType", "DN-PRICE");
  const affectsQty = !docType.startsWith("SUB-");
  const postingDate = dateOrNull(data.postingDate,"postingDate") || nowISO().slice(0,10);
  if (postingDate > nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future");
  if (!str(data.reason,500)) throw new HttpError(400,"reason is required (N02)");
  if (!Array.isArray(data.items) || !data.items.length)
    throw new HttpError(400,"Note needs at least 1 item");
  const warnings = [];
  const lines = data.items.map((raw,idx)=>{
    let bill=null, billItem=null, grnItem=null, poItem=null;
    if (raw.billItemId) {
      billItem = store.p2pBillItems.find((x)=>x.id===raw.billItemId && x.companyId===companyId && !x.isDeleted);
      if (!billItem) throw new HttpError(400,`items[${idx}].billItemId unknown for this company`);
      bill = store.p2pBills.find((x)=>x.id===billItem.billId);
      if (!bill || !POSTED_BILL_STATUSES.includes(bill.status))
        throw new HttpError(409,"Original bill is not posted (N01)");
      if (bill.vendorId!==vendor.id) throw new HttpError(400,"Bill vendor does not match note vendor");
      if (billItem.grnItemId) grnItem = store.p2pGrnItems.find((x)=>x.id===billItem.grnItemId);
      if (billItem.poItemId) poItem = store.p2pPoItems.find((x)=>x.id===billItem.poItemId);
    } else if (raw.grnItemId) {
      grnItem = store.p2pGrnItems.find((x)=>x.id===raw.grnItemId && x.companyId===companyId && !x.isDeleted);
      if (!grnItem) throw new HttpError(400,`items[${idx}].grnItemId unknown for this company`);
      poItem = store.p2pPoItems.find((x)=>x.id===grnItem.poItemId);
    }
    const qtyMilliVal = raw.qty!==undefined ? qtyMilli(raw.qty,`items[${idx}].qty`)
      : billItem ? qtyMilli(billItem.qty) : qtyMilli(raw.qty,`items[${idx}].qty`);
    if (billItem && affectsQty) {
      const prior = store.p2pNoteItems.filter((x)=>x.originalBillItemId===billItem.id && !x.isDeleted
        && x.noteId!==excludeNoteId
        && (store.p2pNotes.find((n)=>n.id===x.noteId)||{}).status==="POSTED"
        && (store.p2pNotes.find((n)=>n.id===x.noteId)||{}).affectsQty)
        .reduce((s,x)=>s+qtyMilliAllowZero(x.qty),0);
      if (qtyMilliVal > qtyMilli(billItem.qty)-prior)
        throw new HttpError(422,`Note qty exceeds billed qty net of prior notes (N01)`);
    }
    const unitPricePaise = intPaise(raw.unitPricePaise,"unitPricePaise")
      ?? (billItem?billItem.unitPricePaise:null);
    if (unitPricePaise===null) throw new HttpError(400,`items[${idx}].unitPricePaise is required`);
    const priceUnit = Number(raw.priceUnit||(billItem&&billItem.priceUnit)||1);
    const basicPaise = roundHalfUpDiv(qtyMilliVal*unitPricePaise, 1000*priceUnit);
    const poValuePaise = billItem && qtyMilliAllowZero(billItem.qty)
      ? roundHalfUpDiv(billItem.poValuePaise*qtyMilliVal, qtyMilli(billItem.qty))
      : grnItem && qtyMilliAllowZero(grnItem.acceptedQty)
        ? roundHalfUpDiv((grnItem.valuePaise-(grnItem.plannedFreightPaise||0))*qtyMilliVal,
            qtyMilliAllowZero(grnItem.acceptedQty)) : 0;
    const plannedFreightPaise = billItem && qtyMilliAllowZero(billItem.qty)
      ? roundHalfUpDiv((billItem.plannedFreightPaise||0)*qtyMilliVal, qtyMilli(billItem.qty))
      : grnItem && qtyMilliAllowZero(grnItem.acceptedQty)
        ? roundHalfUpDiv((grnItem.plannedFreightPaise||0)*qtyMilliVal,
            qtyMilliAllowZero(grnItem.acceptedQty)) : 0;
    const gstRatePercent = decimal(raw.gstRatePercent,"gstRatePercent",{max:100})
      ?? (billItem?String(billItem.gstRatePercent):"0");
    const gstPaise = pctOfPaise(basicPaise, gstRatePercent);
    /* split GST like the original bill item (intra vs inter) */
    let cgstPaise=0, sgstPaise=0, igstPaise=0;
    if (billItem && billItem.gstPaise>0) {
      cgstPaise = roundHalfUpDiv(gstPaise*billItem.cgstPaise, billItem.gstPaise);
      sgstPaise = roundHalfUpDiv(gstPaise*billItem.sgstPaise, billItem.gstPaise);
      igstPaise = gstPaise-cgstPaise-sgstPaise;
    } else if (vendor.stateCode && branch.stateCode && vendor.stateCode===branch.stateCode
        && !["sez","import"].includes(vendor.gstRegistrationType)) {
      cgstPaise = Math.ceil(gstPaise/2); sgstPaise = gstPaise-cgstPaise;
    } else igstPaise = gstPaise;
    const itcPercent = billItem ? String(billItem.itcPercent) : "100";
    const elig = (c)=>pctOfPaise(c,itcPercent);
    const eligibleCgstPaise=elig(cgstPaise), eligibleSgstPaise=elig(sgstPaise),
      eligibleIgstPaise=elig(igstPaise);
    const eligibleGstPaise = eligibleCgstPaise+eligibleSgstPaise+eligibleIgstPaise;
    return { raw, bill, billItem, grnItem, poItem,
      shortText: str(raw.shortText,200)||(billItem&&billItem.shortText)||(grnItem&&grnItem.shortText)||"Note item",
      qty:fmtQty(qtyMilliVal), qtyMilli:qtyMilliVal,
      uom: upper(raw.uom,10)||(billItem&&billItem.uom)||"NOS",
      unitPricePaise, priceUnit, basicPaise, poValuePaise, plannedFreightPaise,
      variancePaise: basicPaise-poValuePaise, gstRatePercent,
      cgstPaise, sgstPaise, igstPaise, gstPaise,
      eligibleCgstPaise, eligibleSgstPaise, eligibleIgstPaise,
      eligibleGstPaise, blockedGstPaise: gstPaise-eligibleGstPaise };
  });
  const sum=(k)=>lines.reduce((s,l)=>s+l[k],0);
  const basicPaise=sum("basicPaise"), gstPaise=sum("gstPaise");
  const tdsAdjustmentPaise = intPaise(data.tdsAdjustmentPaise,"tdsAdjustmentPaise")||0;
  if (tdsAdjustmentPaise > basicPaise+gstPaise)
    throw new HttpError(422,"tdsAdjustmentPaise exceeds note total");
  const bills = [...new Set(lines.map((l)=>l.bill).filter(Boolean))];
  if (bills.some((b)=>(b.paidAmountPaise||0)>0) && tdsAdjustmentPaise>0)
    warnings.push("TDS adjustment on a paid bill: verify challan not already paid (N05, VERIFY WITH CA)");
  const totals = { basicPaise, poValuePaise:sum("poValuePaise"),
    plannedFreightPaise:sum("plannedFreightPaise"),
    variancePaise:sum("variancePaise"), cgstPaise:sum("cgstPaise"),
    sgstPaise:sum("sgstPaise"), igstPaise:sum("igstPaise"), gstPaise,
    eligibleGstPaise:sum("eligibleGstPaise"), blockedGstPaise:sum("blockedGstPaise"),
    tdsAdjustmentPaise, totalPaise: basicPaise+gstPaise };
  return { vendor, branch, docType, affectsQty, postingDate, lines, totals, warnings,
    originalBillId: bills.length===1?bills[0].id:null };
}
function createNote(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const dupNote=checkIdempotent(store.p2pNotes,companyId,data);
    if (dupNote) return { note: noteView(store,dupNote), idempotent:true };
    const c = computeNote(store, companyId, data);
    const note = { id:uid(), companyId, branchId:c.branch.id, vendorId:c.vendor.id,
      docType:c.docType, number:null, tmpNumber:"TMP-NOTE-"+uid().slice(0,8).toUpperCase(),
      originalBillId:c.originalBillId,
      vendorNoteNo:str(data.vendorNoteNo,100)||null,
      vendorNoteDate:dateOrNull(data.vendorNoteDate,"vendorNoteDate"),
      vendorNoteIrn:upper(data.vendorNoteIrn,64)||null,
      reasonCode:oneOf(data.reasonCode,["QUALITY","SHORT_SUPPLY","PRICE_DIFF","RETURN","RATE_HIKE","OTHER"],"reasonCode","OTHER"),
      reason:str(data.reason,500), postingDate:c.postingDate, affectsQty:c.affectsQty,
      ...c.totals, status:"DRAFT", voucherId:null, reversalOfId:null, reversedById:null,
      createdBy:actor.id, submittedBy:null, approvedBy:null, postedBy:null,
      input:data, idempotencyKey:str(data.idempotencyKey,100)||null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pNotes.push(note);
    c.lines.forEach((l,idx)=>store.p2pNoteItems.push({ id:uid(), companyId, noteId:note.id,
      itemNo:idx+1, originalBillItemId:l.billItem?l.billItem.id:null,
      originalGrnItemId:l.grnItem?l.grnItem.id:null,
      poItemId:l.poItem?l.poItem.id:null, shortText:l.shortText, qty:l.qty, uom:l.uom,
      unitPricePaise:l.unitPricePaise, priceUnit:l.priceUnit, basicPaise:l.basicPaise,
      poValuePaise:l.poValuePaise, plannedFreightPaise:l.plannedFreightPaise||0,
      variancePaise:l.variancePaise,
      gstRatePercent:l.gstRatePercent, cgstPaise:l.cgstPaise, sgstPaise:l.sgstPaise,
      igstPaise:l.igstPaise, gstPaise:l.gstPaise,
      eligibleGstPaise:l.eligibleGstPaise, blockedGstPaise:l.blockedGstPaise,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() }));
    store.audit(actor,"p2p.note.create","p2p_note",note.id,null,
      {tmpNumber:note.tmpNumber,docType:note.docType,totalPaise:note.totalPaise,warnings:c.warnings});
    return { note: noteView(store,note), warnings:c.warnings };
  });
}
function transitionNote(store, actor, noteId, action, data={}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const note = store.p2pNotes.find((x)=>x.id===noteId && !x.isDeleted);
    if (!note) throw new HttpError(404,"Not found");
    assertVersion(note, data);
    const old = note.status; let voucher=null;
    if (action==="submit") {
      if (note.status!=="DRAFT") throw new HttpError(409,`Cannot submit note in ${note.status}`);
      note.status="SUBMITTED"; note.submittedBy=actor.id;
    } else if (action==="approve") {
      wave2.assertApprovalAuthority(store, actor, note, "NOTE", "approve", ["Approver","Admin"]);
      if (note.status!=="SUBMITTED") throw new HttpError(409,`Cannot approve note in ${note.status}`);
      if (note.createdBy===actor.id || note.submittedBy===actor.id)
        throw new HttpError(403,"SoD: creator/submitter cannot approve own note");
      note.status="APPROVED"; note.approvedBy=actor.id;
    } else if (action==="post") {
      if (note.status!=="APPROVED") throw new HttpError(409,`Cannot post note in ${note.status}; submit + approve first`);
      const c = computeNote(store, note.companyId,
        { ...(note.input||{}), vendorId:note.vendorId, branchId:note.branchId }, note.id);
      Object.assign(note, c.totals);
      const series = note.docType.startsWith("CN") ? "CN" : "DN";
      if (!note.number) note.number = allocateNumber(store,note.companyId,series,note.postingDate,note.branchId).formatted;
      const cid=note.companyId, t=c.totals;
      const led=(name,group,root,control=true)=>ensureLedger(store,cid,name,group,root,control);
      const dr=new Map(), cr=new Map();
      const add=(map,ledger,amt)=>{ if(amt) map.set(ledger.id,(map.get(ledger.id)||0)+amt); };
      const rec = recLedgerFor(store,cid,c.vendor);
      const prd = led("Purchase Price Variance","Indirect Expenses","Expenses",false);
      const isDebit = note.docType==="SUB-DR"; // increases payable
      if (isDebit) {
        add(dr,prd,t.basicPaise);
        add(dr,led("Input CGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleCgstPaise,0));
        add(dr,led("Input SGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleSgstPaise,0));
        add(dr,led("Input IGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleIgstPaise,0));
        add(dr,prd,t.blockedGstPaise);
        add(cr,rec,t.totalPaise-t.tdsAdjustmentPaise);
        add(cr,led("TDS Payable","Duties & Taxes","Liabilities"),t.tdsAdjustmentPaise);
      } else {
        add(dr,rec,t.totalPaise-t.tdsAdjustmentPaise);
        add(dr,led("TDS Payable","Duties & Taxes","Liabilities"),t.tdsAdjustmentPaise);
        if (note.docType==="DN-RET") {
          for (const l of c.lines) {
            const led2 = l.poItem ? debitLedgerFor(store,cid,l.poItem)
              : led("Inventory - Stock in Hand","Current Assets","Assets");
            add(cr,led2,(l.poValuePaise||l.basicPaise)+(l.plannedFreightPaise||0));
          }
          if (t.plannedFreightPaise) add(dr,freightClearingLedger(store,cid),t.plannedFreightPaise);
          if (t.variancePaise>0) add(cr,prd,t.variancePaise);
          if (t.variancePaise<0) add(dr,prd,-t.variancePaise);
        } else add(cr,prd,t.basicPaise);
        add(cr,led("Input CGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleCgstPaise,0));
        add(cr,led("Input SGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleSgstPaise,0));
        add(cr,led("Input IGST","Current Assets","Assets"),c.lines.reduce((s,l)=>s+l.eligibleIgstPaise,0));
        add(cr,prd,t.blockedGstPaise);
      }
      const lines=[...dr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:amt,creditPaise:0}))
        .concat([...cr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:0,creditPaise:amt})));
      voucher = postJournal(store,actor,{companyId:cid,date:note.postingDate,series,
        type:"Debit/Credit Note",source:"p2p",
        narration:`${note.docType} ${note.number} ${note.reason}`,lines,
        idempotencyKey:"note:"+note.id});
      note.voucherId=voucher.id;
      /* quantities + bill payable */
      for (const l of c.lines) {
        if (note.affectsQty && l.billItem) {
          if (l.grnItem) { l.grnItem.invoicedQty=fmtQty(Math.max(0,qtyMilliAllowZero(l.grnItem.invoicedQty)-l.qtyMilli));
            l.grnItem.version=(l.grnItem.version||1)+1; l.grnItem.updatedAt=nowISO(); }
          if (l.poItem) { l.poItem.invoicedQty=fmtQty(Math.max(0,qtyMilliAllowZero(l.poItem.invoicedQty)-l.qtyMilli));
            if (note.docType==="DN-RET") {
              l.poItem.receivedQty=fmtQty(Math.max(0,qtyMilliAllowZero(l.poItem.receivedQty)-l.qtyMilli));
              if (l.grnItem && (l.poItem.accountAssignmentCat||"STOCK")==="STOCK")
                inventoryMove(store,actor,{companyId:cid,branchId:note.branchId,
                  storageLocation:l.grnItem.storageLocation,itemId:l.grnItem.itemId,
                  itemKey:l.grnItem.itemId||("TXT:"+l.grnItem.shortText.toUpperCase()),
                  shortText:l.grnItem.shortText,uom:l.uom,qtyMilliDelta:-l.qtyMilli,
                  valuePaiseDelta:-(l.poValuePaise+(l.plannedFreightPaise||0)),docType:"DN-RET",docId:note.id,date:note.postingDate});
            }
            refreshPoItemInvoiced(l.poItem);
            l.poItem.version=(l.poItem.version||1)+1; l.poItem.updatedAt=nowISO(); }
        }
        if (l.bill) {
          const share = c.lines.length===1 ? t.totalPaise-t.tdsAdjustmentPaise
            : l.basicPaise+l.gstPaise;
          l.bill.netPayablePaise = Math.max(0,(l.bill.netPayablePaise||0)
            + (isDebit?share:-share));
          refreshBillPaidStatus(l.bill);
          l.bill.version=(l.bill.version||1)+1; l.bill.updatedAt=nowISO();
        }
      }
      note.status="POSTED"; note.postedBy=actor.id;
    } else if (action==="reverse") {
      if (note.status!=="POSTED") throw new HttpError(409,`Cannot reverse note in ${note.status}`);
      if (!["Approver","Admin"].includes(actor.role))
        throw new HttpError(403,"Note reversal needs Approver/Admin");
      if (note.voucherId) voucher = reverseVoucher(store,actor,note.voucherId,
        dateOrNull(data.date,"date")||note.postingDate);
      note.status="REVERSED"; note.reversedById=voucher?voucher.id:null;
      /* qty/bill restore on reversal is NOT automatic: disclosed gap,
         operator posts a compensating note (posted docs immutable). */
    } else throw new HttpError(404,"Unknown note action");
    note.version=(note.version||1)+1; note.updatedAt=nowISO();
    store.audit(actor,"p2p.note."+action,"p2p_note",note.id,{status:old},
      {status:note.status,number:note.number,totalPaise:note.totalPaise});
    return { note: noteView(store,note), voucher };
  });
}
/* ---- Payments & advances ---- */
const allocsOf = (store,id)=>store.p2pPaymentAllocs.filter((a)=>a.paymentId===id && !a.isDeleted);
function paymentView(store,p){ const vendor=store.p2pVendors.find((x)=>x.id===p.vendorId);
  return { ...publicDoc(p), vendorCode:vendor&&vendor.code, vendorName:vendor&&vendor.name,
    allocations:allocsOf(store,p.id) }; }
function validatePayment(store, companyId, data, excludePaymentId=null) {
  const vendor = p6Vendor(store, companyId, data.vendorId);
  if (vendor.status!=="Active") throw new HttpError(409,"Vendor is blocked (V09/Y02)");
  if (vendor.bankChangeHold && data.docType!=="PAY-ADV-ADJ")
    throw new HttpError(409,"Vendor bank change pending approval; payment on bank hold (T056)");
  const branch = resolveBranch(store, companyId, data.branchId||data.branchCode);
  const docType = oneOf(data.docType, PAY_TYPES, "docType", "PAY-BILL");
  const postingDate = dateOrNull(data.postingDate,"postingDate") || nowISO().slice(0,10);
  if (postingDate > nowISO().slice(0,10)) throw new HttpError(400,"postingDate cannot be in future (Y08)");
  const mode = oneOf(data.mode,["NEFT","RTGS","IMPS","UPI","CHEQUE","CASH","CLEARING","SWIFT","WIRE"],"mode",
    docType==="PAY-ADV-ADJ"?"CLEARING":"NEFT");
  const amountPaise = intPaise(data.amountPaise,"amountPaise");
  if (!amountPaise) throw new HttpError(400,"amountPaise must be > 0");
  const utrNo = upper(data.utrNo||data.instrumentNo,60)||null;
  if (["NEFT","RTGS","CHEQUE"].includes(mode) && docType!=="PAY-ADV-ADJ" && !utrNo)
    throw new HttpError(400,"instrument/UTR number required for NEFT/RTGS/CHEQUE (Y03)");
  if (utrNo && store.p2pPayments.some((p)=>p.companyId===companyId && p.utrNo===utrNo
      && p.id!==excludePaymentId && !p.isDeleted && !["REVERSED","CANCELLED"].includes(p.status)))
    throw new HttpError(409,`Duplicate UTR/instrument ${utrNo} (Y03)`);
  const warnings=[];
  if (mode==="CASH") warnings.push("Cash payment: check statutory cash limit (Y08, VERIFY WITH CA)");
  const allocs = Array.isArray(data.allocations)?data.allocations:[];
  let billAllocPaise=0, advAllocPaise=0;
  const checked = allocs.map((raw,idx)=>{
    const amt = intPaise(raw.amountPaise,"allocations.amountPaise");
    if (!amt) throw new HttpError(400,`allocations[${idx}].amountPaise must be > 0`);
    if (raw.billId) {
      const bill = store.p2pBills.find((x)=>x.id===raw.billId && x.companyId===companyId && !x.isDeleted);
      if (!bill) throw new HttpError(400,`allocations[${idx}].billId unknown for this company`);
      if (bill.vendorId!==vendor.id) throw new HttpError(400,"Bill vendor does not match payment vendor");
      if (!["POSTED","RELEASED","PARTIALLY_PAID"].includes(bill.status) || bill.paymentHold)
        throw new HttpError(409,`Bill ${bill.number||bill.tmpNumber} is ${bill.status}${bill.paymentHold?" HOLD":""}; payment barred (Y02)`);
      if (amt > billOpenPaise(bill))
        throw new HttpError(422,`Allocation exceeds bill open amount ${billOpenPaise(bill)} paise (Y02)`);
      billAllocPaise += amt;
      return { bill, advance:null, amountPaise:amt };
    }
    if (raw.advancePaymentId) {
      const adv = store.p2pPayments.find((x)=>x.id===raw.advancePaymentId && x.companyId===companyId && !x.isDeleted);
      if (!adv) throw new HttpError(400,`allocations[${idx}].advancePaymentId unknown`);
      if (adv.docType!=="PAY-ADV" || adv.status!=="POSTED" && adv.status!=="CLEARED")
        throw new HttpError(409,"Advance is not a posted PAY-ADV");
      if (adv.vendorId!==vendor.id) throw new HttpError(400,"Advance vendor does not match payment vendor");
      if (amt > (adv.advanceBalancePaise||0))
        throw new HttpError(422,`Advance allocation exceeds balance ${adv.advanceBalancePaise||0} paise (Y09)`);
      advAllocPaise += amt;
      return { bill:null, advance:adv, amountPaise:amt };
    }
    throw new HttpError(400,`allocations[${idx}] needs billId or advancePaymentId`);
  });
  if (docType==="PAY-BILL") {
    if (!billAllocPaise) throw new HttpError(400,"PAY-BILL needs at least 1 bill allocation (Y01)");
    if (billAllocPaise > amountPaise)
      throw new HttpError(422,"Bill allocations exceed payment amount (Y01)");
  }
  if (docType==="PAY-ADV-ADJ") {
    if (!billAllocPaise || billAllocPaise!==advAllocPaise || billAllocPaise!==amountPaise)
      throw new HttpError(422,"PAY-ADV-ADJ: bill allocations = advance allocations = amount, net cash 0 (Y09)");
  }
  if ((docType==="PAY-ADV"||docType==="PAY-ONACC") && allocs.length)
    throw new HttpError(400,`${docType} takes no allocations`);
  /* TDS at advance/payment stage (earlier of credit or payment) */
  let tdsPaise=0, tdsBaseCoveredPaise=0;
  const section = upper(data.tdsSection||"",20)||null;
  if (section || data.tdsRatePercent!==undefined) {
    const master = section ? tdsSectionFor(store,companyId,section,postingDate) : null;
    const rate = data.tdsRatePercent!==undefined&&data.tdsRatePercent!==null
      ? decimal(data.tdsRatePercent,"tdsRatePercent",{max:100})
      : master ? String(master.ratePercent) : null;
    if (rate===null) throw new HttpError(400,
      `TDS section ${section} has no rate master; create p2p tds-section (VERIFY WITH CA)`);
    const threshold = master ? (master.thresholdPaise||0) : 0;
    if (amountPaise > threshold) { tdsPaise = pctOfPaise(amountPaise, rate);
      tdsBaseCoveredPaise = amountPaise; }
  }
  /* J.7 payment FX: amountPaise = INR payable settled; foreignAmountPaise
     = foreign minor units actually paid; net cash at payment rate;
     difference is exchange gain/loss (KDM). */
  const fx = fxRate(data, data.currency || vendor.currency);
  const foreignAmountPaise = intPaise(data.foreignAmountPaise ?? data.amountForeignPaise,
    "foreignAmountPaise");
  let netCashPaise = docType==="PAY-ADV-ADJ" ? 0 : amountPaise - tdsPaise;
  let fxGainLossPaise = 0;
  if (fx.currency!=="INR" && docType!=="PAY-ADV-ADJ") {
    if (!foreignAmountPaise)
      throw new HttpError(400,"foreignAmountPaise (foreign minor units) is required for FX payment");
    netCashPaise = fxToInrPaise(foreignAmountPaise, fx.rateScaled);
    fxGainLossPaise = amountPaise - tdsPaise - netCashPaise;
  }
  if (netCashPaise < 0) throw new HttpError(422,"TDS exceeds payment amount");
  return { vendor, branch, docType, postingDate, mode, amountPaise, utrNo,
    checked, billAllocPaise, advAllocPaise, tdsSection:section, tdsPaise,
    tdsBaseCoveredPaise, netCashPaise, fx, foreignAmountPaise, fxGainLossPaise,
    warnings };
}
function createPayment(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(()=>{
    const dupPayment=checkIdempotent(store.p2pPayments,companyId,data);
    if (dupPayment) return { payment: paymentView(store,dupPayment), idempotent:true };
    const c = validatePayment(store, companyId, data);
    const bank = c.docType==="PAY-ADV-ADJ" ? null : bankLedgerFor(store, companyId, data);
    const pay = { id:uid(), companyId, branchId:c.branch.id, vendorId:c.vendor.id,
      docType:c.docType, number:null, tmpNumber:"TMP-PAY-"+uid().slice(0,8).toUpperCase(),
      postingDate:c.postingDate, paymentDate:dateOrNull(data.paymentDate,"paymentDate")||c.postingDate,
      mode:c.mode, bankLedgerId:bank?bank.id:null, bankLedgerName:bank?bank.name:null,
      utrNo:c.utrNo, instrumentDate:dateOrNull(data.instrumentDate,"instrumentDate"),
      currency:c.fx.currency, exchangeRate:c.fx.exchangeRate,
      foreignAmountPaise:c.foreignAmountPaise, fxGainLossPaise:c.fxGainLossPaise,
      amountPaise:c.amountPaise,
      tdsSection:c.tdsSection, tdsPaise:c.tdsPaise,
      tdsBaseCoveredPaise:c.tdsBaseCoveredPaise, netCashPaise:c.netCashPaise,
      advanceBalancePaise: c.docType==="PAY-ADV" ? c.amountPaise : 0,
      poId:str(data.poId,80)||null, status:"DRAFT", voucherId:null,
      reversalOfId:null, reversedById:null, clearedDate:null,
      createdBy:actor.id, submittedBy:null, checkedBy:null, approvedBy:null, postedBy:null,
      narration:str(data.narration,500)||null, input:data,
      idempotencyKey:str(data.idempotencyKey,100)||null, requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pPayments.push(pay);
    c.checked.forEach((a)=>store.p2pPaymentAllocs.push({ id:uid(), companyId,
      paymentId:pay.id, billId:a.bill?a.bill.id:null,
      advancePaymentId:a.advance?a.advance.id:null, amountPaise:a.amountPaise,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() }));
    store.audit(actor,"p2p.payment.create","p2p_payment",pay.id,null,
      {tmpNumber:pay.tmpNumber,docType:pay.docType,amountPaise:pay.amountPaise,
       netCashPaise:pay.netCashPaise,warnings:c.warnings});
    return { payment: paymentView(store,pay), warnings:c.warnings };
  });
}
function transitionPayment(store, actor, paymentId, action, data={}) {
  ensureP2P(store);
  return store.transaction(()=>{
    const pay = store.p2pPayments.find((x)=>x.id===paymentId && !x.isDeleted);
    if (!pay) throw new HttpError(404,"Not found");
    assertVersion(pay, data);
    const old = pay.status; let voucher=null;
    if (action==="submit") {
      if (pay.status!=="DRAFT") throw new HttpError(409,`Cannot submit payment in ${pay.status}`);
      pay.status="SUBMITTED"; pay.submittedBy=actor.id;
    } else if (action==="check") {
      wave2.assertApprovalAuthority(store, actor, pay, "PAYMENT", "check", ["Checker","Admin"]);
      if (pay.status!=="SUBMITTED") throw new HttpError(409,`Cannot check payment in ${pay.status}`);
      if (pay.createdBy===actor.id || pay.submittedBy===actor.id)
        throw new HttpError(403,"SoD: maker cannot check own payment (Y05)");
      pay.status="CHECKED"; pay.checkedBy=actor.id;
    } else if (action==="approve") {
      wave2.assertApprovalAuthority(store, actor, pay, "PAYMENT", "approve", ["Approver","Admin"]);
      if (pay.status!=="CHECKED") throw new HttpError(409,`Cannot approve payment in ${pay.status}; check first (3-step)`);
      if ([pay.createdBy,pay.submittedBy,pay.checkedBy].includes(actor.id))
        throw new HttpError(403,"SoD: maker/checker cannot approve payment (Y05)");
      pay.status="APPROVED"; pay.approvedBy=actor.id;
    } else if (action==="post") {
      if (pay.status!=="APPROVED") throw new HttpError(409,`Cannot post payment in ${pay.status}; submit-check-approve first`);
      const c = validatePayment(store, pay.companyId,
        { ...(pay.input||{}), vendorId:pay.vendorId, branchId:pay.branchId,
          docType:pay.docType, amountPaise:pay.amountPaise,
          allocations: allocsOf(store,pay.id).map((a)=>({billId:a.billId,
            advancePaymentId:a.advancePaymentId, amountPaise:a.amountPaise})) }, pay.id);
      if (!pay.number) pay.number = allocateNumber(store,pay.companyId,"PAYMENT",pay.postingDate,pay.branchId).formatted;
      const cid=pay.companyId;
      const led=(name,group,root,control=true)=>ensureLedger(store,cid,name,group,root,control);
      const dr=new Map(), cr=new Map();
      const add=(map,ledger,amt)=>{ if(amt) map.set(ledger.id,(map.get(ledger.id)||0)+amt); };
      const rec = recLedgerFor(store,cid,c.vendor);
      const advLed = led("Vendor Advance","Loans & Advances","Assets");
      if (pay.docType==="PAY-ADV" || pay.docType==="PAY-ONACC") add(dr,advLed,pay.amountPaise);
      else {
        add(dr,rec,c.billAllocPaise);
        if (pay.docType==="PAY-BILL" && pay.amountPaise>c.billAllocPaise)
          add(dr,advLed,pay.amountPaise-c.billAllocPaise); // on-account remainder
      }
      if (pay.docType==="PAY-ADV-ADJ") add(cr,advLed,c.advAllocPaise);
      else {
        const bank = store.ledgers.find((x)=>x.id===pay.bankLedgerId && x.companyId===cid)
          || bankLedgerFor(store,cid,pay.input||{});
        add(cr,bank,pay.netCashPaise);
        add(cr,led("TDS Payable","Duties & Taxes","Liabilities"),pay.tdsPaise);
        const kdm=led("Exchange Gain/Loss (KDM)","Indirect Expenses","Expenses",false);
        if (c.fxGainLossPaise>0) add(cr,kdm,c.fxGainLossPaise);
        if (c.fxGainLossPaise<0) add(dr,kdm,-c.fxGainLossPaise);
        pay.fxGainLossPaise=c.fxGainLossPaise; pay.netCashPaise=c.netCashPaise;
      }
      const lines=[...dr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:amt,creditPaise:0}))
        .concat([...cr.entries()].map(([ledgerId,amt])=>({ledgerId,debitPaise:0,creditPaise:amt})));
      voucher = postJournal(store,actor,{companyId:cid,date:pay.postingDate,series:"PAY",
        type:"Vendor Payment",source:"p2p",
        narration:`${pay.docType} ${pay.number} ${pay.narration||""}`,lines,
        idempotencyKey:"payment:"+pay.id});
      pay.voucherId=voucher.id;
      for (const a of c.checked) {
        if (a.bill) { a.bill.paidAmountPaise=(a.bill.paidAmountPaise||0)+a.amountPaise;
          refreshBillPaidStatus(a.bill);
          a.bill.version=(a.bill.version||1)+1; a.bill.updatedAt=nowISO(); }
        if (a.advance) { a.advance.advanceBalancePaise=Math.max(0,
            (a.advance.advanceBalancePaise||0)-a.amountPaise);
          a.advance.version=(a.advance.version||1)+1; a.advance.updatedAt=nowISO(); }
      }
      pay.status="POSTED"; pay.postedBy=actor.id;
    } else if (action==="clear") {
      if (pay.status!=="POSTED") throw new HttpError(409,`Cannot clear payment in ${pay.status}`);
      pay.status="CLEARED";
      pay.clearedDate=dateOrNull(data.clearedDate,"clearedDate")||nowISO().slice(0,10);
    } else if (action==="reverse") {
      if (pay.status==="CLEARED") throw new HttpError(409,"Cleared payment cannot be reversed; use bank reversal entry");
      if (pay.status!=="POSTED") throw new HttpError(409,`Cannot reverse payment in ${pay.status}`);
      wave2.assertApprovalAuthority(store, actor, pay, "PAYMENT", "reverse", ["Approver","Admin"]);
      if (pay.voucherId) voucher = reverseVoucher(store,actor,pay.voucherId,
        dateOrNull(data.date,"date")||pay.postingDate);
      for (const a of allocsOf(store,pay.id)) {
        if (a.billId) { const bill=store.p2pBills.find((x)=>x.id===a.billId);
          if (bill) { bill.paidAmountPaise=Math.max(0,(bill.paidAmountPaise||0)-a.amountPaise);
            refreshBillPaidStatus(bill); bill.version=(bill.version||1)+1; bill.updatedAt=nowISO(); } }
        if (a.advancePaymentId) { const adv=store.p2pPayments.find((x)=>x.id===a.advancePaymentId);
          if (adv) { adv.advanceBalancePaise=(adv.advanceBalancePaise||0)+a.amountPaise;
            adv.version=(adv.version||1)+1; adv.updatedAt=nowISO(); } }
      }
      if (pay.docType==="PAY-ADV") pay.advanceBalancePaise=0;
      pay.status="REVERSED"; pay.reversedById=voucher?voucher.id:null;
    } else throw new HttpError(404,"Unknown payment action");
    pay.version=(pay.version||1)+1; pay.updatedAt=nowISO();
    store.audit(actor,"p2p.payment."+action,"p2p_payment",pay.id,{status:old},
      {status:pay.status,number:pay.number,amountPaise:pay.amountPaise,netCashPaise:pay.netCashPaise});
    return { payment: paymentView(store,pay), voucher };
  });
}
function openAdvances(store, companyId, q={}) {
  ensureP2P(store);
  return store.p2pPayments.filter((p)=>p.companyId===companyId && !p.isDeleted
    && p.docType==="PAY-ADV" && ["POSTED","CLEARED"].includes(p.status)
    && (p.advanceBalancePaise||0)>0 && (!q.vendorId || p.vendorId===q.vendorId))
    .map((p)=>paymentView(store,p));
}
/* ---- Retention release (partial supported) ---- */
function releaseRetention(store, actor, retentionId, data={}) {
  ensureP2P(store);
  return store.transaction(()=>{
    if (!["Approver","Admin"].includes(actor.role))
      throw new HttpError(403,"Retention release needs Approver/Admin");
    const row = store.p2pRetentionLedger.find((x)=>x.id===retentionId && !x.isDeleted);
    if (!row) throw new HttpError(404,"Not found");
    const amountPaise = intPaise(data.amountPaise,"amountPaise") || row.balancePaise;
    if (!amountPaise || amountPaise > (row.balancePaise||0))
      throw new HttpError(422,`Release exceeds retention balance ${row.balancePaise||0} paise`);
    const vendor = p6Vendor(store, row.companyId, row.vendorId);
    const postingDate = dateOrNull(data.postingDate,"postingDate") || nowISO().slice(0,10);
    const toPayables = bool(data.toPayables);
    if (vendor.bankChangeHold && !toPayables)
      throw new HttpError(409,"Vendor bank change pending approval; retention release on bank hold (T056)");
    const bank = toPayables ? null : bankLedgerFor(store, row.companyId, data);
    const cid=row.companyId;
    const retLed = ensureLedger(store,cid,"Retention Payable","Current Liabilities","Liabilities");
    const crLed = toPayables ? recLedgerFor(store,cid,vendor) : bank;
    const voucher = postJournal(store,actor,{companyId:cid,date:postingDate,series:"PAY",
      type:"Retention Release",source:"p2p",
      narration:`Retention release ${str(data.reason,200)||""}`,
      lines:[{ledgerId:retLed.id,debitPaise:amountPaise,creditPaise:0},
             {ledgerId:crLed.id,debitPaise:0,creditPaise:amountPaise}],
      idempotencyKey: data.idempotencyKey ? "retrel:"+data.idempotencyKey : null});
    row.balancePaise = (row.balancePaise||0)-amountPaise;
    row.status = row.balancePaise===0 ? "RELEASED" : "PARTIALLY_RELEASED";
    row.version=(row.version||1)+1; row.updatedAt=nowISO();
    const rel = { id:uid(), companyId:cid, billId:row.billId, vendorId:row.vendorId,
      docType:"RETENTION_RELEASE", amountPaise:-amountPaise,
      balancePaise:row.balancePaise, status:row.status, date:postingDate,
      paymentId:voucher.id, reason:str(data.reason,500)||null,
      isDeleted:false, version:1, createdAt:nowISO(), updatedAt:nowISO() };
    store.p2pRetentionLedger.push(rel);
    store.audit(actor,"p2p.retention.release","retention_ledger",row.id,
      {balancePaise:row.balancePaise+amountPaise},
      {releasedPaise:amountPaise,balancePaise:row.balancePaise,toPayables,voucherId:voucher.id});
    return { retention: row, release: rel, voucher };
  });
}

/* P8 legacy localStorage migration: dry-run analysis + idempotent import.
   Masters import as PendingApproval/isLegacy; documents are recorded in the
   batch as unlinked legacy (links never invented, no GL posting, TB unchanged). */
function legacyCollections(data){
  const src=(data&&(data.state||data.data||data))||{};
  const arr=(k)=>Array.isArray(src[k])?src[k].filter(x=>x&&typeof x==="object"):[];
  return {vendors:arr("vendors"),items:arr("items"),
    purchaseRequisitions:arr("purchaseRequisitions"),purchaseOrders:arr("purchaseOrders"),
    grns:arr("grns"),vendorInvoices:arr("vendorInvoices"),debitNotes:arr("debitNotes"),
    vendorPayments:arr("vendorPayments")};
}
function importLegacy(store,actor,companyId,data,{dryRun=false,idempotencyKey=null,secret=null}={}){
  ensureP2P(store);
  if(actor.role!=="Admin") throw new HttpError(403,"Legacy migration is Admin only");
  const cols=legacyCollections(data);
  const counts=Object.fromEntries(Object.entries(cols).map(([k,v])=>[k,v.length]));
  const docCount=counts.purchaseRequisitions+counts.purchaseOrders+counts.grns
    +counts.vendorInvoices+counts.debitNotes+counts.vendorPayments;
  const warnings=[],errors=[];
  if(docCount) warnings.push(docCount+" legacy documents will be flagged unlinked legacy; links are never invented and no GL posting is made (TB unchanged)");
  const hash=crypto.createHash("sha256").update(JSON.stringify(cols)).digest("hex");
  const key=str(idempotencyKey,100)||null;
  if(!dryRun&&key){
    const dup=store.p2pMigrationBatches.find(b=>b.companyId===companyId&&b.idempotencyKey===key);
    if(dup){
      if(dup.payloadHash!==hash) throw new HttpError(409,"Idempotency-Key payload mismatch","P2P_IDEMPOTENCY_MISMATCH");
      return {...dup,idempotent:true};
    }
  }
  // validate masters without mutating (dry-run and pre-commit share this)
  const vendorPlan=cols.vendors.filter(v=>!v.deleted).map(v=>{
    const gstin=upper(v.gstin,15);
    const exists=store.p2pVendors.some(x=>x.companyId===companyId&&!x.isDeleted
      &&((gstin&&x.gstin===gstin)||x.name.toLowerCase()===str(v.name,200).toLowerCase()));
    return {v,exists};});
  const itemPlan=cols.items.filter(i=>!i.deleted).map(i=>{
    const exists=store.p2pItems.some(x=>x.companyId===companyId&&!x.isDeleted
      &&x.name.toLowerCase()===str(i.name,200).toLowerCase());
    return {i,exists};});
  const plan={dryRun:!!dryRun,companyId,counts,documentCount:docCount,
    vendorsToImport:vendorPlan.filter(x=>!x.exists).length,
    vendorsSkippedExisting:vendorPlan.filter(x=>x.exists).length,
    itemsToImport:itemPlan.filter(x=>!x.exists).length,
    itemsSkippedExisting:itemPlan.filter(x=>x.exists).length,
    warnings,errors,tbUnchanged:true,glPosting:false};
  if(dryRun) return plan;
  return store.transaction(()=>{
    let vendorsImported=0,itemsImported=0; const rowErrors=[];
    for(const {v,exists} of vendorPlan){
      if(exists) continue;
      try{
        const gstin=upper(v.gstin,15);
        const out=createVendor(store,actor,companyId,{
          name:v.name,address:v.address||"Legacy import",city:v.city||"",
          state:v.state||"Maharashtra",stateCode:v.stateCode||(gstin?gstin.slice(0,2):"27"),
          pin:v.pin||v.pincode||"400001",pan:v.pan||"",gstin,
          gstRegistrationType:gstin?"regular":"unregistered",
          paymentTermsDays:v.paymentTermsDays||30,paymentMethod:"NEFT",
          tdsApplicable:!!v.tdsRate,tdsSection:v.tdsSection||null,
          bankName:v.bankName||"",beneficiaryName:v.beneficiaryName||v.name||"",
          bankAccount:v.bankAccount||"",ifsc:v.ifsc||"",
          idempotencyKey:"legacy-vendor-"+hash.slice(0,12)+"-"+vendorsImported},secret);
        const row=store.p2pVendors.find(x=>x.id===out.vendor.id);
        if(row){row.isLegacy=true;row.legacyId=str(v.id,80)||null;}
        vendorsImported++;
      }catch(e){rowErrors.push("vendor "+str(v.name,80)+": "+e.message);}
    }
    for(const {i,exists} of itemPlan){
      if(exists) continue;
      try{
        const typeMap={Stock:"stock",Expense:"consumable",Service:"service","Fixed Asset":"asset"};
        const out=createItem(store,actor,companyId,{
          name:i.name,type:typeMap[i.type]||"stock",baseUom:i.uom||"NOS",
          materialGroup:i.materialGroup||"LEGACY",hsnSac:String(i.hsnSac||"9988").replace(/\D/g,"").slice(0,8)||"9988",
          gstRatePercent:String(i.gstRate??18),
          idempotencyKey:"legacy-item-"+hash.slice(0,12)+"-"+itemsImported});
        const row=store.p2pItems.find(x=>x.id===out.item.id);
        if(row){row.isLegacy=true;row.legacyId=str(i.id,80)||null;}
        itemsImported++;
      }catch(e){rowErrors.push("item "+str(i.name,80)+": "+e.message);}
    }
    const batch={id:uid(),companyId,idempotencyKey:key,payloadHash:hash,
      counts,documentCount:docCount,vendorsImported,itemsImported,
      vendorsSkippedExisting:plan.vendorsSkippedExisting,
      itemsSkippedExisting:plan.itemsSkippedExisting,
      errors:rowErrors,warnings,isLegacy:true,unlinkedLegacyDocuments:docCount,
      glPosting:false,tbUnchanged:true,createdBy:actor.id,
      isDeleted:false,version:1,createdAt:nowISO(),updatedAt:nowISO()};
    store.p2pMigrationBatches.push(batch);
    store.audit(actor,"p2p.migration.import_legacy","p2p_migration_batch",batch.id,null,
      {counts,vendorsImported,itemsImported,documentCount:docCount,errors:rowErrors.length});
    return batch;
  });
}

/* ===== Purchase Flow Phase 1 (education): RFQ + Comparative =====
   PR -> RFQ -> Comparative -> PO. Dummy/test data only.
   RFQ PR Balance = PR Qty - Close PR - already quoted Qty + PO Close Qty. */
const rfqItemsOf = (store, id) => store.p2pRfqItems.filter((i) => i.rfqId === id && !i.isDeleted)
  .sort((a, b) => a.itemNo - b.itemNo);
const rfqSuppliersOf = (store, id) => store.p2pRfqSuppliers.filter((i) => i.rfqId === id && !i.isDeleted);
const comparativeItemsOf = (store, id) => store.p2pComparativeItems
  .filter((i) => i.comparativeId === id && !i.isDeleted).sort((a, b) => a.itemNo - b.itemNo);
function quotedMilli(store, prItemId, excludeRfqId = null) {
  let total = 0;
  for (const it of store.p2pRfqItems) {
    if (it.prItemId !== prItemId || it.isDeleted || it.rfqId === excludeRfqId) continue;
    const rfq = store.p2pRfqs.find((x) => x.id === it.rfqId);
    if (!rfq || ["REJECTED", "CANCELLED"].includes(rfq.status)) continue;
    total += qtyMilli(it.qty);
  }
  return total;
}
function poCloseMilli(store, prItemId) {
  let total = 0;
  for (const it of store.p2pPoItems) {
    if (it.prItemId !== prItemId || it.isDeleted) continue;
    const po = store.p2pPos.find((x) => x.id === it.poId);
    if (!po || po.status !== "SHORT_CLOSED") continue;
    total += Math.max(0, qtyMilli(it.qty) - Math.round(Number(it.receivedQty || 0) * 1000));
  }
  return total;
}
function rfqPrBalanceMilli(store, prItem) {
  const pr = store.p2pPrs.find((x) => x.id === prItem.prId);
  if (!pr || ["REJECTED", "CANCELLED", "CLOSED"].includes(pr.status)) return 0;
  const closePr = prItem.closePrQty ? qtyMilliAllowZero(prItem.closePrQty) : 0;
  return qtyMilli(prItem.qty) - closePr - quotedMilli(store, prItem.id)
    + poCloseMilli(store, prItem.id);
}
function rfqView(store, rfq) {
  return { ...publicDoc(rfq), items: rfqItemsOf(store, rfq.id),
    suppliers: rfqSuppliersOf(store, rfq.id).map((x) => {
      const v = store.p2pVendors.find((y) => y.id === x.vendorId);
      return { ...x, vendorCode: v && v.code, vendorName: v && v.name };
    }) };
}
function openRfqPrItems(store, companyId, q = {}) {
  ensureP2P(store);
  const rows = [];
  for (const pr of store.p2pPrs) {
    if (pr.companyId !== companyId || pr.isDeleted) continue;
    if (!["APPROVED", "PARTIALLY_ORDERED"].includes(pr.status)) continue;
    if (q.branchId && pr.branchId !== q.branchId) continue;
    if (q.projectId && pr.projectId !== q.projectId) continue;
    for (const it of prItemsOf(store, pr.id)) {
      const bal = rfqPrBalanceMilli(store, it);
      if (bal <= 0) continue;
      rows.push({ prId: pr.id, prNumber: pr.number, prItemId: it.id, itemNo: it.itemNo,
        itemId: it.itemId, shortText: it.shortText, qty: it.qty, uom: it.uom,
        quotedQty: fmtQty(quotedMilli(store, it.id)),
        poCloseQty: fmtQty(poCloseMilli(store, it.id)),
        rfqBalanceQty: fmtQty(bal), requiredBy: it.requiredBy,
        projectId: it.projectId, branchId: pr.branchId,
        estimatedPricePaise: it.estimatedPricePaise });
    }
  }
  return rows;
}
function createRFQ(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dup = checkIdempotent(store.p2pRfqs, companyId, data);
    if (dup) return { rfq: rfqView(store, dup), idempotent: true };
    const branch = resolveBranch(store, companyId, data.branchId || data.branchCode);
    const processType = oneOf(data.processType,
      ["RFQ", "PROJECT_TRANSFER", "DIRECT_PO", "AMEND_PO"], "processType", "RFQ");
    const date = dateOrNull(data.date, "date") || nowISO().slice(0, 10);
    const dueDateSubmission = dateOrNull(data.dueDateSubmission, "dueDateSubmission");
    if (processType === "RFQ" && !dueDateSubmission)
      throw new HttpError(400, "dueDateSubmission is required for RFQ process type");
    if (dueDateSubmission && dueDateSubmission < date)
      throw new HttpError(400, "dueDateSubmission cannot be before RFQ date");
    const fromProjectId = str(data.fromProjectId, 80) || null;
    const fromGodownId = str(data.fromGodownId, 80) || null;
    if (processType === "PROJECT_TRANSFER" && (!fromProjectId || !fromGodownId))
      throw new HttpError(400, "fromProjectId and fromGodownId are required for Project Transfer");
    let amendPo = null;
    if (processType === "AMEND_PO") {
      amendPo = store.p2pPos.find((x) => x.id === data.amendPoId
        && x.companyId === companyId && !x.isDeleted);
      if (!amendPo) throw new HttpError(400, "amendPoId is required and must be a PO of this company for Amend PO");
    }
    if (!Array.isArray(data.items) || !data.items.length)
      throw new HttpError(400, "RFQ needs at least 1 item");
    const seenPr = new Map();
    const items = data.items.map((raw, idx) => {
      let prItem = null, pr = null, balMilli = null;
      if (raw.prItemId) {
        prItem = store.p2pPrItems.find((x) => x.id === raw.prItemId
          && x.companyId === companyId && !x.isDeleted);
        if (!prItem) throw new HttpError(400, `items[${idx}].prItemId unknown for this company`);
        pr = store.p2pPrs.find((x) => x.id === prItem.prId);
        if (!pr || !["APPROVED", "PARTIALLY_ORDERED"].includes(pr.status))
          throw new HttpError(409, "Linked PR is not approved");
        balMilli = rfqPrBalanceMilli(store, prItem) - (seenPr.get(prItem.id) || 0);
        if (balMilli <= 0)
          throw new HttpError(422, `PR balance qty is 0 for ${prItem.shortText}; nothing to quote`);
      }
      const qtyMilliVal = raw.qty === undefined || raw.qty === ""
        ? balMilli : qtyMilli(raw.qty, `items[${idx}].qty`);
      if (!qtyMilliVal) throw new HttpError(400, `items[${idx}].qty is required`);
      if (balMilli !== null && qtyMilliVal > balMilli)
        throw new HttpError(422,
          `RFQ qty ${fmtQty(qtyMilliVal)} exceeds PR balance qty ${fmtQty(balMilli)}`);
      if (prItem) seenPr.set(prItem.id, (seenPr.get(prItem.id) || 0) + qtyMilliVal);
      const item = raw.itemId ? store.p2pItems.find((x) => x.id === raw.itemId
        && x.companyId === companyId && !x.isDeleted) : null;
      if (raw.itemId && !item) throw new HttpError(400, `items[${idx}].itemId unknown for this company`);
      const shortText = str(raw.shortText, 200) || (prItem && prItem.shortText) || (item && item.name);
      if (!shortText) throw new HttpError(400, `items[${idx}].shortText is required`);
      return { prItemId: prItem ? prItem.id : null,
        itemId: item ? item.id : (prItem && prItem.itemId) || null,
        activityCode: str(raw.activityCode, 80) || null, shortText,
        brand: str(raw.brand, 100) || null,
        specification: str(raw.specification, 500) || null,
        unit: upper(raw.unit || raw.uom, 10) || (prItem && prItem.uom) || "NOS",
        secondaryUnit: upper(raw.secondaryUnit, 10) || null,
        secondaryQty: raw.secondaryQty ? fmtQty(qtyMilli(raw.secondaryQty, "secondaryQty")) : null,
        qty: fmtQty(qtyMilliVal),
        balQty: balMilli === null ? null : fmtQty(balMilli - qtyMilliVal),
        requiredDate: dateOrNull(raw.requiredDate, "requiredDate")
          || (prItem && prItem.requiredBy) || null,
        remarks: str(raw.remarks, 500) || null };
    });
    const vendorIds = [...new Set((data.vendorIds || data.supplierIds || [])
      .map((x) => str(x, 80)).filter(Boolean))];
    if (["RFQ", "DIRECT_PO"].includes(processType) && !vendorIds.length)
      throw new HttpError(400, "At least 1 supplier is required for RFQ / Direct PO");
    const vendors = vendorIds.map((id) => {
      const v = store.p2pVendors.find((x) => x.id === id && x.companyId === companyId && !x.isDeleted);
      if (!v) throw new HttpError(400, `vendorId ${id} unknown for this company`);
      if (v.approvalStatus !== "Approved") throw new HttpError(409, `Vendor ${v.code} is not approved`);
      if (v.status !== "Active" || v.purchasingBlock)
        throw new HttpError(409, `Vendor ${v.code} is blocked for purchasing`);
      return v;
    });
    const rfq = { id: uid(), companyId, branchId: branch.id,
      projectId: str(data.projectId, 80) || null,
      number: null, tmpNumber: "TMP-RFQ-" + uid().slice(0, 8).toUpperCase(),
      date, processType, dueDateSubmission,
      fromProjectId, fromGodownId, amendPoId: amendPo ? amendPo.id : null,
      deliveryAddress: str(data.deliveryAddress, 500) || null,
      narration: str(data.narration, 500) || null, status: "DRAFT",
      createdBy: actor.id, submittedBy: null, approvedBy: null, rejectReason: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null,
      requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pRfqs.push(rfq);
    items.forEach((it, idx) => store.p2pRfqItems.push({ id: uid(), companyId,
      rfqId: rfq.id, itemNo: idx + 1, ...it,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() }));
    vendors.forEach((v) => store.p2pRfqSuppliers.push({ id: uid(), companyId,
      rfqId: rfq.id, vendorId: v.id, sentDate: null,
      dueDate: dueDateSubmission, responseStatus: "PENDING",
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() }));
    store.audit(actor, "p2p.rfq.create", "p2p_rfq", rfq.id, null,
      { tmpNumber: rfq.tmpNumber, processType, items: items.length, suppliers: vendors.length });
    return { rfq: rfqView(store, rfq) };
  });
}
function transitionRFQ(store, actor, rfqId, action, data = {}) {
  ensureP2P(store);
  return store.transaction(() => {
    const rfq = store.p2pRfqs.find((x) => x.id === rfqId && !x.isDeleted);
    if (!rfq) throw new HttpError(404, "Not found");
    assertVersion(rfq, data);
    const old = rfq.status;
    if (action === "submit") {
      if (!["DRAFT", "RETURNED"].includes(rfq.status))
        throw new HttpError(409, `Cannot submit RFQ in ${rfq.status}`);
      if (!rfq.number) rfq.number = allocateNumber(store, rfq.companyId, "RFQ", rfq.date, rfq.branchId).formatted;
      rfq.status = "SUBMITTED"; rfq.submittedBy = actor.id; rfq.rejectReason = null;
      rfqSuppliersOf(store, rfq.id).forEach((x) => { x.sentDate = rfq.date; x.responseStatus = "SENT"; });
    } else if (action === "approve") {
      wave2.assertApprovalAuthority(store, actor, rfq, "RFQ", "approve");
      if (rfq.status !== "SUBMITTED") throw new HttpError(409, `Cannot approve RFQ in ${rfq.status}`);
      if (rfq.createdBy === actor.id || rfq.submittedBy === actor.id)
        throw new HttpError(403, "SoD: creator/submitter cannot approve own RFQ");
      rfq.status = "APPROVED"; rfq.approvedBy = actor.id;
    } else if (action === "reject" || action === "return") {
      wave2.assertApprovalAuthority(store, actor, rfq, "RFQ", action);
      if (rfq.status !== "SUBMITTED") throw new HttpError(409, `Cannot ${action} RFQ in ${rfq.status}`);
      if (rfq.createdBy === actor.id) throw new HttpError(403, "SoD: creator cannot reject/return own RFQ");
      rfq.status = action === "reject" ? "REJECTED" : "RETURNED";
      rfq.rejectReason = str(data.reason, 500) || null;
    } else if (action === "cancel") {
      if (["APPROVED", "CANCELLED"].includes(rfq.status)
          && store.p2pComparatives.some((c) => c.rfqId === rfq.id && !c.isDeleted
            && !["REJECTED", "CANCELLED"].includes(c.status)))
        throw new HttpError(409, "RFQ has a comparative statement; cancel that first");
      if (rfq.status === "CANCELLED") throw new HttpError(409, "RFQ already cancelled");
      rfq.status = "CANCELLED"; rfq.rejectReason = str(data.reason, 500) || null;
    } else throw new HttpError(404, "Unknown RFQ action");
    rfq.version = (rfq.version || 1) + 1; rfq.updatedAt = nowISO();
    store.audit(actor, "p2p.rfq." + action, "p2p_rfq", rfq.id, { status: old },
      { status: rfq.status, number: rfq.number });
    return { rfq: rfqView(store, rfq) };
  });
}
function comparativeView(store, comp) {
  const rfq = store.p2pRfqs.find((x) => x.id === comp.rfqId);
  const vendorTotals = {};
  for (const it of comparativeItemsOf(store, comp.id)) {
    vendorTotals[it.vendorId] = vendorTotals[it.vendorId]
      || { vendorId: it.vendorId, totalPaise: 0, paymentDays: it.paymentDays,
        deliveryDays: it.deliveryDays };
    vendorTotals[it.vendorId].totalPaise += it.totalPaise;
  }
  Object.values(vendorTotals).forEach((t) => {
    const v = store.p2pVendors.find((x) => x.id === t.vendorId);
    t.vendorCode = v && v.code; t.vendorName = v && v.name;
  });
  return { ...publicDoc(comp), rfqNumber: rfq && (rfq.number || rfq.tmpNumber),
    items: comparativeItemsOf(store, comp.id),
    vendorTotals: Object.values(vendorTotals).sort((a, b) => a.totalPaise - b.totalPaise) };
}
function priceComparativeLine(store, companyId, rfq, raw, idx) {
  const rfqItem = store.p2pRfqItems.find((x) => x.id === raw.rfqItemId
    && x.rfqId === rfq.id && !x.isDeleted);
  if (!rfqItem) throw new HttpError(400, `items[${idx}].rfqItemId unknown for this RFQ`);
  const vendor = store.p2pVendors.find((x) => x.id === raw.vendorId
    && x.companyId === companyId && !x.isDeleted);
  if (!vendor) throw new HttpError(400, `items[${idx}].vendorId unknown for this company`);
  const suppliers = rfqSuppliersOf(store, rfq.id);
  if (suppliers.length && !suppliers.some((x) => x.vendorId === vendor.id))
    throw new HttpError(400, `Vendor ${vendor.code} was not sent this RFQ`);
  const qty = fmtQty(qtyMilli(raw.qty || rfqItem.qty, `items[${idx}].qty`));
  const basicRatePaise = intPaise(raw.basicRatePaise, "basicRatePaise");
  if (basicRatePaise === null) throw new HttpError(400, `items[${idx}].basicRatePaise is required`);
  const discountPercent = decimal(raw.discountPercent ?? "0", "discountPercent", { max: 100 });
  const ratePaise = basicRatePaise
    - roundHalfUpDiv(basicRatePaise * Math.round(Number(discountPercent) * 10000), 1000000);
  const freightPaise = intPaise(raw.freightPaise, "freightPaise") || 0;
  const loadingPaise = intPaise(raw.loadingPaise, "loadingPaise") || 0;
  const otherPaise = intPaise(raw.otherPaise, "otherPaise") || 0;
  const item = rfqItem.itemId ? store.p2pItems.find((x) => x.id === rfqItem.itemId) : null;
  const gstPercent = decimal(raw.gstPercent ?? (item ? String(item.gstRatePercent) : "0"),
    "gstPercent", { max: 100 });
  const basicPaise = roundHalfUpDiv(qtyMilli(qty) * ratePaise, 1000);
  const taxablePaise = basicPaise + freightPaise + loadingPaise + otherPaise;
  const taxPaise = roundHalfUpDiv(taxablePaise * Math.round(Number(gstPercent) * 10000), 1000000);
  const totalPaise = taxablePaise + taxPaise;
  const effectiveRatePaise = roundHalfUpDiv(totalPaise * 1000, qtyMilli(qty));
  const paymentDays = raw.paymentDays === undefined ? vendor.paymentTermsDays : Number(raw.paymentDays);
  const deliveryDays = raw.deliveryDays === undefined ? 0 : Number(raw.deliveryDays);
  if (!Number.isInteger(paymentDays) || paymentDays < 0)
    throw new HttpError(400, `items[${idx}].paymentDays invalid`);
  if (!Number.isInteger(deliveryDays) || deliveryDays < 0)
    throw new HttpError(400, `items[${idx}].deliveryDays invalid`);
  return { rfqItemId: rfqItem.id, vendorId: vendor.id, qty, basicRatePaise,
    discountPercent, ratePaise, freightPaise, loadingPaise, otherPaise,
    gstPercent, taxPaise, totalPaise, effectiveRatePaise,
    paymentDays, deliveryDays, isSelected: false };
}
function createComparative(store, actor, companyId, data) {
  ensureP2P(store);
  return store.transaction(() => {
    const dup = checkIdempotent(store.p2pComparatives, companyId, data);
    if (dup) return { comparative: comparativeView(store, dup), idempotent: true };
    const rfq = store.p2pRfqs.find((x) => x.id === data.rfqId
      && x.companyId === companyId && !x.isDeleted);
    if (!rfq) throw new HttpError(400, "rfqId unknown for this company");
    if (rfq.status !== "APPROVED")
      throw new HttpError(409, `Comparative needs an APPROVED RFQ (current ${rfq.status})`);
    if (!Array.isArray(data.items) || !data.items.length)
      throw new HttpError(400, "Comparative needs at least 1 supplier rate line");
    const lines = data.items.map((raw, idx) => priceComparativeLine(store, companyId, rfq, raw, idx));
    const comp = { id: uid(), companyId, branchId: rfq.branchId, rfqId: rfq.id,
      number: null, tmpNumber: "TMP-CS-" + uid().slice(0, 8).toUpperCase(),
      date: dateOrNull(data.date, "date") || nowISO().slice(0, 10),
      status: "DRAFT", selectedVendorId: null, selectionReason: null,
      createdBy: actor.id, submittedBy: null, approvedBy: null, rejectReason: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null,
      requestHash: data.idempotencyKey ? requestHash(data) : null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pComparatives.push(comp);
    lines.forEach((l, idx) => store.p2pComparativeItems.push({ id: uid(), companyId,
      comparativeId: comp.id, itemNo: idx + 1, ...l,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() }));
    if (data.selectedVendorId)
      selectComparativeVendor(store, comp, data.selectedVendorId, data.selectionReason);
    store.audit(actor, "p2p.comparative.create", "p2p_comparative", comp.id, null,
      { tmpNumber: comp.tmpNumber, rfqId: rfq.id, lines: lines.length });
    return { comparative: comparativeView(store, comp) };
  });
}
function selectComparativeVendor(store, comp, vendorId, reason) {
  const lines = comparativeItemsOf(store, comp.id);
  if (!lines.some((l) => l.vendorId === vendorId))
    throw new HttpError(400, "selectedVendorId has no rate lines in this comparative");
  if (!str(reason, 500)) throw new HttpError(400, "selectionReason is required");
  comp.selectedVendorId = vendorId;
  comp.selectionReason = str(reason, 500);
  lines.forEach((l) => { l.isSelected = l.vendorId === vendorId; });
}
function transitionComparative(store, actor, compId, action, data = {}) {
  ensureP2P(store);
  return store.transaction(() => {
    const comp = store.p2pComparatives.find((x) => x.id === compId && !x.isDeleted);
    if (!comp) throw new HttpError(404, "Not found");
    assertVersion(comp, data);
    const old = comp.status;
    if (action === "select") {
      if (!["DRAFT", "SUBMITTED"].includes(comp.status))
        throw new HttpError(409, `Cannot select vendor in ${comp.status}`);
      selectComparativeVendor(store, comp, data.selectedVendorId, data.selectionReason);
    } else if (action === "submit") {
      if (!["DRAFT", "RETURNED"].includes(comp.status))
        throw new HttpError(409, `Cannot submit comparative in ${comp.status}`);
      if (!comp.selectedVendorId)
        throw new HttpError(400, "Select a vendor with reason before submit");
      if (!comp.number)
        comp.number = allocateNumber(store, comp.companyId, "COMPARATIVE", comp.date, comp.branchId).formatted;
      comp.status = "SUBMITTED"; comp.submittedBy = actor.id; comp.rejectReason = null;
    } else if (action === "approve") {
      wave2.assertApprovalAuthority(store, actor, comp, "COMPARATIVE", "approve");
      if (comp.status !== "SUBMITTED") throw new HttpError(409, `Cannot approve comparative in ${comp.status}`);
      if (comp.createdBy === actor.id || comp.submittedBy === actor.id)
        throw new HttpError(403, "SoD: creator/submitter cannot approve own comparative");
      comp.status = "APPROVED"; comp.approvedBy = actor.id;
    } else if (action === "reject" || action === "return") {
      wave2.assertApprovalAuthority(store, actor, comp, "COMPARATIVE", action);
      if (comp.status !== "SUBMITTED") throw new HttpError(409, `Cannot ${action} comparative in ${comp.status}`);
      if (comp.createdBy === actor.id) throw new HttpError(403, "SoD: creator cannot reject/return own comparative");
      comp.status = action === "reject" ? "REJECTED" : "RETURNED";
      comp.rejectReason = str(data.reason, 500) || null;
    } else if (action === "cancel") {
      if (comp.status === "CANCELLED") throw new HttpError(409, "Comparative already cancelled");
      if (store.p2pPos.some((po) => po.comparativeId === comp.id && !po.isDeleted
          && po.status !== "CANCELLED"))
        throw new HttpError(409, "Comparative already has a PO; cancel the PO first");
      comp.status = "CANCELLED"; comp.rejectReason = str(data.reason, 500) || null;
    } else throw new HttpError(404, "Unknown comparative action");
    comp.version = (comp.version || 1) + 1; comp.updatedAt = nowISO();
    store.audit(actor, "p2p.comparative." + action, "p2p_comparative", comp.id,
      { status: old }, { status: comp.status, number: comp.number,
        selectedVendorId: comp.selectedVendorId });
    return { comparative: comparativeView(store, comp) };
  });
}
function createPoFromComparative(store, actor, compId, data = {}) {
  ensureP2P(store);
  const comp = store.p2pComparatives.find((x) => x.id === compId && !x.isDeleted);
  if (!comp) throw new HttpError(404, "Not found");
  if (comp.status !== "APPROVED")
    throw new HttpError(409, `PO needs an APPROVED comparative (current ${comp.status})`);
  const existing = store.p2pPos.find((po) => po.comparativeId === comp.id
    && !po.isDeleted && po.status !== "CANCELLED");
  if (existing && !data.allowAnotherPo)
    throw new HttpError(409, `Comparative already has PO ${existing.number || existing.tmpNumber}`);
  const rfq = store.p2pRfqs.find((x) => x.id === comp.rfqId);
  const selected = comparativeItemsOf(store, comp.id).filter((l) => l.isSelected);
  if (!selected.length) throw new HttpError(400, "No selected vendor lines in comparative");
  const items = selected.map((l) => {
    const rfqItem = store.p2pRfqItems.find((x) => x.id === l.rfqItemId);
    const prItem = rfqItem && rfqItem.prItemId
      ? store.p2pPrItems.find((x) => x.id === rfqItem.prItemId) : null;
    const delivery = new Date((data.date || nowISO().slice(0, 10)) + "T00:00:00Z");
    delivery.setUTCDate(delivery.getUTCDate() + (l.deliveryDays || 0));
    return { prItemId: rfqItem && rfqItem.prItemId, itemId: rfqItem && rfqItem.itemId,
      shortText: rfqItem && rfqItem.shortText, qty: l.qty,
      uom: rfqItem && rfqItem.unit, deliveryDate: data.deliveryDate
        || delivery.toISOString().slice(0, 10),
      netPricePaise: l.basicRatePaise, discountPercent: l.discountPercent,
      freightPaise: l.freightPaise + l.loadingPaise + l.otherPaise,
      gstRatePercent: l.gstPercent,
      accountAssignmentCat: prItem ? prItem.accountAssignmentCat : "STOCK",
      projectId: (prItem && prItem.projectId) || (rfq && rfq.projectId) || null,
      costCentre: prItem && prItem.costCentre };
  });
  const out = createPO(store, actor, comp.companyId, {
    companyId: comp.companyId, branchId: comp.branchId,
    vendorId: comp.selectedVendorId, date: data.date,
    paymentTermsDays: selected[0].paymentDays,
    projectId: rfq && rfq.projectId, rfqId: comp.rfqId, comparativeId: comp.id,
    headerText: `From comparative ${comp.number || comp.tmpNumber} / RFQ ${rfq ? (rfq.number || rfq.tmpNumber) : ""}`,
    items, idempotencyKey: data.idempotencyKey });
  store.audit(actor, "p2p.comparative.create_po", "p2p_comparative", comp.id, null,
    { poId: out.po.id, poTmpNumber: out.po.tmpNumber, vendorId: comp.selectedVendorId });
  return out;
}


module.exports = { PLANT, DOC_TYPES, ensureP2P, seedDefaults, allocateNumber,
  createBranch, updateBranch, resolveBranch,
  createVendor, createItem, requestChange, decideChange, approveVendor,
  upsertConfig, publicVendor, listPage, gstinChecksumOk,
  upsertBudget, createPR, transitionPR, prView, openPrItems,
  createPO, updatePO, transitionPO, poView, openPoItems, docFlow, pricePo,
  createGRN, postGRN, reverseGRN, grnView, issueStock, createSES, transitionSES, sesView, fimReconciliation,
  upsertTdsSection, simulateBill, createBill, postBill, transitionBill, billView, openBillableItems,
  createReturn, postReturn, createNote, transitionNote, noteView,
  createPayment, transitionPayment, paymentView, openAdvances, releaseRetention, importLegacy, legacyCollections,
  createRFQ, transitionRFQ, rfqView, openRfqPrItems, rfqPrBalanceMilli,
  createComparative, transitionComparative, comparativeView, createPoFromComparative,
  bankHmac, revealVendorBank, wave2 };
