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

## Test evidence (node server/test.js — 32 passed, 0 failed)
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

## NOT VERIFIED — direct SQL trigger rejection (no PostgreSQL/docker in env)
Run locally:
  docker run -d --name nexora-pg -e POSTGRES_PASSWORD=test -p 5432:5432 postgres:16
  psql "postgres://postgres:test@localhost:5432/postgres" -f server/db/schema.sql
  psql "postgres://postgres:test@localhost:5432/postgres" -c "INSERT INTO companies(code,name) VALUES('T','Test') RETURNING id;"
  -- insert a ledger+voucher+line, then:
  psql ... -c "UPDATE journal_lines SET debit_paise=1;"   -- expect ERROR: immutable
  psql ... -c "DELETE FROM journal_lines;"                 -- expect ERROR: immutable
  psql ... -c "DELETE FROM audit_log;"                     -- expect ERROR: immutable
Capture the raw ERROR text as evidence; until then this item is NOT VERIFIED.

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
