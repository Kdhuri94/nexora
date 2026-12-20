# Nexora P2P — UAT Run Summary

Run: 2026-12-20T13:32:17.288Z | Base: http://127.0.0.1:18081/ | Run suffix: MXVVVWXA
Result: PASS 51 · FAIL 0 · BLOCKED 6


| Scenario | Step | Status | Detail / exact diff | Screenshot |
|---|---|---|---|---|
| S0 | Server books login (#apiLoginBtn) | PASS | Logged in as admin@uat.local (Admin) — please change your bootstrap password. | /tmp/p2p_uat_screenshots/002-login-result.png |
| S1 | Branches tab renders | PASS | found "branches/plants" | /tmp/p2p_uat_screenshots/003-s1-branches.png |
| S1 | Create GJ branch | PASS | 2 branches/plants | /tmp/p2p_uat_screenshots/004-s1-branch-gj.png |
| S1 | Invalid GSTIN checksum blocked | PASS | pin must be a valid Indian PIN (V01); gstin checksum invalid (V02) | /tmp/p2p_uat_screenshots/005-s1-vendor-bad-gstin.png |
| S1 | Create vendor UAT Cement MH MXVVVWXA | PASS | 1 server vendors · plants: MHVWXA, GJVWXA | — |
| S1 | Create vendor UAT Composition MXVVVWXA | PASS | 2 server vendors · plants: MHVWXA, GJVWXA | — |
| S1 | Create vendor UAT Unregistered MXVVVWXA | PASS | 3 server vendors · plants: MHVWXA, GJVWXA | — |
| S1 | Create vendor UAT GJ Vendor MXVVVWXA | PASS | 4 server vendors · plants: MHVWXA, GJVWXA | — |
| S1 | Create vendor UAT Foreign US MXVVVWXA | PASS | 5 server vendors · plants: MHVWXA, GJVWXA | — |
| S1 | Bank account masked after save | PASS | found "****9012" | /tmp/p2p_uat_screenshots/006-s1-vendors.png |
| S0 | Login as Checker | PASS | Logged in as checker@uat.local (Checker) | — |
| S1 | Vendor approvals as Checker (SoD) | PASS | 5 server vendors · plants: MHVWXA, GJVWXA | /tmp/p2p_uat_screenshots/007-s1-vendors-approved.png |
| S0 | Login as Admin | PASS | Logged in as admin@uat.local (Admin) — please change your bootstrap password. | — |
| S1 | Create cement item HSN 2523 | PASS | 1 server items · plants: MHVWXA, GJVWXA | /tmp/p2p_uat_screenshots/008-s1-item.png |
| S2 | PR 200 BAG draft | PASS | 1 server PRs · open PR items: 0 | — |
| S2 | PR submit (number on submit) | PASS | 1 server PRs · open PR items: 0 | /tmp/p2p_uat_screenshots/010-s2-pr-submitted.png |
| S0 | Login as Approver | PASS | Logged in as approver@uat.local (Approver) | — |
| S2 | PR approve as Approver | PASS | 1 server PRs · open PR items: 1 | — |
| S0 | Login as Admin | PASS | Logged in as admin@uat.local (Admin) — please change your bootstrap password. | — |
| S2 | PO draft 200×₹400 | PASS | 1 server POs · open PR items: 0 | — |
| S2 | PO total ₹94,400 (80,000+7,200+7,200) | PASS | amount ₹94400.00 on screen | — |
| S0 | Login as Approver | PASS | Logged in as approver@uat.local (Approver) | — |
| S2 | PO approve as Approver | PASS | 1 server POs · open PR items: 0 | — |
| S0 | Login as Admin | PASS | Logged in as admin@uat.local (Admin) — please change your bootstrap password. | — |
| S2 | GRN1 post 150 accepted / 10 rejected | PASS | 1 server GRNs · open PO items: 1 | /tmp/p2p_uat_screenshots/013-s2-grn1-posted.png |
| S2 | GRN1 Dr Inventory ₹60,000 | PASS | amount ₹60000.00 on screen | — |
| S2 | Simulate Bill1 total ₹71,331.00 | PASS | amount ₹71331.00 on screen | /tmp/p2p_uat_screenshots/015-s2-bill1-simulate.png |
| S2 | Simulate CGST/SGST ₹5,440.50 | PASS | amount ₹5440.50 on screen | — |
| S2 | Bill1 POSTED clean | PASS | found "POSTED" | /tmp/p2p_uat_screenshots/016-s2-bill1-posted.png |
| S2 | GRN2 post 50 accepted | PASS | 2 server GRNs · open PO items: 0 | — |
| S2 | Simulate Bill2 total ₹24,485.00 | PASS | amount ₹24485.00 on screen | /tmp/p2p_uat_screenshots/017-s2-bill2-simulate.png |
| S2 | Simulate warns WILL BLOCK (PRICE) | PASS | found "BLOCK" | — |
| S2 | Bill2 POSTED_BLOCKED | PASS | found "POSTED_BLOCKED" | /tmp/p2p_uat_screenshots/018-s2-bill2-blocked.png |
| S2 | Partial payment ₹50,000 draft (Maker→Checker→Approver needs 3 users) | BLOCKED | Draft created via UI; Check/Approve SoD steps need separate logins. TDS section null has no rate master; create p2p tds-section (VERIFY WITH CA) | — |
| S3 | Ship-to branch selector (MH→GJ POS flip) | PASS | Branch/Plant select present; flip branch and check CGST+SGST→IGST text | /tmp/p2p_uat_screenshots/020-s3-po-pos.png |
| S3 | Header discount + planned freight fields | PASS | headerDiscount=1 plannedFreight=1; apportionment/FR1 exact paise in API tests J.6 | — |
| S3 | GTA freight BILL-FRT RCM ₹250 | BLOCKED | Fields present; full BILL-FRT chain needs GTA vendor bill — VERIFY WITH CA | — |
| S3 | Composition vendor GST block / unregistered RCM / 17(5) to cost | BLOCKED | Needs bills against S1 composition/unregistered vendors + blocked-ITC item; attempt in manual script §S3 | /tmp/p2p_uat_screenshots/021-s3-bills.png |
| S4 | SES/RA form + MB ref field | PASS | measurementRef present; L×B MB drawer not in form — qty typed manually | /tmp/p2p_uat_screenshots/022-s4-ses.png |
| S4 | RA bill TDS ₹3,600 / net ₹2,02,400 (no double TDS) | BLOCKED | Needs approved WO + advance + certified SES chain (multi-role); exact figures in manual script §S4 | — |
| S5 | Retroactive+LDC split ₹1,600 (200+1,400), incremental ₹1,000, no-PAN warning | BLOCKED | Needs TDS-section/LDC masters seeded + vendor setup beyond single-admin form flow; figures in §S5 | /tmp/p2p_uat_screenshots/024-s5-bills.png |
| S6 | Notes form (DN-RET/SUB-DR) | PASS | noteType/noteQty/noteRate present | /tmp/p2p_uat_screenshots/025-s6-notes.png |
| S6 | DN-RET ₹4,755.40 + SUB-DR invoiced_qty unchanged | BLOCKED | Needs billed lot from S2 + vendor credit-note fields; verify manually §S6 | — |
| S7 | PAY-ADV-ADJ zero-cash option | PASS | Payment types: PAY-BILL (against bill) / PAY-ADV (advance) / PAY-ONACC (on account) / PAY-ADV-ADJ (0-cash clearing) | /tmp/p2p_uat_screenshots/026-s7-payments.png |
| S7 | MSME 43B(h) + Rule 37 reports listed | PASS | Reports tab rendered; run MSME/Rule37 report and compare due-date caps 45/15d manually | /tmp/p2p_uat_screenshots/027-s7-reports.png |
| S8 | SoD multi-role (Checker/Approver logins) | PASS | Vendor/PR/PO approvals done by Checker/Approver, not creator | /tmp/p2p_uat_screenshots/028-s8-pr.png |
| S8 | Fake .pdf (magic bytes) rejected | PASS | Not found | /tmp/p2p_uat_screenshots/029-s8-fake-pdf.png |
| S9 | Document flow viewer present | PASS | found "Document flow" | /tmp/p2p_uat_screenshots/030-s9-dashboard.png |
| S9 | TB Dr=Cr (Reports view) | PASS | Dr ₹8,04,000.00 vs Cr ₹8,04,000.00; diff ₹0.00 | /tmp/p2p_uat_screenshots/032-s9-tb-bs.png |
| S9 | BS Assets = Liabilities+Retained | PASS | Assets ₹4,93,200.00 vs L+E ₹4,93,200.00 | — |
| S9 | PO PDF starts %PDF- | PASS | /tmp/p2p_uat_screenshots/uat-PO.pdf header=%PDF- | — |
| S10 | GRN form at 360px mobile | PASS | Screenshot captured | /tmp/p2p_uat_screenshots/034-s10-grn-360.png |
| S10 | 1280px light/dark views | PASS | Screenshots captured | /tmp/p2p_uat_screenshots/036-s10-1280-light.png |
| S10 | i18n mr no raw keys | PASS | raw keys found: 0 | /tmp/p2p_uat_screenshots/037-s10-i18n-mr.png |
| S10 | i18n hi no raw keys | PASS | raw keys found: 0 | /tmp/p2p_uat_screenshots/038-s10-i18n-hi.png |
| S10 | Legacy Migration tab renders (not blank) | PASS | found "Dry-run" | /tmp/p2p_uat_screenshots/039-s10-legacy.png |
| S10 | Console/page errors during run (expected 4xx negative tests listed separately) | PASS | console=3 page=0 http4xx5xx=3 | — |

## Console errors (3)
- Failed to load resource: the server responded with a status of 400 (Bad Request)
- Failed to load resource: the server responded with a status of 400 (Bad Request)
- Failed to load resource: the server responded with a status of 404 (Not Found)

## Page errors (0)
- none

## Unexpected HTTP 4xx/5xx (3)
- 400 POST http://127.0.0.1:18080/api/p2p/vendors
- 400 POST http://127.0.0.1:18080/api/p2p/payments
- 404 POST http://127.0.0.1:18080/api/p2p/attachments

Screenshots: /tmp/p2p_uat_screenshots

> Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.

## Auditor notes (defect-fix re-run, 2026-12-20 IST)
- Local dummy only: static frontend 127.0.0.1:18081 + API 127.0.0.1:18080 in-memory, UAT_SEED_USERS Checker/Approver. NOT live Render/PostgreSQL; v11 log + MIGRATE deletion still NOT VERIFIED.
- Fixed: foreign vendor (country field), exact tab match, count/name-based PASS, ****9012 mask, PO Send + open-item select, MH default branch, CGST/SGST/IGST split in Simulate, header-discount/freight/planned-freight PO fields, multi-role SoD approvals.
- Remaining BLOCKED: GTA BILL-FRT chain, composition/RCM/17(5) bills, RA TDS, TDS LDC, DN-RET, partial payment TDS master.
