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

  ok("audit chain verifies incl. P2P events", verifyAuditChain(store.auditLog).ok
    && store.auditLog.some((a) => a.action === "p2p.vendor.create")
    && !JSON.stringify(store.auditLog).includes("50100123456789"));
  const rep = reports(store, "co1");
  ok("whole-DB Dr = Cr after GRN/SES GL postings",
    rep.trialBalance.totalDebitPaise === rep.trialBalance.totalCreditPaise);
  server.close();
  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILING:", failures.join(", ")); process.exit(1); }
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
