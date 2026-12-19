# ASSISTANT_DESIGN.md — A1 gate

## Architecture
Option A deterministic router first (free, no hallucination): chips + keyword/regex/date parser (EN/Marathi roman/Devanagari/Hindi) → shared read-only tool handlers in-process with logged-in session (same RBAC/company IDOR 404, Maker restrictions). Option C hybrid later; B LLM only after explicit approval, key set by user in server env, never chat. Kill switches ASSISTANT_ENABLED / ASSISTANT_LLM_ENABLED=false default. Rate/daily caps, audit hash-chain log per question (no payloads/secrets), delete history.

## Intents (examples → tool → block)
cash position (cash kiti) → kpis → KPI; ebitda → kpis both versions → KPI+formula; trial balance → trial-balance → Statement; compare profit/expenses why → compare_periods → Compare+movers; top expenses → P&L/group → Table/donut; ageing receivables/vendors → ageing → stacked bars/table; search/find amount → search/find_amount → Table+voucher detail; gst/tds → summaries → KPI (TDS section not-available F-31); balance sheet as-of → BS → Statement; revenue trend → trend → Chart; dashboard → dashboard pack; books status → verify → Status; cashflow month → cash-flow → waterfall/table; net debt/current ratio → kpis components; p2p funnel → not-available F-29; project profit → not-available F-30; write/SQL → refusal read-only.

## Blocks
KPI cards, Chart (bar/line/donut/stacked/waterfall, view-as-table), Statement, Table (sort/page/drill), Voucher detail, Compare, Status/Not-available, Dashboard pack. Every answer: source tools, period chip, as-of, company, formula, warnings, NOT AUDIT-READY badge. No raw JSON (collapsed Show data only). Export CSV/PNG/PDF, open full report.

## Security
Read-only only, no SQL/write tools. Number integrity: figures only from tool output; LLM prose checker later. Untrusted narration escaped. Secrets env only, grep proof. PII masked, dummy data default, real data to model only after consent/policy. Clarifying question with tappable options when company/period ambiguous. Reply in user language, Indian number format, IST dates. Cold-start waking message + retry. MCP setup collapsed Advanced. Design: current dark bento emerald-blue (user-chosen Design 2) — note prompt said pale-blue tokens; confirm at gate.

STOP at A1 gate for approval before A2.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.

## A1 conditional approval updates (2026-12-20)

### F-32 (High/Open)
Ask page `aiAnswer()` (app.js:2335) reads books from localStorage state, no server RBAC. Live v9.4 therefore reads localStorage, not PostgreSQL server books (code grep proof above; DevTools edit test NOT VERIFIED in this doc update). A2 replaces it entirely with server endpoint; remove all localStorage books computation in Ask page. F-01 not Fixed (live) until Step 6.

### Endpoint spec
`POST /api/assistant/ask` — session cookie (HttpOnly+Secure+SameSite), CSRF token required, per-user rate limit + daily cap, read-only tools only, company IDOR 404, kill switch ASSISTANT_ENABLED=false. Response: structured blocks only, no raw JSON to user.

### Role matrix (intent × role)
| Intent | Maker | Checker | Approver | Auditor |
|---|---|---|---|---|
| Cash/Ledger/DayBook/Ageing own | Yes own | Yes | Yes | Yes |
| EBITDA/P&L/BS/TB/KPI/Compare/Trend/Dashboard | 403 friendly | 403 friendly | Yes | Yes |
| GST/TDS/Books status | 403 friendly | 403 friendly | Yes | Yes |
| Search/find amount | Own only | Own only | Yes | Yes |
| P2P/project profit | Not available | Not available | Not available | Not available |
Friendly 403: "Your role can't view this. Ask an Approver or Auditor."

### Language/period parsing + corpus
EN, Marathi roman + Devanagari, Hindi/Hinglish. Periods IST: chalu mahina/this month, gelya mahinyat/last month, FY 26-27 / FY2026-27, Dec 2026, quarter, as-of date. Test corpus required A2/A3: ≥8 phrases per intent per language group, 200+ total, expected intent+params.

### Unknown handling
No silent substring-search fallback. Unknown = "Samajle nahi / I didn't understand" + 3 closest chips.

### Sources
Top expenses: ledger-level ranking from P&L/group-summary tool. Vendors highest outstanding: search_parties outstanding, with F-19 sub-ledger limitation note. Why expenses increased: deterministic template from compare_periods movers only, no LLM: "Expenses ₹X ne vadhle (Y%). Mukhya karne: ..."

### Chips
Dynamic current month/FY chips, never hard-coded "Dec 2026".

### Design tokens
Emerald Design 2 was user-chosen by number "2" on 2026-12-20; keep dark bento emerald-blue. Note earlier pale-blue prompt superseded by that choice.

STOP at gate, do not start A2 until re-approved.
