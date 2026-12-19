# LedgerFlow – ERP Finance Dashboard

A responsive, browser-based finance dashboard inspired by common ERP Accounts & Finance workflows.

## Features
- Dashboard totals for receipts, payments, net balance and voucher count
- Create receipt and payment vouchers
- Duplicate voucher-number validation
- Search transactions by date, voucher number, ledger or type
- Export transaction data to CSV
- Local browser storage using `localStorage`
- Responsive layout for desktop and mobile

## Run locally
No installation or build tools are required.

1. Download or clone this repository.
2. Open `index.html` in a modern browser.

## Publish with GitHub Pages
1. Create a GitHub repository named `erp-finance-dashboard`.
2. Upload `index.html`, `styles.css`, `app.js` and `README.md` to the repository root.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**.
5. Select the `main` branch and `/ (root)`, then save.
6. Wait for GitHub Pages to publish the site.

## Important note
This is a front-end demo project. Data is stored only in the current browser and is not shared with other users. It does not include authentication, a server, database, GST compliance or real accounting controls. Do not enter confidential business or customer data.

## Suggested future enhancements
- Ledger master and chart of accounts
- GST and TDS summaries
- Trial balance and profit & loss reports
- Role-based access and backend database
- Voucher approval workflow
