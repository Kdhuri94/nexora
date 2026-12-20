# P2P State
- Completed: P1 gap; P2 masters; multiple plants (v4);
  **P3 PR & PO linked documents (schema v5)** 2026-12-20. STOP before P4.
- Locked: multiple branches GSTIN+state, AS default/company, real
  estate/construction, projects yes, MAP default, 3-step payment
  approval, PR/PO number on first Submit (gapless branch+FY).
- Migrations: v1 books, v2 framework, v3 masters, v4 branches,
  **v5 p2p_budgets + pr_header/pr_item + po_header/po_item
  (pr_item_id FK) + po_versions** (idempotent, owner MIGRATE only;
  app_user SELECT/INSERT/UPDATE, no DELETE). MIGRATE env still set
  per Kiran: deploy applies v5, then delete MIGRATE_DATABASE_URL +
  APP_DB_PASSWORD after logs show schema_migrations v5.
- P3 APIs: /api/p2p/pr CRUD-lite + submit/approve/reject/return/cancel,
  /pr/open-items, /api/p2p/po + submit/approve/reject/return/send/
  acknowledge/short-close/cancel, PATCH (approved edit -> snapshot
  po_versions + REVISION_PENDING), /po/open-items, /po/:id/versions,
  /documents/{PR,PO}/:id/flow, /budgets. SoD creator/submitter never
  approves; approval slabs from p2p_approval_rules (PR/PO default
  Approver). Pricing paise round-half-up/line, header discount
  largest-remainder, GST POS vendor state vs ship-to branch
  (SEZ/import IGST; composition/unregistered no GST). Budget basic:
  Available = Budget - approved PO commitments, hard-stop optional.
  PO qty > open PR qty = 422; short-close releasePrQty returns qty.
- UI v9.8: Purchase -> Server PR / Server PO tabs (create from open
  PR picker, submit/approve/send/short-close). Old local tabs till P8.
- Tests: P2P 60 passed 0 failed (27 new P3). Known gaps: P4 GRN/SES,
  FIELD_SPEC.csv full, i18n, SECURITY DEFINER transitions, PO PDF,
  delegations/notifications, logged-in live flow NOT VERIFIED,
  real-PG v5 run NOT VERIFIED locally (no PG in this env).
- Next: P4 only after Kiran tests P3 + approves.

## P4 completed (2026-12-20)
- GRN linked PO items: accepted+rejected=received (G03), rejection reason,
  challan/vehicle/LR/e-way/gate entry, duplicate challan warning,
  over-delivery tolerance block 422 with Approver override (G02),
  partial GRNs, PO receivedQty/status refresh, doc flow PO->GRN.
- GL via central postJournal only: Dr Inventory-Stock/WIP/Plant/Purchases
  (by account assignment) / Cr GRNI; voucher linked; reversal = linked
  GRN-REV + reverseVoucher, blocked if invoiced qty > 0.
- Inventory MAP per company+branch+storage+item (summary + append ledger);
  rejected qty never enters stock/GRNI.
- SES/SES-RA: period, MB measurementRef mandatory for RA (S04), RA seq per
  PO, cumulative contract/prev/this/up-to-date/balance, MB measurements
  (nos x L x B x H), FIM issued/returned/wastage/recovery + reconciliation
  endpoint, DRAFT->SUBMITTED->CERTIFIED->ACCEPTED->POSTED with SoD
  (creator != certifier != accepter), GL Dr WIP/expense Cr GRNI, reversal.
- Schema v6 tables grn_header/item, ses_header/item, ses_measurements,
  inventory_stock_summary, inventory_ledger; app_user no DELETE.
- Frontend v9.9 Server GRN + Server SES/RA tabs + inventory MAP table.
- Tests: P2P 85/85 (25 new P4), server 36, reports 69, assistant 10,
  log-redaction 10 — failing: none. Whole-DB Dr=Cr after GRN/SES postings.
- Gaps (honest): FIFO/Standard valuation not built (MAP only, per config);
  GRN approval step (status goes DRAFT->POSTED, no separate approve);
  quality inspection lot, subcontracting, planned delivery cost split,
  SES debit-note for FIM recovery, print forms — later steps.
- Next: P5 Bill (3-way match) — NOT started, awaiting approval.
