# P2P Decisions (adapted from root `P2P_DECISIONS.md` + Wave 2, 2026-12-20)

| Decision | Choice | Date | Status |
|---|---|---|---|
| Plants/branches | **Multiple plants, branch GSTIN + state code** (MAIN = default legacy branch) | 2026-12-20 | Kiran approved; supersedes single-plant |
| Framework | Per-company, AS default | 2026-12-20 | Earlier decision |
| Tolerance defaults | Spec §E seeds (PRICE_VAR 2%+₹500, QTY_VAR 0%, OVER/UNDER_DELIV 5%, SMALL_DIFF ₹1) | 2026-12-20 | **Confirm/change in P2P Config** |
| Approval limits | Seed: Checker (vendor), Approver (bank); value limits unset | 2026-12-20 | **Set limits before relying on slabs** |
| Valuation method | Per-item field, default weighted average (MAP) | 2026-12-20 | Confirm policy; FIFO/Standard not built |
| GR-based IV | Vendor default true | 2026-12-20 | Confirm |
| Payment approval | 3-step Maker→Checker→Approver, SoD | 2026-12-20 | Built P6 |
| Numbering | Gapless per company+branch+doc type+FY on first Submit | 2026-12-20 | Built P3 |
| Hosting/secrets | Free tier first, dummy/test data only; inform before anything paid/card; secrets set by Kiran in Render, never in chat | 2026-12-19/20 | Standing rule |
| Retention / RFQ / non-PO / payment run / budget hard-soft | Budget hard-stop optional (built); RFQ + payment run Phase-2 | — | Tax items VERIFY WITH CA |

## Wave 2 contract decisions (docs task, 2026-12-20)
These record the contract as implemented in `server/src/p2p-wave2.js` /
`http.js` at generation time; they are not claimed as separate Kiran
approvals beyond the Wave 2 scope itself.

| Decision | Choice | Status |
|---|---|---|
| Attachment upload | JSON `contentBase64` (no multipart), ≤10 MB decoded | Contract + code |
| Attachment types | Magic-byte allowlist PDF/PNG/JPEG/XLSX; declared MIME must match; XLSX uncompressed ≤50 MB | Contract + code |
| Attachment storage | `contentBase64` + opaque `storageKey` + SHA-256 in DB row; bytes never in metadata APIs | Contract + code; object-storage move = future decision |
| Attachment delete | Soft delete only; blocked (409) on posted/approved documents | Contract + code |
| Delegation scope | docTypes + actions (default ALL), validity window; no amount/branch cap in Wave 2 | Contract + code; caps = future decision if needed |
| Delegation SoD | Delegator and delegate both barred from approving own-chain documents; use audit-logged | Contract + code |
| PDF generation | Dependency-free server PDF for PO/GRN/BILL/PAYMENT; other types not offered | Contract + code |
| Bank reveal | Approver/Admin + mandatory reason + audit log; masked everywhere else | Contract + code |
| i18n languages | en/mr/hi flat bundles, 100% key parity, Devanagari mr/hi, `{placeholder}` parity | Contract + bundles |
| T109–T115 | Phase-2 hooks only; no UI/routes in Wave 2 | Standing boundary |

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
