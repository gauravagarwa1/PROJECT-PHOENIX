-- =============================================================================
-- REVIEW-ONLY SQL PROPOSAL: M3 — Role Helpers, Column Grants, Triggers, Indexes & RLS
-- File: docs/phase2-review-sql/migrations/20261226020000_m3_grants_triggers_indexes_rls.sql
-- Status: UNEXECUTED REVIEW ARTIFACT (DO NOT COPY TO supabase/migrations/ UNREVIEWED)
-- Target Engine: PostgreSQL 17.12+
-- =============================================================================
--
-- 1. PURPOSE
--    (a) Define trusted DB role helpers (`phoenix_is_normal_client`,
--        `phoenix_is_service_server`, `phoenix_is_migration_runner`,
--        `phoenix_has_audit_context`) plus `phoenix_compute_adult_eligibility()`.
--    (b) Reconcile column-level privileges so `authenticated` has ZERO direct
--        SELECT/UPDATE access to protected columns on `accounts` and `students`.
--    (c) Eliminate direct recruiter table SELECT bypass on `applications` and
--        `interviews` (recruiters read ONLY redacted views installed in M4).
--    (d) Attach 4-layer Class 6+ DOB sanity (<= CURRENT_DATE - 5 years), dynamic
--        18+ birthday eligibility, candidate sync, and immutability triggers.
--    (e) Create covering FK indexes + single-flight outbox index (`uq_p2_outbox_one_processing_per_agg`).
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Role Classifiers & Dynamic Birthday Eligibility Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.phoenix_is_normal_client()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT current_user IN ('anon', 'authenticated');
$$;

CREATE OR REPLACE FUNCTION public.phoenix_is_service_server()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT current_user = 'service_role';
$$;

CREATE OR REPLACE FUNCTION public.phoenix_is_migration_runner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT current_user IN ('postgres', 'supabase_admin');
$$;

CREATE OR REPLACE FUNCTION public.phoenix_has_audit_context()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor_raw text;
  v_actor_uuid uuid;
  v_reason text;
BEGIN
  -- Normal clients can NEVER satisfy privileged audit context by spoofing session GUCs.
  IF public.phoenix_is_normal_client() THEN
    RETURN false;
  END IF;

  v_actor_raw := NULLIF(trim(COALESCE(current_setting('app.actor_account_id', true), '')), '');
  v_reason := NULLIF(trim(COALESCE(current_setting('app.audit_reason', true), '')), '');

  IF v_actor_raw IS NULL OR v_reason IS NULL OR length(v_reason) < 5 THEN
    RETURN false;
  END IF;

  BEGIN
    v_actor_uuid := v_actor_raw::uuid;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;

  RETURN EXISTS (
    SELECT 1
    FROM public.accounts a
    WHERE a.id = v_actor_uuid
      AND a.is_active = true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.phoenix_compute_adult_eligibility(
  p_date_of_birth date,
  p_dob_verified boolean,
  p_stage_id text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT COALESCE(p_dob_verified, false) = true
     AND p_date_of_birth IS NOT NULL
     AND p_date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date
     AND p_stage_id IN ('stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment');
$$;

REVOKE ALL ON FUNCTION public.phoenix_is_normal_client() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phoenix_is_normal_client() TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.phoenix_is_service_server() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_is_service_server() TO service_role;
REVOKE ALL ON FUNCTION public.phoenix_is_migration_runner() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_is_migration_runner() TO service_role;
REVOKE ALL ON FUNCTION public.phoenix_has_audit_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_has_audit_context() TO service_role;
REVOKE ALL ON FUNCTION public.phoenix_compute_adult_eligibility(date, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phoenix_compute_adult_eligibility(date, boolean, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Reconciled Column-Level Privileges & Recruiter Direct-Table Lockout
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, full_name, title, avatar_initials, created_at, updated_at)
  ON public.accounts TO authenticated;

REVOKE ALL ON TABLE public.students FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  legacy_id,
  account_id,
  full_name,
  class_label,
  section,
  stage_id,
  class_id,
  cohort_id,
  stream,
  degree,
  specialization,
  bio,
  location,
  career_goal,
  target_career_legacy_id,
  overall_progress,
  completed_projects_count,
  streak_days,
  badges,
  resume_headline,
  avatar_initials,
  is_active,
  created_at,
  updated_at
) ON public.students TO authenticated;

REVOKE ALL ON TABLE public.public_candidate_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  student_id,
  display_name,
  headline,
  stage_label,
  degree,
  specialization,
  city,
  verified_skills,
  verified_projects_count,
  verified_certificates_count,
  portfolio_slug,
  is_discoverable,
  is_demo,
  updated_at
) ON public.public_candidate_profiles TO authenticated;

-- Note: `applications` and `interviews` have strict RLS excluding recruiters;
-- recruiters read ONLY `recruiter_application_views` and `recruiter_interview_views` (M4).
GRANT SELECT ON TABLE public.institutions, public.academic_years, public.classes, public.cohorts,
  public.teachers, public.parents, public.counsellors, public.companies, public.recruiters,
  public.guardian_links, public.teacher_assignments, public.projects, public.project_assignments,
  public.project_submissions, public.evaluations, public.certificates, public.skills,
  public.career_assessments, public.career_prep_profiles, public.career_pathways,
  public.higher_ed_specializations, public.mentors, public.mentorship_requests,
  public.guidance_meetings, public.counsellor_guidance_notes,
  public.parent_teacher_messages, public.student_portfolios, public.student_timeline_events,
  public.learning_resources, public.opportunities, public.jobs, public.applications,
  public.interviews, public.notifications
TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Live Dynamic Eligibility View (Evaluated Daily Against CURRENT_DATE)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.student_effective_eligibility
WITH (security_barrier = true)
AS
SELECT
  s.id AS student_id,
  s.account_id,
  s.institution_id,
  s.stage_id,
  s.dob_verified,
  public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) AS effective_is_adult_eligible,
  (
    public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id)
    AND COALESCE(s.consent_recruiter_discovery, false) = true
    AND COALESCE(s.is_active, false) = true
    AND COALESCE(s.is_demo, false) = false
  ) AS effective_is_discoverable
FROM public.students s;

REVOKE ALL ON TABLE public.student_effective_eligibility FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Security, Dynamic Birthday Eligibility & Immutability Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_protect_account_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.phoenix_is_normal_client() THEN
    IF NEW.primary_role IS DISTINCT FROM OLD.primary_role
       OR NEW.institution_id IS DISTINCT FROM OLD.institution_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id THEN
      RAISE EXCEPTION 'Forbidden modification of protected account governance columns'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_protect_immutable ON public.accounts;
CREATE TRIGGER trg_accounts_protect_immutable
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_account_immutable_fields();

CREATE OR REPLACE FUNCTION public.fn_enforce_student_adult_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.date_of_birth < DATE '1920-01-01'
     OR NEW.date_of_birth > (CURRENT_DATE - INTERVAL '5 years')::date THEN
    RAISE EXCEPTION 'Invalid student date_of_birth (%): must be between 1920-01-01 and CURRENT_DATE - 5 years',
      NEW.date_of_birth USING ERRCODE = '22023';
  END IF;

  IF public.phoenix_is_normal_client() THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'Direct client student creation forbidden' USING ERRCODE = '42501';
    END IF;
    IF NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth
       OR NEW.dob_verified IS DISTINCT FROM OLD.dob_verified
       OR NEW.is_adult_eligible IS DISTINCT FROM OLD.is_adult_eligible
       OR NEW.institution_id IS DISTINCT FROM OLD.institution_id
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      RAISE EXCEPTION 'Forbidden client modification of protected student eligibility or tenant columns'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.dob_verified = true
     AND COALESCE(OLD.dob_verified, false) = false
     AND NOT public.phoenix_is_migration_runner() THEN
    IF NOT public.phoenix_has_audit_context() THEN
      RAISE EXCEPTION 'DOB verification upgrade requires audited actor and reason context'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW.is_adult_eligible := public.phoenix_compute_adult_eligibility(
    NEW.date_of_birth,
    NEW.dob_verified,
    NEW.stage_id
  );

  IF NOT NEW.is_adult_eligible OR NOT NEW.is_active THEN
    NEW.consent_recruiter_discovery := false;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_students_enforce_eligibility ON public.students;
CREATE TRIGGER trg_students_enforce_eligibility
  BEFORE INSERT OR UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_student_adult_eligibility();

CREATE OR REPLACE FUNCTION public.fn_sync_public_candidate_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_eligible boolean;
  v_discoverable boolean;
BEGIN
  v_eligible := public.phoenix_compute_adult_eligibility(NEW.date_of_birth, NEW.dob_verified, NEW.stage_id);
  v_discoverable := (
    v_eligible = true
    AND COALESCE(NEW.consent_recruiter_discovery, false) = true
    AND COALESCE(NEW.is_active, false) = true
    AND COALESCE(NEW.is_demo, false) = false
  );

  INSERT INTO public.public_candidate_profiles (
    student_id,
    display_name,
    headline,
    stage_label,
    degree,
    specialization,
    city,
    is_discoverable,
    is_demo,
    consent_withdrawn_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.full_name,
    NEW.resume_headline,
    NEW.class_label,
    NEW.degree,
    NEW.specialization,
    NEW.location,
    v_discoverable,
    NEW.is_demo,
    CASE WHEN NOT v_discoverable AND TG_OP = 'UPDATE' AND OLD.consent_recruiter_discovery = true THEN now() ELSE NULL END,
    now()
  )
  ON CONFLICT (student_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    headline = EXCLUDED.headline,
    stage_label = EXCLUDED.stage_label,
    degree = EXCLUDED.degree,
    specialization = EXCLUDED.specialization,
    city = EXCLUDED.city,
    is_discoverable = EXCLUDED.is_discoverable,
    is_demo = EXCLUDED.is_demo,
    consent_withdrawn_at = CASE
      WHEN EXCLUDED.is_discoverable THEN NULL
      WHEN public.public_candidate_profiles.is_discoverable = true AND NOT EXCLUDED.is_discoverable THEN now()
      ELSE public.public_candidate_profiles.consent_withdrawn_at
    END,
    updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_students_sync_candidate_profile ON public.students;
CREATE TRIGGER trg_students_sync_candidate_profile
  AFTER INSERT OR UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_public_candidate_profile();

CREATE OR REPLACE FUNCTION public.fn_protect_immutable_certificates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Issued certificates cannot be deleted; use audited revocation instead'
      USING ERRCODE = '42501';
  END IF;

  IF public.phoenix_is_normal_client() THEN
    RAISE EXCEPTION 'Clients cannot alter issued certificates' USING ERRCODE = '42501';
  END IF;

  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Already-revoked certificates are immutable' USING ERRCODE = '42501';
  END IF;

  IF NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.institution_id IS DISTINCT FROM OLD.institution_id
     OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id
     OR NEW.evaluation_id IS DISTINCT FROM OLD.evaluation_id
     OR NEW.credential_code IS DISTINCT FROM OLD.credential_code
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.issue_date IS DISTINCT FROM OLD.issue_date THEN
    RAISE EXCEPTION 'Certificate core metadata cannot be altered after issuance' USING ERRCODE = '42501';
  END IF;

  IF NEW.revoked_at IS NOT NULL AND NOT public.phoenix_is_migration_runner() THEN
    IF NOT public.phoenix_has_audit_context()
       OR length(trim(COALESCE(NEW.revocation_reason, ''))) < 5 THEN
      RAISE EXCEPTION 'Certificate revocation requires verified active actor audit context and revocation reason'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_certificates_immutable ON public.certificates;
CREATE TRIGGER trg_certificates_immutable
  BEFORE UPDATE OR DELETE ON public.certificates
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_immutable_certificates();

CREATE OR REPLACE FUNCTION public.fn_protect_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is strictly append-only' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_audit_logs_append_only();

CREATE OR REPLACE FUNCTION public.fn_protect_global_projects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.phoenix_is_normal_client() AND COALESCE(OLD.is_global_catalog, NEW.is_global_catalog, false) THEN
    RAISE EXCEPTION 'Global project catalog cannot be modified by clients' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_protect_global ON public.projects;
CREATE TRIGGER trg_projects_protect_global
  BEFORE INSERT OR UPDATE OR DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_global_projects();

CREATE OR REPLACE FUNCTION public.fn_block_recruiter_actions_without_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_eligible_and_consented boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'applications' THEN
    -- Preserve internal withdrawals/declines; block advancing to shortlist, interview, or offer when consent withdrawn
    IF NEW.status NOT IN ('shortlisted', 'interview_scheduled', 'interviewing', 'offer_extended', 'offered') THEN
      RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.status = OLD.status AND NEW.recruiter_notes IS NOT DISTINCT FROM OLD.recruiter_notes THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT (
    public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id)
    AND COALESCE(s.consent_recruiter_discovery, false) = true
    AND COALESCE(s.is_active, false) = true
    AND COALESCE(s.is_demo, false) = false
  )
  INTO v_eligible_and_consented
  FROM public.students s
  WHERE s.id = NEW.candidate_id;

  IF NOT COALESCE(v_eligible_and_consented, false) THEN
    RAISE EXCEPTION 'Recruiter shortlist, interview scheduling, or offer blocked: candidate consent withdrawn or ineligible'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_applications_require_consent_advance ON public.applications;
CREATE TRIGGER trg_applications_require_consent_advance
  BEFORE INSERT OR UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_recruiter_actions_without_consent();

DROP TRIGGER IF EXISTS trg_interviews_require_consent_schedule ON public.interviews;
CREATE TRIGGER trg_interviews_require_consent_schedule
  BEFORE INSERT OR UPDATE ON public.interviews
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_recruiter_actions_without_consent();

-- ---------------------------------------------------------------------------
-- 5. Covering FK, Tenant & Single-Flight Outbox Indexes (`idx_p2_*` / `uq_p2_*`)
-- ---------------------------------------------------------------------------
CREATE INDEX idx_p2_accounts_inst ON public.accounts (institution_id) WHERE institution_id IS NOT NULL;
CREATE INDEX idx_p2_accounts_auth_uid ON public.accounts (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX idx_p2_students_inst_stage ON public.students (institution_id, stage_id);
CREATE INDEX idx_p2_students_account ON public.students (account_id);
CREATE INDEX idx_p2_students_birthday_refresh ON public.students (date_of_birth)
  WHERE dob_verified = true AND is_adult_eligible = false AND is_active = true;
CREATE INDEX idx_p2_pcp_discoverable ON public.public_candidate_profiles (student_id)
  WHERE is_discoverable = true AND is_demo = false;
CREATE INDEX idx_p2_teachers_inst ON public.teachers (institution_id);
CREATE INDEX idx_p2_counsellors_inst ON public.counsellors (institution_id);
CREATE INDEX idx_p2_recruiters_company ON public.recruiters (company_id);
CREATE INDEX idx_p2_guardian_invites_student ON public.guardian_invites (institution_id, student_id);
CREATE INDEX idx_p2_guardian_invites_unredeemed ON public.guardian_invites (code_hash) WHERE used_at IS NULL;
CREATE INDEX idx_p2_guardian_links_student ON public.guardian_links (institution_id, student_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_p2_guardian_links_parent ON public.guardian_links (parent_id, institution_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_p2_teacher_assignments_teacher ON public.teacher_assignments (institution_id, teacher_id, student_id) WHERE is_active = true;
CREATE INDEX idx_p2_project_assignments_student ON public.project_assignments (institution_id, student_id, status);
CREATE INDEX idx_p2_project_submissions_assign ON public.project_submissions (institution_id, assignment_id, student_id);
CREATE INDEX idx_p2_evaluations_assign ON public.evaluations (institution_id, assignment_id, created_at DESC);
CREATE INDEX idx_p2_certificates_student ON public.certificates (institution_id, student_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_p2_skills_student ON public.skills (institution_id, student_id);
CREATE INDEX idx_p2_ptm_parent_teacher ON public.parent_teacher_messages (institution_id, parent_id, student_id, teacher_id, created_at DESC);
CREATE INDEX idx_p2_jobs_company_status ON public.jobs (company_id, status);
CREATE INDEX idx_p2_applications_company_job ON public.applications (company_id, job_id, status);
CREATE INDEX idx_p2_applications_candidate ON public.applications (candidate_id, created_at DESC);
CREATE INDEX idx_p2_interviews_company_app ON public.interviews (company_id, application_id);
CREATE INDEX idx_p2_notifications_recipient ON public.notifications (recipient_account_id, is_read, created_at DESC);
CREATE INDEX idx_p2_outbox_poll ON public.migration_sync_outbox (next_attempt_at, sequence_no)
  WHERE status IN ('pending', 'retry_scheduled');
CREATE INDEX idx_p2_outbox_processing ON public.migration_sync_outbox (locked_at)
  WHERE status = 'processing';
-- Mathematically enforces single active flight per aggregate across concurrent workers
CREATE UNIQUE INDEX uq_p2_outbox_one_processing_per_agg
  ON public.migration_sync_outbox (aggregate_type, aggregate_id)
  WHERE status = 'processing';

-- ---------------------------------------------------------------------------
-- 5b. Narrowly Scoped SECURITY DEFINER RLS Boolean Helpers
--     Derive caller identity strictly from auth.uid(); prevent recursive RLS and
--     never expose protected accounts/students columns to authenticated callers.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.phoenix_rls_is_self_account(p_account_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_account_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.id = p_account_id
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_can_access_institution(p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_institution_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND (
       EXISTS (
         SELECT 1
         FROM public.accounts a
         WHERE a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.institution_id = p_institution_id
       )
       OR EXISTS (
         SELECT 1
         FROM public.guardian_links gl
         JOIN public.parents p ON p.id = gl.parent_id
         JOIN public.accounts a ON a.id = p.account_id
         WHERE gl.institution_id = p_institution_id
           AND gl.revoked_at IS NULL
           AND p.is_active = true
           AND a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.primary_role = 'parent'
       )
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_inst_member(p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_institution_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.institution_id = p_institution_id
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_inst_counsellor_or_admin(p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_institution_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.institution_id = p_institution_id
         AND a.primary_role IN ('counsellor', 'admin')
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_owning_active_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_student_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.students s
       JOIN public.accounts a ON a.id = s.account_id
       WHERE s.id = p_student_id
         AND s.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'student'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_assigned_teacher_for_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_student_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.students s
       JOIN public.teacher_assignments ta
         ON ta.student_id = s.id AND ta.institution_id = s.institution_id
       JOIN public.teachers t
         ON t.id = ta.teacher_id AND t.institution_id = ta.institution_id
       JOIN public.accounts a
         ON a.id = t.account_id
       WHERE s.id = p_student_id
         AND ta.is_active = true
         AND t.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'teacher'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_verified_guardian_for_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_student_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.students s
       JOIN public.guardian_links gl
         ON gl.student_id = s.id AND gl.institution_id = s.institution_id
       JOIN public.parents p
         ON p.id = gl.parent_id
       JOIN public.accounts a
         ON a.id = p.account_id
       WHERE s.id = p_student_id
         AND gl.revoked_at IS NULL
         AND p.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'parent'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_inst_staff_for_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_student_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.students s
       JOIN public.accounts a
         ON a.institution_id = s.institution_id
       WHERE s.id = p_student_id
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role IN ('counsellor', 'admin')
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_active_recruiter_for_company(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_company_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.recruiters r
       JOIN public.accounts a ON a.id = r.account_id
       WHERE r.company_id = p_company_id
         AND r.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'recruiter'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_can_recruiter_discover_student(p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_student_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.recruiters r
       JOIN public.accounts a ON a.id = r.account_id
       WHERE r.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'recruiter'
     )
     AND EXISTS (
       SELECT 1
       FROM public.public_candidate_profiles pcp
       JOIN public.students s ON s.id = pcp.student_id
       WHERE pcp.student_id = p_student_id
         AND pcp.is_discoverable = true
         AND pcp.is_demo = false
         AND public.phoenix_compute_adult_eligibility(s.date_of_birth, s.dob_verified, s.stage_id) = true
         AND s.consent_recruiter_discovery = true
         AND s.is_active = true
         AND s.is_demo = false
     );
$$;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_self_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_self_account(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_can_access_institution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_can_access_institution(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_inst_member(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_inst_member(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_inst_counsellor_or_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_inst_counsellor_or_admin(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_owning_active_student(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_owning_active_student(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_assigned_teacher_for_student(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_assigned_teacher_for_student(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_verified_guardian_for_student(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_verified_guardian_for_student(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_inst_staff_for_student(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_inst_staff_for_student(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_active_recruiter_for_company(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_active_recruiter_for_company(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_can_recruiter_discover_student(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_can_recruiter_discover_student(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.phoenix_rls_has_active_account()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.auth_user_id = auth.uid()
         AND a.is_active = true
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_inst_admin(p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_institution_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.institution_id = p_institution_id
         AND a.primary_role = 'admin'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_owning_parent(p_parent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_parent_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.parents p
       JOIN public.accounts a ON a.id = p.account_id
       WHERE p.id = p_parent_id
         AND p.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'parent'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_inst_admin_for_parent(p_parent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_parent_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.guardian_links gl
       JOIN public.accounts a ON a.institution_id = gl.institution_id
       WHERE gl.parent_id = p_parent_id
         AND gl.revoked_at IS NULL
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'admin'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_owning_teacher(p_teacher_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_teacher_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.teachers t
       JOIN public.accounts a ON a.id = t.account_id AND a.institution_id = t.institution_id
       WHERE t.id = p_teacher_id
         AND t.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'teacher'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_parent_or_student_assigned_teacher(p_teacher_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_teacher_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND (
       EXISTS (
         SELECT 1
         FROM public.teacher_assignments ta
         JOIN public.students s ON s.id = ta.student_id AND s.institution_id = ta.institution_id
         JOIN public.accounts a ON a.id = s.account_id
         WHERE ta.teacher_id = p_teacher_id
           AND ta.is_active = true
           AND s.is_active = true
           AND a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.primary_role = 'student'
       )
       OR EXISTS (
         SELECT 1
         FROM public.teacher_assignments ta
         JOIN public.guardian_links gl ON gl.student_id = ta.student_id AND gl.institution_id = ta.institution_id
         JOIN public.parents p ON p.id = gl.parent_id
         JOIN public.accounts a ON a.id = p.account_id
         WHERE ta.teacher_id = p_teacher_id
           AND ta.is_active = true
           AND gl.revoked_at IS NULL
           AND p.is_active = true
           AND a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.primary_role = 'parent'
       )
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_owning_counsellor(p_counsellor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_counsellor_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.counsellors c
       JOIN public.accounts a ON a.id = c.account_id AND a.institution_id = c.institution_id
       WHERE c.id = p_counsellor_id
         AND c.is_active = true
         AND a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role = 'counsellor'
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_student_or_parent_for_counsellor(p_counsellor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT p_counsellor_id IS NOT NULL
     AND auth.uid() IS NOT NULL
     AND (
       EXISTS (
         SELECT 1
         FROM public.guidance_meetings gm
         JOIN public.students s ON s.id = gm.student_id AND s.institution_id = gm.institution_id
         JOIN public.accounts a ON a.id = s.account_id
         WHERE gm.counsellor_id = p_counsellor_id
           AND s.is_active = true
           AND a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.primary_role = 'student'
       )
       OR EXISTS (
         SELECT 1
         FROM public.guidance_meetings gm
         JOIN public.guardian_links gl ON gl.student_id = gm.student_id AND gl.institution_id = gm.institution_id
         JOIN public.parents p ON p.id = gl.parent_id
         JOIN public.accounts a ON a.id = p.account_id
         WHERE gm.counsellor_id = p_counsellor_id
           AND gl.revoked_at IS NULL
           AND p.is_active = true
           AND a.auth_user_id = auth.uid()
           AND a.is_active = true
           AND a.primary_role = 'parent'
       )
     );
$$;

CREATE OR REPLACE FUNCTION public.phoenix_rls_is_non_recruiter_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.accounts a
       WHERE a.auth_user_id = auth.uid()
         AND a.is_active = true
         AND a.primary_role <> 'recruiter'
     );
$$;

REVOKE ALL ON FUNCTION public.phoenix_rls_has_active_account() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_has_active_account() TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_inst_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_inst_admin(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_owning_parent(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_owning_parent(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_inst_admin_for_parent(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_inst_admin_for_parent(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_owning_teacher(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_owning_teacher(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_parent_or_student_assigned_teacher(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_parent_or_student_assigned_teacher(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_owning_counsellor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_owning_counsellor(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_student_or_parent_for_counsellor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_student_or_parent_for_counsellor(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.phoenix_rls_is_non_recruiter_active() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phoenix_rls_is_non_recruiter_active() TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Multi-Tenant & 6-Role RLS Policies (Delegated Strictly to Trusted Helpers)
-- ---------------------------------------------------------------------------
CREATE POLICY p2_accounts_select_self ON public.accounts
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_self_account(id));

CREATE POLICY p2_institutions_select_scoped ON public.institutions
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_can_access_institution(id));

CREATE POLICY p2_students_select_self ON public.students
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_owning_active_student(id));

CREATE POLICY p2_students_select_assigned_teacher ON public.students
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_assigned_teacher_for_student(id));

CREATE POLICY p2_students_select_verified_multi_inst_parent ON public.students
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_verified_guardian_for_student(id));

CREATE POLICY p2_students_select_inst_staff_admin ON public.students
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_inst_staff_for_student(id));

CREATE POLICY p2_pcp_select_consented_recruiter ON public.public_candidate_profiles
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_can_recruiter_discover_student(student_id));

CREATE POLICY p2_certificates_select_scoped ON public.certificates
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_counsellor_or_admin(institution_id)
    OR (
      certificates.revoked_at IS NULL
      AND public.phoenix_rls_can_recruiter_discover_student(student_id)
    )
  );

CREATE POLICY p2_jobs_select_scoped ON public.jobs
  FOR SELECT TO authenticated
  USING (
    status = 'open'
    OR public.phoenix_rls_is_active_recruiter_for_company(company_id)
  );

-- Direct applications/interviews table reads: STUDENT OWNER ONLY (no direct recruiter reads bypassing redaction views!)
CREATE POLICY p2_applications_select_candidate_only ON public.applications
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_owning_active_student(candidate_id));

CREATE POLICY p2_interviews_select_candidate_only ON public.interviews
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_owning_active_student(candidate_id));

CREATE POLICY p2_notifications_select_owner ON public.notifications
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_self_account(recipient_account_id));

CREATE POLICY p2_counsellor_notes_select_restricted ON public.counsellor_guidance_notes
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_inst_counsellor_or_admin(institution_id));

CREATE POLICY p2_projects_select_scoped ON public.projects
  FOR SELECT TO authenticated
  USING (
    is_global_catalog = true
    OR public.phoenix_rls_is_inst_member(institution_id)
  );

CREATE POLICY p2_academic_years_select_scoped ON public.academic_years
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_can_access_institution(institution_id));

CREATE POLICY p2_classes_select_scoped ON public.classes
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_can_access_institution(institution_id));

CREATE POLICY p2_cohorts_select_scoped ON public.cohorts
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_can_access_institution(institution_id));

CREATE POLICY p2_companies_select_scoped ON public.companies
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_active_recruiter_for_company(id)
    OR (
      is_active = true
      AND verified_partner = true
      AND public.phoenix_rls_is_non_recruiter_active()
    )
  );

CREATE POLICY p2_recruiters_select_company_only ON public.recruiters
  FOR SELECT TO authenticated
  USING (public.phoenix_rls_is_active_recruiter_for_company(company_id));

CREATE POLICY p2_teachers_select_scoped ON public.teachers
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_teacher(id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
    OR public.phoenix_rls_is_parent_or_student_assigned_teacher(id)
  );

CREATE POLICY p2_parents_select_scoped ON public.parents
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_parent(id)
    OR public.phoenix_rls_is_inst_admin_for_parent(id)
  );

CREATE POLICY p2_counsellors_select_scoped ON public.counsellors
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_counsellor(id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
    OR public.phoenix_rls_is_student_or_parent_for_counsellor(id)
  );

CREATE POLICY p2_guardian_links_select_scoped ON public.guardian_links
  FOR SELECT TO authenticated
  USING (
    revoked_at IS NULL
    AND (
      public.phoenix_rls_is_owning_parent(parent_id)
      OR public.phoenix_rls_is_owning_active_student(student_id)
      OR public.phoenix_rls_is_inst_admin(institution_id)
    )
  );

CREATE POLICY p2_teacher_assignments_select_scoped ON public.teacher_assignments
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_teacher(teacher_id)
    OR public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
  );

CREATE POLICY p2_project_assignments_select_scoped ON public.project_assignments
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
    OR (
      status = 'approved'
      AND public.phoenix_rls_can_recruiter_discover_student(student_id)
    )
  );

CREATE POLICY p2_project_submissions_select_scoped ON public.project_submissions
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
  );

CREATE POLICY p2_evaluations_select_scoped ON public.evaluations
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
  );

CREATE POLICY p2_skills_select_scoped ON public.skills
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
    OR public.phoenix_rls_can_recruiter_discover_student(student_id)
  );

CREATE POLICY p2_career_assessments_select_scoped ON public.career_assessments
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
  );

CREATE POLICY p2_career_prep_profiles_select_scoped ON public.career_prep_profiles
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
  );

CREATE POLICY p2_mentorship_requests_select_scoped ON public.mentorship_requests
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
  );

CREATE POLICY p2_guidance_meetings_select_scoped ON public.guidance_meetings
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_owning_counsellor(counsellor_id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
  );

CREATE POLICY p2_parent_teacher_messages_select_scoped ON public.parent_teacher_messages
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_parent(parent_id)
    OR public.phoenix_rls_is_owning_teacher(teacher_id)
    OR public.phoenix_rls_is_inst_admin(institution_id)
  );

CREATE POLICY p2_student_portfolios_select_scoped ON public.student_portfolios
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
    OR (
      visibility = 'consented_recruiters'
      AND public.phoenix_rls_can_recruiter_discover_student(student_id)
    )
  );

CREATE POLICY p2_student_timeline_events_select_scoped ON public.student_timeline_events
  FOR SELECT TO authenticated
  USING (
    public.phoenix_rls_is_owning_active_student(student_id)
    OR public.phoenix_rls_is_verified_guardian_for_student(student_id)
    OR public.phoenix_rls_is_assigned_teacher_for_student(student_id)
    OR public.phoenix_rls_is_inst_staff_for_student(student_id)
  );

CREATE POLICY p2_catalog_authenticated_read_learning_resources
  ON public.learning_resources FOR SELECT TO authenticated
  USING (public.phoenix_rls_has_active_account());

CREATE POLICY p2_catalog_authenticated_read_opportunities
  ON public.opportunities FOR SELECT TO authenticated
  USING (public.phoenix_rls_has_active_account());

CREATE POLICY p2_catalog_authenticated_read_careers ON public.career_pathways FOR SELECT TO authenticated USING (public.phoenix_rls_has_active_account());
CREATE POLICY p2_catalog_authenticated_read_specs ON public.higher_ed_specializations FOR SELECT TO authenticated USING (public.phoenix_rls_has_active_account());
CREATE POLICY p2_catalog_authenticated_read_mentors ON public.mentors FOR SELECT TO authenticated USING (public.phoenix_rls_has_active_account());

-- Explicit deny-all client policies on server-only security, archive, migration & operational tables
DO $$
DECLARE
  v_srv text;
  v_server_only CONSTANT text[] := ARRAY[
    'account_credentials',
    'platform_admins',
    'guardian_invites',
    'password_resets',
    'revoked_sessions',
    'login_rate_limits',
    'migration_runs',
    'migration_sync_outbox',
    'migration_sync_checkpoints',
    'phoenix_state_standby',
    'guardian_links_rollback_archive',
    'student_rollback_archive',
    'user_roles'
  ];
BEGIN
  FOREACH v_srv IN ARRAY v_server_only LOOP
    EXECUTE format('DROP POLICY IF EXISTS p2_deny_clients ON public.%I', v_srv);
    EXECUTE format(
      'CREATE POLICY p2_deny_clients ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
      v_srv
    );
  END LOOP;
END $$;

COMMIT;
