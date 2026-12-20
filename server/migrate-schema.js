"use strict";
/* Owner migration step — the ONLY place MIGRATE_DATABASE_URL is read.
   Render startCommand: node migrate-schema.js && node index.js
   - MIGRATE_DATABASE_URL absent  -> skip, exit 0 (normal app_user deploys;
     index.js then verifies schema version and fails clearly if stale).
   - Present (owner URL, first deploy / schema change) -> apply idempotent
     schema + triggers + grants + schema_migrations, create app_user when
     APP_DB_PASSWORD set. Failure -> exit 1, app must not start.
   Remove MIGRATE_DATABASE_URL from env after migration; for later schema
   changes run this from a laptop with the external owner URL instead of
   putting owner credentials back on the service. Secrets never logged. */
const persistLib = require("./src/persist");
async function main() {
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) { console.log("Migration skipped (no owner URL configured)"); return; }
  const pool = await persistLib.connect(url);
  try {
    await persistLib.ensureSchema(pool);
    await persistLib.ensureAppRole(pool, process.env.APP_DB_PASSWORD);
    const r = await pool.query(
      "SELECT count(*)::int AS triggers FROM pg_trigger WHERE tgname LIKE 'trg_%_immutable'");
    const g = await pool.query(
      "SELECT count(*)::int AS triggers FROM pg_trigger WHERE tgname LIKE 'trg_p2p_%_guard'");
    const v = await pool.query("SELECT max(version) AS v FROM schema_migrations");
    console.log(`Migration applied: schema_migrations v${v.rows[0].v}, immutability triggers ${r.rows[0].triggers} (expect 3), p2p guard triggers ${g.rows[0].triggers} (expect >=29)`);
    if (r.rows[0].triggers !== 3 || g.rows[0].triggers < 29 || v.rows[0].v !== persistLib.EXPECTED_SCHEMA_VERSION)
      process.exit(1);
  } finally { await pool.end(); }
}
if (require.main === module) main().catch(() => {
  console.error("Migration failed (details redacted); app will not start");
  process.exit(1);
});
