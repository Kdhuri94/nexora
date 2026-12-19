# Nexora Finance — Re-audit after Round 1 (F-03, F-06, F-05, F-02)

**Opinion: still NOT READY for go-live as books of account** (front-end demo /
learning prototype). Round 1 fixed the four approved findings in the front-end;
the trust-boundary finding F-01 (editable localStorage, no server/auth/DB) and
23 other findings remain open by instruction.

## Fixed / Still open / New

### Fixed (4)
| ID | Finding | Evidence |
|---|---|---|
| F-03 | Float money, no rounding policy | Integer paise everywhere (`moneyUnit:"paise"`, state v6), round-half-up per line, Rounding Difference ledger; harness 10,000 GST invoices drift=0; sample TB 65,700,000p Dr=Cr, BS 42,120,000p both sides. |
| F-06 | Manual posting to control accounts | `isControlLedger` + `validateManualVoucher` + `postJournal(manual)` block; module posting allowed; harness tests pass. |
| F-05 | Lossy silent restore | `validateImport` all-or-nothing; unbalanced/orphan/zero/negative/both-sided/duplicate rejected with error report; good backup accepted. |
| F-02 | Editable/hard-deletable posted vouchers | Edit/Delete removed; linked `REV-` gapless reversal, original retained as Reversed; double/reversal-of-reversal blocked; masters soft-delete only. |

### Still open (24, untouched per Round 1 scope)
F-01 (Critical, localStorage/no auth), F-04 (Critical, maker-checker/SoD),
F-07–F-28 (12 High incl. Schedule III, opening gate, numbering/idempotency,
period rules, year-end carry-forward, GST RCM/17(5), GST set-off order,
TDS threshold/PAN, inventory/real-estate revenue, fixed-asset lifecycle, BRS,
sub-ledger tie-out; 7 Medium; 3 Low). See `AUDIT_REPORT_PHASE1.md` register —
statuses unchanged except the four above.

### New
None identified in Round 1 scope. Note: REV series and paise migration are new
mechanisms; both are covered by harness tests. Residual risk: a user can still
edit localStorage JSON directly (F-01), so immutability/control blocks are
application-level, not tamper-proof.

## Test results
`node /tmp/round1-test.js .` — 32 passed, 0 failed. `node --check app.js` pass.
`git diff --check` pass. Checklist items directly affected: A2/A3/A4/A8 (partial),
B3, C5/C6, I4, J5, L10/L11/L20 now have executed evidence for the fixed scope;
all other A–L items retain Phase 1 status.

This is a technical audit aid. Statutory sign-off requires a practising Chartered Accountant.
