# Nexora Finance Phase 1 Audit Log

Date: 2026-12-19. Scope: `app.js` (4,022 lines), `index.html`, `README.md`. No app code/data changed; no push.

## Commands / evidence gathered
- File inventory and line counts read from workspace.
- Static read: app.js:1-220 (COA, roots, float `round2` line 102), 330-590 (sanitize/import, voucher expansion), 680-860 (edit/delete UI), 1600-1800 (voucher/ledger save, backup/restore), 1790-1970 (period lock, postJournal), 1970-2400 (P2P, BS, verifyBooks), 2400-2820 (FY/periods, reports, cash flow, BRS import), 2820-3240 (GST/TDS, assets, accruals, year-end).
- README read in full; limitations at README Finance/P2P/Important note sections.

## Execution restriction
A runtime execution-risk notice on the initial tool result prohibited running, loading, importing or testing the repository content. Therefore harness execution, independent recomputation from live state, 10,000-invoice simulation, concurrency and restore execution are marked NOT VERIFIED in the report, not PASS. This is an audit limitation, not evidence of correctness. Phase 2 must re-run those tests in an approved environment.

## Independent recomputation design (not executed)
Rebuild from raw voucher `lines` plus expanded legacy Receipt/Payment entries: sum Dr/Cr per voucher and whole state; opening signed balances; TB closing; BS by COA root; P&L by Direct/Indirect groups; diff vs `trialBalanceRows`, `balanceSheetAsOf`, `profitLossData`. Code paths inspected: app.js:490-531, 2287-2335, 2549-2614.

## D1 follow-up findings (2026-12-20, Kiran conditionally approved core GL reports)

| ID | Area | Finding | Evidence | Severity | Risk | Fix direction | Status |
|---|---|---|---|---|---|---|---|
| F-29 | P2P source documents | PR/PO/GRN/vendor invoice/debit note/payment documents live only in frontend localStorage; only their GL postings reach PostgreSQL. Source documents are browser-editable (F-01 pattern for documents), so P2P funnel/3-way-match/MSME reports cannot be server-verified; `p2p-summary` returns `available:false` | `app.js:101-102` P2P_COLLECTIONS; `app.js:532,551` localStorage load/save; `server/src/reports.js:522` p2pSummary not-available; no P2P tables in `server/db/schema.sql` | High | Source-document tampering; payables/GRNI sub-ledger cannot tie to documents (compounds F-19) | P2P document tables in PostgreSQL, server posting from documents, same immutability (posted = reversal-only) + audit hash chain; migrate localStorage documents with before/after tie-out | Open |
| F-30 | Project/cost-center dimension | `journal_lines` (and vouchers) have no project_id/cost-center column server-side, so project-wise P&L/WIP/retention cannot be reported from books; report project filter deliberately not implemented rather than misreport | `server/db/schema.sql:62-70` journal_lines columns; `server/db/schema.sql:48-60` vouchers columns; REPORT_RECONCILIATION.md limitations | High | Real-estate/construction project profitability, WIP and retention unreportable from GL; project dashboard impossible | project/cost-center masters + `project_id` on journal_lines (nullable for company-level, configurable mandatory by ledger/voucher type in posting engine), backfill policy for historical lines, project filter in reports | Open |
| F-31 | TDS statutory data | No TDS section/deductee/challan/deposit data server-side; only GL TDS Payable/Receivable movements. Section-wise deducted vs deposited and due-date status cannot be reported; `tds-summary` returns `sections:null` | `server/src/reports.js:511-521` tdsSummary; no TDS tables in `server/db/schema.sql`; relates to F-15 | High | Statutory dashboard/TDS compliance view impossible; deduction-to-deposit reconciliation absent | TDS tables server-side: section master (effective-dated), deductee, deduction lines linked to voucher, challan/deposit, 26Q data; VERIFY WITH CA | Open |

Not approved for dashboards until fixed: P2P (F-29), Project/Real-estate (F-30),
Statutory TDS section view (F-31). Executive/Controller/Approvals-Audit may
proceed on core GL reports. Books status remains not audit-ready
(F-08..F-12, F-19, F-29..F-31 open).
