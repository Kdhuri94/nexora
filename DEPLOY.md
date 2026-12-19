# Nexora backend deploy (Render + PostgreSQL)

F-01 counts **Fixed (live)** only after Step 6 passes on the deployed site.
Until then: Fixed-in-code / Still open on live.

## Step 0 — local trigger test (DONE 2026-12-19, PostgreSQL 16.16)
Schema + seed applied; direct SQL rejected for superuser (trigger) and
app role `nexora_app` (permission denied). Raw errors in
`audit/AUDIT_REPORT_ROUND2.md`. Re-run anywhere:
`psql "$DATABASE_URL" -f server/db/schema.sql` then try
`UPDATE journal_lines SET debit_paise=1;` / `DELETE FROM journal_lines;`.

## Step 1 — Render PostgreSQL
New → PostgreSQL, region **Singapore** (closest to India).
**Free tier: deploy + Step 6 tests with dummy data only.** Free Postgres
expires (30 days + grace, then data deleted) and has backup limits — check
current Render pricing/docs. **Import real company data only after paid
Postgres + automatic backups are on.** Free web service sleeps; first
request slow — fine for testing. Backend uses the **Internal** Database
URL; External URL only for your own admin `psql`.

**DB roles (critical):** Render's default DB user is the **owner** — it can
`ALTER TABLE ... DISABLE TRIGGER` / `DROP TRIGGER`, so the app must never
run as owner. Owner = migrations from your laptop only. `app_user` =
backend `DATABASE_URL`, SELECT/INSERT only on `journal_lines`/`audit_log`,
no UPDATE/DELETE, no ALTER/DROP (see `server/db/app-role.sql`).

## Step 2 — Backend web service
New → Web Service (or Blueprint with `render.yaml` in repo root), connect
GitHub repo `Kdhuri94/erp-finance-dashboard`:
- Root directory: `server`
- Build: `npm install` · Start: `node index.js` · Health check: `/health`
- Env vars in Render dashboard only (never commit `.env`):

| Var | Value |
|---|---|
| `DATABASE_URL` | Internal Database URL **of `app_user`** (not owner) |
| `SESSION_SECRET` | `openssl rand -hex 32` output |
| `ALLOWED_ORIGIN` | `https://kdhuri94.github.io` (origin only, no path) |
| `NODE_ENV` | `production` |
| `ADMIN_EMAIL` | your admin email |
| `ADMIN_BOOTSTRAP_PASSWORD` | first login only; forced change, then delete from env |

## Step 3 — Migration and data
1. As **owner** (External URL from your laptop): `cd server && npm run migrate`
   (applies `db/schema.sql` incl. immutability triggers; expects 3 triggers).
2. As owner, create the least-privilege app role:
   `psql "$OWNER_DATABASE_URL" -v app_password='STRONG_RANDOM' -f server/db/app-role.sql`
3. Change the web service `DATABASE_URL` to the **app_user** internal URL
   and redeploy. Owner URL stays out of the web service env.
4. Re-run the trigger test on **production** DB via `psql` as **app_user**:
   `UPDATE journal_lines SET debit_paise=1;` → `permission denied`;
   `ALTER TABLE journal_lines DISABLE TRIGGER ALL;` → `must be owner`.
   Local pass ≠ prod pass.
3. Export localStorage JSON from the site; import:
   `npm run migrate:data -- export.json` — never push real data to the repo.
4. TB after import must match: **Dr ₹5,92,000 = Cr ₹5,92,000** (diff 0 paise).
5. Login as bootstrap admin → password change is forced
   (`POST /auth/change-password`) → remove `ADMIN_BOOTSTRAP_PASSWORD` from
   env → create Maker/Checker/Approver/Auditor users.

## Step 4 — Cookie / CSRF (cross-site)
`github.io` → `onrender.com` is cross-site, so the session cookie is
`HttpOnly; Secure; SameSite=None` and **CSRF double-submit is mandatory
and implemented**: login sets a `nexora_csrf` cookie + returns `csrfToken`;
every mutating cookie-authenticated request must send header
`X-CSRF-Token: <same value>` (frontend `fetch(..., {credentials:'include'})`).
Best long-term: own domain (`app.` + `api.` subdomains = same site,
`SameSite=Lax`). Some browsers block third-party cookies — if login does
not stick, the domain option is the fix.

## Step 5 — Frontend switch
Set API base URL in the app to the Render URL, stop using localStorage for
books (UI prefs only), redeploy GitHub Pages.

## Step 6 — Live verification (all must pass before F-01 = Fixed live)
- `curl -i https://<api>/vouchers` → 401
- Maker on `/audit` → 403; other Origin → CORS 403
- Mutating POST without `X-CSRF-Token` → 403
- DevTools localStorage edit + reload → books unchanged
- Cookie flags in DevTools → Application: HttpOnly, Secure, SameSite
- Direct SQL UPDATE/DELETE on prod as owner → raw `ERROR: immutable...`;
  as **app_user** → `permission denied`, and
  `ALTER TABLE journal_lines DISABLE TRIGGER ALL;` → `must be owner`
- `npm run verify-audit` on prod rows → pass; tamper a copy → fail
- Whole-DB: `SELECT sum(debit_paise), sum(credit_paise) FROM journal_lines;` equal
- Backup → restore into copy DB → TB matches again (**mandatory**; without
  app_user privilege test + backup restore test, F-01/F-02 are NOT
  "Fixed (live)")

## Operations
- Paid web instance (free sleeps; first request slow). HTTPS is Render
  default; keep DB off public internet (internal URL only for the app).
- Logs never contain passwords/tokens/secrets (redaction test in
  `server/test.js`); driver errors are logged without details.
- Admin recovery: keep `ADMIN_EMAIL` access; if the admin password is
  lost, reset via DB `users.password_hash` (scrypt) with the External URL,
  then audit-log the reset. Document who holds the Render account.


## Persistence (deployed 2026-12-19)
Backend live: https://nexora-api-9k5a.onrender.com (free plan).
State loads from PostgreSQL on startup; every mutating request syncs in one
transaction (append-only vouchers/journal_lines/audit_log).
**Migration is separate:** `MIGRATE_DATABASE_URL` is read ONLY by
`server/migrate-schema.js` (grep proof), never by the server runtime.
Render startCommand: `node migrate-schema.js && node index.js` — absent
owner URL = migration skips (exit 0), index.js verifies schema version
(expected v1) and exits with a clear error if stale/unmigrated.
Set `MIGRATE_DATABASE_URL` (owner) + `APP_DB_PASSWORD` for ONE deploy ->
schema_migrations v1, triggers, grants, app_user created. Then set
`DATABASE_URL` to the **app_user** internal URL
(postgres://app_user:<APP_DB_PASSWORD>@<internal-host>/nexora) and REMOVE
`MIGRATE_DATABASE_URL` immediately (short exposure window). Later schema
changes: run `npm run migrate` from a laptop with the external owner URL;
do NOT put owner credentials back on the service. Migration failure =
exit 1, app does not start.
First deploy temporary state: DATABASE_URL was owner URL until switch above.
Verify: /health 200, no-token 401, evil origin 403, login, TB, logout.
