# LedgerFlow – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows. LedgerFlow helps small teams and learners maintain company, project, ledger and user masters, record vouchers with GST/TDS against a company/project, and view trial balance and profit & loss reports filtered by company/project — without any installation, build tools, or sign-up.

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
- **Reports** — trial balance (with agreement check), profit & loss and GST/TDS summary, filterable by company/project and printable from the browser (print shows the selected company/project)
- **Search & filter** — vouchers by number, ledger, narration or type; ledgers by name or group
- **Data** — sample data, CSV export of vouchers (including Company/Project columns), JSON backup download and restore (companies, projects and users included), reset
- **Local-first** — data persists in `localStorage` (`ledgerflow-state-v3`); v2 and v1 data are migrated automatically, with a default company/project assigned to existing vouchers
- **Responsive & accessible** — works on desktop and mobile, keyboard-friendly dialogs, labelled controls

## How the accounting works

The voucher **amount is the value before GST/TDS**:

| Voucher | Debit | Credit |
| --- | --- | --- |
| Receipt | Cash/Bank (net), TDS Receivable | Income/Customer, GST Payable |
| Payment | Expense/Vendor, Input GST | TDS Payable, Cash/Bank (net) |
| Journal | Any ledger | Any ledger |
| Contra | Cash/Bank | Bank/Cash |

Net received/paid = amount + GST − TDS. Opening balances should balance (total Dr = total Cr) for the trial balance to agree; LedgerFlow flags any difference.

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

LedgerFlow is a front-end, local-first project. Data is stored only in the current browser and is not shared with other users — export JSON backups to keep it safe. GST/TDS figures are summaries of what you enter; LedgerFlow does not file returns, validate statutory compliance, or replace accounting advice. User Management is stored configuration only: there is no login gate and it is not server security, so it cannot restrict who opens the page. It has no server or database. Please do not enter confidential business or customer data.

## License

Released under the [MIT License](LICENSE).

## Sample logins (demo data only)

Loading sample data creates three demo users (passwords are stored only as SHA-256 hashes):

| Login | Password | Permission |
| --- | --- | --- |
| `admin` | `Admin@123` | Admin |
| `hod` | `Hod@12345` | HOD |
| `view` | `View@1234` | View |

Sample data also includes two companies (Strategic Real Estate Ltd, LedgerFlow Demo LLP) and three projects (Evio Project, Skyline Heights, ERP Implementation), with sample vouchers spread across them so company/project report filters show different totals.
