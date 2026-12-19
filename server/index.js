"use strict";
/* Nexora API server. Env only for secrets: JWT_SECRET (required),
   DATABASE_URL (PostgreSQL; schema in db/schema.sql), ADMIN_EMAIL /
   ADMIN_BOOTSTRAP_PASSWORD (first-boot admin, forced change on first login), CORS_ORIGIN, PORT.
   HTTPS: terminate TLS at the host (Render/Railway/Fly) — never serve
   plain HTTP publicly; database must not be publicly reachable. */
const { Store } = require("./src/core");
const { createApp, createUser } = require("./src/http");

async function main() {
  const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET;
  if (!secret) { console.error("SESSION_SECRET (or JWT_SECRET) env var required"); process.exit(1); }
  process.env.JWT_SECRET = secret;
  const store = new Store();
  if (process.env.DATABASE_URL) {
    try { const pg = await import("pg");       // optional driver
      const pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: true } });
      await pool.query("SELECT 1"); console.log("PostgreSQL reachable; schema: server/db/schema.sql");
      await pool.end();
    } catch (e) { console.error("DATABASE_URL set but pg unavailable/unreachable (details redacted)");
      console.error("Install pg (npm i pg) and apply server/db/schema.sql before go-live."); }
  } else console.log("No DATABASE_URL: in-memory store (dev/tests only, NOT production books)");
  const bootstrapPw = process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.ADMIN_PASSWORD;
  if (process.env.ADMIN_EMAIL && bootstrapPw && !store.users.length) {
    createUser(store, null, { email: process.env.ADMIN_EMAIL, name: "Admin",
      password: bootstrapPw, role: "Admin", mustChangePassword: true });
    console.log("Bootstrap admin created; forced password change on first login. Remove ADMIN_BOOTSTRAP_PASSWORD from env after first login.");
  }
  const port = Number(process.env.PORT || 8080);
  createApp(store).listen(port, () => console.log(`Nexora API on :${port} (HTTPS via host TLS)`));
}
if (require.main === module) main();
module.exports = { main };
