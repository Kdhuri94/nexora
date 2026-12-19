# Nexora Finance Module — Phase 1 Audit Report

## 1. Executive summary

**Opinion: NOT READY for go-live as books of account. Ready only as a front-end demo / learning prototype.**

Nexora has a coherent double-entry design on paper: `postJournal` validates balanced lines, period lock and active ledgers before mutating state (app.js:1863-1896), P2P postings flow into one voucher engine, and TB/P&L/BS/Cash Flow read the same entries (app.js:2549-2658). However, the trust boundary is the browser: all books live in editable `localStorage` (app.js:388-448), there is no login/server/API/database, regular vouchers can be edited and hard-deleted (app.js:719-733, 1664-1710), money is JavaScript float rounded to 2dp (app.js:102), control accounts can be posted manually, and GST/TDS/standards coverage is summary-level. Any user with browser access can rewrite history without detection. That alone fails Companies Act audit-trail, internal-control and statutory-book expectations.

Execution limitation: a runtime execution-risk notice prohibited running/importing/testing the repository content in this session, so dynamic tests are **NOT VERIFIED**, never PASS. Static evidence is cited by file:line. See `AUDIT_LOG.md`.

Severity counts: **Critical 6, High 12, Medium 7, Low 3. Total 28 findings.**

## 2. Findings register

| ID | Area | Finding | Evidence | Severity | Standard / law | TB/BS/P&L impact | Proposed fix | Status |
|---|---|---|---|---|---|---|---|---|
| F-01 | Security/books | Books in editable localStorage; no auth, server, DB constraints; anyone can alter/delete JSON | app.js:388-448; README Important note | Critical | Companies (Accounts) Rules r.3(1) edit log; IT controls | All reports can be silently wrong | Backend DB, auth, append-only journals, server validation | Open |
| F-02 | Vouchers | Regular vouchers editable + hard-deletable; no reversal link/audit entry on edit/delete | app.js:719-733; save replaces voucher app.js:1698-1706 | Critical | Ind AS 8/AS 5; audit trail | History/P&L/BS restated invisibly | Immutable posted vouchers; reversal only; soft delete | Open |
| F-03 | Money | JS float + round2 everywhere; no decimal type, no rounding-difference account | app.js:102, 484-498, 1966, 2046 | Critical | Accounting accuracy; GST rounding | Paisa drift; line vs header mismatch | Integer paise / decimal; explicit rounding policy/account | Open |
| F-04 | Controls | No maker-checker/segregation; roles display only; audit `by:"Admin"` hard-coded, trail editable in same storage | app.js:1844-1846; README Finance limitations | Critical | Internal financial controls; r.3(1) | Fraud/error undetected | Server RBAC, SoD, tamper-evident audit log | Open |
| F-05 | Import/sanitize | Restore silently drops vouchers/lines with unknown ledgers, coerces dates/types; unbalanced imported lines not rejected | app.js:333-386, 1768-1780 | Critical | Data integrity | TB can break after restore without warning | Strict schema validation; reject unbalanced/orphan import atomically | Open |
| F-06 | Control accounts | Manual journal can post to Trade Payables/GRNI/GST/TDS/Inventory; sub-ledger vs control will diverge | Voucher form any ledger app.js:1664-1710; no control flag in COA app.js:40-72 | Critical | Control-account integrity | BS ≠ vendor/GST/TDS subledgers | Block manual posting to control ledgers | Open |
| F-07 | COA/presentation | No Schedule III mapping, current/non-current, MSME dues, notes; Loans under Current Liabilities; group root fallback Assets | app.js:25-72, 2406-2416 | High | Schedule III; Ind AS 1/AS 1 | Misclassified BS/P&L | Schedule III mapping + classification attributes | Open |
| F-08 | Masters | Ledger group/opening editable after transactions; duplicate names blocked in UI only; group hierarchy cycle not checked on import | app.js:1713-1740; sanitize app.js:336-345 | High | Master-data control | Comparative/report restatement | Lock nature/group/opening after use; DB uniques/FK | Open |
| F-09 | Opening | Opening balances are editable fields, not system voucher; unbalanced opening only flagged, go-live not blocked | app.js:2475-2483; README accounting note | High | Opening-balance control | TB/BS difference from day one | Opening voucher + balanced go-live gate | Open |
| F-10 | Numbering/idempotency | Numbering max+1 in browser; no FY series, concurrency, idempotency key; REV- numbers can duplicate; P2P doc number reused as voucher number | app.js:1847-1853, 1887-1893, 2227 | High | GST invoice numbering; controls | Duplicate/gap vouchers | Server sequences per company/FY/series; idempotency | Open |
| F-11 | Periods | Future/backdated posting allowed if period open; periods auto-created only current FY; checkPeriodLock without company in P2P can match another company's period | app.js:1849-1861, 1986, 2038; FY app.js:2458-2473 | High | Period controls | Wrong-period P&L/GST/TDS | Company-scoped period validation; date rules | Open |
| F-12 | Year-end | Closing uses FY movement only; opening snapshot not applied as next-FY opening; filtered BS excludes global openings; reopen/reclose path unsafe | app.js:3105-3155; TB app.js:2554-2560; README limitation | High | Ind AS 1; carry-forward | Next-FY TB/BS wrong; double-count risk | Real opening balances per company/FY; controlled reopen | Open |
| F-13 | GST | No RCM, SEZ/export, ISD, composition, 17(5) blocked ITC, Rules 42/43, 180-day reversal, GSTR-2B match, time/place of supply beyond state compare | gstSplit app.js:2020-2027; README P2P limitations | High | CGST Act ss.9,12,13,16,17(5),34 | Wrong ITC/liability | GST rule engine + effective-dated masters | Open |
| F-14 | GST set-off | Component-wise only; no statutory cross-utilisation order, cash/credit ledger, interest/late fee; legacy GST Payable challan only | app.js:2880-2907, 2953-2978 | High | CGST s.49/49A/49B, Rule 88A | Wrong net payable | Statutory set-off order + electronic ledgers | Open |
| F-15 | TDS/TCS | Vendor rate applied always; no threshold, PAN-missing higher rate, lower certificate, credit-vs-payment timing, due-date interest, 24Q/27Q; TCS ledger only | app.js:2048, 2919-2952 | High | Income-tax ss.194/195/206AA/206C | Wrong deduction/payable | Effective-dated TDS engine | Open |
| F-16 | Inventory/real estate | No consumption/COGS, FIFO/WA, NRV, WIP/POC revenue, retention, RERA 70% account, contract asset/liability | README P2P limitations; GRN app.js:1999-2018 | High | Ind AS 2/115; ICAI GN; RERA | Inventory/P&L/revenue misstated | Inventory valuation + project revenue module | Open |
| F-17 | Fixed assets | Register doesn't post purchase; no disposal gain/loss, component, available-for-use, Schedule II lives; depreciation run can repeat same period | app.js:2980-3052; README limitation | High | Ind AS 16/AS 10; Schedule II | NBV/P&L wrong; double depreciation | Asset lifecycle + period-unique depreciation | Open |
| F-18 | BRS | Statement balance excludes opening; duplicate import allowed; manual match any voucher/amount; CSV parser naive commas/quotes | app.js:2755-2850 | High | Bank control | False BRS difference | Opening balance, dedupe hash, constrained matching, proper CSV | Open |
| F-19 | Subledgers | Vendor advance/outstanding derived from docs, but manual journals/openings break tie-out; debit note cap logic flawed (`&& outstanding<=0`); customer/retention subledger absent | app.js:2109-2114, 2133-2140 | High | Reconciliation | Payables/advances ≠ BS | Control reconciliation report + caps | Open |
| F-20 | Reports | P&L only Direct/Indirect groups; custom COA subgroups may fall out; BS retained from movements incl. closing entries can double count after year-end; comparative BS excludes openings | app.js:2590-2614, 2287-2320 | Medium | Ind AS 1/AS 1 | P&L/BS presentation errors | Root-based P&L; retained-earnings model | Open |
| F-21 | Cash flow | Simplified classification by name/group; loans/interest/tax/capex creditors misclassified; ties arithmetically by construction | app.js:2615-2658 | Medium | Ind AS 7/AS 3 | Operating/investing/financing wrong | Cash-flow mapping per ledger/voucher | Open |
| F-22 | Accruals | All provisions credit Salary Payable; prepaid reversal debits bank again instead of expense recognition pattern; no amortisation schedule | app.js:3055-3103 | Medium | Accrual principle; Ind AS 37 | Expense/liability timing wrong | Configurable accrual templates/schedules | Open |
| F-23 | Standards gaps | No deferred tax, leases, borrowing-cost capitalisation, FX, related-party tagging, provisions disclosure, prior-period error workflow | No collections in app.js:20-23; README limitations | Medium | Ind AS 12/16/21/23/24/37/116 | Disclosure/measurement gaps | Policy modules or justified N/A | Open |
| F-24 | Audit trail | Trail only for P2P/finance actions; voucher/ledger/master edit-delete, login, restore, reset not logged with old/new values | audit app.js:1844-1846; delete paths app.js:727-733 | Medium | r.3(1) edit log | Incomplete accountability | Log every mutation old/new | Open |
| F-25 | XSS/security hygiene | Rendering mostly textContent (good), but backup/restore and CSV fields need escaping tests; demo passwords published; hashes unsalted SHA-256 | el app.js:558-563; README sample logins | Medium | OWASP | Stored XSS/session risk if backend added | Escape tests; remove demo creds; proper auth hashing | Open |
| F-26 | Performance | All data in memory/localStorage; report recomputation O(n) per render; 1 lakh vouchers untested | load/save app.js:425-448 | Medium | Reliability | Quota loss/slowness | DB + indexed queries/pagination | Open |
| F-27 | Dates/timezone | todayISO uses UTC; due dates via toISOString can shift in IST; no timestamp vs posting date | app.js:104, 2078-2080 | Low | FY boundary control | One-day posting/due errors | IST date handling | Open |
| F-28 | Hygiene | Header comment still v3.1; verifyBooks only checks multi-line journals, not legacy/opening/subledgers | app.js:2-9, 2322-2335 | Low | Maintainability | False assurance | Expand verify script | Open |

## 3. Test results (mandatory L1-L20, adapted)

Dynamic execution was prohibited in this session (see log), so executed tests: **0 PASS / 0 FAIL / 20 NOT VERIFIED**. Static inspection predicts several failures (F-01..F-19), but predictions are not marked FAIL without execution evidence, except design-absence items which are findings above.

| Test | Method | Expected | Actual | Result |
|---|---|---|---|---|
| L1 whole-DB Dr=Cr | Harness recompute | Equal | Not executed | NOT VERIFIED |
| L2 TB/P&L/BS independent recompute | Raw lines diff | Zero diff | Not executed; code paths app.js:2549-2614 | NOT VERIFIED |
| L3 A=L+E 10 dates | Harness | Holds | Not executed | NOT VERIFIED |
| L4 control vs subledger | Harness | Match | Design allows divergence F-06/F-19 | NOT VERIFIED |
| L5 forced failure rollback | Fault injection | Rollback | postJournal validates pre-mutation app.js:1863-1896; P2P mutates after post | NOT VERIFIED |
| L6 locked-period backdate | UI/API | Blocked | UI check app.js:1689-1692; no API | NOT VERIFIED |
| L7 20 concurrent numbering | Concurrency | Unique | No server/sequence F-10 | NOT VERIFIED |
| L8 maker approves own | Role test | Blocked | No login/SoD F-04 | NOT VERIFIED |
| L9 year-end twice | Harness | No double close | Status guard app.js:3110-3111 | NOT VERIFIED |
| L10 edit/delete posted | UI/API/DB | Blocked | Regular vouchers editable/deletable F-02 | NOT VERIFIED |
| L11 10k invoice rounding | Simulation | Lines=header | Float/round2 F-03 | NOT VERIFIED |
| L12 GST cases | Scenarios | Correct | RCM/SEZ absent F-13 | NOT VERIFIED |
| L13 TDS cases | Scenarios | Correct | Threshold/PAN absent F-15 | NOT VERIFIED |
| L14 depreciation | SLM/WDV/disposal | Correct | Disposal/Sch II absent F-17 | NOT VERIFIED |
| L15 accrual reversal | Boundary | Reverses | Code app.js:3080-3103 | NOT VERIFIED |
| L16 FX | N/A multi-currency NO | N/A | INR only README | N/A |
| L17 retention | Construction | Tracked | Absent F-16 | NOT VERIFIED |
| L18 BRS duplicates/missing/reversed | Import | Correct | Weaknesses F-18 | NOT VERIFIED |
| L19 idempotent retry | API retry | One voucher | No API/idempotency F-10 | NOT VERIFIED |
| L20 backup restore TB | Restore | Same TB | Sanitize lossy F-05 | NOT VERIFIED |

## 4. Checklist coverage A-L

Legend: P=PASS (static evidence only where noted), F=FAIL by design absence, NV=NOT VERIFIED (execution prohibited), N/A.

- A1 NV, A2 F (import can carry both/zero lines app.js:376-377; postJournal guards new journals), A3 F, A4 F, A5 NV, A6 NV, A7 NV, A8 F, A9 F, A10 NV, A11 NV.
- B1 P (roots/groups app.js:25-72, static), B2 F, B3 F, B4 NV, B5 F, B6 F, B7 NV (contra nets app.js:2306-2312 static).
- C1 F (voucher form writes state directly app.js:1698-1706, bypassing postJournal), C2 NV, C3 NV, C4 F, C5 F, C6 NV, C7 F, C8 NV (allocation caps app.js:2157-2172 static), C9 F (narration/attachment not mandatory).
- D1 NV, D2 F, D3 F, D4 NV, D5 F, D6 F.
- E1 F, E2 F, E3 F, E4 F, E5 F, E6 F, E7 F, E8 F, E9 N/A (INR only), E10 F, E11 F/N/A unconfirmed, E12 F, E13 NV, E14 F, E15 NV, E16 F.
- F1 F, F2 F, F3 F, F4 F, F5 F, F6 NV, F7 F, F8 NV, F9 F (rates on items/vendors, not effective-dated law masters).
- G1 F, G2 F, G3 F, G4 NV, G5 F, G6 F, G7 F, G8 F.
- H1 NV, H2 NV, H3 NV, H4 NV, H5 F, H6 F.
- I1 F, I2 F, I3 F, I4 F, I5 NV, I6 F, I7 NV, I8 F.
- J1 F, J2 F, J3 F, J4 NV, J5 F.
- K N/A (multi-currency disabled).
- L1-L15 NV, L16 N/A, L17 NV, L18 NV, L19 NV, L20 NV.

## 5. Independent reconciliation statement

Not executed due to execution restriction. App figures therefore **not agreed** to independent recomputation. Prior build claims in conversation (TB ₹6,57,000; BS ₹4,21,200; 51/51 + 35/35 tests) were not re-performed and are not relied upon. Phase 2 must produce `RECONCILIATION_STATEMENT.md` from raw lines.

## 6. Prioritised remediation plan

1. **P0 trust boundary:** backend + DB (decimal/paise, FK/CHECK/unique), auth/RBAC/SoD, append-only immutable journals, tamper-evident audit trail, strict import validation. (F-01..F-06)
2. **P1 accounting core:** control-account blocking, opening voucher/go-live gate, company/FY sequences + idempotency, period/date rules, real carry-forward, subledger reconciliations. (F-08..F-12, F-19)
3. **P1 statutory:** GST rule engine (RCM/17(5)/set-off order/2B), TDS engine (threshold/PAN/timing), effective-dated rate masters, VERIFY WITH CA. (F-13..F-15)
4. **P2 standards/industry:** Schedule III, inventory valuation/COGS, real-estate revenue/retention/RERA, fixed-asset lifecycle/Schedule II, accrual templates. (F-07, F-16..F-18, F-22)
5. **P2 reports/controls:** root-based P&L/BS retained model, cash-flow mapping, BRS hardening, performance, IST dates, expanded verify script. (F-20, F-21, F-24..F-28)
6. Re-run full Phase 1 with executed evidence before any go-live claim.

Needs manual verification: live GST portal/GSTR-2B, bank statement formats, CA confirmation of framework (Ind AS vs AS), Schedule II lives, current TDS thresholds/rates, RERA applicability.

This is a technical audit aid. Statutory sign-off requires a practising Chartered Accountant.
