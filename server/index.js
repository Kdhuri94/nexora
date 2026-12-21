"use strict";
/* Nexora API server. Env only for secrets: SESSION_SECRET (required),
   DATABASE_URL (PostgreSQL; state loaded on startup, every mutation synced
   transactionally), ADMIN_EMAIL / ADMIN_BOOTSTRAP_PASSWORD (first-boot
   admin, forced change), ALLOWED_ORIGIN, PORT. HTTPS via host TLS (Render). */
const { Store, uid } = require("./src/core");
const { createApp, createUser } = require("./src/http");
const persistLib = require("./src/persist");

async function main() {
  const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET;
  if (!secret) { console.error("SESSION_SECRET env var required"); process.exit(1); }
  process.env.JWT_SECRET = secret;
  const store = new Store();
  let persist = null;
  let pool = null;
  if (process.env.DATABASE_URL) {
    { const u = process.env.DATABASE_URL || "";
      console.log(`DB URL check: len=${u.length} scheme=${u.startsWith("postgresql://") || u.startsWith("postgres://")} at=${u.includes("@")} spaces=${/\s/.test(u)} quotes=${/["']/.test(u)} appUser=${u.includes("//app_user:")}`); }
    console.log("Startup stage: connecting to database");
    pool = await persistLib.connect(process.env.DATABASE_URL);
    console.log("Startup stage: database connected");
    const mig = await pool.query(
      "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
      .catch(() => null);
    const version = mig && mig.rows.length ? mig.rows[0].version : null;
    if (version !== persistLib.EXPECTED_SCHEMA_VERSION && ![2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(version))
      throw new Error(`Schema version mismatch: expected v${persistLib.EXPECTED_SCHEMA_VERSION}, found ${version === null ? "none (not migrated)" : "v" + version}. Run the migration script (server/migrate-schema.js) as owner first; app runs as app_user only.`);
    if ([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(version))
      console.log(`Schema v${version}: newer P2P steps disabled until owner migration to v13 (RFQ/comparative + PR/PO/GRN controls; deploy migrates when MIGRATE_DATABASE_URL is set, then remove MIGRATE_DATABASE_URL + APP_DB_PASSWORD)`);
    console.log("Startup stage: loading state");
    await persistLib.loadState(pool, store);
    persist = persistLib.makeSync(pool, store);
    console.log(`PostgreSQL persistence ON: ${store.users.length} users, ` +
      `${store.vouchers.length} vouchers, ${store.auditLog.length} audit rows loaded`);
  } else console.log("No DATABASE_URL: in-memory store (dev/tests only, NOT production books)");

  if (!store.companies.length) {           // first-boot seed so API is usable
    const company = { id: uid(), code: "NEXORA", name: "Nexora Demo Company", framework: "AS" };
    store.companies.push(company);
    store.ledgers.push(
      { id: uid(), companyId: company.id, name: "Cash-in-Hand", groupName: "Cash-in-Hand",
        root: "Assets", isControl: false, active: true, openingBalancePaise: 0, openingType: "Dr" },
      { id: uid(), companyId: company.id, name: "Sales Income", groupName: "Direct Income",
        root: "Income", isControl: false, active: true, openingBalancePaise: 0, openingType: "Cr" });
    store.audit(null, "seed.company", "company", company.id, null, { code: company.code });
  }
  const bootstrapPw = process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.ADMIN_PASSWORD;
  if (process.env.ADMIN_EMAIL && bootstrapPw && !store.users.length) {
    createUser(store, null, { email: process.env.ADMIN_EMAIL, name: "Admin",
      password: bootstrapPw, role: "Admin", mustChangePassword: true });
    console.log("Bootstrap admin created; forced password change on first login. Remove ADMIN_BOOTSTRAP_PASSWORD from env after first login.");
  }
  /* Dummy/UAT multi-role seed (SoD walkthrough): only when explicitly set,
     e.g. UAT_SEED_USERS="checker@uat.local:Checker:pw,approver@uat.local:Approver:pw".
     Never set in production. */
  for (const spec of String(process.env.UAT_SEED_USERS || "").split(",").filter(Boolean)) {
    const [email, role, password] = spec.split(":");
    if (email && role && password && !store.users.some((u) => u.email === email))
      createUser(store, null, { email, name: role + " (UAT)", password, role, companyIds: store.companies.map((c) => c.id) });
  }
  if (persist) { console.log("Startup stage: initial sync"); await persist(); }
  const port = Number(process.env.PORT || 8080);
  createApp(store, { persist, pool }).listen(port, () =>
    console.log(`Nexora API on :${port} (HTTPS via host TLS)`));
}
if (require.main === module) main().catch((e) => {
  // Schema-version errors are safe + must be clear; others redacted.
  const safeCode = e && /^[A-Z0-9_]{3,12}$/.test(e.code || "") ? ` code=${e.code}` : "";
  const safeName = e && /^[A-Za-z]{3,30}$/.test(e.name || "") ? ` name=${e.name}` : "";
  const msg = /Schema version mismatch/.test(e.message) ? e.message
    : `Startup failed (details redacted)${safeCode}${safeName}`;
  console.error(msg);
  process.exit(1); });
module.exports = { main };
