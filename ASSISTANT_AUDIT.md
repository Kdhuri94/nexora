# ASSISTANT_AUDIT.md — A1 (no code changes)

Current `aiAnswer()` in app.js: localStorage keyword router. Order: trend|dashboard → cashflow → profit/income/expense → trial|balance|tb → cash|bank → gst|tds → company → substring search. No API, no RBAC, no period/company parsing (except cashflow month), no EBITDA, plain list except dashboard/trend bars.

| # | Question | Today's result (code-traced) | Problem | Fix |
|---|---|---|---|---|
|1|Cash balance kiti?|cash/bank ledger list|No total/company/period/source|KPI block via get_kpis|
|2|EBITDA this month?|Falls to search, nothing|Wrong tool, no EBITDA/period|kpis intent, both EBITDA|
|3|Trial balance|Ledger list + Dr=Cr|No period/company/statement format|Statement block|
|4|Net profit last vs this|profit branch all-time ledgers|Wrong period, no compare|compare_periods|
|5|Top 5 expenses|expense branch unsorted all|No ranking/limit|top expenses intent|
|6|Receivables ageing|search, nothing|Missing|ageing tool/block|
|7|Vendors highest outstanding|search|Missing|parties/ageing|
|8|Search salary vouchers|Substring search works|No drill-down/pagination; narration escaped via textContent ✓|Table block|
|9|Find amount 45,000|Substring on JSON may match|Unreliable, no amount tool|find_amount|
|10|GST payable?|taxSummary list|No period/source|gst-summary|
|11|TDS payable?|Same list (both)|No section (F-31)|tds-summary + not-available note|
|12|BS as of 31 March|balance→trial branch!|Wrong tool/period|balance-sheet as-of|
|13|Revenue trend FY|trend→cashflow trend+dashboard|Wrong metric|trend metric=revenue|
|14|Why expenses increased?|expense list|No compare/movers|compare + explanation from data|
|15|Executive dashboard|Text KPIs + cash trend|Partial, local approx, no ageing/mix|Dashboard pack API|
|16|Books status|search nothing|Missing|verify/booksStatus|
|17|Cash flow Dec 2026|In/out/net + vouchers ✓|Local only, no source chip|Cash-flow block|
|18|Net debt/current ratio|search nothing|Missing|kpis with components|
|19|P2P funnel|search nothing, unclear|Must say not available F-29|Not-available card|
|20|Project-wise profit|profit branch ledgers|Misleading, must say F-30|Not-available card|

Failing: 2,4,5,6,7,9,12,13,14,16,18,19,20 (13). Partial:1,3,8,10,11,15,17 (7). Pass:0.
NOT VERIFIED: live screenshots, role behaviour (no RBAC in Ask), API parity — code trace only, browser not run in A1.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
