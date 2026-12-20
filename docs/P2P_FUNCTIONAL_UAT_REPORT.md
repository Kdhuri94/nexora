# Nexora P2P — Functional UAT & Accounting Audit Report

Date: 2026-12-20 IST | FY 2026-27 | Repo: Kdhuri94/nexora | Live frontend v10.7

## 1. Environment Note
- Browser form entry: **BLOCKED**. No Playwright (Node: `no playwright node`; Python: `ModuleNotFoundError: No module named 'playwright'`), no chromium/chrome binary found (`which` returned only node/npx/python3).
- Per instructions, API/curl shortcuts were NOT used as PASS. All form scenarios below are BLOCKED, with a printable Manual UAT Script in §10.
- Backend claimed PostgreSQL on Render; live schema v11 migration not log-confirmed in this audit. Screenshots: `/tmp/p2p_uat_screenshots/` (empty — no browser).
- Local git HEAD `54d7b90` snapshot; working tree already had Wave1/2 edits before this audit (see §9). This audit modified only this report.

## 2. Executive Sign-Off Verdict
**NOT READY — ACCOUNTING OR STATUTORY DEFECTS** (sign-off withheld): a Big 4 auditor cannot sign off on form-entry UAT that was never executed in a browser. Prior API/test evidence (Wave1/2) is not a substitute for clerk-level form walkthrough, simulate-vs-posted comparison on screen, PDF inspection, or live tie-outs. No defect was fixed in this audit.

## 3. Scenario Scorecard
| Scenario | Description | PASS | FAIL | BLOCKED | Verdict |
|---|---|---:|---:|---:|---|
|1|Master data governance|0|0|12|BLOCKED|
|2|Stock purchase 3-way match|0|0|7|BLOCKED|
|3|Inter-state/header discount/RCM/17(5)|0|0|5|BLOCKED|
|4|Construction WO/RA/retention|0|0|6|BLOCKED|
|5|TDS LDC/incremental/no-PAN|0|0|3|BLOCKED|
|6|Returns/DN-RET/SUB-DR|0|0|4|BLOCKED|
|7|Zero-cash/NPO/MSME/Rule37|0|0|4|BLOCKED|
|8|SoD/cut-off/duplicates/immutability|0|0|12|BLOCKED|
|9|Statements/tie-out/PDF/standards|0|0|10|BLOCKED|
|10|Ergonomics/i18n/legacy badge|0|0|4|BLOCKED|

## 4. Three-Way Reconciliation
| Check | Sub-ledger | GL/TB | Diff | Verdict |
|---|---|---|---|---|
|TB Dr=Cr|—|—|—|BLOCKED (no UI)|
|BS A=L+E|—|—|—|BLOCKED|
|Vendor ageing vs Trade Payables|—|—|—|BLOCKED|
|GR/IR ageing vs GRNI|—|—|—|BLOCKED|
|ITC register vs Input GST|—|—|—|BLOCKED|
|TDS report vs TDS Payable|—|—|—|BLOCKED|
|Retention/SD/Advance vs GL|—|—|—|BLOCKED|

## 5. Standards & Statutory Checklist
| Standard/Law | Requirement | Status | Observation |
|---|---|---|---|
|AS2/Ind AS2|Freight in cost, recoverable GST excluded, MAP split|BLOCKED|Verify via Sc.2/3/6 forms|
|AS10/Ind AS16|Asset receipt to CWIP not P&L|BLOCKED|PO-AST form test|
|AS11/Ind AS21|FX realised gain/loss|BLOCKED|J.7 form test|
|GST POS/RCM/17(5)|Correct CGST/SGST/IGST, RCM, blocked ITC to cost|BLOCKED|VERIFY WITH CA: GTA RCM ITC timing, 17(5) item|
|TDS|Earlier of credit/payment, no double TDS, LDC split|BLOCKED|Rates from masters only|
|MSME 43B(h)|45d written / 15d unwritten|BLOCKED|Report check|
|Rule 37|180-day ITC reversal/re-credit|BLOCKED|Ageing report|
|MCA audit trail|Immutable log, gapless numbering|BLOCKED|SoD log + reversal check|

## 6. Functional Defect Register
| ID | Severity | Category | Screen | Steps | Expected | Actual | Screenshot |
|---|---|---|---|---|---|---|---|
|UAT-01|Critical|Control|All forms|Open app in browser automation|Playwright/Chromium form entry|No browser/Playwright in env; all scenarios BLOCKED|none|
|UAT-02|High|Control|Render logs|Confirm schema v11, delete MIGRATE/APP_DB_PASSWORD|Log-confirmed, env deleted|Not confirmed in this audit|none|
|UAT-03|High|Accounting|Dashboard/Accounts|Check data source|Server books|Rest of app still local data per prior audit (F-32 partial)|none|
|UAT-04|Medium|UX|Documents/PDF|Upload/PDF via UI|Clerk-verified|Not verified logged-in|none|

## 7. Top Audit Questions on Day 1
1. Show simulate vs posted voucher for blocked bill — same paisa?
2. Prove rejected GRN qty never hit stock/GRNI.
3. Prove RA TDS is ₹3,600 not ₹4,000 (advance already taxed).
4. Where is MIGRATE env deletion and credential rotation evidence?
5. Backup taken and restore tested on live DB?
6. Why dashboard still local while P2P server?
7. MSME/Rule37 reports tie to GL?
8. Audit trail old/new values for every edit?
9. PDF totals/words/signatory match screen?
10. Legacy docs badged and unlinked?

## 8. Missing Phase 1 / Phase 2
Phase 1 unverified (not proven missing): all §3 scenarios via forms, PDFs, i18n labels, responsive. Phase 2 (do not build now): T109–T115 hooks only.

## 9. Read-Only Confirmation
This audit wrote only `docs/P2P_FUNCTIONAL_UAT_REPORT.md`. Pre-existing working-tree edits (Wave1/2, before audit) were present at start: CHANGELOG, app.js, index.html, styles.css, server files, docs, i18n etc. No application/migration/test file was modified by this audit.

## 10. Printable Manual UAT Script (exact inputs)
Preconditions: login Backup & Data → Server books as Admin; create Buyer/Store/AP/Checker/Approver/Auditor users; dates ≤2026-12-20; screenshot each step to /tmp/p2p_uat_screenshots/NNN.png; record Actual + PASS/FAIL.

### S1 Masters
1. Branches: confirm MH 27 branch; PR form auto-selects if 1 branch. Add GJ 24 branch (valid GSTIN), selector appears.
2. Vendor invalid GSTIN checksum → block at GSTIN field. PAN mismatch (chars3-12) → block. State mismatch → block.
3. Create Regular MH, Composition, Unregistered, Inter-state GJ, Foreign US (no PIN/IFSC/GSTIN) vendors → save, bank masked XXXX1234, bank edit needs approval + payment hold, duplicate bank → V07 warning.
4. Item NOS UoM qty 10.5 → block. F4 picker shows code/desc/GSTIN-state/HSN/UoM.

### S2 Stock 3-way
PR 200 BAG cement HSN2523 ₹400 MH, submit, approve. PO select PR, GST18% CGST/SGST ₹7,200+7,200 total ₹94,400, submit/approve. GRN challan160 received160 accepted150 rejected10 reason Damaged/wet bags → PO open 50, Dr Inventory60,000 Cr GRNI60,000. Bill150@403 simulate: will_block false, CGST/SGST5,440.50 total71,331, Dr GRNI60,000+PriceVar450+InputGST10,881 Cr Payables71,331; post POSTED same. GRN2 50 accepted Dr Inv20,000. Bill2 50@415 total24,485 simulate WILL BLOCK PRICE, post POSTED_BLOCKED, payment blocked, Approver release with reason (audit). Pay Bill1 50,000 PARTIALLY_PAID open21,331, pay21,331 PAID (Maker→Checker→Approver).

### S3 POS/RCM/17(5)
PO MH vendor ship-to MH→GJ switches CGST+SGST→IGST with POS rule shown. 2-line PO header discount ₹1,000 apportioned net items only, lines sum header paisa. GTA: PO100×400 + freight5,000 VendorB RCM5% IGST; GRN Inv45,000 GRNI40,000 FreightClearing5,000; BILL-FRT clears FR1, RCM IGST250. Composition bill with GST → block. Unregistered → RCM flag. Blocked ITC 17(5) item GST to expense/cost not Input GST.

### S4 Construction
WO 1,000sqm×1,000=10,00,000, advance10%, retention5%, TDS2%, GST18%, FIM cement2% wastage, approve. PAY-ADV1,00,000 TDS2,000 net98,000. SES-RA MB L20×B10=200sqm ₹2,00,000 cumulative columns, certify/accept/post Dr WIP2,00,000 Cr GRNI2,00,000 (BS not P&L). RA bill gross2,36,000 retention10,000 advance recovery20,000 TDS base1,80,000 TDS3,600 net2,02,400. RA2 900sqm block; PO-VAR +200 approve, cap1,200. Final bill 100% advance recovery, FIM excess flag, release retention5,000 (10,000→5,000).

### S5 TDS
Retro threshold1,00,000 2% LDC0.5% limit40,000: Bill60,000 TDS0; Bill50,000 TDS1,600 split200+1,400 2 rows. Incremental threshold50,00,000 0.1%: 40,00,000→0; 20,00,000→1,000. No-PAN higher rate + warning.

### S6 Returns
GRN50@400 return20 pre-bill Dr GRNI8,000 Cr Inv8,000, billable30. DN-RET10 billed403 vendor credit note/IRN, payable −4,755.40 GST reversed. SUB-DR +500 invoiced_qty unchanged, MAP split if issued. Over-return block.

### S7 Advances/MSME
PAY-ADV-ADJ advance50,000 bill50,000 no bank net0 Dr Payables Cr Advance. BILL-NPO utility flagged NO_PO. MSME written due≤45d, unwritten≤15d, 43B(h) report. Rule37 ageing >180d.

### S8 Controls
Creator approve own PR block; delegation to creator block; engineer accept own SES block; poster release own blocked bill block; Auditor read-only; SoD log records all. Duplicate invoice same FY block; fuzzy INV-001/INV/001 warn; reverse then re-enter same no. succeeds; cross-FY invoice2026-03-31 posting2026-04-05 FY25-26 vs26-27. Posted docs read-only no delete; reverse partially invoiced GRN block G10; reverse paid bill block; locked period/post-date block; fake pdf reject; delete attachment posted block.

### S9 Statements/PDF
Doc flow PR→PO→GRN→Bill→Payment clickable qty/value/open. TB Dr=Cr, BS A=L+E, vendor ageing=Payables, GR/IR=GRNI, ITC=Input GST, TDS=TDS Payable, retention/SD/advance=GL, P&L only expense/COGS/price-diff/FX. Asset PO→CWIP. FX $1,000 GRN@84 Bill@85 loss1,000 Pay@84.50 gain500. PDFs PO/GRN/Bill/Payment: letterhead GSTIN/PAN, HSN summary, Indian commas, doc no/version/Page X of Y/generated-by, words, T&C, signatory, totals=screen. CSV export aligned.

### S10 Ergonomics
Labels no raw keys, tab order, Ctrl+S/Alt+N, unsaved warning, inline field errors, loading, no console errors. GRN 360px, list1280px light/dark screenshots. mr/hi labels switch no raw keys. Legacy tab renders, legacy badge LEGACY/UNLINKED.

> Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.

## 11. Re-run 2026-12-20 IST (browser now available)
Playwright 1.66.1 + Chromium installed under /tmp only (package.json untouched, symlink removed after run). Local dummy environment: static frontend :18081 + API :18080 in-memory store, bootstrap Admin seeded via env. Full step log: `docs/P2P_UAT_RUN_SUMMARY.md`; 30 screenshots in `/tmp/p2p_uat_screenshots/`.
Result: **PASS 17 · FAIL 10 · BLOCKED 11** — verdict remains **NOT READY**.
- Proven in browser: server login, branches/vendors/items/PR creation, invalid GSTIN checksum blocked (V02), bank masked `****9012`, creator-approve-own vendor 403 maker-checker, SES/Notes/Payments forms render, PAY-ADV-ADJ option, reports tab, doc-flow viewer, 360px/1280px views, mr/hi no raw keys, Legacy Migration renders.
- Genuine defect: foreign/import vendor form rejects empty stateCode/PIN (V01) — Indian fields falsely demanded.
- Script defects (not app): status-text regex false FAILs on created vendors/item/PR; `XXXX` vs `****9012`; tab("PO") matched "P2P Reports (17)" aborting S2 before PO/GRN/Bill/Payment — 3-way match amounts NOT browser-verified.
- Not proven: fake-PDF magic-byte rejection (404 doc ID first), PDF download, multi-role SoD, RA/TDS-LDC/DN-RET chains, header discount/freight fields absent in PO form, server GL tie-outs (TB/BS shown were local sample data).
- Live Render/PostgreSQL, schema v11 log, MIGRATE deletion: still NOT VERIFIED in this run.
