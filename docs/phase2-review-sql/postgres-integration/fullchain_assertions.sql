-- =============================================================================
-- PROJECT PHOENIX — Full-Chain Phase 1 -> Seed -> M1..M4 -> Runtime Assertions
-- Executed on isolated disposable database AFTER:
--   1. All 5 historical migrations in supabase/migrations/
--   2. Canonical server seed bootstrap (buildSeededDatabase() -> revision=1)
--   3. M1 -> M2 -> M3 -> M4
--   4. 20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql
-- =============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_archived_list text;
  v_archived_count integer;
  v_tbl text;
  v_cnt bigint;
  v_expected_archived CONSTANT text[] := ARRAY[
    'certificates',
    'institutions',
    'interviews',
    'login_rate_limits',
    'mentorship_requests',
    'notifications',
    'project_assignments',
    'project_submissions',
    'projects',
    'student_portfolios',
    'user_roles'
  ];
  v_invalid_rls integer;
  v_invalid_fk integer;
  v_invalid_idx integer;
  v_live_rev bigint;
  v_bak_rev bigint;
  v_live_sha text;
  v_bak_sha text;
  v_accounts_len integer;
  v_students_len integer;
  v_rl5 record;
  v_rl4 jsonb;
  v_cas record;
  v_orig_payload jsonb;
  v_blocked boolean;
  v_inst uuid := '11111111-1111-4111-8111-111111111111';
  v_acc_stu uuid := '44444444-4444-4444-8444-444444444401';
  v_acc_ops uuid := '44444444-4444-4444-8444-444444444411';
  v_uid_stu uuid := '55555555-5555-4555-8555-555555555501';
  v_stu_id uuid := '66666666-6666-4666-8666-666666666601';
  v_rev_res jsonb;
BEGIN
  -- 1. All 11 colliding Phase 1 tables exist in phoenix_v1_archive with 0 rows
  SELECT count(*), string_agg(table_name, ',' ORDER BY table_name)
  INTO v_archived_count, v_archived_list
  FROM information_schema.tables
  WHERE table_schema = 'phoenix_v1_archive';

  IF v_archived_count <> 11 THEN
    RAISE EXCEPTION 'FAIL FC-1: Expected exactly 11 tables in phoenix_v1_archive, found % (%)',
      v_archived_count, COALESCE(v_archived_list, '<none>');
  END IF;

  FOREACH v_tbl IN ARRAY v_expected_archived LOOP
    IF to_regclass(format('phoenix_v1_archive.%I', v_tbl)) IS NULL THEN
      RAISE EXCEPTION 'FAIL FC-1b: Missing archived table phoenix_v1_archive.%', v_tbl;
    END IF;
    IF to_regclass(format('public.%I', v_tbl)) IS NULL THEN
      RAISE EXCEPTION 'FAIL FC-1c: Missing recreated Phase 2 table public.%', v_tbl;
    END IF;
    EXECUTE format('SELECT count(*) FROM phoenix_v1_archive.%I', v_tbl) INTO v_cnt;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL FC-1d: Archived table phoenix_v1_archive.% unexpectedly has % rows', v_tbl, v_cnt;
    END IF;
  END LOOP;

  -- 2. Verify all public tables have RLS enabled & forced
  SELECT count(*) INTO v_invalid_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
  IF v_invalid_rls <> 0 THEN
    RAISE EXCEPTION 'FAIL FC-2: Found % public table(s) without FORCE ROW LEVEL SECURITY', v_invalid_rls;
  END IF;

  -- 3. Verify all constraints & indexes on public tables are valid
  SELECT count(*) INTO v_invalid_fk
  FROM pg_constraint c
  JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE n.nspname = 'public'
    AND NOT c.convalidated;
  IF v_invalid_fk <> 0 THEN
    RAISE EXCEPTION 'FAIL FC-3a: Found % unvalidated constraints in public schema', v_invalid_fk;
  END IF;

  SELECT count(*) INTO v_invalid_idx
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND (NOT i.indisvalid OR NOT i.indisready);
  IF v_invalid_idx <> 0 THEN
    RAISE EXCEPTION 'FAIL FC-3b: Found % invalid/unready indexes in public schema', v_invalid_idx;
  END IF;

  -- 4. Canonical seed preservation & M1 SHA-256 backup parity
  SELECT ps.revision, encode(sha256(convert_to(ps.payload::text, 'UTF8')), 'hex'), ps.payload,
         jsonb_array_length(ps.payload->'accounts'), jsonb_array_length(ps.payload->'students')
  INTO v_live_rev, v_live_sha, v_orig_payload, v_accounts_len, v_students_len
  FROM public.phoenix_state ps
  WHERE ps.id = 'main';

  SELECT psa.source_revision, psa.payload_sha256
  INTO v_bak_rev, v_bak_sha
  FROM public.phoenix_state_archive psa
  WHERE psa.snapshot_tag = 'pre_phase2_baseline';

  IF v_live_rev <> 1 OR v_bak_rev <> 1 OR v_live_sha IS DISTINCT FROM v_bak_sha THEN
    RAISE EXCEPTION 'FAIL FC-4a: Canonical seed parity mismatch (live rev=%, bak rev=%)', v_live_rev, v_bak_rev;
  END IF;
  IF COALESCE(v_accounts_len, 0) < 5 OR COALESCE(v_students_len, 0) < 5 THEN
    RAISE EXCEPTION 'FAIL FC-4b: Canonical seed payload unexpectedly small (accounts=%, students=%)', v_accounts_len, v_students_len;
  END IF;

  -- 5. Verify login_rate_limits complete column, type, nullability, default, constraint & index contract
  SELECT count(*) INTO v_cnt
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
    );
  IF v_cnt <> 7 THEN
    RAISE EXCEPTION 'FAIL FC-5a: public.login_rate_limits missing expected column contract (found % of 7)', v_cnt;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.login_rate_limits'::regclass AND contype = 'p'
  ) OR (
    SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.login_rate_limits'::regclass AND contype = 'c'
  ) < 2 THEN
    RAISE EXCEPTION 'FAIL FC-5c: public.login_rate_limits missing primary key or CHECK constraints';
  END IF;

  IF to_regclass('public.login_rate_limits_expires_idx') IS NULL
     OR to_regclass('public.login_rate_limits_scope_updated_idx') IS NULL THEN
    RAISE EXCEPTION 'FAIL FC-5b: Missing runtime indexes on public.login_rate_limits after full chain';
  END IF;

  -- 6. Seed minimal normalized rows and verify RLS, triggers, RPCs, rate limits & concurrency
  INSERT INTO public.institutions (id, name, type, city, state)
  VALUES (v_inst, 'Full-Chain Pilot Institute', 'university', 'Guwahati', 'Assam');

  INSERT INTO public.accounts (id, auth_user_id, email, full_name, primary_role, institution_id, is_active, is_demo)
  VALUES
    (v_acc_stu, v_uid_stu, 'fullchain.stu@alpha.edu', 'Full Chain Student', 'student', v_inst, true, false),
    (v_acc_ops, NULL, 'ops@phoenix.platform', 'Platform Ops', 'admin', NULL, true, false);

  INSERT INTO public.platform_admins (account_id, can_replay_outbox, can_commit_global_rollback, granted_reason, is_active)
  VALUES (v_acc_ops, true, true, 'Full-chain integration verification', true);

  INSERT INTO public.students (
    id, legacy_id, account_id, institution_id, full_name, class_label, stage_id,
    date_of_birth, dob_verified, is_adult_eligible, consent_recruiter_discovery, email, is_active, is_demo
  )
  VALUES (
    v_stu_id, 'fc-stu-1', v_acc_stu, v_inst, 'Full Chain Student', 'B.Tech Year 4', 'stage_5_career_prep',
    (CURRENT_DATE - INTERVAL '21 years')::date, true, true, true, 'fullchain.stu@alpha.edu', true, false
  );

  -- Verify authenticated column lockout & RPC isolation
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_uid_stu::text, true);

  v_blocked := false;
  BEGIN
    PERFORM dob_verified FROM public.students WHERE id = v_stu_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL FC-6a: authenticated read protected students.dob_verified';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.login_rate_limits;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL FC-6b: authenticated accessed public.login_rate_limits';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.write_phoenix_state_if_revision(1, 2, v_orig_payload);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL FC-6c: authenticated executed write_phoenix_state_if_revision';
  END IF;

  RESET ROLE;
  SET LOCAL ROLE service_role;

  -- Verify EVERY canonical application rate-limit scope works cleanly via 5-arg runtime RPC and invalid scopes reject (23514)
  DECLARE
    v_scope text;
    v_valid_scopes CONSTANT text[] := ARRAY[
      'login', 'forgot_password', 'reset_password', 'guardian_invite', 'verification', 'api'
    ];
    v_legacy_rejected boolean := false;
  BEGIN
    FOREACH v_scope IN ARRAY v_valid_scopes LOOP
      SELECT * INTO v_rl5 FROM public.check_and_record_rate_limit('fc-scope-' || v_scope, v_scope, 2, 300, 300);
      IF NOT v_rl5.allowed OR v_rl5.attempt_count <> 1 THEN
        RAISE EXCEPTION 'FAIL FC-7s: 5-arg runtime rate limiter failed for scope %', v_scope;
      END IF;
      PERFORM public.reset_rate_limit_bucket('fc-scope-' || v_scope);
    END LOOP;

    BEGIN
      PERFORM * FROM public.check_and_record_rate_limit('fc-bad-email-verif', 'email_verification', 2, 300, 300);
    EXCEPTION WHEN check_violation THEN
      v_legacy_rejected := true;
    END;
    IF NOT v_legacy_rejected THEN
      RAISE EXCEPTION 'FAIL FC-7t: expected email_verification scope to fail CHECK constraint with check_violation';
    END IF;
  END;

  -- Verify BOTH 5-arg runtime check_and_record_rate_limit and 4-arg Phase 2 overload
  SELECT * INTO v_rl5 FROM public.check_and_record_rate_limit('fc-runtime-bucket', 'login', 2, 300, 300);
  IF NOT v_rl5.allowed OR v_rl5.attempt_count <> 1 THEN
    RAISE EXCEPTION 'FAIL FC-7a: 5-arg runtime rate limiter failed attempt 1';
  END IF;
  SELECT * INTO v_rl5 FROM public.check_and_record_rate_limit('fc-runtime-bucket', 'login', 2, 300, 300);
  SELECT * INTO v_rl5 FROM public.check_and_record_rate_limit('fc-runtime-bucket', 'login', 2, 300, 300);
  IF v_rl5.allowed THEN
    RAISE EXCEPTION 'FAIL FC-7b: 5-arg runtime rate limiter failed to block attempt 3';
  END IF;

  v_rl4 := public.check_and_record_rate_limit('fc-p2-bucket', 2, 300, 300);
  v_rl4 := public.check_and_record_rate_limit('fc-p2-bucket', 2, 300, 300);
  v_rl4 := public.check_and_record_rate_limit('fc-p2-bucket', 2, 300, 300);
  IF COALESCE((v_rl4->>'allowed')::boolean, true) <> false THEN
    RAISE EXCEPTION 'FAIL FC-7c: 4-arg Phase 2 rate limiter failed to block attempt 3';
  END IF;

  -- Verify optimistic concurrency on phoenix_state
  SELECT * INTO v_cas FROM public.write_phoenix_state_if_revision(999, 1000, v_orig_payload);
  IF v_cas.applied OR v_cas.current_revision <> 1 THEN
    RAISE EXCEPTION 'FAIL FC-8a: write_phoenix_state_if_revision applied with stale expected_revision=999';
  END IF;

  SELECT * INTO v_cas FROM public.write_phoenix_state_if_revision(1, 2, v_orig_payload);
  IF NOT v_cas.applied OR v_cas.current_revision <> 2 THEN
    RAISE EXCEPTION 'FAIL FC-8b: write_phoenix_state_if_revision failed valid transition 1 -> 2';
  END IF;

  -- Verify consent withdrawal + reverse projection work cleanly on the full-chain DB
  PERFORM public.withdraw_recruiter_consent_atomic(v_stu_id, v_acc_stu, 'fc-ip', 'Full-chain test consent withdrawal');
  v_rev_res := public.commit_reverse_projection_atomic(
    2,
    3,
    jsonb_set(v_orig_payload, '{revision}', '3'::jsonb),
    '[]'::jsonb,
    '[]'::jsonb,
    v_acc_ops,
    'Full-chain reverse projection check'
  );
  IF (v_rev_res->>'revision')::bigint <> 3 THEN
    RAISE EXCEPTION 'FAIL FC-8c: full-chain commit_reverse_projection_atomic failed to reach revision 3';
  END IF;

  RESET ROLE;
  RAISE NOTICE 'ALL_FULLCHAIN_PG17_ASSERTIONS_PASSED';
END $$;
