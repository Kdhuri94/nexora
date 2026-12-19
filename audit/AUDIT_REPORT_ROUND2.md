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
with forced change on first login. Backend NOT deployed yet (needs owner account),
so F-01 remains Fixed-in-code / Still open on live.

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
