# P2P State
- Completed: P1 gap analysis; P2 masters (schema v3, single plant);
  **P1–P2 update: multiple plants/branches (schema v4)** 2026-12-20.
- Locked: multiple branches w/ GSTIN+state, AS default per company,
  real estate/construction, projects yes, MAP default, 3-step payment
  approval, number on Submit. See docs/P2P_MASTER_PROMPT.md, P2P_DECISIONS.md.
- Migrations: v1 books, v2 framework, v3 P2P masters, **v4 p2p_branches +
  branch_id on vendors/items/numbering/tolerances/approval_rules**
  (idempotent, owner MIGRATE only; legacy MAIN auto-created per company,
  existing rows backfilled). app_user SELECT/INSERT/UPDATE, no DELETE.
- APIs: /api/p2p/branches CRUD (create/update Approver/Admin),
  vendors/items branchId + ?branchId filter, config branches+plants,
  numbering branch-scoped (VENDOR/ITEM company-wide).
- UI: Purchase → Server Branches / Server Vendors / Server Items /
  P2P Config (v9.7), branch select on vendor/item forms.
- Tests: P2P 33 passed 0 failed (see gate report). Known gaps: P3+
  documents, FIELD_SPEC.csv full, i18n, SECURITY DEFINER transitions,
  logged-in live flow NOT VERIFIED.
- Next: P3 PR/PO only after Kiran approval + live v4 migration confirm
  (logs `schema_migrations v4`), then delete MIGRATE env vars.
