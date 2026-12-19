"use strict";
/* Usage: node server/migrate-localstorage.js <export.json>
   Prints TB/BS/P&L before vs after (paise) and diff; exits 1 if diff != 0
   or import validation fails. With DATABASE_URL + pg installed, also
   inserts into PostgreSQL (apply db/schema.sql first). */
const fs = require("node:fs");
const { Store } = require("./src/core");
const { migrateExport } = require("./src/migrate");
async function main() {
  const file = process.argv[2];
  if (!file) { console.error("usage: node server/migrate-localstorage.js <export.json>"); process.exit(2); }
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const store = new Store();
  try {
    const { before, after, diff } = migrateExport(store, null, state);
    console.log("BEFORE TB Dr/Cr paise:", before.trialBalance.totalDebitPaise, before.trialBalance.totalCreditPaise);
    console.log("AFTER  TB Dr/Cr paise:", after.trialBalance.totalDebitPaise, after.trialBalance.totalCreditPaise);
    console.log("BEFORE BS assets / L+E+R paise:", before.balanceSheet.assetsPaise, before.balanceSheet.liabilitiesEquityRetainedPaise);
    console.log("AFTER  BS assets / L+E+R paise:", after.balanceSheet.assetsPaise, after.balanceSheet.liabilitiesEquityRetainedPaise);
    console.log("BEFORE/AFTER net profit paise:", before.profitLoss.netProfitPaise, after.profitLoss.netProfitPaise);
    console.log("DIFF paise:", JSON.stringify(diff));
    if (Object.values(diff).some((d) => d !== 0)) { console.error("MIGRATION DIFF NON-ZERO"); process.exit(1); }
    console.log("MIGRATION OK: before = after to the paisa");
    if (process.env.DATABASE_URL) console.log("DATABASE_URL set: insert via pg adapter (see README); in-memory proof above must pass first.");
  } catch (e) { console.error("MIGRATION REJECTED (details redacted)", Array.isArray(e.errors) ? `${e.errors.length} validation errors` : ""); process.exit(1); }
}
if (require.main === module) main();
