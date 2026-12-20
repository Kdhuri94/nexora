"use strict";
/* QA Wave 2: attachments, approval delegations, document PDFs.
   No Phase-2 (T109-T115) features. Money stays integer paise. */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { HttpError, uid } = require("./core");
const nowISO = () => new Date().toISOString();
const str = (v, max = 500) => String(v ?? "").trim().slice(0, max);
const APPROVER_ROLES = ["Checker", "Approver", "Admin"];
const DOC_COLLECTIONS = {
  PR: "p2pPrs", PO: "p2pPos", GRN: "p2pGrns", SES: "p2pSes",
  BILL: "p2pBills", NOTE: "p2pNotes", PAYMENT: "p2pPayments",
  VENDOR: "p2pVendors", ITEM: "p2pItems",
};
const POSTED_STATUSES = new Set(["POSTED", "POSTED_BLOCKED", "RELEASED",
  "PARTIALLY_PAID", "PAID", "CLEARED", "APPROVED", "SENT", "ACKNOWLEDGED"]);

function ensureWave2(store) {
  store.p2pAttachments = store.p2pAttachments || [];
  store.p2pDelegations = store.p2pDelegations || [];
  return store;
}
function findDoc(store, companyId, docType, docId) {
  const coll = DOC_COLLECTIONS[docType];
  if (!coll) throw new HttpError(400, "docType must be PR|PO|GRN|SES|BILL|NOTE|PAYMENT|VENDOR|ITEM");
  const doc = (store[coll] || []).find((x) => x.id === docId && x.companyId === companyId && !x.isDeleted);
  if (!doc) throw new HttpError(404, "Not found");
  return doc;
}

/* ---------- attachments: magic bytes, size, zip-bomb, traversal ---------- */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED = 50 * 1024 * 1024;
function detectType(buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return null;
}
function zipUncompressedTotal(buf) {
  // Sum uncompressed sizes from central directory (zip-bomb guard).
  let total = 0, found = false;
  for (let i = 0; i + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(i) === 0x02014b50) {
      found = true;
      total += buf.readUInt32LE(i + 24);
      if (total > MAX_ZIP_UNCOMPRESSED) return total;
    }
  }
  if (!found) { // local headers only
    for (let i = 0; i + 30 <= buf.length; i++)
      if (buf.readUInt32LE(i) === 0x04034b50) total += buf.readUInt32LE(i + 22);
  }
  return total;
}
const safeFilename = (name) => {
  const base = path.posix.basename(String(name || "attachment").replace(/\\/g, "/"));
  return base.replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(0, 120) || "attachment";
};
function publicAttachment(a) {
  const { contentBase64, ...rest } = a;
  return { ...rest, downloadUrl: `/api/p2p/attachments/${a.id}/download` };
}
function createAttachment(store, actor, companyId, data) {
  ensureWave2(store);
  return store.transaction(() => {
    const docType = str(data.docType, 20).toUpperCase();
    const doc = findDoc(store, companyId, docType, str(data.docId, 80));
    if (data.idempotencyKey) {
      const dup = store.p2pAttachments.find((x) => x.companyId === companyId
        && x.idempotencyKey === data.idempotencyKey && !x.isDeleted);
      if (dup) {
        if (dup.sha256 !== crypto.createHash("sha256")
          .update(Buffer.from(String(data.contentBase64 || ""), "base64")).digest("hex"))
          throw new HttpError(409, "Idempotency-Key was already used with a different payload",
            "P2P_IDEMPOTENCY_MISMATCH");
        return { attachment: publicAttachment(dup), idempotent: true };
      }
    }
    const buf = Buffer.from(String(data.contentBase64 || ""), "base64");
    if (!buf.length) throw new HttpError(400, "attachment contentBase64 is required");
    if (buf.length > MAX_ATTACHMENT_BYTES)
      throw new HttpError(413, "Attachment exceeds 10 MB limit");
    const mimeType = detectType(buf);
    if (!mimeType)
      throw new HttpError(400, "Attachment rejected: magic bytes do not match PDF/PNG/JPEG/XLSX");
    if (data.mimeType && str(data.mimeType, 100) !== mimeType)
      throw new HttpError(400, `Attachment rejected: declared type does not match magic bytes (${mimeType})`);
    if (mimeType.includes("spreadsheetml") && zipUncompressedTotal(buf) > MAX_ZIP_UNCOMPRESSED)
      throw new HttpError(413, "Attachment rejected: XLSX uncompressed size exceeds 50 MB (zip-bomb guard)");
    const row = { id: uid(), companyId, docType, docId: doc.id,
      filename: safeFilename(data.filename), mimeType, sizeBytes: buf.length,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      storageKey: uid(), contentBase64: buf.toString("base64"),
      uploadedBy: actor.id, idempotencyKey: str(data.idempotencyKey, 100) || null,
      requestHash: null, isDeleted: false, version: 1,
      createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pAttachments.push(row);
    store.audit(actor, "p2p.attachment.create", "p2p_attachment", row.id, null,
      { docType, docId: doc.id, filename: row.filename, mimeType, sizeBytes: row.sizeBytes, sha256: row.sha256 });
    return { attachment: publicAttachment(row) };
  });
}
function getAttachment(store, companyId, id) {
  ensureWave2(store);
  const row = store.p2pAttachments.find((x) => x.id === id && x.companyId === companyId && !x.isDeleted);
  if (!row) throw new HttpError(404, "Not found");
  return row;
}
function deleteAttachment(store, actor, companyId, id) {
  ensureWave2(store);
  return store.transaction(() => {
    const row = getAttachment(store, companyId, id);
    const doc = findDoc(store, companyId, row.docType, row.docId);
    if (POSTED_STATUSES.has(doc.status) || doc.approvalStatus === "Approved")
      throw new HttpError(409, "Attachment on a posted/approved document cannot be deleted");
    row.isDeleted = true; row.version = (row.version || 1) + 1; row.updatedAt = nowISO();
    store.audit(actor, "p2p.attachment.delete", "p2p_attachment", row.id,
      { filename: row.filename }, { isDeleted: true });
    return { attachment: publicAttachment(row) };
  });
}

/* ---------- delegations with SoD ---------- */
function createDelegation(store, actor, companyId, data) {
  ensureWave2(store);
  return store.transaction(() => {
    if (!APPROVER_ROLES.includes(actor.role))
      throw new HttpError(403, "Only Checker/Approver/Admin can delegate approval authority");
    const delegate = store.users.find((u) => u.id === data.delegateId && u.active);
    if (!delegate) throw new HttpError(404, "Delegate user not found");
    if (delegate.id === actor.id) throw new HttpError(400, "Cannot delegate to yourself");
    if (delegate.role !== "Admin" && !(delegate.companyIds || []).includes(companyId))
      throw new HttpError(404, "Not found");
    const validFrom = str(data.validFrom, 10) || nowISO().slice(0, 10);
    const validTo = str(data.validTo, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(validTo) || validTo < validFrom)
      throw new HttpError(400, "validFrom/validTo must be YYYY-MM-DD with validTo >= validFrom");
    const docTypes = (Array.isArray(data.docTypes) && data.docTypes.length ? data.docTypes : ["ALL"])
      .map((x) => str(x, 20).toUpperCase());
    const actions = (Array.isArray(data.actions) && data.actions.length ? data.actions : ["ALL"])
      .map((x) => str(x, 30).toLowerCase());
    const row = { id: uid(), companyId, delegatorId: actor.id, delegateId: delegate.id,
      docTypes, actions, validFrom, validTo, reason: str(data.reason, 500) || null,
      status: "ACTIVE", revokedBy: null, revokedAt: null,
      idempotencyKey: str(data.idempotencyKey, 100) || null, requestHash: null,
      isDeleted: false, version: 1, createdAt: nowISO(), updatedAt: nowISO() };
    store.p2pDelegations.push(row);
    store.audit(actor, "p2p.delegation.create", "p2p_delegation", row.id, null,
      { delegateId: delegate.id, docTypes, actions, validFrom, validTo });
    return { delegation: row };
  });
}
function revokeDelegation(store, actor, companyId, id) {
  ensureWave2(store);
  return store.transaction(() => {
    const row = store.p2pDelegations.find((x) => x.id === id && x.companyId === companyId && !x.isDeleted);
    if (!row) throw new HttpError(404, "Not found");
    if (actor.role !== "Admin" && row.delegatorId !== actor.id)
      throw new HttpError(403, "Only the delegator or Admin can revoke a delegation");
    row.status = "REVOKED"; row.revokedBy = actor.id; row.revokedAt = nowISO();
    row.version = (row.version || 1) + 1; row.updatedAt = nowISO();
    store.audit(actor, "p2p.delegation.revoke", "p2p_delegation", row.id, null, { status: "REVOKED" });
    return { delegation: row };
  });
}
/* Returns delegation used, or null for direct approver. Throws 403 when
   neither direct role nor a valid delegation covers this approval.
   SoD: delegator AND delegate must both differ from creator/submitter/
   checker/poster/certifier — delegating to the creator never helps. */
function assertApprovalAuthority(store, actor, doc, docType, action, requiredRoles = APPROVER_ROLES) {
  ensureWave2(store);
  const parties = [doc.createdBy, doc.submittedBy, doc.checkedBy, doc.postedBy, doc.certifiedBy]
    .filter(Boolean);
  if (requiredRoles.includes(actor.role)) return null;
  const today = nowISO().slice(0, 10);
  const del = store.p2pDelegations.find((d) => d.companyId === doc.companyId
    && d.delegateId === actor.id && d.status === "ACTIVE" && !d.isDeleted
    && d.validFrom <= today && today <= d.validTo
    && (d.docTypes.includes("ALL") || d.docTypes.includes(docType))
    && (d.actions.includes("ALL") || d.actions.includes(action)));
  if (!del) throw new HttpError(403,
    `Role ${actor.role} cannot ${action} ${docType}; no active delegation`);
  const delegator = store.users.find((u) => u.id === del.delegatorId && u.active);
  if (!delegator || !requiredRoles.includes(delegator.role))
    throw new HttpError(403, "Delegator no longer holds approval authority");
  if (parties.includes(actor.id) || parties.includes(del.delegatorId))
    throw new HttpError(403, "SoD: delegation cannot bypass creator/submitter segregation");
  store.audit(actor, "p2p.delegation.used", "p2p_delegation", del.id, null,
    { docType, docId: doc.id, action, delegatorId: del.delegatorId });
  return del;
}

/* ---------- PDFs (dependency-free, valid %PDF, paginated) ---------- */
const pdfEscape = (s) => String(s ?? "").replace(/[^\x20-\x7E]/g, "?")
  .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
function buildPdf(title, lines, generatedBy) {
  const perPage = 42;
  const pages = [];
  for (let i = 0; i < Math.max(1, Math.ceil(lines.length / perPage)); i++)
    pages.push(lines.slice(i * perPage, (i + 1) * perPage));
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];
  pages.forEach((pageLines, pi) => {
    const text = [`BT /F1 16 Tf 48 790 Td (${pdfEscape(title)}) Tj ET`,
      `BT /F1 9 Tf 48 772 Td (Generated by ${pdfEscape(generatedBy)} at ${nowISO()}) Tj ET`];
    pageLines.forEach((line, i) => {
      text.push(`BT /F1 10 Tf 48 ${748 - i * 16} Td (${pdfEscape(line)}) Tj ET`);
    });
    text.push(`BT /F1 9 Tf 48 36 Td (Page ${pi + 1} of ${pages.length}) Tj ET`);
    const stream = text.join("\n");
    const contentId = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent PAGES_ID 0 R /MediaBox [0 0 595 842] `
      + `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  });
  const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] /Count ${pageIds.length} >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body.replace("PAGES_ID", pagesId)}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++)
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
const rupees = (paise) => "Rs " + ((Number(paise) || 0) / 100).toFixed(2);
function documentPdf(store, actor, companyId, type, id) {
  ensureWave2(store);
  const doc = findDoc(store, companyId, type, id);
  const company = (store.companies || []).find((c) => c.id === companyId) || {};
  const vendor = doc.vendorId && store.p2pVendors.find((v) => v.id === doc.vendorId);
  const itemColl = { PO: ["p2pPoItems", "poId"], GRN: ["p2pGrnItems", "grnId"],
    BILL: ["p2pBillItems", "billId"], PAYMENT: ["p2pPaymentAllocs", "paymentId"] }[type];
  const items = itemColl ? (store[itemColl[0]] || []).filter((x) => x[itemColl[1]] === doc.id && !x.isDeleted) : [];
  const title = { PO: "Purchase Order", GRN: "Goods Receipt Note",
    BILL: "Vendor Bill Voucher", PAYMENT: "Payment Advice" }[type];
  if (!title) throw new HttpError(400, "PDF available for PO|GRN|BILL|PAYMENT");
  const lines = [
    `Company: ${company.name || companyId}`,
    `Document: ${doc.number || doc.tmpNumber || doc.id}  Version: ${doc.versionNo || doc.version || 1}`,
    `Status: ${doc.status}  Date: ${doc.date || doc.postingDate || doc.docDate || ""}`,
    vendor ? `Vendor: ${vendor.code || ""} ${vendor.name || ""}` : "",
    doc.vendorInvoiceNo ? `Vendor invoice: ${doc.vendorInvoiceNo} dated ${doc.vendorInvoiceDate || ""}` : "",
    doc.utrNo ? `UTR/Instrument: ${doc.utrNo}  Mode: ${doc.mode || ""}` : "",
    doc.challanNo ? `Challan: ${doc.challanNo}  Vehicle: ${doc.vehicleNo || ""}` : "",
    "",
    ...items.map((it, i) => `${i + 1}. ${it.shortText || it.billId || it.advancePaymentId || ""}`
      + ` qty ${it.qty || it.acceptedQty || ""} ${it.uom || ""}`
      + ` amount ${rupees(it.totalPaise ?? it.valuePaise ?? it.amountPaise ?? it.basicPaise)}`),
    "",
    `Taxable/Basic: ${rupees(doc.taxablePaise ?? doc.basicPaise ?? doc.totalValuePaise)}`,
    `CGST: ${rupees(doc.cgstPaise)}  SGST: ${rupees(doc.sgstPaise)}  IGST: ${rupees(doc.igstPaise)}`,
    `TDS: ${rupees(doc.tdsPaise)}  Retention: ${rupees(doc.retentionPaise)}`,
    `Total: ${rupees(doc.totalPaise ?? doc.grossPaise ?? doc.totalValuePaise ?? doc.amountPaise)}`,
    doc.netPayablePaise !== undefined ? `Net payable: ${rupees(doc.netPayablePaise)}` : "",
    doc.netCashPaise !== undefined ? `Net cash: ${rupees(doc.netCashPaise)}` : "",
    "",
    "Figures are management information from books that are not yet audit-ready;",
    "statutory sign-off requires the company's statutory auditor.",
  ].filter((x) => x !== "");
  store.audit(actor, "p2p.document.pdf", "p2p_" + type.toLowerCase(), doc.id, null,
    { number: doc.number || null });
  return { filename: safeFilename(`${type}-${doc.number || doc.id}.pdf`),
    buffer: buildPdf(`${title} ${doc.number || ""}`, lines, actor.email || actor.id) };
}

/* ---------- i18n ---------- */
function i18nBundle(lang) {
  if (!["en", "mr", "hi"].includes(lang)) throw new HttpError(404, "Language not found");
  const file = path.join(__dirname, "..", "..", "i18n", "p2p", lang + ".json");
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { throw new HttpError(503, "i18n bundle not available"); }
}

module.exports = { ensureWave2, findDoc, createAttachment, getAttachment,
  deleteAttachment, publicAttachment, safeFilename, detectType,
  zipUncompressedTotal, MAX_ATTACHMENT_BYTES, createDelegation,
  revokeDelegation, assertApprovalAuthority, documentPdf, buildPdf, i18nBundle };
