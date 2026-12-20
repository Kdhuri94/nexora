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

  /* ===== P3: PR & PO linked documents ===== */
  r = await call("GET", "/api/p2p/items?companyId=co1", { cookie: maker.cookie });
  const itemId = r.json.rows[0].id;
  r = await call("POST", "/api/p2p/budgets", { cookie: approver.cookie, body: {
    companyId: "co1", projectId: "proj-classique", amountPaise: 10000000, hardStop: true } });
  ok("budget master created (Approver)", r.status === 201);
  r = await call("POST", "/api/p2p/pr", { cookie: auditor.cookie, body: { companyId: "co1", items: [] } });
  ok("auditor cannot create PR 403", r.status === 403);
  r = await call("POST", "/api/p2p/pr", { cookie: maker.cookie, body: {
    companyId: "co1", docType: "PR-PRJ", projectId: "proj-classique", idempotencyKey: "pr-1",
    items: [{ itemId, qty: "200", uom: "BAG", requiredBy: "2027-01-15",
      accountAssignmentCat: "PROJECT", estimatedPricePaise: 40000 }] } });
  console.log("EVIDENCE PR create:", r.status, JSON.stringify(r.json.pr));
  ok("PR draft with tmp number, estimate 200xRs400", r.status === 201
    && r.json.pr.status === "DRAFT" && r.json.pr.number === null
    && r.json.pr.totalEstimatedPaise === 8000000);
  const prId = r.json.pr.id, prItemId = r.json.pr.items[0].id;
  r = await call("POST", `/api/p2p/pr/${prId}/approve`, { cookie: approver.cookie, body: {} });
  ok("approve draft PR blocked 409", r.status === 409);
  r = await call("POST", `/api/p2p/pr/${prId}/submit`, { cookie: maker.cookie, body: {} });
  ok("PR submit allocates gapless number", r.status === 200
    && /^PR\/\d{4}-\d{2}\/00001$/.test(r.json.pr.number), r.json.pr.number);
  r = await call("POST", `/api/p2p/pr/${prId}/approve`, { cookie: maker.cookie, body: {} });
  ok("maker cannot approve PR (role/SoD) 403", r.status === 403);
  r = await call("POST", `/api/p2p/pr/${prId}/approve`, { cookie: checker.cookie, body: {} });
  ok("checker cannot approve PR (rule=Approver) 403", r.status === 403 && /Approver/.test(r.json.error));
  r = await call("POST", `/api/p2p/pr/${prId}/approve`, { cookie: approver.cookie, body: {} });
  ok("approver approves PR", r.status === 200 && r.json.pr.status === "APPROVED");
  r = await call("GET", "/api/p2p/pr/open-items?companyId=co1", { cookie: maker.cookie });
  ok("open PR items picker shows 200 BAG", r.status === 200 && r.json.total === 1
    && r.json.rows[0].openQty === "200" && r.json.rows[0].prItemId === prItemId);
  /* PO 150 x Rs403, GST 18% intra-state (vendor 27, branch MAIN state null->IGST? MAIN legacy no state) */
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, projectId: "proj-classique",
    idempotencyKey: "po-1",
    items: [{ prItemId, itemId, qty: "150", uom: "BAG", deliveryDate: "2027-01-20",
      netPricePaise: 40300, gstRatePercent: "18", accountAssignmentCat: "PROJECT" }] } });
  console.log("EVIDENCE PO create:", r.status, JSON.stringify(r.json.po));
  ok("PO linked pr_item_id, taxable 60450.00", r.status === 201
    && r.json.po.items[0].prItemId === prItemId && r.json.po.taxablePaise === 6045000);
  ok("PO GST intra-state CGST+SGST split (PUNE 27 = vendor 27)",
    r.json.po.cgstPaise === 544050 && r.json.po.sgstPaise === 544050
    && r.json.po.igstPaise === 0 && r.json.po.totalPaise === 7133100
    && /CGST\+SGST/.test(r.json.po.posRuleUsed));
  const poId = r.json.po.id;
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId,
    items: [{ prItemId, itemId, qty: "100", deliveryDate: "2027-01-20",
      netPricePaise: 40300, gstRatePercent: "18" }] } });
  ok("PO qty exceeding open PR qty blocked 422 (P03)", r.status === 422 && /open PR/.test(r.json.error));
  r = await call("GET", "/api/p2p/pr/open-items?companyId=co1", { cookie: maker.cookie });
  ok("open PR qty now 50 after PO reservation", r.json.rows[0].openQty === "50");
  r = await call("POST", `/api/p2p/po/${poId}/submit`, { cookie: maker.cookie, body: {} });
  ok("PO submit allocates number", r.status === 200 && /^PO\/\d{4}-\d{2}\/00001$/.test(r.json.po.number),
    r.json.po.number);
  r = await call("POST", `/api/p2p/po/${poId}/approve`, { cookie: maker.cookie, body: {} });
  ok("creator cannot approve own PO 403 SoD", r.status === 403);
  r = await call("POST", `/api/p2p/po/${poId}/approve`, { cookie: approver.cookie, body: {} });
  ok("approver approves PO within budget", r.status === 200 && r.json.po.status === "APPROVED");
  r = await call("GET", `/api/p2p/pr/${prId}`, { cookie: auditor.cookie });
  ok("PR partially ordered 150/200", r.json.pr.status === "PARTIALLY_ORDERED"
    && r.json.pr.items[0].orderedQty === "150" && r.json.pr.items[0].openQty === "50");
  r = await call("GET", "/api/p2p/po/open-items?companyId=co1&vendorId=" + vendorId, { cookie: maker.cookie });
  ok("open PO items picker for GRN (P4)", r.status === 200 && r.json.total === 1
    && r.json.rows[0].openQty === "150");
  r = await call("GET", `/api/p2p/documents/PO/${poId}/flow?companyId=co1`, { cookie: auditor.cookie });
  ok("document flow PR->PO", r.status === 200 && r.json.nodes.length === 2 && r.json.edges.length === 1);
  /* budget hard stop: second PO over budget */
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, projectId: "proj-classique",
    items: [{ itemId, qty: "100", deliveryDate: "2027-01-20",
      netPricePaise: 40300, gstRatePercent: "18", accountAssignmentCat: "PROJECT" }] } });
  const po2Id = r.json.po.id;
  await call("POST", `/api/p2p/po/${po2Id}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/po/${po2Id}/approve`, { cookie: approver.cookie, body: {} });
  ok("budget hard-stop blocks PO approval 422", r.status === 422 && /Budget/.test(r.json.error));
  await call("POST", `/api/p2p/po/${po2Id}/cancel`, { cookie: maker.cookie, body: { reason: "over budget" } });
  /* versioning: edit approved PO -> REVISION_PENDING + snapshot */
  r = await call("PATCH", `/api/p2p/po/${poId}`, { cookie: maker.cookie, body: {
    changeReason: "price correction",
    items: [{ prItemId, itemId, qty: "150", uom: "BAG", deliveryDate: "2027-01-22",
      netPricePaise: 40000, gstRatePercent: "18", accountAssignmentCat: "PROJECT" }] } });
  ok("approved PO edit -> REVISION_PENDING v2", r.status === 200
    && r.json.po.status === "REVISION_PENDING" && r.json.po.versionNo === 2
    && r.json.po.taxablePaise === 6000000);
  r = await call("GET", `/api/p2p/po/${poId}/versions`, { cookie: auditor.cookie });
  ok("PO version snapshot saved", r.status === 200 && r.json.rows.length === 1
    && r.json.rows[0].snapshot.totalPaise === 7133100);
  await call("POST", `/api/p2p/po/${poId}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/po/${poId}/approve`, { cookie: approver.cookie, body: {} });
  ok("revised PO re-approved", r.status === 200 && r.json.po.status === "APPROVED");
  r = await call("POST", `/api/p2p/po/${poId}/send`, { cookie: maker.cookie, body: {} });
  ok("PO sent to vendor", r.status === 200 && r.json.po.status === "SENT");
  r = await call("POST", `/api/p2p/po/${poId}/short-close`, { cookie: approver.cookie,
    body: { reason: "site complete", releasePrQty: true } });
  console.log("EVIDENCE short-close:", r.status, JSON.stringify(r.json));
  ok("PO short-closed with reason", r.status === 200 && r.json.po.status === "SHORT_CLOSED");
  r = await call("GET", "/api/p2p/pr/open-items?companyId=co1", { cookie: maker.cookie });
  ok("short-close releases PR qty back to open", r.json.rows[0].openQty === "200");
  r = await call("GET", "/api/p2p/pr?companyId=co2", { cookie: maker.cookie });
  ok("PR IDOR other company 404", r.status === 404);


  /* ===== P4: GRN / SES-RA / inventory MAP / GL posting ===== */
  store.ledgers.push(
    { id: "grni", companyId: "co1", name: "GRNI - Goods Received Not Invoiced", groupName: "Current Liabilities", root: "Liabilities", isControl: true, active: true, openingBalancePaise: 0, openingType: "Cr" },
    { id: "wip", companyId: "co1", name: "Inventory / WIP", groupName: "Current Assets", root: "Assets", isControl: true, active: true, openingBalancePaise: 0, openingType: "Dr" });
  // stock item (STOCK cat) + PO 200 x Rs400 (taxable 80000)
  r = await call("POST", "/api/p2p/items", { cookie: maker.cookie, body: {
    companyId: "co1", name: "Steel TMT 12mm", type: "stock", materialGroup: "STEEL",
    hsnSac: "721420", gstRatePercent: "18", baseUom: "KG", purchaseUom: "KG",
    storageLocation: "SITE-STORE", idempotencyKey: "item-steel" } });
  const steelId = r.json.item.id;
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, idempotencyKey: "po-grn",
    items: [{ itemId: steelId, qty: "200", uom: "KG", deliveryDate: "2026-12-18",
      netPricePaise: 40000, gstRatePercent: "18", accountAssignmentCat: "STOCK",
      storageLocation: "SITE-STORE" }] } });
  const poGrnId = r.json.po.id, poGrnItemId = r.json.po.items[0].id;
  await call("POST", `/api/p2p/po/${poGrnId}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/po/${poGrnId}/approve`, { cookie: approver.cookie, body: {} });
  ok("P4 PO approved for GRN", r.status === 200 && r.json.po.status === "APPROVED");
  r = await call("POST", "/api/p2p/grn", { cookie: auditor.cookie, body: { companyId: "co1",
    challanNo: "CH-1", items: [{ poItemId: poGrnItemId, receivedQty: "150", acceptedQty: "140", rejectedQty: "10", rejectionReason: "damaged" }] } });
  ok("auditor cannot create GRN 403", r.status === 403);
  r = await call("POST", "/api/p2p/grn", { cookie: maker.cookie, body: { companyId: "co1",
    challanNo: "CH-BAD", items: [{ poItemId: poGrnItemId, receivedQty: "150", acceptedQty: "140", rejectedQty: "5" }] } });
  ok("accepted+rejected != received blocked (G03)", r.status === 400 && /equal receivedQty/.test(r.json.error));
  r = await call("POST", "/api/p2p/grn", { cookie: maker.cookie, body: { companyId: "co1",
    challanNo: "CH-1", docDate: "2026-12-18", postingDate: "2026-12-19", vehicleNo: "mh12 ab1234",
    idempotencyKey: "grn-1",
    items: [{ poItemId: poGrnItemId, receivedQty: "150", acceptedQty: "140", rejectedQty: "10",
      rejectionReason: "damaged bags", storageLocation: "SITE-STORE" }] } });
  console.log("EVIDENCE GRN create:", r.status, JSON.stringify(r.json.grn));
  ok("GRN draft linked PO item, value accepted-only 140xRs400=56000",
    r.status === 201 && r.json.grn.status === "DRAFT" && r.json.grn.totalValuePaise === 5600000
    && r.json.grn.items[0].poItemId === poGrnItemId && r.json.grn.vehicleNo === "MH12AB1234");
  const grnId = r.json.grn.id;
  r = await call("POST", `/api/p2p/grn/${grnId}/post`, { cookie: maker.cookie, body: {} });
  console.log("EVIDENCE GRN post:", r.status, JSON.stringify(r.json.grn));
  ok("GRN posted, gapless number + voucher", r.status === 200
    && /^GRN\/\d{4}-\d{2}\/00001$/.test(r.json.grn.number) && !!r.json.grn.voucherId);
  const jl = store.journalLines.filter((l) => l.voucherId === r.json.grn.voucherId);
  ok("GRN GL Dr Inventory 56000 / Cr GRNI 56000 (central engine)",
    jl.length === 2 && jl.some((l) => l.debitPaise === 5600000)
    && jl.some((l) => l.creditPaise === 5600000 && l.ledgerId === "grni"));
  r = await call("GET", "/api/p2p/inventory?companyId=co1", { cookie: auditor.cookie });
  ok("inventory MAP qty 140 value 56000 MAP Rs400",
    r.status === 200 && r.json.rows[0].qtyOnHand === "140"
    && r.json.rows[0].valuePaise === 5600000 && r.json.rows[0].mapPaisePerUnit === 40000);
  r = await call("GET", "/api/p2p/po/open-items?companyId=co1&vendorId=" + vendorId, { cookie: maker.cookie });
  ok("open PO qty 60 after partial GRN", r.json.rows.some((x) => x.poItemId === poGrnItemId && x.openQty === "60"));
  // over-delivery: 60 open, tol 5% of 200=210 limit, accept 80 -> 220 blocked
  r = await call("POST", "/api/p2p/grn", { cookie: maker.cookie, body: { companyId: "co1",
    challanNo: "CH-OVER", items: [{ poItemId: poGrnItemId, receivedQty: "80", acceptedQty: "80", rejectedQty: "0" }] } });
  ok("over-delivery beyond 5% tolerance blocked 422 (G02)", r.status === 422 && /tolerance/.test(r.json.error));
  r = await call("POST", "/api/p2p/grn", { cookie: maker.cookie, body: { companyId: "co1",
    challanNo: "CH-2", docDate: "2026-12-19", postingDate: "2026-12-19", idempotencyKey: "grn-2",
    items: [{ poItemId: poGrnItemId, receivedQty: "60", acceptedQty: "60", rejectedQty: "0",
      storageLocation: "SITE-STORE" }] } });
  const grn2Id = r.json.grn.id;
  r = await call("POST", `/api/p2p/grn/${grn2Id}/post`, { cookie: maker.cookie, body: {} });
  ok("second partial GRN posted, PO fully received", r.status === 200
    && store.p2pPoItems.find((i) => i.id === poGrnItemId).status === "FULLY_RECEIVED");
  r = await call("GET", "/api/p2p/inventory?companyId=co1", { cookie: auditor.cookie });
  ok("inventory MAP after full receipt qty 200 value 80000",
    r.json.rows[0].qtyOnHand === "200" && r.json.rows[0].valuePaise === 8000000);
  // reverse second GRN
  r = await call("POST", `/api/p2p/grn/${grn2Id}/reverse`, { cookie: maker.cookie, body: { reason: "wrong qty" } });
  ok("maker cannot reverse GRN (approve role) 403", r.status === 403);
  r = await call("POST", `/api/p2p/grn/${grn2Id}/reverse`, { cookie: approver.cookie, body: { reason: "wrong qty" } });
  console.log("EVIDENCE GRN reverse:", r.status, JSON.stringify(r.json.grn));
  ok("GRN reversed with linked GRN-REV + reversal voucher", r.status === 200
    && r.json.grn.status === "REVERSED" && r.json.reversal.docType === "GRN-REV"
    && !!r.json.reversal.voucherId);
  r = await call("GET", "/api/p2p/inventory?companyId=co1", { cookie: auditor.cookie });
  ok("inventory restored qty 140 after reversal", r.json.rows[0].qtyOnHand === "140"
    && r.json.rows[0].valuePaise === 5600000);
  r = await call("GET", "/api/p2p/grn?companyId=co2", { cookie: maker.cookie });
  ok("GRN IDOR other company 404", r.status === 404);
  r = await call("GET", `/api/p2p/documents/PO/${poGrnId}/flow?companyId=co1`, { cookie: auditor.cookie });
  ok("document flow PO->GRN nodes", r.status === 200
    && r.json.nodes.some((n) => n.type === "GRN"));

  /* SES / RA with MB + FIM */
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, docType: "PO-SVC",
    projectId: "proj-wo", idempotencyKey: "po-wo",
    items: [{ itemId, qty: "10", uom: "NOS", deliveryDate: "2026-12-31",
      netPricePaise: 10000000, gstRatePercent: "18", accountAssignmentCat: "PROJECT",
      projectId: "proj-wo", shortText: "RCC work BOQ" }] } });
  const woId = r.json.po.id, woItemId = r.json.po.items[0].id;
  await call("POST", `/api/p2p/po/${woId}/submit`, { cookie: maker.cookie, body: {} });
  await call("POST", `/api/p2p/po/${woId}/approve`, { cookie: approver.cookie, body: {} });
  r = await call("POST", "/api/p2p/ses", { cookie: maker.cookie, body: { companyId: "co1",
    docType: "SES-RA", periodFrom: "2026-12-01", periodTo: "2026-12-15",
    measurementRef: "MB-42", idempotencyKey: "ses-1",
    items: [{ poItemId: woItemId, thisQty: "4", completionPercent: "40",
      fimIssuedQty: "100", fimReturnedQty: "10", fimWastageQty: "5", fimRecoveryPaise: 500000,
      measurements: [{ location: "Slab L1", nos: 2, length: 5, breadth: 4, height: 0.5, unit: "CUM",
        measuredBy: "Site Eng", checkedBy: "PM", date: "2026-12-15" }] }] } });
  console.log("EVIDENCE SES create:", r.status, JSON.stringify(r.json.ses));
  ok("SES-RA draft RA-1 cumulative 4/10 value Rs4,00,000 MB computed 20",
    r.status === 201 && r.json.ses.raSeq === 1 && r.json.ses.totalValuePaise === 40000000
    && r.json.ses.items[0].upToDateQty === "4" && r.json.ses.items[0].balanceQty === "6"
    && r.json.ses.measurements[0].computedQty === "20");
  const sesId = r.json.ses.id;
  r = await call("POST", `/api/p2p/ses/${sesId}/post`, { cookie: maker.cookie, body: {} });
  ok("SES post before certify/accept blocked 409", r.status === 409);
  await call("POST", `/api/p2p/ses/${sesId}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/ses/${sesId}/certify`, { cookie: maker.cookie, body: {} });
  ok("creator cannot certify SES 403", r.status === 403);
  r = await call("POST", `/api/p2p/ses/${sesId}/certify`, { cookie: checker.cookie, body: {} });
  ok("checker certifies SES", r.status === 200 && r.json.ses.status === "CERTIFIED");
  r = await call("POST", `/api/p2p/ses/${sesId}/accept`, { cookie: checker.cookie, body: {} });
  ok("certifier cannot accept SES 403 SoD", r.status === 403);
  r = await call("POST", `/api/p2p/ses/${sesId}/accept`, { cookie: approver.cookie, body: {} });
  ok("approver accepts SES", r.status === 200 && r.json.ses.status === "ACCEPTED");
  r = await call("POST", `/api/p2p/ses/${sesId}/post`, { cookie: maker.cookie, body: {} });
  console.log("EVIDENCE SES post:", r.status, JSON.stringify(r.json.ses));
  ok("SES posted number + voucher Dr WIP / Cr GRNI Rs4,00,000", r.status === 200
    && /^SES\/\d{4}-\d{2}\/00001$/.test(r.json.ses.number) && !!r.json.ses.voucherId
    && store.journalLines.some((l) => l.voucherId === r.json.ses.voucherId
      && l.ledgerId === "wip" && l.debitPaise === 40000000));
  r = await call("GET", `/api/p2p/po/${woId}/fim-reconciliation?companyId=co1`, { cookie: auditor.cookie });
  ok("FIM reconciliation issued 100 returned 10 wastage 5 recovery Rs5,000",
    r.status === 200 && r.json.fimIssuedQty === "100" && r.json.fimReturnedQty === "10"
    && r.json.fimWastageQty === "5" && r.json.fimRecoveryPaise === 500000);
  r = await call("POST", "/api/p2p/ses", { cookie: maker.cookie, body: { companyId: "co1",
    docType: "SES-RA", periodFrom: "2026-12-16", periodTo: "2026-12-31",
    items: [{ poItemId: woItemId, thisQty: "1" }] } });
  ok("RA without MB ref blocked (S04)", r.status === 400 && /measurementRef/.test(r.json.error));


  /* ===== P5 Vendor Bill: fixtures J.1a/J.1b/J.2 + TDS J.5 ===== */
  await call("POST", "/api/p2p/config/tolerances", { cookie: approver.cookie, body: {
    companyId: "co1", toleranceKey: "PRICE_VAR", percent: "2", amountPaise: 50000 } });
  await call("POST", "/api/p2p/config/tolerances", { cookie: approver.cookie, body: {
    companyId: "co1", toleranceKey: "DATE_VAR", days: 30 } });
  r = await call("POST", "/api/p2p/config/tds-sections", { cookie: approver.cookie, body: {
    companyId: "co1", section: "194C", nature: "Contractor", ratePercent: "2",
    thresholdPaise: 0, thresholdMode: "RETROACTIVE", effectiveFrom: "2026-04-01" } });
  ok("TDS section master created (editable, not hard-coded)", r.status === 200
    && r.json.row.ratePercent === "2");
  const mkPoGrn = async (tag, qty, pricePaise, grnQty) => {
    let x = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
      companyId: "co1", vendorId, branchId: puneId, idempotencyKey: "po-" + tag,
      items: [{ itemId: steelId, qty: String(qty), uom: "KG", deliveryDate: "2026-12-10",
        netPricePaise: pricePaise, gstRatePercent: "18", accountAssignmentCat: "STOCK",
        storageLocation: "SITE-STORE" }] } });
    const poId = x.json.po.id, poItemId = x.json.po.items[0].id;
    await call("POST", `/api/p2p/po/${poId}/submit`, { cookie: maker.cookie, body: {} });
    await call("POST", `/api/p2p/po/${poId}/approve`, { cookie: approver.cookie, body: {} });
    x = await call("POST", "/api/p2p/grn", { cookie: maker.cookie, body: { companyId: "co1",
      branchId: puneId, challanNo: "CH-" + tag, docDate: "2026-12-10", postingDate: "2026-12-10",
      idempotencyKey: "grn-" + tag,
      items: [{ poItemId, receivedQty: String(grnQty), acceptedQty: String(grnQty), rejectedQty: "0" }] } });
    const grnId2 = x.json.grn.id, grnItemId = x.json.grn.items[0].id;
    await call("POST", `/api/p2p/grn/${grnId2}/post`, { cookie: maker.cookie, body: {} });
    return { poId, poItemId, grnId: grnId2, grnItemId };
  };
  // J.1a: PO 200x400, GRN 150, bill 150x403 variance 450 <= min(2% ,500) clean
  const j1 = await mkPoGrn("j1a", 200, 40000, 150);
  r = await call("GET", `/api/p2p/bills/open-items?companyId=co1&vendorId=${vendorId}`,
    { cookie: auditor.cookie });
  ok("open billable GRN item qty 150", r.status === 200
    && r.json.rows.some((x) => x.grnItemId === j1.grnItemId && x.openQty === "150"));
  const j1Body = { companyId: "co1", vendorId, branchId: puneId, vendorInvoiceNo: "INV-J1A",
    vendorInvoiceDate: "2026-12-10", postingDate: "2026-12-12", tdsApplicable: false,
    enteredGrossPaise: 7133100, idempotencyKey: "bill-j1a",
    items: [{ grnItemId: j1.grnItemId, qty: "150", unitPricePaise: 40300 }] };
  r = await call("POST", "/api/p2p/bills/simulate", { cookie: maker.cookie, body: j1Body });
  console.log("EVIDENCE J.1a simulate:", r.status, JSON.stringify(r.json.totals));
  ok("J.1a simulate clean, taxable 60450 CGST/SGST 5440.50 total 71331",
    r.status === 200 && r.json.willBlock === false && r.json.totals.basicPaise === 6045000
    && r.json.totals.cgstPaise === 544050 && r.json.totals.sgstPaise === 544050
    && r.json.totals.grossPaise === 7133100 && r.json.totals.variancePaise === 45000);
  ok("simulate does not persist bill", !store.p2pBills.some((b) => b.vendorInvoiceNo === "INV-J1A"));
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: j1Body });
  const j1BillId = r.json.bill.id;
  ok("J.1a bill draft created", r.status === 201 && r.json.bill.status === "DRAFT");
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie,
    body: { ...j1Body, idempotencyKey: "bill-j1a-dup" } });
  ok("duplicate vendor invoice blocked B01a 409", r.status === 409 && /Duplicate/.test(r.json.error));
  r = await call("POST", `/api/p2p/bills/${j1BillId}/post`, { cookie: maker.cookie, body: {} });
  console.log("EVIDENCE J.1a post:", r.status, JSON.stringify(r.json.bill));
  const j1Lines = store.journalLines.filter((l) => l.voucherId === r.json.bill.voucherId);
  const j1Name = (id) => (store.ledgers.find((l) => l.id === id) || {}).name;
  ok("J.1a posted clean PB number, Dr GRNI 60000 + PriceDiff 450 + Input GST, Cr Payables 71331",
    r.status === 200 && r.json.bill.status === "POSTED" && /^PB\//.test(r.json.bill.number)
    && j1Lines.some((l) => /GRNI/.test(j1Name(l.ledgerId)) && l.debitPaise === 6000000)
    && j1Lines.some((l) => /Price Variance/.test(j1Name(l.ledgerId)) && l.debitPaise === 45000)
    && j1Lines.some((l) => j1Name(l.ledgerId) === "Input CGST" && l.debitPaise === 544050)
    && j1Lines.some((l) => j1Name(l.ledgerId) === "Trade Payables" && l.creditPaise === 7133100));
  ok("J.1a GRN/PO invoiced qty updated 150",
    store.p2pGrnItems.find((i) => i.id === j1.grnItemId).invoicedQty === "150"
    && store.p2pPoItems.find((i) => i.id === j1.poItemId).invoicedQty === "150");
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: { ...j1Body,
    vendorInvoiceNo: "INV-J1A-2", idempotencyKey: "bill-j1a-2" } });
  ok("bill qty beyond open GRN qty blocked B03 422", r.status === 422 && /open qty/.test(r.json.error));
  r = await call("GET", "/api/p2p/bills?companyId=co2", { cookie: maker.cookie });
  ok("bill IDOR other company 404", r.status === 404);
  r = await call("GET", "/api/p2p/bills/open-for-payment?companyId=co1", { cookie: auditor.cookie });
  ok("open-for-payment includes J.1a net 71331", r.status === 200
    && r.json.rows.some((x) => x.id === j1BillId && x.openPaise === 7133100));
  r = await call("GET", `/api/p2p/documents/BILL/${j1BillId}/flow?companyId=co1`, { cookie: auditor.cookie });
  ok("document flow BILL->GRN/PO nodes", r.status === 200
    && r.json.nodes.some((n) => n.type === "GRN") && r.json.nodes.some((n) => n.type === "PO"));

  // J.1b: bill 150x405 variance 750 > 500 cap -> POSTED_BLOCKED PRICE, release SoD
  const j1b = await mkPoGrn("j1b", 200, 40000, 150);
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, vendorInvoiceNo: "INV-J1B",
    vendorInvoiceDate: "2026-12-10", postingDate: "2026-12-12", tdsApplicable: false,
    idempotencyKey: "bill-j1b",
    items: [{ grnItemId: j1b.grnItemId, qty: "150", unitPricePaise: 40500 }] } });
  const j1bBillId = r.json.bill.id;
  ok("J.1b draft willBlock PRICE variance 750 gross 71685", r.status === 201
    && r.json.willBlock === true && r.json.bill.variancePaise === 75000
    && r.json.bill.grossPaise === 7168500);
  r = await call("POST", `/api/p2p/bills/${j1bBillId}/post`, { cookie: approver.cookie, body: {} });
  ok("J.1b POSTED_BLOCKED with PRICE reason", r.status === 200
    && r.json.bill.status === "POSTED_BLOCKED" && r.json.bill.blockReasons.includes("PRICE"));
  r = await call("GET", "/api/p2p/bills/open-for-payment?companyId=co1", { cookie: auditor.cookie });
  ok("blocked bill excluded from open-for-payment", !r.json.rows.some((x) => x.id === j1bBillId));
  r = await call("POST", `/api/p2p/bills/${j1bBillId}/release`,
    { cookie: approver.cookie, body: { reason: "rate approved" } });
  ok("poster cannot release own blocked bill SoD 403", r.status === 403);
  r = await call("POST", `/api/p2p/bills/${j1bBillId}/release`,
    { cookie: maker.cookie, body: { reason: "x" } });
  ok("maker cannot release blocked bill 403", r.status === 403);
  // second approver via admin login
  const adm = await login("admin@x.in");
  r = await call("POST", `/api/p2p/bills/${j1bBillId}/release`,
    { cookie: adm.cookie, body: { reason: "Rate revision approved by purchase head" } });
  ok("admin releases blocked bill with reason", r.status === 200 && r.json.bill.status === "RELEASED"
    && !!r.json.bill.releaseReason);

  // J.2: WO 10,00,000, RA SES 2,00,000, retention 5%, advance recovery 20,000,
  // TDS 2% on base 1,80,000 = 3,600, net 2,02,400
  r = await call("POST", "/api/p2p/po", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, docType: "PO-PRJ", projectId: "proj-j2",
    idempotencyKey: "po-j2",
    items: [{ qty: "1", uom: "JOB", deliveryDate: "2027-03-31", netPricePaise: 100000000,
      gstRatePercent: "18", accountAssignmentCat: "PROJECT", projectId: "proj-j2",
      shortText: "RCC work order J2" }] } });
  console.log("EVIDENCE J.2 PO:", r.status, JSON.stringify(r.json));
  const j2PoId = r.json.po.id, j2PoItemId = r.json.po.items[0].id;
  await call("POST", `/api/p2p/po/${j2PoId}/submit`, { cookie: maker.cookie, body: {} });
  await call("POST", `/api/p2p/po/${j2PoId}/approve`, { cookie: approver.cookie, body: {} });
  r = await call("POST", "/api/p2p/ses", { cookie: maker.cookie, body: { companyId: "co1",
    branchId: puneId, docType: "SES-RA", periodFrom: "2026-12-01", periodTo: "2026-12-15",
    measurementRef: "MB-J2", docDate: "2026-12-15", postingDate: "2026-12-15",
    idempotencyKey: "ses-j2",
    items: [{ poItemId: j2PoItemId, thisQty: "0.2", ratePaise: 100000000 }] } });
  const j2SesId = r.json.ses.id, j2SesItemId = r.json.ses.items[0].id;
  ok("J.2 RA SES value Rs2,00,000", r.status === 201 && r.json.ses.totalValuePaise === 20000000);
  await call("POST", `/api/p2p/ses/${j2SesId}/submit`, { cookie: maker.cookie, body: {} });
  await call("POST", `/api/p2p/ses/${j2SesId}/certify`, { cookie: checker.cookie, body: {} });
  await call("POST", `/api/p2p/ses/${j2SesId}/accept`, { cookie: approver.cookie, body: {} });
  r = await call("POST", `/api/p2p/ses/${j2SesId}/post`, { cookie: maker.cookie, body: {} });
  ok("J.2 SES posted", r.status === 200 && r.json.ses.status === "POSTED");
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, vendorInvoiceNo: "RA-J2-1",
    vendorInvoiceDate: "2026-12-15", postingDate: "2026-12-16",
    retentionPercent: "5", advanceRecoveryPaise: 2000000, idempotencyKey: "bill-j2",
    items: [{ sesItemId: j2SesItemId, qty: "0.2", unitPricePaise: 100000000 }] } });
  console.log("EVIDENCE J.2 bill draft:", r.status, JSON.stringify(r.json.bill));
  const j2BillId = r.json.bill.id;
  ok("J.2 bill gross 236000 retention 10000 TDS base 180000 TDS 3600 net 202400",
    r.status === 201 && r.json.bill.grossPaise === 23600000
    && r.json.bill.retentionPaise === 1000000 && r.json.bill.tdsBasePaise === 18000000
    && r.json.bill.tdsPaise === 360000 && r.json.bill.netPayablePaise === 20240000);
  r = await call("POST", `/api/p2p/bills/${j2BillId}/post`, { cookie: maker.cookie, body: {} });
  const j2Lines = store.journalLines.filter((l) => l.voucherId === r.json.bill.voucherId);
  ok("J.2 posted journal Dr GRNI 200000 Input GST 36000 Cr Payables 202400 Retention 10000 Advance 20000 TDS 3600",
    r.status === 200 && r.json.bill.status === "POSTED"
    && j2Lines.some((l) => /GRNI/.test(j1Name(l.ledgerId)) && l.debitPaise === 20000000)
    && j2Lines.some((l) => j1Name(l.ledgerId) === "Input CGST" && l.debitPaise === 1800000)
    && j2Lines.some((l) => j1Name(l.ledgerId) === "Trade Payables" && l.creditPaise === 20240000)
    && j2Lines.some((l) => j1Name(l.ledgerId) === "Retention Payable" && l.creditPaise === 1000000)
    && j2Lines.some((l) => j1Name(l.ledgerId) === "Vendor Advance" && l.creditPaise === 2000000)
    && j2Lines.some((l) => j1Name(l.ledgerId) === "TDS Payable" && l.creditPaise === 360000));
  r = await call("GET", "/api/p2p/retention?companyId=co1", { cookie: auditor.cookie });
  ok("retention ledger HELD Rs10,000", r.status === 200
    && r.json.rows.some((x) => x.billId === j2BillId && x.amountPaise === 1000000 && x.status === "HELD"));

  // RCM + blocked ITC 17(5): NPO bill, GST to RCM payable, blocked to cost
  r = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId, branchId: puneId, docType: "BILL-RCM",
    vendorInvoiceNo: "RCM-1", vendorInvoiceDate: "2026-12-10", postingDate: "2026-12-12",
    tdsApplicable: false, idempotencyKey: "bill-rcm",
    items: [{ shortText: "GTA freight", qty: "1", unitPricePaise: 10000000,
      gstRatePercent: "18", itcEligibility: "blocked_17_5",
      accountAssignmentCat: "COST_CENTRE" }] } });
  const rcmBillId = r.json.bill.id;
  ok("RCM bill gross excludes GST, rcmGst 18000 blocked 18000", r.status === 201
    && r.json.bill.grossPaise === 10000000 && r.json.bill.rcmGstPaise === 1800000
    && r.json.bill.blockedGstPaise === 1800000 && r.json.bill.eligibleGstPaise === 0);
  r = await call("POST", `/api/p2p/bills/${rcmBillId}/post`, { cookie: maker.cookie, body: {} });
  const rcmLines = store.journalLines.filter((l) => l.voucherId === r.json.bill.voucherId);
  ok("RCM journal Cr GST RCM Payable 18000, blocked ITC Dr cost, Cr Payables 100000",
    r.status === 200
    && rcmLines.some((l) => j1Name(l.ledgerId) === "GST RCM Payable" && l.creditPaise === 1800000)
    && rcmLines.some((l) => /Price Variance/.test(j1Name(l.ledgerId)) && l.debitPaise === 1800000)
    && rcmLines.some((l) => j1Name(l.ledgerId) === "Trade Payables" && l.creditPaise === 10000000));

  // J.5a retroactive + LDC split; J.5b incremental (NPO bills, GST 0)
  const mkVendor = async (tag, extra) => {
    let x = await call("POST", "/api/p2p/vendors", { cookie: maker.cookie, body: {
      ...vendorBody, idempotencyKey: "vend-" + tag, name: "Vendor " + tag,
      gstRegistrationType: "unregistered", gstin: undefined, ...extra } });
    const id = x.json.vendor.id;
    await call("POST", `/api/p2p/vendors/${id}/approve`, { cookie: checker.cookie, body: {} });
    return id;
  };
  const ldcVendorId = await mkVendor("ldc", { lowerDeductionCertNo: "LDC-2026-1",
    lowerDeductionRatePercent: "0.5", lowerDeductionLimitPaise: 4000000,
    lowerDeductionValidFrom: "2026-04-01", lowerDeductionValidTo: "2027-03-31" });
  await call("POST", "/api/p2p/config/tds-sections", { cookie: approver.cookie, body: {
    companyId: "co1", section: "194J", ratePercent: "2", thresholdPaise: 10000000,
    thresholdMode: "RETROACTIVE", effectiveFrom: "2026-04-01" } });
  const npoBill = async (vid, inv, basicPaise, extra = {}) => {
    let x = await call("POST", "/api/p2p/bills", { cookie: maker.cookie, body: {
      companyId: "co1", vendorId: vid, branchId: puneId, docType: "BILL-NPO",
      vendorInvoiceNo: inv, vendorInvoiceDate: "2026-12-10", postingDate: "2026-12-12",
      idempotencyKey: "bill-" + inv,
      items: [{ shortText: "Professional service", qty: "1", unitPricePaise: basicPaise,
        gstRatePercent: "0", accountAssignmentCat: "COST_CENTRE" }], ...extra } });
    const id = x.json.bill.id;
    x = await call("POST", `/api/p2p/bills/${id}/post`, { cookie: maker.cookie, body: {} });
    return x;
  };
  r = await npoBill(ldcVendorId, "LDC-1", 6000000, { tdsSection: "194J" });
  ok("J.5a first bill 60000 below threshold TDS 0", r.status === 200 && r.json.bill.tdsPaise === 0);
  r = await npoBill(ldcVendorId, "LDC-2", 5000000, { tdsSection: "194J" });
  console.log("EVIDENCE J.5a second bill:", r.status, JSON.stringify(r.json.bill.tdsBreakup));
  ok("J.5a retroactive cum 110000: LDC 40000x0.5%=200 + 70000x2%=1400 total 1600, 2 breakup rows",
    r.status === 200 && r.json.bill.tdsPaise === 160000
    && r.json.bill.tdsBreakup.length === 2
    && r.json.bill.tdsBreakup.some((x) => x.rateType === "LDC" && x.taxPaise === 20000)
    && r.json.bill.tdsBreakup.some((x) => x.rateType === "NORMAL" && x.taxPaise === 140000));
  const incVendorId = await mkVendor("inc", {});
  await call("POST", "/api/p2p/config/tds-sections", { cookie: approver.cookie, body: {
    companyId: "co1", section: "194Q", ratePercent: "0.1", thresholdPaise: 500000000,
    thresholdMode: "INCREMENTAL", effectiveFrom: "2026-04-01" } });
  r = await npoBill(incVendorId, "INC-1", 400000000, { tdsSection: "194Q" });
  ok("J.5b first bill 40,00,000 below threshold TDS 0", r.status === 200 && r.json.bill.tdsPaise === 0);
  r = await npoBill(incVendorId, "INC-2", 200000000, { tdsSection: "194Q" });
  ok("J.5b incremental excess 10,00,000 x 0.1% = 1000", r.status === 200
    && r.json.bill.tdsPaise === 100000);
  // reverse restores invoiced qty
  r = await call("POST", `/api/p2p/bills/${j1BillId}/reverse`,
    { cookie: approver.cookie, body: { reason: "wrong invoice" } });
  ok("bill reverse restores GRN invoiced qty 0", r.status === 200
    && r.json.bill.status === "REVERSED"
    && store.p2pGrnItems.find((i) => i.id === j1.grnItemId).invoicedQty === "0");

  /* ===== P6: Returns / Notes / Advances / Payments / Retention ===== */
  const p6VendorId = await mkVendor("p6pay", {});
  // fresh payable bill 100000 (no GST/TDS)
  r = await npoBill(p6VendorId, "P6-1", 10000000, { tdsApplicable: false });
  const p6Bill = r.json.bill;
  ok("P6 setup bill net payable 100000", r.status === 200 && p6Bill.netPayablePaise === 10000000);
  // DN-PRICE 10000 reduces payable
  r = await call("POST", "/api/p2p/notes", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "DN-PRICE",
    reason: "rate difference agreed", postingDate: "2026-12-15",
    items: [{ billItemId: p6Bill.items[0].id, qty: "1", unitPricePaise: 1000000, gstRatePercent: "0" }] } });
  const dnId = r.json.note && r.json.note.id;
  ok("DN-PRICE draft total 10000", r.status === 201 && r.json.note.totalPaise === 1000000);
  r = await call("POST", `/api/p2p/notes/${dnId}/approve`, { cookie: approver.cookie, body: {} });
  ok("note approve before submit blocked 409", r.status === 409);
  await call("POST", `/api/p2p/notes/${dnId}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/notes/${dnId}/approve`, { cookie: maker.cookie, body: {} });
  ok("note maker approve blocked (role/SoD)", r.status === 403);
  await call("POST", `/api/p2p/notes/${dnId}/approve`, { cookie: approver.cookie, body: {} });
  r = await call("POST", `/api/p2p/notes/${dnId}/post`, { cookie: maker.cookie, body: {} });
  ok("DN-PRICE posted Dr REC Cr PriceVariance, bill payable 90000",
    r.status === 200 && r.json.note.status === "POSTED" && /^DN\//.test(r.json.note.number)
    && store.p2pBills.find((b) => b.id === p6Bill.id).netPayablePaise === 9000000);
  // SUB-DR value only increases payable 5000
  r = await call("POST", "/api/p2p/notes", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "SUB-DR",
    reason: "rate hike supplementary", postingDate: "2026-12-15",
    items: [{ billItemId: p6Bill.items[0].id, qty: "1", unitPricePaise: 500000, gstRatePercent: "0" }] } });
  const subId = r.json.note.id;
  ok("SUB-DR affectsQty false", r.json.note.affectsQty === false);
  await call("POST", `/api/p2p/notes/${subId}/submit`, { cookie: maker.cookie, body: {} });
  await call("POST", `/api/p2p/notes/${subId}/approve`, { cookie: approver.cookie, body: {} });
  r = await call("POST", `/api/p2p/notes/${subId}/post`, { cookie: maker.cookie, body: {} });
  ok("SUB-DR posted payable back to 95000",
    r.status === 200 && store.p2pBills.find((b) => b.id === p6Bill.id).netPayablePaise === 9500000);
  // note qty cap
  r = await call("POST", "/api/p2p/notes", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "DN-QTY",
    reason: "short", postingDate: "2026-12-15",
    items: [{ billItemId: p6Bill.items[0].id, qty: "5", unitPricePaise: 100000, gstRatePercent: "0" }] } });
  ok("DN qty beyond billed 422 (N01)", r.status === 422);
  // Advance 40000 with TDS 2% = 800, net cash 39200
  const payFlow = async (body) => {
    let x = await call("POST", "/api/p2p/payments", { cookie: maker.cookie, body });
    if (x.status !== 201) return x;
    const id = x.json.payment.id;
    await call("POST", `/api/p2p/payments/${id}/submit`, { cookie: maker.cookie, body: {} });
    await call("POST", `/api/p2p/payments/${id}/check`, { cookie: checker.cookie, body: {} });
    await call("POST", `/api/p2p/payments/${id}/approve`, { cookie: approver.cookie, body: {} });
    x = await call("POST", `/api/p2p/payments/${id}/post`, { cookie: maker.cookie, body: {} });
    return x;
  };
  r = await payFlow({ companyId: "co1", vendorId: p6VendorId, branchId: puneId,
    docType: "PAY-ADV", amountPaise: 4000000, mode: "NEFT", utrNo: "UTR-ADV-1",
    bankLedgerName: "HDFC Bank", postingDate: "2026-12-15",
    tdsRatePercent: "2" });
  const advId = r.json.payment && r.json.payment.id;
  console.log("EVIDENCE advance:", r.status, JSON.stringify(r.json.payment && {
    number: r.json.payment.number, tdsPaise: r.json.payment.tdsPaise,
    netCashPaise: r.json.payment.netCashPaise, balance: r.json.payment.advanceBalancePaise }));
  ok("PAY-ADV posted TDS 800 net cash 39200 balance 40000",
    r.status === 200 && r.json.payment.tdsPaise === 80000
    && r.json.payment.netCashPaise === 3920000
    && r.json.payment.advanceBalancePaise === 4000000);
  // duplicate UTR blocked
  r = await call("POST", "/api/p2p/payments", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "PAY-ONACC",
    amountPaise: 100000, mode: "NEFT", utrNo: "UTR-ADV-1",
    bankLedgerName: "HDFC Bank", postingDate: "2026-12-15" } });
  ok("duplicate UTR 409 (Y03)", r.status === 409);
  // 0-cash advance adjustment 40000 against bill (J.4)
  r = await payFlow({ companyId: "co1", vendorId: p6VendorId, branchId: puneId,
    docType: "PAY-ADV-ADJ", amountPaise: 4000000, mode: "CLEARING",
    postingDate: "2026-12-16",
    allocations: [{ billId: p6Bill.id, amountPaise: 4000000 },
                  { advancePaymentId: advId, amountPaise: 4000000 }] });
  ok("PAY-ADV-ADJ 0-cash: advance balance 0, bill paid 40000 PARTIALLY_PAID",
    r.status === 200 && r.json.payment.netCashPaise === 0
    && store.p2pPayments.find((p) => p.id === advId).advanceBalancePaise === 0
    && store.p2pBills.find((b) => b.id === p6Bill.id).paidAmountPaise === 4000000
    && store.p2pBills.find((b) => b.id === p6Bill.id).status === "PARTIALLY_PAID");
  // partial then full bill payment 55000 -> PAID
  r = await payFlow({ companyId: "co1", vendorId: p6VendorId, branchId: puneId,
    docType: "PAY-BILL", amountPaise: 5500000, mode: "NEFT", utrNo: "UTR-BILL-1",
    bankLedgerName: "HDFC Bank", postingDate: "2026-12-16",
    allocations: [{ billId: p6Bill.id, amountPaise: 5500000 }] });
  const billPayId = r.json.payment && r.json.payment.id;
  ok("PAY-BILL full remaining: bill PAID",
    r.status === 200 && store.p2pBills.find((b) => b.id === p6Bill.id).status === "PAID");
  // over-allocation blocked
  r = await call("POST", "/api/p2p/payments", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "PAY-BILL",
    amountPaise: 100000, mode: "NEFT", utrNo: "UTR-OVER-1",
    bankLedgerName: "HDFC Bank", postingDate: "2026-12-16",
    allocations: [{ billId: p6Bill.id, amountPaise: 100000 }] } });
  ok("payment against PAID bill blocked 409 (Y02)", r.status === 409);
  // 3-step SoD: maker cannot check, checker cannot approve
  r = await call("POST", "/api/p2p/payments", { cookie: maker.cookie, body: {
    companyId: "co1", vendorId: p6VendorId, branchId: puneId, docType: "PAY-ONACC",
    amountPaise: 500000, mode: "NEFT", utrNo: "UTR-SOD-1",
    bankLedgerName: "HDFC Bank", postingDate: "2026-12-16" } });
  const sodId = r.json.payment.id;
  await call("POST", `/api/p2p/payments/${sodId}/submit`, { cookie: maker.cookie, body: {} });
  r = await call("POST", `/api/p2p/payments/${sodId}/check`, { cookie: maker.cookie, body: {} });
  ok("maker check own payment 403 (Y05)", r.status === 403);
  r = await call("POST", `/api/p2p/payments/${sodId}/approve`, { cookie: approver.cookie, body: {} });
  ok("approve before check 409 (3-step)", r.status === 409);
  await call("POST", `/api/p2p/payments/${sodId}/check`, { cookie: checker.cookie, body: {} });
  r = await call("POST", `/api/p2p/payments/${sodId}/approve`, { cookie: checker.cookie, body: {} });
  ok("checker approve 403 (Y05)", r.status === 403);
  // reverse before clear restores; cleared cannot reverse
  r = await call("POST", `/api/p2p/payments/${billPayId}/reverse`,
    { cookie: approver.cookie, body: {} });
  ok("payment reverse restores bill paid 40000",
    r.status === 200 && store.p2pBills.find((b) => b.id === p6Bill.id).paidAmountPaise === 4000000);
  // retention partial release (J.2 retention 10000)
  const retRow = store.p2pRetentionLedger.find((x) => x.balancePaise > 0 && x.docType === "RETENTION");
  if (retRow) {
    const before = retRow.balancePaise;
    r = await call("POST", `/api/p2p/retention/${retRow.id}/release`,
      { cookie: approver.cookie, body: { amountPaise: 400000,
        bankLedgerName: "HDFC Bank", postingDate: "2026-12-16", reason: "DLP partial" } });
    ok("retention partial release 4000 balance reduced",
      r.status === 200 && r.json.retention.balancePaise === before - 400000
      && r.json.retention.status === "PARTIALLY_RELEASED");
    r = await call("POST", `/api/p2p/retention/${retRow.id}/release`,
      { cookie: maker.cookie, body: { amountPaise: 100000, bankLedgerName: "HDFC Bank" } });
    ok("retention release maker 403", r.status === 403);
  } else ok("retention row exists for release test", false);
  // return to vendor pre-bill: fresh PO+GRN 10 KG, return 1
  const p6ret = await mkPoGrn("p6ret", 10, 40000, 10);
  r = await call("POST", "/api/p2p/returns", { cookie: maker.cookie, body: {
    companyId: "co1", docDate: "2026-12-16", postingDate: "2026-12-16",
    reason: "damaged in transit", items: [{ grnItemId: p6ret.grnItemId, qty: "1" }] } });
  const retId = r.json.grn && r.json.grn.id;
  ok("GRN-RET draft created value 400", r.status === 201 && r.json.grn.docType === "GRN-RET"
    && r.json.grn.totalValuePaise === 40000);
  r = await call("POST", `/api/p2p/returns/${retId}/post`, { cookie: maker.cookie, body: {} });
  ok("GRN-RET posted Dr GRNI Cr stock, PO received back to 9",
    r.status === 200 && r.json.grn.status === "POSTED" && !!r.json.grn.number
    && store.p2pPoItems.find((i) => i.id === p6ret.poItemId).receivedQty === "9");
  r = await call("POST", "/api/p2p/returns", { cookie: maker.cookie, body: {
    companyId: "co1", docDate: "2026-12-16", postingDate: "2026-12-16",
    reason: "too much", items: [{ grnItemId: p6ret.grnItemId, qty: "99999" }] } });
  ok("return qty beyond uninvoiced 422 (N01)", r.status === 422);
  // IDOR: other company note/payment 404 via needCompany is company-scoped;
  // direct get with wrong company context still returns only own-company docs
  r = await call("GET", `/api/p2p/payments/${advId}`, { cookie: auditor.cookie });
  ok("auditor can read payment", r.status === 200);

  /* ===== P7: 17 reports + worklists + dashboard + flow + AI feed ===== */
  r = await call("GET", "/api/p2p/reports?companyId=co1", { cookie: auditor.cookie });
  ok("P7 reports list = 17", r.status === 200 && r.json.reports.length === 17);
  const reportKeys = r.json.reports.map((x) => x.key);
  let allReportsOk = true; const reportTotals = {};
  for (const key of reportKeys) {
    const rr = await call("GET", `/api/p2p/reports/${key}?companyId=co1&asOf=2026-12-20`,
      { cookie: auditor.cookie });
    if (rr.status !== 200 || rr.json.available !== true || !Array.isArray(rr.json.rows)) {
      allReportsOk = false; console.log("REPORT FAIL", key, rr.status, rr.json.error); }
    reportTotals[key] = rr.json.totals;
  }
  ok("P7 all 17 reports 200 available rows[]", allReportsOk);
  console.log("EVIDENCE P7 totals:", JSON.stringify(reportTotals));
  r = await call("GET", "/api/p2p/reports/grir-ageing?companyId=co1&asOf=2026-12-20",
    { cookie: auditor.cookie });
  ok("GR/IR report has GL tie-out", r.status === 200 && r.json.tieOut
    && typeof r.json.tieOut.glPaise === "number" && typeof r.json.tieOut.tied === "boolean");
  r = await call("GET", "/api/p2p/reports/vendor-ledger-ageing?companyId=co1&asOf=2026-12-20",
    { cookie: auditor.cookie });
  ok("vendor ageing open includes P6 bill remainder 55000",
    r.status === 200 && r.json.totals.openPaise >= 5500000 && !!r.json.tieOut);
  r = await call("GET", "/api/p2p/reports/purchase-itc-register?companyId=co1&asOf=2026-12-20",
    { cookie: auditor.cookie });
  ok("ITC register eligible > 0 with tie-out", r.status === 200
    && r.json.totals.eligibleGstPaise > 0 && !!r.json.tieOut);
  r = await call("GET", "/api/p2p/reports/tds-deducted?companyId=co1&asOf=2026-12-20",
    { cookie: auditor.cookie });
  ok("TDS report tax > 0 by section", r.status === 200 && r.json.totals.taxPaise > 0
    && r.json.bySection.length >= 1);
  r = await call("GET", "/api/p2p/reports/blocked-invoices?companyId=co1",
    { cookie: auditor.cookie });
  ok("blocked invoices report responds", r.status === 200 && r.json.totals.count >= 0);
  r = await call("GET", "/api/p2p/reports/nope?companyId=co1", { cookie: auditor.cookie });
  ok("unknown report 404", r.status === 404);
  r = await call("GET", "/api/p2p/reports/po-register?companyId=co2", { cookie: maker.cookie });
  ok("report IDOR other company 404", r.status === 404);
  r = await call("GET", "/api/p2p/dashboard?companyId=co1&asOf=2026-12-20",
    { cookie: auditor.cookie });
  console.log("EVIDENCE P7 dashboard:", JSON.stringify(r.json.funnel), JSON.stringify(r.json.kpis));
  ok("dashboard available funnel bill+payment > 0", r.status === 200
    && r.json.available === true && r.json.funnel.bill.count > 0
    && r.json.funnel.payment.count > 0 && typeof r.json.kpis.grniTied === "boolean");
  r = await call("GET", "/api/p2p/worklists?companyId=co1", { cookie: checker.cookie });
  ok("worklists queues+counts, checker queue excludes own", r.status === 200
    && r.json.queues && typeof r.json.myQueueCount === "number"
    && r.json.myQueue.every((x) => !x.mine));
  const flowPo = store.p2pPos.find((x) => x.companyId === "co1" && x.number);
  r = await call("GET", `/api/p2p/documents/PO/${flowPo.id}/flow?companyId=co1`,
    { cookie: auditor.cookie });
  ok("doc flow PO connected nodes+edges+warnings", r.status === 200
    && r.json.nodes.length >= 2 && r.json.edges.length >= 1
    && Array.isArray(r.json.warnings));
  const flowBill = store.p2pBills.find((x) => x.id === p6Bill.id);
  r = await call("GET", `/api/p2p/documents/BILL/${flowBill.id}/flow?companyId=co1`,
    { cookie: auditor.cookie });
  ok("doc flow BILL reaches PAYMENT/NOTE", r.status === 200
    && r.json.nodes.some((n) => n.type === "PAYMENT" || n.type === "NOTE"));
  r = await call("GET", "/api/p2p/documents/GRN/nope/flow?companyId=co1",
    { cookie: auditor.cookie });
  ok("doc flow unknown 404", r.status === 404);
  r = await call("POST", "/api/assistant/ask", { cookie: approver.cookie,
    body: { question: "P2P funnel dashboard", companyId: "co1" } });
  ok("assistant P2P available:true with dashboard block", r.status === 200
    && r.json.available === true && r.json.blocks[0].type === "dashboard"
    && r.json.blocks[0].data.funnel.bill.count > 0);
  r = await call("GET", "/api/reports/p2p-summary?companyId=co1", { cookie: approver.cookie });
  ok("reports p2p-summary available:true funnel", r.status === 200
    && r.json.available === true && !!r.json.funnel);

  /* P8 legacy migration */
  const adminLogin = await login("admin@x.in");
  const legacy = { vendors: [{ id: "lv1", name: "Legacy Traders", state: "Maharashtra",
      stateCode: "27", address: "Old MIDC", pin: "400601", pan: "", gstin: "", paymentTermsDays: 30 }],
    items: [{ id: "li1", name: "Legacy Cement", type: "Stock", uom: "BAG",
      hsnSac: "2523", gstRate: 28 }],
    purchaseOrders: [{ id: "lpo1", number: "PO-OLD-1" }],
    vendorInvoices: [{ id: "linv1", number: "INV-OLD-1" }] };
  const tbBefore = reports(store, "co1").trialBalance;
  r = await call("POST", "/api/p2p/migration/import-legacy?dryRun=true",
    { cookie: maker.cookie, body: { companyId: "co1", data: legacy } });
  ok("legacy migration non-admin 403", r.status === 403);
  r = await call("POST", "/api/p2p/migration/import-legacy?dryRun=true",
    { cookie: adminLogin.cookie, body: { companyId: "co1", data: legacy } });
  console.log("EVIDENCE legacy dry-run:", JSON.stringify(r.json));
  ok("legacy dry-run counts, no import", r.status === 200 && r.json.dryRun === true
    && r.json.counts.vendors === 1 && r.json.documentCount === 2
    && !store.p2pVendors.some((v) => v.name === "Legacy Traders"));
  r = await call("POST", "/api/p2p/migration/import-legacy",
    { cookie: adminLogin.cookie, body: { companyId: "co1", data: legacy, idempotencyKey: "legacy-test-1" } });
  console.log("EVIDENCE legacy import:", r.status, JSON.stringify(r.json.counts), r.json.vendorsImported, r.json.itemsImported);
  ok("legacy import masters flagged, docs unlinked, no GL", r.status === 201
    && r.json.vendorsImported === 1 && r.json.itemsImported === 1
    && r.json.unlinkedLegacyDocuments === 2 && r.json.glPosting === false
    && store.p2pVendors.some((v) => v.name === "Legacy Traders" && v.isLegacy)
    && store.p2pItems.some((i) => i.name === "Legacy Cement" && i.isLegacy));
  const tbAfter = reports(store, "co1").trialBalance;
  ok("legacy import TB unchanged", tbBefore.totalDebitPaise === tbAfter.totalDebitPaise
    && tbBefore.totalCreditPaise === tbAfter.totalCreditPaise);
  r = await call("POST", "/api/p2p/migration/import-legacy",
    { cookie: adminLogin.cookie, body: { companyId: "co1", data: legacy, idempotencyKey: "legacy-test-1" } });
  ok("legacy import idempotent retry", r.status === 200 && r.json.idempotent === true
    && store.p2pVendors.filter((v) => v.name === "Legacy Traders").length === 1);
  r = await call("POST", "/api/p2p/migration/import-legacy",
    { cookie: adminLogin.cookie, body: { companyId: "co1", data: { vendors: [] }, idempotencyKey: "legacy-test-1" } });
  ok("legacy idempotency payload mismatch 409", r.status === 409);

  ok("audit chain verifies incl. P2P events", verifyAuditChain(store.auditLog).ok
    && store.auditLog.some((a) => a.action === "p2p.vendor.create")
    && !JSON.stringify(store.auditLog).includes("50100123456789"));
  const rep = reports(store, "co1");
  ok("whole-DB Dr = Cr after GRN/SES/Bill GL postings",
    rep.trialBalance.totalDebitPaise === rep.trialBalance.totalCreditPaise);
  server.close();
  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILING:", failures.join(", ")); process.exit(1); }
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
