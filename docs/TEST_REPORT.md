# TEST_REPORT — Nexora P2P Wave 2 docs/contracts (2026-12-20)

Adapted from root `TEST_REPORT.md` (P8). This Wave 2 task was
**docs/contracts only**: no app.js/server code/tests/P2P_STATE/CHANGELOG
were edited by it, and the application suites were **not re-run** here.
Suite counts below are the last reported results from `docs/P2P_STATE.md`
(Wave 1); the validation section is what this task actually executed.

## Application suites (last reported, Wave 1 — not re-run in this task)
- `node server/test-p2p.js` — 202 passed, 0 failed
- `node server/test.js` — 36 passed, 0 failed
- `node server/test-reports.js` — 69 passed, 0 failed
- `node server/test-assistant.js` — 10 passed, 0 failed
- `node server/test-log-redaction.js` — 10 passed, 0 failed
- MCP 69/69, MCP HTTP 22/22, frontend DOM harness 28/28
- Real-PostgreSQL probe `server/test-p2p-pg.js` — 21 passed, 0 failed
  (schema v10, guard triggers, app_user UPDATE/DELETE denied)
- Failing tests explicitly (as reported): **none**

## Wave 2 docs/contracts validation (executed in this task)
Command: python3 validation script parsing `server/src/http.js`,
`server/src/persist.js`, `openapi/p2p.yaml`, `docs/FIELD_SPEC.csv` and
`i18n/p2p/{en,mr,hi}.json` (PyYAML `yaml.safe_load`). Exit 0.

- i18n keys en/mr/hi: **93 / 93 / 93** — 100% key parity, ≥60 required;
  attachment keys 11, delegation keys 11, pdf keys 3, language keys 5;
  placeholder (`{count}`, `{size}`) parity checked; every mr/hi value
  differs from English and contains Devanagari.
- FIELD_SPEC: header `entity,field,type,required,source,validation`;
  **858 rows = 858 persist fields across 32 entities**, set difference
  vs `P2P_TABLES` empty both ways, no duplicate rows, no empty cells.
  Missing fields for listed entities: **0** (see `FIELD_COVERAGE.md`).
- OpenAPI: YAML parses (OpenAPI 3.0.3), **95 paths / 114 operations**;
  routes parsed from `server/src/http.js`: **114**, missing from YAML:
  **none**; Wave 2 operations present **11/11** (attachments POST/GET/
  GET-by-id/download/DELETE, delegations GET/POST/revoke, document PDF,
  bank-reveal, i18n); operationIds 114, all unique.
- Validation failures explicitly: **none**.

## NOT VERIFIED / gaps
- Application suites not re-run in this docs-only task; Wave 2 server/UI
  behaviour must be evidenced by its own test runs before "done".
- Logged-in live browser flow + screenshots; live Render schema
  migration; production backup/restore — NOT VERIFIED here. After
  migration logs confirm, delete `MIGRATE_DATABASE_URL` +
  `APP_DB_PASSWORD`; owner credential rotation still pending (Kiran).
- T109–T115 Phase-2 only (no UI/routes); FIFO/Standard valuation,
  Rule 37 posting, GSTR-2B match, payment-run bank file — backlog.
- Statutory rates/thresholds in editable masters — VERIFY WITH CA.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
