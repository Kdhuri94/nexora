# LedgerFlow – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows. LedgerFlow helps small teams and learners maintain a ledger master, record vouchers with GST/TDS, and view trial balance and profit & loss reports — without any installation, build tools, or sign-up.

**Live demo:** https://kdhuri94.github.io/erp-finance-dashboard/

## Features

- **Dashboard** — income, expenses, net profit, cash & bank KPIs; net GST/TDS position; monthly cash-flow chart (receipts vs payments, last 6 months)
- **Ledger master** — create/edit/delete ledgers with account groups (Capital, Bank, Sundry Debtors/Creditors, Duties & Taxes, Income, Expenses, …) and opening balances
- **Vouchers** — Receipt, Payment, Journal and Contra entries with debit/credit ledger selection, auto voucher numbering, duplicate-number validation, and edit/delete
- **GST & TDS** — rate fields on receipt/payment vouchers with live net-amount calculation, plus output/input GST and TDS payable/receivable summaries
- **Double-entry engine** — every voucher expands into balanced debit/credit entries (including GST Payable, Input GST, TDS Payable/Receivable), so reports always tie back to the vouchers
- **Reports** — trial balance (with agreement check) and profit & loss, printable from the browser
- **Search & filter** — vouchers by number, ledger, narration or type; ledgers by name or group
- **Data** — sample data, CSV export of vouchers, JSON backup download and restore, reset
- **Local-first** — data persists in `localStorage`; v1 transaction data is migrated automatically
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

Planned improvements are listed in [ROADMAP.md](ROADMAP.md). Ideas include date-range reports, ledger statements, GST return-style summaries (GSTR-1/3B views), and multi-company support. Suggestions are welcome through GitHub Issues.

## Contributing

Bug reports, feature ideas, and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Important note

LedgerFlow is a front-end, local-first project. Data is stored only in the current browser and is not shared with other users — export JSON backups to keep it safe. GST/TDS figures are summaries of what you enter; LedgerFlow does not file returns, validate statutory compliance, or replace accounting advice. It has no authentication, server, or database. Please do not enter confidential business or customer data.

## License

Released under the [MIT License](LICENSE).
