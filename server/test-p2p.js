"use strict";
/* P2 tests: node server/test-p2p.js — in-memory adapter, same rules as PG schema v4 (multiple plants). */
const assert = require("node:assert");
const { Store, reports, verifyAuditChain } = require("./src/core");
const { createApp, createUser } = require("./src/http");
let pass = 0; const failures = [];
const ok = (name, cond, extra = "") => {
  try { assert(cond, extra); pass++; console.log("PASS", name, extra); }
  catch (e) { failures.push(name); console.log("FAIL", name, e.message); } };

async function main() {
  const store = new Store();
  store.companies.push({ id: "co1", code: "CO1", name: "Company One", framework: "AS" },
    { id: "co2", code: "CO2", name: "Company Two", framework: "AS" });
  store.ledgers.push(
    { id: "payables", companyId: "co1", name: "Trade Payables", groupName: "Sundry Creditors", root: "Liabilities", isControl: true, active: true, openingBalancePaise: 0, openingType: "Cr" },
    { id: "inventory", companyId: "co1", name: "Inventory", groupName: "Current Assets", root: "Assets", isControl: true, active: true, openingBalancePaise: 0, openingType: "Dr" });
  const pw = "Str0ng!Passw0rd";
  const admin = createUser(store, null, { email: "admin@x.in", name: "Admin", password: pw, role: "Admin", companyIds: ["co1", "co2"] });
  createUser(store, admin, { email: "maker@x.in", name: "Maker", password: pw, role: "Maker", companyIds: ["co1"] });
  createUser(store, admin, { email: "checker@x.in", name: "Checker", password: pw, role: "Checker", companyIds: ["co1"] });
  createUser(store, admin, { email: "approver@x.in", name: "Approver", password: pw, role: "Approver", companyIds: ["co1"] });
  createUser(store, admin, { email: "auditor@x.in", name: "Auditor", password: pw, role: "Auditor", companyIds: ["co1"] });
  const server = createApp(store, { secret: "test-secret" });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { cookie, body, csrf } = {}) => {
    const fromCookie = cookie && (cookie.match(/nexora_csrf=([^;]+)/) || [])[1];
    const res = await fetch(base + path, { method,
      headers: { "Content-Type": "application/json", Origin: "https://kdhuri94.github.io",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf === false ? {} : { "X-CSRF-Token": csrf || fromCookie || "" }) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})),
      setCookie: (res.headers.getSetCookie ? res.headers.getSetCookie().join("\n") : "") };
  };
  const login = async (email) => {
    const r = await call("POST", "/auth/login", { body: { email, password: pw } });
    return { ...r, cookie: (r.setCookie || "").split("\n").map((c) => c.split(";")[0]).join("; ") };
  };
  const maker = await login("maker@x.in"), checker = await login("checker@x.in");
  const approver = await login("approver@x.in"), auditor = await login("auditor@x.in");

  let r = await call("GET", "/api/p2p/vendors?companyId=co1");
  ok("unauthenticated P2P = 401", r.status === 401);
  r = await call("GET", "/api/p2p/vendors?companyId=co2", { cookie: maker.cookie });
  ok("IDOR other company = 404", r.status === 404);

  const vendorBody = { companyId: "co1", name: "Acme Steel Traders", vendorGroup: "DOMESTIC",
    address: "Plot 1, MIDC", city: "Thane", state: "Maharashtra", stateCode: "27", pin: "400601",
    pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z0", gstRegistrationType: "regular",
    msme: true, udyamNumber: "UDYAM-MH-19-0001234", msmeType: "small",
    tdsApplicable: true, tdsSection: "194C", paymentTermsDays: 30, paymentMethod: "NEFT",
    bankName: "HDFC Bank", beneficiaryName: "Acme Steel Traders",
    bankAccount: "50100123456789", ifsc: "HDFC0001234",
    reconciliationLedgerId: "payables", idempotencyKey: "vend-1" };
  r = await call("POST", "/api/p2p/vendors", { cookie: auditor.cookie, body: vendorBody });
  ok("auditor cannot create vendor = 403", r.status === 403);
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: vendorBody, csrf: false });
  ok("CSRF missing = 403", r.status === 403 && /CSRF/.test(r.json.error));
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: vendorBody });
  console.log("EVIDENCE vendor create:", r.status, JSON.stringify(r.json.vendor));
  ok("maker creates vendor pending approval, code VND-00001",
    r.status === 201 && r.json.vendor.code === "VND-00001"
    && r.json.vendor.approvalStatus === "PendingApproval" && r.json.vendor.plant === "MAIN");
  ok("bank account masked, never returned full",
    r.json.vendor.bankAccountMasked === "****6789"
    && !JSON.stringify(r.json).includes("50100123456789"));
  const vendorId = r.json.vendor.id;
  const dup = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: vendorBody });
  ok("idempotent vendor retry returns same row", dup.status === 200 && dup.json.vendor.id === vendorId
    && store.p2pVendors.length === 1);
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie,
    body: { ...vendorBody, idempotencyKey: "vend-bad", gstin: "27ABCDE1234F1Z9" } });
  ok("GSTIN checksum invalid rejected", r.status === 400 && /checksum/.test(r.json.error));
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie,
    body: { ...vendorBody, idempotencyKey: "vend-bad2", gstRegistrationType: "unregistered" } });
  ok("unregistered with GSTIN rejected (V03)", r.status === 400 && /unregistered/.test(r.json.error));
  r = await call("POST", `/api/p2p/vendors/${vendorId}/approve`, { cookie: maker.cookie, body: {} });
  ok("maker cannot approve vendor (role) 403", r.status === 403);
  r = await call("POST", `/api/p2p/vendors/${vendorId}/approve`, { cookie: checker.cookie, body: {} });
  ok("checker approves vendor", r.status === 200 && r.json.vendor.approvalStatus === "Approved");

  /* bank change: maker requests, checker cannot approve, approver can */
  r = await call("PATCH", `/api/p2p/vendors/${vendorId}`, { cookie: maker.cookie,
    body: { changes: { bankAccount: "50100987654321", ifsc: "HDFC0009999", _reason: "bank change" } } });
  ok("bank change creates change request, masked", r.status === 201
    && r.json.changeRequest.bankChange === true
    && !JSON.stringify(r.json).includes("50100987654321"));
  const crId = r.json.changeRequest.id;
  r = await call("POST", `/api/p2p/change-requests/${crId}/approve`, { cookie: checker.cookie, body: {} });
  ok("checker cannot approve bank change 403", r.status === 403 && /Approver/.test(r.json.error));
  r = await call("POST", `/api/p2p/change-requests/${crId}/approve`, { cookie: approver.cookie, body: {} });
  ok("approver approves bank change, masked ****4321",
    r.status === 200 && r.json.master.bankAccountMasked === "****4321");

  r = await call("POST", "/api/p2p/items", { cookie: maker.cookie, body: {
    companyId: "co1", name: "Cement 53 Grade", type: "project_material",
    baseUom: "BAG", purchaseUom: "BAG", materialGroup: "CEMENT", hsnSac: "252329",
    gstRatePercent: "28", itcEligibility: "partial", itcPercent: "20",
    valuationMethod: "weighted_average", defaultGlLedgerId: "inventory",
    storageLocation: "SITE-STORE", preferredVendorId: vendorId, idempotencyKey: "item-1" } });
  console.log("EVIDENCE item create:", r.status, JSON.stringify(r.json.item));
  ok("maker creates item ITM-00001 default branch MAIN", r.status === 201
    && r.json.item.code === "ITM-00001" && r.json.item.plant === "MAIN"
    && r.json.item.itcPercent === "20");
  r = await call("POST", "/api/p2p/items", { cookie: maker.cookie, body: {
    companyId: "co1", name: "Bad", type: "stock", materialGroup: "X",
    hsnSac: "1234", gstRatePercent: "18", itcEligibility: "partial" } });
  ok("partial ITC without percent rejected", r.status === 400);

  /* multiple plants/branches (master spec) */
  r = await call("POST", "/api/p2p/branches", { cookie: maker.cookie, body: {
    companyId: "co1", code: "PUNE", name: "Pune Plant", state: "Maharashtra",
    stateCode: "27", pin: "411001", gstin: "27ABCDE1234F2ZZ" } });
  ok("maker cannot create branch (config write) 403", r.status === 403);
  r = await call("POST", "/api/p2p/branches", { cookie: approver.cookie, body: {
    companyId: "co1", code: "PUNE", name: "Pune Plant", address: "Plot 9, Chakan",
    city: "Pune", state: "Maharashtra", stateCode: "27", pin: "411001",
    gstin: "27ABCDE1234F2ZZ", idempotencyKey: "br-pune" } });
  console.log("EVIDENCE branch create:", r.status, JSON.stringify(r.json.branch));
  ok("approver creates PUNE branch with own GSTIN", r.status === 201
    && r.json.branch.code === "PUNE" && r.json.branch.gstin === "27ABCDE1234F2ZZ");
  const puneId = r.json.branch.id;
  r = await call("POST", "/api/p2p/branches", { cookie: approver.cookie, body: {
    companyId: "co1", code: "DELHI", name: "Delhi Plant", state: "Delhi",
    stateCode: "07", pin: "110001", gstin: "27ABCDE1234F2ZZ" } });
  ok("branch GSTIN state mismatch rejected", r.status === 400 && /state code/.test(r.json.error));
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: {
    ...vendorBody, idempotencyKey: "vend-pune", name: "Pune Vendor", branchId: puneId } });
  ok("vendor created in PUNE branch", r.status === 201
    && r.json.vendor.branchId === puneId && r.json.vendor.plant === "PUNE");
  r = await call("GET", "/api/p2p/vendors?companyId=co1&branchId=" + puneId, { cookie: auditor.cookie });
  ok("vendor list filtered by branch", r.status === 200 && r.json.total === 1
    && r.json.plants.includes("PUNE"));
  r = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: {
    ...vendorBody, idempotencyKey: "vend-badbranch", branchId: "NOPE" } });
  ok("unknown branch rejected", r.status === 400 && /Unknown branch/.test(r.json.error));
  r = await call("GET", "/api/p2p/branches?companyId=co2", { cookie: maker.cookie });
  ok("branch IDOR other company = 404", r.status === 404);

  r = await call("POST", "/api/p2p/config/seed-defaults", { cookie: maker.cookie, body: { companyId: "co1" } });
  ok("maker cannot write config 403", r.status === 403);
  r = await call("POST", "/api/p2p/config/seed-defaults", { cookie: approver.cookie, body: { companyId: "co1" } });
  ok("approver seeds numbering/tolerance/approval defaults", r.status === 200 && r.json.created > 0,
    "created=" + r.json.created);
  const again = await call("POST", "/api/p2p/config/seed-defaults", { cookie: approver.cookie, body: { companyId: "co1" } });
  ok("seed defaults idempotent", again.json.created === 0);
  r = await call("GET", "/api/p2p/config?companyId=co1", { cookie: auditor.cookie });
  const priceVar = r.json.tolerances.find((t) => t.toleranceKey === "PRICE_VAR");
  ok("config readable by auditor, PRICE_VAR 2% + ₹500",
    r.status === 200 && String(priceVar.percent) === "2" && priceVar.amountPaise === 50000
    && r.json.numbering.some((n) => n.docType === "PO")
    && r.json.approvalRules.some((a) => a.docType === "VENDOR_BANK" && a.approverRole === "Approver"));
  ok("numbering seeded per branch (MAIN + PUNE PO series)",
    r.json.numbering.filter((n) => n.docType === "PO").length === 2
    && r.json.branches.length === 2);
  r = await call("POST", "/api/p2p/config/tolerances", { cookie: approver.cookie, body: {
    companyId: "co1", toleranceKey: "PRICE_VAR", percent: "1.5", amountPaise: 25000 } });
  ok("tolerance master editable (not hard-coded)", r.status === 200 && String(r.json.row.percent) === "1.5");
  r = await call("POST", "/api/p2p/config/numbering", { cookie: approver.cookie, body: {
    companyId: "co1", docType: "VENDOR", prefix: "VND-", nextNumber: 1 } });
  ok("numbering cannot move backwards", r.status === 409);

  const list = await call("GET", "/api/p2p/vendors?companyId=co1&q=acme", { cookie: auditor.cookie });
  ok("vendor list search + pagination shape", list.status === 200 && list.json.total === 1
    && list.json.rows[0].bankAccountMasked === "****4321");
  ok("audit chain verifies incl. P2P events", verifyAuditChain(store.auditLog).ok
    && store.auditLog.some((a) => a.action === "p2p.vendor.create")
    && !JSON.stringify(store.auditLog).includes("50100123456789"));
  const rep = reports(store, "co1");
  ok("whole-DB Dr = Cr unaffected by masters",
    rep.trialBalance.totalDebitPaise === rep.trialBalance.totalCreditPaise);
  server.close();
  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILING:", failures.join(", ")); process.exit(1); }
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
