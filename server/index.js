"use strict";
/* Nexora API server. Env only for secrets: JWT_SECRET (required),
   DATABASE_URL (PostgreSQL; schema in db/schema.sql), ADMIN_EMAIL /
   ADMIN_PASSWORD (first-boot admin), CORS_ORIGIN, PORT.
   HTTPS: terminate TLS at the host (Render/Railway/Fly) — never serve
   plain HTTP publicly; database must not be publicly reachable. */
const { Store } = require("./src/core");
const { createApp, createUser } = require("./src/http");

async function main() {
  if (!process.env.JWT_SECRET) { console.error("JWT_SECRET env var required"); process.exit(1); }
  const store = new Store();
  if (process.env.DATABASE_URL) {
    try { const pg = await import("pg");       // optional driver
      const pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: true } });
      await pool.query("SELECT 1"); console.log("PostgreSQL reachable; schema: server/db/schema.sql");
      await pool.end();
    } catch (e) { console.error("DATABASE_URL set but pg unavailable/unreachable:", e.message);
      console.error("Install pg (npm i pg) and apply server/db/schema.sql before go-live."); }
  } else console.log("No DATABASE_URL: in-memory store (dev/tests only, NOT production books)");
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && !store.users.length)
    createUser(store, null, { email: process.env.ADMIN_EMAIL, name: "Admin",
      password: process.env.ADMIN_PASSWORD, role: "Admin", companyIds: [] });
  const port = Number(process.env.PORT || 8080);
  createApp(store).listen(port, () => console.log(`Nexora API on :${port} (HTTPS via host TLS)`));
}
if (require.main === module) main();
module.exports = { main };
