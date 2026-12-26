-- =============================================================================
-- REVIEW-ONLY SQL PROPOSAL: M4 — Atomic RPCs, Redacted Recruiter Views & Outbox Engine
-- File: docs/phase2-review-sql/migrations/20261226030000_m4_atomic_rpcs_and_outbox.sql
-- Status: UNEXECUTED REVIEW ARTIFACT (DO NOT COPY TO supabase/migrations/ UNREVIEWED)
-- Target Engine: PostgreSQL 17.12+
-- =============================================================================
--
-- 1. PURPOSE
--    Provide `SECURITY INVOKER` (`SET search_path = ''`) atomic RPCs & views:
--      - `register_verified_parent_atomic`: new verified parent registration
--      - `redeem_guardian_invite_for_existing_parent_atomic`: existing parent redeeming
--        new institution-specific guardian invite cleanly (multi-institution linking!)
--      - `withdraw_recruiter_consent_atomic` & `grant_recruiter_consent_atomic`:
--        strict server-side actor identity & ownership verification
--      - `refresh_birthday_adult_eligibility`: scheduled birthday sync helper
--      - `recruiter_application_views` & `recruiter_interview_views`: company-scoped
--        redacting views enforced for recruiter reads (zero raw PII/skills bypass)
--      - `claim_outbox_batch`: strict causal aggregate ordering (single flight per
--        aggregate, minimum pending version first, predecessor holdoff)
--      - `apply_outbox_event_atomic`: single atomic transaction applying projection +
--        checkpoint advance + processed status, handling ALL 5 ops & rejecting unknown ops
--      - `replay_dead_letter_outbox_event` & `reconcile_outbox_state`
--      - `export_relational_snapshot_jsonb`: consistent single-snapshot reverse export
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Atomic New Parent Registration + Multi-Institution Guardian Linking
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_verified_parent_atomic(
  p_email text,
  p_full_name text,
  p_password_hash text,
  p_student_email text,
  p_invite_code_hash text,
  p_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_norm_email text := lower(trim(p_email));
  v_norm_student_email text := lower(trim(p_student_email));
  v_student_id uuid;
  v_student_inst_id uuid;
  v_invite_id uuid;
  v_account_id uuid;
  v_parent_id uuid;
BEGIN
  IF length(trim(COALESCE(v_norm_email, ''))) < 3
     OR length(trim(COALESCE(p_full_name, ''))) < 2
     OR length(trim(COALESCE(p_password_hash, ''))) < 20
     OR length(trim(COALESCE(p_invite_code_hash, ''))) < 32 THEN
    RAISE EXCEPTION 'Invalid registration parameters' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.accounts WHERE lower(email) = v_norm_email) THEN
    RAISE EXCEPTION 'Email already registered; sign in to link an additional child via guardian invite' USING ERRCODE = '23505';
  END IF;

  SELECT s.id, s.institution_id
  INTO v_student_id, v_student_inst_id
  FROM public.students s
  JOIN public.accounts sa ON sa.id = s.account_id
  WHERE lower(sa.email) = v_norm_student_email
    AND s.is_active = true
  LIMIT 1;

  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Verified child student not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.guardian_invites gi
  SET used_at = now()
  WHERE gi.student_id = v_student_id
    AND gi.institution_id = v_student_inst_id
    AND gi.code_hash = p_invite_code_hash
    AND gi.used_at IS NULL
    AND gi.expires_at > now()
    AND (lower(trim(gi.invited_parent_email)) = v_norm_email OR gi.invited_parent_email = '*')
  RETURNING gi.id INTO v_invite_id;

  IF v_invite_id IS NULL THEN
    RAISE EXCEPTION 'Invalid, expired, or already-used guardian invitation' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.accounts (email, full_name, primary_role, title, institution_id, avatar_initials, is_active, is_demo)
  VALUES (v_norm_email, trim(p_full_name), 'parent', 'Verified Parent / Guardian', NULL, upper(substr(trim(p_full_name), 1, 2)), true, false)
  RETURNING id INTO v_account_id;

  INSERT INTO public.account_credentials (account_id, password_hash, requires_password_reset, session_generation)
  VALUES (v_account_id, p_password_hash, false, 0);

  INSERT INTO public.parents (account_id, full_name, email, phone, is_active)
  VALUES (v_account_id, trim(p_full_name), v_norm_email, p_phone, true)
  RETURNING id INTO v_parent_id;

  INSERT INTO public.guardian_links (institution_id, parent_id, student_id, invite_id, link_role, verified_at)
  VALUES (v_student_inst_id, v_parent_id, v_student_id, v_invite_id, 'parent', now());

  UPDATE public.guardian_invites
  SET used_by_parent_id = v_parent_id
  WHERE id = v_invite_id;

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id, institution_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    v_account_id::text,
    'parent',
    v_account_id,
    v_student_inst_id,
    'AUTH_PARENT_REGISTERED_VERIFIED',
    'guardian_link',
    v_student_id::text,
    'Atomic new parent registration & invite redemption',
    'relational_rpc',
    jsonb_build_object('invite_id', v_invite_id, 'student_id', v_student_id)
  );

  RETURN jsonb_build_object(
    'account_id', v_account_id,
    'parent_id', v_parent_id,
    'student_id', v_student_id,
    'institution_id', v_student_inst_id,
    'invite_id', v_invite_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Existing Parent Account Redeeming a New Institution-Specific Guardian Invite
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_guardian_invite_for_existing_parent_atomic(
  p_parent_account_id uuid,
  p_student_email text,
  p_invite_code_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_parent_email text;
  v_parent_id uuid;
  v_student_id uuid;
  v_student_inst_id uuid;
  v_invite_id uuid;
BEGIN
  SELECT lower(trim(a.email)), p.id
  INTO v_parent_email, v_parent_id
  FROM public.accounts a
  JOIN public.parents p ON p.account_id = a.id
  WHERE a.id = p_parent_account_id
    AND a.is_active = true
    AND p.is_active = true
    AND a.primary_role = 'parent';

  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated active parent account required' USING ERRCODE = '42501';
  END IF;

  SELECT s.id, s.institution_id
  INTO v_student_id, v_student_inst_id
  FROM public.students s
  JOIN public.accounts sa ON sa.id = s.account_id
  WHERE lower(sa.email) = lower(trim(p_student_email))
    AND s.is_active = true
  LIMIT 1;

  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Verified child student not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.guardian_invites gi
  SET used_at = now()
  WHERE gi.student_id = v_student_id
    AND gi.institution_id = v_student_inst_id
    AND gi.code_hash = p_invite_code_hash
    AND gi.used_at IS NULL
    AND gi.expires_at > now()
    AND (lower(trim(gi.invited_parent_email)) = v_parent_email OR gi.invited_parent_email = '*')
  RETURNING gi.id INTO v_invite_id;

  IF v_invite_id IS NULL THEN
    RAISE EXCEPTION 'Invalid, expired, mismatched-email, or already-used guardian invitation' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.guardian_links (institution_id, parent_id, student_id, invite_id, link_role, verified_at)
  VALUES (v_student_inst_id, v_parent_id, v_student_id, v_invite_id, 'parent', now())
  ON CONFLICT (parent_id, student_id) DO UPDATE SET
    revoked_at = NULL,
    invite_id = EXCLUDED.invite_id,
    verified_at = now();

  UPDATE public.guardian_invites
  SET used_by_parent_id = v_parent_id
  WHERE id = v_invite_id;

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id, institution_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    p_parent_account_id::text,
    'parent',
    p_parent_account_id,
    v_student_inst_id,
    'GUARDIAN_LINK_ADDED_EXISTING_PARENT',
    'guardian_link',
    v_student_id::text,
    'Existing parent redeemed institution-specific guardian invite',
    'relational_rpc',
    jsonb_build_object('parent_id', v_parent_id, 'student_id', v_student_id, 'invite_id', v_invite_id)
  );

  RETURN jsonb_build_object(
    'parent_id', v_parent_id,
    'student_id', v_student_id,
    'institution_id', v_student_inst_id,
    'invite_id', v_invite_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Ownership-Verified Consent Withdrawal & Opt-In Grant RPCs + Birthday Refresh
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.withdraw_recruiter_consent_atomic(
  p_student_id uuid,
  p_actor_account_id uuid,
  p_ip_hash text DEFAULT NULL,
  p_reason text DEFAULT 'User consent withdrawal'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_inst_id uuid;
  v_student_account_id uuid;
  v_legacy_id text;
  v_new_ver bigint;
  v_actor_role text;
  v_authorized boolean := false;
BEGIN
  IF p_actor_account_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated actor account required' USING ERRCODE = '42501';
  END IF;

  SELECT s.institution_id, s.account_id, COALESCE(s.legacy_id, s.id::text), s.last_projected_version + 1
  INTO v_inst_id, v_student_account_id, v_legacy_id, v_new_ver
  FROM public.students s
  WHERE s.id = p_student_id
  FOR UPDATE;

  IF v_inst_id IS NULL THEN
    RAISE EXCEPTION 'Student not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT a.primary_role INTO v_actor_role
  FROM public.accounts a
  WHERE a.id = p_actor_account_id AND a.is_active = true;

  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'Actor account inactive or not found' USING ERRCODE = '42501';
  END IF;

  -- Strictly verify actor authority in database: owner student, active parent, inst admin, or platform admin
  v_authorized := (
    p_actor_account_id = v_student_account_id
    OR EXISTS (
      SELECT 1 FROM public.guardian_links gl
      JOIN public.parents p ON p.id = gl.parent_id
      WHERE gl.student_id = p_student_id
        AND gl.institution_id = v_inst_id
        AND gl.revoked_at IS NULL
        AND p.account_id = p_actor_account_id
        AND p.is_active = true
    )
    OR EXISTS (
      SELECT 1 FROM public.accounts a
      WHERE a.id = p_actor_account_id
        AND a.is_active = true
        AND a.primary_role = 'admin'
        AND a.institution_id = v_inst_id
    )
    OR EXISTS (
      SELECT 1 FROM public.platform_admins pa
      WHERE pa.account_id = p_actor_account_id AND pa.is_active = true
    )
  );

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Unauthorized recruiter consent withdrawal attempt' USING ERRCODE = '42501';
  END IF;

  -- Bind transaction-local audit context from server-verified actor (never trust stale session GUCs)
  PERFORM set_config('app.actor_account_id', p_actor_account_id::text, true);
  PERFORM set_config('app.audit_reason', COALESCE(NULLIF(trim(p_reason), ''), 'Verified consent withdrawal'), true);

  UPDATE public.students
  SET consent_recruiter_discovery = false,
      last_projected_version = v_new_ver
  WHERE id = p_student_id;

  UPDATE public.public_candidate_profiles
  SET is_discoverable = false,
      consent_withdrawn_at = COALESCE(consent_withdrawn_at, now()),
      updated_at = now()
  WHERE student_id = p_student_id;

  INSERT INTO public.consent_records (
    id, student_id, student_uuid, institution_id, consent_type, granted, actor_user_id, actor_account_id, ip_hash
  )
  VALUES (
    'consent_' || gen_random_uuid()::text,
    v_legacy_id,
    p_student_id,
    v_inst_id,
    'recruiter_discovery',
    false,
    p_actor_account_id::text,
    p_actor_account_id,
    p_ip_hash
  );

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id, institution_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    p_actor_account_id::text,
    v_actor_role,
    p_actor_account_id,
    v_inst_id,
    'RECRUITER_CONSENT_WITHDRAWN',
    'student',
    p_student_id::text,
    COALESCE(NULLIF(trim(p_reason), ''), 'Verified consent withdrawal'),
    'relational_rpc',
    jsonb_build_object('student_id', p_student_id)
  );

  INSERT INTO public.migration_sync_outbox (
    idempotency_key, aggregate_type, aggregate_id, aggregate_version, operation, payload
  )
  VALUES (
    format('withdraw_consent:%s:%s', p_student_id, v_new_ver),
    'student',
    p_student_id::text,
    v_new_ver,
    'withdraw_consent',
    jsonb_build_object('student_id', p_student_id, 'consent_recruiter_discovery', false)
  );

  RETURN jsonb_build_object(
    'student_id', p_student_id,
    'is_discoverable', false,
    'version', v_new_ver
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_recruiter_consent_atomic(
  p_student_id uuid,
  p_actor_account_id uuid,
  p_ip_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_inst_id uuid;
  v_student_account_id uuid;
  v_dob date;
  v_dob_verified boolean;
  v_stage_id text;
  v_is_demo boolean;
  v_legacy_id text;
  v_new_ver bigint;
  v_eligible boolean;
BEGIN
  SELECT s.institution_id, s.account_id, s.date_of_birth, s.dob_verified, s.stage_id, s.is_demo,
         COALESCE(s.legacy_id, s.id::text), s.last_projected_version + 1
  INTO v_inst_id, v_student_account_id, v_dob, v_dob_verified, v_stage_id, v_is_demo, v_legacy_id, v_new_ver
  FROM public.students s
  WHERE s.id = p_student_id AND s.is_active = true
  FOR UPDATE;

  IF v_inst_id IS NULL THEN
    RAISE EXCEPTION 'Student not found or inactive' USING ERRCODE = 'P0002';
  END IF;

  -- Strictly only an active linked student account may grant recruiter discovery opt-in
  IF v_student_account_id IS NULL OR p_actor_account_id IS DISTINCT FROM v_student_account_id THEN
    RAISE EXCEPTION 'Only an active linked owning student account may grant recruiter discovery consent' USING ERRCODE = '42501';
  END IF;

  -- Computes live against CURRENT_DATE so 18th-birthday opt-in works immediately without prior unrelated updates
  v_eligible := public.phoenix_compute_adult_eligibility(v_dob, v_dob_verified, v_stage_id);
  IF NOT v_eligible OR v_is_demo THEN
    RAISE EXCEPTION 'Student does not satisfy verified 18+ Stage 4..6 eligibility for recruiter consent' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.actor_account_id', p_actor_account_id::text, true);
  PERFORM set_config('app.audit_reason', 'Verified student recruiter consent opt-in', true);

  UPDATE public.students
  SET consent_recruiter_discovery = true,
      last_projected_version = v_new_ver
  WHERE id = p_student_id;

  INSERT INTO public.consent_records (
    id, student_id, student_uuid, institution_id, consent_type, granted, actor_user_id, actor_account_id, ip_hash
  )
  VALUES (
    'consent_' || gen_random_uuid()::text,
    v_legacy_id,
    p_student_id,
    v_inst_id,
    'recruiter_discovery',
    true,
    p_actor_account_id::text,
    p_actor_account_id,
    p_ip_hash
  );

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id, institution_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    p_actor_account_id::text,
    'student',
    p_actor_account_id,
    v_inst_id,
    'RECRUITER_CONSENT_GRANTED',
    'student',
    p_student_id::text,
    'Verified student recruiter consent opt-in',
    'relational_rpc',
    jsonb_build_object('student_id', p_student_id)
  );

  RETURN jsonb_build_object(
    'student_id', p_student_id,
    'is_adult_eligible', true,
    'is_discoverable', true,
    'version', v_new_ver
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_birthday_adult_eligibility()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.students s
  SET is_adult_eligible = true
  WHERE s.is_adult_eligible = false
    AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Company-Scoped Redacted Recruiter Views (Applications & Interviews)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.recruiter_application_views
WITH (security_barrier = true)
AS
SELECT
  -- Suppress stable application_id, candidate_id, and exact timestamps after consent withdrawal
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.id
    ELSE NULL
  END AS visible_application_id,
  app.company_id,
  app.job_id,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.candidate_id
    ELSE NULL
  END AS visible_candidate_id,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.status
    ELSE 'Consent Withdrawn'
  END AS status,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.created_at
    ELSE NULL
  END AS visible_created_at,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN date_trunc('month', app.created_at)
    ELSE NULL
  END AS submitted_month,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.updated_at
    ELSE NULL
  END AS visible_updated_at,
  (
    COALESCE(pcp.is_discoverable, false) = true
    AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
    AND COALESCE(s.consent_recruiter_discovery, false) = true
    AND COALESCE(s.is_active, false) = true
    AND COALESCE(s.is_demo, false) = false
  ) AS is_profile_visible,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN pcp.display_name
    ELSE 'Consent Withdrawn'
  END AS candidate_display_label,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN pcp.verified_skills
    ELSE '[]'::jsonb
  END AS visible_skills,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN pcp.portfolio_slug
    ELSE NULL
  END AS visible_portfolio_slug,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.match_score
    ELSE NULL
  END AS visible_match_score,
  CASE
    WHEN COALESCE(pcp.is_discoverable, false) = true
     AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
     AND COALESCE(s.consent_recruiter_discovery, false) = true
     AND COALESCE(s.is_active, false) = true
     AND COALESCE(s.is_demo, false) = false
    THEN app.cover_note
    ELSE '[Redacted — Consent Withdrawn]'
  END AS visible_cover_note
FROM public.applications app
JOIN public.students s ON s.id = app.candidate_id
LEFT JOIN public.public_candidate_profiles pcp ON pcp.student_id = s.id
WHERE (
    (SELECT auth.uid()) IS NULL
    AND COALESCE(NULLIF(current_setting('role', true), ''), current_user) IN ('postgres', 'supabase_admin', 'service_role')
  )
   OR EXISTS (
     SELECT 1 FROM public.recruiters r
     JOIN public.accounts a ON a.id = r.account_id
     WHERE r.company_id = app.company_id
       AND a.auth_user_id = (SELECT auth.uid())
       AND a.is_active = true
       AND r.is_active = true
       AND a.primary_role = 'recruiter'
   );

CREATE OR REPLACE VIEW public.recruiter_interview_views
WITH (security_barrier = true)
AS
SELECT
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.id
    ELSE NULL
  END AS visible_interview_id,
  iv.company_id,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.application_id
    ELSE NULL
  END AS visible_application_id,
  iv.job_id,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.candidate_id
    ELSE NULL
  END AS visible_candidate_id,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.scheduled_at
    ELSE NULL
  END AS visible_scheduled_at,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.mode
    ELSE NULL
  END AS mode,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.interviewer
    ELSE NULL
  END AS visible_interviewer,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.status
    ELSE 'Consent Withdrawn'
  END AS status,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.meeting_url
    ELSE NULL
  END AS visible_meeting_url,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN iv.notes
    ELSE '[Redacted — Consent Withdrawn]'
  END AS visible_notes,
  (
    COALESCE(pcp.is_discoverable, false) = true
    AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
    AND COALESCE(s.consent_recruiter_discovery, false) = true
    AND COALESCE(s.is_active, false) = true
    AND COALESCE(s.is_demo, false) = false
  ) AS is_profile_visible,
  CASE
    WHEN (
      COALESCE(pcp.is_discoverable, false) = true
      AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
      AND COALESCE(s.consent_recruiter_discovery, false) = true
      AND COALESCE(s.is_active, false) = true
      AND COALESCE(s.is_demo, false) = false
    ) THEN pcp.display_name
    ELSE 'Consent Withdrawn'
  END AS candidate_display_label
FROM public.interviews iv
JOIN public.applications app ON app.id = iv.application_id AND app.company_id = iv.company_id
JOIN public.students s ON s.id = app.candidate_id
LEFT JOIN public.public_candidate_profiles pcp ON pcp.student_id = s.id
WHERE (
    (SELECT auth.uid()) IS NULL
    AND COALESCE(NULLIF(current_setting('role', true), ''), current_user) IN ('postgres', 'supabase_admin', 'service_role')
  )
   OR EXISTS (
     SELECT 1 FROM public.recruiters r
     JOIN public.accounts a ON a.id = r.account_id
     WHERE r.company_id = iv.company_id
       AND a.auth_user_id = (SELECT auth.uid())
       AND a.is_active = true
       AND r.is_active = true
       AND a.primary_role = 'recruiter'
   );

REVOKE ALL ON TABLE public.recruiter_application_views FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.recruiter_application_views TO authenticated, service_role;
REVOKE ALL ON TABLE public.recruiter_interview_views FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.recruiter_interview_views TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Rate-Limit Counter & Causal Single-Flight Outbox Engine + Atomic Apply
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_record_rate_limit(
  p_bucket_key text,
  p_max_attempts integer,
  p_window_seconds integer,
  p_block_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_row public.login_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.login_rate_limits (bucket_key, attempt_count, window_started_at, blocked_until, updated_at)
  VALUES (p_bucket_key, 1, v_now, NULL, v_now)
  ON CONFLICT (bucket_key) DO UPDATE SET
    attempt_count = CASE
      WHEN public.login_rate_limits.blocked_until IS NOT NULL AND public.login_rate_limits.blocked_until > v_now
        THEN public.login_rate_limits.attempt_count
      WHEN public.login_rate_limits.window_started_at + make_interval(secs => p_window_seconds) <= v_now
        THEN 1
      ELSE public.login_rate_limits.attempt_count + 1
    END,
    window_started_at = CASE
      WHEN public.login_rate_limits.window_started_at + make_interval(secs => p_window_seconds) <= v_now
        AND (public.login_rate_limits.blocked_until IS NULL OR public.login_rate_limits.blocked_until <= v_now)
        THEN v_now
      ELSE public.login_rate_limits.window_started_at
    END,
    blocked_until = CASE
      WHEN public.login_rate_limits.blocked_until IS NOT NULL AND public.login_rate_limits.blocked_until > v_now
        THEN public.login_rate_limits.blocked_until
      WHEN (
        CASE
          WHEN public.login_rate_limits.window_started_at + make_interval(secs => p_window_seconds) <= v_now THEN 1
          ELSE public.login_rate_limits.attempt_count + 1
        END
      ) > p_max_attempts THEN v_now + make_interval(secs => p_block_seconds)
      ELSE NULL
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'allowed', (v_row.blocked_until IS NULL OR v_row.blocked_until <= v_now) AND v_row.attempt_count <= p_max_attempts,
    'attempt_count', v_row.attempt_count,
    'blocked_until', v_row.blocked_until
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reclaim_stale_outbox_locks(
  p_stale_after interval DEFAULT interval '5 minutes',
  p_expected_lease_token uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_reclaimed integer;
BEGIN
  UPDATE public.migration_sync_outbox
  SET status = 'retry_scheduled',
      locked_at = NULL,
      locked_by = NULL,
      lease_token = NULL,
      next_attempt_at = now(),
      last_error = COALESCE(last_error, '') || ' [Reclaimed stale worker lease]'
  WHERE status = 'processing'
    AND locked_at < (now() - p_stale_after)
    AND (p_expected_lease_token IS NULL OR lease_token = p_expected_lease_token);

  GET DIAGNOSTICS v_reclaimed = ROW_COUNT;
  RETURN v_reclaimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_outbox_batch(
  p_worker_id text,
  p_limit integer DEFAULT 50
)
RETURNS SETOF public.migration_sync_outbox
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF length(trim(COALESCE(p_worker_id, ''))) < 8 THEN
    RAISE EXCEPTION 'Globally unique worker ID required for outbox claim' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH lowest_per_aggregate AS (
    SELECT DISTINCT ON (o.aggregate_type, o.aggregate_id)
      o.id,
      o.sequence_no,
      o.aggregate_type,
      o.aggregate_id,
      o.aggregate_version,
      o.created_at
    FROM public.migration_sync_outbox o
    WHERE o.status IN ('pending', 'retry_scheduled')
      AND o.next_attempt_at <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.migration_sync_outbox active
        WHERE active.aggregate_type = o.aggregate_type
          AND active.aggregate_id = o.aggregate_id
          AND active.status IN ('processing', 'dead_letter')
          AND active.aggregate_version <= o.aggregate_version
      )
    ORDER BY o.aggregate_type, o.aggregate_id, o.aggregate_version ASC
  ),
  causal_ready AS (
    SELECT lpa.id
    FROM lowest_per_aggregate lpa
    LEFT JOIN public.migration_sync_checkpoints cp
      ON cp.aggregate_type = lpa.aggregate_type
     AND cp.aggregate_id = lpa.aggregate_id
    WHERE lpa.aggregate_version = COALESCE(cp.last_projected_version, 0) + 1
    ORDER BY lpa.sequence_no ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
  ),
  locked_rows AS (
    SELECT o.id
    FROM public.migration_sync_outbox o
    JOIN causal_ready cr ON cr.id = o.id
    FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE public.migration_sync_outbox o
  SET status = 'processing',
      locked_at = now(),
      locked_by = p_worker_id,
      lease_token = gen_random_uuid()
  FROM locked_rows lr
  WHERE o.id = lr.id
  RETURNING o.*;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_outbox_event_atomic(
  p_event_id uuid,
  p_worker_id text,
  p_lease_token uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_row public.migration_sync_outbox%ROWTYPE;
  v_cp_ver bigint := 0;
  v_affected integer := 0;
  v_standby_payload jsonb;
  v_actor_text text;
  v_actor_uuid uuid;
  v_actor_role text;
  v_student_inst uuid;
  v_audit_reason text;
  v_dob_actor_ok boolean := false;
BEGIN
  SELECT * INTO v_row FROM public.migration_sync_outbox WHERE id = p_event_id FOR UPDATE;
  IF v_row.id IS NULL THEN
    RETURN 'missing';
  END IF;

  -- Strict CSPRNG lease-token fencing (prevents collisions even across identical OS PIDs)
  IF p_lease_token IS NULL
     OR v_row.status <> 'processing'
     OR v_row.locked_by IS DISTINCT FROM p_worker_id
     OR v_row.lease_token IS DISTINCT FROM p_lease_token
     OR v_row.locked_at IS NULL
     OR v_row.locked_at < (now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'Outbox worker lease token lost, expired, or owned by another worker'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(last_projected_version, 0)
  INTO v_cp_ver
  FROM public.migration_sync_checkpoints
  WHERE aggregate_type = v_row.aggregate_type AND aggregate_id = v_row.aggregate_id;

  IF v_row.aggregate_version <= COALESCE(v_cp_ver, 0) THEN
    UPDATE public.migration_sync_outbox
    SET status = 'processed', processed_at = now(), locked_at = NULL, locked_by = NULL, lease_token = NULL, last_error = NULL
    WHERE id = p_event_id AND lease_token = p_lease_token;
    RETURN 'skipped_stale_or_duplicate';
  END IF;

  IF v_row.aggregate_version > COALESCE(v_cp_ver, 0) + 1 THEN
    RAISE EXCEPTION 'Missing predecessor aggregate version: expected %, got %',
      COALESCE(v_cp_ver, 0) + 1, v_row.aggregate_version USING ERRCODE = 'P0001';
  END IF;

  CASE v_row.operation
    WHEN 'withdraw_consent' THEN
      UPDATE public.students
      SET consent_recruiter_discovery = false,
          last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
      WHERE id = v_row.aggregate_id::uuid;
      GET DIAGNOSTICS v_affected = ROW_COUNT;
      IF v_affected = 0 THEN
        RAISE EXCEPTION 'Outbox target student % not found (0 rows affected)', v_row.aggregate_id USING ERRCODE = 'P0002';
      END IF;
    WHEN 'verify_dob' THEN
      -- Strictly validate and bind verified actor_account_id from outbox payload (NEVER trust pre-set session GUCs or fall back to student_id)
      v_actor_text := NULLIF(trim(COALESCE(v_row.payload->>'actor_account_id', '')), '');
      v_audit_reason := COALESCE(
        NULLIF(trim(COALESCE(v_row.payload->>'audit_reason', '')), ''),
        'Outbox verify_dob atomic replay'
      );
      IF v_actor_text IS NULL OR length(v_audit_reason) < 5 THEN
        RAISE EXCEPTION 'Outbox verify_dob requires valid actor_account_id and audit_reason (>= 5 chars)'
          USING ERRCODE = '42501';
      END IF;
      BEGIN
        v_actor_uuid := v_actor_text::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Outbox verify_dob actor_account_id is not a valid UUID'
          USING ERRCODE = '42501';
      END;

      SELECT s.institution_id INTO v_student_inst
      FROM public.students s
      WHERE s.id = v_row.aggregate_id::uuid;
      IF v_student_inst IS NULL THEN
        RAISE EXCEPTION 'Outbox target student % not found (0 rows affected)', v_row.aggregate_id USING ERRCODE = 'P0002';
      END IF;

      SELECT a.primary_role,
             (
               (a.primary_role IN ('admin', 'teacher', 'counsellor') AND a.institution_id = v_student_inst)
               OR EXISTS (
                 SELECT 1 FROM public.platform_admins pa
                 WHERE pa.account_id = a.id AND pa.is_active = true
               )
             )
      INTO v_actor_role, v_dob_actor_ok
      FROM public.accounts a
      WHERE a.id = v_actor_uuid AND a.is_active = true;

      IF NOT COALESCE(v_dob_actor_ok, false) THEN
        RAISE EXCEPTION 'Outbox verify_dob rejected: actor % lacks active authority for student institution', v_actor_uuid
          USING ERRCODE = '42501';
      END IF;

      PERFORM set_config('app.actor_account_id', v_actor_uuid::text, true);
      PERFORM set_config('app.audit_reason', v_audit_reason, true);

      UPDATE public.students
      SET dob_verified = COALESCE((v_row.payload->>'dob_verified')::boolean, false),
          date_of_birth = COALESCE((v_row.payload->>'date_of_birth')::date, date_of_birth),
          last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
      WHERE id = v_row.aggregate_id::uuid;
      GET DIAGNOSTICS v_affected = ROW_COUNT;
      IF v_affected = 0 THEN
        RAISE EXCEPTION 'Outbox target student % not found (0 rows affected)', v_row.aggregate_id USING ERRCODE = 'P0002';
      END IF;

      INSERT INTO public.audit_logs (
        id, actor_user_id, actor_role, actor_account_id, institution_id,
        action, target_type, target_id, audit_reason, source_stage, metadata
      )
      VALUES (
        'audit_' || gen_random_uuid()::text,
        v_actor_uuid::text,
        v_actor_role,
        v_actor_uuid,
        v_student_inst,
        'OUTBOX_DOB_VERIFIED',
        'student',
        v_row.aggregate_id,
        v_audit_reason,
        'outbox_worker',
        jsonb_build_object(
          'outbox_event_id', p_event_id,
          'dob_verified', COALESCE((v_row.payload->>'dob_verified')::boolean, false)
        )
      );
    WHEN 'upsert' THEN
      IF v_row.aggregate_type = 'account' THEN
        UPDATE public.accounts
        SET full_name = COALESCE(v_row.payload->>'full_name', full_name),
            title = COALESCE(v_row.payload->>'title', title),
            last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
        WHERE id = v_row.aggregate_id::uuid;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
      ELSIF v_row.aggregate_type = 'student' THEN
        UPDATE public.students
        SET bio = COALESCE(v_row.payload->>'bio', bio),
            location = COALESCE(v_row.payload->>'location', location),
            last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
        WHERE id = v_row.aggregate_id::uuid;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
      ELSE
        RAISE EXCEPTION 'Unsupported upsert aggregate_type: %', v_row.aggregate_type USING ERRCODE = '22023';
      END IF;
      IF v_affected = 0 THEN
        RAISE EXCEPTION 'Outbox target %.% not found (0 rows affected)', v_row.aggregate_type, v_row.aggregate_id USING ERRCODE = 'P0002';
      END IF;
    WHEN 'delete' THEN
      IF v_row.aggregate_type = 'student' THEN
        UPDATE public.students
        SET is_active = false,
            last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
        WHERE id = v_row.aggregate_id::uuid;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
      ELSIF v_row.aggregate_type = 'account' THEN
        UPDATE public.accounts
        SET is_active = false,
            last_projected_version = GREATEST(last_projected_version, v_row.aggregate_version)
        WHERE id = v_row.aggregate_id::uuid;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
      ELSE
        RAISE EXCEPTION 'Unsupported delete aggregate_type: %', v_row.aggregate_type USING ERRCODE = '22023';
      END IF;
      IF v_affected = 0 THEN
        RAISE EXCEPTION 'Outbox target %.% not found (0 rows affected)', v_row.aggregate_type, v_row.aggregate_id USING ERRCODE = 'P0002';
      END IF;
    WHEN 'snapshot_sync' THEN
      -- Real atomic warm-standby snapshot projection verifying payload SHA-256 & monotonic version
      SELECT public.export_relational_snapshot_jsonb() INTO v_standby_payload;
      IF v_standby_payload IS NULL OR jsonb_typeof(v_standby_payload) <> 'object' THEN
        RAISE EXCEPTION 'snapshot_sync failed: relational snapshot returned empty or invalid payload' USING ERRCODE = 'P0002';
      END IF;
      INSERT INTO public.phoenix_state_standby (id, source_version, payload_sha256, payload, updated_at)
      VALUES (
        'main',
        v_row.aggregate_version,
        encode(sha256(convert_to(v_standby_payload::text, 'UTF8')), 'hex'),
        v_standby_payload,
        now()
      )
      ON CONFLICT (id) DO UPDATE SET
        source_version = EXCLUDED.source_version,
        payload_sha256 = EXCLUDED.payload_sha256,
        payload = EXCLUDED.payload,
        updated_at = now()
      WHERE public.phoenix_state_standby.source_version < EXCLUDED.source_version;
      GET DIAGNOSTICS v_affected = ROW_COUNT;
      IF v_affected = 0 THEN
        RAISE EXCEPTION 'snapshot_sync standby write affected 0 rows or attempted stale version %', v_row.aggregate_version USING ERRCODE = 'P0001';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unsupported outbox operation: %', v_row.operation USING ERRCODE = '22023';
  END CASE;

  INSERT INTO public.migration_sync_checkpoints (aggregate_type, aggregate_id, last_projected_version, last_sequence_no, updated_at)
  VALUES (v_row.aggregate_type, v_row.aggregate_id, v_row.aggregate_version, v_row.sequence_no, now())
  ON CONFLICT (aggregate_type, aggregate_id) DO UPDATE SET
    last_projected_version = GREATEST(public.migration_sync_checkpoints.last_projected_version, EXCLUDED.last_projected_version),
    last_sequence_no = GREATEST(public.migration_sync_checkpoints.last_sequence_no, EXCLUDED.last_sequence_no),
    updated_at = now();

  UPDATE public.migration_sync_outbox
  SET status = 'processed', processed_at = now(), locked_at = NULL, locked_by = NULL, lease_token = NULL, last_error = NULL
  WHERE id = p_event_id AND lease_token = p_lease_token;

  RETURN 'processed';
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_outbox_event_result(
  p_event_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_success boolean,
  p_error_message text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_row public.migration_sync_outbox%ROWTYPE;
  v_next_attempts integer;
  v_next_status text;
BEGIN
  SELECT * INTO v_row FROM public.migration_sync_outbox WHERE id = p_event_id FOR UPDATE;
  IF v_row.id IS NULL THEN
    RETURN 'missing';
  END IF;

  IF p_lease_token IS NULL
     OR v_row.status <> 'processing'
     OR v_row.locked_by IS DISTINCT FROM p_worker_id
     OR v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'Outbox worker lease token mismatch when marking result'
      USING ERRCODE = '42501';
  END IF;

  IF p_success THEN
    RETURN public.apply_outbox_event_atomic(p_event_id, p_worker_id, p_lease_token);
  END IF;

  v_next_attempts := v_row.attempt_count + 1;
  v_next_status := CASE WHEN v_next_attempts >= 10 THEN 'dead_letter' ELSE 'retry_scheduled' END;

  UPDATE public.migration_sync_outbox
  SET status = v_next_status,
      attempt_count = v_next_attempts,
      locked_at = NULL,
      locked_by = NULL,
      lease_token = NULL,
      last_error = left(COALESCE(p_error_message, 'Unknown outbox failure'), 2000),
      next_attempt_at = CASE
        WHEN v_next_status = 'dead_letter' THEN now()
        ELSE now() + make_interval(secs => LEAST(3600, (power(2, v_next_attempts))::integer * 5))
      END
  WHERE id = p_event_id AND lease_token = p_lease_token;

  RETURN v_next_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.replay_dead_letter_outbox_event(
  p_event_id uuid,
  p_actor_account_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_role text;
  v_has_perm boolean := false;
  v_updated public.migration_sync_outbox%ROWTYPE;
BEGIN
  IF p_actor_account_id IS NULL OR length(trim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Audited platform operator and reason (>= 5 chars) required for dead-letter replay' USING ERRCODE = '42501';
  END IF;

  -- Strictly require active platform_admins with explicit can_replay_outbox permission (ordinary institution admins DENIED)
  SELECT a.primary_role,
         EXISTS (
           SELECT 1 FROM public.platform_admins pa
           WHERE pa.account_id = a.id AND pa.is_active = true AND pa.can_replay_outbox = true
         )
  INTO v_actor_role, v_has_perm
  FROM public.accounts a
  WHERE a.id = p_actor_account_id AND a.is_active = true;

  IF NOT COALESCE(v_has_perm, false) THEN
    RAISE EXCEPTION 'Forbidden: platform_admins with can_replay_outbox privilege required for global dead-letter replay'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.migration_sync_outbox
  SET status = 'pending',
      attempt_count = 0,
      next_attempt_at = now(),
      locked_at = NULL,
      locked_by = NULL,
      lease_token = NULL,
      last_error = 'Replayed by platform operator: ' || trim(p_reason)
  WHERE id = p_event_id AND status = 'dead_letter'
  RETURNING * INTO v_updated;

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'Dead-letter outbox event not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    p_actor_account_id::text,
    v_actor_role,
    p_actor_account_id,
    'OUTBOX_DEAD_LETTER_REPLAYED',
    'migration_sync_outbox',
    p_event_id::text,
    trim(p_reason),
    'relational_rpc',
    jsonb_build_object('aggregate_type', v_updated.aggregate_type, 'aggregate_id', v_updated.aggregate_id, 'aggregate_version', v_updated.aggregate_version)
  );

  RETURN jsonb_build_object('id', v_updated.id, 'status', v_updated.status);
END;
$$;

-- Reconciles outbox health WITHOUT treating normal sequence_no identity gaps as errors
CREATE OR REPLACE FUNCTION public.reconcile_outbox_state()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH pending_agg_gaps AS (
    SELECT o.aggregate_type, o.aggregate_id, MIN(o.aggregate_version) AS lowest_pending_version,
           COALESCE(cp.last_projected_version, 0) AS projected_version
    FROM public.migration_sync_outbox o
    LEFT JOIN public.migration_sync_checkpoints cp
      ON cp.aggregate_type = o.aggregate_type AND cp.aggregate_id = o.aggregate_id
    WHERE o.status IN ('pending', 'retry_scheduled', 'processing')
    GROUP BY o.aggregate_type, o.aggregate_id, cp.last_projected_version
    HAVING MIN(o.aggregate_version) > COALESCE(cp.last_projected_version, 0) + 1
  )
  SELECT jsonb_build_object(
    'pending_count', (SELECT count(*) FROM public.migration_sync_outbox WHERE status = 'pending'),
    'retry_scheduled_count', (SELECT count(*) FROM public.migration_sync_outbox WHERE status = 'retry_scheduled'),
    'processing_count', (SELECT count(*) FROM public.migration_sync_outbox WHERE status = 'processing'),
    'stale_processing_count', (SELECT count(*) FROM public.migration_sync_outbox WHERE status = 'processing' AND locked_at < now() - interval '5 minutes'),
    'dead_letter_count', (SELECT count(*) FROM public.migration_sync_outbox WHERE status = 'dead_letter'),
    'causal_version_gap_count', (SELECT count(*) FROM pending_agg_gaps)
  );
$$;

-- ---------------------------------------------------------------------------
-- 6. Single-Snapshot Atomic Reverse-Projection Export RPC (Repeatable Read View)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.export_relational_snapshot_jsonb()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'capturedAt', now(),
    'institutions', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.name) FROM public.institutions i), '[]'::jsonb),
    'companies', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name) FROM public.companies c), '[]'::jsonb),
    'accounts', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', a.id, 'legacy_id', a.legacy_id, 'email', a.email, 'full_name', a.full_name,
          'primary_role', a.primary_role, 'title', a.title, 'institution_id', a.institution_id,
          'avatar_initials', a.avatar_initials, 'is_active', a.is_active, 'is_demo', a.is_demo,
          'created_at', a.created_at, 'password_hash', ac.password_hash,
          'requires_password_reset', ac.requires_password_reset,
          'session_generation', ac.session_generation, 'password_updated_at', ac.password_updated_at
        ) ORDER BY a.created_at ASC, a.id ASC
      )
      FROM public.accounts a LEFT JOIN public.account_credentials ac ON ac.account_id = a.id
    ), '[]'::jsonb),
    'students', COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at, s.id) FROM public.students s), '[]'::jsonb),
    'teachers', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.teachers t), '[]'::jsonb),
    'teacher_assignments', COALESCE((SELECT jsonb_agg(to_jsonb(ta) ORDER BY ta.id) FROM public.teacher_assignments ta WHERE ta.is_active = true), '[]'::jsonb),
    'parents', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.parents p), '[]'::jsonb),
    'guardian_links', COALESCE((SELECT jsonb_agg(to_jsonb(gl) ORDER BY gl.verified_at ASC, gl.id ASC) FROM public.guardian_links gl), '[]'::jsonb),
    'counsellors', COALESCE((SELECT jsonb_agg(to_jsonb(cn) ORDER BY cn.id) FROM public.counsellors cn), '[]'::jsonb),
    'counsellor_guidance_notes', COALESCE((SELECT jsonb_agg(to_jsonb(cgn)) FROM public.counsellor_guidance_notes cgn), '[]'::jsonb),
    'projects', COALESCE((SELECT jsonb_agg(to_jsonb(pr) ORDER BY pr.id) FROM public.projects pr), '[]'::jsonb),
    'project_assignments', COALESCE((SELECT jsonb_agg(to_jsonb(pa) ORDER BY pa.id) FROM public.project_assignments pa), '[]'::jsonb),
    'project_submissions', COALESCE((SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.submitted_at DESC) FROM public.project_submissions ps), '[]'::jsonb),
    'evaluations', COALESCE((SELECT jsonb_agg(to_jsonb(ev) ORDER BY ev.created_at DESC) FROM public.evaluations ev), '[]'::jsonb),
    'certificates', COALESCE((SELECT jsonb_agg(to_jsonb(cert) ORDER BY cert.issue_date DESC) FROM public.certificates cert), '[]'::jsonb),
    'skills', COALESCE((SELECT jsonb_agg(to_jsonb(sk)) FROM public.skills sk), '[]'::jsonb),
    'career_assessments', COALESCE((SELECT jsonb_agg(to_jsonb(ca)) FROM public.career_assessments ca), '[]'::jsonb),
    'career_prep_profiles', COALESCE((SELECT jsonb_agg(to_jsonb(cp)) FROM public.career_prep_profiles cp), '[]'::jsonb),
    'career_pathways', COALESCE((SELECT jsonb_agg(to_jsonb(cw)) FROM public.career_pathways cw), '[]'::jsonb),
    'higher_ed_specializations', COALESCE((SELECT jsonb_agg(to_jsonb(hs)) FROM public.higher_ed_specializations hs), '[]'::jsonb),
    'mentors', COALESCE((SELECT jsonb_agg(to_jsonb(m)) FROM public.mentors m), '[]'::jsonb),
    'mentorship_requests', COALESCE((SELECT jsonb_agg(to_jsonb(mr)) FROM public.mentorship_requests mr), '[]'::jsonb),
    'student_timeline_events', COALESCE((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.occurred_on DESC) FROM public.student_timeline_events st), '[]'::jsonb),
    'jobs', COALESCE((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.created_at DESC) FROM public.jobs j), '[]'::jsonb),
    'applications', COALESCE((SELECT jsonb_agg(to_jsonb(ap) ORDER BY ap.created_at DESC) FROM public.applications ap), '[]'::jsonb),
    'interviews', COALESCE((SELECT jsonb_agg(to_jsonb(iv) ORDER BY iv.scheduled_at DESC) FROM public.interviews iv), '[]'::jsonb),
    'guidance_meetings', COALESCE((SELECT jsonb_agg(to_jsonb(gm) ORDER BY gm.scheduled_for DESC) FROM public.guidance_meetings gm), '[]'::jsonb),
    'notifications', COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC) FROM public.notifications n), '[]'::jsonb),
    'revoked_sessions', COALESCE((SELECT jsonb_agg(to_jsonb(rs)) FROM public.revoked_sessions rs), '[]'::jsonb),
    'password_resets', COALESCE((SELECT jsonb_agg(to_jsonb(pwr)) FROM public.password_resets pwr), '[]'::jsonb),
    'guardian_invites', COALESCE((SELECT jsonb_agg(to_jsonb(gi)) FROM public.guardian_invites gi), '[]'::jsonb),
    'parent_teacher_messages', COALESCE((SELECT jsonb_agg(to_jsonb(ptm) ORDER BY ptm.created_at ASC) FROM public.parent_teacher_messages ptm), '[]'::jsonb),
    'consent_records', COALESCE((SELECT jsonb_agg(to_jsonb(cr) ORDER BY cr.recorded_at DESC) FROM public.consent_records cr), '[]'::jsonb),
    'audit_logs', COALESCE((SELECT jsonb_agg(to_jsonb(al) ORDER BY al.created_at DESC) FROM public.audit_logs al), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- 7. Single-Transaction Atomic Reverse-Projection Commit (Expected Revision + Archives)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_reverse_projection_atomic(
  p_expected_revision bigint,
  p_target_revision bigint,
  p_phoenix_payload jsonb,
  p_guardian_archive jsonb,
  p_student_archive jsonb,
  p_actor_account_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_live_rev bigint;
  v_actor_role text;
  v_is_operator boolean := false;
  v_guardian_count integer := 0;
  v_student_count integer := 0;
BEGIN
  IF p_actor_account_id IS NULL OR length(trim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Audited operator and reason required for reverse projection commit' USING ERRCODE = '42501';
  END IF;

  -- Strictly require active platform_admins with explicit can_commit_global_rollback (ordinary institution admins DENIED)
  SELECT a.primary_role,
         EXISTS (
           SELECT 1 FROM public.platform_admins pa
           WHERE pa.account_id = a.id AND pa.is_active = true AND pa.can_commit_global_rollback = true
         )
  INTO v_actor_role, v_is_operator
  FROM public.accounts a
  WHERE a.id = p_actor_account_id AND a.is_active = true;

  IF NOT COALESCE(v_is_operator, false) THEN
    RAISE EXCEPTION 'Forbidden: platform_admins with can_commit_global_rollback privilege required for global reverse projection'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_revision IS DISTINCT FROM p_expected_revision + 1
     OR jsonb_typeof(p_phoenix_payload) <> 'object'
     OR jsonb_typeof(p_guardian_archive) <> 'array'
     OR jsonb_typeof(p_student_archive) <> 'array' THEN
    RAISE EXCEPTION 'Invalid reverse-projection payload or target revision' USING ERRCODE = '22023';
  END IF;

  -- Lock live phoenix_state main row and assert exact expected revision
  SELECT COALESCE(revision, 0) INTO v_live_rev
  FROM public.phoenix_state
  WHERE id = 'main'
  FOR UPDATE;

  IF v_live_rev IS NULL THEN
    RAISE EXCEPTION 'Live phoenix_state main row missing' USING ERRCODE = 'P0002';
  END IF;

  IF v_live_rev IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Reverse projection revision conflict: expected %, live %', p_expected_revision, v_live_rev
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.guardian_links_rollback_archive (
    parent_id, student_id, institution_id, link_role, is_primary_legacy, verified_at, revoked_at
  )
  SELECT
    (r->>'parent_id')::uuid,
    (r->>'student_id')::uuid,
    (r->>'institution_id')::uuid,
    r->>'link_role',
    COALESCE((r->>'is_primary_legacy')::boolean, false),
    (r->>'verified_at')::timestamptz,
    NULLIF(r->>'revoked_at', '')::timestamptz
  FROM jsonb_array_elements(p_guardian_archive) r
  ON CONFLICT (parent_id, student_id) DO UPDATE SET
    institution_id = EXCLUDED.institution_id,
    link_role = EXCLUDED.link_role,
    is_primary_legacy = EXCLUDED.is_primary_legacy,
    verified_at = EXCLUDED.verified_at,
    revoked_at = EXCLUDED.revoked_at,
    captured_at = now();
  GET DIAGNOSTICS v_guardian_count = ROW_COUNT;

  INSERT INTO public.student_rollback_archive (
    student_id, legacy_id, account_id, account_legacy_id, institution_id,
    date_of_birth, dob_verified, is_adult_eligible, consent_recruiter_discovery
  )
  SELECT
    (r->>'student_id')::uuid,
    NULLIF(r->>'legacy_id', ''),
    NULLIF(r->>'account_id', '')::uuid,
    NULLIF(r->>'account_legacy_id', ''),
    (r->>'institution_id')::uuid,
    (r->>'date_of_birth')::date,
    COALESCE((r->>'dob_verified')::boolean, false),
    COALESCE((r->>'is_adult_eligible')::boolean, false),
    COALESCE((r->>'consent_recruiter_discovery')::boolean, false)
  FROM jsonb_array_elements(p_student_archive) r
  ON CONFLICT (student_id) DO UPDATE SET
    legacy_id = EXCLUDED.legacy_id,
    account_id = EXCLUDED.account_id,
    account_legacy_id = EXCLUDED.account_legacy_id,
    institution_id = EXCLUDED.institution_id,
    date_of_birth = EXCLUDED.date_of_birth,
    dob_verified = EXCLUDED.dob_verified,
    is_adult_eligible = EXCLUDED.is_adult_eligible,
    consent_recruiter_discovery = EXCLUDED.consent_recruiter_discovery,
    captured_at = now();
  GET DIAGNOSTICS v_student_count = ROW_COUNT;

  UPDATE public.phoenix_state
  SET payload = p_phoenix_payload,
      revision = p_target_revision,
      updated_at = now()
  WHERE id = 'main';

  INSERT INTO public.audit_logs (
    id, actor_user_id, actor_role, actor_account_id,
    action, target_type, target_id, audit_reason, source_stage, metadata
  )
  VALUES (
    'audit_' || gen_random_uuid()::text,
    p_actor_account_id::text,
    v_actor_role,
    p_actor_account_id,
    'PHASE2_REVERSE_PROJECTION_COMMITTED',
    'phoenix_state',
    'main',
    trim(p_reason),
    'relational_rpc',
    jsonb_build_object(
      'expected_revision', p_expected_revision,
      'target_revision', p_target_revision,
      'guardian_archive_count', v_guardian_count,
      'student_archive_count', v_student_count
    )
  );

  RETURN jsonb_build_object(
    'revision', p_target_revision,
    'guardian_archive_count', v_guardian_count,
    'student_archive_count', v_student_count
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Strict Service-Role Execution Lockout on All Server RPCs
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.register_verified_parent_atomic(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_verified_parent_atomic(text, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.redeem_guardian_invite_for_existing_parent_atomic(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_guardian_invite_for_existing_parent_atomic(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.withdraw_recruiter_consent_atomic(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_recruiter_consent_atomic(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.grant_recruiter_consent_atomic(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_recruiter_consent_atomic(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.refresh_birthday_adult_eligibility() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_birthday_adult_eligibility() TO service_role;

REVOKE ALL ON FUNCTION public.check_and_record_rate_limit(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_record_rate_limit(text, integer, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.reclaim_stale_outbox_locks(interval, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_stale_outbox_locks(interval, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.claim_outbox_batch(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_batch(text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.apply_outbox_event_atomic(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_outbox_event_atomic(uuid, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.mark_outbox_event_result(uuid, text, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_outbox_event_result(uuid, text, uuid, boolean, text) TO service_role;

REVOKE ALL ON FUNCTION public.replay_dead_letter_outbox_event(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replay_dead_letter_outbox_event(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_outbox_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_outbox_state() TO service_role;

REVOKE ALL ON FUNCTION public.export_relational_snapshot_jsonb() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_relational_snapshot_jsonb() TO service_role;

REVOKE ALL ON FUNCTION public.commit_reverse_projection_atomic(bigint, bigint, jsonb, jsonb, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_reverse_projection_atomic(bigint, bigint, jsonb, jsonb, jsonb, uuid, text) TO service_role;

COMMIT;
