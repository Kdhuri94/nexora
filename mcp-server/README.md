# Nexora MCP Server (M3 — read-only, stdio)

Read-only window into Nexora books for an AI assistant. Same numbers and
same role permissions as the Nexora app. No write tool, no SQL tool.

Tools (all `readOnlyHint: true`): `list_companies`, `list_periods`,
`get_books_status`, `get_trial_balance`, `get_profit_loss`,
`get_balance_sheet`, `get_cash_flow`, `get_ledger`, `get_kpis`,
`compare_periods`, `get_trend`, `get_dashboard`.
KPI/dashboard tools are restricted (Maker/Checker 403) and computed
server-side (`/api/reports/kpis|compare-periods|trend|dashboard`, same
MAPPING as P&L/BS). EBITDA excludes other income by default
(`ebitdaIncludeOtherIncome` flag). Dashboard `approvals-audit` returns
`available:false` until a read-only approvals API exists.
Maker/Checker: ledger only from this set (restricted reports return 403,
exactly as in the app). Other company returns 404.

## Run (local, dummy/test data default)

```bash
cd mcp-server && npm install
NEXORA_API_URL=http://127.0.0.1:3000 \
NEXORA_MCP_USER_EMAIL=you@example.com \
NEXORA_MCP_USER_PASSWORD='…' \
node index.js
```

Or `NEXORA_MCP_TOKEN=<bearer>` instead of email/password.
Secrets are env-only and never logged. Kill switch: `MCP_ENABLED=false`.

Claude Desktop / Claude Code: register as a stdio MCP server with
command `node`, args `["<path>/mcp-server/index.js"]`, and the env vars
above. (Remote Streamable HTTP + connector auth is M5.)

## Design notes / honest gaps

- Thin wrappers over the existing API GET endpoints (`/companies`,
  `/periods`, `/api/reports/*`); accounting logic is not re-implemented.
- Every response carries `meta` with `booksStatus: NOT AUDIT-READY`
  (open findings F-08..F-12, F-19, F-29, F-30, F-31) and the framework
  footer note. Figures are management information, not audited figures.
- Audit gap: per-call MCP audit rows cannot be appended over HTTP
  without a write endpoint (which the read-only design forbids); the
  login itself is audited server-side. Per-call audit is M5 work.
- SDK pinned exact: `@modelcontextprotocol/sdk` 1.32.3.

## Test

```bash
node test.js   # seeded in-process API + real MCP stdio subprocess
```


## M3 conditions + M4 (2026-12-20)
- `get_kpis` always returns BOTH `ebitda` (excl. other income, default)
  and `ebitda_incl_other_income`, labelled with formulas/ledgers.
  Current ratio carries numerator/denominator + classified ledgers;
  net debt lists debt/cash/excluded ledgers.
- M4 tools: `get_ageing`, `get_group_summary`, `get_day_book`,
  `get_gst_summary`, `get_tds_summary`, `get_control_reconciliation`,
  `get_p2p_summary` (available:false, F-29), `search_vouchers`,
  `get_voucher`, `search_ledgers`, `search_parties` (PAN/GSTIN/bank
  masked), `find_amount`, `get_audit_log` (Auditor/Admin only).
  Search endpoints: `GET /api/search/*`, pagination cap 200,
  Maker/Checker own vouchers only, narration flagged untrusted.
  25 tools total, all read-only.

## Remote (M5, local-built, not deployed)
`node http.js` — Streamable HTTP + OAuth AS. See ../M5_AUTH_DESIGN.md,
DEPLOY_RUNBOOK.md. Tests: `node test-http.js`.
Connection: Claude custom connector / Desktop add URL
`https://<host>/mcp`; Claude Code
`claude mcp add --transport http nexora https://<host>/mcp`.

## Setup (M6)
### Claude Desktop (stdio, local)
Settings > Developer > Edit Config, add:
```json
{ "mcpServers": { "nexora": {
  "command": "node",
  "args": ["<path>/erp-finance-dashboard/mcp-server/index.js"],
  "env": { "NEXORA_API_URL": "http://127.0.0.1:3000",
           "NEXORA_MCP_USER_EMAIL": "you@example.com",
           "NEXORA_MCP_USER_PASSWORD": "<env only, never commit>" } } } }
```
Restart Claude Desktop; 25 read-only tools + resources
(`nexora://glossary|mapping|roles`) + prompts
(month_end_review, explain_variance, cash_position) appear.

### Claude Code (stdio, local)
```bash
claude mcp add nexora -- node <path>/mcp-server/index.js
# env NEXORA_API_URL / NEXORA_MCP_USER_EMAIL / NEXORA_MCP_USER_PASSWORD in shell
```

### Custom connector (remote, M5 — not deployed)
Deploy per DEPLOY_RUNBOOK.md (free tier, Kiran approval, test data only),
then Claude Settings > Connectors > Add custom connector with URL
`https://<host>/mcp` (OAuth sign-in), or Claude Code:
`claude mcp add --transport http nexora https://<host>/mcp`.
Warning: Render free sleep wake (~50s) can exceed Claude's 10s OAuth limit.
