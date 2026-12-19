-- Nexora server schema (PostgreSQL 14+). Money = integer paise (bigint).
-- F-01/F-04/F-24/F-25 Round 2. Apply: psql "$DATABASE_URL" -f server/db/schema.sql
BEGIN;
-- Migration bookkeeping: applied by MIGRATE_DATABASE_URL (owner) only.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES (1),(2) ON CONFLICT DO NOTHING;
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
