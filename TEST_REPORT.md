# TEST_REPORT — Nexora P2P P8 final QA (2026-12-20)

## Suites run (verbatim tails)
- `node server/test.js` — 36 passed, 0 failed
- `node server/test-reports.js` — 69 passed, 0 failed
- `node server/test-assistant.js` — 10 passed, 0 failed
- `node server/test-log-redaction.js` — 10 passed, 0 failed
- `node server/test-p2p.js` — **160 passed, 0 failed** (6 new P8 legacy tests)
- `node --check app.js` — ok; old local P2P tabs grep: gone
- Failing tests explicitly: **none**

## P8 evidence
- Legacy dry-run: counts vendors/items/docs, nothing imported.
- Legacy import: masters isLegacy, documents unlinked legacy, glPosting
  false, TB before = after, idempotent retry, payload mismatch 409,
  non-admin 403.
- Whole-DB Dr = Cr after GRN/SES/Bill/Payment GL postings (in suite).
- Perf in-process (`PERF_DOCS=50000 node server/test-perf-p2p.js`,
  100,000 docs): dashboard 344ms, po-register 36ms,
  vendor-ledger-ageing 5ms, grir-ageing 6ms, blocked-invoices 12ms.
  This is NOT PostgreSQL EXPLAIN (no PG locally) — NOT VERIFIED on PG.

## NOT VERIFIED / gaps
- Logged-in live browser flow + screenshots (login issue open).
- Real-PostgreSQL schema v9 migration locally; Render log confirmation
  (`schema_migrations v9`) is Kiran's step, then delete
  MIGRATE_DATABASE_URL + APP_DB_PASSWORD; credential rotation pending.
- FIELD_SPEC.csv full rows, i18n parity, print PDFs, SECURITY DEFINER,
  FIFO/Standard valuation, Rule 37/GSTR-2B filing — backlog/Phase-2.
- Statutory rates/thresholds in editable masters — VERIFY WITH CA.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
