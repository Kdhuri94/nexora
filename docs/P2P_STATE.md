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

## P5 completed (2026-12-20) — STOP before P6
- Vendor Bill linked GRN item / SES item / PO item (gr_based_iv=false)
  / BILL-NPO free / BILL-RCM. Qty <= accepted/certified - invoiced
  (B03 422). Duplicate vendor invoice (company+vendor+normalised no+
  vendor-invoice FY) 409 B01a; duplicate IRN 409; same vendor+date
  fuzzy warning B01b. Entered gross vs calculated > SMALL_DIFF blocks
  post (B05). Simulate endpoint = same computation, no persistence.
- 3-way match tolerances from editable p2p_tolerances: PRICE_VAR
  stricter of % and absolute cap; ITEM_AMT_REF/NOREF; DATE_VAR (late
  invoice vs delivery date). Breach -> POSTED_BLOCKED with reasons
  [PRICE/AMOUNT/DATE]; release Approver/Admin + reason + SoD
  (poster != releaser, B12); hold/unhold; reverse only if paid=0,
  restores GRN/SES/PO invoiced qty + reversal voucher.
- GST: POS vendor state vs ship-to branch state CGST+SGST else IGST;
  SEZ/import IGST; composition/unregistered no vendor GST; RCM bill
  Cr GST RCM Payable, gross excludes GST. ITC eligible/partial/
  blocked_17_5 per item: eligible -> Input CGST/SGST/IGST, blocked
  -> Purchase Price Variance (cost). Variance Dr/Cr Price Difference
  (J.1a rule; MAP stock-coverage split J.1c NOT built — disclosed gap).
- TDS: editable effective-dated p2p_tds_sections master (rate,
  threshold, RETROACTIVE/INCREMENTAL, no-PAN rate) — never hard-coded;
  missing master = 400 telling operator to create it. Base excludes
  advance recovery already taxed (J.2 no double TDS). LDC split-rate
  with limit consumption; expired LDC warning; breakup rows stored.
- Retention %/amount, security deposit, advance recovery, FIM/other
  recoveries, penalty; retention_ledger HELD row on post. MSME
  micro/small due-date cap 45d (15d no written agreement) from
  acceptance, VERIFY WITH CA. open-items (GRN/SES) + open-for-payment
  (excludes blocked/held) endpoints. Doc flow BILL->GRN/SES/PO.
- GL central postJournal only: Dr GRNI (PO value) + Dr/Cr Price
  Difference + Dr Input GST eligible + Dr blocked-ITC cost;
  Cr Trade Payables (net) + TDS + Retention + SD + Vendor Advance +
  other recoveries + GST RCM Payable. PB/YYYY-YY/00001 numbering.
- Schema v7: bill_header, bill_item, bill_tds_breakup,
  retention_ledger, p2p_tds_sections, ses_item.invoiced_qty;
  app_user SELECT/INSERT/UPDATE no DELETE. Server starts on v2-v6
  with Bills gated 503 until owner migration.
- Frontend v10.0: Purchase -> Server Bills (open GRN/SES picker,
  Simulate, create/post/release/hold/unhold/reverse).
- Fixtures verified in tests: J.1a clean (variance 450 <= 500 cap,
  total 71,331), J.1b POSTED_BLOCKED PRICE (750 > 500, gross 71,685)
  + SoD release, J.2 RA bill (gross 2,36,000 retention 10,000
  advance recovery 20,000 TDS base 1,80,000 TDS 3,600 net 2,02,400),
  J.5a retroactive+LDC (200+1,400=1,600), J.5b incremental (1,000),
  RCM+blocked 17(5).
- Tests: P2P 115/115 (30 new P5), server 36, reports 69, assistant 10,
  log-redaction 10 — failing: none. Whole-DB Dr=Cr after Bill postings.
- Gaps (honest): advance payment doc itself is P6 (recovery is bill
  deduction only); MAP variance split J.1c not built; Rule 37 180-day
  ITC reversal, GSTR-2B match, subsequent DN/CN, retention release —
  P6/Phase-2; logged-in live flow + real-PG v7 NOT VERIFIED locally.
- Next: P6 (returns/notes/advances/payments) — NOT started,
  awaiting Kiran approval. After deploy logs show schema_migrations
  v7: delete MIGRATE_DATABASE_URL + APP_DB_PASSWORD; owner credential
  rotation still pending (deferred by Kiran).
