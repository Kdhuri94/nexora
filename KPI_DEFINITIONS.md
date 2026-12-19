# Nexora KPI Definitions (M3 — defaults approved by Kiran 2026-12-20)

All KPIs computed server-side from `/api/reports/*` outputs using the same
`MAPPING` config as P&L/BS (`server/src/reports.js`): group/root/name
patterns, never hard-coded ledger IDs. Money integer paise; ratios unitless
or days. Every KPI response carries formula text, included ledgers/groups,
period, comparative, % change, and warnings. Missing mapping → warning +
unmapped ledger list, never a guess. Division by zero → `null` + reason.

P&L lines (from MAPPING.profitLossLines): revenueFromOperations, otherIncome,
costOfMaterials, employeeBenefits, financeCosts, depreciation, taxExpense,
otherExpenses. BS classes: nonCurrentAssets, currentAssets, equity,
nonCurrentLiabilities, currentLiabilities; cash = Cash-in-Hand + Bank Accounts.

| KPI | Formula | Notes / policy flag |
|---|---|---|
| Revenue | revenueFromOperations | |
| Gross profit | Revenue − costOfMaterials | Real-estate: contract cost incl. subcontract/labour per mapping |
| Gross margin % | Gross profit / Revenue × 100 | null if Revenue = 0 |
| EBITDA (`ebitda`) | PBT − otherIncome + financeCosts + depreciation (**excluding other income**, default) | Always returned alongside `ebitda_incl_other_income` = PBT + financeCosts + depreciation (other income already inside PBT, never added twice), each labelled with formula+ledgers (M3 condition). Unmapped depreciation/finance → warning + unmapped expense ledger list; mapped-but-zero → distinct zero warning |
| EBIT | EBITDA (excl. other income) − depreciation = PBT − otherIncome + financeCosts | |
| PBT | totalIncome − totalExpenses before taxExpense | totalIncome includes otherIncome always |
| PAT | PBT − taxExpense | |
| Net margin % | PAT / Revenue × 100 | |
| EBITDA margin % | EBITDA / Revenue × 100 | |
| Cash and bank | BS cash groups balance as of period end | |
| Receivables | Sundry Debtors balance (ageing endpoint) | Party-wise; control-ledger split unavailable (F-19) |
| Payables | Sundry Creditors balance (ageing endpoint) | MSME split unavailable until vendor master server-side (F-29) |
| Working capital | currentAssets − currentLiabilities | BS mapping classes |
| Current ratio | currentAssets / currentLiabilities | Response carries numerator/denominator paise + ledgers with current/non-current classification + mapping basis, plus unclassified/non-current lists; null + reason if CL = 0 |
| DSO (days) | Receivables / Revenue × period days | Basis flag (Q3): closing vs average receivables; annualised period revenue vs TTM. Default: closing, period revenue |
| DPO (days) | Payables / (costOfMaterials + otherExpenses) × period days | Purchases figure not separate server-side until P2P (F-29); denominator disclosed in response. Basis flag Q3 |
| Debt | Loans (Liability) + Secured + Unsecured loan group balances | Definition flag (Q2): all loans vs term loans only |
| Net debt | Debt − Cash and bank | Response lists debt ledgers, cash ledgers, and excluded debt/cash-like ledgers (name matches loan/OD/lease/FD/cash/bank but group outside mapping) with reason; Q2 |
| Interest cover | EBIT (**excl. other income**) / financeCosts | Formula states excl.-other-income basis; null + reason if financeCosts = 0 |

Comparative: same KPI, previous equivalent period; % change null when
previous = 0 (absolute change still shown). Trend: monthly Apr–Mar series,
same formulas per month; balance KPIs as of month end, flow KPIs per month.

Worked check (sample data, All time): Revenue ₹3,44,000, PAT ₹1,78,200,
net margin 51.8% — must tie to P&L endpoint exactly in M3 parity tests
(MCP = REST = raw SQL, three numbers shown per KPI).
