"use strict";
/* Wave 1 real-PostgreSQL probe (QA-01/QA-02/QA-09): schema v11 +
   app_user privileges + SECURITY DEFINER sync + posted immutability.
   Requires embedded-postgres installed separately (not a runtime dep):
     npm i --no-save embedded-postgres   (run as non-root user)
   node server/test-p2p-pg.js */
const EmbeddedPostgres = require("embedded-postgres").default;
const { Pool } = require("pg");
const path = require("node:path");
const ROOT = require("node:path").join(__dirname, "..");
const { Store, uid } = require(path.join(ROOT, "server/src/core"));
const { createUser } = require(path.join(ROOT, "server/src/http"));
const p2p = require(path.join(ROOT, "server/src/p2p"));
const persist = require(path.join(ROOT, "server/src/persist"));
let pass = 0; const failures = [];
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS", name, extra); }
  else { failures.push(name); console.log("FAIL", name, extra); } };
async function expectErr(name, fn, re) {
  try { await fn(); ok(name, false, "no error thrown"); }
  catch (e) { ok(name, re.test(e.message), e.message.slice(0, 160)); }
}
async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir: require("node:path").join(require("node:os").tmpdir(), "nexora-pg-probe-data"), user: "owner", password: "OwnerPw123!",
    port: 55433, persistent: false });
  await pg.initialise(); await pg.start(); await pg.createDatabase("nexora");
  const owner = new Pool({ host: "127.0.0.1", port: 55433, user: "owner",
    password: "OwnerPw123!", database: "nexora" });
  try {
    const ver = await owner.query("SELECT version()");
    console.log("EVIDENCE PG:", ver.rows[0].version);
    await persist.ensureSchema(owner);
    await persist.ensureAppRole(owner, "AppPw123!x");
    const mig = await owner.query("SELECT max(version) v FROM schema_migrations");
    const trg = await owner.query(
      "SELECT count(*)::int c FROM pg_trigger WHERE tgname LIKE 'trg_p2p_%_guard'");
    console.log("EVIDENCE schema v" + mig.rows[0].v, "p2p guard triggers", trg.rows[0].c);
    ok("schema v11 applied", mig.rows[0].v === 11);
    ok("p2p guard triggers >=31", trg.rows[0].c >= 31, "count=" + trg.rows[0].c);
    const app = new Pool({ host: "127.0.0.1", port: 55433, user: "app_user",
      password: "AppPw123!x", database: "nexora" });
    try {
      // Build state in memory, sync as app_user through p2p_sync_row
      const store = new Store();
      const company = { id: uid(), code: "CO1", name: "Company One", framework: "AS",
        gstin: "27ABCDE1234F1Z0", pan: "ABCDE1234F", state: "Maharashtra" };
      store.companies.push(company);
      const admin = createUser(store, null, { email: "admin@x.in", name: "Admin",
        password: "Str0ng!Passw0rd", role: "Admin", companyIds: [company.id] });
      const buyer = createUser(store, admin, { email: "buyer@x.in", name: "Buyer",
        password: "Str0ng!Passw0rd", role: "Buyer", companyIds: [company.id] });
      ok("QA-07 Buyer user created in domain", buyer.role === "Buyer");
      p2p.seedDefaults(store, admin, company.id);
      const branch = store.p2pBranches[0];
      branch.state = "Maharashtra"; branch.stateCode = "27"; branch.pin = "411001";
      branch.gstin = "27ABCDE1234F2ZZ"; branch.gstRegistered = true;
      const vendor = p2p.createVendor(store, admin, company.id, {
        name: "Acme Steel", address: "Plot 1", state: "Maharashtra", stateCode: "27",
        pin: "400601", pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z0",
        gstRegistrationType: "regular", bankAccount: "50100123456789",
        ifsc: "HDFC0001234", branchId: branch.id, idempotencyKey: "v1" }, "secret").vendor;
      store.p2pVendors[0].approvalStatus = "Approved";
      const fxVendor = p2p.createVendor(store, admin, company.id, {
        name: "Foreign Inc", country: "US", address: "Ohio", pan: "US-TAX-1",
        gstRegistrationType: "import", currency: "USD", paymentMethod: "SWIFT",
        bankAccount: "US1234567890", ifsc: "CHASUS33", branchId: branch.id,
        idempotencyKey: "vfx" }, "secret").vendor;
      store.p2pVendors.find((v) => v.id === fxVendor.id).approvalStatus = "Approved";
      const item = p2p.createItem(store, admin, company.id, {
        name: "Steel", type: "stock", materialGroup: "STEEL", hsnSac: "7208",
        gstRatePercent: "18", branchId: branch.id, storageLocation: "MAIN",
        idempotencyKey: "i1" }).item;
      const po = p2p.createPO(store, admin, company.id, {
        vendorId: vendor.id, branchId: branch.id, idempotencyKey: "po1",
        items: [{ itemId: item.id, qty: "200", deliveryDate: "2026-12-10",
          netPricePaise: 40000, gstRatePercent: "18", plannedFreightPaise: 500000,
          accountAssignmentCat: "STOCK", storageLocation: "MAIN" }] }).po;
      p2p.transitionPO(store, admin, po.id, "submit", {});
      store.p2pPos[0].status = "APPROVED";
      const grn = p2p.createGRN(store, admin, company.id, {
        challanNo: "CH1", docDate: "2026-12-10", postingDate: "2026-12-10",
        idempotencyKey: "g1",
        items: [{ poItemId: po.items[0].id, receivedQty: "150",
          acceptedQty: "150", rejectedQty: "0" }] }).grn;
      p2p.postGRN(store, admin, grn.id);
      const bill = p2p.createBill(store, admin, company.id, {
        vendorId: vendor.id, branchId: branch.id, vendorInvoiceNo: "INV1",
        vendorInvoiceDate: "2026-12-10", postingDate: "2026-12-12",
        tdsApplicable: false, idempotencyKey: "b1",
        items: [{ grnItemId: grn.items[0].id, qty: "150", unitPricePaise: 40300 }] }).bill;
      p2p.postBill(store, admin, bill.id);
      store.p2pSchemaReady = true; store.p2pDocSchemaReady = true;
      store.p2pGrnSchemaReady = true; store.p2pBillSchemaReady = true;
      store.p2pPaySchemaReady = true; store.p2pSyncFnReady = true;
      store.p2pWave2SchemaReady = true;
      const wave2 = require(path.join(ROOT, "server/src/p2p-wave2"));
      wave2.createAttachment(store, admin, company.id, { docType: "PO", docId: po.id,
        filename: "po.pdf", mimeType: "application/pdf",
        contentBase64: Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64") });
      wave2.createDelegation(store, admin, company.id, { delegateId: buyer.id,
        docTypes: ["PR"], actions: ["approve"], validTo: "2099-12-31", reason: "probe" });
      await persist.makeSync(app, store)({ userId: admin.id });
      ok("sync via p2p_sync_row as app_user", true);
      const counts = await app.query(
        "SELECT (SELECT count(*) FROM p2p_vendors)::int vendors,"
        + "(SELECT count(*) FROM bill_header)::int bills,"
        + "(SELECT count(*) FROM journal_lines)::int lines,"
        + "(SELECT COALESCE(sum(debit_paise),0) FROM journal_lines)::bigint dr,"
        + "(SELECT COALESCE(sum(credit_paise),0) FROM journal_lines)::bigint cr");
      console.log("EVIDENCE PG counts:", JSON.stringify(counts.rows[0]));
      ok("PG rows vendors=2 bills=1 Dr=Cr", counts.rows[0].vendors === 2
        && counts.rows[0].bills === 1
        && counts.rows[0].dr === counts.rows[0].cr);
      const fxRow = await app.query(
        "SELECT state_code, pin, country FROM p2p_vendors WHERE id=$1", [fxVendor.id]);
      ok("T075 foreign vendor persisted state/pin NULL",
        fxRow.rows[0].state_code === null && fxRow.rows[0].pin === null
        && fxRow.rows[0].country === "US");
      // QA-01 app_user direct UPDATE/DELETE denied
      await expectErr("QA-01 app_user UPDATE bill_header permission denied",
        () => app.query("UPDATE bill_header SET net_payable_paise=1 WHERE id=$1", [bill.id]),
        /permission denied/);
      await expectErr("QA-01 app_user UPDATE po_item permission denied",
        () => app.query("UPDATE po_item SET net_price_paise=1 WHERE id=$1", [po.items[0].id]),
        /permission denied/);
      await expectErr("QA-01 app_user DELETE grn_header permission denied",
        () => app.query("DELETE FROM grn_header WHERE id=$1", [grn.id]),
        /permission denied/);
      await expectErr("QA-01 app_user DISABLE TRIGGER must be owner",
        () => app.query("ALTER TABLE bill_header DISABLE TRIGGER trg_p2p_bill_header_guard"),
        /must be owner|permission denied/);
      // QA-09 session checks
      const client = await app.connect();
      try {
        await client.query("BEGIN");
        await expectErr("QA-09 p2p_sync_row without session fails",
          () => client.query("SELECT p2p_sync_row('p2p_items',$1::jsonb)",
            [JSON.stringify({ id: item.id, company_id: company.id, name: "X" })]),
          /session user not set/);
        await client.query("ROLLBACK");
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_user_id',$1,true),"
          + " set_config('app.current_company_id',$2,true)",
          [admin.id, "00000000-0000-0000-0000-000000000001"]);
        await expectErr("QA-09 p2p_sync_row wrong company fails",
          () => client.query("SELECT p2p_sync_row('p2p_items',$1::jsonb)",
            [JSON.stringify({ id: item.id, company_id: company.id, name: "X" })]),
          /company mismatch/);
        await client.query("ROLLBACK");
      } finally { client.release(); }
      // Posted immutability even for owner direct SQL
      await expectErr("posted bill UPDATE blocked by trigger (owner SQL)",
        () => owner.query("UPDATE bill_header SET net_payable_paise=1 WHERE id=$1", [bill.id]),
        /immutable/);
      await expectErr("posted GRN item qty UPDATE blocked by trigger",
        () => owner.query("UPDATE grn_item SET accepted_qty=1 WHERE id=$1", [grn.items[0].id]),
        /immutable/);
      await expectErr("inventory_ledger UPDATE blocked by trigger",
        () => owner.query("UPDATE inventory_ledger SET value_paise_delta=1"),
        /immutable/);
      await expectErr("DELETE p2p vendor blocked by trigger",
        () => owner.query("DELETE FROM p2p_vendors WHERE id=$1", [vendor.id]),
        /immutable|violates foreign key/);
      // T036 UTR partial unique
      const payId1 = uid(), payId2 = uid();
      for (const pid of [payId1, payId2]) {
        try {
          await owner.query(
            "INSERT INTO payment_header(id,company_id,branch_id,vendor_id,doc_type,"
            + "posting_date,amount_paise,utr_no,status) VALUES($1,$2,$3,$4,'PAY-ONACC',"
            + "'2026-12-16',1000,'UTR-DUP-1','POSTED')",
            [pid, company.id, branch.id, vendor.id]);
          if (pid === payId2) ok("T036 duplicate UTR index blocks", false, "inserted");
        } catch (e) {
          if (pid === payId2) ok("T036 duplicate UTR index blocks",
            /uq_payment_utr|duplicate key/.test(e.message), e.message.slice(0, 120));
          else throw e;
        }
      }
      // Legit transitions still sync through the definer function
      p2p.transitionBill(store, admin, bill.id, "reverse", { reason: "probe" });
      await persist.makeSync(app, store)({ userId: admin.id });
      const rev = await app.query("SELECT status FROM bill_header WHERE id=$1", [bill.id]);
      ok("bill reversal syncs through p2p_sync_row", rev.rows[0].status === "REVERSED");
      p2p.updatePO(store, admin, po.id, { changeReason: "probe revision",
        items: [{ id: po.items[0].id, itemId: item.id, qty: "200",
          deliveryDate: "2026-12-10", netPricePaise: 41000, gstRatePercent: "18",
          plannedFreightPaise: 500000, accountAssignmentCat: "STOCK",
          storageLocation: "MAIN" }] });
      await persist.makeSync(app, store)({ userId: admin.id });
      const poRow = await app.query(
        "SELECT status, version_no FROM po_header WHERE id=$1", [po.id]);
      ok("PO revision syncs (REVISION_PENDING v2)",
        poRow.rows[0].status === "REVISION_PENDING" && poRow.rows[0].version_no === 2);
      // Load back through persist
      const store2 = new Store();
      await persist.loadState(app, store2);
      console.log("EVIDENCE reload: vendors", store2.p2pVendors.length,
        "bills", store2.p2pBills.length,
        "billNet", store2.p2pBills[0] && store2.p2pBills[0].netPayablePaise,
        "syncFn", store2.p2pSyncFnReady);
      ok("reload state from PG (vendors/bill/syncFn)",
        store2.p2pVendors.length === 2 && store2.p2pBills.length === 1
        && store2.p2pSyncFnReady === true);
      ok("request_hash persisted", !!store2.p2pBills[0].requestHash);
      const w2 = await app.query("SELECT (SELECT count(*) FROM p2p_attachments)::int att,"
        + "(SELECT count(*) FROM p2p_delegations)::int del,"
        + "(SELECT count(*) FROM p2p_vendors WHERE bank_account_hmac IS NOT NULL)::int hmac");
      console.log("EVIDENCE wave2 PG:", JSON.stringify(w2.rows[0]));
      ok("wave2 attachment/delegation/bank-hmac persisted",
        w2.rows[0].att === 1 && w2.rows[0].del === 1 && w2.rows[0].hmac >= 1);
      await expectErr("app_user UPDATE p2p_attachments permission denied",
        () => app.query("UPDATE p2p_attachments SET filename='x'"), /permission denied/);
    } finally { await app.end(); }
  } finally {
    await owner.end(); await pg.stop();
  }
  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log("FAILING:", failures.join(", ")); process.exit(1); }
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
