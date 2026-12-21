"use strict";
/* PostgreSQL persistence for the in-memory Store.
   Load on startup; after every mutating request sync state in ONE
   transaction: upsert reference data, INSERT-only vouchers/journal_lines/
   audit_log (append-only, trigger-protected), status-only voucher updates. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* Non-uuid ids (localStorage import) map deterministically to uuids. */
function uuidify(id) {
  if (!id) return null;
  if (UUID_RE.test(id)) return id;
  const h = crypto.createHash("sha256").update("nexora:" + id).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function connect(url) {
  const pg = await import("pg");
  const Pool = pg.default.Pool;
  const wantSsl = /sslmode=require/.test(url);
  const attempts = wantSsl
    ? [{ rejectUnauthorized: false }]
    : [false, { rejectUnauthorized: false }];   // Render internal: no SSL; external: SSL
  let lastErr;
  for (const ssl of attempts) {
    const pool = new Pool({ connectionString: url, ssl: ssl || undefined, max: 5 });
    try { await pool.query("SELECT 1"); return pool; }
    catch (e) { lastErr = e; await pool.end().catch(() => {}); }
  }
  throw lastErr;
}

async function ensureSchema(pool) {
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
  await pool.query(sql);   // idempotent: IF NOT EXISTS / OR REPLACE / DROP TRIGGER IF EXISTS
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false");
  await pool.query("ALTER TABLE companies ADD COLUMN IF NOT EXISTS framework text NOT NULL DEFAULT 'AS'");
}

/* Called only by migrate-schema.js (owner): create/rotate the
   least-privilege app_user role + grants. Then operator switches
   DATABASE_URL to the app_user URL (see DEPLOY.md). */
async function ensureAppRole(pool, pw) {
  if (!pw) return false;
  const { rows } = await pool.query("SELECT current_user AS u");
  if (rows[0].u === "app_user") return false;
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "app-role.sql"), "utf8")
    .replace(/^SELECT set_config.*$/m, "")
    .replace(/current_setting\('nexora\.app_password'\)/g, "$1");
  // app-role.sql uses $1 inside DO block via format %L: inline safely instead
  const lit = "'" + pw.replace(/'/g, "''") + "'";
  await pool.query(sql.replace(/\$1/g, lit));
  console.log("app_user role ensured; switch DATABASE_URL to app_user URL (DEPLOY.md)");
  return true;
}


/* P2 tables: camelCase store objects <-> snake_case columns. */
const P2P_TABLES = [
  ["p2pBranches", "p2p_branches", ["id","companyId","code","name","address","city","state","stateCode","pin","country","gstin","gstRegistered","defaultStorageLocation","isDefault","active","createdBy","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pVendors", "p2p_vendors", ["id","companyId","code","name","searchTerm","vendorGroup","status","postingBlock","purchasingBlock","address","city","state","stateCode","pin","country","phone","email","contactPerson","pan","gstin","gstRegistrationType","msme","udyamNumber","msmeType","tdsApplicable","tdsSection","tdsNature","lowerDeductionCertNo","lowerDeductionRatePercent","lowerDeductionValidFrom","lowerDeductionValidTo","lowerDeductionLimitPaise","panMissing","paymentTermsDays","paymentMethod","currency","creditLimitPaise","bankName","beneficiaryName","bankAccountEncrypted","bankAccountHmac","bankAccountMasked","bankAccountLast4","ifsc","reconciliationLedgerId","advanceLedgerId","incoterms","grBasedIv","purchasingGroup","approvedVendor","evaluationScore","branchId","plant","approvalStatus","createdBy","approvedBy","bankChangeHold","bankChangeHoldReason","bankChangeHoldSince","isLegacy","legacyId","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pItems", "p2p_items", ["id","companyId","code","name","description","type","baseUom","purchaseUom","conversionNumerator","conversionDenominator","materialGroup","hsnSac","gstRatePercent","gstRateEffectiveFrom","taxCode","itcEligibility","itcPercent","valuationMethod","valuationClass","defaultGlLedgerId","defaultCostCentre","defaultProjectId","batchManaged","serialManaged","shelfLifeDays","reorderLevel","branchId","plant","storageLocation","leadTimeDays","leadPeriodDays","toleranceLimitPercent","expiryItem","preferredVendorId","lastPoPricePaise","status","createdBy","isLegacy","legacyId","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pNumbering", "p2p_numbering", ["id","companyId","branchId","docType","typeCode","fy","prefix","suffix","padding","nextNumber","active","version","createdAt","updatedAt"]],
  ["p2pTolerances", "p2p_tolerances", ["id","companyId","branchId","toleranceKey","percent","amountPaise","days","vendorGroup","itemCategory","role","effectiveFrom","effectiveTo","active","version","createdAt","updatedAt"]],
  ["p2pApprovalRules", "p2p_approval_rules", ["id","companyId","branchId","docType","level","minAmountPaise","maxAmountPaise","approverRole","effectiveFrom","effectiveTo","active","version","createdAt","updatedAt"]],
  ["p2pMasterChanges", "p2p_master_changes", ["id","companyId","entity","entityId","changes","bankChange","status","requestedBy","decidedBy","reason","createdAt","decidedAt","version"]],
  ["p2pBudgets", "p2p_budgets", ["id","companyId","branchId","projectId","costCentre","fy","amountPaise","hardStop","active","createdBy","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPrs", "pr_header", ["id","companyId","branchId","docType","number","tmpNumber","date","department","costCentre","projectId","priority","headerText","status","totalEstimatedPaise","createdBy","submittedBy","approvedBy","approvalLevel","rejectReason","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPrItems", "pr_item", ["id","companyId","prId","itemNo","itemId","shortText","qty","uom","requiredBy","materialGroup","storageLocation","accountAssignmentCat","glLedgerId","costCentre","projectId","assetId","estimatedPricePaise","estimatedRatePaise","activityCode","brand","estQty","indQty","extraReceivedQty","extraAdjustQty","closePrQty","balQty","leadPeriodDays","requiredDate","secondaryUnit","secondaryQty","currency","desiredVendorId","itemText","orderedQty","openQty","status","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPos", "po_header", ["id","companyId","branchId","vendorId","docType","number","tmpNumber","date","currency","exchangeRate","freightPaise","plannedFreightPaise","paymentTermsDays","incoterms","shipToBranchId","placeOfSupplyStateCode","posRuleUsed","projectId","costCentre","rfqId","comparativeId","headerText","headerDiscountPaise","taxablePaise","cgstPaise","sgstPaise","igstPaise","totalPaise","status","versionNo","createdBy","submittedBy","approvedBy","approvalLevel","rejectReason","shortCloseReason","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPoItems", "po_item", ["id","companyId","poId","itemNo","prItemId","itemId","shortText","qty","uom","deliveryDate","netPricePaise","priceUnit","isFoc","discountPercent","discountPaise","freightPaise","plannedFreightPaise","taxInclusive","foreignNetPricePaise","headerDiscountSharePaise","taxablePaise","gstRatePercent","cgstPaise","sgstPaise","igstPaise","totalPaise","hsnSac","accountAssignmentCat","glLedgerId","costCentre","projectId","assetId","storageLocation","overDeliveryTolPercent","underDeliveryTolPercent","grRequired","grBasedIv","activityCode","estimatedRatePaise","previousRatePaise","openFlag","poOpenTillDate","dueOn","purchaseCategory","closePoQty","receivedQty","invoicedQty","status","releasePrQty","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPoVersions", "po_versions", ["id","companyId","poId","versionNo","reason","snapshot","createdBy","isDeleted","version","createdAt","updatedAt"]],
  ["p2pGrns", "grn_header", ["id","companyId","branchId","poId","vendorId","docType","number","tmpNumber","docDate","postingDate","challanNo","challanDate","vehicleNo","transporter","lrNo","ewayBillNo","gateEntryNo","formType","ewayBillDate","gatePassNo","gatePassDateTime","transporterName","vehicleMeasureRequired","lengthInches","breadthInches","heightInches","volumeBrass","weightRequired","inWt1","outWt1","netWt1","inWt2","outWt2","netWt2","avgWt","grnWeight","weightDifference","allowWtDifference","netWtDifference","headerText","status","totalValuePaise","voucherId","reversalOfId","reversedById","createdBy","postedBy","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pGrnItems", "grn_item", ["id","companyId","grnId","itemNo","poItemId","originalGrnItemId","itemId","shortText","uom","poQty","receivedQty","acceptedQty","rejectedQty","rejectionReason","storageLocation","batchNo","serialNo","stockType","unitCostPaise","valuePaise","plannedFreightPaise","invoicedQty","overDeliveryOverrideApproved","overrideReason","challanQty","secondaryUnit","secondaryQty","balanceQtyAllowed","qcApprovedQty","deviation","qcRemarks","binName","godownCode","expiryDate","testReportNo","directIssue","grnStockQty","remarks","isDeleted","version","createdAt","updatedAt"]],
  ["p2pSes", "ses_header", ["id","companyId","branchId","poId","vendorId","docType","number","tmpNumber","raSeq","periodFrom","periodTo","docDate","postingDate","measurementRef","isFinalBill","status","totalValuePaise","voucherId","reversalOfId","reversedById","createdBy","submittedBy","certifiedBy","acceptedBy","postedBy","remarks","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pSesItems", "ses_item", ["id","companyId","sesId","itemNo","poItemId","itemId","shortText","uom","contractQty","upToPrevQty","thisQty","upToDateQty","balanceQty","ratePaise","valuePaise","completionPercent","fimIssuedQty","fimReturnedQty","fimWastageQty","fimRecoveryPaise","plannedFreightPaise","invoicedQty","isDeleted","version","createdAt","updatedAt"]],
  ["p2pSesMeasurements", "ses_measurements", ["id","companyId","sesId","sesItemId","location","nos","length","breadth","height","computedQty","unit","measuredBy","checkedBy","date","isDeleted","version","createdAt","updatedAt"]],
  ["p2pInventory", "inventory_stock_summary", ["id","companyId","branchId","storageLocation","itemId","itemKey","shortText","uom","qtyOnHand","valuePaise","mapPaisePerUnit","isDeleted","version","createdAt","updatedAt"]],
  ["p2pInventoryLedger", "inventory_ledger", ["id","companyId","branchId","storageLocation","itemId","itemKey","docType","docId","date","qtyDelta","valuePaiseDelta","qtyOnHandAfter","valuePaiseAfter","mapPaisePerUnitAfter","createdBy","isDeleted","version","createdAt","updatedAt"]],
  ["p2pTdsSections", "p2p_tds_sections", ["id","companyId","section","nature","ratePercent","thresholdPaise","singleThresholdPaise","thresholdMode","noPanRatePercent","effectiveFrom","effectiveTo","active","createdBy","isDeleted","version","createdAt","updatedAt"]],
  ["p2pBills", "bill_header", ["id","companyId","branchId","vendorId","number","tmpNumber","docType","isRcm","vendorInvoiceNo","vendorInvoiceDate","vendorInvoiceFy","postingDate","irn","irnDate","currency","exchangeRate","isFinalBill","paymentTermsDays","dueDate","msmeDueDate","placeOfSupplyStateCode","posRuleUsed","enteredGrossPaise","basicPaise","poValuePaise","variancePaise","priceVariancePaise","fxVariancePaise","bsxVariancePaise","prdVariancePaise","freightClearingPaise","plannedFreightPaise","cgstPaise","sgstPaise","igstPaise","gstPaise","eligibleGstPaise","blockedGstPaise","grossPaise","retentionPaise","retentionPercent","securityDepositPaise","advanceRecoveryPaise","fimRecoveryPaise","otherRecoveriesPaise","tdsSection","tdsBasePaise","tdsPaise","rcmGstPaise","netPayablePaise","paidAmountPaise","status","paymentHold","blockReasons","warnings","voucherId","reversalOfId","reversedById","createdBy","postedBy","releasedBy","releaseReason","headerText","advanceAllocations","input","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pBillItems", "bill_item", ["id","companyId","billId","itemNo","poItemId","grnItemId","sesItemId","itemId","shortText","qty","uom","unitPricePaise","priceUnit","basicPaise","foreignBasicPaise","taxInclusive","plannedFreightPaise","freightClearingPaise","priceVariancePaise","fxVariancePaise","bsxVariancePaise","isFreight","poValuePaise","variancePaise","gstRatePercent","cgstPaise","sgstPaise","igstPaise","gstPaise","itcEligibility","itcPercent","eligibleGstPaise","blockedGstPaise","hsnSac","accountAssignmentCat","glLedgerId","costCentre","projectId","itemText","isDeleted","version","createdAt","updatedAt"]],
  ["p2pBillTdsBreakup", "bill_tds_breakup", ["id","companyId","billId","vendorId","section","rateType","basePaise","ratePercent","taxPaise","certNo","isDeleted","version","createdAt","updatedAt"]],
  ["p2pRetentionLedger", "retention_ledger", ["id","companyId","billId","vendorId","docType","amountPaise","balancePaise","status","date","paymentId","reason","isDeleted","version","createdAt","updatedAt"]],
  ["p2pNotes", "note_header", ["id","companyId","branchId","vendorId","docType","number","tmpNumber","originalBillId","vendorNoteNo","vendorNoteDate","vendorNoteIrn","reasonCode","reason","postingDate","affectsQty","basicPaise","poValuePaise","plannedFreightPaise","variancePaise","cgstPaise","sgstPaise","igstPaise","gstPaise","eligibleGstPaise","blockedGstPaise","tdsAdjustmentPaise","totalPaise","status","voucherId","reversalOfId","reversedById","createdBy","submittedBy","approvedBy","postedBy","input","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pNoteItems", "note_item", ["id","companyId","noteId","itemNo","originalBillItemId","originalGrnItemId","poItemId","shortText","qty","uom","unitPricePaise","priceUnit","basicPaise","poValuePaise","plannedFreightPaise","variancePaise","gstRatePercent","cgstPaise","sgstPaise","igstPaise","gstPaise","eligibleGstPaise","blockedGstPaise","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPayments", "payment_header", ["id","companyId","branchId","vendorId","docType","number","tmpNumber","postingDate","paymentDate","mode","bankLedgerId","bankLedgerName","utrNo","instrumentDate","currency","exchangeRate","foreignAmountPaise","fxGainLossPaise","amountPaise","tdsSection","tdsPaise","tdsBaseCoveredPaise","netCashPaise","advanceBalancePaise","poId","status","voucherId","reversalOfId","reversedById","clearedDate","createdBy","submittedBy","checkedBy","approvedBy","postedBy","narration","input","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pPaymentAllocs", "payment_alloc", ["id","companyId","paymentId","billId","advancePaymentId","amountPaise","isDeleted","version","createdAt","updatedAt"]],
  ["p2pMigrationBatches", "p2p_migration_batches", ["id","companyId","idempotencyKey","payloadHash","counts","documentCount","vendorsImported","itemsImported","vendorsSkippedExisting","itemsSkippedExisting","errors","warnings","isLegacy","unlinkedLegacyDocuments","glPosting","tbUnchanged","createdBy","isDeleted","version","createdAt","updatedAt"]],
  ["p2pRfqs", "rfq_header", ["id","companyId","branchId","projectId","number","tmpNumber","date","processType","dueDateSubmission","fromProjectId","fromGodownId","amendPoId","deliveryAddress","narration","status","createdBy","submittedBy","approvedBy","rejectReason","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pRfqItems", "rfq_item", ["id","companyId","rfqId","itemNo","prItemId","itemId","activityCode","shortText","brand","specification","unit","secondaryUnit","secondaryQty","qty","balQty","requiredDate","remarks","isDeleted","version","createdAt","updatedAt"]],
  ["p2pRfqSuppliers", "rfq_supplier", ["id","companyId","rfqId","vendorId","sentDate","dueDate","responseStatus","isDeleted","version","createdAt","updatedAt"]],
  ["p2pComparatives", "comparative_header", ["id","companyId","branchId","rfqId","number","tmpNumber","date","status","selectedVendorId","selectionReason","createdBy","submittedBy","approvedBy","rejectReason","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pComparativeItems", "comparative_item", ["id","companyId","comparativeId","itemNo","rfqItemId","vendorId","qty","basicRatePaise","discountPercent","ratePaise","freightPaise","loadingPaise","otherPaise","gstPercent","taxPaise","totalPaise","effectiveRatePaise","paymentDays","deliveryDays","isSelected","isDeleted","version","createdAt","updatedAt"]],
  ["p2pAttachments", "p2p_attachments", ["id","companyId","docType","docId","filename","mimeType","sizeBytes","sha256","storageKey","contentBase64","uploadedBy","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
  ["p2pDelegations", "p2p_delegations", ["id","companyId","delegatorId","delegateId","docTypes","actions","validFrom","validTo","reason","status","revokedBy","revokedAt","requestHash","idempotencyKey","isDeleted","version","createdAt","updatedAt"]],
];
const snake = (k) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())
  .replace("gstin", "gstin").replace("ifsc", "ifsc");
const UUID_FIELDS = new Set(["id","companyId","branchId","reconciliationLedgerId","advanceLedgerId",
  "createdBy","approvedBy","defaultGlLedgerId","preferredVendorId","entityId",
  "requestedBy","decidedBy","prId","poId","prItemId","vendorId","itemId","desiredVendorId","shipToBranchId","submittedBy","glLedgerId","grnId","originalGrnItemId","sesId","sesItemId","voucherId","reversalOfId","reversedById","certifiedBy","acceptedBy","postedBy","docId","billId","grnItemId","releasedBy","originalBillId","noteId","originalBillItemId","poItemId","bankLedgerId","checkedBy","paymentId","advancePaymentId","docId","uploadedBy","delegatorId","delegateId","revokedBy","storageKey","rfqId","comparativeId","rfqItemId","selectedVendorId","amendPoId"]);
async function loadP2P(pool, store) {
  const exists = await pool.query(
    "SELECT to_regclass('public.p2p_branches') AS t").catch(() => null);
  store.p2pSchemaReady = !!(exists && exists.rows[0].t);
  const docExists = await pool.query(
    "SELECT to_regclass('public.pr_header') AS t").catch(() => null);
  store.p2pDocSchemaReady = !!(docExists && docExists.rows[0].t);
  const grnExists = await pool.query(
    "SELECT to_regclass('public.grn_header') AS t").catch(() => null);
  store.p2pGrnSchemaReady = !!(grnExists && grnExists.rows[0].t);
  const billExists = await pool.query(
    "SELECT to_regclass('public.bill_header') AS t").catch(() => null);
  store.p2pBillSchemaReady = !!(billExists && billExists.rows[0].t);
  const payExists = await pool.query(
    "SELECT to_regclass('public.payment_header') AS t").catch(() => null);
  store.p2pPaySchemaReady = !!(payExists && payExists.rows[0].t);
  const wave2Exists = await pool.query(
    "SELECT to_regclass('public.p2p_attachments') AS t").catch(() => null);
  store.p2pWave2SchemaReady = !!(wave2Exists && wave2Exists.rows[0].t);
  const rfqExists = await pool.query(
    "SELECT to_regclass('public.rfq_header') AS t").catch(() => null);
  store.p2pRfqSchemaReady = !!(rfqExists && rfqExists.rows[0].t);
  const fnExists = await pool.query(
    "SELECT to_regprocedure('public.p2p_sync_row(text,jsonb)') AS f").catch(() => null);
  store.p2pSyncFnReady = !!(fnExists && fnExists.rows[0].f);
  const existing = new Set((await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"))
    .rows.map((r) => r.table_name));
  for (const [key, table, fields] of P2P_TABLES) {
    if (!store.p2pSchemaReady || !existing.has(table)) { store[key] = []; continue; }
    const rows = (await pool.query(`SELECT * FROM ${table}`)).rows;
    store[key] = rows.map((r) => Object.fromEntries(fields.map((f) => {
      let v = r[snake(f)];
      if (v instanceof Date) v = f.endsWith("At") ? v.toISOString() : v.toISOString().slice(0, 10);
      if (typeof v === "string" && /^-?\d+$/.test(v) && /Paise$|nextNumber|versionNo|approvalLevel|itemNo|paymentTermsDays|priceUnit|raSeq|paymentDays|deliveryDays/.test(f)) v = Number(v);
      return [f, v === undefined ? null : v];
    })));
  }
}
async function syncP2P(client, store, ctx = {}) {
  if (store.p2pSchemaReady === false) return;
  /* QA-09: with schema v10 the only P2P write path is the SECURITY DEFINER
     p2p_sync_row with app.current_user_id/company_id session checks.
     Only rows of companies the acting user can access are synced (other
     companies' rows cannot have changed in this request - IDOR guard).
     No acting user (initial seed / failed login) => no P2P rows to sync. */
  const actor = ctx.userId ? store.users.find((u) => u.id === ctx.userId) : null;
  const accessible = actor
    ? (actor.role === "Admin" ? null
       : new Set((actor.companyIds || []).map(uuidify)))
    : new Set();
  let sessionCompany = null;
  for (const [key, table, fields] of P2P_TABLES) {
    if (store.p2pDocSchemaReady === false
      && ["p2p_budgets","pr_header","pr_item","po_header","po_item","po_versions"].includes(table)
      && !(store[key] || []).length) continue;
    if (store.p2pGrnSchemaReady === false
      && ["grn_header","grn_item","ses_header","ses_item","ses_measurements","inventory_stock_summary","inventory_ledger"].includes(table)
      && !(store[key] || []).length) continue;
    if (store.p2pBillSchemaReady === false
      && ["p2p_tds_sections","bill_header","bill_item","bill_tds_breakup","retention_ledger"].includes(table)
      && !(store[key] || []).length) continue;
    if (store.p2pPaySchemaReady === false
      && ["note_header","note_item","payment_header","payment_alloc"].includes(table)
      && !(store[key] || []).length) continue;
    if (store.p2pWave2SchemaReady === false
      && ["p2p_attachments","p2p_delegations"].includes(table)) continue;
    if (store.p2pRfqSchemaReady === false
      && ["rfq_header","rfq_item","rfq_supplier","comparative_header","comparative_item"].includes(table)) continue;
    const cols = fields.map(snake);
    const updates = cols.slice(1).map((c) => `${c}=EXCLUDED.${c}`).join(",");
    for (const row of store[key] || []) {
      const companyUuid = uuidify(row.companyId);
      if (store.p2pSyncFnReady && accessible && !accessible.has(companyUuid)) continue;
      if (store.p2pSyncFnReady && !actor) continue;
      const vals = fields.map((f) => {
        let v = row[f] === undefined ? null : row[f];
        /* NOT NULL boolean columns: domain rows may omit flags (isLegacy,
           bankChangeHold, taxInclusive...); explicit NULL would violate. */
        if (v === null && /^(isSelected$|is|has|bankChangeHold$|postingBlock|purchasingBlock|msme$|tdsApplicable|panMissing|grBasedIv|approvedVendor|batchManaged|serialManaged|active$|hardStop$|gstRegistered|isDefault|overDeliveryOverrideApproved|paymentHold|affectsQty|glPosting|tbUnchanged|unlinkedLegacyDocuments)/.test(f)) v = false;
        if (UUID_FIELDS.has(f)) v = uuidify(v);
        if (["changes","snapshot","input","blockReasons","warnings","advanceAllocations","counts","errors","docTypes","actions"].includes(f))
          v = v===null||v===undefined ? null : typeof v === "string" ? v : JSON.stringify(v);
        return v;
      });
      if (store.p2pSyncFnReady) {
        if (sessionCompany !== companyUuid) {
          await client.query(
            "SELECT set_config('app.current_user_id',$1,true),"
            + " set_config('app.current_company_id',$2,true)",
            [uuidify(actor.id), companyUuid]);
          sessionCompany = companyUuid;
        }
        const obj = Object.fromEntries(cols.map((c, i) => {
          let v = vals[i];
          if (["changes","snapshot","input","block_reasons","warnings","advance_allocations","counts","errors","doc_types","actions"].includes(c)
              && typeof v === "string") { try { v = JSON.parse(v); } catch (_) {} }
          return [c, v];
        }));
        await client.query("SELECT p2p_sync_row($1,$2::jsonb)", [table, JSON.stringify(obj)]);
      } else {
        await client.query(
          `INSERT INTO ${table}(${cols.join(",")}) VALUES(${cols.map((_, i) => "$" + (i + 1)).join(",")})
           ON CONFLICT(id) DO UPDATE SET ${updates}`, vals);
      }
    }
  }
}

async function loadState(pool, store) {
  const q = async (sql) => (await pool.query(sql)).rows;
  store.companies = (await q("SELECT * FROM companies")).map((r) =>
    ({ id: r.id, code: r.code, name: r.name, gstin: r.gstin, pan: r.pan, state: r.state,
       framework: r.framework === 'Ind AS' ? 'Ind AS' : 'AS' }));
  store.users = (await q("SELECT * FROM users")).map((r) =>
    ({ id: r.id, email: r.email, name: r.name, passwordHash: r.password_hash, role: r.role,
       companyIds: r.company_ids || [], failedLogins: r.failed_logins,
       lockedUntil: r.locked_until ? new Date(r.locked_until).toISOString() : null,
       active: r.active, mustChangePassword: !!r.must_change_password }));
  store.ledgers = (await q("SELECT * FROM ledgers")).map((r) =>
    ({ id: r.id, companyId: r.company_id, name: r.name, groupName: r.group_name,
       root: r.root, isControl: r.is_control, active: r.active,
       openingBalancePaise: Number(r.opening_balance_paise), openingType: r.opening_type }));
  store.periods = (await q("SELECT * FROM accounting_periods")).map((r) =>
    ({ id: r.id, companyId: r.company_id, fy: r.fy,
       periodStart: new Date(r.period_start).toISOString().slice(0, 10),
       periodEnd: new Date(r.period_end).toISOString().slice(0, 10), status: r.status }));
  store.vouchers = (await q("SELECT * FROM vouchers ORDER BY created_at")).map((r) =>
    ({ id: r.id, companyId: r.company_id, series: r.series, number: r.number, fy: r.fy,
       date: new Date(r.voucher_date).toISOString().slice(0, 10), type: r.type,
       narration: r.narration, source: r.source, status: r.status,
       createdBy: r.created_by, approvedBy: r.approved_by,
       reversalOf: r.reversal_of, reversedBy: r.reversed_by,
       idempotencyKey: r.idempotency_key,
       createdAt: new Date(r.created_at).toISOString() }));
  store.journalLines = (await q("SELECT * FROM journal_lines")).map((r) =>
    ({ id: r.id, voucherId: r.voucher_id, ledgerId: r.ledger_id,
       debitPaise: Number(r.debit_paise), creditPaise: Number(r.credit_paise) }));
  store.changeRequests = (await q("SELECT * FROM master_change_requests")).map((r) =>
    ({ id: r.id, companyId: r.company_id, entity: r.entity, entityId: r.entity_id,
       changes: r.changes, status: r.status, requestedBy: r.requested_by, decidedBy: r.decided_by }));
  store.masters = (await q("SELECT * FROM masters")).map((r) =>
    ({ companyId: r.company_id, entity: r.entity, entityId: r.entity_id, data: r.data }));
  await loadP2P(pool, store);
  store.revokedTokens = new Set((await q("SELECT jti FROM revoked_tokens")).map((r) => r.jti));
  store.auditLog = (await q("SELECT * FROM audit_log ORDER BY seq")).map((r) =>
    ({ seq: Number(r.seq), at: new Date(r.at).toISOString(), userId: r.user_id,
       userEmail: r.user_email, action: r.action, entity: r.entity, entityId: r.entity_id,
       oldValue: r.old_value, newValue: r.new_value, requestId: r.request_id || null, prevHash: r.prev_hash, hash: r.hash }));
}

function makeSync(pool, store) {
  let chain = Promise.resolve();
  return function sync(ctx = {}) {
    chain = chain.then(() => syncOnce(pool, store, ctx));
    return chain;
  };
}

async function syncOnce(pool, store, ctx = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const c of store.companies)
      await client.query(
        `INSERT INTO companies(id,code,name,gstin,pan,state,framework) VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT(id) DO UPDATE SET code=EXCLUDED.code,name=EXCLUDED.name,
           gstin=EXCLUDED.gstin,pan=EXCLUDED.pan,state=EXCLUDED.state,framework=EXCLUDED.framework`,
        [uuidify(c.id), c.code || c.id, c.name, c.gstin || null, c.pan || null, c.state || null,
         c.framework === 'Ind AS' ? 'Ind AS' : 'AS']);
    for (const u of store.users)
      await client.query(
        `INSERT INTO users(id,email,name,password_hash,role,company_ids,failed_logins,
           locked_until,active,must_change_password) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT(id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,
           password_hash=EXCLUDED.password_hash,role=EXCLUDED.role,
           company_ids=EXCLUDED.company_ids,failed_logins=EXCLUDED.failed_logins,
           locked_until=EXCLUDED.locked_until,active=EXCLUDED.active,
           must_change_password=EXCLUDED.must_change_password`,
        [uuidify(u.id), u.email, u.name, u.passwordHash, u.role,
         (u.companyIds || []).map(uuidify), u.failedLogins || 0,
         u.lockedUntil || null, u.active !== false, !!u.mustChangePassword]);
    for (const l of store.ledgers)
      await client.query(
        `INSERT INTO ledgers(id,company_id,name,group_name,root,is_control,active,
           opening_balance_paise,opening_type) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,group_name=EXCLUDED.group_name,
           root=EXCLUDED.root,is_control=EXCLUDED.is_control,active=EXCLUDED.active,
           opening_balance_paise=EXCLUDED.opening_balance_paise,opening_type=EXCLUDED.opening_type`,
        [uuidify(l.id), uuidify(l.companyId), l.name, l.groupName, l.root,
         !!l.isControl, l.active !== false, l.openingBalancePaise || 0, l.openingType || "Dr"]);
    for (const p of store.periods)
      await client.query(
        `INSERT INTO accounting_periods(id,company_id,fy,period_start,period_end,status)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status`,
        [uuidify(p.id), uuidify(p.companyId), p.fy, p.periodStart, p.periodEnd, p.status]);
    /* Vouchers append-only: insert new; existing rows get status fields only
       (column grant + trigger protect everything else). Two passes so
       reversal_of/reversed_by FKs resolve. */
    for (const v of store.vouchers)
      await client.query(
        `INSERT INTO vouchers(id,company_id,series,number,fy,voucher_date,type,narration,
           source,status,created_by,approved_by,idempotency_key,created_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(id) DO NOTHING`,
        [uuidify(v.id), uuidify(v.companyId), v.series, v.number, v.fy, v.date, v.type,
         v.narration || "", v.source || "manual", v.status,
         uuidify(v.createdBy), uuidify(v.approvedBy), v.idempotencyKey || null,
         v.createdAt || new Date().toISOString()]);
    for (const v of store.vouchers)
      await client.query(
        `UPDATE vouchers SET status=$2, approved_by=$3, reversed_by=$4, reversal_of=$5
         WHERE id=$1 AND (status IS DISTINCT FROM $2 OR approved_by IS DISTINCT FROM $3
           OR reversed_by IS DISTINCT FROM $4 OR reversal_of IS DISTINCT FROM $5)`,
        [uuidify(v.id), v.status, uuidify(v.approvedBy), uuidify(v.reversedBy), uuidify(v.reversalOf)]);
    for (const l of store.journalLines)
      await client.query(
        `INSERT INTO journal_lines(id,voucher_id,ledger_id,debit_paise,credit_paise)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING`,
        [uuidify(l.id), uuidify(l.voucherId), uuidify(l.ledgerId), l.debitPaise, l.creditPaise]);
    for (const cr of store.changeRequests)
      await client.query(
        `INSERT INTO master_change_requests(id,company_id,entity,entity_id,changes,status,
           requested_by,decided_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,decided_by=EXCLUDED.decided_by`,
        [uuidify(cr.id), uuidify(cr.companyId), cr.entity, cr.entityId,
         JSON.stringify(cr.changes || {}), cr.status, uuidify(cr.requestedBy), uuidify(cr.decidedBy)]);
    for (const m of store.masters)
      await client.query(
        `INSERT INTO masters(company_id,entity,entity_id,data) VALUES($1,$2,$3,$4)
         ON CONFLICT(company_id,entity,entity_id) DO UPDATE SET data=EXCLUDED.data`,
        [uuidify(m.companyId), m.entity, m.entityId, JSON.stringify(m.data || {})]);
    await syncP2P(client, store, ctx);
    for (const jti of store.revokedTokens || [])
      await client.query("INSERT INTO revoked_tokens(jti) VALUES($1) ON CONFLICT DO NOTHING", [jti]);
    for (const a of store.auditLog)
      if (store.p2pWave2SchemaReady) await client.query(
        `INSERT INTO audit_log(seq,at,user_id,user_email,action,entity,entity_id,
           old_value,new_value,request_id,prev_hash,hash) OVERRIDING SYSTEM VALUE
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(seq) DO NOTHING`,
        [a.seq, a.at, uuidify(a.userId), a.userEmail, a.action, a.entity,
         a.entityId ? String(a.entityId) : null,
         a.oldValue == null ? null : JSON.stringify(a.oldValue),
         a.newValue == null ? null : JSON.stringify(a.newValue),
         a.requestId || null, a.prevHash, a.hash]);
      else await client.query(
        `INSERT INTO audit_log(seq,at,user_id,user_email,action,entity,entity_id,
           old_value,new_value,prev_hash,hash) OVERRIDING SYSTEM VALUE
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(seq) DO NOTHING`,
        [a.seq, a.at, uuidify(a.userId), a.userEmail, a.action, a.entity,
         a.entityId ? String(a.entityId) : null,
         a.oldValue == null ? null : JSON.stringify(a.oldValue),
         a.newValue == null ? null : JSON.stringify(a.newValue), a.prevHash, a.hash]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { client.release(); }
}

const EXPECTED_SCHEMA_VERSION = 13;
module.exports = { connect, ensureSchema, ensureAppRole, loadState, makeSync, uuidify, EXPECTED_SCHEMA_VERSION };
