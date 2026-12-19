# Nexora – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows. Nexora helps small teams and learners maintain company, project, ledger and user masters, record vouchers with GST/TDS against a company/project, run a full Procure-to-Pay (Purchase) cycle, and view trial balance, profit & loss and balance sheet reports filtered by company/project — without any installation, build tools, or sign-up.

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
- **Reports** — trial balance (with agreement check), profit & loss, balance sheet and GST/TDS summary, filterable by company/project and printable from the browser (print shows the selected company/project)
- **Search & filter** — vouchers by number, ledger, narration or type; ledgers by name or group
- **Data** — sample data, CSV export of vouchers (including Company/Project columns), JSON backup download and restore (companies, projects and users included), reset
- **Local-first** — data persists in `localStorage` (`ledgerflow-state-v4`); v3, v2 and v1 data are migrated automatically, with a default company/project assigned to existing vouchers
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

## Purchase module (Procure-to-Pay)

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

## Sample logins (demo data only)

Loading sample data creates three demo users (passwords are stored only as SHA-256 hashes):

| Login | Password | Permission |
| --- | --- | --- |
| `admin` | `Admin@123` | Admin |
| `hod` | `Hod@12345` | HOD |
| `view` | `View@1234` | View |

Sample data also includes two companies (Strategic Real Estate Ltd, Nexora Demo LLP) and three projects (Evio Project, Skyline Heights, ERP Implementation), with sample vouchers spread across them so company/project report filters show different totals.
