# Field Coverage — P8 final (P2–P7 server P2P)
Every document below has: PostgreSQL table(s) (schema v3–v9) + API endpoint
+ form control (server Purchase tabs) + automated test in `server/test-p2p.js`
(160 passed, 0 failed at P8). Secondary/rare fields are API-editable and
validated in `server/src/p2p.js`; master edits go via change requests.

- Branch: code/name/address/city/state/stateCode/PIN/country/GSTIN/
  gstRegistered/defaultStorage/isDefault/active.
- Vendor: code/name/searchTerm/group/status/blocks/address/PAN/GSTIN/reg
  type/MSME-Udyam/TDS+LDC/payment terms-method-currency-credit/bank
  (encrypted,masked)/recon+advance ledgers/incoterms/GR-based IV/branch/
  approval/isLegacy+legacyId (P8).
- Item: code/name/type/UoM+conversion/material group/HSN-SAC/GST rate+
  effective/tax code/ITC/valuation/GL/CC/project/batch-serial/shelf/
  reorder/branch-storage/lead time/preferred vendor/isLegacy (P8).
- Config: numbering (branch/doc/FY), tolerances, approval rules, budgets,
  TDS sections (effective-dated).
- PR/PO: header+items, pr_item_id link, qty/open qty, pricing/GST POS,
  versions, short-close releasePrQty, approvals SoD.
- GRN/SES: accepted/rejected, challan/vehicle/LR/e-way, MAP inventory,
  RA cumulative/MB measurements/FIM, reversal.
- Bill: GRN/SES link, 3-way tolerances/blocked-release, GST/ITC/RCM,
  TDS breakup LDC, retention/SD/recoveries, MSME due date, simulate.
- Note/Payment: DN/CN/SUB, returns, advances, bill-wise allocation,
  0-cash PAY-ADV-ADJ, 3-step SoD, retention release.
- Reports/dashboard/worklists/flow: 17 reports with GL tie-outs.
- Legacy migration (P8): batch counts/hash/idempotency/unlinked docs.
Known gaps: full FIELD_SPEC.csv per-field rows, i18n en/mr/hi parity,
print PDFs, SECURITY DEFINER transitions — Phase-2/backlog, disclosed.
