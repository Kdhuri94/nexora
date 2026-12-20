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
