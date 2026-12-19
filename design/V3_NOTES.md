# V3 layout/hierarchy — notes (stopped for review, not pushed)

Cosmetic/layout only. No accounting, API, auth or DB logic changed.

## Changes
- Deleted "Welcome to Nexora" hero + marketing paragraph. Compact header:
  "Dashboard" + subtitle `FY/period · company · project · as of <date>`.
- Filter bar: existing Company/Project filters + real Period selector
  (All time / Current FY Apr–Mar / Current month / As of date). It filters
  KPIs, GST/TDS card, chart and recent vouchers by voucher date.
  Default "All time" preserves pre-V3 figures exactly. Income/expenses are
  in-period movements; cash/bank, receivables, payables are balances as of
  the period end (opening included only when company/project unfiltered,
  same rule as before). "As of" = FY-to-date up to the chosen date.
- KPI row first, full width: Total income, Total expenses, Net profit
  (+ margin %), Cash & bank — lakh/crore short form on tiles, exact figure
  in title/detail, delta vs previous period (FY/month/as-of modes; in
  All-time mode the tile says to select FY/month), 6-month sparkline
  (inline SVG, currentColor, aria-label with values).
- Second row: Receivables (Sundry Debtors), Payables (Sundry Creditors),
  Vouchers count. Sample data shows receivables negative — that is the real
  ledger balance (credit balance), shown as-is, not hidden.
- GST & TDS stays a flat card in the right column below the KPI rows;
  honest "summarises what you enter; does not file returns" note retained.
- Sidebar groups: Workspace / Accounting / Procurement / Control;
  Backup & Data at the bottom below a divider.
- Topbar: breadcrumbs left (hard-coded date crumb removed — the period
  selector replaces it), search + user menu right (Users & roles,
  Backup & Data, theme toggle; theme is a UI preference only).
- Microcopy: empty-state no longer mentions sample data.

## Removals (listed per working rules)
- Welcome hero + marketing paragraph.
- Duplicate GST/TDS stat strip (same figures remain in the GST & TDS card;
  voucher count moved to the second KPI row).
- Duplicate sidebar Settings/Backup links (both pointed to #data;
  Backup & Data remains at the bottom).
- Breadcrumb date (replaced by period selector + subtitle as-of date).

## Proof
- `node --check app.js` OK.
- `server/test.js` 36 passed, 0 failed; `server/test-reports.js` 56 passed,
  0 failed — same counts as before V3. Failing tests: none.
- DOM-stub run of the real app.js against sample data: All time income
  ₹3.44 L (exact ₹3,44,000.00), profit ₹1.78 L, margin 51.8%; Current month
  income ₹95,000 with delta vs previous month; FY/as-of subtitles and
  notes correct. (Throwaway harness, not committed.)
- Grep: no hex/rgba colours in styles.css outside the token block.
- Screenshots NOT VERIFIED: no chromium/firefox/playwright in this
  environment. Once available:
  `python3 -m http.server 8000` then
  `npx playwright screenshot --viewport-size=1280,900 http://localhost:8000/ design/screenshots-v3/dashboard-1280-dark.png`
  (repeat 360, 768; light via theme toggle).
