# P2P Gap Analysis (P1 — no code)

Placeholders: framework per-company AS default, industry real estate/construction, projects yes, plants/branches **unknown — decision needed**.

## Current inventory
All P2P in browser localStorage (`app.js` collections vendors/items/purchaseRequisitions/purchaseOrders/grns/vendorInvoices/debitNotes/vendorPayments). Server schema has **no P2P tables** (F-29). Links exist in code: PO.prId (header only), GRN.poId, Bill poId/grnId, payment allocations — but no item-level hard links, no pickers enforcing open qty fully, no server RBAC/immutability.

Postings today (local postJournal): GRN stock Dr Inventory/Cr GRNI; Bill Dr GRNI+Input GST+Price Variance / Cr Vendor+TDS; debit note, advance/payment allocation. Expense/asset at bill. No SES/RA, retention, RCM bill, blocked-bill, tolerances master.

## Gap table (summary)
| Document | Present | Gap | Priority |
|---|---|---|---|
| Vendor | code/name/GSTIN/PAN/state/TDS rate/terms/status | bank+maker-checker, MSME, reg type, recon a/c, blocked flags, lower-deduction cert | Must |
| Item | code/type/UoM/HSN/GST/GL | valuation, ITC 17(5), batch/serial, conversion, group | Must/Should |
| PR | header+lines, draft/approve | item link to PO, account assignment, budget, required-by, plant | Must |
| PO | vendor/lines/approve, prId header | pr_item_id, schedule, conditions, tolerances, retention/advance %, release strategy, versions, print | Must |
| GRN | poId, accepted qty, GRNI posting | po_item_id, challan/vehicle/e-way, rejected, batch, reversal doc | Must |
| SES/RA | none | entire (contractor/BOQ/measurement/retention) | Must (construction) |
| Bill | po/grn ref, 3-way qty block, GST split, TDS, variance | grn_item_id, duplicate check, IRN, RCM, blocked/tolerance, retention, place of supply | Must |
| Notes/return | debit note vs invoice | original item link, GST credit-note rules, return movement | Must |
| Payment | allocations, advance adjust | maker-checker-approver, blocked check, MSME, UTR duplicate, payment run | Must/Should |
| Flow/reports | ageing/GRNI local | document flow viewer, server reports tie GL, F-19 | Must |

## Broken flow risks
LocalStorage editable (F-01/F-29), Maker sees all, header-only PR link allows over-ordering, no duplicate invoice, no tolerance blocking, float-ish round2 in P2P lines, no period/numbering server guarantee, dashboard ≠ server books.

## Proposed data model + posting
Per spec §7/O: vendors, items, pr/po/grn/ses/bill/note/payment header+item, link columns pr_item_id/po_item_id/grn_item_id/ses_item_id/original_item_id/bill_id, qty tracking received/invoiced/open with FOR UPDATE, status machines §C, numbering per company/type/FY, app_user no UPDATE/DELETE posted.
Posting via central engine per §5/J examples (GRN/SES Dr Inventory/Expense/WIP Cr GR/IR; Bill Dr GR/IR+Input GST+variance Cr Vendor+TDS+Retention; RCM, return, advance, payment, retention release). Legacy import flagged unlinked, TB before=after.

## Decisions needed
Plants single/multi? Valuation method; tolerances defaults; approval limits; project dimension mandatory?; GR-based IV default; retention rules; RFQ phase1/2; non-PO allowed roles; payment run phase; budget hard/soft. Tax items VERIFY WITH CA.

STOP at P1 gate. No code, no push.
Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
