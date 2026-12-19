# Nexora MCP Server — Design (M1, for approval)

Status: **design only, no code.** Stop gate: Kiran approves before M2.
Read-only window into Nexora books for an AI assistant. Same numbers as
`/api/reports/*`, same role permissions as the user. Never writes.

Context: framework is a **per-company setting, default "AS"** (Ind AS selectable;
not "pending"). INR, FY April–March. Open findings F-08..F-12, F-19, F-29
(P2P docs in localStorage), F-30 (no project dimension), F-31 (no TDS
section data) — books are **not audit-ready** and every response says so.

## Architecture

```
Claude (Desktop/Code/connector)
  │  stdio (local)  OR  Streamable HTTP + auth (remote, separate service)
  ▼
mcp-server/  (Node, @modelcontextprotocol/sdk pinned — registry latest
              checked 2026-12-20: 1.32.3; pin exact version at M2 start
              and re-verify against current MCP spec + Claude connector docs)
  │  HTTPS, per-user token, GET-only route allow-list
  ▼
Nexora API  /api/reports/*  (+ new read-only search endpoints, M4)
  ▼
PostgreSQL as app_user (existing). MCP never holds owner credentials.
Optional later: direct DB only via `mcp_reader` SELECT-only role on defined views.
```

No accounting logic re-implemented in MCP: tools are thin typed wrappers over
report endpoints, so MCP figure = report figure = SQL figure by construction.
KPI tools compose P&L/BS/ageing endpoint outputs using KPI_DEFINITIONS.md
formulas over the same `MAPPING` config (`server/src/reports.js`).

**Performance (known constraint):** report endpoints take ~3 s at 1 lakh
vouchers (`fetchDataset` loads all lines; target 2 s not met). MCP design
therefore: per-tool timeout 30 s with honest timeout error (never partial
figures presented as complete), short-TTL response cache keyed by
(user, company, tool, params) invalidated on any posting (server exposes a
books-version counter), and M3 gate includes SQL-side aggregation or caching
proof before KPI tools are claimed fast. Cache never crosses users/companies.

## Tools

Every tool: `readOnlyHint: true`, `destructiveHint: false`. Common inputs
(all optional unless noted): `companyId` (required if user has >1 company),
`from`, `to` (ISO dates), `fy` ("2026-27"), `comparative` (bool),
`page`/`cursor`, `pageSize` (default 200, max 1000).
Common output: `{ data, meta }` (see Response shape). Amounts integer paise
plus formatted rupee string. Errors structured `{code, message, action}`,
no stack traces/SQL. Restricted tool for role → 403 message; other
company → 404 (IDOR-safe, existence not leaked).

### Discovery
| Tool | Input | Output (`data`) | Roles |
|---|---|---|---|
| `list_companies` | — | companies user can access: id, name, framework | all |
| `list_periods` | companyId | FYs, periods, lock status open/closed/locked | all |
| `get_books_status` | companyId | verify result: Dr=Cr, A=L+E, control recon, audit chain, open findings | Approver/Auditor/Admin |

### Statements & reports (map 1:1 to `/api/reports/*`)
| Tool | Extra input | Roles |
|---|---|---|
| `get_trial_balance` | comparative, groupLevel | restricted |
| `get_profit_loss` | comparative | restricted |
| `get_balance_sheet` | asOf, comparative | restricted |
| `get_cash_flow` | — (Unclassified bucket + warnings pass through) | restricted |
| `get_ledger` | ledgerId (required), pagination | **all (Maker/Checker incl.)** |
| `get_group_summary` | — | restricted |
| `get_day_book` | voucherType, pagination | **all** |
| `get_ageing` | side: receivables/payables/both | **all** |
| `get_gst_summary` | — (VERIFY WITH CA flag) | restricted |
| `get_tds_summary` | — (`sections:null` until F-31; VERIFY WITH CA) | restricted |
| `get_control_reconciliation` | — | restricted |
| `get_p2p_summary` | — | restricted; returns `available:false` (F-29) + GL balances only |

"Restricted" = Approver/Auditor/Admin, matching existing
`report:restricted`; basic = `report:basic` (Ledger, Day Book, Ageing).
Maker/Checker calling a restricted tool gets 403 with a clear message —
identical to the app, enforced server-side, not by hiding tools.

### KPIs & dashboards
| Tool | Input | Output |
|---|---|---|
| `get_kpis` | period, comparative | each metric: valuePaise, formatted, formula, included ledgers/groups, comparative, % change, warnings (see KPI_DEFINITIONS.md) |
| `get_dashboard` | kind: executive/controller/approvals-audit | same JSON payload that feeds UI (D3; until D3 exists, `available:false` reason "dashboard payload not built yet") |
| `compare_periods` | metric/reportLine, periodA, periodB | absolute + % change, top-10 movers by ledger |
| `get_trend` | metric or ledgerGroup, fy | monthly series Apr–Mar |

KPI/dashboard tools are **restricted** (they expose P&L/BS figures);
Maker/Checker → 403.

### Search (M4; new read-only API endpoints, parameterised, no free SQL)
| Tool | Input | Roles |
|---|---|---|
| `search_vouchers` | date range, type, status, ledger, party, amount range, narration text (PG full-text), ref no; paginated | basic fields all roles; amounts/narration follow report visibility of underlying ledgers — **open question Q4** |
| `get_voucher` | voucherId | as above; lines, reversal link, created/approved by, audit summary |
| `search_ledgers` | name/code/group | all; balance only if role may see that ledger's report class |
| `search_parties` | name, GSTIN | restricted (outstanding is BS data); PAN masked |
| `find_amount` | amountPaise, tolerancePaise, date range | restricted |
| `get_audit_log` | filters, pagination | Auditor/Admin only; includes verify-chain result |

### Resources & prompts
- Resources: `nexora://glossary`, `nexora://mapping` (P&L/BS/CF/EBITDA
  mappings, read-only), `nexora://roles`.
- Prompts: "Month-end review", "Explain variance", "Cash position" —
  prompt text only orchestrates the read-only tools above.

## Response shape (every tool)

```json
{
  "data": { },
  "meta": {
    "company": "…", "period": {"from": "", "to": "", "fy": ""},
    "asOf": "ISO timestamp (IST)", "source": "postgresql",
    "currency": "INR",
    "units": "amounts in paise (integer) with formatted rupees alongside",
    "formula": "… (derived metrics only)",
    "checks": {"tbDrEqCr": true, "assetsEqLiabPlusEquity": true},
    "booksStatus": "NOT AUDIT-READY: open findings F-08..F-12, F-19, F-29, F-30, F-31 (see get_books_status)",
    "framework": "AS (per-company setting)",
    "footerNote": "Framework: AS. Presentation only; verify applicability (listing status, net worth) with the company's statutory auditor.",
    "warnings": [], "pagination": {"cursor": null, "hasMore": false},
    "available": true
  }
}
```

Honesty rules: unavailable server-side data (P2P documents F-29, TDS
sections F-31, project dimension F-30, party-wise control split, MSME)
returns `available:false` + reason, never estimates. Missing KPI mapping →
figure with warning + unmapped ledger list, never a guess. Empty DB /
division-by-zero → `null` value + reason, never NaN.

## Transports & auth (detail in SECURITY.md)
- **stdio** (local Claude Desktop/Code): runs as the OS user; Nexora
  credentials via env (`NEXORA_API_URL`, per-user token); dummy/test data default.
- **Streamable HTTP** (remote custom connector): separate service, HTTPS
  only, per-user tokens (hashed at rest, 8 h expiry, revocable) or OAuth 2.1
  if current Claude connector docs require it — **verify at M5, do not rely
  on memory**. Free tier first; ask Kiran before any paid option/card.
- Kill switch `MCP_ENABLED=false`; admin revoke-all.

## Steps & gates
M1 this design → **STOP, Kiran approves** → M2 stdio + discovery/core reports
→ M3 KPIs/compare/trend → **STOP, Kiran verifies numbers** → M4 search →
M5 remote HTTP + auth → **STOP** → M6 security/QA tests + README.

## Open policy questions for Kiran
- Q1 EBITDA: include Other income? Default **exclude**
  (`ebitda_include_other_income=false`).
- Q2 Net debt definition: which borrowings count (term loans only, or all
  Loans (Liability) incl. working-capital/CC/OD)? Default proposed: all
  loan-group balances minus cash & bank.
- Q3 DSO/DPO basis: period revenue/purchases annualised vs trailing-12-month;
  receivables/payables closing vs average balance. Default proposed:
  closing balance, annualised period flow, days = balance/flow × period days.
- Q4 Search visibility for Maker/Checker: voucher search exposes amounts and
  narrations beyond Ledger/DayBook/Ageing — allow, or restrict search to
  Approver/Auditor/Admin? Default proposed: restrict `search_vouchers`
  amounts to restricted roles; Maker sees own-created vouchers only.
- Q5 Real client data through MCP: not until Kiran confirms client consent
  and data-handling policy. Default: dummy/test data only.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
