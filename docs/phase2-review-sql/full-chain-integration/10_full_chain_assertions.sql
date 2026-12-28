\set ON_ERROR_STOP on
DO $$
DECLARE
  v_payload jsonb;
  v_revision bigint;
BEGIN
  SELECT payload, revision INTO v_payload, v_revision
  FROM public.phoenix_state WHERE id = 'main';
  IF v_payload IS NULL OR v_revision <> 1 THEN
    RAISE EXCEPTION 'Canonical seed bootstrap missing or unexpected revision';
  END IF;
  IF jsonb_typeof(v_payload->'students') <> 'array'
     OR jsonb_typeof(v_payload->'projects') <> 'array' THEN
    RAISE EXCEPTION 'Canonical seed payload failed structural assertions';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.phoenix_state_archive WHERE snapshot_tag = 'pre_phase2_baseline') THEN
    RAISE EXCEPTION 'M1 archive snapshot missing';
  END IF;
  IF (SELECT source_revision FROM public.phoenix_state_archive WHERE snapshot_tag = 'pre_phase2_baseline') <> 1 THEN
    RAISE EXCEPTION 'M1 archive revision parity failed';
  END IF;
  IF to_regclass('phoenix_v1_archive.institutions') IS NULL
     OR to_regclass('public.institutions') IS NULL THEN
    RAISE EXCEPTION 'M2 legacy archive/new normalized institutions table check failed';
  END IF;
  IF to_regclass('public.migration_sync_outbox') IS NULL
     OR to_regclass('public.migration_sync_checkpoints') IS NULL THEN
    RAISE EXCEPTION 'M2 normalized outbox/checkpoint tables missing';
  END IF;
  IF to_regprocedure('public.write_phoenix_state_if_revision(bigint,bigint,jsonb,timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'M4 atomic state RPC missing';
  END IF;
  IF to_regclass('public.login_rate_limits') IS NULL
     OR to_regprocedure('public.check_and_record_rate_limit(text,text,integer,integer,integer)') IS NULL THEN
    RAISE EXCEPTION 'Runtime rate-limit table/RPC missing';
  END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.phoenix_state'::regclass) THEN
    RAISE EXCEPTION 'phoenix_state must retain enabled and forced RLS';
  END IF;
END $$;

SELECT 'FULL_CHAIN_SMOKE_PASS' AS result,
       (SELECT count(*) FROM information_schema.tables WHERE table_schema='public') AS public_table_count,
       (SELECT count(*) FROM public.phoenix_state_archive) AS archived_state_rows,
       (SELECT count(*) FROM public.audit_logs_v1_backup) AS archived_audit_rows;
