# Nexora – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows. Nexora helps small teams and learners maintain company, project, ledger and user masters, record vouchers with GST/TDS against a company/project, run a full Procure-to-Pay (Purchase) cycle, manage the complete Finance & Accounting general ledger, and view trial balance, profit & loss, balance sheet and cash-flow reports filtered by company/project/date — without any installation, build tools, or sign-up.

**Live demo:** https://kdhuri94.github.io/erp-finance-dashboard/

## Features

- **Dashboard** — income, expenses, net profit, cash & bank KPIs; net GST/TDS position; monthly cash-flow chart (receipts vs payments, last 6 months); company/project filter
- **Company Master** — company name/code/status, communication & registered address, city/state/country/pincode, ERP go-live and books-beginning dates, MSME, financial year, amount format, timezone, shares, TAN/Cess/CIN/PAN/GSTIN and GST type (PAN/GSTIN format checked)
- **Project Master** — projects under a company (company code auto-filled), client, project code (unique), budget/GST flags, start date, manager, location/address, GRN/GIN financial-effect and summary-posting flags
- **User Management** — create users with login, role/permission (Admin/HOD/Approval/Draft/View), hide-forms list, access to companies/projects/account groups/ledgers, active/BI-charts/front-page settings; password policy enforced and only a SHA-256 hash stored (never plain text)
- **Company/project on every voucher** — Receipt, Payment, Journal and Contra vouchers select a company (required) and a project filtered by that company; register, recent vouchers and CSV export show both
- **Ledger master** — create/edit/delete ledgers with account groups (Capital, Bank, Sundry Debtors/Creditors, Duties & Taxes, Income, Expenses, …) and opening balances
- **Vouchers** — Receipt, Payment, Journal and Contra entries with debit/credit ledger selection, auto voucher numbering, duplicate-number validation, and edit/delete
- **GST & TDS** — rate fields on receipt/payment vouchers with live net-amount calculation, plus output/input GST and TDS payable/receivable summaries
- **Double-entry engine** — every voucher expands into balanced debit/credit entries (including GST Payable, Input GST, TDS Payable/Receivable), so reports always tie back to the vouchers
- **Purchase (Procure-to-Pay)** — vendor & item masters, purchase requisition, purchase order, GRN, vendor invoice with 3-way match, debit notes, payments/advances with allocation, vendor outstanding/ageing and vendor ledger
- **Finance & Accounting** — chart of accounts (5 roots: Assets, Liabilities, Equity, Income, Expenses, with sub-groups), financial years & monthly accounting periods (Open/Closed/Locked, April–March), opening-balance Dr = Cr go-live check, bank accounts with CSV statement import and bank reconciliation (auto/manual match, BRS summary), GST input/output summary with component-wise set-off journal, GSTR-1 data and GSTR-3B summary CSV, TDS section-wise summary with challan payment and 26Q data CSV, fixed-assets register with SLM/WDV depreciation runs, accruals/prepaid/provisions with auto-reversal, and year-end closing (P&L → Retained Earnings, periods locked, next FY created)
- **Reports** — trial balance (opening + period Dr/Cr = closing, agreement check), profit & loss (direct/indirect, gross & net, previous-period comparative), balance sheet (Assets = Liabilities + Equity incl. current profit), indirect cash flow that ties opening → closing cash & bank, day book, group summary, ledger drill-down (report → ledger → voucher journal), GST/TDS summary; filterable by company/project/date range, CSV export (TB/P&L/BS/Day Book, Excel-openable) and printable (print = PDF)
- **Search & filter** — vouchers by number, ledger, narration or type; ledgers by name or group
- **Data** — sample data, CSV export of vouchers (including Company/Project columns), JSON backup download and restore (companies, projects and users included), reset
- **Local-first** — data persists in `localStorage` (`ledgerflow-state-v5`); v4, v3, v2 and v1 data are migrated automatically, with a default company/project assigned to existing vouchers
- **Responsive & accessible** — works on desktop and mobile, keyboard-friendly dialogs, labelled controls

## How the accounting works

The voucher **amount is the value before GST/TDS**:

| Voucher | Debit | Credit |
| --- | --- | --- |
| Receipt | Cash/Bank (net), TDS Receivable | Income/Customer, GST Payable |
| Payment | Expense/Vendor, Input GST | TDS Payable, Cash/Bank (net) |
| Journal | Any ledger | Any ledger |
| Contra | Cash/Bank | Bank/Cash |

Net received/paid = amount + GST − TDS. Opening balances should balance (total Dr = total Cr) for the trial balance to agree; Nexora flags any difference.

## Purchase module (Procure-to-Pay) — server P2P (P1–P8, v10.3)

Purchase is now **server-only** (PostgreSQL, multiple branches/plants):
Server Branches/Vendors/Items, PR→PO linked, GRN/SES-RA, Bills (3-way
match, GST/TDS), Notes/Payments, 17 reports + dashboard/worklists, and a
Legacy Migration wizard (Admin, dry-run first) for old browser data.
Old localStorage P2P forms were removed in P8; legacy documents import
flagged unlinked with no GL posting. API: `openapi/p2p.yaml`.
Tests: `node server/test-p2p.js` (160), perf `node server/test-perf-p2p.js`.

## Purchase module (legacy local description)

Workflow: **Vendor Master → Purchase Requisition (approval) → Purchase Order (approval, no posting) → GRN / Service Receipt → Vendor Invoice (3-way match PO vs GRN vs Invoice) → Debit Note / Purchase Return → Payment (full/partial/advance, invoice-wise allocation) → Vendor ledger, outstanding & ageing (0–30 / 31–60 / 61–90 / 90+)**.

Vendors are global masters (GSTIN, PAN, state, payment terms, TDS section/rate, bank details); company/project sit on each document. Items are Stock, Expense or Fixed Asset, each mapped to a GL account (auto-mapped by type, editable). Only stock items post at GRN; expense and fixed-asset items post at vendor invoice. GST splits as CGST+SGST when vendor state = company state, otherwise IGST. Posted documents are immutable — corrections happen through debit notes or reversal journals. A period lock (Purchase → Outstanding / Ageing) blocks postings dated on/before the locked date, and every create/approve/post/reverse is written to an audit trail.

### Posting rules (auto-generated balanced journals)

| Event | Debit | Credit |
| --- | --- | --- |
| Purchase Order | No posting (commitment only) | — |
| GRN (stock) | Inventory - Stock in Hand | GRNI - Goods Received Not Invoiced |
| Vendor invoice (stock, vs PO) | GRNI, Purchase Price Variance (rate diff), Input CGST/SGST or IGST | Trade Payables, TDS Payable |
| Vendor invoice (expense/service) | Expense GL, Input GST | Trade Payables, TDS Payable |
| Vendor invoice (fixed asset) | Fixed Asset GL, Input GST | Trade Payables, TDS Payable |
| Advance to vendor | Vendor Advance | Bank/Cash |
| Payment | Trade Payables | Bank/Cash (and/or Vendor Advance when adjusting an advance) |
| Debit note / purchase return | Trade Payables | Inventory/Expense, Input GST reversal |

Default GL mapping: Trade Payables (Sundry Creditors), GRNI (Current Liabilities), Inventory (Current Assets), Input CGST/SGST/IGST (Current Assets), TDS Payable (Duties & Taxes), Vendor Advance (Loans & Advances), Purchase Price Variance (Indirect Expenses). Inventory stays on the balance sheet until consumed/sold, so it never hits profit & loss at purchase time. Over-billing beyond GRN accepted quantity is blocked for stock PO invoices; direct expense invoices without a PO are allowed.

### Data schema (localStorage collections)

`vendors`, `items`, `purchaseRequisitions`, `purchaseOrders`, `grns`, `vendorInvoices`, `debitNotes`, `vendorPayments`, `auditTrail`, `periodLock` — alongside `companies`, `projects`, `users`, `ledgers`, `vouchers`. P2P postings are multi-line journal vouchers in the same voucher engine, so trial balance, profit & loss and balance sheet all flow from one ledger. JSON backup/restore includes all P2P collections.

Sample data demonstrates the cycle: two vendors (Maharashtra steel trader, Karnataka IT vendor with 194J TDS), stock/expense/asset items, an approved PR → PO → GRN → invoice (partially paid), and an inter-state service invoice with IGST + TDS.

P2P limitations: single currency (INR), no quantity-based inventory valuation/consumption or COGS, no RCM, no e-invoice/e-way bill, approvals are status flags (no login enforcement), and GST/TDS remain summaries of entered data.

## Finance module (General Ledger)

Finance is the central ledger: Purchase (and every finance feature) posts through **one posting engine** (`postJournal`) that validates Dr = Cr > 0, period open/not locked, and ledgers existing/active **before** mutating state, so a document and its journal save atomically. Posted journals are immutable; corrections happen via reversal, debit note or a new journal. Voucher types have their own numbering series: Receipt (RV), Payment (PV), Journal (JV), Contra (CV), Depreciation (DEP), Opening (OP), Closing (CL).

Default chart of accounts (real estate / construction, auto-created only if missing, existing ledgers such as Cash/Office Rent/Sales Income are reused as aliases): Cash in Hand, Bank Account, Trade Receivables, Inventory/WIP, Input CGST/SGST/IGST, TDS Receivable, Vendor Advance, Plant & Machinery, Accumulated Depreciation, Prepaid Expenses; Trade Payables, GRNI, Output CGST/SGST/IGST, TDS/TCS Payable, Salary Payable, Customer Advance, Loans; Capital Account, Retained Earnings; Sales Revenue, Service/Other Income; Purchases, Construction Cost, Salary, Rent, Professional Fees, Depreciation, Interest, Admin. Balance sheet / P&L classification follows the COA root; contra accounts (Accumulated Depreciation) net against assets.

Screens: **Finance → Chart of Accounts** (tree, add group/ledger), **Periods** (create FY April–March, close/lock/reopen months, opening-balance check), **Bank & BRS** (bank accounts, paste/file CSV statement import `Date,Description,Debit,Credit`, auto-match by amount within 7 days, manual match/unmatch, book vs statement BRS), **GST** (input/output by component, set-off journal Dr Output GST / Cr Input GST, GST challan, GSTR-1/3B CSV), **TDS** (section-wise payable, challan Dr TDS Payable / Cr Bank, 26Q CSV), **Fixed Assets** (register, SLM/WDV, depreciation run Dr Depreciation Expense / Cr Accumulated Depreciation), **Accruals** (prepaid Dr Prepaid / Cr Bank; provision Dr Expense / Cr Salary Payable; auto-reversal due list), **Year-End** (closing journal P&L → Retained Earnings, FY periods locked, balance-sheet opening balances snapshotted, next FY created; reports are date-filtered so the next FY starts from carried balances). Roles map from User Management permissions for display — Draft = Maker, HOD = Checker, Approval/Admin = Approver, View = Auditor — but there is no login enforcement in this front-end app.

Finance data schema (localStorage collections, included in JSON backup/restore): `accountGroups`, `financialYears`, `accountingPeriods`, `bankAccounts`, `bankStatements`, `bankReconciliations`, `fixedAssets`, `accruals`, `taxChallans`, `yearEndClosings` — alongside the masters, ledgers, vouchers and P2P collections.

Finance limitations: INR only (no multi-currency), GST/TDS outputs are summaries of entered data (no return filing or statutory validation; GST set-off is component-wise without cross-utilisation rules), registering a fixed asset does not post its purchase (buy via Purchase fixed-asset item or a payment voucher), customer outstanding depends on receipt vouchers until a Sales module exists, comparative/filtered balance sheets exclude global opening balances, and period/role controls are local configuration, not server security.

## Run locally

No installation or build tools are required.

1. Clone this repository:
   ```bash
   git clone https://github.com/Kdhuri94/erp-finance-dashboard.git
   ```
2. Open `index.html` in a modern browser.

It also deploys as-is to GitHub Pages (Settings → Pages → deploy from `main`, root folder).

## Roadmap

Planned improvements are listed in [ROADMAP.md](ROADMAP.md). Ideas include date-range reports, ledger statements, and GST return-style summaries (GSTR-1/3B views). Suggestions are welcome through GitHub Issues.

## Contributing

Bug reports, feature ideas, and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Important note

Nexora is a front-end, local-first project. Data is stored only in the current browser and is not shared with other users — export JSON backups to keep it safe. GST/TDS figures are summaries of what you enter; Nexora does not file returns, validate statutory compliance, or replace accounting advice. User Management is stored configuration only: there is no login gate and it is not server security, so it cannot restrict who opens the page. It has no server or database. Please do not enter confidential business or customer data.

## License

Released under the [MIT License](LICENSE).

## Sample users (no demo credentials)

Sample data creates disabled placeholder users only — there are **no demo
passwords** in code or docs (audit F-25). Real login is server-side.

## Server backend (audit Round 2: F-01, F-04, F-24, F-25)

`server/` contains a Node API (no required deps; `pg` optional) +
PostgreSQL schema (`server/db/schema.sql`: integer-paise `bigint`, FK,
CHECK not-both/not-zero, UNIQUE company+series+number+FY, triggers making
journal lines / posted vouchers / audit log immutable even by direct SQL).
Server posting engine validates paise, Dr=Cr, period lock, active ledger
and control-ledger block in one transaction; auth is scrypt + JWT in an
**HttpOnly + Secure + SameSite cookie** (never localStorage), RBAC
Maker/Checker/Approver/Auditor/Admin with segregation of duties,
maker-checker on vendor/bank master changes, login lockout, and an
append-only hash-chained audit trail (`server/verify-audit-chain.js`).
CORS allows only `https://kdhuri94.github.io`.

Deployment checklist (F-01 counts Fixed on live only after this):
1. Create PostgreSQL (private networking, **not public**), apply
   `psql "$DATABASE_URL" -f server/db/schema.sql`.
2. Deploy `server/` to an HTTPS host (Render/Railway/Fly); set env vars
   from `server/.env.example` (`JWT_SECRET`, `DATABASE_URL`,
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `CORS_ORIGIN`) — secrets in env only.
3. `npm i pg`, wire the PG adapter, migrate books:
   `node server/migrate-localstorage.js export.json` (TB/BS/P&L diff = 0).
4. Point the frontend at the API URL and verify login/voucher/approve
   live; only then is F-01 Fixed on the live site. Until then the GitHub
   Pages site remains a localStorage demo — **F-01 Fixed-in-code /
   Still open on live**.

Run tests: `node server/test.js`.

## Audit Round 1 remediation (v6.1)

- **Money is integer paise everywhere** (state `moneyUnit: "paise"`, storage
  `ledgerflow-state-v6`); pre-v6 rupee data migrates x100 exactly once.
  Inputs/display/CSV are rupees with 2 decimals. Rounding policy:
  round-half-up per line; residual difference up to ₹1 posts to the
  **Rounding Difference** ledger.
- **Posted vouchers are immutable**: no edit, no hard delete. Correction is
  a linked reversal voucher (`REV-` gapless series) plus a fresh voucher.
  Masters (company/project/user/ledger/vendor/item) soft-delete only.
- **Control ledgers** (Trade Payables, GRNI, GST input/output, TDS, TCS,
  Inventory, Vendor/Customer Advances) are blocked for manual journals;
  only module posting through the central posting engine can post to them.
- **Restore/import is all-or-nothing**: unbalanced, orphan, zero/negative
  or both-sided lines are rejected with an error report; nothing is
  silently dropped or coerced.
- See `audit/REMEDIATION_LOG.md` and `audit/AUDIT_REPORT_ROUND1.md`.
  Framework assumed AS (not Ind AS), multi-company. Nexora remains a
  front-end demo: no server/auth/database (finding F-01 still open).
