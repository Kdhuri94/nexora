"use strict";
/* Apply db/schema.sql to DATABASE_URL (schema + immutability triggers).
   Usage: DATABASE_URL=postgres://... npm run migrate
   Requires the pg driver: npm i pg. Secrets via env only; never logged. */
const fs = require("node:fs");
const path = require("node:path");
async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL env var required (use the INTERNAL url on Render)");
    process.exit(2);
  }
  let pg;
  try { pg = await import("pg"); }
  catch { console.error("pg driver missing: run `npm i pg` in server/"); process.exit(2); }
  const sql = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  const pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: true } });
  try {
    await pool.query(sql);
    const r = await pool.query(
      "SELECT count(*)::int AS triggers FROM pg_trigger WHERE tgname LIKE 'trg_%_immutable'");
    console.log(`Schema applied. Immutability triggers present: ${r.rows[0].triggers} (expect 3)`);
    if (r.rows[0].triggers !== 3) process.exit(1);
  } finally { await pool.end(); }
}
if (require.main === module) main().catch(() => {
  console.error("Migration failed (details redacted; check DATABASE_URL / DB reachability)");
  process.exit(1);
});
