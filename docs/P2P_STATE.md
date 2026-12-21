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

## P6 — Returns / DN-CN-SUB / Advances / Payments / Retention release (2026-12-20, Kiran approved "P6 build kar")
- Return to vendor pre-bill GRN-RET: linked original GRN item, qty cap
  accepted-invoiced-prior returns (N01 422), stock out MAP, PO received
  qty restored, GL Dr GRNI Cr Inventory/WIP/Expense (central engine),
  number in GRN series. Billed qty must use DN-RET.
- Notes DN-QTY/DN-PRICE/DN-RET/CN-PRICE/SUB-DR/SUB-CR: Draft->Submitted->
  Approved (Approver/Admin, creator/submitter SoD)->Posted->Reversed
  (voucher reversal; qty/bill restore on note reversal NOT automatic —
  disclosed, post compensating note). Reason mandatory (N02), vendor
  note no/date/IRN fields, qty cap vs billed net of prior posted notes.
  DN/CN/SUB-CR: Dr Trade Payables (+Dr TDS Payable if tdsAdjustment)
  Cr Price Variance / (DN-RET Cr Inventory at PO value + variance)
  Cr eligible Input GST, blocked ITC Cr Price Variance (cost).
  SUB-DR: Dr Price Variance + eligible Input GST, Cr Payables/TDS,
  affectsQty=false. Bill netPayable adjusted, paid status refreshed.
- Payments PAY-ADV/PAY-BILL/PAY-ONACC/PAY-ADV-ADJ: 3-step
  Maker->Checker->Approver SoD (Y05, maker!=checker!=approver),
  Draft->Submitted->Checked->Approved->Posted->Cleared; reverse only
  pre-clear (restores bill paid + advance balance). Bill-wise allocation
  cap open amount (Y02), blocked/held/PAID bill barred, duplicate
  UTR/instrument 409 (Y03), mode/instrument validation, future
  posting barred, cash warning. PAY-ADV Dr Vendor Advance Cr Bank net
  + Cr TDS Payable (TDS at payment, rate master/override, threshold),
  advance balance + TDS base covered tracked, open-advances endpoint.
  PAY-BILL Dr Payables (+on-account remainder Dr Vendor Advance)
  Cr Bank/TDS; bill PARTIALLY_PAID/PAID. PAY-ADV-ADJ 0-cash clearing
  Dr Payables Cr Vendor Advance, no bank ledger (J.4). NOTE: P5 bill
  advanceRecovery is an unlinked deduction — do not also PAY-ADV-ADJ
  the same amount (double count); operator discipline, disclosed.
- Retention release: Approver/Admin, partial capped at balance,
  Dr Retention Payable Cr Bank (or Cr Payables if toPayables),
  retention_ledger release row + PARTIALLY_RELEASED/RELEASED.
- Schema v8: note_header, note_item, payment_header, payment_alloc,
  retention_ledger.payment_id/reason; app_user SELECT/INSERT/UPDATE
  no DELETE. Server starts v2-v7 with Notes/Payments gated 503.
  Doc flow NOTE/PAYMENT added.
- Frontend v10.1: Purchase -> Server Notes (DN/CN) + Server Payments
  (open bill/advance pickers, submit/check/approve/post/clear/reverse).
- Tests: P2P 138/138 (23 new P6), server 36, reports 69, assistant 10,
  log-redaction 10 — failing: none. Whole-DB Dr=Cr after P6 postings.
  Verified: DN-PRICE payable 100000->90000, SUB-DR ->95000, advance
  40000 TDS 800 net cash 39200, PAY-ADV-ADJ 0-cash balance 0 bill
  PARTIALLY_PAID, PAY-BILL -> PAID, duplicate UTR 409, SoD 403s,
  retention partial release 4000, GRN-RET PO received 10->9.
- Gaps (honest): payment run/bank file, Rule 37, GSTR-2B, note-reversal
  qty restore, advance-recovery linkage — Phase-2/P7+; logged-in live
  flow + real-PG v8 NOT VERIFIED locally.
- Next: P7 (reports/dashboard/AI feed) — NOT started, awaiting Kiran
  approval. After deploy logs show schema_migrations v8: delete
  MIGRATE_DATABASE_URL + APP_DB_PASSWORD; owner credential rotation
  still pending (deferred by Kiran).

## P7 — Reports / worklists / dashboard / flow / AI (DONE, awaiting P8 approval)
- `server/src/p2p-reports.js`: all 17 master-spec §17.1 reports server-side, read-only,
  integer paise, filters company/branch/vendor/from/to/asOf, pagination, CSV (formula-guarded).
  GL tie-outs: GR/IR vs GRNI, vendor ageing vs Trade Payables, ITC register vs Input GST,
  TDS vs TDS Payable, retention/advances vs their ledgers — tied flag + difference, never forced.
- Worklists: vendor/master/PR/PO/SES/blocked-bill/note/payment/overdue/MSME/Rule-37 queues;
  myQueue by role, own documents excluded (SoD).
- Dashboard: funnel PR→PO→GRN/SES→Bill→Payment, KPIs (open PO, GRNI+GL tied, payable+GL tied,
  blocked, MSME overdue, retention, advances, spend, inventory), ageing buckets, top vendors, alerts.
- Document flow: full connected chain incl. GRN/SES/NOTE/PAYMENT, edges + open-item warnings.
- AI assistant: P2P intent available:true with server dashboard block (F-29 closed for documents);
  reports p2p-summary available:true with funnel/KPIs.
- Frontend v10.2: Purchase → P2P Dashboard / P2P Reports (17) / P2P Worklists + flow viewer.
- Tests: P2P 154 (16 new), server 36, reports 69, assistant 10, log-redaction 10 — 0 failed.
  Evidence: GRNI report ₹5,19,600 = GL (tied), payable open ₹65,36,485 = GL (tied).
- Gaps: reports compute in-process over loaded store (1-lakh perf = P8 EXPLAIN/SQL aggregation);
  CSV capped 500 rows; MSME/Rule-37 statutory wording VERIFY WITH CA; logged-in browser NOT VERIFIED.
- Next: P8 ONLY on explicit approval (legacy migration wizard, remove old local forms,
  perf, full QA, final docs). STOP.

## P8 — Legacy migration + QA final (DONE)
- POST /api/p2p/migration/import-legacy?dryRun=true Admin-only, idempotent
  (payload-hash mismatch 409); masters import isLegacy/PendingApproval,
  documents recorded unlinked legacy, no GL posting, TB unchanged (tested).
- Frontend v10.3: old local P2P tabs removed, Purchase server-only +
  Legacy Migration wizard (dry-run/import/backup JSON download).
- Schema v9 p2p_migration_batches + is_legacy/legacy_id on vendor/item;
  app_user SELECT/INSERT/UPDATE no DELETE. MIGRATE env still set per Kiran:
  deploy applies v9, then delete MIGRATE_DATABASE_URL + APP_DB_PASSWORD.
- Perf (in-process, NOT PG EXPLAIN): 100k docs dashboard 344ms, reports
  5-36ms (server/test-perf-p2p.js PERF_DOCS=50000).
- Tests P2P 160 (6 new P8). Gaps: logged-in browser, real-PG v9,
  FIELD_SPEC.csv/i18n/print PDFs/SECURITY DEFINER — disclosed backlog.
- Owner credential rotation + MIGRATE delete still pending (Kiran).

## QA Wave 1 — core security / DB privileges / integrity / fixtures (2026-12-20)
- Scope only Wave 1 from `docs/P2P_QA_AUDIT_REPORT.md`: QA-01/09, QA-03,
  QA-04, QA-07, QA-08, QA-12, QA-05 fixtures J.1c/J.3/J.6/J.7 and listed
  E2E gaps. Wave 2 (attachments/PDFs/delegations/i18n/full OpenAPI) NOT
  started. T109–T115 remain Phase-2 schema hooks only; no UI/features built.
- QA-01/QA-09 schema v10: app_user has SELECT/INSERT only on all 29 P2P
  tables (table UPDATE/DELETE revoked). Writes go through SECURITY DEFINER
  `p2p_sync_row(text,jsonb)` + `p2p_assert_session` (`SET search_path =
  pg_catalog, public`, PUBLIC revoked, EXECUTE only app_user), strict
  `app.current_user_id`/`app.current_company_id` transaction-local checks,
  table allowlist, immutable id/company/idempotency/request-hash on update.
  30 guard triggers: DELETE forbidden; append-only ledgers/versions/
  measurements/migration batches; posted GRN/SES/Bill/Note/Payment and
  approved PR columns immutable except status/version/audit-safe fields;
  PO T049 vendor/branch/currency/exchange-rate downstream guard, T050 qty
  floor GREATEST(received,invoiced), invoiced price fields immutable.
  Business FKs recreated ON DELETE RESTRICT (T038); partial unique UTR
  index (T036); foreign vendor state/state_code/pin nullable (T075);
  T099 company/status/date/vendor indexes. Persist sync scopes rows to the
  actor's companies and sets session config per company; pre-v10 DBs use
  the legacy direct-upsert path until owner migration.
- QA-03: every create path stores SHA-256 `request_hash` of the canonical
  payload (excluding idempotencyKey/expectedVersion/If-Match). Same key +
  different payload = 409 `P2P_IDEMPOTENCY_MISMATCH`; legacy rows without a
  hash backfill. Hash/input stripped from public document views.
- QA-04: optimistic locking via `expectedVersion` or `If-Match` on branch,
  PR/PO/SES/Bill/Note/Payment transitions, GRN post/reverse, return post,
  vendor approve/change-request. Stale = 409 `P2P_CONFLICT_VERSION`.
  Billed PO price edits blocked (use DN/CN/SUB); T049/T050/T048 enforced.
- QA-07 roles Buyer/Store/AP added (schema CHECK + RBAC). Wave-1 matrix
  interpretation (master §14 full text not in repo): Buyer PR/PO/SES +
  masters; Store GRN/SES + inventory issue; AP Bill/Note/Payment + masters;
  approvals remain Checker/Approver/Admin with SoD (AP cannot approve
  payment, Store cannot approve PO or create bill).
- QA-08/QA-12 frontend v10.5: legacy local P2P engine removed from app.js
  (seedP2P/P2P_COLLECTIONS/local PO/GRN/invoice/payment handlers/dialog);
  read-only Legacy Migration wizard preserved and dispatch wired
  (`legacyMigration` in renderPurchase). Sample/demo no longer seeds local
  P2P documents. Accounts/Finance preserved; period-lock UI in Finance.
- QA-05 fixtures exact paise: J.1c MAP split BSX ₹150 + PRD ₹300 (50/150 on
  hand; inventory ₹20,150). J.1a expectation changed accordingly: 150/150
  on hand capitalises full ₹450 variance to BSX, PRD ₹0. J.3 pre-bill
  GRN-RET 20 + DN-RET 10 = ₹4,755.40. J.6 planned freight: GRN Dr BSX
  ₹45,000 Cr GRNI ₹40,000 Cr FR1 ₹5,000; BILL-FRT clears FR1 + IGST RCM
  ₹250. J.7 FX: PO/GRN $1,000@84, Bill@85 KDM Dr ₹1,000, Payment@84.50
  net cash ₹84,500 KDM Cr ₹500, bill PAID.
- E2E gaps covered: T048, T049, T050, T056 bank-change hold, T057 split/
  combine PR, T060 FOC, T061 closed period/future posting, T062 cross-FY +
  re-enter after reversal, T064 MAP reversal zero stock, T065 negative
  stock, T069 tax-inclusive, T075 foreign vendor, T078 final bill 100%
  advance recovery, T023 rate limit 429, T087 A=L+E+retained + Dr=Cr.
  T099: schema indexes added; reports/dashboard still compute in-process
  over the loaded store, so SQL aggregation/EXPLAIN at 1-lakh rows is NOT
  claimed.
- Tests (failing listed explicitly — none): P2P 202/202, server 36/36,
  reports 69/69, assistant 10/10, log-redaction 10/10, MCP 69/69 (stale
  P7 p2p-summary expectation updated to available:true), MCP HTTP 22/22,
  node --check all app/server/mcp JS, frontend DOM harness 28/28.
  Independent HTTP probe (fresh store): QA-03/QA-04 (body + If-Match)/
  J.1c/J.3/J.6/J.7/Dr=Cr/A=L+E+retained/T023 = 10 passed, 0 failed.
  Real PostgreSQL probe `server/test-p2p-pg.js` (embedded PG 19, non-root):
  21 passed, 0 failed — schema v10, 30 guard triggers, sync as app_user,
  UPDATE/DELETE/DISABLE TRIGGER denied, session/company checks, posted
  immutability, duplicate UTR index, reversal + PO revision sync, reload.
  PG probe found/fixed: isLegacy/bankChangeHold null-boolean sync,
  guard_po record-field evaluation, PO item/PR-link null comparison.
- NOT VERIFIED: live Render schema v10 migration (needs Kiran log confirm
  `schema_migrations v10` + guard triggers), logged-in live browser flow/
  screenshots, production backup/restore. After v10 logs: delete
  MIGRATE_DATABASE_URL + APP_DB_PASSWORD; owner credential rotation still
  pending (deferred by Kiran). STOP before Wave 2.

## QA Wave 2 — attachments / PDFs / delegations / i18n / contracts (2026-12-20)
- Scope: remaining QA-06/10-17 items in task list. T109-T115 remain
  Phase-2 schema hooks only; no Phase-2 UI/features built.
- Schema v11: p2p_attachments + p2p_delegations (app_user SELECT/INSERT
  only, guard triggers, SECURITY DEFINER p2p_sync_row allowlist),
  p2p_vendors.bank_account_hmac, audit_log.request_id.
- Attachments: JSON base64 upload, magic-byte PDF/PNG/JPEG/XLSX only,
  10 MB cap, XLSX zip-bomb uncompressed >50 MB rejected, filename
  traversal sanitised, SHA-256 + UUID storage key, download
  Content-Disposition attachment + nosniff, IDOR 404, delete blocked
  on posted/approved documents, Auditor cannot upload.
- Delegations: Checker/Approver/Admin delegate scoped docTypes/actions
  + validity; delegate can approve PR/PO/SES/Bill-release/Note/Payment
  check-approve within scope; SoD cannot be bypassed (delegator and
  delegate both must differ from creator/submitter/checker/poster/
  certifier; delegation to creator still 403); revoke delegator/Admin;
  p2p.delegation.used audit.
- PDFs: dependency-free valid %PDF for PO/GRN/Bill voucher/Payment
  advice with doc number, version, generated-by/time, totals, Page X
  of Y, statutory footer; IDOR 404.
- Bank: HMAC blind index (duplicate V07 without decrypt/plaintext),
  masked API, Approver/Admin bank-reveal with mandatory reason +
  bank_unmasked_view audit (no plaintext in audit).
- QA-11 X-Request-Id propagated response + audit row; QA-17 CSV
  formula guard incl. mid-cell tokens.
- i18n/p2p en/mr/hi 128 keys, 100% parity, real Devanagari; Documents
  tab (upload/list/download/delete, PDF, delegations, language).
- Contracts: docs/FIELD_SPEC.csv 858 rows/32 entities, FIELD_COVERAGE
  0 missing, docs/P2P_REPO_CONTRACTS/DESIGN/GAP_ANALYSIS/DECISIONS/
  TEST_REPORT, openapi/p2p.yaml 95 paths/114 operations.
- Tests failing explicitly — none: Wave2 41/41, P2P 202/202, server
  36/36, reports 69/69, assistant 10/10, log-redaction 10/10, MCP
  69/69, MCP HTTP 22/22, real PG probe 23/23 (schema v11, attachment/
  delegation/bank-HMAC persisted, app_user UPDATE denied).
- NOT VERIFIED: live Render schema v11 migration (Kiran log confirm
  schema_migrations v11 + guard triggers >=31), logged-in live
  Documents flow/screenshots, production backup/restore. After v11
  logs: delete MIGRATE_DATABASE_URL + APP_DB_PASSWORD; owner
  credential rotation still pending (deferred by Kiran). STOP.

## Purchase Flow education Phase 1 completed (2026-12-22) — RFQ + Comparative
- Education purpose, dummy/test data only. Kiran approved schema in
  docs/PURCHASE_FLOW_EDUCATION_SCHEMA.md ("Schema approve, Phase 1 build kar").
- Schema v12 (idempotent, owner migration on deploy): rfq_header,
  rfq_item, rfq_supplier, comparative_header, comparative_item;
  po_header.rfq_id + comparative_id. Wave 1 pattern: app_user
  SELECT/INSERT only on new tables, updates via p2p_sync_row.
  RFQ/Comparative APIs return 503 until v12 tables exist on PG.
- RFQ: create/list/get/submit/approve/reject/return/cancel, SoD
  creator/submitter cannot approve. Process types RFQ (due date
  mandatory), Project Transfer (from project/godown mandatory),
  Direct PO (supplier mandatory), Amend PO (amend PO mandatory).
  PR Balance = PR Qty − Close PR − already quoted Qty + PO Close Qty;
  only balance > 0 lines offered; RFQ qty above balance = 422.
  Close PR qty read from pr_item.closePrQty if present (field not yet
  in PR UI — Phase 2); PO Close qty from SHORT_CLOSED PO lines.
- Comparative: create from APPROVED RFQ, supplier rate lines
  (basic rate, discount %, rate, freight/loading/other, GST %, tax,
  total, effective rate = total/qty, payment days, delivery days),
  vendor totals lowest-first, select vendor with mandatory reason,
  submit/approve/reject/return/cancel with SoD.
- PO from comparative: selected lines/rates/discount/charges/GST/
  payment days carried, rfq_id + comparative_id linked, existing PO
  submit/approve flow unchanged; duplicate PO from same comparative
  blocked (409) unless allowAnotherPo. Direct PR->PO flow unchanged.
- Frontend v13.0: Purchase tabs "RFQ" and "Comparative" (no Server
  prefix), required fields marked *, dark UI matching existing tabs.
- Tests: P2P 228 passed 0 failed (24 new Phase 1: balance logic,
  process-type validations, comparative calc, selection+reason,
  SoD, PO from comparative, direct PR->PO regression); server 36,
  wave2 41, reports 69, assistant 14 — 0 failed. Note: 6 pre-existing
  test dates (requiredBy 2026-12-20) had gone past and crashed the
  suite on HEAD too; moved to 2027-06-20.
- NOT VERIFIED: live Render PG schema v12 migration + logged-in live
  RFQ/Comparative flow; GitHub Pages live tabs until deploy checked.
  MIGRATE env cleanup + credential rotation still Kiran's deferred
  dashboard steps. Phases 2-4 NOT built, awaiting approval.

## Purchase Flow education Phase 2 completed (2026-12-22) — PR/PO/GRN field controls
- Education purpose, dummy/test data only. Kiran: "Phase 2 build kar".
- Schema v13 (idempotent ADD COLUMN IF NOT EXISTS): pr_item activity/
  brand/est/ind/extra-received/extra-adjust/close-pr/bal/lead/
  required-date/secondary/estimated-rate; po_item activity/estimated/
  previous rate/open_flag/po_open_till_date/due_on/purchase_category/
  close_po_qty; grn_header form_type/eway date/gate pass/transporter/
  vehicle measure+dimensions/volume_brass/weight fields; grn_item
  challan/secondary/balance-qty-allowed/QC/bin/godown/expiry/test
  report/direct_issue/grn_stock_qty; p2p_items tolerance_limit_percent/
  lead_period_days/expiry_item. Wave 1 pattern unchanged (existing
  tables, app_user SELECT/INSERT, updates via p2p_sync_row).
- IMPORTANT correction: v12 FKs referenced item_master/vendor_master
  which do not exist; corrected to p2p_items/p2p_vendors so v12+v13
  migration can actually apply on Render PG.
- Logic: Ind Qty = sum(prev PR Qty + Extra Adjust − Close PR) same
  activity+item, cancelled/rejected/current excluded. Bal Qty =
  Est − Ind − Extra Adjust − Qty + Close PR; Est 0 => Bal = Qty.
  Duplicate PR line Activity+Item+Required Date+Brand blocked.
  PO Estimated Rate from PR estimated rate; Previous Rate = last
  approved PO rate for item. Open Y => PO Open Till Date mandatory
  (GRN cutoff, NOT unlimited qty); Open N till date cleared.
  Cur PO Qty = Approved − GRN Received − Close PO Qty (API/UI/open
  items). Short-close stamps closePoQty = qty − received.
- GRN selection (open-items): balance = Approved − Received(net of
  posted returns) − Closing; shown if balance >= 0.0005 or Open Y;
  till date >= GRN date or null; PO date <= GRN date filter. Create
  GRN hard-blocks after till date; PO-date rule is selection-only so
  backdated GRN entry keeps working (existing tests).
- Balance Quantity Allowed: Open Y = Challan Qty; Open N =
  (100 + item Tolerance %) x GRN Balance / 100; received above
  allowed blocked 422 (Approver override with reason still works).
  Vehicle Volume Brass = (L/12 x B/12 x H/12)/100, Height mandatory
  if measure Yes. Weight Net = In − Out, Avg of two, Weight
  Difference = Avg − GRN Weight (challan total), Net Wt Difference
  beyond Allow (default 0.050); Secondary Qty = Challan (weight No)
  or Challan x (1 + Net Wt Difference / GRN Weight) (weight Yes).
  Expiry Date mandatory if item expiry flag. QC fields editable only
  form_type QC. Direct Issue Y => GRN Stock 0, no inventory move,
  Dr Material Consumption instead of Inventory, Cr GRNI unchanged;
  reversal/return also skip stock for direct-issue lines.
- Frontend v13.1: PR/PO/GRN forms show new fields, required marked *,
  Ind/Bal/Cur PO Qty/Balance Allowed visible, dark UI, no Server
  prefix in tab labels.
- Tests: P2P 250 passed 0 failed (22 new Phase 2: Ind 560/Bal example,
  duplicate line, Est 0, estimated/previous rate, Open till mandatory
  + GRN after till blocked + selection exclusion, tolerance 105 ok /
  106 blocked, expiry mandatory, QC read-only, volume 4.8, weight
  diff 0.2/net 0.15/secondary 100.15, Cur PO Qty 30, direct issue
  stock/GL, vehicle height mandatory); server 36, wave2 41,
  reports 69, assistant 14 — 0 failed.
- NOT VERIFIED: live Render PG schema v12+v13 migration, logged-in
  live PR/PO/GRN Phase 2 flow. MIGRATE env cleanup + credential
  rotation still Kiran's deferred dashboard steps. Phases 3-4 NOT
  built, awaiting approval.

## Backend deploy-blocker fix v13.1.1 (2026-12-22)
- Live check 00:32 IST: frontend v13.1 live, backend pre-Phase-1
  (health 200, PR route 401, RFQ/comparative 404). Root cause: Render
  deploy failing, old version keeps serving. Phase 1 deploy likely
  failed on v12 FK names; Phase 2 deploy would fail migrate check.
- Bug 1 fixed: EXPECTED_SCHEMA_VERSION 11 -> 13 (persist.js);
  index.js boots degraded on v11/v12 instead of crashing, migrate
  check now expects v13.
- Bug 2 fixed: p2p_sync_row allowlist lacked rfq_header/rfq_item/
  rfq_supplier/comparative_header/comparative_item (RFQ saves would
  42501 after migration). schema.sql appends idempotent OR REPLACE
  with full allowlist + guard triggers on the 5 tables; app-role.sql
  re-grants EXECUTE. app_user SELECT/INSERT grants already present.
- render.yaml autoDeploy: true explicit.
- Tests: P2P 252/0 (2 new regressions), server 36/0, wave2 41/0,
  reports 69/0, assistant 14/0. No local PG; schema SQL not run
  locally (copied v11 function body + allowlist only).
- Phase 3 NOT built; awaiting live backend verification.
