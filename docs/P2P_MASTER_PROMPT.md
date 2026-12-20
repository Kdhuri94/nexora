# Nexora ERP — Linked Procure-to-Pay (P2P) Master Specification

> Reconstructed key config from Kiran's full master-spec paste on 2026-12-20
> (the complete text lives in that chat message; this file locks the config
> and gates so work can continue without re-pasting). Execute strictly one
> step at a time P1→P8, stop at every gate for explicit approval.

## Quick Config (locked)
- Accounting standard: per-company setting, AS default (Ind AS selectable)
- Primary industry: Real estate & construction
- Plants / branches: **Multiple — branch-level GSTIN & state code**
  (Kiran 2026-12-20; supersedes earlier single-plant MAIN decision)
- Projects / WBS: Yes — mandatory on project/work-order docs
- Inventory valuation: Weighted Average (MAP) default, configurable MAP/FIFO/Standard
- Payment approval: 3-step Maker → Checker → Approver (2-step configurable)
- PR/PO final number: on first Submit
- Chain: PR → [RFQ phase 2] → PO/WO → GRN/SES(RA) → Vendor Bill → Payment
- Server-side PostgreSQL only (closes F-29), central posting engine,
  integer paise, gapless numbering per company+branch+doc type+FY,
  RBAC/SoD, company IDOR 404, CSRF, hash-chained audit, no localStorage
  fallback, statutory values in effective-dated masters (VERIFY WITH CA),
  SAP behaviour uncertain = VERIFY IN SAP.
- Steps: P1 design, P2 masters, P3 PR/PO, P4 GRN/SES, P5 Bill/3-way,
  P6 Returns/Notes/Payments, P7 reports/flow/dashboard, P8 legacy
  migration + 115-test QA. Gate output template per master spec §19.
- Final line of every report: Figures are management information from
  books that are not yet audit-ready; statutory sign-off requires the
  company's statutory auditor.
