# Nexora — Remediation Log (Round 1: F-03, F-06, F-05, F-02)

Scope approved by Kiran: fix F-03, F-06, F-05, F-02 only. Other findings untouched.
Framework assumed AS (not Ind AS), multi-company. Branch: local `audit-fixes`;
backup of pre-fix files in `audit/backup-round1/`. One-commit-per-fix could not be
done through the snapshot-push route; parent pushes a single commit (documented
deviation). No posted historical data was edited; migration converts units only.

| ID | Root cause | Standard / law applied | Files changed | Migration | Data correction | Test | Before → After |
|---|---|---|---|---|---|---|---|
| F-03 | Money stored as JS float rupees with `round2`, so paisa drift and line/header mismatch were possible. | Accounting accuracy; GST invoice rounding (CGST Rules, tax invoice value/rounding); AS presentation. Policy: integer paise, round-half-up per line, residual ≤ ₹1 to Rounding Difference ledger. | app.js, index.html (cache v6.1), README.md | State v5→v6 (`ledgerflow-state-v6`, `moneyUnit:"paise"`); rupee money fields ×100 exactly once via `convertMoneyToPaise`; inputs/display/CSV remain rupees 2dp. | None (unit conversion only). | round1 harness: toPaise half-up (1.005→101p, 2.675→268p), sample integer paise, 10,000 random GST invoices drift=0, rounding-diff 1p posts to ledger, >₹1 imbalance rejected, migration ×100 once. | Sample TB ₹6,57,000.00 float → 65,700,000 paise Dr = Cr; BS ₹4,21,200 → 42,120,000 paise both sides. |
| F-06 | No control-account flag; manual voucher form accepted any ledger, so sub-ledgers could diverge from control. | Control-account integrity (creditors/GST/TDS/inventory control accounts); AS 2/AS 9 sub-ledger discipline. | app.js, README.md | `isControl` flag set by name on sanitize/seed. | None. | Manual blocked for Trade Payables, Input/Output GST, TDS, Inventory, GRNI, Advances; normal manual allowed; `postJournal(manual)` blocked; module posting to Trade Payables allowed. | Manual journal to Trade Payables previously saved → now rejected with message. |
| F-05 | `sanitizeState` silently dropped vouchers/lines with unknown ledgers and coerced values; unbalanced imports were accepted. | Data integrity; books must not change silently on restore (Companies (Accounts) Rules edit-log principle). | app.js, README.md | None. | None; invalid backups now rejected, current books untouched. | Good backup accepted; unbalanced, orphan ledger/company, zero line, negative amount, both-sided line, duplicate voucher number each rejected with error report. | Lossy restore → all-or-nothing `validateImport` with errors list shown to user. |
| F-02 | Regular vouchers had Edit/Delete; save replaced voucher in place with no reversal link or audit entry. | AS 5 / prior-period correction by adjustment, not by rewriting posted data; audit-trail principle. | app.js, README.md | Vouchers gain `status` (Posted/Reversed), `reversalOf`, `reversedBy`; masters gain `deleted` soft-delete flag. | None. | Reverse mirrors entries, REV-001 then REV-002 gapless/unique, original marked Reversed and retained, balance restored, double reversal and reversal-of-reversal blocked, soft-deleted vendor retained as Inactive. UI: Edit/Delete buttons removed, Reverse button only. | Edit/hard-delete → immutable posted vouchers, linked REV reversal + fresh voucher; masters soft-delete only. |

## Test evidence

- `node --check app.js` — pass.
- `node /tmp/round1-test.js .` — **32 passed, 0 failed** (per-fix tests + P2P cycle,
  BRS import/auto-match, depreciation regression in paise).
- `git diff --check` — pass.
- Legacy harnesses `/tmp/finance-test.js`, `/tmp/p2p-test.js` were written for rupee
  amounts; they are superseded by the paise harness above (P2P 34/35 with the one
  failure being the old `version===5` assertion; finance BRS test data is rupee-denominated
  vouchers vs rupee CSV, now correctly converted to paise).

This is a technical audit aid. Statutory sign-off requires a practising Chartered Accountant.

## Round 2 (F-01, F-04, F-24, F-25) — backend in code, live deployment pending

Policy defaults approved by Kiran: Maker create, Checker approve masters,
Approver approve vouchers, Auditor read-only, Admin all except approve own;
session JWT 8h in HttpOnly+Secure+SameSite cookie (never localStorage);
password >=10 upper/lower/digit/special; lockout 5 fails/15 min.
CORS only https://kdhuri94.github.io. Secrets env-only (.env.example).
Backup: audit/backup-round2/. One-commit-per-fix not possible via
snapshot push (documented deviation, parent pushes single commit).

| ID | Root cause | Standard / law | Files | Test | Before → After |
|---|---|---|---|---|---|
| F-01 | Books in editable localStorage, no server/DB/auth | Companies (Accounts) Rules r.3(1); s.128 books integrity | server/db/schema.sql, server/src/{core,http,migrate}.js, server/index.js, server/migrate-localstorage.js | node server/test.js 32 pass; migration TB before=after 59,200,000 paise Dr=Cr (₹5,92,000), diff 0; localStorage edit cannot change server books | **Fixed-in-code / Still open on live** until backend deployed (HTTPS, private PG) + frontend connected. Direct-SQL trigger test NOT VERIFIED (no PG/docker in env) — commands in AUDIT_REPORT_ROUND2.md |
| F-04 | No maker-checker/SoD, roles display-only | Internal financial controls; r.3(1) | server/src/http.js RBAC+SoD, core PERMISSIONS | no-token 401, maker /audit 403, IDOR 404, maker-own approve 403 + audit row, checker approves vendor bank change, lockout 423 | Server RBAC/SoD enforced per endpoint; live pending deployment as F-01 |
| F-24 | Audit trail partial, hard-coded user, editable | r.3(1) edit log | core Store.audit hash-chain, server/verify-audit-chain.js, schema audit_log trigger | chain verifies 20 rows; tampered row flagged seq 3 hash mismatch; login/failed/create/approve/master/import/reset logged old/new | Append-only hash-chained audit in code; live pending deployment |
| F-25 | Demo passwords published, unsalted SHA-256 | OWASP auth/session | app.js seed users disabled/no hash, README, server scrypt+cookie+CORS | grep: no demo passwords in repo; scrypt hash; cookie HttpOnly Secure SameSite; CORS evil origin 403; XSS/CSV escape test | Demo creds removed everywhere; server auth hardening in code |

This is a technical audit aid. Statutory sign-off requires a practising Chartered Accountant.
