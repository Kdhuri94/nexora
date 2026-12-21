-- Nexora server schema (PostgreSQL 14+). Money = integer paise (bigint).
-- F-01/F-04/F-24/F-25 Round 2. Apply: psql "$DATABASE_URL" -f server/db/schema.sql
BEGIN;
-- Migration bookkeeping: applied by MIGRATE_DATABASE_URL (owner) only.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES (1),(2),(3),(4) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti text PRIMARY KEY, revoked_at timestamptz NOT NULL DEFAULT now());
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, name text NOT NULL,
  gstin text, pan text, state text,
  framework text NOT NULL DEFAULT 'AS' CHECK (framework IN ('AS','Ind AS')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Idempotent upgrade for pre-v2 databases (owner migration only).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS framework text NOT NULL DEFAULT 'AS';
DO $$ BEGIN
  ALTER TABLE companies ADD CONSTRAINT companies_framework_check
    CHECK (framework IN ('AS','Ind AS'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE, name text NOT NULL,
  password_hash text NOT NULL,           -- scrypt (swap argon2id/bcrypt in prod)
  role text NOT NULL CHECK (role IN ('Maker','Checker','Approver','Auditor','Admin')),
  company_ids uuid[] NOT NULL DEFAULT '{}',
  failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz,
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ledgers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL, group_name text NOT NULL,
  root text NOT NULL CHECK (root IN ('Assets','Liabilities','Equity','Income','Expenses')),
  is_control boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  opening_balance_paise bigint NOT NULL DEFAULT 0 CHECK (opening_balance_paise >= 0),
  opening_type text NOT NULL DEFAULT 'Dr' CHECK (opening_type IN ('Dr','Cr')),
  UNIQUE (company_id, name)
);
CREATE TABLE IF NOT EXISTS accounting_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  fy text NOT NULL,                      -- e.g. '2026-27' (Apr-Mar)
  period_start date NOT NULL, period_end date NOT NULL,
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Closed','Locked')),
  UNIQUE (company_id, fy, period_start), CHECK (period_end >= period_start)
);
CREATE TABLE IF NOT EXISTS vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  series text NOT NULL, number int NOT NULL CHECK (number > 0),
  fy text NOT NULL, voucher_date date NOT NULL, type text NOT NULL,
  narration text NOT NULL DEFAULT '', source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Posted','Reversed')),
  created_by uuid REFERENCES users(id), approved_by uuid REFERENCES users(id),
  reversal_of uuid REFERENCES vouchers(id), reversed_by uuid REFERENCES vouchers(id),
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(), posted_at timestamptz,
  UNIQUE (company_id, series, number, fy),
  UNIQUE (company_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES vouchers(id),
  ledger_id uuid NOT NULL REFERENCES ledgers(id),
  debit_paise bigint NOT NULL DEFAULT 0, credit_paise bigint NOT NULL DEFAULT 0,
  CHECK (debit_paise >= 0), CHECK (credit_paise >= 0),
  CHECK (NOT (debit_paise > 0 AND credit_paise > 0)),
  CHECK (NOT (debit_paise = 0 AND credit_paise = 0))
);
CREATE INDEX IF NOT EXISTS idx_lines_voucher ON journal_lines(voucher_id);
CREATE INDEX IF NOT EXISTS idx_lines_ledger ON journal_lines(ledger_id);
CREATE INDEX IF NOT EXISTS idx_vouchers_company_date ON vouchers(company_id, voucher_date);

CREATE TABLE IF NOT EXISTS master_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  entity text NOT NULL CHECK (entity IN ('vendor','bank')),
  entity_id text NOT NULL, changes jsonb NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected')),
  requested_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz
);
CREATE TABLE IF NOT EXISTS masters (
  company_id uuid NOT NULL REFERENCES companies(id),
  entity text NOT NULL, entity_id text NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (company_id, entity, entity_id)
);
-- Append-only, hash-chained audit trail (Companies (Accounts) Rules r.3(1)).
CREATE TABLE IF NOT EXISTS audit_log (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id uuid, user_email text, action text NOT NULL, entity text NOT NULL,
  entity_id text, old_value jsonb, new_value jsonb,
  prev_hash text NOT NULL, hash text NOT NULL UNIQUE
);

-- Immutability: journal lines, posted vouchers and audit rows cannot be
-- UPDATEd/DELETEd even by direct SQL. Correction = reversal voucher only.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'immutable: % on % is forbidden; use a reversal voucher', TG_OP, TG_TABLE_NAME; END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION forbid_posted_voucher_mutation() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('Posted','Reversed') AND TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable: posted voucher cannot be deleted'; END IF;
  IF OLD.status IN ('Posted','Reversed') AND TG_OP = 'UPDATE'
     AND (NEW.company_id,NEW.series,NEW.number,NEW.fy,NEW.voucher_date,NEW.type)
         IS DISTINCT FROM (OLD.company_id,OLD.series,OLD.number,OLD.fy,OLD.voucher_date,OLD.type) THEN
    RAISE EXCEPTION 'immutable: posted voucher fields cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_lines_immutable ON journal_lines;
CREATE TRIGGER trg_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_log;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
DROP TRIGGER IF EXISTS trg_voucher_immutable ON vouchers;
CREATE TRIGGER trg_voucher_immutable BEFORE UPDATE OR DELETE ON vouchers
  FOR EACH ROW EXECUTE FUNCTION forbid_posted_voucher_mutation();

-- Privileges (run as owner, adjust role names): app role gets INSERT/SELECT
-- on journal_lines/audit_log only, never UPDATE/DELETE.
-- REVOKE UPDATE, DELETE ON journal_lines, audit_log FROM nexora_app;
-- GRANT SELECT, INSERT ON journal_lines, audit_log TO nexora_app;
-- GRANT SELECT, INSERT, UPDATE ON companies, users, ledgers, accounting_periods,
--   vouchers, master_change_requests, masters TO nexora_app;
COMMIT;

-- ===== Schema v3: P2P P2 masters + config (superseded plant rule: v4) =====
-- Applied only by owner migration (MIGRATE_DATABASE_URL). Idempotent.
BEGIN;
INSERT INTO schema_migrations(version) VALUES (3) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS p2p_vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  code text NOT NULL, name text NOT NULL, search_term text,
  vendor_group text NOT NULL DEFAULT 'DOMESTIC',
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Blocked','Inactive')),
  posting_block boolean NOT NULL DEFAULT false,
  purchasing_block boolean NOT NULL DEFAULT false,
  address text NOT NULL, city text, state text NOT NULL,
  state_code text NOT NULL CHECK (state_code ~ '^[0-9]{2}$'),
  pin text NOT NULL CHECK (pin ~ '^[1-9][0-9]{5}$'),
  country text NOT NULL DEFAULT 'IN', phone text, email text, contact_person text,
  pan text CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  gstin text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  gst_registration_type text NOT NULL DEFAULT 'regular'
    CHECK (gst_registration_type IN ('regular','composition','unregistered','sez','import')),
  msme boolean NOT NULL DEFAULT false, udyam_number text, msme_type text
    CHECK (msme_type IS NULL OR msme_type IN ('micro','small','medium')),
  tds_applicable boolean NOT NULL DEFAULT false, tds_section text, tds_nature text,
  lower_deduction_cert_no text, lower_deduction_rate_percent numeric(7,4),
  lower_deduction_valid_from date, lower_deduction_valid_to date,
  lower_deduction_limit_paise bigint CHECK (lower_deduction_limit_paise IS NULL OR lower_deduction_limit_paise >= 0),
  pan_missing boolean NOT NULL DEFAULT false,
  payment_terms_days int NOT NULL DEFAULT 30 CHECK (payment_terms_days BETWEEN 0 AND 365),
  payment_method text NOT NULL DEFAULT 'NEFT',
  currency text NOT NULL DEFAULT 'INR',
  credit_limit_paise bigint CHECK (credit_limit_paise IS NULL OR credit_limit_paise >= 0),
  bank_name text, beneficiary_name text,
  bank_account_encrypted text, bank_account_masked text, bank_account_last4 text,
  ifsc text CHECK (ifsc IS NULL OR ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  reconciliation_ledger_id uuid REFERENCES ledgers(id),
  advance_ledger_id uuid REFERENCES ledgers(id),
  incoterms text, gr_based_iv boolean NOT NULL DEFAULT true,
  purchasing_group text, approved_vendor boolean NOT NULL DEFAULT false,
  evaluation_score numeric(7,4), plant text NOT NULL DEFAULT 'MAIN' CHECK (plant = 'MAIN'),
  approval_status text NOT NULL DEFAULT 'PendingApproval'
    CHECK (approval_status IN ('PendingApproval','Approved','Rejected')),
  created_by uuid REFERENCES users(id), approved_by uuid REFERENCES users(id),
  idempotency_key text, is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code), UNIQUE (company_id, idempotency_key),
  CHECK (gst_registration_type <> 'unregistered' OR gstin IS NULL),
  CHECK (NOT msme OR (udyam_number IS NOT NULL AND msme_type IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_p2p_vendors_company_status ON p2p_vendors(company_id, approval_status);
CREATE INDEX IF NOT EXISTS idx_p2p_vendors_gstin ON p2p_vendors(company_id, gstin);
CREATE TABLE IF NOT EXISTS p2p_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  code text NOT NULL, name text NOT NULL, description text,
  type text NOT NULL CHECK (type IN ('stock','consumable','service','asset','project_material')),
  base_uom text NOT NULL DEFAULT 'NOS', purchase_uom text NOT NULL DEFAULT 'NOS',
  conversion_numerator numeric(18,4) NOT NULL DEFAULT 1 CHECK (conversion_numerator > 0),
  conversion_denominator numeric(18,4) NOT NULL DEFAULT 1 CHECK (conversion_denominator > 0),
  material_group text NOT NULL, hsn_sac text NOT NULL,
  gst_rate_percent numeric(7,4) NOT NULL CHECK (gst_rate_percent >= 0),
  gst_rate_effective_from date NOT NULL DEFAULT CURRENT_DATE,
  tax_code text,
  itc_eligibility text NOT NULL DEFAULT 'eligible'
    CHECK (itc_eligibility IN ('eligible','blocked_17_5','partial')),
  itc_percent numeric(7,4),
  valuation_method text NOT NULL DEFAULT 'weighted_average'
    CHECK (valuation_method IN ('weighted_average','fifo','standard')),
  valuation_class text,
  default_gl_ledger_id uuid REFERENCES ledgers(id),
  default_cost_centre text, default_project_id text,
  batch_managed boolean NOT NULL DEFAULT false,
  serial_managed boolean NOT NULL DEFAULT false,
  shelf_life_days int CHECK (shelf_life_days IS NULL OR shelf_life_days >= 0),
  reorder_level numeric(18,3),
  plant text NOT NULL DEFAULT 'MAIN' CHECK (plant = 'MAIN'),
  storage_location text NOT NULL DEFAULT 'MAIN',
  lead_time_days int CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
  preferred_vendor_id uuid REFERENCES p2p_vendors(id),
  last_po_price_paise bigint CHECK (last_po_price_paise IS NULL OR last_po_price_paise >= 0),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Blocked','Inactive')),
  created_by uuid REFERENCES users(id), idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code), UNIQUE (company_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_p2p_items_company_type ON p2p_items(company_id, type);
CREATE TABLE IF NOT EXISTS p2p_numbering (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  doc_type text NOT NULL, type_code text NOT NULL, fy text,
  prefix text NOT NULL DEFAULT '', suffix text NOT NULL DEFAULT '',
  padding int NOT NULL DEFAULT 5 CHECK (padding BETWEEN 1 AND 10),
  next_number bigint NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  active boolean NOT NULL DEFAULT true, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, doc_type, fy)
);
CREATE TABLE IF NOT EXISTS p2p_tolerances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  tolerance_key text NOT NULL, percent numeric(7,4),
  amount_paise bigint CHECK (amount_paise IS NULL OR amount_paise >= 0),
  days int CHECK (days IS NULL OR days >= 0),
  vendor_group text, item_category text, role text,
  effective_from date NOT NULL DEFAULT CURRENT_DATE, effective_to date,
  active boolean NOT NULL DEFAULT true, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE TABLE IF NOT EXISTS p2p_approval_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  doc_type text NOT NULL, level int NOT NULL DEFAULT 1 CHECK (level >= 1),
  min_amount_paise bigint NOT NULL DEFAULT 0 CHECK (min_amount_paise >= 0),
  max_amount_paise bigint CHECK (max_amount_paise IS NULL OR max_amount_paise >= min_amount_paise),
  approver_role text NOT NULL CHECK (approver_role IN ('Checker','Approver','Admin')),
  effective_from date NOT NULL DEFAULT CURRENT_DATE, effective_to date,
  active boolean NOT NULL DEFAULT true, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, doc_type, level)
);
CREATE TABLE IF NOT EXISTS p2p_master_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  entity text NOT NULL CHECK (entity IN ('vendor','item')),
  entity_id uuid NOT NULL, changes jsonb NOT NULL,
  bank_change boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected')),
  requested_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id), reason text,
  created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz,
  version int NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_p2p_changes_company_status ON p2p_master_changes(company_id, status);
COMMIT;

-- ===== Schema v4: multiple plants/branches (Kiran 2026-12-20, master spec) =====
-- Branch = plant with own GSTIN + state code. Idempotent, owner migration only.
BEGIN;
INSERT INTO schema_migrations(version) VALUES (4) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS p2p_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name text NOT NULL, address text, city text, state text,
  state_code text CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$'),
  pin text CHECK (pin IS NULL OR pin ~ '^[1-9][0-9]{5}$'),
  country text NOT NULL DEFAULT 'IN',
  gstin text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  gst_registered boolean NOT NULL DEFAULT false,
  default_storage_location text,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id), idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code), UNIQUE (company_id, idempotency_key),
  CHECK (gstin IS NULL OR state_code IS NULL OR substring(gstin FROM 1 FOR 2) = state_code),
  CHECK (NOT gst_registered OR gstin IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_p2p_branch_gstin ON p2p_branches(company_id, gstin)
  WHERE gstin IS NOT NULL AND is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_p2p_branch_default ON p2p_branches(company_id)
  WHERE is_default AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_p2p_branches_company ON p2p_branches(company_id, active);
-- Legacy single plant becomes the default MAIN branch of every company.
INSERT INTO p2p_branches(company_id, code, name, state, state_code, gstin,
  gst_registered, default_storage_location, is_default, active)
SELECT c.id, 'MAIN', c.name || ' — Main Plant', c.state,
  CASE WHEN c.gstin ~ '^[0-9]{2}' THEN substring(c.gstin FROM 1 FOR 2) END,
  CASE WHEN c.gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN c.gstin END,
  c.gstin IS NOT NULL, 'MAIN', true, true
FROM companies c
ON CONFLICT (company_id, code) DO NOTHING;
-- branch_id on masters + config; plant text kept as branch-code snapshot.
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES p2p_branches(id);
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES p2p_branches(id);
ALTER TABLE p2p_numbering ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES p2p_branches(id);
ALTER TABLE p2p_tolerances ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES p2p_branches(id);
ALTER TABLE p2p_approval_rules ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES p2p_branches(id);
ALTER TABLE p2p_vendors DROP CONSTRAINT IF EXISTS p2p_vendors_plant_check;
ALTER TABLE p2p_items DROP CONSTRAINT IF EXISTS p2p_items_plant_check;
UPDATE p2p_vendors v SET branch_id = b.id, plant = b.code
  FROM p2p_branches b WHERE b.company_id = v.company_id AND b.code = 'MAIN'
  AND v.branch_id IS NULL;
UPDATE p2p_items i SET branch_id = b.id, plant = b.code
  FROM p2p_branches b WHERE b.company_id = i.company_id AND b.code = 'MAIN'
  AND i.branch_id IS NULL;
-- Document numbering is branch-scoped; VENDOR/ITEM series stay company-wide
-- (branch_id NULL). Expression unique index = NULLS NOT DISTINCT semantics.
ALTER TABLE p2p_numbering DROP CONSTRAINT IF EXISTS p2p_numbering_company_id_doc_type_fy_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_p2p_numbering_scope ON p2p_numbering
  (company_id, COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
   doc_type, COALESCE(fy, ''));
CREATE INDEX IF NOT EXISTS idx_p2p_vendors_branch ON p2p_vendors(company_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_p2p_items_branch ON p2p_items(company_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_p2p_numbering_branch ON p2p_numbering(company_id, branch_id, doc_type);
COMMIT;

-- ===== Schema v5: P3 PR & PO linked documents (master spec §6-8) =====
BEGIN;
INSERT INTO schema_migrations(version) VALUES (5) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS p2p_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  project_id text, cost_centre text, fy text,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  hard_stop boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id), is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (project_id IS NOT NULL OR cost_centre IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS pr_header (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  doc_type text NOT NULL DEFAULT 'PR-STK', number text, tmp_number text NOT NULL,
  date date NOT NULL, department text, cost_centre text, project_id text,
  priority text, header_text text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN
    ('DRAFT','SUBMITTED','APPROVED','REJECTED','RETURNED','PARTIALLY_ORDERED','FULLY_ORDERED','CLOSED','CANCELLED')),
  total_estimated_paise bigint NOT NULL DEFAULT 0 CHECK (total_estimated_paise >= 0),
  created_by uuid REFERENCES users(id), submitted_by uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id), approval_level int NOT NULL DEFAULT 0,
  reject_reason text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pr_number ON pr_header(company_id, branch_id, number)
  WHERE number IS NOT NULL;
CREATE TABLE IF NOT EXISTS pr_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  pr_id uuid NOT NULL REFERENCES pr_header(id), item_no int NOT NULL,
  item_id uuid REFERENCES p2p_items(id), short_text text NOT NULL,
  qty numeric(18,3) NOT NULL CHECK (qty > 0), uom text NOT NULL DEFAULT 'NOS',
  required_by date NOT NULL, material_group text NOT NULL, storage_location text,
  account_assignment_cat text NOT NULL DEFAULT 'STOCK',
  gl_ledger_id uuid REFERENCES ledgers(id), cost_centre text, project_id text, asset_id text,
  estimated_price_paise bigint NOT NULL DEFAULT 0 CHECK (estimated_price_paise >= 0),
  currency text NOT NULL DEFAULT 'INR',
  desired_vendor_id uuid REFERENCES p2p_vendors(id), item_text text,
  ordered_qty numeric(18,3) NOT NULL DEFAULT 0, open_qty numeric(18,3),
  status text NOT NULL DEFAULT 'OPEN',
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pr_item_no ON pr_item(pr_id, item_no) WHERE is_deleted = false;
CREATE TABLE IF NOT EXISTS po_header (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  doc_type text NOT NULL DEFAULT 'PO-STD', number text, tmp_number text NOT NULL,
  date date NOT NULL, currency text NOT NULL DEFAULT 'INR',
  payment_terms_days int NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  incoterms text, ship_to_branch_id uuid REFERENCES p2p_branches(id),
  place_of_supply_state_code text, pos_rule_used text,
  project_id text, cost_centre text, header_text text,
  header_discount_paise bigint NOT NULL DEFAULT 0 CHECK (header_discount_paise >= 0),
  taxable_paise bigint NOT NULL DEFAULT 0, cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0, igst_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN
    ('DRAFT','SUBMITTED','APPROVED','REJECTED','RETURNED','SENT','ACKNOWLEDGED',
     'REVISION_PENDING','SHORT_CLOSED','CANCELLED','CLOSED')),
  version_no int NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id), submitted_by uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id), approval_level int NOT NULL DEFAULT 0,
  reject_reason text, short_close_reason text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_po_number ON po_header(company_id, branch_id, number)
  WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_po_company_status ON po_header(company_id, status);
CREATE INDEX IF NOT EXISTS idx_po_vendor ON po_header(company_id, vendor_id);
CREATE TABLE IF NOT EXISTS po_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  po_id uuid NOT NULL REFERENCES po_header(id), item_no int NOT NULL,
  pr_item_id uuid REFERENCES pr_item(id), item_id uuid REFERENCES p2p_items(id),
  short_text text NOT NULL, qty numeric(18,3) NOT NULL CHECK (qty > 0),
  uom text NOT NULL DEFAULT 'NOS', delivery_date date NOT NULL,
  net_price_paise bigint NOT NULL CHECK (net_price_paise >= 0),
  price_unit int NOT NULL DEFAULT 1 CHECK (price_unit >= 1),
  is_foc boolean NOT NULL DEFAULT false,
  discount_percent numeric(7,4) NOT NULL DEFAULT 0, discount_paise bigint NOT NULL DEFAULT 0,
  freight_paise bigint NOT NULL DEFAULT 0, header_discount_share_paise bigint NOT NULL DEFAULT 0,
  taxable_paise bigint NOT NULL DEFAULT 0, gst_rate_percent numeric(7,4) NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0, sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0, total_paise bigint NOT NULL DEFAULT 0,
  hsn_sac text, account_assignment_cat text NOT NULL DEFAULT 'STOCK',
  gl_ledger_id uuid REFERENCES ledgers(id), cost_centre text, project_id text, asset_id text,
  storage_location text,
  over_delivery_tol_percent numeric(7,4) NOT NULL DEFAULT 5,
  under_delivery_tol_percent numeric(7,4) NOT NULL DEFAULT 5,
  gr_required boolean NOT NULL DEFAULT true, gr_based_iv boolean NOT NULL DEFAULT true,
  received_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  invoiced_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (invoiced_qty >= 0),
  status text NOT NULL DEFAULT 'OPEN', release_pr_qty boolean NOT NULL DEFAULT true,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_po_item_no ON po_item(po_id, item_no) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_po_item_pr_item ON po_item(pr_item_id);
CREATE TABLE IF NOT EXISTS po_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  po_id uuid NOT NULL REFERENCES po_header(id), version_no int NOT NULL,
  reason text, snapshot jsonb NOT NULL,
  created_by uuid REFERENCES users(id),
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;

-- ===== Schema v6: P4 GRN / SES-RA / inventory MAP (master spec §6-7.6,11-12) =====
BEGIN;
INSERT INTO schema_migrations(version) VALUES (6) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS grn_header (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  po_id uuid NOT NULL REFERENCES po_header(id),
  vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  doc_type text NOT NULL DEFAULT 'GRN-STD'
    CHECK (doc_type IN ('GRN-STD','GRN-RET','GRN-REV')),
  number text, tmp_number text NOT NULL,
  doc_date date NOT NULL, posting_date date NOT NULL,
  challan_no text NOT NULL, challan_date date,
  vehicle_no text, transporter text, lr_no text, eway_bill_no text, gate_entry_no text,
  header_text text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','POSTED','REVERSED')),
  total_value_paise bigint NOT NULL DEFAULT 0 CHECK (total_value_paise >= 0),
  voucher_id uuid REFERENCES vouchers(id),
  reversal_of_id uuid REFERENCES grn_header(id), reversed_by_id uuid REFERENCES grn_header(id),
  created_by uuid REFERENCES users(id), posted_by uuid REFERENCES users(id),
  idempotency_key text, is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key), CHECK (doc_date <= posting_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_grn_number ON grn_header(company_id, branch_id, number)
  WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_grn_po ON grn_header(po_id, status);
CREATE TABLE IF NOT EXISTS grn_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  grn_id uuid NOT NULL REFERENCES grn_header(id), item_no int NOT NULL,
  po_item_id uuid NOT NULL REFERENCES po_item(id),
  original_grn_item_id uuid REFERENCES grn_item(id),
  item_id uuid REFERENCES p2p_items(id), short_text text NOT NULL,
  uom text NOT NULL DEFAULT 'NOS', po_qty numeric(18,3),
  received_qty numeric(18,3) NOT NULL CHECK (received_qty > 0),
  accepted_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (accepted_qty >= 0),
  rejected_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  rejection_reason text, storage_location text, batch_no text, serial_no text,
  stock_type text NOT NULL DEFAULT 'UNRESTRICTED',
  unit_cost_paise bigint NOT NULL DEFAULT 0, value_paise bigint NOT NULL DEFAULT 0,
  invoiced_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (invoiced_qty >= 0),
  over_delivery_override_approved boolean NOT NULL DEFAULT false, override_reason text,
  remarks text, is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (accepted_qty + rejected_qty = received_qty),
  CHECK (rejected_qty = 0 OR rejection_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_grn_item_no ON grn_item(grn_id, item_no) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_grn_item_po_item ON grn_item(po_item_id);
CREATE TABLE IF NOT EXISTS ses_header (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  po_id uuid NOT NULL REFERENCES po_header(id),
  vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  doc_type text NOT NULL DEFAULT 'SES-STD' CHECK (doc_type IN ('SES-STD','SES-RA')),
  number text, tmp_number text NOT NULL, ra_seq int,
  period_from date NOT NULL, period_to date NOT NULL,
  doc_date date NOT NULL, posting_date date NOT NULL, measurement_ref text,
  is_final_bill boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SUBMITTED','CERTIFIED','ACCEPTED','POSTED','REVERSED')),
  total_value_paise bigint NOT NULL DEFAULT 0 CHECK (total_value_paise >= 0),
  voucher_id uuid REFERENCES vouchers(id),
  reversal_of_id uuid REFERENCES ses_header(id), reversed_by_id uuid REFERENCES ses_header(id),
  created_by uuid REFERENCES users(id), submitted_by uuid REFERENCES users(id),
  certified_by uuid REFERENCES users(id), accepted_by uuid REFERENCES users(id),
  posted_by uuid REFERENCES users(id), remarks text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key), CHECK (period_to >= period_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ses_number ON ses_header(company_id, branch_id, number)
  WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ses_po ON ses_header(po_id, status);
CREATE TABLE IF NOT EXISTS ses_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  ses_id uuid NOT NULL REFERENCES ses_header(id), item_no int NOT NULL,
  po_item_id uuid NOT NULL REFERENCES po_item(id),
  item_id uuid REFERENCES p2p_items(id), short_text text NOT NULL,
  uom text NOT NULL DEFAULT 'NOS',
  contract_qty numeric(18,3), up_to_prev_qty numeric(18,3) NOT NULL DEFAULT 0,
  this_qty numeric(18,3) NOT NULL CHECK (this_qty > 0),
  up_to_date_qty numeric(18,3), balance_qty numeric(18,3),
  rate_paise bigint NOT NULL DEFAULT 0, value_paise bigint NOT NULL DEFAULT 0,
  completion_percent numeric(7,4),
  fim_issued_qty numeric(18,3) NOT NULL DEFAULT 0,
  fim_returned_qty numeric(18,3) NOT NULL DEFAULT 0,
  fim_wastage_qty numeric(18,3) NOT NULL DEFAULT 0,
  fim_recovery_paise bigint NOT NULL DEFAULT 0 CHECK (fim_recovery_paise >= 0),
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ses_item_no ON ses_item(ses_id, item_no) WHERE is_deleted = false;
CREATE TABLE IF NOT EXISTS ses_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  ses_id uuid NOT NULL REFERENCES ses_header(id),
  ses_item_id uuid NOT NULL REFERENCES ses_item(id),
  location text, nos numeric(18,3), length numeric(18,3), breadth numeric(18,3),
  height numeric(18,3), computed_qty numeric(18,3), unit text,
  measured_by text, checked_by text, date date,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS inventory_stock_summary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  storage_location text NOT NULL DEFAULT 'MAIN',
  item_id uuid REFERENCES p2p_items(id), item_key text NOT NULL,
  short_text text, uom text NOT NULL DEFAULT 'NOS',
  qty_on_hand numeric(18,3) NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  value_paise bigint NOT NULL DEFAULT 0 CHECK (value_paise >= 0),
  map_paise_per_unit bigint NOT NULL DEFAULT 0 CHECK (map_paise_per_unit >= 0),
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_stock ON inventory_stock_summary
  (company_id, COALESCE(branch_id,'00000000-0000-0000-0000-000000000000'::uuid),
   storage_location, item_key) WHERE is_deleted = false;
CREATE TABLE IF NOT EXISTS inventory_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id),
  storage_location text NOT NULL DEFAULT 'MAIN',
  item_id uuid REFERENCES p2p_items(id), item_key text NOT NULL,
  doc_type text NOT NULL, doc_id uuid, date date,
  qty_delta numeric(18,3) NOT NULL, value_paise_delta bigint NOT NULL DEFAULT 0,
  qty_on_hand_after numeric(18,3), value_paise_after bigint,
  map_paise_per_unit_after bigint, created_by uuid REFERENCES users(id),
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inventory_ledger_item ON inventory_ledger(company_id, item_key);
COMMIT;

-- ===== P5 Vendor Bill (schema v7) =====
BEGIN;
ALTER TABLE ses_item ADD COLUMN IF NOT EXISTS invoiced_qty numeric(18,3) NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS p2p_tds_sections (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  section text NOT NULL, nature text, rate_percent numeric(7,4) NOT NULL,
  threshold_paise bigint NOT NULL DEFAULT 0, single_threshold_paise bigint,
  threshold_mode text NOT NULL DEFAULT 'RETROACTIVE'
    CHECK (threshold_mode IN ('RETROACTIVE','INCREMENTAL')),
  no_pan_rate_percent numeric(7,4), effective_from date NOT NULL, effective_to date,
  active boolean NOT NULL DEFAULT true, created_by uuid, is_deleted boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS p2p_tds_sections_uniq
  ON p2p_tds_sections(company_id, section, effective_from) WHERE NOT is_deleted;
CREATE TABLE IF NOT EXISTS bill_header (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid REFERENCES p2p_branches(id), vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  number text, tmp_number text, doc_type text NOT NULL DEFAULT 'BILL-PO',
  is_rcm boolean NOT NULL DEFAULT false, vendor_invoice_no text NOT NULL,
  vendor_invoice_date date NOT NULL, vendor_invoice_fy text NOT NULL, posting_date date NOT NULL,
  irn text, irn_date date, currency text NOT NULL DEFAULT 'INR',
  payment_terms_days integer NOT NULL DEFAULT 30, due_date date, msme_due_date date,
  place_of_supply_state_code text, pos_rule_used text, entered_gross_paise bigint,
  basic_paise bigint NOT NULL DEFAULT 0, po_value_paise bigint NOT NULL DEFAULT 0,
  variance_paise bigint NOT NULL DEFAULT 0, cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0, igst_paise bigint NOT NULL DEFAULT 0,
  gst_paise bigint NOT NULL DEFAULT 0, eligible_gst_paise bigint NOT NULL DEFAULT 0,
  blocked_gst_paise bigint NOT NULL DEFAULT 0, gross_paise bigint NOT NULL DEFAULT 0,
  retention_paise bigint NOT NULL DEFAULT 0, retention_percent numeric(7,4),
  security_deposit_paise bigint NOT NULL DEFAULT 0,
  advance_recovery_paise bigint NOT NULL DEFAULT 0,
  fim_recovery_paise bigint NOT NULL DEFAULT 0,
  other_recoveries_paise bigint NOT NULL DEFAULT 0,
  tds_section text, tds_base_paise bigint NOT NULL DEFAULT 0, tds_paise bigint NOT NULL DEFAULT 0,
  rcm_gst_paise bigint NOT NULL DEFAULT 0, net_payable_paise bigint NOT NULL DEFAULT 0,
  paid_amount_paise bigint NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'DRAFT',
  payment_hold boolean NOT NULL DEFAULT false, block_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb, voucher_id uuid REFERENCES vouchers(id),
  reversal_of_id uuid, reversed_by_id uuid, created_by uuid, posted_by uuid,
  released_by uuid, release_reason text, header_text text, input jsonb,
  idempotency_key text, is_deleted boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS bill_header_number_uniq
  ON bill_header(company_id, branch_id, number) WHERE number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bill_header_dup_invoice
  ON bill_header(company_id, vendor_id, upper(btrim(vendor_invoice_no)), vendor_invoice_fy)
  WHERE NOT is_deleted AND status NOT IN ('REVERSED','CANCELLED');
CREATE UNIQUE INDEX IF NOT EXISTS bill_header_irn_uniq
  ON bill_header(company_id, irn) WHERE irn IS NOT NULL AND status <> 'REVERSED';
CREATE TABLE IF NOT EXISTS bill_item (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  bill_id uuid NOT NULL REFERENCES bill_header(id), item_no integer NOT NULL,
  po_item_id uuid REFERENCES po_item(id), grn_item_id uuid REFERENCES grn_item(id),
  ses_item_id uuid REFERENCES ses_item(id), item_id uuid REFERENCES p2p_items(id),
  short_text text NOT NULL, qty numeric(18,3) NOT NULL, uom text NOT NULL DEFAULT 'NOS',
  unit_price_paise bigint NOT NULL, price_unit integer NOT NULL DEFAULT 1,
  basic_paise bigint NOT NULL, po_value_paise bigint NOT NULL DEFAULT 0,
  variance_paise bigint NOT NULL DEFAULT 0, gst_rate_percent numeric(7,4) NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0, sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0, gst_paise bigint NOT NULL DEFAULT 0,
  itc_eligibility text NOT NULL DEFAULT 'eligible', itc_percent numeric(7,4) NOT NULL DEFAULT 100,
  eligible_gst_paise bigint NOT NULL DEFAULT 0, blocked_gst_paise bigint NOT NULL DEFAULT 0,
  hsn_sac text, account_assignment_cat text, gl_ledger_id uuid, cost_centre text,
  project_id text, item_text text, is_deleted boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS bill_tds_breakup (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  bill_id uuid NOT NULL REFERENCES bill_header(id), vendor_id uuid NOT NULL,
  section text, rate_type text NOT NULL, base_paise bigint NOT NULL,
  rate_percent numeric(7,4) NOT NULL, tax_paise bigint NOT NULL, cert_no text,
  is_deleted boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS retention_ledger (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  bill_id uuid REFERENCES bill_header(id), vendor_id uuid NOT NULL, doc_type text NOT NULL,
  amount_paise bigint NOT NULL, balance_paise bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'HELD', date date NOT NULL,
  is_deleted boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES (7) ON CONFLICT (version) DO NOTHING;
COMMIT;

-- ===== v8: P6 Returns(via grn_header GRN-RET) / DN-CN-SUB / Payments =====
CREATE TABLE IF NOT EXISTS note_header (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid, vendor_id uuid NOT NULL, doc_type text NOT NULL
    CHECK (doc_type IN ('DN-QTY','DN-PRICE','DN-RET','CN-PRICE','SUB-DR','SUB-CR')),
  number text, tmp_number text, original_bill_id uuid,
  vendor_note_no text, vendor_note_date date, vendor_note_irn text,
  reason_code text, reason text NOT NULL, posting_date date NOT NULL,
  affects_qty boolean NOT NULL DEFAULT true,
  basic_paise bigint NOT NULL DEFAULT 0, po_value_paise bigint NOT NULL DEFAULT 0,
  variance_paise bigint NOT NULL DEFAULT 0, cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0, igst_paise bigint NOT NULL DEFAULT 0,
  gst_paise bigint NOT NULL DEFAULT 0, eligible_gst_paise bigint NOT NULL DEFAULT 0,
  blocked_gst_paise bigint NOT NULL DEFAULT 0,
  tds_adjustment_paise bigint NOT NULL DEFAULT 0, total_paise bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','POSTED','REVERSED')),
  voucher_id uuid, reversal_of_id uuid, reversed_by_id uuid,
  created_by uuid, submitted_by uuid, approved_by uuid, posted_by uuid,
  input jsonb, idempotency_key text, is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS note_item (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  note_id uuid NOT NULL REFERENCES note_header(id), item_no int NOT NULL,
  original_bill_item_id uuid, original_grn_item_id uuid, po_item_id uuid,
  short_text text, qty numeric NOT NULL, uom text,
  unit_price_paise bigint NOT NULL DEFAULT 0, price_unit int NOT NULL DEFAULT 1,
  basic_paise bigint NOT NULL DEFAULT 0, po_value_paise bigint NOT NULL DEFAULT 0,
  variance_paise bigint NOT NULL DEFAULT 0, gst_rate_percent numeric NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0, sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0, gst_paise bigint NOT NULL DEFAULT 0,
  eligible_gst_paise bigint NOT NULL DEFAULT 0, blocked_gst_paise bigint NOT NULL DEFAULT 0,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS payment_header (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid, vendor_id uuid NOT NULL, doc_type text NOT NULL
    CHECK (doc_type IN ('PAY-ADV','PAY-BILL','PAY-ONACC','PAY-ADV-ADJ')),
  number text, tmp_number text, posting_date date NOT NULL, payment_date date,
  mode text, bank_ledger_id uuid, bank_ledger_name text, utr_no text,
  instrument_date date, currency text NOT NULL DEFAULT 'INR',
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  tds_section text, tds_paise bigint NOT NULL DEFAULT 0,
  tds_base_covered_paise bigint NOT NULL DEFAULT 0,
  net_cash_paise bigint NOT NULL DEFAULT 0,
  advance_balance_paise bigint NOT NULL DEFAULT 0, po_id uuid,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SUBMITTED','CHECKED','APPROVED','POSTED','CLEARED','REVERSED','CANCELLED')),
  voucher_id uuid, reversal_of_id uuid, reversed_by_id uuid, cleared_date date,
  created_by uuid, submitted_by uuid, checked_by uuid, approved_by uuid, posted_by uuid,
  narration text, input jsonb, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS payment_alloc (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  payment_id uuid NOT NULL REFERENCES payment_header(id),
  bill_id uuid, advance_payment_id uuid,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_note_company_status ON note_header(company_id,status);
CREATE INDEX IF NOT EXISTS idx_pay_company_status ON payment_header(company_id,status);
CREATE INDEX IF NOT EXISTS idx_pay_alloc_bill ON payment_alloc(bill_id);
ALTER TABLE retention_ledger ADD COLUMN IF NOT EXISTS payment_id uuid;
ALTER TABLE retention_ledger ADD COLUMN IF NOT EXISTS reason text;
INSERT INTO schema_migrations(version) VALUES (8) ON CONFLICT DO NOTHING;

-- P8 legacy migration batches (schema v9)
CREATE TABLE IF NOT EXISTS p2p_migration_batches (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
  idempotency_key text, payload_hash text, counts jsonb,
  document_count int NOT NULL DEFAULT 0, vendors_imported int NOT NULL DEFAULT 0,
  items_imported int NOT NULL DEFAULT 0, vendors_skipped_existing int NOT NULL DEFAULT 0,
  items_skipped_existing int NOT NULL DEFAULT 0, errors jsonb, warnings jsonb,
  is_legacy boolean NOT NULL DEFAULT true, unlinked_legacy_documents int NOT NULL DEFAULT 0,
  gl_posting boolean NOT NULL DEFAULT false, tb_unchanged boolean NOT NULL DEFAULT true,
  created_by uuid, is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS uq_p2p_migration_idem
  ON p2p_migration_batches(company_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS is_legacy boolean NOT NULL DEFAULT false;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS legacy_id text;
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS is_legacy boolean NOT NULL DEFAULT false;
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS legacy_id text;
INSERT INTO schema_migrations(version) VALUES (9) ON CONFLICT DO NOTHING;

-- ===== Schema v10: Wave 1 QA-01/QA-03/QA-04/QA-07/QA-09 + fixtures =====
-- Owner migration only. Idempotent.
BEGIN;
-- QA-07 roles Store/AP/Buyer
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('Maker','Checker','Approver','Auditor','Admin','Buyer','Store','AP'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- T075 foreign vendor: state/PIN nullable, foreign tax id / SWIFT allowed
ALTER TABLE p2p_vendors ALTER COLUMN state DROP NOT NULL;
ALTER TABLE p2p_vendors ALTER COLUMN state_code DROP NOT NULL;
ALTER TABLE p2p_vendors ALTER COLUMN pin DROP NOT NULL;
ALTER TABLE p2p_vendors DROP CONSTRAINT IF EXISTS p2p_vendors_pan_check;
ALTER TABLE p2p_vendors DROP CONSTRAINT IF EXISTS p2p_vendors_ifsc_check;
DO $$ BEGIN
  ALTER TABLE p2p_vendors ADD CONSTRAINT p2p_vendors_pan_len_check
    CHECK (pan IS NULL OR length(pan) BETWEEN 3 AND 20);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE p2p_vendors ADD CONSTRAINT p2p_vendors_ifsc_len_check
    CHECK (ifsc IS NULL OR ifsc ~ '^[A-Z0-9-]{4,34}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE p2p_vendors ADD CONSTRAINT p2p_vendors_india_address_check
    CHECK (country <> 'IN' OR (state IS NOT NULL AND state_code ~ '^[0-9]{2}$'
      AND pin ~ '^[1-9][0-9]{5}$'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- T056 bank-change hold + QA-03 request hashes
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS bank_change_hold boolean NOT NULL DEFAULT false;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS bank_change_hold_reason text;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS bank_change_hold_since timestamptz;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE p2p_branches ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE pr_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE ses_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE note_header ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE payment_header ADD COLUMN IF NOT EXISTS request_hash text;
-- J.6/J.7/T069 fields
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,6) NOT NULL DEFAULT 1;
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS tax_inclusive boolean NOT NULL DEFAULT false;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS foreign_net_price_paise bigint;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE ses_item ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,6) NOT NULL DEFAULT 1;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS is_final_bill boolean NOT NULL DEFAULT false;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS price_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS fx_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS bsx_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS prd_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS freight_clearing_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_header ADD COLUMN IF NOT EXISTS advance_allocations jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS foreign_basic_paise bigint;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS tax_inclusive boolean NOT NULL DEFAULT false;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS freight_clearing_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS price_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS fx_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS bsx_variance_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS is_freight boolean NOT NULL DEFAULT false;
ALTER TABLE note_header ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE note_item ADD COLUMN IF NOT EXISTS planned_freight_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE payment_header ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,6) NOT NULL DEFAULT 1;
ALTER TABLE payment_header ADD COLUMN IF NOT EXISTS foreign_amount_paise bigint;
ALTER TABLE payment_header ADD COLUMN IF NOT EXISTS fx_gain_loss_paise bigint NOT NULL DEFAULT 0;
-- T036 duplicate UTR (reversed/cancelled excluded so re-entry works)
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_utr ON payment_header(company_id, utr_no)
  WHERE utr_no IS NOT NULL AND NOT is_deleted AND status NOT IN ('REVERSED','CANCELLED');
-- T099 dashboard/report indexes
CREATE INDEX IF NOT EXISTS idx_bill_company_status_date ON bill_header(company_id, status, posting_date);
CREATE INDEX IF NOT EXISTS idx_bill_company_vendor_status ON bill_header(company_id, vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_po_company_branch_status ON po_header(company_id, branch_id, status);
CREATE INDEX IF NOT EXISTS idx_grn_company_status_date ON grn_header(company_id, status, posting_date);
CREATE INDEX IF NOT EXISTS idx_ses_company_status_date ON ses_header(company_id, status, posting_date);
CREATE INDEX IF NOT EXISTS idx_pay_company_vendor_status ON payment_header(company_id, vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_note_company_vendor_status ON note_header(company_id, vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_pr_company_status ON pr_header(company_id, status);
CREATE INDEX IF NOT EXISTS idx_bill_item_po_item ON bill_item(po_item_id);
CREATE INDEX IF NOT EXISTS idx_retention_company_vendor ON retention_ledger(company_id, vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_inventory_ledger_company_item_date
  ON inventory_ledger(company_id, item_key, date);
-- Missing business FKs (ON DELETE RESTRICT)
DO $$ BEGIN
  ALTER TABLE note_header ADD CONSTRAINT note_header_branch_fk
    FOREIGN KEY (branch_id) REFERENCES p2p_branches(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE note_header ADD CONSTRAINT note_header_vendor_fk
    FOREIGN KEY (vendor_id) REFERENCES p2p_vendors(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_header ADD CONSTRAINT payment_header_branch_fk
    FOREIGN KEY (branch_id) REFERENCES p2p_branches(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_header ADD CONSTRAINT payment_header_vendor_fk
    FOREIGN KEY (vendor_id) REFERENCES p2p_vendors(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_header ADD CONSTRAINT payment_header_po_fk
    FOREIGN KEY (po_id) REFERENCES po_header(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_alloc ADD CONSTRAINT payment_alloc_bill_fk
    FOREIGN KEY (bill_id) REFERENCES bill_header(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_alloc ADD CONSTRAINT payment_alloc_advance_fk
    FOREIGN KEY (advance_payment_id) REFERENCES payment_header(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- T038: every existing business FK becomes ON DELETE RESTRICT
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname, t.relname AS table_name,
           pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.contype = 'f' AND n.nspname = 'public' AND c.confdeltype = 'a'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.table_name, r.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE RESTRICT',
                   r.table_name, r.conname, r.def);
  END LOOP;
END $$;

-- QA-09 SECURITY DEFINER sync: app_user has no table UPDATE on P2P tables;
-- the only write path is p2p_sync_row with strict session checks.
CREATE OR REPLACE FUNCTION p2p_assert_session(p_company_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_user text := current_setting('app.current_user_id', true);
  v_company text := current_setting('app.current_company_id', true);
BEGIN
  IF v_user IS NULL OR v_user = '' THEN
    RAISE EXCEPTION 'p2p session user not set' USING ERRCODE = '42501'; END IF;
  IF v_company IS NULL OR v_company = '' OR v_company::uuid <> p_company_id THEN
    RAISE EXCEPTION 'p2p session company mismatch' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_user::uuid AND u.active
      AND (u.role = 'Admin' OR p_company_id = ANY(u.company_ids))) THEN
    RAISE EXCEPTION 'p2p session user has no access to company' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION p2p_assert_session(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION p2p_sync_row(p_table text, p_row jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_allowed text[] := ARRAY['p2p_branches','p2p_vendors','p2p_items','p2p_numbering',
    'p2p_tolerances','p2p_approval_rules','p2p_master_changes','p2p_budgets',
    'pr_header','pr_item','po_header','po_item','po_versions','grn_header','grn_item',
    'ses_header','ses_item','ses_measurements','inventory_stock_summary',
    'inventory_ledger','p2p_tds_sections','bill_header','bill_item',
    'bill_tds_breakup','retention_ledger','note_header','note_item',
    'payment_header','payment_alloc','p2p_migration_batches'];
  v_id uuid := (p_row->>'id')::uuid;
  v_company uuid := (p_row->>'company_id')::uuid;
  v_existing jsonb; v_cols text; v_updates text; k text;
BEGIN
  IF NOT (p_table = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'p2p_sync_row table not allowed: %', p_table USING ERRCODE = '42501';
  END IF;
  PERFORM public.p2p_assert_session(v_company);
  EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1', p_table)
    INTO v_existing USING v_id;
  IF v_existing IS NOT NULL THEN
    FOREACH k IN ARRAY ARRAY['id','company_id','idempotency_key','request_hash'] LOOP
      IF (p_row ? k) AND (v_existing->k) IS DISTINCT FROM (p_row->k)
         AND NOT (v_existing->k IS NULL AND p_row->k = 'null'::jsonb) THEN
        RAISE EXCEPTION 'immutable column % on % cannot change', k, p_table
          USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  SELECT string_agg(quote_ident(column_name), ','),
         string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ',')
           FILTER (WHERE column_name <> 'id')
    INTO v_cols, v_updates
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table AND p_row ? column_name;
  EXECUTE format(
    'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) '
    || 'ON CONFLICT (id) DO UPDATE SET %s',
    p_table, v_cols, v_cols, p_table, v_updates) USING p_row;
END $$;
REVOKE ALL ON FUNCTION p2p_sync_row(text, jsonb) FROM PUBLIC;

-- Posted-document immutability triggers (defense in depth; app_user also
-- has no UPDATE grant, owner direct SQL is still blocked here).
CREATE OR REPLACE FUNCTION p2p_guard_row() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_old jsonb := to_jsonb(OLD); v_new jsonb;
  v_allowed text[]; k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable: DELETE on % is forbidden; use reversal/soft-delete',
      TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  v_new := to_jsonb(NEW);
  -- Append-only ledgers/snapshots: no column may change.
  IF TG_TABLE_NAME = 'bill_tds_breakup' THEN
    -- soft-delete only while re-storing a DRAFT bill's lines
    v_allowed := ARRAY['version','updated_at','is_deleted'];
  ELSIF TG_TABLE_NAME IN ('inventory_ledger','po_versions',
      'ses_measurements','p2p_migration_batches') THEN
    v_allowed := ARRAY['version','updated_at'];
  ELSIF TG_TABLE_NAME = 'retention_ledger' THEN
    v_allowed := ARRAY['balance_paise','status','payment_id','reason','version','updated_at'];
  ELSIF TG_TABLE_NAME = 'p2p_master_changes' THEN
    v_allowed := ARRAY['status','decided_by','decided_at','version'];
  ELSIF TG_TABLE_NAME IN ('grn_header','ses_header','bill_header','note_header',
      'payment_header')
      AND (v_old->>'status') IN ('POSTED','POSTED_BLOCKED','RELEASED',
        'PARTIALLY_PAID','PAID','CLEARED','REVERSED') THEN
    v_allowed := ARRAY['status','version','updated_at','paid_amount_paise',
      'payment_hold','released_by','release_reason','reversed_by_id',
      'advance_balance_paise','cleared_date','voucher_id'];
  ELSIF TG_TABLE_NAME = 'pr_header' AND (v_old->>'status') = 'APPROVED' THEN
    v_allowed := ARRAY['status','version','updated_at','approval_level'];
  ELSIF TG_TABLE_NAME = 'grn_item' THEN
    v_allowed := ARRAY['invoiced_qty','version','updated_at'];
  ELSIF TG_TABLE_NAME = 'ses_item' THEN
    v_allowed := ARRAY['invoiced_qty','version','updated_at'];
  ELSIF TG_TABLE_NAME IN ('bill_item','note_item','payment_alloc') THEN
    v_allowed := ARRAY['version','updated_at','is_deleted'];
  ELSIF TG_TABLE_NAME = 'pr_item' THEN
    v_allowed := ARRAY['ordered_qty','open_qty','status','version','updated_at','is_deleted'];
  ELSE
    RETURN NEW;
  END IF;
  FOR k IN SELECT jsonb_object_keys(v_old) LOOP
    IF NOT (k = ANY(v_allowed)) AND (v_old->k) IS DISTINCT FROM (v_new->k) THEN
      RAISE EXCEPTION 'immutable: % on % cannot change after posting (status %)',
        k, TG_TABLE_NAME, v_old->>'status' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION p2p_guard_po() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable: DELETE on % is forbidden', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'po_header' THEN
   IF (NEW.vendor_id, NEW.branch_id, NEW.currency, NEW.exchange_rate)
         IS DISTINCT FROM (OLD.vendor_id, OLD.branch_id, OLD.currency, OLD.exchange_rate)
     AND (EXISTS (SELECT 1 FROM public.grn_header g WHERE g.po_id = OLD.id
                    AND NOT g.is_deleted AND g.status <> 'REVERSED')
       OR EXISTS (SELECT 1 FROM public.ses_header s WHERE s.po_id = OLD.id
                    AND NOT s.is_deleted AND s.status <> 'REVERSED')
       OR EXISTS (SELECT 1 FROM public.bill_item bi JOIN public.po_item pi
                    ON pi.id = bi.po_item_id WHERE pi.po_id = OLD.id AND NOT bi.is_deleted)
       OR EXISTS (SELECT 1 FROM public.payment_header p WHERE p.po_id = OLD.id
                    AND p.doc_type = 'PAY-ADV' AND NOT p.is_deleted
                    AND p.status <> 'REVERSED')) THEN
    RAISE EXCEPTION 'PO vendor/branch/currency cannot change after downstream documents (T049)'
      USING ERRCODE = '42501';
   END IF;
  END IF;
  IF TG_TABLE_NAME = 'po_item' THEN
    IF NEW.qty < GREATEST(OLD.received_qty, OLD.invoiced_qty) THEN
      RAISE EXCEPTION 'PO qty below received/invoiced qty (T050)' USING ERRCODE = '42501';
    END IF;
    IF OLD.invoiced_qty > 0 AND (NEW.net_price_paise, NEW.price_unit,
        NEW.discount_percent, NEW.freight_paise, NEW.planned_freight_paise,
        NEW.gst_rate_percent, NEW.tax_inclusive)
        IS DISTINCT FROM (OLD.net_price_paise, OLD.price_unit,
        OLD.discount_percent, OLD.freight_paise, OLD.planned_freight_paise,
        OLD.gst_rate_percent, OLD.tax_inclusive) THEN
      RAISE EXCEPTION 'PO price cannot change after billing; use DN/CN/SUB (QA-04)'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['p2p_branches','p2p_vendors','p2p_items','p2p_numbering',
    'p2p_tolerances','p2p_approval_rules','p2p_master_changes','p2p_budgets',
    'pr_header','pr_item','grn_header','grn_item','ses_header','ses_item',
    'ses_measurements','inventory_stock_summary','inventory_ledger',
    'p2p_tds_sections','bill_header','bill_item','bill_tds_breakup',
    'retention_ledger','note_header','note_item','payment_header',
    'payment_alloc','p2p_migration_batches'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_p2p_%s_guard ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_p2p_%s_guard BEFORE UPDATE OR DELETE ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION p2p_guard_row()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['po_header','po_item','po_versions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_p2p_%s_guard ON public.%I', t, t);
    IF t = 'po_versions' THEN
      EXECUTE format('CREATE TRIGGER trg_p2p_%s_guard BEFORE UPDATE OR DELETE ON public.%I '
        || 'FOR EACH ROW EXECUTE FUNCTION p2p_guard_row()', t, t);
    ELSE
      EXECUTE format('CREATE TRIGGER trg_p2p_%s_guard BEFORE UPDATE OR DELETE ON public.%I '
        || 'FOR EACH ROW EXECUTE FUNCTION p2p_guard_po()', t, t);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migrations(version) VALUES (10) ON CONFLICT DO NOTHING;
COMMIT;

-- QA Wave 2 (schema v11): attachments, delegations, bank blind index,
-- audit request-id. app_user SELECT/INSERT only; writes via p2p_sync_row.
BEGIN;
ALTER TABLE p2p_vendors ADD COLUMN IF NOT EXISTS bank_account_hmac text;
CREATE INDEX IF NOT EXISTS idx_p2p_vendors_bank_hmac
  ON p2p_vendors(company_id, bank_account_hmac) WHERE bank_account_hmac IS NOT NULL;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS request_id text;
CREATE TABLE IF NOT EXISTS p2p_attachments (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  doc_type text NOT NULL CHECK (doc_type IN ('PR','PO','GRN','SES','BILL','NOTE','PAYMENT','VENDOR','ITEM')),
  doc_id uuid NOT NULL, filename text NOT NULL, mime_type text NOT NULL
    CHECK (mime_type IN ('application/pdf','image/png','image/jpeg',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256 text NOT NULL, storage_key uuid NOT NULL UNIQUE,
  content_base64 text NOT NULL, uploaded_by uuid,
  request_hash text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_p2p_attachments_doc
  ON p2p_attachments(company_id, doc_type, doc_id) WHERE NOT is_deleted;
CREATE TABLE IF NOT EXISTS p2p_delegations (
  id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  delegator_id uuid NOT NULL, delegate_id uuid NOT NULL,
  doc_types jsonb NOT NULL DEFAULT '["ALL"]'::jsonb,
  actions jsonb NOT NULL DEFAULT '["ALL"]'::jsonb,
  valid_from date NOT NULL, valid_to date NOT NULL CHECK (valid_to >= valid_from),
  reason text, status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  revoked_by uuid, revoked_at timestamptz,
  request_hash text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (delegator_id <> delegate_id)
);
CREATE INDEX IF NOT EXISTS idx_p2p_delegations_delegate
  ON p2p_delegations(company_id, delegate_id, status, valid_from, valid_to);
CREATE OR REPLACE FUNCTION p2p_sync_row(p_table text, p_row jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_allowed text[] := ARRAY['p2p_branches','p2p_vendors','p2p_items','p2p_numbering',
    'p2p_tolerances','p2p_approval_rules','p2p_master_changes','p2p_budgets',
    'pr_header','pr_item','po_header','po_item','po_versions','grn_header','grn_item',
    'ses_header','ses_item','ses_measurements','inventory_stock_summary',
    'inventory_ledger','p2p_tds_sections','bill_header','bill_item',
    'bill_tds_breakup','retention_ledger','note_header','note_item',
    'payment_header','payment_alloc','p2p_migration_batches',
    'p2p_attachments','p2p_delegations'];
  v_id uuid := (p_row->>'id')::uuid;
  v_company uuid := (p_row->>'company_id')::uuid;
  v_existing jsonb; v_cols text; v_updates text; k text;
BEGIN
  IF NOT (p_table = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'p2p_sync_row table not allowed: %', p_table USING ERRCODE = '42501';
  END IF;
  PERFORM public.p2p_assert_session(v_company);
  EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1', p_table)
    INTO v_existing USING v_id;
  IF v_existing IS NOT NULL THEN
    FOREACH k IN ARRAY ARRAY['id','company_id','idempotency_key','request_hash'] LOOP
      IF (p_row ? k) AND (v_existing->k) IS DISTINCT FROM (p_row->k)
         AND NOT (v_existing->k IS NULL AND p_row->k = 'null'::jsonb) THEN
        RAISE EXCEPTION 'immutable column % on % cannot change', k, p_table
          USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  SELECT string_agg(quote_ident(column_name), ','),
         string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ',')
           FILTER (WHERE column_name <> 'id')
    INTO v_cols, v_updates
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table AND p_row ? column_name;
  EXECUTE format(
    'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) '
    || 'ON CONFLICT (id) DO UPDATE SET %s',
    p_table, v_cols, v_cols, p_table, v_updates) USING p_row;
END $$;
REVOKE ALL ON FUNCTION p2p_sync_row(text, jsonb) FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['p2p_attachments','p2p_delegations'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_p2p_%s_guard ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_p2p_%s_guard BEFORE UPDATE OR DELETE ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION p2p_guard_row()', t, t);
  END LOOP;
END $$;
INSERT INTO schema_migrations(version) VALUES (11) ON CONFLICT DO NOTHING;
COMMIT;

-- =====================================================================
-- Schema v12 — Purchase Flow education Phase 1: RFQ + Comparative
-- (dummy/test data only). Idempotent; owner runs via migration path.
-- Wave 1 pattern: app_user gets SELECT/INSERT only (app-role.sql);
-- updates go through p2p_sync_row SECURITY DEFINER.
-- =====================================================================
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS rfq_id uuid;
ALTER TABLE po_header ADD COLUMN IF NOT EXISTS comparative_id uuid;

CREATE TABLE IF NOT EXISTS rfq_header (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid, project_id text,
  number text, tmp_number text,
  date date NOT NULL,
  process_type text NOT NULL DEFAULT 'RFQ'
    CHECK (process_type IN ('RFQ','PROJECT_TRANSFER','DIRECT_PO','AMEND_PO')),
  due_date_submission date,
  from_project_id text, from_godown_id text,
  amend_po_id uuid REFERENCES po_header(id),
  delivery_address text, narration text,
  status text NOT NULL DEFAULT 'DRAFT',
  created_by uuid, submitted_by uuid, approved_by uuid,
  reject_reason text, request_hash text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rfq_item (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  rfq_id uuid NOT NULL REFERENCES rfq_header(id),
  item_no int NOT NULL DEFAULT 1,
  pr_item_id uuid REFERENCES pr_item(id),
  item_id uuid REFERENCES p2p_items(id),
  activity_code text, short_text text NOT NULL,
  brand text, specification text,
  unit text, secondary_unit text, secondary_qty numeric(18,3),
  qty numeric(18,3) NOT NULL CHECK (qty > 0),
  bal_qty numeric(18,3),
  required_date date, remarks text,
  is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rfq_supplier (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  rfq_id uuid NOT NULL REFERENCES rfq_header(id),
  vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  sent_date date, due_date date,
  response_status text NOT NULL DEFAULT 'PENDING',
  is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS comparative_header (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  branch_id uuid,
  rfq_id uuid NOT NULL REFERENCES rfq_header(id),
  number text, tmp_number text,
  date date NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT',
  selected_vendor_id uuid REFERENCES p2p_vendors(id),
  selection_reason text,
  created_by uuid, submitted_by uuid, approved_by uuid,
  reject_reason text, request_hash text, idempotency_key text,
  is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS comparative_item (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  comparative_id uuid NOT NULL REFERENCES comparative_header(id),
  item_no int NOT NULL DEFAULT 1,
  rfq_item_id uuid NOT NULL REFERENCES rfq_item(id),
  vendor_id uuid NOT NULL REFERENCES p2p_vendors(id),
  qty numeric(18,3) NOT NULL CHECK (qty > 0),
  basic_rate_paise bigint NOT NULL,
  discount_percent numeric(9,4) NOT NULL DEFAULT 0,
  rate_paise bigint NOT NULL,
  freight_paise bigint NOT NULL DEFAULT 0,
  loading_paise bigint NOT NULL DEFAULT 0,
  other_paise bigint NOT NULL DEFAULT 0,
  gst_percent numeric(9,4) NOT NULL DEFAULT 0,
  tax_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL DEFAULT 0,
  effective_rate_paise bigint NOT NULL DEFAULT 0,
  payment_days int NOT NULL DEFAULT 0,
  delivery_days int NOT NULL DEFAULT 0,
  is_selected boolean NOT NULL DEFAULT false,
  is_deleted boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rfq_header_company ON rfq_header(company_id, status);
CREATE INDEX IF NOT EXISTS idx_rfq_item_pr ON rfq_item(pr_item_id);
CREATE INDEX IF NOT EXISTS idx_comparative_rfq ON comparative_header(rfq_id);
CREATE INDEX IF NOT EXISTS idx_po_comparative ON po_header(comparative_id);

INSERT INTO schema_migrations (version, note) VALUES
  (12, 'Purchase Flow education Phase 1: rfq_header/item/supplier + comparative_header/item + po rfq/comparative links')
ON CONFLICT (version) DO NOTHING;

/* ===== v13: Purchase Flow education Phase 2 — PR/PO/GRN field controls =====
   Idempotent ADD COLUMN IF NOT EXISTS. app_user already has SELECT/INSERT
   on these tables; updates flow through p2p_sync_row (Wave 1 pattern). */
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS tolerance_limit_percent numeric(9,4) NOT NULL DEFAULT 5;
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS lead_period_days int;
ALTER TABLE p2p_items ADD COLUMN IF NOT EXISTS expiry_item boolean NOT NULL DEFAULT false;

ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS activity_code text;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS brand text;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS est_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS ind_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS extra_received_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS extra_adjust_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS close_pr_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS bal_qty numeric(18,3) NOT NULL DEFAULT 0;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS lead_period_days int;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS required_date date;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS secondary_unit text;
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS secondary_qty numeric(18,3);
ALTER TABLE pr_item ADD COLUMN IF NOT EXISTS estimated_rate_paise bigint NOT NULL DEFAULT 0;

ALTER TABLE po_item ADD COLUMN IF NOT EXISTS activity_code text;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS estimated_rate_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS previous_rate_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS open_flag text NOT NULL DEFAULT 'N' CHECK (open_flag IN ('Y','N'));
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS po_open_till_date date;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS due_on date;
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS purchase_category text NOT NULL DEFAULT 'Material' CHECK (purchase_category IN ('Material','Asset'));
ALTER TABLE po_item ADD COLUMN IF NOT EXISTS close_po_qty numeric(18,3) NOT NULL DEFAULT 0;

ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS form_type text NOT NULL DEFAULT 'GRN' CHECK (form_type IN ('GRN','QC'));
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS eway_bill_date date;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS gate_pass_no text;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS gate_pass_date_time text;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS transporter_name text;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS vehicle_measure_required boolean NOT NULL DEFAULT false;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS length_inches numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS breadth_inches numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS height_inches numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS volume_brass numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS weight_required boolean NOT NULL DEFAULT false;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS in_wt1 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS out_wt1 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS net_wt1 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS in_wt2 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS out_wt2 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS net_wt2 numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS avg_wt numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS grn_weight numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS weight_difference numeric(18,3);
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS allow_wt_difference numeric(18,3) NOT NULL DEFAULT 0.050;
ALTER TABLE grn_header ADD COLUMN IF NOT EXISTS net_wt_difference numeric(18,3);

ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS challan_qty numeric(18,3);
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS secondary_unit text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS secondary_qty numeric(18,3);
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS balance_qty_allowed numeric(18,3);
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS qc_approved_qty numeric(18,3);
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS deviation text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS qc_remarks text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS bin_name text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS godown_code text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS expiry_date date;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS test_report_no text;
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS direct_issue text NOT NULL DEFAULT 'N' CHECK (direct_issue IN ('Y','N'));
ALTER TABLE grn_item ADD COLUMN IF NOT EXISTS grn_stock_qty numeric(18,3);

INSERT INTO schema_migrations (version, note) VALUES
  (13, 'Purchase Flow education Phase 2: PR/PO/GRN field controls + item tolerance/lead/expiry; v12 FK names corrected to p2p_items/p2p_vendors')
ON CONFLICT (version) DO NOTHING;

/* ===== v13 deploy fix (2026-12-22): p2p_sync_row allowlist + guard triggers
   for the v12 RFQ/comparative tables. The v11 definition above predates
   them, so RFQ/comparative saves would have failed with 42501 after
   migration. This block runs on every migrate (idempotent OR REPLACE),
   so databases already at v13 pick it up without a version bump.
   Key columns are id (PK, ON CONFLICT) + company_id (session check),
   same as every other P2P table. */
CREATE OR REPLACE FUNCTION p2p_sync_row(p_table text, p_row jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_allowed text[] := ARRAY['p2p_branches','p2p_vendors','p2p_items','p2p_numbering',
    'p2p_tolerances','p2p_approval_rules','p2p_master_changes','p2p_budgets',
    'pr_header','pr_item','po_header','po_item','po_versions','grn_header','grn_item',
    'ses_header','ses_item','ses_measurements','inventory_stock_summary',
    'inventory_ledger','p2p_tds_sections','bill_header','bill_item',
    'bill_tds_breakup','retention_ledger','note_header','note_item',
    'payment_header','payment_alloc','p2p_migration_batches',
    'p2p_attachments','p2p_delegations',
    'rfq_header','rfq_item','rfq_supplier','comparative_header','comparative_item'];
  v_id uuid := (p_row->>'id')::uuid;
  v_company uuid := (p_row->>'company_id')::uuid;
  v_existing jsonb; v_cols text; v_updates text; k text;
BEGIN
  IF NOT (p_table = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'p2p_sync_row table not allowed: %', p_table USING ERRCODE = '42501';
  END IF;
  PERFORM public.p2p_assert_session(v_company);
  EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1', p_table)
    INTO v_existing USING v_id;
  IF v_existing IS NOT NULL THEN
    FOREACH k IN ARRAY ARRAY['id','company_id','idempotency_key','request_hash'] LOOP
      IF (p_row ? k) AND (v_existing->k) IS DISTINCT FROM (p_row->k)
         AND NOT (v_existing->k IS NULL AND p_row->k = 'null'::jsonb) THEN
        RAISE EXCEPTION 'immutable column % on % cannot change', k, p_table
          USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  SELECT string_agg(quote_ident(column_name), ','),
         string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ',')
           FILTER (WHERE column_name <> 'id')
    INTO v_cols, v_updates
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table AND p_row ? column_name;
  EXECUTE format(
    'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) '
    || 'ON CONFLICT (id) DO UPDATE SET %s',
    p_table, v_cols, v_cols, p_table, v_updates) USING p_row;
END $$;
REVOKE ALL ON FUNCTION p2p_sync_row(text, jsonb) FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rfq_header','rfq_item','rfq_supplier',
    'comparative_header','comparative_item'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_p2p_%s_guard ON public.%I', t, t);
      EXECUTE format('CREATE TRIGGER trg_p2p_%s_guard BEFORE UPDATE OR DELETE ON public.%I '
        || 'FOR EACH ROW EXECUTE FUNCTION p2p_guard_row()', t, t);
    END IF;
  END LOOP;
END $$;
