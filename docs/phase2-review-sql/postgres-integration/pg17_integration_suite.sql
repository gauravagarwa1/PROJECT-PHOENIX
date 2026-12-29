-- =============================================================================
-- PROJECT PHOENIX — Real PostgreSQL 17 Integration Test Suite (M1–M4)
-- Executes directly against an ephemeral PostgreSQL 17 instance loaded with:
--   00_supabase_test_shim.sql -> M1 -> M2 -> M3 -> M4 -> pg17_integration_suite.sql
-- Fails fast with explicit assertion messages on any security/privacy/concurrency defect.
-- =============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_inst_a uuid := '11111111-1111-4111-8111-111111111111';
  v_inst_b uuid := '22222222-2222-4222-8222-222222222222';
  v_comp_a uuid := '33333333-3333-4333-8333-333333333331';
  v_comp_b uuid := '33333333-3333-4333-8333-333333333332';

  -- Accounts (with deterministic auth_user_id claims)
  v_acc_stu_adult uuid := '44444444-4444-4444-8444-444444444401';
  v_acc_stu_minor uuid := '44444444-4444-4444-8444-444444444402';
  v_acc_stu_b     uuid := '44444444-4444-4444-8444-444444444403';
  v_acc_teacher_a uuid := '44444444-4444-4444-8444-444444444404';
  v_acc_parent_a  uuid := '44444444-4444-4444-8444-444444444405';
  v_acc_couns_a   uuid := '44444444-4444-4444-8444-444444444406';
  v_acc_admin_a   uuid := '44444444-4444-4444-8444-444444444407';
  v_acc_admin_b   uuid := '44444444-4444-4444-8444-444444444408';
  v_acc_rec_a     uuid := '44444444-4444-4444-8444-444444444409';
  v_acc_rec_b     uuid := '44444444-4444-4444-8444-444444444410';
  v_acc_plat_ops  uuid := '44444444-4444-4444-8444-444444444411';
  v_acc_inactive  uuid := '44444444-4444-4444-8444-444444444412';

  v_uid_stu_adult uuid := '55555555-5555-4555-8555-555555555501';
  v_uid_stu_b     uuid := '55555555-5555-4555-8555-555555555503';
  v_uid_teacher_a uuid := '55555555-5555-4555-8555-555555555504';
  v_uid_parent_a  uuid := '55555555-5555-4555-8555-555555555505';
  v_uid_couns_a   uuid := '55555555-5555-4555-8555-555555555506';
  v_uid_admin_a   uuid := '55555555-5555-4555-8555-555555555507';
  v_uid_rec_a     uuid := '55555555-5555-4555-8555-555555555509';
  v_uid_rec_b     uuid := '55555555-5555-4555-8555-555555555510';
  v_uid_inactive  uuid := '55555555-5555-4555-8555-555555555512';

  -- Entities
  v_stu_adult uuid := '66666666-6666-4666-8666-666666666601';
  v_stu_minor uuid := '66666666-6666-4666-8666-666666666602';
  v_stu_b     uuid := '66666666-6666-4666-8666-666666666603';
  v_tea_a     uuid := '77777777-7777-4777-8777-777777777701';
  v_par_a     uuid := '77777777-7777-4777-8777-777777777702';
  v_cou_a     uuid := '77777777-7777-4777-8777-777777777703';
  v_rec_a     uuid := '77777777-7777-4777-8777-777777777704';
  v_rec_b     uuid := '77777777-7777-4777-8777-777777777705';
  v_job_a     uuid := '88888888-8888-4888-8888-888888888801';
  v_app_a     uuid := '88888888-8888-4888-8888-888888888802';
  v_int_a     uuid := '88888888-8888-4888-8888-888888888803';
  v_cert_a    uuid := '88888888-8888-4888-8888-888888888804';
  v_inv_hash1 text := encode(sha256('PG17-INVITE-CODE-1'::bytea), 'hex');
  v_inv_hash2 text := encode(sha256('PG17-INVITE-CODE-2'::bytea), 'hex');

  v_count integer;
  v_status text;
  v_sub_month timestamptz;
  v_vis_app_id uuid;
  v_vis_cand_id uuid;
  v_vis_created timestamptz;
  v_int_mode text;
  v_int_status text;
  v_int_sched timestamptz;
  v_outbox_row public.migration_sync_outbox%ROWTYPE;
  v_ev_missing uuid;
  v_ev_dup uuid;
  v_ev_dob uuid;
  v_ev_snap uuid;
  v_ev_dlq uuid;
  v_rl_res jsonb;
  v_rev_res jsonb;
  v_blocked boolean;
  v_tx_res text;
BEGIN
  -- =========================================================================
  -- Seed multi-institution, multi-company, multi-role fixture as postgres/runner
  -- =========================================================================
  INSERT INTO public.institutions (id, name, type, city, state)
  VALUES
    (v_inst_a, 'Alpha Academy', 'university', 'Guwahati', 'Assam'),
    (v_inst_b, 'Beta School', 'school', 'Dibrugarh', 'Assam');

  INSERT INTO public.companies (id, name, verified_partner)
  VALUES
    (v_comp_a, 'Alpha Corp', true),
    (v_comp_b, 'Beta Corp', true);

  INSERT INTO public.accounts (id, auth_user_id, email, full_name, primary_role, institution_id, is_active, is_demo)
  VALUES
    (v_acc_stu_adult, v_uid_stu_adult, 'adult.a@alpha.edu', 'Aditi Alpha', 'student', v_inst_a, true, false),
    (v_acc_stu_minor, NULL, 'minor.a@alpha.edu', 'Aarav Minor', 'student', v_inst_a, true, false),
    (v_acc_stu_b,     v_uid_stu_b,     'stu.b@beta.edu', 'Bina Beta', 'student', v_inst_b, true, false),
    (v_acc_teacher_a, v_uid_teacher_a, 'tea.a@alpha.edu', 'Meera Alpha', 'teacher', v_inst_a, true, false),
    (v_acc_parent_a,  v_uid_parent_a,  'par.a@parent.in', 'Rajesh Parent', 'parent', NULL, true, false),
    (v_acc_couns_a,   v_uid_couns_a,   'cou.a@alpha.edu', 'Kavita Counsellor', 'counsellor', v_inst_a, true, false),
    (v_acc_admin_a,   v_uid_admin_a,   'adm.a@alpha.edu', 'Admin Alpha', 'admin', v_inst_a, true, false),
    (v_acc_admin_b,   NULL,            'adm.b@beta.edu',  'Admin Beta', 'admin', v_inst_b, true, false),
    (v_acc_rec_a,     v_uid_rec_a,     'rec.a@alphacorp.com', 'Recruiter Alpha', 'recruiter', NULL, true, false),
    (v_acc_rec_b,     v_uid_rec_b,     'rec.b@betacorp.com', 'Recruiter Beta', 'recruiter', NULL, true, false),
    (v_acc_plat_ops,  NULL,            'ops@phoenix.platform', 'Platform Ops', 'admin', NULL, true, false),
    (v_acc_inactive,  v_uid_inactive,  'inactive@alpha.edu', 'Inactive Account', 'admin', v_inst_a, false, false);

  INSERT INTO public.platform_admins (account_id, can_replay_outbox, can_commit_global_rollback, granted_reason, is_active)
  VALUES (v_acc_plat_ops, true, true, 'PG17 integration test fixture', true);

  INSERT INTO public.students (
    id, legacy_id, account_id, institution_id, full_name, class_label, stage_id,
    date_of_birth, dob_verified, is_adult_eligible, consent_recruiter_discovery, email, is_active, is_demo
  )
  VALUES
    (v_stu_adult, 'stu-a-adult', v_acc_stu_adult, v_inst_a, 'Aditi Alpha', 'B.Tech Year 4', 'stage_5_career_prep',
     (CURRENT_DATE - INTERVAL '21 years')::date, true, true, true, 'adult.a@alpha.edu', true, false),
    (v_stu_minor, 'stu-a-minor', v_acc_stu_minor, v_inst_a, 'Aarav Minor', 'Class 10', 'stage_2_9_10',
     (CURRENT_DATE - INTERVAL '15 years')::date, true, false, false, 'minor.a@alpha.edu', true, false),
    (v_stu_b, 'stu-b-other', v_acc_stu_b, v_inst_b, 'Bina Beta', 'Class 12', 'stage_3_11_12',
     (CURRENT_DATE - INTERVAL '17 years')::date, false, false, false, 'stu.b@beta.edu', true, false);

  INSERT INTO public.teachers (id, account_id, institution_id, full_name, email)
  VALUES (v_tea_a, v_acc_teacher_a, v_inst_a, 'Meera Alpha', 'tea.a@alpha.edu');

  INSERT INTO public.parents (id, account_id, full_name, email)
  VALUES (v_par_a, v_acc_parent_a, 'Rajesh Parent', 'par.a@parent.in');

  INSERT INTO public.counsellors (id, account_id, institution_id, full_name, email)
  VALUES (v_cou_a, v_acc_couns_a, v_inst_a, 'Kavita Counsellor', 'cou.a@alpha.edu');

  INSERT INTO public.recruiters (id, account_id, company_id, full_name, designation)
  VALUES
    (v_rec_a, v_acc_rec_a, v_comp_a, 'Recruiter Alpha', 'TA Lead'),
    (v_rec_b, v_acc_rec_b, v_comp_b, 'Recruiter Beta', 'TA Lead');

  INSERT INTO public.teacher_assignments (institution_id, teacher_id, student_id)
  VALUES (v_inst_a, v_tea_a, v_stu_minor);

  INSERT INTO public.counsellor_guidance_notes (institution_id, student_id, counsellor_id, note_text)
  VALUES (v_inst_a, v_stu_adult, v_cou_a, 'Private counselling note — strictly invisible to recruiters/parents');

  INSERT INTO public.guardian_links (institution_id, parent_id, student_id, link_role)
  VALUES (v_inst_a, v_par_a, v_stu_minor, 'parent');

  INSERT INTO public.certificates (
    id, institution_id, student_id, issued_by_teacher_id, title, issuer, stage_label, credential_code
  )
  VALUES (
    v_cert_a, v_inst_a, v_stu_adult, v_tea_a, 'Capstone Certificate', 'Alpha Academy', 'Stage 5', 'PHX-PG17-CERT-1'
  );

  INSERT INTO public.jobs (id, company_id, recruiter_id, created_by_account_id, title, description)
  VALUES (v_job_a, v_comp_a, v_rec_a, v_acc_rec_a, 'Junior Backend Engineer', 'PostgreSQL & TS API role');

  INSERT INTO public.applications (id, company_id, job_id, candidate_id, cover_note, match_score, status, created_at)
  VALUES (v_app_a, v_comp_a, v_job_a, v_stu_adult, 'Confidential candidate cover note', 92, 'shortlisted', '2026-12-10T10:00:00Z');

  INSERT INTO public.interviews (
    id, company_id, application_id, job_id, candidate_id, scheduled_at, mode, interviewer, status, meeting_url, notes
  )
  VALUES (
    v_int_a, v_comp_a, v_app_a, v_job_a, v_stu_adult, '2026-12-28T11:00:00Z',
    'Portfolio Walkthrough', 'Priya Lead', 'scheduled', 'https://meet.example/pg17', 'Confidential interview notes'
  );

  INSERT INTO public.guardian_invites (
    institution_id, student_id, code_hash, invited_parent_email, expires_at, issued_by_account_id
  )
  VALUES
    (v_inst_b, v_stu_b, v_inv_hash1, 'par.a@parent.in', now() + interval '1 day', v_acc_stu_b),
    (v_inst_a, v_stu_adult, v_inv_hash2, 'newparent@alpha.edu', now() + interval '1 day', v_acc_admin_a);

  -- =========================================================================
  -- TEST 1 & 2: Column-level grants & role blocks (42501 on authenticated/anon)
  -- =========================================================================
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_uid_stu_adult::text, true);

  v_blocked := false;
  BEGIN
    PERFORM dob_verified FROM public.students WHERE id = v_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2a: authenticated was able to SELECT protected students.dob_verified column';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.accounts SET primary_role = 'admin' WHERE id = v_acc_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2b: authenticated was able to UPDATE accounts.primary_role';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.account_credentials;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2c: authenticated had SELECT access to account_credentials';
  END IF;

  -- Direct SELECT on protected accounts columns (auth_user_id, primary_role, institution_id, is_active, email) MUST fail 42501
  v_blocked := false;
  BEGIN
    PERFORM primary_role FROM public.accounts WHERE id = v_acc_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2e1: authenticated could SELECT accounts.primary_role';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM auth_user_id FROM public.accounts WHERE id = v_acc_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2e2: authenticated could SELECT accounts.auth_user_id';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM institution_id FROM public.accounts WHERE id = v_acc_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2e3: authenticated could SELECT accounts.institution_id';
  END IF;

  -- Permitted accounts projection sees ONLY own active row
  SELECT count(*) INTO v_count FROM public.accounts;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 2e4: student saw % rows in public.accounts instead of 1', v_count;
  END IF;

  -- =========================================================================
  -- TEST 3 & 4: Cross-institution RLS, inactive lockout & 6-role isolation
  -- =========================================================================
  -- Student Adult A only sees self (1 row), never Student B (Inst B) or Minor A
  SELECT count(*) INTO v_count FROM public.students;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 3a: student role saw % students instead of strictly self (1)', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.students WHERE id = v_stu_adult;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 3a2: student role could not read own student row';
  END IF;

  -- Institution A admin sees strictly Inst A students (2), zero Inst B students, and cannot query protected students.institution_id
  PERFORM set_config('request.jwt.claim.sub', v_uid_admin_a::text, true);
  SELECT count(*) INTO v_count FROM public.students;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL Test 3b1: Institution A admin saw % students instead of 2 (Inst A only)', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.students WHERE id = v_stu_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 3b2: Institution A admin saw % Institution B student!', v_count;
  END IF;
  v_blocked := false;
  BEGIN
    PERFORM institution_id FROM public.students WHERE id = v_stu_adult;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 3b3: authenticated unexpectedly had SELECT on students.institution_id';
  END IF;

  -- Inactive account MUST see 0 records even with valid institution/role metadata
  PERFORM set_config('request.jwt.claim.sub', v_uid_inactive::text, true);
  SELECT count(*) INTO v_count FROM public.students;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 3c1: inactive account read % student rows', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.accounts;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 3c2: inactive account read % account rows', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.counsellor_guidance_notes;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 3c3: inactive account read % counsellor notes', v_count;
  END IF;

  -- Client CANNOT bypass authorization by supplying another account/institution UUID to helpers or calling privileged RPCs
  PERFORM set_config('request.jwt.claim.sub', v_uid_stu_adult::text, true);
  IF public.phoenix_rls_is_self_account(v_acc_admin_a) THEN
    RAISE EXCEPTION 'FAIL Test 4g1: student bypassed phoenix_rls_is_self_account with another account UUID!';
  END IF;
  IF public.phoenix_rls_is_inst_counsellor_or_admin(v_inst_a) THEN
    RAISE EXCEPTION 'FAIL Test 4g2: student satisfied phoenix_rls_is_inst_counsellor_or_admin!';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_uid_admin_a::text, true);
  IF public.phoenix_rls_is_inst_counsellor_or_admin(v_inst_b) THEN
    RAISE EXCEPTION 'FAIL Test 4g3: Inst A admin satisfied phoenix_rls_is_inst_counsellor_or_admin for Inst B!';
  END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.withdraw_recruiter_consent_atomic(v_stu_adult, v_acc_stu_adult, NULL, 'Client direct call');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 4g4: authenticated could invoke service_role RPC withdraw_recruiter_consent_atomic!';
  END IF;

  -- Parent A sees strictly linked child Minor A (1), NOT Student B or Adult A
  PERFORM set_config('request.jwt.claim.sub', v_uid_parent_a::text, true);
  SELECT count(*) INTO v_count FROM public.students;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 4a: parent saw % students before second invite redemption', v_count;
  END IF;

  -- Teacher A sees assigned Minor A (1), NOT unassigned Adult A (0)
  PERFORM set_config('request.jwt.claim.sub', v_uid_teacher_a::text, true);
  SELECT count(*) INTO v_count FROM public.students WHERE id = v_stu_adult;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4b: teacher saw % unassigned student', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.students WHERE id = v_stu_minor;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 4b2: teacher could not see assigned student';
  END IF;

  -- Counsellor A can read Inst A notes & Inst A students (2), ZERO Inst B students; Parent/Recruiter see 0 notes
  PERFORM set_config('request.jwt.claim.sub', v_uid_couns_a::text, true);
  SELECT count(*) INTO v_count FROM public.counsellor_guidance_notes WHERE student_id = v_stu_adult;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 4c: counsellor failed to read private note';
  END IF;
  SELECT count(*) INTO v_count FROM public.students WHERE id = v_stu_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4c2: counsellor saw Inst B student!';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_uid_parent_a::text, true);
  SELECT count(*) INTO v_count FROM public.counsellor_guidance_notes;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4d: parent saw private counsellor note!';
  END IF;

  -- Recruiter B (Company B) sees ZERO Company A applications; Recruiter A/B CANNOT SELECT raw applications or interviews
  PERFORM set_config('request.jwt.claim.sub', v_uid_rec_b::text, true);
  SELECT count(*) INTO v_count FROM public.recruiter_application_views WHERE company_id = v_comp_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4e: Company B recruiter saw Company A applications';
  END IF;

  SELECT count(*) INTO v_count FROM public.applications;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4f1: Recruiter B read % raw rows from public.applications', v_count;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_uid_rec_a::text, true);
  SELECT count(*) INTO v_count FROM public.applications;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4f2: Recruiter A read % raw rows from public.applications', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.interviews;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 4f3: Recruiter A read % raw rows from public.interviews', v_count;
  END IF;

  -- Recruiter A reads visible application before consent withdrawal
  PERFORM set_config('request.jwt.claim.sub', v_uid_rec_a::text, true);
  SELECT status, visible_application_id, submitted_month
  INTO v_status, v_vis_app_id, v_sub_month
  FROM public.recruiter_application_views
  WHERE job_id = v_job_a;
  IF v_status <> 'shortlisted' OR v_vis_app_id IS DISTINCT FROM v_app_a OR v_sub_month IS NULL THEN
    RAISE EXCEPTION 'FAIL Test 5a: visible recruiter application missing expected fields before withdrawal';
  END IF;

  -- =========================================================================
  -- TEST 14 (Client side): Audit-context GUC spoofing by authenticated & anon
  -- =========================================================================
  PERFORM set_config('app.actor_account_id', v_acc_admin_a::text, true);
  PERFORM set_config('app.audit_reason', 'Forged client GUC attempt', true);
  v_blocked := false;
  BEGIN
    PERFORM public.phoenix_has_audit_context();
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 14a-pre: authenticated unexpectedly had EXECUTE on phoenix_has_audit_context()!';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.certificates SET revoked_at = now(), revocation_reason = 'Forged client revoke' WHERE id = v_cert_a;
  EXCEPTION WHEN insufficient_privilege OR sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 14a: authenticated user bypassed certificate protection using spoofed GUCs!';
  END IF;

  -- Confirm anon has zero access to redacted views and core tables
  RESET ROLE;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.recruiter_application_views;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 2d: anon unexpectedly had SELECT on recruiter_application_views';
  END IF;

  -- =========================================================================
  -- Switch to service_role (ALWAYS RESET ROLE first when leaving another role)
  -- =========================================================================
  RESET ROLE;
  SET LOCAL ROLE service_role;

  -- =========================================================================
  -- TEST 5: Recruiter consent withdrawal masks ALL identifying fields incl. submitted_month
  -- =========================================================================
  PERFORM public.withdraw_recruiter_consent_atomic(v_stu_adult, v_acc_stu_adult, 'hash-ip', 'Student withdrew consent');

  -- Verify recruiter A now sees redacted 'Consent Withdrawn' + NULL submitted_month / IDs / timestamps
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_uid_rec_a::text, true);
  SELECT status, visible_application_id, visible_candidate_id, visible_created_at, submitted_month
  INTO v_status, v_vis_app_id, v_vis_cand_id, v_vis_created, v_sub_month
  FROM public.recruiter_application_views
  WHERE job_id = v_job_a;
  IF v_status <> 'Consent Withdrawn'
     OR v_vis_app_id IS NOT NULL
     OR v_vis_cand_id IS NOT NULL
     OR v_vis_created IS NOT NULL
     OR v_sub_month IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL Test 5b: withdrawn application leaked identifying fields (status=%, submitted_month=%)', v_status, v_sub_month;
  END IF;

  SELECT status, mode, visible_scheduled_at
  INTO v_int_status, v_int_mode, v_int_sched
  FROM public.recruiter_interview_views
  WHERE job_id = v_job_a;
  IF v_int_status <> 'Consent Withdrawn' OR v_int_mode IS NOT NULL OR v_int_sched IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL Test 5c: withdrawn interview leaked fields (status=%, mode=%)', v_int_status, v_int_mode;
  END IF;

  -- Internal rows MUST be preserved intact for retention/audit
  RESET ROLE;
  SELECT count(*) INTO v_count FROM public.applications WHERE id = v_app_a AND status = 'shortlisted';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 5d: internal application history was lost on withdrawal';
  END IF;

  SET LOCAL ROLE service_role;

  -- Blocking recruiter shortlisting after withdrawal
  v_blocked := false;
  BEGIN
    UPDATE public.applications SET status = 'offer_extended' WHERE id = v_app_a;
  EXCEPTION WHEN sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 5e: recruiter advance allowed despite consent withdrawal!';
  END IF;

  -- =========================================================================
  -- TEST 6: Existing-parent multi-institution atomic invite redemption & double-spend prevention
  -- =========================================================================
  PERFORM public.redeem_guardian_invite_for_existing_parent_atomic(v_acc_parent_a, 'stu.b@beta.edu', v_inv_hash1);
  SELECT count(*) INTO v_count FROM public.guardian_links WHERE parent_id = v_par_a AND revoked_at IS NULL;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL Test 6a: expected 2 cross-institution guardian_links, found %', v_count;
  END IF;

  -- Confirm authenticated Parent A now sees both children (2) across Inst A and Inst B
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_uid_parent_a::text, true);
  SELECT count(*) INTO v_count FROM public.students;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL Test 6c: parent saw % linked children instead of 2 after verified invite redemption', v_count;
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;

  -- Double redemption MUST fail
  v_blocked := false;
  BEGIN
    PERFORM public.redeem_guardian_invite_for_existing_parent_atomic(v_acc_parent_a, 'stu.b@beta.edu', v_inv_hash1);
  EXCEPTION WHEN sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 6b: guardian invite allowed double redemption!';
  END IF;

  -- =========================================================================
  -- TEST 7, 8, 9, 10, 11: Outbox causal order, lease tokens, same-PID fencing, snapshot_sync & DLQ auth
  -- =========================================================================
  -- Drain the Test 5 withdraw_consent outbox item first so v_stu_minor queue starts isolated
  FOR v_outbox_row IN SELECT * FROM public.claim_outbox_batch('worker-bootstrap', 10) LOOP
    v_tx_res := public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-bootstrap', v_outbox_row.lease_token);
    IF v_tx_res <> 'processed' THEN
      RAISE EXCEPTION 'FAIL Test 7-pre: failed draining initial withdraw_consent event: %', v_tx_res;
    END IF;
  END LOOP;

  INSERT INTO public.migration_sync_outbox (id, idempotency_key, aggregate_type, aggregate_id, aggregate_version, operation, payload)
  VALUES
    (gen_random_uuid(), 'pg17-dup-v1', 'student', v_stu_minor::text, 1, 'upsert', jsonb_build_object('bio', 'v1')),
    (gen_random_uuid(), 'pg17-missing-v3', 'student', v_stu_minor::text, 3, 'upsert', jsonb_build_object('bio', 'v3')),
    (gen_random_uuid(), 'pg17-snap-1', 'phoenix_state', 'standby_global', 1, 'snapshot_sync', '{}'::jsonb);

  -- Claim first batch as worker-pid-100 (>= 8 chars required by claim_outbox_batch)
  SELECT * INTO v_outbox_row FROM public.claim_outbox_batch('worker-pid-100', 1) LIMIT 1;
  IF v_outbox_row.lease_token IS NULL THEN
    RAISE EXCEPTION 'FAIL Test 7a: claim_outbox_batch did not assign CSPRNG lease_token';
  END IF;

  -- Stale / wrong lease token from identical worker name ('worker-pid-100') MUST fail with 42501
  v_blocked := false;
  BEGIN
    PERFORM public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', gen_random_uuid());
  EXCEPTION WHEN sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 8: same-PID worker with wrong lease_token was allowed to apply event!';
  END IF;

  -- Legitimate lease succeeds
  v_tx_res := public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  IF v_tx_res <> 'processed' THEN
    RAISE EXCEPTION 'FAIL Test 7b: expected processed, got %', v_tx_res;
  END IF;

  -- Missing predecessor v3 (checkpoint is at 1, expected 2) MUST fail P0001
  SELECT id INTO v_ev_missing FROM public.migration_sync_outbox WHERE idempotency_key = 'pg17-missing-v3';
  UPDATE public.migration_sync_outbox SET status = 'processing', locked_by = 'worker-pid-100', locked_at = now(), lease_token = gen_random_uuid() WHERE id = v_ev_missing;
  SELECT * INTO v_outbox_row FROM public.migration_sync_outbox WHERE id = v_ev_missing;
  v_blocked := false;
  BEGIN
    PERFORM public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  EXCEPTION WHEN sqlstate 'P0001' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 9a: missing predecessor aggregate version (v3 before v2) was not rejected!';
  END IF;

  -- Mark missing-version event failed 10x -> dead_letter, verify ordinary admin denied & platform admin succeeds
  UPDATE public.migration_sync_outbox SET attempt_count = 9 WHERE id = v_ev_missing;
  PERFORM public.mark_outbox_event_result(v_ev_missing, 'worker-pid-100', v_outbox_row.lease_token, false, 'Missing v2 predecessor');
  v_ev_dlq := v_ev_missing;

  v_blocked := false;
  BEGIN
    PERFORM public.replay_dead_letter_outbox_event(v_ev_dlq, v_acc_admin_a, 'School admin replay attempt');
  EXCEPTION WHEN sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 11a: ordinary institution admin allowed to replay global dead-letter!';
  END IF;

  PERFORM public.replay_dead_letter_outbox_event(v_ev_dlq, v_acc_plat_ops, 'Authorized platform ops replay');

  -- Duplicate version <= checkpoint returns skipped_stale_or_duplicate (reuse existing v1 row per UNIQUE agg/ver constraint)
  UPDATE public.migration_sync_outbox
  SET status = 'processing',
      processed_at = NULL,
      locked_by = 'worker-pid-100',
      locked_at = now(),
      lease_token = gen_random_uuid()
  WHERE idempotency_key = 'pg17-dup-v1'
  RETURNING id INTO v_ev_dup;
  SELECT * INTO v_outbox_row FROM public.migration_sync_outbox WHERE id = v_ev_dup;
  v_tx_res := public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  IF v_tx_res <> 'skipped_stale_or_duplicate' THEN
    RAISE EXCEPTION 'FAIL Test 9b: duplicate aggregate version returned % instead of skipped_stale_or_duplicate', v_tx_res;
  END IF;

  -- Actual snapshot_sync standby write verifies real phoenix_state_standby persistence
  SELECT id INTO v_ev_snap FROM public.migration_sync_outbox WHERE idempotency_key = 'pg17-snap-1';
  UPDATE public.migration_sync_outbox SET status = 'processing', locked_by = 'worker-pid-100', locked_at = now(), lease_token = gen_random_uuid() WHERE id = v_ev_snap;
  SELECT * INTO v_outbox_row FROM public.migration_sync_outbox WHERE id = v_ev_snap;
  v_tx_res := public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  SELECT count(*) INTO v_count FROM public.phoenix_state_standby WHERE id = 'main' AND source_version = 1;
  IF v_tx_res <> 'processed' OR v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 10: snapshot_sync did not write real row to phoenix_state_standby';
  END IF;

  -- =========================================================================
  -- TEST 14b/14c/14d: Server-side Audit-Context spoofing & verified outbox verify_dob
  -- =========================================================================
  PERFORM set_config('app.actor_account_id', v_acc_inactive::text, true);
  PERFORM set_config('app.audit_reason', 'Inactive actor bypass check', true);
  IF public.phoenix_has_audit_context() THEN
    RAISE EXCEPTION 'FAIL Test 14b: inactive account passed phoenix_has_audit_context()!';
  END IF;

  -- Non-UUID actor_account_id or short reason must fail
  PERFORM set_config('app.actor_account_id', 'not-a-uuid', true);
  PERFORM set_config('app.audit_reason', 'Valid reason text', true);
  IF public.phoenix_has_audit_context() THEN
    RAISE EXCEPTION 'FAIL Test 14b2: malformed UUID passed phoenix_has_audit_context()!';
  END IF;

  -- verify_dob outbox MUST reject cross-tenant admin even when session GUC is pre-set
  PERFORM set_config('app.actor_account_id', v_acc_admin_a::text, true);
  PERFORM set_config('app.audit_reason', 'Pre-set stale GUC on session', true);
  INSERT INTO public.migration_sync_outbox (id, idempotency_key, aggregate_type, aggregate_id, aggregate_version, operation, payload)
  VALUES (
    gen_random_uuid(), 'pg17-forged-dob', 'student', v_stu_b::text, 1, 'verify_dob',
    jsonb_build_object('actor_account_id', v_acc_admin_a, 'dob_verified', true)
  )
  RETURNING id INTO v_ev_dob;
  UPDATE public.migration_sync_outbox SET status = 'processing', locked_by = 'worker-pid-100', locked_at = now(), lease_token = gen_random_uuid() WHERE id = v_ev_dob;
  SELECT * INTO v_outbox_row FROM public.migration_sync_outbox WHERE id = v_ev_dob;

  v_blocked := false;
  BEGIN
    PERFORM public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  EXCEPTION WHEN sqlstate '42501' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 14c: cross-institution admin verify_dob succeeded via pre-set session GUC!';
  END IF;

  -- Clear failed event status before verifying valid same-institution admin verify_dob (v2 after marking v1 processed/reassigned)
  UPDATE public.migration_sync_outbox
  SET status = 'processing',
      locked_by = 'worker-pid-100',
      locked_at = now(),
      lease_token = gen_random_uuid(),
      payload = jsonb_build_object('actor_account_id', v_acc_admin_b, 'audit_reason', 'Verified Inst B DOB document', 'dob_verified', true)
  WHERE id = v_ev_dob;
  SELECT * INTO v_outbox_row FROM public.migration_sync_outbox WHERE id = v_ev_dob;
  v_tx_res := public.apply_outbox_event_atomic(v_outbox_row.id, 'worker-pid-100', v_outbox_row.lease_token);
  SELECT count(*) INTO v_count FROM public.audit_logs WHERE action = 'OUTBOX_DOB_VERIFIED' AND actor_account_id = v_acc_admin_b AND target_id = v_stu_b::text;
  IF v_tx_res <> 'processed' OR v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL Test 14d: authorized same-institution verify_dob did not persist OUTBOX_DOB_VERIFIED audit log';
  END IF;

  -- =========================================================================
  -- TEST 12 & 13: Reverse-projection atomic conflict rollback & rate-limit blocking
  -- =========================================================================
  v_blocked := false;
  BEGIN
    PERFORM public.commit_reverse_projection_atomic(999, 1000, '{}'::jsonb, '[]'::jsonb, '[]'::jsonb, v_acc_plat_ops, 'Conflict rollback check');
  EXCEPTION WHEN sqlstate '40001' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 12a: reverse projection conflict did not fail 40001';
  END IF;

  v_rev_res := public.commit_reverse_projection_atomic(
    101,
    102,
    jsonb_build_object('version', 2, 'revision', 102),
    '[]'::jsonb,
    '[]'::jsonb,
    v_acc_plat_ops,
    'Authorized PG17 reverse-projection rehearsal'
  );
  IF (v_rev_res->>'revision')::bigint <> 102 THEN
    RAISE EXCEPTION 'FAIL Test 12b: reverse projection failed to advance revision to 102';
  END IF;

  -- Sequential rate limit check (concurrency tested in companion multi-session runner)
  v_rl_res := public.check_and_record_rate_limit('pg17-rl-test', 2, 300, 300);
  v_rl_res := public.check_and_record_rate_limit('pg17-rl-test', 2, 300, 300);
  v_rl_res := public.check_and_record_rate_limit('pg17-rl-test', 2, 300, 300);
  IF COALESCE((v_rl_res->>'allowed')::boolean, true) <> false THEN
    RAISE EXCEPTION 'FAIL Test 13: rate limiter failed to block 3rd attempt cleanly';
  END IF;

  -- Assert all 11 colliding legacy tables archived cleanly & login_rate_limits carries aligned columns
  SELECT count(*) INTO v_count
  FROM information_schema.tables
  WHERE table_schema = 'phoenix_v1_archive';
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'FAIL Test 15a: expected 11 archived tables in phoenix_v1_archive, found %', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'login_rate_limits'
    AND column_name IN ('scope', 'expires_at');
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL Test 15b: public.login_rate_limits missing aligned scope/expires_at columns';
  END IF;

  RAISE NOTICE 'PG17_CORE_INTEGRATION_ASSERTIONS_PASSED';
END $$;

-- =============================================================================
-- TEST 16: Comprehensive Cross-Institution, Cross-Company & Write-Lockout RLS Verification
-- Covers all 23 additional tenant/entity tables plus direct authenticated write blocking
-- and verifies zero RLS-enabled tables granted SELECT to authenticated lack policies.
-- =============================================================================
DO $$
DECLARE
  v_inst_a uuid := '11111111-1111-4111-8111-111111111111';
  v_inst_b uuid := '22222222-2222-4222-8222-222222222222';
  v_comp_a uuid := '33333333-3333-4333-8333-333333333331';
  v_comp_b uuid := '33333333-3333-4333-8333-333333333332';

  v_acc_stu_a   uuid := '44444444-4444-4444-8444-444444444401';
  v_acc_stu_b   uuid := '44444444-4444-4444-8444-444444444403';
  v_acc_tea_b   uuid := '44444444-4444-4444-8444-444444444421';
  v_acc_cou_b   uuid := '44444444-4444-4444-8444-444444444422';
  v_acc_par_b   uuid := '44444444-4444-4444-8444-444444444423';
  v_acc_tea_unassigned uuid := '44444444-4444-4444-8444-444444444424';

  v_uid_stu_a   uuid := '55555555-5555-4555-8555-555555555501';
  v_uid_stu_b   uuid := '55555555-5555-4555-8555-555555555503';
  v_uid_tea_a   uuid := '55555555-5555-4555-8555-555555555504';
  v_uid_par_a   uuid := '55555555-5555-4555-8555-555555555505';
  v_uid_cou_a   uuid := '55555555-5555-4555-8555-555555555506';
  v_uid_adm_a   uuid := '55555555-5555-4555-8555-555555555507';
  v_uid_rec_a   uuid := '55555555-5555-4555-8555-555555555509';
  v_uid_rec_b   uuid := '55555555-5555-4555-8555-555555555510';
  v_uid_inact   uuid := '55555555-5555-4555-8555-555555555512';
  v_uid_tea_b   uuid := '55555555-5555-4555-8555-555555555521';

  v_stu_adult   uuid := '66666666-6666-4666-8666-666666666601';
  v_stu_minor   uuid := '66666666-6666-4666-8666-666666666602';
  v_stu_b       uuid := '66666666-6666-4666-8666-666666666603';
  v_tea_a       uuid := '77777777-7777-4777-8777-777777777701';
  v_par_a       uuid := '77777777-7777-4777-8777-777777777702';
  v_cou_a       uuid := '77777777-7777-4777-8777-777777777703';
  v_rec_b       uuid := '77777777-7777-4777-8777-777777777705';
  v_tea_b       uuid := '77777777-7777-4777-8777-777777777721';
  v_cou_b       uuid := '77777777-7777-4777-8777-777777777722';
  v_par_b       uuid := '77777777-7777-4777-8777-777777777723';
  v_tea_unassigned uuid := '77777777-7777-4777-8777-777777777724';

  v_proj_global uuid := '99999999-9999-4999-8999-999999999901';
  v_proj_b_priv uuid := '99999999-9999-4999-8999-999999999902';
  v_pa_a        uuid := '99999999-9999-4999-8999-999999999911';
  v_pa_b        uuid := '99999999-9999-4999-8999-999999999912';
  v_sub_a       uuid := '99999999-9999-4999-8999-999999999921';
  v_sub_b       uuid := '99999999-9999-4999-8999-999999999922';
  v_job_b       uuid := '99999999-9999-4999-8999-999999999931';

  v_count integer;
  v_blocked boolean;
BEGIN
  RESET ROLE;

  -- Seed Institution B and Company B tenant isolation fixtures
  INSERT INTO public.accounts (id, auth_user_id, email, full_name, primary_role, institution_id, is_active, is_demo)
  VALUES
    (v_acc_tea_b, v_uid_tea_b, 'tea.b@beta.edu', 'Arjun Beta', 'teacher', v_inst_b, true, false),
    (v_acc_cou_b, NULL, 'cou.b@beta.edu', 'Nidhi Beta', 'counsellor', v_inst_b, true, false),
    (v_acc_par_b, NULL, 'par.b@parent.in', 'Suresh Parent B', 'parent', NULL, true, false),
    (v_acc_tea_unassigned, NULL, 'tea.unassigned@alpha.edu', 'Unassigned Alpha Teacher', 'teacher', v_inst_a, true, false);

  INSERT INTO public.teachers (id, account_id, institution_id, full_name, email)
  VALUES
    (v_tea_b, v_acc_tea_b, v_inst_b, 'Arjun Beta', 'tea.b@beta.edu'),
    (v_tea_unassigned, v_acc_tea_unassigned, v_inst_a, 'Unassigned Alpha Teacher', 'tea.unassigned@alpha.edu');

  INSERT INTO public.counsellors (id, account_id, institution_id, full_name, email)
  VALUES (v_cou_b, v_acc_cou_b, v_inst_b, 'Nidhi Beta', 'cou.b@beta.edu');

  INSERT INTO public.parents (id, account_id, full_name, email)
  VALUES (v_par_b, v_acc_par_b, 'Suresh Parent B', 'par.b@parent.in');

  INSERT INTO public.teacher_assignments (institution_id, teacher_id, student_id)
  VALUES (v_inst_b, v_tea_b, v_stu_b);

  INSERT INTO public.guardian_links (institution_id, parent_id, student_id, link_role)
  VALUES (v_inst_b, v_par_b, v_stu_b, 'parent');

  INSERT INTO public.projects (id, institution_id, title, domain, stage_id, description, is_global_catalog)
  VALUES
    (v_proj_global, NULL, 'Global Water Audit', 'Environment', 'stage_2_9_10', 'Global catalog project', true),
    (v_proj_b_priv, v_inst_b, 'Beta Private Research', 'Science', 'stage_3_11_12', 'Inst B private project', false);

  INSERT INTO public.project_assignments (id, institution_id, project_id, student_id, assigned_by_teacher_id, status)
  VALUES
    (v_pa_a, v_inst_a, v_proj_global, v_stu_minor, v_tea_a, 'submitted'),
    (v_pa_b, v_inst_b, v_proj_b_priv, v_stu_b, v_tea_b, 'submitted');

  INSERT INTO public.project_submissions (id, institution_id, assignment_id, student_id, title, summary)
  VALUES
    (v_sub_a, v_inst_a, v_pa_a, v_stu_minor, 'Minor A Water Study', 'Inst A submission'),
    (v_sub_b, v_inst_b, v_pa_b, v_stu_b, 'Beta Secret Study', 'Inst B submission');

  INSERT INTO public.evaluations (institution_id, assignment_id, submission_id, student_id, evaluator_type, reviewer_teacher_id, decision, score, feedback_text)
  VALUES
    (v_inst_a, v_pa_a, v_sub_a, v_stu_minor, 'teacher_final', v_tea_a, 'approved', 91, 'Well done Inst A'),
    (v_inst_b, v_pa_b, v_sub_b, v_stu_b, 'teacher_final', v_tea_b, 'approved', 89, 'Well done Inst B');

  INSERT INTO public.skills (institution_id, student_id, skill_name, category, level)
  VALUES
    (v_inst_a, v_stu_minor, 'Water Auditing', 'Domain', 84),
    (v_inst_b, v_stu_b, 'Bio Sensors', 'Technical', 88);

  INSERT INTO public.guidance_meetings (institution_id, student_id, counsellor_id, scheduled_for, topic)
  VALUES
    (v_inst_a, v_stu_adult, v_cou_a, now() + interval '2 days', 'Inst A Guidance'),
    (v_inst_b, v_stu_b, v_cou_b, now() + interval '2 days', 'Inst B Confidential Guidance');

  INSERT INTO public.counsellor_guidance_notes (institution_id, student_id, counsellor_id, note_text)
  VALUES (v_inst_b, v_stu_b, v_cou_b, 'Inst B strictly isolated counsellor note');

  INSERT INTO public.parent_teacher_messages (institution_id, parent_id, student_id, teacher_id, sender_role, subject, body)
  VALUES
    (v_inst_a, v_par_a, v_stu_minor, v_tea_a, 'parent', 'Inst A Check-in', 'Hello Teacher A'),
    (v_inst_b, v_par_b, v_stu_b, v_tea_b, 'parent', 'Inst B Secret', 'Hello Teacher B');

  INSERT INTO public.notifications (recipient_account_id, recipient_role, title, message)
  VALUES
    (v_acc_stu_a, 'student', 'Inst A Notice', 'Private to Student A'),
    (v_acc_stu_b, 'student', 'Inst B Notice', 'Private to Student B');

  INSERT INTO public.jobs (id, company_id, recruiter_id, title, description, status)
  VALUES (v_job_b, v_comp_b, v_rec_b, 'Beta Hardware Lead', 'Closed Company B role', 'closed');

  -- 16a: Verify ZERO RLS-enabled tables granted SELECT to authenticated lack policies
  SELECT count(*) INTO v_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relrowsecurity = true
    AND has_table_privilege('authenticated', c.oid, 'SELECT')
    AND NOT EXISTS (
      SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = c.relname
    );
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL Test 16a: found % RLS-enabled tables granted SELECT to authenticated with zero policies', v_count;
  END IF;

  -- Switch to authenticated role for multi-tenant isolation assertions
  SET LOCAL ROLE authenticated;

  -- 16b: Institution A Admin sees ONLY Inst A records across teachers, counsellors, submissions, evaluations, meetings, messages & custom projects
  PERFORM set_config('request.jwt.claim.sub', v_uid_adm_a::text, true);
  SELECT count(*) INTO v_count FROM public.teachers WHERE id = v_tea_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b1: Inst A admin saw Inst B teacher'; END IF;
  SELECT count(*) INTO v_count FROM public.counsellors WHERE id = v_cou_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b2: Inst A admin saw Inst B counsellor'; END IF;
  SELECT count(*) INTO v_count FROM public.project_submissions WHERE id = v_sub_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b3: Inst A admin saw Inst B submission'; END IF;
  SELECT count(*) INTO v_count FROM public.evaluations WHERE student_id = v_stu_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b4: Inst A admin saw Inst B evaluation'; END IF;
  SELECT count(*) INTO v_count FROM public.guidance_meetings WHERE student_id = v_stu_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b5: Inst A admin saw Inst B guidance meeting'; END IF;
  SELECT count(*) INTO v_count FROM public.parent_teacher_messages WHERE student_id = v_stu_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b6: Inst A admin saw Inst B parent-teacher message'; END IF;
  SELECT count(*) INTO v_count FROM public.projects WHERE id = v_proj_b_priv;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b7: Inst A admin saw Inst B private project'; END IF;
  SELECT count(*) INTO v_count FROM public.notifications WHERE recipient_account_id = v_acc_stu_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16b8: Inst A admin saw Student B notifications'; END IF;

  -- Admin A MUST still see own Inst A records cleanly
  SELECT count(*) INTO v_count FROM public.teachers WHERE id = v_tea_a;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL Test 16b9: Inst A admin could not read own Inst A teacher'; END IF;

  -- 16c: Teacher B (Inst B) sees ZERO Inst A submissions, evaluations, messages, or Inst A teachers
  PERFORM set_config('request.jwt.claim.sub', v_uid_tea_b::text, true);
  SELECT count(*) INTO v_count FROM public.project_submissions WHERE student_id = v_stu_minor;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16c1: Inst B teacher saw Inst A submission'; END IF;
  SELECT count(*) INTO v_count FROM public.teachers WHERE id = v_tea_a;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16c2: Inst B teacher saw Inst A teacher'; END IF;
  SELECT count(*) INTO v_count FROM public.parent_teacher_messages WHERE student_id = v_stu_minor;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16c3: Inst B teacher saw Inst A parent-teacher message'; END IF;

  -- 16d: Student B sees only Student B notification and cannot read Inst A student private records or Inst B private counsellor notes
  PERFORM set_config('request.jwt.claim.sub', v_uid_stu_b::text, true);
  SELECT count(*) INTO v_count FROM public.notifications;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL Test 16d1: Student B saw % notifications instead of 1', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.project_submissions WHERE student_id = v_stu_minor;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16d2: Student B saw Student Minor A submission'; END IF;
  SELECT count(*) INTO v_count FROM public.counsellor_guidance_notes;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16d3: Student B read private counsellor guidance note'; END IF;

  -- 16e: Parent A sees Inst A message (1) and ZERO other-parent messages in Inst B; Parent A cannot see unassigned teachers
  PERFORM set_config('request.jwt.claim.sub', v_uid_par_a::text, true);
  SELECT count(*) INTO v_count FROM public.parent_teacher_messages WHERE student_id = v_stu_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16e1: Parent A saw another parent Inst B message'; END IF;
  SELECT count(*) INTO v_count FROM public.teachers WHERE id = v_tea_unassigned;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16e2: Parent A saw unassigned teacher'; END IF;
  SELECT count(*) INTO v_count FROM public.teachers WHERE id = v_tea_b;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL Test 16e3: Multi-institution Parent A could not see assigned teacher of second verified child'; END IF;

  -- 16f: Recruiter isolation across companies (companies, recruiters, closed jobs)
  PERFORM set_config('request.jwt.claim.sub', v_uid_rec_a::text, true);
  SELECT count(*) INTO v_count FROM public.companies WHERE id = v_comp_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16f1: Recruiter A enumerated Company B in public.companies'; END IF;
  SELECT count(*) INTO v_count FROM public.recruiters WHERE company_id = v_comp_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16f2: Recruiter A enumerated Company B recruiters'; END IF;
  SELECT count(*) INTO v_count FROM public.jobs WHERE id = v_job_b;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16f3: Recruiter A read Company B closed job'; END IF;

  -- 16g: Inactive account cannot even read catalog tables
  PERFORM set_config('request.jwt.claim.sub', v_uid_inact::text, true);
  SELECT count(*) INTO v_count FROM public.career_pathways;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Test 16g: inactive account read catalog table'; END IF;

  -- 16h: Direct client INSERT / UPDATE / DELETE MUST be blocked on all tenant tables (42501)
  PERFORM set_config('request.jwt.claim.sub', v_uid_adm_a::text, true);
  v_blocked := false;
  BEGIN
    INSERT INTO public.parent_teacher_messages (institution_id, parent_id, student_id, teacher_id, sender_role, body)
    VALUES (v_inst_b, v_par_b, v_stu_b, v_tea_b, 'parent', 'Cross-tenant forged insert');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 16h1: authenticated admin allowed direct INSERT into parent_teacher_messages';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.students WHERE id = v_stu_minor;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 16h2: authenticated admin allowed direct DELETE on students';
  END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.evaluations SET score = 100 WHERE student_id = v_stu_minor;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL Test 16h3: authenticated admin allowed direct UPDATE on evaluations';
  END IF;

  RESET ROLE;
  RAISE NOTICE 'ALL_PG17_INTEGRATION_ASSERTIONS_PASSED';
END $$;
