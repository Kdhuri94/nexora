-- Nexora least-privilege application role.
-- Run ONCE as the database OWNER (Render default user), after schema.sql:
--   psql "$OWNER_DATABASE_URL" -v app_password='STRONG_RANDOM_PASSWORD' -f server/db/app-role.sql
-- Then set the web service DATABASE_URL to the app_user URL, NOT the owner URL.
-- Owner can DISABLE/DROP triggers; app_user cannot, so immutability holds
-- even if the app server is compromised.
-- Never commit the real password; pass it only via the psql variable / env.

SELECT set_config('nexora.app_password', :'app_password', false) AS _pw \gset
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    EXECUTE format('CREATE ROLE app_user LOGIN PASSWORD %L',
                   current_setting('nexora.app_password'));
  ELSE
    EXECUTE format('ALTER ROLE app_user WITH LOGIN PASSWORD %L',
                   current_setting('nexora.app_password'));
  END IF;
END $$;

-- No schema-changing rights.
REVOKE ALL ON SCHEMA public FROM app_user;
GRANT USAGE ON SCHEMA public TO app_user;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Append-only books: read + insert only. No UPDATE/DELETE, ever.
REVOKE ALL ON journal_lines, audit_log FROM app_user;
GRANT SELECT, INSERT ON journal_lines, audit_log TO app_user;

-- Vouchers: insert new, read; status transitions only via column grant
-- (Draft -> Posted/Reversed). Posted-row fields still protected by trigger.
REVOKE ALL ON vouchers FROM app_user;
GRANT SELECT, INSERT ON vouchers TO app_user;
GRANT UPDATE (status, approved_by, reversed_by, reversal_of) ON vouchers TO app_user;

-- Masters / reference data the app maintains.
GRANT SELECT, INSERT, UPDATE ON companies, ledgers, accounting_periods,
  master_change_requests, masters TO app_user;
-- Users: app reads for auth, inserts new users, updates password/lockout fields.
GRANT SELECT, INSERT, UPDATE ON users TO app_user;
GRANT SELECT, INSERT ON revoked_tokens TO app_user;
GRANT SELECT ON schema_migrations TO app_user;

-- Sequences (identity columns) for inserts.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;

-- Explicitly no DELETE anywhere for the app role.
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM app_user;

-- P2 masters/config: app maintains rows, never deletes (soft delete only).
GRANT SELECT, INSERT, UPDATE ON p2p_branches, p2p_vendors, p2p_items, p2p_numbering,
  p2p_tolerances, p2p_approval_rules, p2p_master_changes TO app_user;
REVOKE DELETE ON p2p_branches, p2p_vendors, p2p_items, p2p_numbering,
  p2p_tolerances, p2p_approval_rules, p2p_master_changes FROM app_user;

-- P3 documents: app maintains draft/status, never deletes.
GRANT SELECT, INSERT, UPDATE ON p2p_budgets, pr_header, pr_item, po_header, po_item, po_versions TO app_user;
REVOKE DELETE ON p2p_budgets, pr_header, pr_item, po_header, po_item, po_versions FROM app_user;

-- P4 documents/inventory: app maintains draft/status, never deletes.
GRANT SELECT, INSERT, UPDATE ON grn_header, grn_item, ses_header, ses_item,
  ses_measurements, inventory_stock_summary, inventory_ledger TO app_user;
REVOKE DELETE ON grn_header, grn_item, ses_header, ses_item,
  ses_measurements, inventory_stock_summary, inventory_ledger FROM app_user;

-- P5 tables (schema v7)
GRANT SELECT,INSERT,UPDATE ON p2p_tds_sections, bill_header, bill_item, bill_tds_breakup, retention_ledger TO app_user;
REVOKE DELETE ON p2p_tds_sections, bill_header, bill_item, bill_tds_breakup, retention_ledger FROM app_user;

-- v8 P6 notes/payments: app_user SELECT/INSERT/UPDATE, never DELETE
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_user') THEN
  EXECUTE 'GRANT SELECT,INSERT,UPDATE ON note_header,note_item,payment_header,payment_alloc TO app_user';
  EXECUTE 'REVOKE DELETE ON note_header,note_item,payment_header,payment_alloc FROM app_user';
END IF; END $$;
-- P8 legacy migration batches
DO $$ BEGIN
  IF to_regclass('public.p2p_migration_batches') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT,INSERT,UPDATE ON p2p_migration_batches TO app_user';
    EXECUTE 'REVOKE DELETE ON p2p_migration_batches FROM app_user';
  END IF;
END $$;

-- ===== Wave 1 QA-01/QA-09: P2P tables are SELECT/INSERT only for app_user.
-- All updates go through SECURITY DEFINER p2p_sync_row (schema v10) with
-- session company/user checks; posted rows are trigger-immutable.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['p2p_branches','p2p_vendors','p2p_items','p2p_numbering',
    'p2p_tolerances','p2p_approval_rules','p2p_master_changes','p2p_budgets',
    'pr_header','pr_item','po_header','po_item','po_versions','grn_header','grn_item',
    'ses_header','ses_item','ses_measurements','inventory_stock_summary',
    'inventory_ledger','p2p_tds_sections','bill_header','bill_item',
    'bill_tds_breakup','retention_ledger','note_header','note_item',
    'payment_header','payment_alloc','p2p_migration_batches','p2p_attachments','p2p_delegations'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM app_user', t);
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO app_user', t);
      EXECUTE format('REVOKE UPDATE, DELETE ON public.%I FROM app_user', t);
    END IF;
  END LOOP;
  IF to_regprocedure('public.p2p_sync_row(text,jsonb)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.p2p_sync_row(text,jsonb) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.p2p_sync_row(text,jsonb) TO app_user';
  END IF;
  IF to_regprocedure('public.p2p_assert_session(uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.p2p_assert_session(uuid) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.p2p_assert_session(uuid) TO app_user';
  END IF;
END $$;

-- Schema v12 tables: Wave 1 pattern (SELECT/INSERT only; updates via p2p_sync_row).
DO $$
BEGIN
  IF to_regclass('public.rfq_header') IS NOT NULL THEN
    GRANT SELECT, INSERT ON rfq_header, rfq_item, rfq_supplier,
      comparative_header, comparative_item TO app_user;
    REVOKE UPDATE, DELETE ON rfq_header, rfq_item, rfq_supplier,
      comparative_header, comparative_item FROM app_user;
  END IF;
  -- schema.sql redefines p2p_sync_row (v13 deploy fix); re-grant execute
  -- explicitly so app_user can always call the current definition.
  IF to_regprocedure('public.p2p_sync_row(text,jsonb)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.p2p_sync_row(text,jsonb) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.p2p_sync_row(text,jsonb) TO app_user';
  END IF;
END $$;
