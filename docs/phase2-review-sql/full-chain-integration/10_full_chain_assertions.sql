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
  -- Verify complete public.login_rate_limits column, default, constraint & index contract
  IF (
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'login_rate_limits'
      AND (
        (column_name = 'bucket_key' AND data_type = 'text' AND is_nullable = 'NO')
        OR (column_name = 'scope' AND data_type = 'text' AND is_nullable = 'NO' AND column_default LIKE '''login''%')
        OR (column_name = 'attempt_count' AND data_type = 'integer' AND is_nullable = 'NO' AND column_default = '0')
        OR (column_name = 'window_started_at' AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default = 'now()')
        OR (column_name = 'blocked_until' AND data_type = 'timestamp with time zone' AND is_nullable = 'YES')
        OR (column_name = 'expires_at' AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default IS NOT NULL)
        OR (column_name = 'updated_at' AND data_type = 'timestamp with time zone' AND is_nullable = 'NO' AND column_default = 'now()')
      )
  ) <> 7 THEN
    RAISE EXCEPTION 'public.login_rate_limits column/nullability/default contract mismatch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.login_rate_limits'::regclass AND contype = 'p'
  ) OR (
    SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.login_rate_limits'::regclass AND contype = 'c'
  ) < 2 THEN
    RAISE EXCEPTION 'public.login_rate_limits primary key or check constraints missing';
  END IF;
  IF to_regclass('public.login_rate_limits_expires_idx') IS NULL
     OR to_regclass('public.login_rate_limits_scope_updated_idx') IS NULL THEN
    RAISE EXCEPTION 'public.login_rate_limits runtime indexes missing';
  END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.phoenix_state'::regclass) THEN
    RAISE EXCEPTION 'phoenix_state must retain enabled and forced RLS';
  END IF;
END $$;

-- Functional verification of runtime scope/attempt_count/attempt constraints & RPC execution as service_role
DO $$
DECLARE
  v_rl record;
  v_constraint_rejected boolean := false;
BEGIN
  SET LOCAL ROLE service_role;
  -- Verify EVERY canonical application rate-limit scope succeeds and invalid scope triggers check_violation (23514)
  DECLARE
    v_scope text;
    v_valid_scopes CONSTANT text[] := ARRAY[
      'login', 'forgot_password', 'reset_password', 'guardian_invite', 'verification', 'api'
    ];
    v_email_verification_rejected boolean := false;
  BEGIN
    FOREACH v_scope IN ARRAY v_valid_scopes LOOP
      SELECT * INTO v_rl FROM public.check_and_record_rate_limit('fullchain-scope-' || v_scope, v_scope, 2, 300, 300);
      IF NOT v_rl.allowed OR v_rl.attempt_count <> 1 THEN
        RAISE EXCEPTION '5-arg check_and_record_rate_limit failed for scope %', v_scope;
      END IF;
      IF (SELECT scope FROM public.login_rate_limits WHERE bucket_key = 'fullchain-scope-' || v_scope) <> v_scope THEN
        RAISE EXCEPTION 'login_rate_limits scope mismatch for %', v_scope;
      END IF;
      PERFORM public.reset_rate_limit_bucket('fullchain-scope-' || v_scope);
    END LOOP;

    BEGIN
      PERFORM * FROM public.check_and_record_rate_limit('fullchain-bad-email-verif', 'email_verification', 2, 300, 300);
    EXCEPTION WHEN check_violation THEN
      v_email_verification_rejected := true;
    END;
    IF NOT v_email_verification_rejected THEN
      RAISE EXCEPTION 'Expected unaligned scope email_verification to trigger SQL check_violation';
    END IF;
  END;

  SELECT * INTO v_rl FROM public.check_and_record_rate_limit('fullchain-smoke-rl', 'forgot_password', 2, 300, 300);
  IF NOT v_rl.allowed OR v_rl.attempt_count <> 1 THEN
    RAISE EXCEPTION '5-arg check_and_record_rate_limit failed on attempt 1';
  END IF;
  IF (SELECT scope FROM public.login_rate_limits WHERE bucket_key = 'fullchain-smoke-rl') <> 'forgot_password'
     OR (SELECT expires_at > now() FROM public.login_rate_limits WHERE bucket_key = 'fullchain-smoke-rl') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'login_rate_limits row missing expected scope or future expires_at';
  END IF;

  BEGIN
    INSERT INTO public.login_rate_limits (bucket_key, scope, expires_at)
    VALUES ('bad-scope-test', 'invalid_scope', now() + interval '1 minute');
  EXCEPTION WHEN check_violation THEN
    v_constraint_rejected := true;
  END;
  IF NOT v_constraint_rejected THEN
    RAISE EXCEPTION 'login_rate_limits CHECK constraint failed to reject invalid scope';
  END IF;

  PERFORM public.reset_rate_limit_bucket('fullchain-smoke-rl');
  RESET ROLE;
END $$;

SELECT 'FULL_CHAIN_SMOKE_PASS' AS result,
       (SELECT count(*) FROM information_schema.tables WHERE table_schema='public') AS public_table_count,
       (SELECT count(*) FROM public.phoenix_state_archive) AS archived_state_rows,
       (SELECT count(*) FROM public.audit_logs_v1_backup) AS archived_audit_rows;
