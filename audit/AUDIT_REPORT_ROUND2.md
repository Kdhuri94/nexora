# Nexora Audit — Round 2 Re-audit (F-01, F-04, F-24, F-25)

Opinion: **NOT READY as statutory books on the live site** until the backend
is deployed and the frontend connected. In code, Round 2 controls exist and
are test-proven against the in-memory adapter.

## Fixed / Still open / New
- Fixed in code: F-04 (RBAC/SoD/maker-checker), F-24 (hash-chained audit),
  F-25 (demo creds removed, scrypt, cookie session, CORS lock, XSS/CSV guards).
- **F-01: Fixed-in-code / Still open on live.** Counts Fixed only when the
  live site uses the API (backend deployed HTTPS + private PostgreSQL +
  frontend connected). GitHub Pages today is still localStorage demo.
- Still open: other 20 findings (F-07..F-23, F-26..F-28) — untouched per scope.
- New: 0.

## Test evidence (node server/test.js — 36 passed, 0 failed; +4 CSRF/log-redaction)
- Migration: before TB Dr/Cr 59,200,000/59,200,000 paise (₹5,92,000) =
  after 59,200,000/59,200,000, diff all 0; BS assets 36,633,600 paise = L+E+R.
- No token: HTTP 401. Maker on /audit: 403. IDOR other company: 404.
  CORS evil origin: 403. Maker approves own: 403 SoD + audit row present.
- Forced failure mid-posting: full rollback (counts unchanged).
- Lockout: 5 wrong passwords -> 423; failed logins audited.
- Audit chain verifies (20 rows); tampered row -> {ok:false, seq:3,
  reason:"hash mismatch (row tampered)"}.
- Whole-DB: TB Dr=Cr 118,100 paise; BS assets 118,000 = L+E+R 118,000.
- localStorage edit cannot change server books (TB unchanged).
- Control-ledger manual block, locked period, float-paise rejection,
  idempotency, checker master approval: pass.

## Step 0 VERIFIED — direct SQL trigger rejection (PostgreSQL 16.16, 2026-12-19)
Local cluster (apt postgresql), schema.sql applied, seeded company/ledgers/
Posted voucher RV-1 with Dr=Cr 59,200,000 paise (₹5,92,000), 1 audit row,
app role `nexora_app` (SELECT/INSERT only on journal_lines/audit_log).
Raw errors verbatim:

Superuser (postgres):
```
UPDATE journal_lines SET debit_paise=1;
ERROR:  immutable: UPDATE on journal_lines is forbidden; use a reversal voucher
CONTEXT:  PL/pgSQL function forbid_mutation() line 2 at RAISE
DELETE FROM journal_lines;
ERROR:  immutable: DELETE on journal_lines is forbidden; use a reversal voucher
UPDATE vouchers SET number=99 WHERE status='Posted';
ERROR:  immutable: posted voucher fields cannot change
DELETE FROM vouchers WHERE status='Posted';
ERROR:  immutable: posted voucher cannot be deleted
DELETE FROM audit_log;  /  UPDATE audit_log SET action='x';
ERROR:  immutable: DELETE on audit_log is forbidden; use a reversal voucher
ERROR:  immutable: UPDATE on audit_log is forbidden; use a reversal voucher
```
App role (nexora_app, non-superuser):
```
UPDATE/DELETE journal_lines -> ERROR:  permission denied for table journal_lines
DELETE/UPDATE audit_log     -> ERROR:  permission denied for table audit_log
DELETE posted voucher       -> ERROR:  permission denied for table vouchers
UPDATE posted voucher       -> ERROR:  immutable: posted voucher fields cannot change
```
Constraints:
```
both-sided line -> ERROR: new row for relation "journal_lines" violates check constraint "journal_lines_check" (100, 100)
both-zero line  -> ERROR: ... violates check constraint "journal_lines_check1" (0, 0)
negative        -> ERROR: ... violates check constraint "journal_lines_debit_paise_check" (-5, 0)
duplicate voucher -> ERROR: duplicate key value violates unique constraint "vouchers_company_id_series_number_fy_key"
```
Whole-DB: `SELECT sum(debit_paise), sum(credit_paise), diff FROM journal_lines`
= 59200000 | 59200000 | 0. Assets net Dr 59,200,000; Income net Cr 59,200,000.
CSRF: mutating POST without/with wrong X-CSRF-Token -> 403
{"error":"CSRF token missing or invalid"}; login issues csrfToken + cookie.
Log redaction: no password/token/secret values or driver error text logged.
Deploy prep: render.yaml blueprint + DEPLOY.md (Steps 1-6); ADMIN_BOOTSTRAP_PASSWORD
with forced change on first login. Backend DEPLOYED free on Render: https://nexora-api-9k5a.onrender.com
(health 200, no-token 401, CORS evil-origin 403 verified live).
PostgreSQL persistence implemented (load on startup, transactional sync,
append-only inserts, schema_migrations v1). Migration refactored OUT of
server runtime: MIGRATE_DATABASE_URL read only by server/migrate-schema.js
(grep proof); render startCommand `node migrate-schema.js && node index.js`;
absent owner URL = skip exit 0; index.js checks schema version == expected
v1 else clear error exit; app pool = DATABASE_URL (app_user) only.
36 in-memory tests + 44 real-PostgreSQL tests pass (restart survival,
lockout persisted, audit chain after restart, concurrent numbering unique,
app_user permission denied / must be owner, SQL Dr=Cr, sample-export import
TB 59,200,000/59,200,000 paise before/after/SQL-net/after-restart, and the
full role matrix with Maker/Checker/Approver/Auditor seeded in PG: maker
/audit 403, maker approve own 403, approver approve own 403 SoD, approver
approves maker's voucher Posted, IDOR other-company voucher 404, auditor
write 403, maker master-approve 403, checker master-approve success).

### Test mapping: 36 in-memory -> real PostgreSQL (test-pg.js)
| In-memory test group (count) | PG-verified | PG status | Why / note |
|---|---|---|---|
| Migration TB/diff/BS (3) | Partial | Ported (TB+diff) | /import into PG, SQL net TB 59200000/59200000, restart TB same; BS not ported (no BS endpoint assertion in PG suite) |
| Password policy + scrypt (2) | No | DB-independent | Pure unit logic; bootstrap + seeded-role logins on PG prove hash verify |
| 401 / cookie flags / CORS allow / CORS block (4) | Partial | Ported except CORS-allow header | 401, cookie, CORS 403 on PG; allow-origin header not asserted |
| Low-privilege 403 / IDOR 404 (2) | Yes | Ported | Maker /audit 403 + IDOR other-company voucher 404 on PG (seeded Maker) |
| CSRF no-token / wrong-token / token issued (3) | Partial | Partial | Mutating POST without token rejected on PG; wrong-token + cookie issuance in-memory only |
| Draft 201 / idempotency / SoD / approver approve / audit row (5) | Yes | Ported | Maker draft 201, idempotency, maker-own 403, approver-own 403 SoD, approver approves maker's voucher Posted, all on PG; audit row via chain verify |
| Control block / module allow / locked period / unbalanced / rollback (5) | Partial | Partial | Unbalanced 400 ported; rest are core-engine unit tests + DB constraints verified Step 0 |
| Master maker-checker (2) | Yes | Ported | Maker master-approve 403, checker approves master change, on PG (seeded Checker) |
| Lockout 423 / failed logins audited (2) | Partial | Ported (lockout) | 423 + survives restart on PG; failed-login audit rows in-memory |
| Chain verify / tamper flagged / GET /audit (3) | Partial | Ported except tamper | Chain ok after restart on PG; tamper is unit test (app_user cannot tamper audit_log anyway) |
| localStorage edit / whole-DB Dr=Cr (2) | Partial | Ported (Dr=Cr) | SQL sums on PG; localStorage test is frontend/unit, DB-independent |
| Log redaction (1) | No | DB-independent | Static source scan |
| A = L + E + retained (1) | No | DB-independent | Report-math unit test; PG TB equality covers persistence |
| XSS escape + CSV guard (1) | No | DB-independent | Pure unit logic |
Total: 36 in-memory; PG suite 44 tests incl. PG-only (migration script
apply/skip, concurrent numbering, app_user privilege errors, logout
invalidation, restart survival, import TB, seeded role matrix).
PG-verified = Yes: role/RBAC/SoD/IDOR/master maker-checker groups.
PG-verified = No: DB-independent unit/static tests only (password/scrypt,
log redaction, A=L+E, XSS/CSV). Partial = part ported, remainder unit or
in-memory only as noted. None silently dropped. F-01 Fixed (live) once this build deploys + env switch done;
frontend API login panel added (cookie+CSRF+logout), local demo unchanged.

## Go-live checklist (backend)
1. Private PostgreSQL (not public), apply schema.sql, app role without
   UPDATE/DELETE on journal_lines/audit_log (privilege notes in schema).
2. HTTPS host for server/; env-only secrets (server/.env.example);
   JWT_SECRET + DATABASE_URL + ADMIN_* set in host, never in repo.
3. npm i pg, wire PG adapter, migrate export (diff must be 0 paise).
4. Frontend API URL configured, cookie login verified live, CORS origin
   https://kdhuri94.github.io only. Then F-01 = Fixed on live.
5. Backup/restore drill + verify-audit-chain on production rows.
6. CA sign-off items: framework (Ind AS/AS — still unfilled placeholder),
   Schedule III, GST/TDS masters (later rounds).

This is a technical audit aid. Statutory sign-off requires a practising Chartered Accountant.
