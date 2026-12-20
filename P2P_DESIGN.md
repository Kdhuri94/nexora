# P2P Design — P2 (masters + config, multiple plants)

Decision: **multiple plants/branches, branch-level GSTIN + state code** (Kiran, 2026-12-20, master spec; supersedes single plant). `MAIN` remains the default legacy branch. Framework per-company
AS default, real estate/construction, projects yes. P3+ documents not built.

## Schema v4 (PostgreSQL, owner migration only)
`p2p_branches` (code/name/address/state+code/PIN/GSTIN/default storage/
is_default/active) + `branch_id` on vendors, items, numbering,
tolerances, approval rules. Migration backfills a default `MAIN` branch
per company and existing vendor/item rows; numbering unique per
company+branch+doc type+FY (VENDOR/ITEM company-wide, branch NULL).
Schema v3 tables:
`p2p_vendors`, `p2p_items`, `p2p_numbering`, `p2p_tolerances`,
`p2p_approval_rules`, `p2p_master_changes` — FK/NOT NULL/CHECK/UNIQUE,
money integer paise, percent numeric, soft delete only, `app_user`
SELECT/INSERT/UPDATE, no DELETE. Before migration the API stays up on
schema v2 and `/api/p2p/*` returns **503 with the MIGRATE step**; it never
falls back to localStorage.

**Live migration step (Kiran, Render):** nexora-api → Environment → set
`MIGRATE_DATABASE_URL` = nexora-db **Internal** URL (owner, unchanged) and
`APP_DB_PASSWORD` = same password as in `DATABASE_URL` (app_user) → Save
(deploys once, logs `Migration applied: schema_migrations v4`) → then
**delete `MIGRATE_DATABASE_URL` and `APP_DB_PASSWORD`**, Save again.
Until then live DB is NOT migrated and P2P endpoints return 503.

## API (`/api/p2p`, session cookie + CSRF, company IDOR 404)
- `GET/POST /branches`, `GET/PATCH /branches/:id` (write: Approver/Admin)
- `GET/POST /vendors` (`branchId` on create, `?branchId=` filter), `GET /vendors/:id`, `POST /vendors/:id/approve`,
  `PATCH /vendors/:id` (creates change request, never edits in place)
- `GET/POST /items`, `GET /items/:id`, `PATCH /items/:id` (change request)
- `GET /change-requests`, `POST /change-requests/:id/approve|reject`
- `GET /config`, `POST /config/seed-defaults`,
  `POST /config/numbering|tolerances|approval-rules`
- Idempotency-Key on vendor/item create; pagination page/pageSize≤200;
  write rate limit 120/min per session.

## Rules
Vendor create = `PendingApproval`; Checker/Approver/Admin approve, creator
cannot. Bank changes: Approver/Admin only. Bank account AES-256-GCM
encrypted (`P2P_BANK_ENCRYPTION_KEY` env preferred, else derived from
session secret), API/audit only ever show masked `****last4`.
GSTIN format+checksum+state+PAN match, unregistered ⇒ no GSTIN, MSME
Udyam, IFSC/PIN/PAN/email/mobile validation; duplicate PAN/GSTIN/bank
warnings (V07). Item: type/UoM conversion/HSN-SAC/GST rate+effective date/
ITC eligible-blocked 17(5)-partial/valuation/GL/batch-serial/reorder.
Numbering per company+branch+doc type+FY, gapless allocation, cannot move
backwards. Tolerances/approval limits are editable masters (seeded
defaults from spec §E, Kiran to confirm — see P2P_DECISIONS.md).

## Frontend
Purchase tabs **Server Branches / Server Vendors / Server Items / P2P Config** (v9.7).
Old local tabs remain until P8 migration/removal.

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
