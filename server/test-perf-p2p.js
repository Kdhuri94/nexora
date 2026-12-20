"use strict";
/* P8 perf: in-process P2P dashboard/reports over seeded store.
   NOT a PostgreSQL EXPLAIN (no PG locally) — disclosed in TEST_REPORT. */
const { Store } = require("./src/core");
const p2p = require("./src/p2p"); const reports = require("./src/p2p-reports");
const N = Number(process.env.PERF_DOCS || 20000);
const store = new Store();
store.companies.push({ id: "co1", code: "CO1", name: "Perf Co", framework: "AS" });
p2p.ensureP2P(store);
for (let i = 0; i < N; i++) {
  store.p2pBills.push({ id: "b" + i, companyId: "co1", vendorId: "v" + (i % 100),
    number: "PB/" + i, vendorInvoiceDate: "2026-12-01", vendorInvoiceNo: "INV"+i, postingDate: "2026-12-01", dueDate: "2026-12-31",
    status: i % 10 ? "POSTED" : "POSTED_BLOCKED", netPayablePaise: 100000,
    paidAmountPaise: 0, grossPaise: 100000, eligibleGstPaise: 18000, tdsPaise: 2000,
    retentionPaise: 0, isDeleted: false });
  store.p2pPos.push({ id: "po" + i, companyId: "co1", vendorId: "v" + (i % 100),
    number: "PO/" + i, date: "2026-11-01", status: "APPROVED", totalPaise: 118000, isDeleted: false });
}
const time = (label, fn) => { const t = Date.now(); const r = fn();
  console.log(label, Date.now() - t + "ms"); return r; };
const dash = time("dashboard " + N + " bills+pos", () => reports.dashboard(store, "co1", {}));
console.log("funnel", JSON.stringify(dash.funnel));
for (const name of ["po-register", "vendor-ledger-ageing", "grir-ageing", "blocked-invoices"])
  time("report " + name, () => reports.report(store, "co1", name, { pageSize: 25 }));
console.log("perf done docs=" + N * 2);
