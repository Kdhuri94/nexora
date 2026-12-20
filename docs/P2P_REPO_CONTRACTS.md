# P2P Repo Contracts — Wave 2 (2026-12-20)

Contracts every P2P change in this repo must keep. If code and this file
disagree, that is a defect: fix one of them in the same change, honestly.

## Layout
- `server/src/p2p.js` — P2–P6 domain rules (masters, PR/PO, GRN/SES, Bill,
  Notes/Payments). `server/src/p2p-reports.js` — 17 reports, worklists,
  dashboard, document flow. `server/src/p2p-wave2.js` — attachments,
  delegations, document PDFs, i18n bundle.
- `server/src/http.js` — only HTTP routing for `/api/p2p/*`;
  `server/src/persist.js` — `P2P_TABLES` store↔PostgreSQL field lists.
- `openapi/p2p.yaml` — generated contract for **all** `/api/p2p` routes
  parsed from `http.js` plus the Wave 2 routes (tagged
  `x-wave2-contract`). `docs/FIELD_SPEC.csv` — one row per persist field.
- `i18n/p2p/{en,mr,hi}.json` — flat P2P UI strings, 100% key parity.

## Invariants
1. **Server books only.** P2P documents live on the server/PostgreSQL,
   never localStorage. Legacy import is flagged unlinked, posts no GL.
2. **Money is integer paise.** No float money; percent/qty are numbers;
   pricing rounds half-up per line, header discount by largest remainder.
3. **GL only via central `postJournal`.** No direct journal writes in P2P
   code. Whole-DB Dr = Cr after every posting path.
4. **Company scope + IDOR 404.** Every row carries `companyId`; a document
   of another company is indistinguishable from missing (404).
5. **Auth:** session cookie; CSRF token on writes; RBAC roles incl.
   Buyer/Store/AP; SoD — creator/submitter/checker/poster/certifier never
   approves/releases own document, delegation included (below).
6. **Idempotency:** create paths store SHA-256 `requestHash`; same
   Idempotency-Key + same payload returns the original, different payload
   = 409 `P2P_IDEMPOTENCY_MISMATCH`.
7. **Optimistic locking:** `expectedVersion` or `If-Match` on transitions
   and master decisions; stale = 409 `P2P_CONFLICT_VERSION`.
8. **DB privileges (schema v10, Wave 1):** `app_user` SELECT/INSERT only on
   P2P tables; writes via SECURITY DEFINER `p2p_sync_row` with
   transaction-local user/company checks; guard triggers forbid DELETE
   and posted-document mutation. Owner migration only; after logs show
   the new `schema_migrations` version, delete `MIGRATE_DATABASE_URL` +
   `APP_DB_PASSWORD` from Render. Secrets never in chat/screenshots.
9. **Numbering** gapless per company+branch+doc type+FY on first Submit.
10. **Statutory values are editable masters** (TDS sections, tolerances,
    approval rules) — never hard-coded rates. VERIFY WITH CA.

## Wave 2 contracts
### Attachments — `POST/GET /api/p2p/attachments`, `GET /{id}`, `GET /{id}/download`, `DELETE /{id}`
- JSON upload: `companyId, docType, docId, filename, contentBase64`
  (+ optional `mimeType`, `idempotencyKey`). docType ∈
  PR|PO|GRN|SES|BILL|NOTE|PAYMENT|VENDOR|ITEM; document must exist in the
  caller's company (404 otherwise).
- Decoded size ≤ 10 MB (413). Magic bytes must be PDF/PNG/JPEG/XLSX and
  match declared `mimeType`; XLSX uncompressed > 50 MB rejected
  (zip-bomb guard). Filename sanitised to a safe basename (no traversal).
- Stored: `sha256`, `sizeBytes`, detected `mimeType`, opaque `storageKey`,
  `contentBase64` (storage-only; **never** in metadata/list responses —
  those carry `downloadUrl` instead). Download sends sanitised
  `Content-Disposition` + `X-Content-Type-Options: nosniff`.
- Delete is soft (`isDeleted`, version+1, audit row); attachment on a
  posted/approved document cannot be deleted (409). No hard delete.

### Delegations — `GET/POST /api/p2p/delegations`, `POST /{id}/revoke`
- Only Checker/Approver/Admin delegate; delegator = caller, never self;
  delegate active with company access. `validFrom` defaults today,
  `validTo` required and ≥ `validFrom`; `docTypes`/`actions` default
  `["ALL"]`; `reason` optional.
- A delegation covers an approval only while ACTIVE and in-date, for the
  docType/action, while the delegator still holds approval authority.
  **SoD is not delegable:** delegator and delegate must both differ from
  creator/submitter/checker/poster/certifier. Every use is audit-logged
  (`p2p.delegation.used`).
- Revoke: delegator or Admin only; status `REVOKED` + `revokedBy/At`.

### Document PDF — `GET /api/p2p/documents/{type}/{id}/pdf`
- Types PO|GRN|BILL|PAYMENT. Server-generated from server data only
  (company, vendor, lines, GST/TDS/retention totals converted from paise,
  status/number, audit disclaimer). `companyId` query required;
  cross-company 404; generation audit-logged. No client-supplied totals.

### Bank reveal — `POST /api/p2p/vendors/{id}/bank-reveal`
- Approver/Admin only; `reason` required; every reveal audit-logged with
  masked account + reason (never the full number in logs). All other
  vendor APIs return masked `****last4` only; ciphertext and blind index
  never leave the server.

### i18n — `GET /api/p2p/i18n/{lang}`
- `lang` ∈ en|mr|hi; response `{lang, messages}` from
  `i18n/p2p/{lang}.json`. All three bundles have identical key sets
  (≥60 P2P UI keys incl. attachments/delegations/pdf/language); Marathi
  and Hindi are real Devanagari translations, not copies of English.
  Placeholders (e.g. `{count}`, `{size}`) match across languages.

## Phase-2 boundary
T109–T115 (RFQ, quality inspection lot, vendor evaluation, escalation,
landed-cost import, payment-run bank file, email PDF) remain Phase-2
schema hooks only: **no UI, no routes, no half-built features** for them
in Wave 2.

## Change rules
- New/changed route ⇒ update `openapi/p2p.yaml` in the same change.
- New/changed persist field ⇒ regenerate `docs/FIELD_SPEC.csv` and
  `FIELD_COVERAGE.md` (+ `docs/` copy); missing must stay 0.
- New UI string ⇒ add the key to en, mr **and** hi (parity check).
- Test reports list failing tests explicitly; never "all passed" unless
  zero failed; repo code is not a live fix until verified live.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
