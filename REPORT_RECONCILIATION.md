# Nexora D1 — Report Engine Reconciliation

Step D1 only (report engine). No UI/design system/dashboards built; old
dashboard untouched. **Stop after D1 — awaiting Kiran's approval.**

## How figures are produced

- Endpoints: `GET /api/reports/<name>?companyId=...&from=&to=&fy=&comparative=1&page=&pageSize=&ledgerId=`
  (`trial-balance`, `profit-loss`, `balance-sheet`, `cash-flow`, `ledger`,
  `group-summary`, `day-book`, `ageing`, `gst-summary`, `tds-summary`,
  `p2p-summary`, `control-reconciliation`, `verify`).
  Legacy `GET /reports/trial-balance` keeps its old response shape.
- When `DATABASE_URL` is set, the dataset is fetched with SQL from
  PostgreSQL (`server/src/reports.js: fetchDataset`, pool wired through
  `server/index.js` → `createApp(store, { pool })`) and the response
  `source` is `"postgresql"`. Without a pool (tests/dev) the same
  aggregation code runs over the in-memory Store and `source` says so.
  The browser never recomputes books; money is integer paise end to end.
- Draft vouchers excluded; Posted + Reversed + reversal vouchers included
  (reversals net out). Soft-deleted (inactive) ledgers remain in reports.
- Mappings (Schedule III P&L lines, BS current/non-current, cash-flow
  classification, GST/TDS ledger matchers, control components) are config
  in `MAPPING` in `server/src/reports.js`, keyed by group/root/name
  patterns — no hard-coded account IDs or tax rates.

## Visibility matrix (auth + role on every endpoint; company IDOR = 404)

| Report | Maker | Checker | Approver | Auditor | Admin |
|---|---|---|---|---|---|
| ledger, day-book, ageing | ✓ | ✓ | ✓ | ✓ | ✓ |
| trial-balance, profit-loss, balance-sheet, cash-flow, group-summary, gst-summary, tds-summary, p2p-summary, control-reconciliation, verify | ✗ 403 | ✗ 403 | ✓ | ✓ | ✓ |

Auditor is read-only (no report endpoint writes anything).

## Tie-out evidence (real PostgreSQL 16, throwaway cluster)

`node server/test-reports-pg.js` — 18 passed. Seeded through the real
posting engine incl. a reversal; report totals vs independent raw SQL:

| Range | TB report Dr/Cr (paise) | Raw SQL Dr/Cr | P&L net report = SQL | BS A = L+E | CF closing = BS cash = SQL |
|---|---|---|---|---|---|
| 2026-04-01..2026-04-30 | 21,800,000 / 21,800,000 | 21,800,000 / 21,800,000 | 10,000,000 | 21,800,000 | 10,000,000 |
| 2026-04-01..2026-06-30 | 26,520,000 / 26,520,000 | 26,520,000 / 26,520,000 | 3,000,000 | 18,800,000 | 18,800,000 |
| 2026-05-01..2026-07-31 | 26,520,000 / 26,520,000 | 26,520,000 / 26,520,000 | -7,000,000 | 18,800,000 | 13,800,000 |
| 2026-04-01..2027-03-31 | 26,520,000 / 26,520,000 | 26,520,000 / 26,520,000 | 3,000,000 | 18,800,000 | 13,800,000 |
| 2026-08-01..2026-08-31 | 26,520,000 / 26,520,000 | 26,520,000 / 26,520,000 | 0 | 18,800,000 | 13,800,000 |


HTTP verify through the `app_user` pool: `source="postgresql"`,
whole-DB gross Dr = Cr = 38,319,800 paise, audit chain ok.

In-memory suite `node server/test-reports.js` — 26 passed (TB/P&L/BS/CF
figures, GST/TDS/ageing/P2P/control/verify, pagination, 401/403/IDOR 404,
legacy alias shape). Existing `node server/test.js` — **36 passed**
(the pre-existing log-redaction failure is fixed: `server/index.js` no
longer passes `e.message` directly to `console.error`).

## Honest limitations (data not server-side yet)

- **P2P funnel / 3-way match / MSME ageing**: PR/PO/GRN/invoice documents
  live in frontend localStorage, not PostgreSQL. `p2p-summary` returns
  `available:false` with the reason plus real GL balances (GRNI, Trade
  Payables, Vendor Advance). Nothing fabricated.
- **TDS section-wise / due dates**: no section or deposit data in
  PostgreSQL; `sections: null`, GL movements only. VERIFY WITH CA.
- **GST head split**: CGST/SGST/IGST only if such ledgers exist; current
  `GST Payable` / `Input GST` ledgers report as "GST (unsplit)".
  Set-off rules not applied. VERIFY WITH CA.
- **Ageing**: FIFO from journal lines per party ledger; opening balances
  are undated (separate field, not bucketed); MSME flag only where a
  vendor master has `msme`/`udyam` server-side, else `null`. Control
  ledgers have no party split server-side and are not aged.
- **Control reconciliation**: pass/fail only where component ledgers
  exist (e.g. Input GST vs Input CGST+SGST+IGST); otherwise
  `not-verifiable` with reason (sub-ledger data is finding F-19, open).
- **Project/cost-center filter**: journal lines have no project column
  server-side; filter not implemented (would silently misreport).
- **Performance**: dataset fetched per request (indexed company/date
  queries); 1-lakh-voucher load test NOT done in D1 — do before D3.

## Assumptions needing Kiran / CA decision

1. Framework is a **per-company setting** (`companies.framework`,
   default `"AS"`; Kiran decision 2026-12-20). Every report response
   carries `framework` + `footerNote`: "Framework: <setting>.
   Presentation only; verify applicability (listing status, net worth)
   with the company's statutory auditor." Ind AS-only items (Ind AS 115
   contract assets, Ind AS 116 leases, Ind AS 12 deferred tax) stay
   behind the setting (`indAsOnlyItems` empty under AS) and are not
   implemented/enabled under AS. Schedule III-style labels are
   presentation only, **not** a statutory compliance claim. F-20/F-21 are
   addressed as far as report structure goes; statutory sign-off needs a CA.
   Schema v2 adds the column (idempotent ALTER in `schema.sql` /
   `ensureSchema`); owner migration must run before app expects v2.
2. BS current/non-current and cash-flow classification mappings (e.g.
   Loans & Advances = non-current; unmapped BS ledgers = Unclassified) —
   review `MAPPING` in `server/src/reports.js`.
3. Retained earnings model: cumulative P&L ledger balances split into
   prior-period retained + current-FY profit; a year-end closing voucher
   zeroes P&L ledgers so nothing double-counts.
4. Maker/Checker visibility decided (2026-12-20): Ledger, Day Book,
   Ageing only; all other reports 403. Approver/Auditor/Admin full read.
5. Books status stays **not audit-ready**: F-08..F-12, F-19 open
   (surfaced in `/api/reports/verify` → `booksStatus`).

## D1 follow-ups (2026-12-20)

- Findings **F-29/F-30/F-31** added to `audit/AUDIT_LOG.md` (P2P docs in
  localStorage / no project dimension / no TDS statutory data; all High, Open).
- Cash flow: unmapped BS ledgers now go to an **Unclassified** bucket with a
  `warnings` array (`totals.unclassifiedPaise` included in net change so it
  still reconciles) — never silently operating. Operating is explicit
  working-capital groups/names only.
- Cash 18,800,000p (30 Jun) → 13,800,000p (31 Jul) in PG seed: voucher
  **JV-2 dated 2026-07-20** (2nd JV in FY; JV-1 = 2026-06-15 salary):
  Dr Plant & Machinery ₹50,000 / Cr HDFC Bank ₹50,000
  (`server/test-reports-pg.js:80`). July P&L zero because it is capex
  (investing), BS total unchanged because bank → fixed asset.
- Log redaction: `server/test-log-redaction.js` (startup with fake DB
  password in DATABASE_URL + HTTP wrong-password/fake-token/malformed-JSON;
  fake secrets absent from logs; 5xx responses generic). Earlier "36/36"
  was true when claimed; deploy-diagnosis startup logging added afterwards
  (`console.error(... e.message ...)`) broke the static redaction test
  (33 PASS + that 1 FAIL when parent re-ran), D1 fixed it. Henceforth
  failing tests are listed explicitly; "all passed" only at zero failed.
- Performance (1 lakh vouchers, real PG16): ~3.0s per report endpoint,
  bottleneck `fetchDataset` loading all 200,000 lines (~2.6–3.2s);
  aggregation itself is the smaller share. **Dashboard <2s target NOT met**
  at 1 lakh vouchers — SQL-side aggregation and/or caching needed before D3
  claims performance. See `server/test-perf-pg.js`.
- D2 palette/tokens/swatch only (`design/`, `DESIGN_GUIDE.md`) — stopped
  for Kiran approval. No D3 screens, old dashboard untouched, not pushed.
