# Nexora MCP — M6 Security QA Test Report (2026-12-20, local only, not pushed/deployed)

## Suites run (verbatim counts)
| Suite | Result |
|---|---|
| server/test.js | 36 passed, 0 failed |
| server/test-reports.js | 69 passed, 0 failed |
| server/test-log-redaction.js | 10 passed, 0 failed |
| server/test-reports-pg.js (real PG16) | 31 passed, 0 failed |
| server/test-perf-pg.js (1 lakh vouchers) | completed, no threshold asserted; TB 3590ms, P&L 3833ms, BS 4161ms, CF 3752ms, ledger 2990ms — 2s target NOT met, correctness balanced |
| server/test-pg.js | NOT VERIFIED this run: harness needs OWNER_URL/APP_URL env (not self-contained); earlier run 44 passed |
| mcp-server/test.js (stdio) | 69 passed, 0 failed (65 + 4 new resources/prompts) |
| mcp-server/test-http.js (remote OAuth) | 22 passed, 0 failed |

**Failing tests: zero** in every suite executed. NOT VERIFIED items listed below, not hidden.

## Read-only grep proof
`grep -rniE '\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE TABLE|TRUNCATE)\b' mcp-server/*.js`
hits only `crypto.createHash(...).update(...)` and in-memory `Map.delete` (auth code store) —
no SQL, no DB credentials in mcp-server. Outbound POSTs only: `/auth/login`,
`/internal/mcp/obo`, `/internal/mcp/audit`. All 25 tools `readOnlyHint:true, destructiveHint:false`
(verified in stdio + HTTP listTools tests; no approve/create/delete/post tool exists).

## Section-7 checklist
| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Parity MCP=REST=SQL KPIs incl EBITDA | PASS | test-reports-pg parity lines (revenue/PBT/PAT/EBITDA/cash/debt/WC/components) |
| 2 | Role matrix Maker 403 / Auditor read / Approver control / Maker no audit | PASS | mcp test role matrix 4 roles x KPI tools; audit Auditor only |
| 3 | IDOR other company 404 | PASS | stdio + server tests |
| 4 | Read-only proof grep + no write tool | PASS (grep above); mcp_reader DB role NOT VERIFIED (no direct DB access by design) |
| 5 | Prompt-injection narration untrusted | PASS | stdio + HTTP tests, flagged data only |
| 6 | PII masked PAN/GSTIN/bank | PASS | search_parties tests; GSTIN search allowed, output masked |
| 7 | Limits 1-lakh, pagination cap, timeout/429 | PASS caps/429/truncation; perf ~3-4s/report at 1 lakh (target not met, honest) |
| 8 | Auth no/expired/revoked token, kill switch | PASS | test-http 401s, kill switch 503; wrong-audience 401, wrong Origin 403 |
| 9 | Audit per call + chain verify | PASS remote (audit rows + chain ok); stdio login-only audited (documented gap) |
| 10 | Honesty available:false P2P/project | PASS | F-29/F-30/F-31 reasons returned |
| 11 | Missing mapping warning + unmapped list | PASS | second-dataset tests |
| 12 | Empty/single voucher no NaN | PASS | empty-company KPI null+reason tests |
| 13 | Log redaction fake secret | PASS | server + HTTP log tests |
| 14 | Whole-DB Dr=Cr, A=L+E unchanged | PASS | verify + PG suites; perf TB balanced |

## NOT VERIFIED
Live TLS/HTTPS, Claude custom connector live, Render deploy, CIMD real client,
full 25-tool remote role parity (sampled), server/test-pg.js this run (env harness),
2s performance target at 1 lakh vouchers, screenshots/Lighthouse (no browser tooling).

## M6 additions
Resources `nexora://glossary|mapping|roles`; prompts `month_end_review`,
`explain_variance`, `cash_position` (tested list/read/render). README setup for
Claude Desktop, Claude Code, custom connector.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
