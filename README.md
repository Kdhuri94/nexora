# LedgerFlow – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows. LedgerFlow helps small teams and learners record receipt and payment vouchers, search transactions, and export data — without any installation or build tools.

**Live demo:** https://kdhuri94.github.io/erp-finance-dashboard/

## Features

- Dashboard totals for receipts, payments, net balance, and voucher count
- Create receipt and payment vouchers
- Duplicate voucher-number validation
- Search transactions by date, voucher number, ledger, or type
- Export transaction data to CSV
- Local browser storage using `localStorage`
- Responsive layout for desktop and mobile

## Run locally

No installation or build tools are required.

1. Clone this repository:
   ```bash
   git clone https://github.com/Kdhuri94/erp-finance-dashboard.git
   ```
2. Open `index.html` in a modern browser.

## Roadmap

Planned improvements are listed in [ROADMAP.md](ROADMAP.md), including a ledger master, GST and TDS summaries, and trial balance / profit & loss reports. Suggestions are welcome through GitHub Issues.

## Contributing

Bug reports, feature ideas, and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Important note

LedgerFlow is currently a front-end project. Data is stored only in the current browser and is not shared with other users. It does not yet include authentication, a server, a database, GST compliance, or real accounting controls. Please do not enter confidential business or customer data.

## License

Released under the [MIT License](LICENSE).
