"use strict";
/* QA Wave 2 tests: attachments, delegations, PDFs, bank blind index,
   i18n, CSV guard, X-Request-Id. node server/test-p2p-wave2.js */
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Store, csvCell, verifyAuditChain } = require("./src/core");
const { createApp, createUser } = require("./src/http");
const p2p = require("./src/p2p");
let pass = 0; const failures = [];
const ok = (name, cond, extra = "") => {
  try { assert(cond, extra); pass++; console.log("PASS", name, extra); }
  catch (e) { failures.push(name); console.log("FAIL", name, e.message); } };

async function main() {
  const store = new Store();
  store.companies.push({ id: "co1", code: "CO1", name: "Company One", framework: "AS" },
    { id: "co2", code: "CO2", name: "Company Two", framework: "AS" });
  const pw = "Str0ng!Passw0rd";
  const admin = createUser(store, null, { email: "admin@x.in", name: "Admin", password: pw, role: "Admin", companyIds: ["co1", "co2"] });
  const maker = createUser(store, admin, { email: "maker@x.in", name: "Maker", password: pw, role: "Maker", companyIds: ["co1"] });
  const approver = createUser(store, admin, { email: "approver@x.in", name: "Approver", password: pw, role: "Approver", companyIds: ["co1"] });
  const delegate = createUser(store, admin, { email: "delegate@x.in", name: "Delegate", password: pw, role: "Maker", companyIds: ["co1"] });
  const auditor = createUser(store, admin, { email: "auditor@x.in", name: "Auditor", password: pw, role: "Auditor", companyIds: ["co1"] });
  p2p.ensureP2P(store);
  const baseDoc = { companyId: "co1", branchId: null, vendorId: null, number: "PO/2026-27/00001",
    tmpNumber: null, date: "2026-12-20", postingDate: "2026-12-20", docDate: "2026-12-20",
    status: "APPROVED", version: 1, versionNo: 1, totalPaise: 7133100, taxablePaise: 6045000,
    cgstPaise: 544050, sgstPaise: 544050, igstPaise: 0, createdBy: maker.id,
    submittedBy: maker.id, isDeleted: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  store.p2pPos.push({ ...baseDoc, id: "po1" });
  store.p2pGrns.push({ ...baseDoc, id: "grn1", number: "GRN/2026-27/00001", status: "POSTED", totalValuePaise: 6000000, challanNo: "CH1" });
  store.p2pBills.push({ ...baseDoc, id: "bill1", number: "PB/2026-27/00001", status: "POSTED",
    grossPaise: 7133100, basicPaise: 6045000, netPayablePaise: 7133100, vendorInvoiceNo: "INV-1", vendorInvoiceDate: "2026-12-19" });
  store.p2pPayments.push({ ...baseDoc, id: "pay1", number: "PAY/2026-27/00001", status: "POSTED",
    amountPaise: 7133100, netCashPaise: 7133100, utrNo: "UTR123", mode: "NEFT" });
  store.p2pPrs.push({ ...baseDoc, id: "pr1", number: "PR/2026-27/00001", status: "SUBMITTED",
    totalEstimatedPaise: 100000, approvalLevel: 0, docType: "PR-STD", projectId: null, costCentre: null });
  p2p.seedDefaults(store, approver, "co1");

  const server = createApp(store, { secret: "test-secret" });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { cookie, body, headers = {} } = {}) => {
    const csrf = cookie && (cookie.match(/nexora_csrf=([^;]+)/) || [])[1];
    const res = await fetch(base + path, { method,
      headers: { "Content-Type": "application/json", Origin: "https://kdhuri94.github.io",
        ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { "X-CSRF-Token": csrf } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer());
    let json = {}; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
    return { status: res.status, json, buf, headers: res.headers,
      setCookie: (res.headers.getSetCookie ? res.headers.getSetCookie().join("\n") : "") };
  };
  const login = async (email) => {
    const r = await call("POST", "/auth/login", { body: { email, password: pw } });
    return { ...r, cookie: (r.setCookie || "").split("\n").map((c) => c.split(";")[0]).join("; ") };
  };
  const makerS = await login("maker@x.in"), approverS = await login("approver@x.in");
  const delegateS = await login("delegate@x.in"), auditorS = await login("auditor@x.in");
  const b64 = (buf) => buf.toString("base64");
  const pdfBuf = Buffer.from("%PDF-1.4\n%test\n%%EOF\n");

  /* attachments */
  let r = await call("POST", "/api/p2p/attachments", { cookie: makerS.cookie,
    headers: { "X-Request-Id": "wave2-req-1" },
    body: { companyId: "co1", docType: "PO", docId: "po1",
      filename: "../../etc/passwd.pdf", mimeType: "application/pdf", contentBase64: b64(pdfBuf) } });
  ok("attachment upload traversal filename sanitised", r.status === 201
    && r.json.attachment.filename === "passwd.pdf" && !r.json.attachment.contentBase64,
    JSON.stringify(r.json.attachment || r.json));
  const attId = r.json.attachment.id;
  ok("X-Request-Id propagated to audit row (QA-11)",
    store.auditLog.some((a) => a.requestId === "wave2-req-1")
    && r.headers.get("x-request-id") === "wave2-req-1");
  r = await call("POST", "/api/p2p/attachments", { cookie: makerS.cookie,
    body: { companyId: "co1", docType: "PO", docId: "po1", filename: "fake.pdf",
      mimeType: "application/pdf", contentBase64: b64(Buffer.from("hello world")) } });
  ok("fake.pdf magic bytes rejected", r.status === 400 && /magic bytes/.test(r.json.error));
  const zipBomb = Buffer.alloc(200);
  zipBomb.writeUInt32LE(0x04034b50, 0);
  zipBomb.writeUInt32LE(0x02014b50, 100);
  zipBomb.writeUInt32LE(60 * 1024 * 1024, 124);
  r = await call("POST", "/api/p2p/attachments", { cookie: makerS.cookie,
    body: { companyId: "co1", docType: "PO", docId: "po1", filename: "bomb.xlsx",
      contentBase64: b64(zipBomb) } });
  ok("xlsx zip-bomb rejected", r.status === 413 && /zip-bomb/.test(r.json.error));
  const big = Buffer.concat([pdfBuf, Buffer.alloc(10 * 1024 * 1024 + 1)]);
  r = await call("POST", "/api/p2p/attachments", { cookie: makerS.cookie,
    body: { companyId: "co1", docType: "PO", docId: "po1", filename: "big.pdf", contentBase64: b64(big) } });
  ok("attachment >10MB rejected", r.status === 413);
  r = await call("GET", `/api/p2p/attachments/${attId}/download?companyId=co1`, { cookie: auditorS.cookie });
  ok("attachment download headers + bytes", r.status === 200 && r.buf.equals(pdfBuf)
    && /attachment; filename="passwd.pdf"/.test(r.headers.get("content-disposition") || "")
    && r.headers.get("x-content-type-options") === "nosniff");
  r = await call("GET", `/api/p2p/attachments/${attId}/download?companyId=co2`, { cookie: makerS.cookie });
  ok("attachment IDOR other company 404", r.status === 404);
  r = await call("DELETE", `/api/p2p/attachments/${attId}?companyId=co1`, { cookie: makerS.cookie });
  ok("attachment delete on approved doc blocked", r.status === 409);
  r = await call("POST", "/api/p2p/attachments", { cookie: auditorS.cookie,
    body: { companyId: "co1", docType: "PO", docId: "po1", filename: "a.pdf", contentBase64: b64(pdfBuf) } });
  ok("auditor cannot upload attachment 403", r.status === 403);

  /* delegations + SoD */
  r = await call("POST", "/api/p2p/pr/pr1/approve", { cookie: delegateS.cookie, body: {} });
  ok("non-approver without delegation 403", r.status === 403);
  r = await call("POST", "/api/p2p/delegations", { cookie: approverS.cookie,
    body: { companyId: "co1", delegateId: maker.id, docTypes: ["PR"], actions: ["approve"],
      validTo: "2099-12-31", reason: "leave cover" } });
  ok("delegation to creator created (use must still block)", r.status === 201);
  r = await call("POST", "/api/p2p/pr/pr1/approve", { cookie: makerS.cookie, body: {} });
  ok("delegation to creator cannot approve own PR (SoD)", r.status === 403);
  r = await call("POST", "/api/p2p/delegations", { cookie: approverS.cookie,
    body: { companyId: "co1", delegateId: delegate.id, docTypes: ["PR"], actions: ["approve"],
      validTo: "2099-12-31", reason: "leave cover" } });
  const delId = r.json.delegation.id;
  ok("delegation created", r.status === 201 && r.json.delegation.status === "ACTIVE");
  r = await call("POST", "/api/p2p/pr/pr1/approve", { cookie: delegateS.cookie, body: {} });
  ok("delegate approves PR + delegation.used audit", r.status === 200
    && r.json.pr.status === "APPROVED"
    && store.auditLog.some((a) => a.action === "p2p.delegation.used"));
  r = await call("POST", `/api/p2p/delegations/${delId}/revoke`, { cookie: delegateS.cookie, body: {} });
  ok("delegate cannot revoke own delegation 403", r.status === 403);
  r = await call("POST", `/api/p2p/delegations/${delId}/revoke`, { cookie: approverS.cookie, body: {} });
  ok("delegator revokes delegation", r.status === 200 && r.json.delegation.status === "REVOKED");

  /* PDFs */
  for (const [type, id] of [["PO", "po1"], ["GRN", "grn1"], ["BILL", "bill1"], ["PAYMENT", "pay1"]]) {
    r = await call("GET", `/api/p2p/documents/${type}/${id}/pdf?companyId=co1`, { cookie: auditorS.cookie });
    const text = r.buf.toString("latin1");
    ok(`${type} PDF valid header/page/total`, r.status === 200
      && text.startsWith("%PDF-") && text.includes("Page 1 of 1")
      && text.includes("Rs 71331.00") && text.includes("Generated by auditor@x.in"),
      r.status + " " + text.slice(0, 60));
  }
  r = await call("GET", "/api/p2p/documents/PO/po1/pdf?companyId=co2", { cookie: makerS.cookie });
  ok("PDF IDOR other company 404", r.status === 404);

  /* bank blind index + reveal */
  const vendorBody = { companyId: "co1", name: "Wave2 Vendor", address: "Plot 1", city: "Thane",
    state: "Maharashtra", stateCode: "27", pin: "400601", pan: "ABCDE1234F",
    gstin: "27ABCDE1234F1Z0", gstRegistrationType: "regular", paymentTermsDays: 30,
    paymentMethod: "NEFT", bankName: "HDFC", beneficiaryName: "Wave2 Vendor",
    bankAccount: "50100123456789", ifsc: "HDFC0001234", idempotencyKey: "w2-v1" };
  r = await call("POST", "/api/p2p/vendors", { cookie: makerS.cookie, body: vendorBody });
  const vendorId = r.json.vendor.id;
  const stored = store.p2pVendors.find((v) => v.id === vendorId);
  ok("bank stored encrypted + HMAC blind index, API masked/no hmac",
    r.status === 201 && !!stored.bankAccountHmac && stored.bankAccountEncrypted.startsWith("v1.")
    && !JSON.stringify(r.json).includes("50100123456789")
    && !JSON.stringify(r.json).includes(stored.bankAccountHmac));
  r = await call("POST", "/api/p2p/vendors", { cookie: makerS.cookie,
    body: { ...vendorBody, name: "Wave2 Vendor Two", idempotencyKey: "w2-v2" } });
  ok("duplicate bank V07 via blind index", r.status === 201
    && (r.json.warnings || []).some((w) => /duplicate bank account.*blind index/.test(w)),
    JSON.stringify(r.json.warnings));
  r = await call("POST", `/api/p2p/vendors/${vendorId}/bank-reveal`,
    { cookie: makerS.cookie, body: { reason: "verify" } });
  ok("maker bank reveal 403", r.status === 403);
  r = await call("POST", `/api/p2p/vendors/${vendorId}/bank-reveal`,
    { cookie: approverS.cookie, body: { reason: "payment verification" } });
  ok("approver bank reveal + audit without plaintext",
    r.status === 200 && r.json.bankAccount === "50100123456789"
    && store.auditLog.some((a) => a.action === "bank_unmasked_view"
      && !JSON.stringify(a).includes("50100123456789")));

  /* i18n parity */
  const bundles = {};
  for (const lang of ["en", "mr", "hi"]) {
    r = await call("GET", `/api/p2p/i18n/${lang}`, { cookie: auditorS.cookie });
    bundles[lang] = r.json.messages || {};
    ok(`i18n ${lang} bundle served`, r.status === 200 && Object.keys(bundles[lang]).length >= 60,
      "keys=" + Object.keys(bundles[lang]).length);
  }
  const enKeys = Object.keys(bundles.en).sort().join(",");
  ok("i18n en/mr/hi 100% key parity, no empty",
    ["mr", "hi"].every((l) => Object.keys(bundles[l]).sort().join(",") === enKeys)
    && ["en", "mr", "hi"].every((l) => Object.values(bundles[l]).every((v) => String(v).trim())));
  ok("i18n mr/hi are translated (Devanagari sample)",
    /[\u0900-\u097F]/.test(Object.values(bundles.mr).join(" "))
    && /[\u0900-\u097F]/.test(Object.values(bundles.hi).join(" ")));

  /* contracts/docs existence */
  for (const f of ["docs/FIELD_SPEC.csv", "docs/FIELD_COVERAGE.md", "docs/P2P_REPO_CONTRACTS.md",
    "docs/P2P_GAP_ANALYSIS.md", "docs/P2P_DESIGN.md", "docs/P2P_DECISIONS.md",
    "docs/TEST_REPORT.md", "openapi/p2p.yaml"]) {
    ok("doc exists " + f, fs.existsSync(path.join(__dirname, "..", f)));
  }
  const yaml = fs.readFileSync(path.join(__dirname, "..", "openapi/p2p.yaml"), "utf8");
  ok("openapi covers wave2 routes", ["/api/p2p/attachments", "/api/p2p/delegations",
    "/api/p2p/documents/{type}/{id}/pdf", "bank-reveal", "/api/p2p/i18n/{lang}"]
    .every((x) => yaml.includes(x)));

  ok("CSV formula guard incl mid-cell (QA-17)",
    csvCell("=1+1").startsWith("'") && csvCell("VND-1 · =1+1 Steel").startsWith("'")
    && csvCell("normal") === "normal");
  ok("audit chain intact", verifyAuditChain(store.auditLog).ok);

  server.close();
  console.log(`\nWave2: ${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILING:", failures.join("; ")); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
