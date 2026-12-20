# Field Coverage — P2P Wave 2 (2026-12-20)

Source of truth: `docs/FIELD_SPEC.csv`, generated from the actual
`P2P_TABLES` field lists in `server/src/persist.js` (including the Wave 2
`p2pAttachments` / `p2pDelegations` tables). Every persist field has one
CSV row with entity, field, type, required, source and validation.
**Missing fields for listed entities: 0.**

Totals: 32 entities, 858 persist fields, 858 FIELD_SPEC rows.

| Entity (store key) | PostgreSQL table | Fields in persist.js | Rows in FIELD_SPEC.csv | Missing |
|---|---|---:|---:|---:|
| p2pBranches | p2p_branches | 22 | 22 | 0 |
| p2pVendors | p2p_vendors | 67 | 67 | 0 |
| p2pItems | p2p_items | 42 | 42 | 0 |
| p2pNumbering | p2p_numbering | 14 | 14 | 0 |
| p2pTolerances | p2p_tolerances | 16 | 16 | 0 |
| p2pApprovalRules | p2p_approval_rules | 14 | 14 | 0 |
| p2pMasterChanges | p2p_master_changes | 13 | 13 | 0 |
| p2pBudgets | p2p_budgets | 14 | 14 | 0 |
| p2pPrs | pr_header | 25 | 25 | 0 |
| p2pPrItems | pr_item | 27 | 27 | 0 |
| p2pPos | po_header | 40 | 40 | 0 |
| p2pPoItems | po_item | 45 | 45 | 0 |
| p2pPoVersions | po_versions | 11 | 11 | 0 |
| p2pGrns | grn_header | 31 | 31 | 0 |
| p2pGrnItems | grn_item | 29 | 29 | 0 |
| p2pSes | ses_header | 32 | 32 | 0 |
| p2pSesItems | ses_item | 26 | 26 | 0 |
| p2pSesMeasurements | ses_measurements | 18 | 18 | 0 |
| p2pInventory | inventory_stock_summary | 15 | 15 | 0 |
| p2pInventoryLedger | inventory_ledger | 19 | 19 | 0 |
| p2pTdsSections | p2p_tds_sections | 17 | 17 | 0 |
| p2pBills | bill_header | 71 | 71 | 0 |
| p2pBillItems | bill_item | 43 | 43 | 0 |
| p2pBillTdsBreakup | bill_tds_breakup | 14 | 14 | 0 |
| p2pRetentionLedger | retention_ledger | 15 | 15 | 0 |
| p2pNotes | note_header | 42 | 42 | 0 |
| p2pNoteItems | note_item | 27 | 27 | 0 |
| p2pPayments | payment_header | 43 | 43 | 0 |
| p2pPaymentAllocs | payment_alloc | 10 | 10 | 0 |
| p2pMigrationBatches | p2p_migration_batches | 21 | 21 | 0 |
| p2pAttachments | p2p_attachments | 17 | 17 | 0 |
| p2pDelegations | p2p_delegations | 18 | 18 | 0 |

## Notes (honest scope)
- Coverage here means field-spec coverage: no persist field is missing
  from FIELD_SPEC.csv. It does not by itself prove a form control exists
  for every secondary/rare field; those remain API-editable and validated
  in `server/src/p2p.js` / `server/src/p2p-wave2.js`, master edits via
  change requests.
- Wave 2 fields: `p2pAttachments` (docType/docId/filename/mimeType/
  sizeBytes/sha256/storageKey/contentBase64/uploadedBy + audit/version)
  and `p2pDelegations` (delegatorId/delegateId/docTypes/actions/
  validFrom/validTo/reason/status/revokedBy/revokedAt + audit/version)
  are included above with 0 missing.
- `contentBase64` and `bankAccountEncrypted` are storage-only fields:
  never returned by metadata/list APIs (masked bank ****last4 only;
  full bank only via audited bank-reveal).
- Money fields are integer paise; percent/qty are numbers; see the
  validation column per field. Statutory rates live in editable masters
  (TDS sections, tolerances) — VERIFY WITH CA.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
