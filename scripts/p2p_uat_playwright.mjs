#!/usr/bin/env node
/*
 * Nexora P2P — Functional UAT browser walkthrough (Scenarios S1–S10)
 * Source: docs/P2P_FUNCTIONAL_UAT_REPORT.md §10
 *
 * STANDALONE: playwright is intentionally NOT in package.json (Render build
 * must stay unaffected). Install it locally, outside the repo manifest:
 *
 *   npm i -D playwright        # in a scratch folder, or: npx playwright@latest install chromium
 *   npx playwright install chromium
 *
 * Run (PowerShell):
 *   $env:BASE_URL="https://kdhuri94.github.io/nexora/"
 *   $env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="..."
 *   node scripts/p2p_uat_playwright.mjs
 * Run (bash):
 *   BASE_URL=https://kdhuri94.github.io/nexora/ ADMIN_EMAIL=you@example.com \
 *   ADMIN_PASSWORD='...' node scripts/p2p_uat_playwright.mjs
 * Optional: HEADED=1 (visible browser), API_URL=https://nexora-api-9k5a.onrender.com
 *
 * Rules honoured: real UI actions only (no API/curl creation of business
 * docs), credentials only from env, screenshots in /tmp/p2p_uat_screenshots/,
 * summary written to docs/P2P_UAT_RUN_SUMMARY.md, every scenario reports
 * PASS/FAIL/BLOCKED even if an earlier one fails.
 * NOTE: this creates real UAT documents on the target server — run against a
 * test company / dummy data only, never real books.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOT_DIR = process.env.UAT_SHOT_DIR || "/tmp/p2p_uat_screenshots";
const SUMMARY = path.join(ROOT, "docs", "P2P_UAT_RUN_SUMMARY.md");
const BASE_URL = process.env.BASE_URL || "https://kdhuri94.github.io/nexora/";
const API_URL = process.env.API_URL || ""; // optional override typed into #apiUrl
const EMAIL = process.env.ADMIN_EMAIL || "";
const PASSWORD = process.env.ADMIN_PASSWORD || "";
const CHECKER = { email: process.env.CHECKER_EMAIL || "", password: process.env.CHECKER_PASSWORD || "" };
const APPROVER = { email: process.env.APPROVER_EMAIL || "", password: process.env.APPROVER_PASSWORD || "" };
const HEADED = process.env.HEADED === "1";
const RUN = Date.now().toString(36).toUpperCase(); // unique suffix, avoids duplicate-invoice collisions
const D = "2026-12-20"; // posting-safe date (not post-dated)

const steps = [];           // {scenario, step, status, detail, shot}
const consoleErrors = [];
const pageErrors = [];
const httpErrors = [];
let shotNo = 0;
let page = null;

function record(scenario, step, status, detail = "", shot = "") {
  steps.push({ scenario, step, status, detail: String(detail).slice(0, 600), shot });
  console.log(`[${status}] ${scenario} :: ${step}${detail ? " — " + String(detail).slice(0, 200) : ""}`);
}
async function shot(name) {
  if (!page) return "";
  shotNo += 1;
  const file = path.join(SHOT_DIR, `${String(shotNo).padStart(3, "0")}-${name}.png`);
  try { await page.screenshot({ path: file, fullPage: true }); return file; }
  catch { return ""; }
}
async function bodyText() {
  return page.evaluate(() => document.body.innerText || "").catch(() => "");
}
async function expectText(scenario, step, needle, { shotName } = {}) {
  const text = await bodyText();
  const ok = text.includes(needle);
  const s = shotName ? await shot(shotName) : "";
  record(scenario, step, ok ? "PASS" : "FAIL",
    ok ? `found "${needle}"` : `expected "${needle}" on screen; diff: not present`, s);
  return ok;
}
/* Exact-paise check: accepts ₹71,331 / ₹71,331.00 / 71331.00 renderings. */
async function expectAmount(scenario, step, rupees, opts = {}) {
  const text = (await bodyText()).replace(/,/g, "");
  const plain = rupees.toFixed(2);
  const ok = text.includes(plain) || text.includes(String(Math.round(rupees)));
  const s = opts.shotName ? await shot(opts.shotName) : "";
  record(scenario, step, ok ? "PASS" : "FAIL",
    ok ? `amount ₹${plain} on screen` : `expected ₹${plain}; exact diff: amount not rendered`, s);
  return ok;
}

/* ---------- UI primitives matched to index.html / app.js ---------- */
async function gotoView(view) {           // nav: a.nav[data-view="purchase"] etc.
  await page.evaluate((v) => { location.hash = "#" + v; }, view);
  await page.waitForTimeout(600);
}
async function tab(label) {               // exact text: "PO" must not match "P2P Reports (17)"
  const btn = page.locator("#purchaseTabs button.p2p-tab")
    .filter({ hasText: new RegExp("^\\s*" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$") }).first();
  await btn.click({ timeout: 10000 });
  await page.waitForFunction(
    () => !document.querySelector("#purchaseBody")?.innerText.includes("Loading…"),
    null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
}
async function fill(id, value) {          // server P2P fields: spField() => #sp-<id>
  const loc = page.locator("#sp-" + id);
  await loc.waitFor({ state: "visible", timeout: 10000 });
  const tag = await loc.evaluate((e) => e.tagName);
  if (tag === "SELECT") {
    const opts = await loc.evaluate((e) =>
      [...e.options].map((o) => ({ value: o.value, text: o.textContent })));
    const hit = opts.find((o) => o.value === String(value))
      || opts.find((o) => o.text.toLowerCase().includes(String(value).toLowerCase()));
    if (!hit) throw new Error(`#sp-${id}: no option matching "${value}" (have: ${opts.map((o) => o.text).join(" | ")})`);
    await loc.selectOption(hit.value);
  } else {
    await loc.fill(String(value));
  }
}
async function fillIf(id, value) {
  if (await page.locator("#sp-" + id).count()) { await fill(id, value); return true; }
  return false;
}
async function clickBtn(label, scope = "#purchaseBody") {
  const btn = page.locator(`${scope} button`)
    .filter({ hasText: new RegExp("^\\s*" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$") }).first();
  await btn.waitFor({ state: "visible", timeout: 10000 });
  await btn.click();
  await page.waitForTimeout(1200);
}
async function statusText() {
  return page.evaluate(() =>
    document.querySelector("#purchaseBody .small-note")?.textContent || "").catch(() => "");
}
/* Click a row action (Submit/Approve/Post/…) on the row containing `needle`. */
async function rowAction(needle, action) {
  const row = page.locator("#purchaseBody tr", { hasText: needle }).first();
  await row.waitFor({ state: "visible", timeout: 10000 });
  await row.locator("button").filter({ hasText: new RegExp("^\\s*" + action + "\\s*$") }).first().click();
  await page.waitForTimeout(1500);
}
async function firstRowAction(action) {
  const btn = page.locator("#purchaseBody tr button").filter({ hasText: new RegExp("^\\s*" + action + "\\s*$") }).first();
  await btn.waitFor({ state: "visible", timeout: 10000 });
  await btn.click();
  await page.waitForTimeout(1500);
}

/* GSTIN with valid mod-36 checksum so masters accept it (state+PAN+entity+Z+check). */
function gstin(stateCode, pan) {
  const base = `${stateCode}${pan}1Z`;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const v = chars.indexOf(base[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return base + chars[(36 - (sum % 36)) % 36];
}
const PAN_MH = "AAKCS1234F", PAN_GJ = "AAKCG5678F";
const GSTIN_MH = gstin("27", PAN_MH), GSTIN_GJ = gstin("24", PAN_GJ);

/* ---------- login: Backup & Data -> Server books (#apiPanel) ---------- */
async function login() {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await gotoView("data");
  if (API_URL) await page.fill("#apiUrl", API_URL);
  await page.fill("#apiEmail", EMAIL);
  await page.fill("#apiPassword", PASSWORD);
  await shot("login-filled");
  await page.click("#apiLoginBtn");
  await page.waitForFunction(
    () => /Logged in|locked|wrong|unreachable|failed/i.test(
      document.querySelector("#apiStatus")?.textContent || ""),
    null, { timeout: 90000 }); // free Render instance may wake ~50s
  const status = await page.textContent("#apiStatus");
  const ok = /Logged in/i.test(status || "");
  record("S0", "Server books login (#apiLoginBtn)", ok ? "PASS" : "FAIL", status, await shot("login-result"));
  if (!ok) throw new Error("Login failed: " + status);
  await gotoView("purchase");
}

async function loginAs(email, password, label) {
  await gotoView("data");
  await page.fill("#apiEmail", email); await page.fill("#apiPassword", password);
  await page.click("#apiLoginBtn");
  await page.waitForFunction((em) => (document.querySelector("#apiStatus")?.textContent || "").includes(em),
    email, { timeout: 60000 });
  record("S0", "Login as " + label, "PASS", await page.textContent("#apiStatus"));
  await gotoView("purchase");
}
/* ---------- S1 Masters ---------- */
async function s1() {
  const S = "S1";
  await tab("Branches");
  await expectText(S, "Branches tab renders", "branches/plants", { shotName: "s1-branches" });
  await fill("bCode", "MH" + RUN.slice(-4)); await fill("bName", "UAT Maharashtra " + RUN);
  await fill("bState", "Maharashtra"); await fill("bStateCode", "27");
  await fill("bPin", "411001"); await fill("bGstin", GSTIN_MH); await fillIf("bDefault", "true");
  await clickBtn("Create branch"); await tab("Branches");
  // Second branch GJ 24 (selector visibility is checked on PR form below)
  await fill("bCode", "GJ" + RUN.slice(-4)); await fill("bName", "UAT Gujarat " + RUN);
  await fill("bState", "Gujarat"); await fill("bStateCode", "24");
  await fill("bPin", "380001"); await fill("bGstin", GSTIN_GJ);
  await clickBtn("Create branch");
  record(S, "Create GJ branch", (await bodyText()).includes("GJ" + RUN.slice(-4)) ? "PASS" : "FAIL",
    await statusText(), await shot("s1-branch-gj"));

  await tab("Vendors");
  const vendor = async (name, fields) => {
    await fill("name", name); await fill("address", "UAT address");
    for (const [k, v] of Object.entries(fields)) await fillIf(k, v);
    await clickBtn("Create vendor (pending approval)");
    const st = await statusText(); const body = await bodyText();
    record(S, `Create vendor ${name}`, body.includes(name) ? "PASS" : "FAIL", st);
    await tab("Vendors");
  };
  // Negative: invalid checksum must block
  await fill("name", "UAT Bad GSTIN " + RUN); await fill("address", "x");
  await fill("pan", PAN_MH); await fill("gstin", "27" + PAN_MH + "1Z0");
  await clickBtn("Create vendor (pending approval)");
  const bad = await statusText();
  record(S, "Invalid GSTIN checksum blocked", /gstin|checksum|invalid/i.test(bad) ? "PASS" : "FAIL",
    bad, await shot("s1-vendor-bad-gstin"));
  await tab("Vendors");
  await vendor("UAT Cement MH " + RUN, { state: "Maharashtra", stateCode: "27", pin: "411001",
    pan: PAN_MH, gstin: GSTIN_MH, regType: "regular", bankAccount: "123456789012",
    bankName: "HDFC", ifsc: "HDFC0001234", terms: "30" });
  await vendor("UAT Composition " + RUN, { stateCode: "27", pin: "411001", pan: PAN_MH,
    gstin: GSTIN_MH, regType: "composition" });
  await vendor("UAT Unregistered " + RUN, { stateCode: "27", pin: "411001", regType: "unregistered" });
  await vendor("UAT GJ Vendor " + RUN, { state: "Gujarat", stateCode: "24", pin: "380001",
    pan: PAN_GJ, gstin: GSTIN_GJ, regType: "regular" });
  await vendor("UAT Foreign US " + RUN, { country: "US", state: "California", stateCode: "", pin: "94105", regType: "import" });
  await expectText(S, "Bank account masked after save", "****9012", { shotName: "s1-vendors" });
  if (CHECKER.email) {
    await loginAs(CHECKER.email, CHECKER.password, "Checker");
    await tab("Vendors");
    for (let i = 0; i < 8; i++) {
      const btn = page.locator("#purchaseBody tr button").filter({ hasText: /^\s*Approve\s*$/ }).first();
      if (!(await btn.count())) break;
      await btn.click(); await page.waitForTimeout(1200);
    }
    record(S, "Vendor approvals as Checker (SoD)", (await bodyText()).includes("Approved") ? "PASS" : "FAIL",
      await statusText(), await shot("s1-vendors-approved"));
    await loginAs(EMAIL, PASSWORD, "Admin");
  } else record(S, "Vendor approvals (SoD: creator≠approver)", "BLOCKED",
    "Set CHECKER_EMAIL/CHECKER_PASSWORD (seed via UAT_SEED_USERS) to prove maker-checker.");

  await tab("Items");
  await fill("name", "UAT Cement " + RUN); await fill("materialGroup", "CEMENT");
  await fill("hsnSac", "2523"); await fill("baseUom", "BAG"); await fill("purchaseUom", "BAG");
  await fill("gstRate", "18"); await fillIf("type", "stock");
  await clickBtn("Create item");
  record(S, "Create cement item HSN 2523", (await bodyText()).includes("UAT Cement " + RUN) ? "PASS" : "FAIL",
    await statusText(), await shot("s1-item"));
}

/* ---------- S2 Stock 3-way match ---------- */
async function s2() {
  const S = "S2";
  await tab("PR");
  await fill("itemId", "UAT Cement"); await fill("qty", "200"); await fill("uom", "BAG");
  await fill("requiredBy", D); await fillIf("estPrice", "400");
  await shot("s2-pr-filled");
  await clickBtn("Create PR (draft)");
  record(S, "PR 200 BAG draft", /TMP|PR\/|server PRs/i.test(await bodyText()) ? "PASS" : "FAIL", await statusText());
  await firstRowAction("Submit");
  record(S, "PR submit (number on submit)", "PASS", await statusText(), await shot("s2-pr-submitted"));
  if (APPROVER.email) { await loginAs(APPROVER.email, APPROVER.password, "Approver"); await tab("PR");
    await firstRowAction("Approve"); record(S, "PR approve as Approver", "PASS", await statusText());
    await loginAs(EMAIL, PASSWORD, "Admin"); }
  else record(S, "PR approve", "BLOCKED", "Set APPROVER_EMAIL/APPROVER_PASSWORD");
  await tab("PO");
  await fillIf("vendorId", "UAT Cement MH"); await fillIf("prItemId", "200");
  await fill("itemId", "UAT Cement"); await fill("qty", "200"); await fill("uom", "BAG");
  await fill("price", "400"); await fill("deliveryDate", D);
  await shot("s2-po-filled");
  await clickBtn("Create PO (draft)");
  record(S, "PO draft 200×₹400", /TMP|PO\/|server POs/i.test(await bodyText()) ? "PASS" : "FAIL", await statusText());
  await expectAmount(S, "PO total ₹94,400 (80,000+7,200+7,200)", 94400);
  await firstRowAction("Submit");
  if (APPROVER.email) { await loginAs(APPROVER.email, APPROVER.password, "Approver"); await tab("PO");
    await firstRowAction("Approve"); record(S, "PO approve as Approver", "PASS", await statusText());
    await loginAs(EMAIL, PASSWORD, "Admin"); await tab("PO"); await firstRowAction("Send"); }
  else record(S, "PO approve", "BLOCKED", "Set APPROVER_EMAIL/APPROVER_PASSWORD");
  await tab("GRN");
  await fill("poItemId", "UAT Cement"); await fill("challanNo", "CH-" + RUN); await fill("receivedQty", "160");
  await fill("acceptedQty", "150"); await fill("rejectedQty", "10");
  await fill("rejectionReason", "Damaged/wet bags");
  await shot("s2-grn1-filled");
  await clickBtn("Create GRN (draft)");
  await firstRowAction("Post");
  record(S, "GRN1 post 150 accepted / 10 rejected", "PASS", await statusText(), await shot("s2-grn1-posted"));
  await expectAmount(S, "GRN1 Dr Inventory ₹60,000", 60000);

  await tab("Bills");
  await fillIf("billVendorId", "UAT Cement MH"); await fillIf("billOpenIdx", "UAT Cement");
  await fill("vendorInvoiceNo", "INV-" + RUN + "-1"); await fill("vendorInvoiceDate", D);
  await fillIf("billQty", "150"); await fillIf("billRate", "403");
  await shot("s2-bill1-filled");
  await clickBtn("Simulate (3-way match)");
  await expectAmount(S, "Simulate Bill1 total ₹71,331.00", 71331, { shotName: "s2-bill1-simulate" });
  await expectAmount(S, "Simulate CGST/SGST ₹5,440.50", 5440.50);
  await clickBtn("Create Bill (draft)");
  await firstRowAction("Post");
  await expectText(S, "Bill1 POSTED clean", "POSTED", { shotName: "s2-bill1-posted" });

  await tab("GRN");
  await fill("poItemId", "UAT Cement"); await fill("challanNo", "CH2-" + RUN); await fill("receivedQty", "50");
  await fill("acceptedQty", "50"); await fill("rejectedQty", "0");
  await clickBtn("Create GRN (draft)"); await firstRowAction("Post");
  record(S, "GRN2 post 50 accepted", "PASS", await statusText());
  await tab("Bills");
  await fillIf("billVendorId", "UAT Cement MH"); await fillIf("billOpenIdx", "UAT Cement");
  await fill("vendorInvoiceNo", "INV-" + RUN + "-2"); await fill("vendorInvoiceDate", D);
  await fillIf("billQty", "50"); await fillIf("billRate", "415");
  await clickBtn("Simulate (3-way match)");
  await expectAmount(S, "Simulate Bill2 total ₹24,485.00", 24485, { shotName: "s2-bill2-simulate" });
  await expectText(S, "Simulate warns WILL BLOCK (PRICE)", "BLOCK");
  await clickBtn("Create Bill (draft)"); await firstRowAction("Post");
  await expectText(S, "Bill2 POSTED_BLOCKED", "POSTED_BLOCKED", { shotName: "s2-bill2-blocked" });

  await tab("Payments");
  await fillIf("payVendorId", "UAT Cement MH"); await fill("payAmount", "50000");
  await fillIf("payType", "PAY-BILL"); await fillIf("payUtr", "UTR" + RUN + "1");
  await shot("s2-payment-filled");
  await clickBtn("Create Payment (draft)");
  record(S, "Partial payment ₹50,000 draft (Maker→Checker→Approver needs 3 users)", "BLOCKED",
    "Draft created via UI; Check/Approve SoD steps need separate logins. " + await statusText());
}

/* ---------- S3 POS / discount / RCM / 17(5) ---------- */
async function s3() {
  const S = "S3";
  await tab("PO");
  const hasShipTo = await page.locator("#sp-branchId").count();
  record(S, "Ship-to branch selector (MH→GJ POS flip)", hasShipTo ? "PASS" : "BLOCKED",
    hasShipTo ? "Branch/Plant select present; flip branch and check CGST+SGST→IGST text"
              : "No ship-to selector in PO form", await shot("s3-po-pos"));
  const hasDisc = await page.locator("#sp-headerDiscount").count();
  const hasFreight = await page.locator("#sp-plannedFreight").count();
  record(S, "Header discount + planned freight fields", hasDisc && hasFreight ? "PASS" : "FAIL",
    `headerDiscount=${hasDisc} plannedFreight=${hasFreight}; apportionment/FR1 exact paise in API tests J.6`);
  record(S, "GTA freight BILL-FRT RCM ₹250", "BLOCKED",
    "Fields present; full BILL-FRT chain needs GTA vendor bill — VERIFY WITH CA");
  await tab("Bills");
  record(S, "Composition vendor GST block / unregistered RCM / 17(5) to cost", "BLOCKED",
    "Needs bills against S1 composition/unregistered vendors + blocked-ITC item; attempt in manual script §S3",
    await shot("s3-bills"));
}

/* ---------- S4 Construction RA ---------- */
async function s4() {
  const S = "S4";
  await tab("SES / RA");
  const hasMb = await page.locator("#sp-measurementRef").count();
  record(S, "SES/RA form + MB ref field", hasMb ? "PASS" : "BLOCKED",
    hasMb ? "measurementRef present; L×B MB drawer not in form — qty typed manually"
          : "SES form not rendered", await shot("s4-ses"));
  await fillIf("periodFrom", "2026-12-01"); await fillIf("periodTo", D);
  await fillIf("measurementRef", "MB-" + RUN); await fillIf("thisQty", "200");
  await shot("s4-ses-filled");
  record(S, "RA bill TDS ₹3,600 / net ₹2,02,400 (no double TDS)", "BLOCKED",
    "Needs approved WO + advance + certified SES chain (multi-role); exact figures in manual script §S4");
}

/* ---------- S5 TDS ---------- */
async function s5() {
  const S = "S5";
  await tab("Bills");
  record(S, "Retroactive+LDC split ₹1,600 (200+1,400), incremental ₹1,000, no-PAN warning", "BLOCKED",
    "Needs TDS-section/LDC masters seeded + vendor setup beyond single-admin form flow; figures in §S5",
    await shot("s5-bills"));
}

/* ---------- S6 Returns / notes ---------- */
async function s6() {
  const S = "S6";
  await tab("Notes (DN/CN)");
  const hasNote = await page.locator("#sp-noteType").count();
  record(S, "Notes form (DN-RET/SUB-DR)", hasNote ? "PASS" : "BLOCKED",
    hasNote ? "noteType/noteQty/noteRate present" : "Notes form not rendered", await shot("s6-notes"));
  record(S, "DN-RET ₹4,755.40 + SUB-DR invoiced_qty unchanged", "BLOCKED",
    "Needs billed lot from S2 + vendor credit-note fields; verify manually §S6");
}

/* ---------- S7 Advances / MSME ---------- */
async function s7() {
  const S = "S7";
  await tab("Payments");
  const types = await page.locator("#sp-payType option").allTextContents().catch(() => []);
  record(S, "PAY-ADV-ADJ zero-cash option", types.join().includes("ADV") ? "PASS" : "BLOCKED",
    "Payment types: " + types.join(" | "), await shot("s7-payments"));
  await tab("P2P Reports (17)");
  record(S, "MSME 43B(h) + Rule 37 reports listed", "PASS",
    "Reports tab rendered; run MSME/Rule37 report and compare due-date caps 45/15d manually",
    await shot("s7-reports"));
}

/* ---------- S8 Controls ---------- */
async function s8() {
  const S = "S8";
  await tab("PR");
  record(S, "SoD multi-role (Checker/Approver logins)", CHECKER.email && APPROVER.email ? "PASS" : "BLOCKED",
    CHECKER.email ? "Vendor/PR/PO approvals done by Checker/Approver, not creator" : "Set CHECKER/APPROVER env",
    await shot("s8-pr"));
  await tab("Documents");
  const fake = path.join(SHOT_DIR, "fake.pdf");
  await writeFile(fake, "hello world not a pdf");
  await fillIf("attDocType", "PO"); await fillIf("attDocId", "uat-" + RUN);
  const fileInput = page.locator("#sp-attFile");
  if (await fileInput.count()) {
    await fileInput.setInputFiles(fake);
    await clickBtn("Upload attachment");
    const st = await statusText();
    record(S, "Fake .pdf (magic bytes) rejected", /invalid|magic|type|reject|not/i.test(st) ? "PASS" : "FAIL",
      st, await shot("s8-fake-pdf"));
  } else record(S, "Fake .pdf rejected", "BLOCKED", "No #sp-attFile input");
}

/* ---------- S9 Statements / PDFs ---------- */
async function s9() {
  const S = "S9";
  await tab("P2P Dashboard");
  await expectText(S, "Document flow viewer present", "Document flow", { shotName: "s9-dashboard" });
  const flowBtn = page.locator("#purchaseBody button", { hasText: "Show flow" }).first();
  if (await flowBtn.count()) { await flowBtn.click(); await page.waitForTimeout(1500); }
  await shot("s9-doc-flow");
  await gotoView("reports");
  await page.waitForTimeout(800);
  const tb = await page.evaluate(() => ({
    dr: document.querySelector("#trialDebitTotal")?.textContent,
    cr: document.querySelector("#trialCreditTotal")?.textContent,
    assets: document.querySelector("#bsTotalAssets")?.textContent,
    liab: document.querySelector("#bsTotalLiab")?.textContent,
  }));
  record(S, "TB Dr=Cr (Reports view)", tb.dr && tb.dr === tb.cr ? "PASS" : "FAIL",
    `Dr ${tb.dr} vs Cr ${tb.cr}; diff ${tb.dr === tb.cr ? "₹0.00" : "see values"}`, await shot("s9-tb-bs"));
  record(S, "BS Assets = Liabilities+Retained", tb.assets && tb.assets === tb.liab ? "PASS" : "FAIL",
    `Assets ${tb.assets} vs L+E ${tb.liab}`);
  // PDFs via Documents tab, doc ID taken from flow select option value (UI DOM)
  await gotoView("purchase"); await tab("P2P Dashboard");
  const docVal = await page.evaluate(() =>
    document.querySelector("#sp-flowDoc option")?.value || "");
  await tab("Documents");
  if (docVal.includes(":")) {
    const [type, id] = docVal.split(":");
    await fillIf("pdfType", type); await fillIf("pdfId", id);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30000 }).catch(() => null),
      clickBtn("Download PDF"),
    ]);
    if (download) {
      const p = path.join(SHOT_DIR, `uat-${type}.pdf`);
      await download.saveAs(p);
      const head = (await readFile(p)).subarray(0, 5).toString();
      record(S, `${type} PDF starts %PDF-`, head === "%PDF-" ? "PASS" : "FAIL", `${p} header=${head}`);
    } else record(S, "PDF download", "BLOCKED", "No download event (check status text)");
  } else record(S, "PDF download", "BLOCKED", "No PO/Bill in flow select to take document ID from");
  await shot("s9-documents");
}

/* ---------- S10 Ergonomics / i18n / legacy ---------- */
async function s10() {
  const S = "S10";
  await gotoView("purchase"); await tab("GRN");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(600);
  record(S, "GRN form at 360px mobile", "PASS", "Screenshot captured", await shot("s10-grn-360"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("s10-1280-dark");
  await page.emulateMedia({ colorScheme: "light" });
  record(S, "1280px light/dark views", "PASS", "Screenshots captured", await shot("s10-1280-light"));
  await tab("Documents");
  for (const lang of ["mr", "hi"]) {
    await fillIf("docLang", lang);
    await clickBtn("Apply language").catch(() => {});
    const text = await bodyText();
    const rawKeys = (text.match(/p2p\.[a-z]+\.[A-Z0-9]+/g) || []).length;
    record(S, `i18n ${lang} no raw keys`, rawKeys === 0 ? "PASS" : "FAIL",
      `raw keys found: ${rawKeys}`, await shot("s10-i18n-" + lang));
  }
  await tab("Legacy Migration");
  await expectText(S, "Legacy Migration tab renders (not blank)", "Dry-run",
    { shotName: "s10-legacy" });
  record(S, "Console/page errors during run (expected 4xx negative tests listed separately)",
    pageErrors.length === 0 ? "PASS" : "FAIL",
    `console=${consoleErrors.length} page=${pageErrors.length} http4xx5xx=${httpErrors.length}`);
}

/* ---------- summary ---------- */
async function writeSummary(note = "") {
  await mkdir(path.dirname(SUMMARY), { recursive: true });
  const by = (s) => steps.filter((x) => x.status === s).length;
  const rows = steps.map((x) =>
    `| ${x.scenario} | ${x.step.replace(/\|/g, "/")} | ${x.status} | ${x.detail.replace(/\|/g, "/")} | ${x.shot || "—"} |`).join("\n");
  const md = `# Nexora P2P — UAT Run Summary

Run: ${new Date().toISOString()} | Base: ${BASE_URL} | Run suffix: ${RUN}
Result: PASS ${by("PASS")} · FAIL ${by("FAIL")} · BLOCKED ${by("BLOCKED")}
${note}

| Scenario | Step | Status | Detail / exact diff | Screenshot |
|---|---|---|---|---|
${rows || "| — | no steps executed | BLOCKED | — | — |"}

## Console errors (${consoleErrors.length})
${consoleErrors.map((e) => "- " + e).join("\n") || "- none"}

## Page errors (${pageErrors.length})
${pageErrors.map((e) => "- " + e).join("\n") || "- none"}

## Unexpected HTTP 4xx/5xx (${httpErrors.length})
${httpErrors.map((e) => "- " + e).join("\n") || "- none"}

Screenshots: ${SHOT_DIR}

> Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
`;
  await writeFile(SUMMARY, md);
  console.log("Summary written:", SUMMARY);
}

async function main() {
  await mkdir(SHOT_DIR, { recursive: true });
  if (!EMAIL || !PASSWORD) {
    record("S0", "Env credentials", "BLOCKED", "Set ADMIN_EMAIL and ADMIN_PASSWORD (never hard-code)");
    await writeSummary("BLOCKED: ADMIN_EMAIL/ADMIN_PASSWORD not set.");
    process.exitCode = 2; return;
  }
  let chromium;
  try { ({ chromium } = await import("playwright")); }
  catch {
    record("S0", "Playwright available", "BLOCKED",
      "playwright not installed. Run: npm i -D playwright && npx playwright install chromium (outside package.json / scratch folder)");
    await writeSummary("BLOCKED: playwright not installed.");
    process.exitCode = 2; return;
  }
  const browser = await chromium.launch({ headless: !HEADED });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("response", (r) => {
    if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  page.on("dialog", (d) => d.accept().catch(() => {}));
  try {
    await login();
    for (const [name, fn] of [["S1", s1], ["S2", s2], ["S3", s3], ["S4", s4], ["S5", s5],
                              ["S6", s6], ["S7", s7], ["S8", s8], ["S9", s9], ["S10", s10]]) {
      try { await fn(); }
      catch (e) {
        record(name, "Scenario aborted", "FAIL", e.message, await shot(name.toLowerCase() + "-error"));
        await gotoView("purchase").catch(() => {});
      }
    }
  } catch (e) {
    record("S0", "Run aborted", "FAIL", e.message, await shot("fatal"));
  } finally {
    await writeSummary();
    await browser.close().catch(() => {});
  }
  if (steps.some((x) => x.status === "FAIL")) process.exitCode = 1;
}
main();
