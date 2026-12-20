# P2P Gap Analysis — P1 baseline, updated through Wave 2 (2026-12-20)

Adapted from root `P2P_GAP_ANALYSIS.md` (P1, no code). The P1 inventory
below is kept for history; the status column reflects P2–P8 + QA Waves
1–2. Honest status only: "built" means in repo code + tests as reported
in `docs/P2P_STATE.md`; live deployment is **NOT VERIFIED** by this
docs task.

## P1 baseline (history)
All P2P was browser localStorage (`app.js` collections vendors/items/
purchaseRequisitions/purchaseOrders/grns/vendorInvoices/debitNotes/
vendorPayments); server schema had no P2P tables (F-29); header-only
links, no item-level hard links, no server RBAC/immutability, no SES/RA,
retention, RCM bill, blocked-bill or tolerances master. Risks:
localStorage editable (F-01/F-29), over-ordering, duplicate invoice,
float-ish rounding, dashboard ≠ server books.

## Gap table — then vs now
| Document | P1 gap | Status at Wave 2 |
|---|---|---|
| Vendor | bank+maker-checker, MSME, reg type, recon a/c, blocked flags, LDC | Built (P2): PendingApproval + SoD, encrypted+masked bank, blind index, MSME/Udyam, LDC fields, bank-change hold, audited bank-reveal (Wave 2) |
| Item | valuation, ITC 17(5), batch/serial, conversion, group | Built (P2); valuation MAP only — FIFO/Standard still not built |
| PR | item link to PO, account assignment, budget, required-by, plant | Built (P3): `pr_item_id`, budgets, branch, slabs + SoD |
| PO | pr_item_id, schedule, conditions, tolerances, retention/advance %, versions, print | Built (P3) + print PDF (Wave 2, PO/GRN/BILL/PAYMENT); PO-VAR variation order not built |
| GRN | po_item_id, challan/vehicle/e-way, rejected, batch, reversal doc | Built (P4); no separate GRN approval step (DRAFT→POSTED); quality inspection lot = Phase-2 (T110) |
| SES/RA | entire (contractor/BOQ/measurement/retention) | Built (P4): RA cumulative, MB measurements, FIM + reconciliation |
| Bill | grn_item_id, duplicate check, IRN, RCM, blocked/tolerance, retention, POS | Built (P5) incl. simulate, LDC TDS, MAP variance split J.1c (Wave 1) |
| Notes/return | original item link, GST credit-note rules, return movement | Built (P6); note-reversal qty restore not automatic (compensating note) |
| Payment | maker-checker-approver, blocked check, MSME, UTR duplicate, payment run | Built (P6) except payment-run bank file = Phase-2 (T114) |
| Flow/reports | document flow viewer, server reports tie GL | Built (P7): 17 reports with tie-outs, worklists, dashboard; in-process compute, PG EXPLAIN not claimed |
| Attachments/PDF/delegation/i18n | absent (QA-06/QA-14) | Wave 2 contract + routes + bundles: attachments (magic bytes/size/zip-bomb/soft-delete), delegations with SoD, server PDFs, bank reveal, en/mr/hi parity |
| Docs/contracts | FIELD_SPEC/i18n/OpenAPI incomplete (QA-14/QA-15) | Wave 2: `docs/FIELD_SPEC.csv` 0 missing, full `openapi/p2p.yaml`, repo contracts/design/decisions/gap/test docs |

## Remaining gaps (disclosed, not hidden)
- **Live verification:** logged-in live browser flow, live Render schema
  migration (v10/Wave 2), production backup/restore — NOT VERIFIED here.
  After migration logs confirm: delete `MIGRATE_DATABASE_URL` +
  `APP_DB_PASSWORD`; owner credential rotation still pending (Kiran).
- **Phase-2 (T109–T115):** RFQ, quality inspection lot, vendor
  evaluation, escalation, landed-cost import, payment-run bank file,
  email PDF — schema hooks only, no UI/routes. Also Rule 37 ITC
  reversal posting, GSTR-2B match, PO-VAR variation orders.
- **Valuation:** MAP only; FIFO/Standard not built.
- **Perf:** reports/dashboard in-process over loaded store; 1-lakh-row
  SQL aggregation/EXPLAIN on PostgreSQL NOT claimed.
- **Statutory:** MSME 43B(h), Rule 37, TDS sections/rates, GST POS/ITC
  wording — VERIFY WITH CA. Rates live in editable masters.

## Decisions
Original P1 open questions are resolved in `docs/P2P_DECISIONS.md`
(multiple branches, MAP, tolerances/approval seeds, Wave 2 contracts);
items still marked confirm/VERIFY there remain Kiran/CA decisions.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
