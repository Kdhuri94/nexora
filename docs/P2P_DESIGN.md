# P2P Design — P2 to Wave 2 (adapted from root `P2P_DESIGN.md`, 2026-12-20)

Decision: **multiple plants/branches, branch-level GSTIN + state code**
(Kiran, 2026-12-20; supersedes single plant). `MAIN` is the default legacy
branch. Framework per-company, AS default, real estate/construction,
projects yes, MAP (moving average price) default, 3-step payment approval,
PR/PO number on first Submit (gapless branch+FY).

## Architecture
- Browser UI (Purchase server tabs) → `/api/p2p/*` (session cookie + CSRF,
  company IDOR 404, write rate limit 120/min/session) → domain modules
  `server/src/p2p.js`, `p2p-reports.js`, `p2p-wave2.js` → in-memory store
  synced to PostgreSQL in one transaction per mutating request
  (`server/src/persist.js`, `P2P_TABLES` field lists).
- Money integer paise everywhere; GL only via central `postJournal`;
  whole-DB Dr = Cr is a tested invariant.
- Schema versions: v3 masters, v4 branches, v5 PR/PO+budgets, v6 GRN/SES+
  inventory, v7 Bills/TDS/retention, v8 Notes/Payments, v9 legacy
  migration, v10 Wave-1 privileges (below). Wave 2 adds
  `p2p_attachments` + `p2p_delegations` to `P2P_TABLES`.
- Before a migration lands, the API stays up and gated P2P endpoints
  return **503 with the MIGRATE step**; never a localStorage fallback.
  Live step (Kiran, Render): set `MIGRATE_DATABASE_URL` (owner) +
  `APP_DB_PASSWORD`, deploy once, confirm `schema_migrations` in logs,
  then **delete both env vars**. Until then live P2P is NOT migrated.

## Masters + config (P2, root design)
`p2p_branches`, `p2p_vendors`, `p2p_items`, `p2p_numbering`,
`p2p_tolerances`, `p2p_approval_rules`, `p2p_master_changes` — FK/NOT
NULL/CHECK/UNIQUE, soft delete only. Vendor create = `PendingApproval`;
Checker/Approver/Admin approve, creator cannot; bank changes
Approver/Admin only. Bank account AES-256-GCM encrypted
(`P2P_BANK_ENCRYPTION_KEY` preferred, else derived from session secret),
API/audit show masked `****last4` only; blind index for duplicate-bank
warning (V07). GSTIN format+checksum+state+PAN match, unregistered ⇒ no
GSTIN, MSME Udyam, IFSC/PIN/PAN/email/mobile validation; duplicate
PAN/GSTIN/bank warnings. Item: type/UoM conversion/HSN-SAC/GST rate +
effective date/ITC eligible-blocked 17(5)-partial/valuation/GL/
batch-serial/reorder. Numbering per company+branch+doc type+FY, gapless,
cannot move backwards. Tolerances/approval limits are editable masters
(seeded defaults — see `docs/P2P_DECISIONS.md`).

## Documents (P3–P6)
- **PR/PO:** item-level `pr_item_id` link, open-qty caps (PO qty > open PR
  qty = 422), pricing paise round-half-up/line, header discount
  largest-remainder, GST place-of-supply vendor state vs ship-to branch
  (SEZ/import IGST; composition/unregistered no GST), approval slabs +
  SoD, PO versions snapshot on approved edit, short-close
  `releasePrQty`, budgets (Available = Budget − approved PO commitments,
  optional hard stop).
- **GRN/SES:** accepted+rejected = received, rejection reason, challan/
  vehicle/LR/e-way/gate entry, duplicate-challan warning, over-delivery
  tolerance block with Approver override, partial GRNs, MAP inventory
  (summary + append ledger), GL Dr Inventory/WIP/Plant/Purchases Cr GRNI,
  reversal as linked GRN-REV blocked once invoiced. SES/RA: period, MB
  measurement ref mandatory for RA, cumulative contract/prev/this/
  up-to-date/balance, measurements nos×L×B×H, FIM issued/returned/
  wastage/recovery + reconciliation, DRAFT→SUBMITTED→CERTIFIED→ACCEPTED→
  POSTED with creator ≠ certifier ≠ accepter, GL Dr WIP/expense Cr GRNI.
- **Bill:** linked GRN item / SES item / PO item / free / RCM; qty caps
  (B03), duplicate vendor invoice + IRN 409, fuzzy-duplicate warning,
  entered-vs-calculated SMALL_DIFF block, simulate = same computation no
  persistence. 3-way tolerances from editable `p2p_tolerances`; breach ⇒
  POSTED_BLOCKED with reasons, release Approver/Admin + reason + SoD,
  hold/unhold, reverse only if paid = 0. GST POS split, ITC
  eligible/partial/blocked-17(5), MAP variance split (J.1c). TDS from
  editable effective-dated `p2p_tds_sections` (never hard-coded), LDC
  split-rate with limit consumption, no double TDS on advance recovery.
  Retention/SD/recoveries, MSME due-date cap (VERIFY WITH CA).
- **Notes/Payments:** GRN-RET pre-bill returns; DN/CN/SUB with reason,
  vendor note no/date/IRN, qty caps; PAY-ADV/PAY-BILL/PAY-ONACC/
  PAY-ADV-ADJ with Maker→Checker→Approver SoD, bill-wise allocation caps,
  blocked/held/PAID barred, duplicate UTR 409, TDS at advance payment,
  0-cash advance adjustment, retention release partial capped at balance.

## Reports / migration (P7–P8)
17 server reports (read-only, paise, filters, pagination, formula-guarded
CSV) with GL tie-outs (GR/IR↔GRNI, ageing↔Trade Payables, ITC↔Input GST,
TDS, retention, advances) — tied flag + difference, never forced.
Role worklists (own documents excluded), dashboard funnel/KPIs/alerts,
full document-flow chain, AI assistant P2P feed. Legacy migration:
Admin-only, dry-run, idempotent, masters flagged legacy, documents
unlinked, no GL posting, TB unchanged.

## QA Wave 1 (security/integrity)
Schema v10: `app_user` SELECT/INSERT only on P2P tables; writes through
SECURITY DEFINER `p2p_sync_row` + session user/company checks, table
allowlist, immutable id/company/idempotency/request-hash; guard triggers
(DELETE forbidden, append-only ledgers, posted-document immutability, PO
downstream guards T049/T050); FKs ON DELETE RESTRICT; partial unique UTR
index. Idempotency request-hash 409 on payload mismatch; optimistic
locking 409; Buyer/Store/AP roles; legacy local P2P engine removed from
`app.js`; fixtures J.1c/J.3/J.6/J.7 exact paise.

## QA Wave 2 (attachments / delegations / PDF / bank reveal / i18n)
Contract in `docs/P2P_REPO_CONTRACTS.md`; routes in `openapi/p2p.yaml`
(tagged `x-wave2-contract`); fields in `docs/FIELD_SPEC.csv`
(`p2pAttachments`, `p2pDelegations`, 0 missing); UI strings in
`i18n/p2p/{en,mr,hi}.json` at 100% parity. Summary:
- Attachments: JSON base64 upload, ≤10 MB, magic-byte allowlist
  PDF/PNG/JPEG/XLSX, XLSX zip-bomb guard, SHA-256, sanitised filename,
  metadata never carries bytes, soft delete blocked on posted docs.
- Delegations: Checker/Approver/Admin delegate approval authority for a
  validity window + docTypes/actions scope; SoD cannot be delegated
  around; use + revoke audit-logged.
- PDF: server-generated PO/GRN/BILL/PAYMENT print PDFs from server data.
- Bank reveal: Approver/Admin + reason, audit-logged, masked otherwise.
- i18n: `GET /api/p2p/i18n/{lang}` serves the en/mr/hi bundles.
- **T109–T115 remain Phase-2 hooks only — no UI/routes built for them.**

## Known gaps (honest)
FIFO/Standard valuation not built (MAP only); GRN has no separate
approval step; reports compute in-process over the loaded store (SQL
aggregation/EXPLAIN at 1-lakh rows NOT claimed); Rule 37 posting and
GSTR-2B match are Phase-2; logged-in live flow and live schema migration
NOT VERIFIED by this docs task. Detail: `docs/P2P_GAP_ANALYSIS.md`,
`docs/P2P_STATE.md`.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
