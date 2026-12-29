-- =============================================================================
-- REVIEW-ONLY SQL PROPOSAL: M2 — Non-Destructive v1 Archive & Complete Normalized Schema
-- File: docs/phase2-review-sql/migrations/20261226010000_m2_uuid_schema.sql
-- Status: UNEXECUTED REVIEW ARTIFACT (DO NOT COPY TO supabase/migrations/ UNREVIEWED)
-- Target Engine: PostgreSQL 17.12+
-- =============================================================================
--
-- 1. PURPOSE
--    (a) Keep active Phase 1 tables (`phoenix_state`, `audit_logs`,
--        `revoked_sessions`, `student_profiles`, `consent_records`) online in `public`.
--    (b) Relocate ONLY verified 0-row colliding Phase 1 tables (all 11 collisions) to
--        `phoenix_v1_archive` (`ALTER TABLE ... SET SCHEMA`, ZERO `DROP TABLE`).
--    (c) Align `students.stage_id` exactly with app `AcademicStageId` (`stage_1_6_8`..`stage_6_employment`).
--    (d) Enforce full cross-entity composite FK consistency across:
--        - `project_submissions` -> `(institution_id, assignment_id, student_id)`
--        - `evaluations` -> `(institution_id, assignment_id, student_id)` AND
--          `(institution_id, assignment_id, submission_id, student_id) ON DELETE SET NULL (submission_id)`
--        - `certificates` -> `(institution_id, assignment_id, student_id)` & `(institution_id, evaluation_id, student_id)` `ON DELETE RESTRICT`
--        - `interviews` -> `(company_id, application_id, job_id, candidate_id)` `ON DELETE CASCADE`
--    (e) Create all 49 normalized UUID tables (plus 3 additively evolved live v1 tables),
--        nullable `account_id` strictly for unattached legacy/profile-only records
--        (`account_credentials` never fabricated for profile-only records), plus
--        granular `platform_admins` global permissions, outbox `lease_token`,
--        `phoenix_state_standby` for atomic `snapshot_sync`, `mentors`,
--        `mentorship_requests`, `career_pathways`, `higher_ed_specializations`,
--        `career_prep_profiles`, `migration_runs`, `student_rollback_archive`,
--        `guardian_links_rollback_archive`, `migration_sync_outbox`, and
--        `migration_sync_checkpoints`.
--
-- 2. TRANSACTION & FAILURE HANDLING
--    Single DDL transaction (`BEGIN; ... COMMIT;`). Aborts immediately if M1 baseline
--    snapshot is missing or any moved table has > 0 rows.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS phoenix_v1_archive;
REVOKE ALL ON SCHEMA phoenix_v1_archive FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Safety guard & non-destructive relocation of verified 0-row colliding v1 tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_bak_exists boolean;
  v_tbl text;
  v_cnt bigint;
  v_move_tables CONSTANT text[] := ARRAY[
    'institutions',
    'user_roles',
    'projects',
    'project_assignments',
    'project_submissions',
    'certificates',
    'mentorship_requests',
    'student_portfolios',
    'interviews',
    'notifications',
    'login_rate_limits'
  ];
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.phoenix_state_archive WHERE snapshot_tag = 'pre_phase2_baseline'
  ) INTO v_bak_exists;

  IF NOT v_bak_exists THEN
    RAISE EXCEPTION 'M2 aborted: pre_phase2_baseline snapshot from M1 not found';
  END IF;

  FOREACH v_tbl IN ARRAY v_move_tables LOOP
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      IF to_regclass(format('phoenix_v1_archive.%I', v_tbl)) IS NOT NULL THEN
        RAISE EXCEPTION 'M2 aborted: phoenix_v1_archive.% already exists', v_tbl;
      END IF;
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_cnt;
      IF v_cnt > 0 THEN
        RAISE EXCEPTION 'M2 aborted: public.% has % rows; refusing non-empty relocation', v_tbl, v_cnt;
      END IF;
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA phoenix_v1_archive', v_tbl);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Tenants, Academic Structure & Industry Companies
-- ---------------------------------------------------------------------------
CREATE TABLE public.institutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  name text NOT NULL UNIQUE,
  type text NOT NULL CHECK (type IN ('school', 'university', 'bootcamp', 'other')),
  city text,
  state text,
  country text NOT NULL DEFAULT 'India',
  is_active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.institutions FROM PUBLIC, anon, authenticated;
ALTER TABLE public.institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institutions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.academic_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  label text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  is_current boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on > starts_on),
  UNIQUE (institution_id, label),
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.academic_years FROM PUBLIC, anon, authenticated;
ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_years FORCE ROW LEVEL SECURITY;

CREATE TABLE public.classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  academic_year_id uuid NOT NULL,
  stage_id text NOT NULL,
  name text NOT NULL,
  section text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, academic_year_id) REFERENCES public.academic_years(institution_id, id) ON DELETE RESTRICT,
  UNIQUE (institution_id, id),
  UNIQUE (institution_id, academic_year_id, name, section)
);
REVOKE ALL ON TABLE public.classes FROM PUBLIC, anon, authenticated;
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classes FORCE ROW LEVEL SECURITY;

CREATE TABLE public.cohorts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  class_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE CASCADE,
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.cohorts FROM PUBLIC, anon, authenticated;
ALTER TABLE public.cohorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cohorts FORCE ROW LEVEL SECURITY;

CREATE TABLE public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  name text NOT NULL UNIQUE,
  industry text NOT NULL DEFAULT 'Technology',
  location text NOT NULL DEFAULT '',
  tagline text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  website text,
  verified_partner boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.companies FROM PUBLIC, anon, authenticated;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Accounts, Isolated Credentials, Roles & Platform Admins
-- ---------------------------------------------------------------------------
CREATE TABLE public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  auth_user_id uuid UNIQUE,
  email text NOT NULL,
  full_name text NOT NULL,
  primary_role text NOT NULL CHECK (primary_role IN ('student', 'teacher', 'parent', 'counsellor', 'admin', 'recruiter')),
  title text NOT NULL DEFAULT '',
  institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT,
  avatar_initials text NOT NULL DEFAULT 'PX',
  is_active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false,
  last_projected_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (institution_id, id)
);
CREATE UNIQUE INDEX uq_accounts_lower_email ON public.accounts (lower(email));
REVOKE ALL ON TABLE public.accounts FROM PUBLIC, anon, authenticated;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts FORCE ROW LEVEL SECURITY;

CREATE TABLE public.account_credentials (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  password_hash text,
  requires_password_reset boolean NOT NULL DEFAULT false,
  session_generation integer NOT NULL DEFAULT 0 CHECK (session_generation >= 0),
  password_updated_at timestamptz NOT NULL DEFAULT now(),
  failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (requires_password_reset = true OR password_hash IS NOT NULL)
);
REVOKE ALL ON TABLE public.account_credentials FROM PUBLIC, anon, authenticated;
ALTER TABLE public.account_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_credentials FORCE ROW LEVEL SECURITY;

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('student', 'teacher', 'parent', 'counsellor', 'admin', 'recruiter')),
  granted_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, role, institution_id)
);
REVOKE ALL ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles FORCE ROW LEVEL SECURITY;

CREATE TABLE public.platform_admins (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  can_replay_outbox boolean NOT NULL DEFAULT false,
  can_commit_global_rollback boolean NOT NULL DEFAULT false,
  granted_reason text NOT NULL,
  granted_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.platform_admins FROM PUBLIC, anon, authenticated;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. Role Entities (Stage IDs aligned cleanly with src/types/phoenix.ts)
-- ---------------------------------------------------------------------------
CREATE TABLE public.students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  -- Nullable strictly for legacy/profile-only records without a login account;
  -- any non-null account_id MUST reference an actual public.accounts row in matching institution.
  account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  class_label text NOT NULL,
  section text,
  stage_id text NOT NULL CHECK (stage_id IN (
    'stage_1_6_8',
    'stage_2_9_10',
    'stage_3_11_12',
    'stage_4_graduation',
    'stage_5_career_prep',
    'stage_6_employment'
  )),
  class_id uuid,
  cohort_id uuid,
  stream text,
  degree text,
  specialization text,
  bio text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  career_goal text,
  target_career_legacy_id text,
  overall_progress numeric(5,2) NOT NULL DEFAULT 0 CHECK (overall_progress >= 0 AND overall_progress <= 100),
  completed_projects_count integer NOT NULL DEFAULT 0 CHECK (completed_projects_count >= 0),
  streak_days integer NOT NULL DEFAULT 0 CHECK (streak_days >= 0),
  badges text[] NOT NULL DEFAULT ARRAY[]::text[],
  resume_headline text NOT NULL DEFAULT '',
  avatar_initials text NOT NULL DEFAULT 'ST',
  date_of_birth date NOT NULL,
  dob_verified boolean NOT NULL DEFAULT false,
  is_adult_eligible boolean NOT NULL DEFAULT false,
  consent_recruiter_discovery boolean NOT NULL DEFAULT false,
  needs_guidance boolean NOT NULL DEFAULT false,
  guidance_reason text,
  roll_number text,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false,
  last_projected_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, account_id) REFERENCES public.accounts(institution_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE SET NULL (class_id),
  FOREIGN KEY (institution_id, cohort_id) REFERENCES public.cohorts(institution_id, id) ON DELETE SET NULL (cohort_id),
  CONSTRAINT chk_dob_bounds CHECK (date_of_birth >= DATE '1920-01-01'),
  CONSTRAINT chk_adult_requires_verified_dob_and_stage CHECK (
    NOT is_adult_eligible OR (
      dob_verified = true
      AND stage_id IN ('stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment')
    )
  ),
  CONSTRAINT chk_consent_requires_adult_eligible CHECK (NOT consent_recruiter_discovery OR is_adult_eligible),
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.students FROM PUBLIC, anon, authenticated;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students FORCE ROW LEVEL SECURITY;

CREATE TABLE public.public_candidate_profiles (
  student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  headline text NOT NULL DEFAULT '',
  stage_label text NOT NULL,
  degree text,
  specialization text,
  city text,
  verified_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  verified_projects_count integer NOT NULL DEFAULT 0,
  verified_certificates_count integer NOT NULL DEFAULT 0,
  portfolio_slug text UNIQUE,
  is_discoverable boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  consent_withdrawn_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.public_candidate_profiles FROM PUBLIC, anon, authenticated;
ALTER TABLE public.public_candidate_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_candidate_profiles FORCE ROW LEVEL SECURITY;

CREATE TABLE public.teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  email text NOT NULL DEFAULT '',
  department text,
  classes_handled text[] NOT NULL DEFAULT ARRAY[]::text[],
  subjects text[] NOT NULL DEFAULT ARRAY[]::text[],
  bio text NOT NULL DEFAULT '',
  avatar_initials text NOT NULL DEFAULT 'TC',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, account_id) REFERENCES public.accounts(institution_id, id) ON DELETE RESTRICT,
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.teachers FROM PUBLIC, anon, authenticated;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers FORCE ROW LEVEL SECURITY;

CREATE TABLE public.parents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  email text NOT NULL,
  relation text NOT NULL DEFAULT 'Parent',
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.parents FROM PUBLIC, anon, authenticated;
ALTER TABLE public.parents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parents FORCE ROW LEVEL SECURITY;

CREATE TABLE public.counsellors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  email text NOT NULL DEFAULT '',
  specialty text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, account_id) REFERENCES public.accounts(institution_id, id) ON DELETE RESTRICT,
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.counsellors FROM PUBLIC, anon, authenticated;
ALTER TABLE public.counsellors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.counsellors FORCE ROW LEVEL SECURITY;

CREATE TABLE public.recruiters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  account_id uuid UNIQUE NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  designation text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);
REVOKE ALL ON TABLE public.recruiters FROM PUBLIC, anon, authenticated;
ALTER TABLE public.recruiters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recruiters FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 5. Guardian Invites, Multi-Institution Links & Rollback Archive Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.guardian_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  code_hash text NOT NULL UNIQUE,
  invited_parent_email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by_parent_id uuid REFERENCES public.parents(id) ON DELETE SET NULL,
  issued_by_account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, issued_by_account_id) REFERENCES public.accounts(institution_id, id) ON DELETE RESTRICT,
  UNIQUE (institution_id, id)
);
REVOKE ALL ON TABLE public.guardian_invites FROM PUBLIC, anon, authenticated;
ALTER TABLE public.guardian_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardian_invites FORCE ROW LEVEL SECURITY;

CREATE TABLE public.guardian_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  parent_id uuid NOT NULL REFERENCES public.parents(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  invite_id uuid,
  link_role text NOT NULL DEFAULT 'parent' CHECK (link_role IN ('parent', 'guardian')),
  verified_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, invite_id) REFERENCES public.guardian_invites(institution_id, id) ON DELETE SET NULL (invite_id),
  UNIQUE (parent_id, student_id),
  UNIQUE (institution_id, parent_id, student_id)
);
REVOKE ALL ON TABLE public.guardian_links FROM PUBLIC, anon, authenticated;
ALTER TABLE public.guardian_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardian_links FORCE ROW LEVEL SECURITY;

CREATE TABLE public.guardian_links_rollback_archive (
  parent_id uuid NOT NULL,
  student_id uuid NOT NULL,
  institution_id uuid NOT NULL,
  link_role text NOT NULL,
  is_primary_legacy boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL,
  revoked_at timestamptz,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (parent_id, student_id)
);
REVOKE ALL ON TABLE public.guardian_links_rollback_archive FROM PUBLIC, anon, authenticated;
ALTER TABLE public.guardian_links_rollback_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardian_links_rollback_archive FORCE ROW LEVEL SECURITY;

CREATE TABLE public.student_rollback_archive (
  student_id uuid PRIMARY KEY,
  legacy_id text,
  account_id uuid NOT NULL,
  account_legacy_id text,
  institution_id uuid NOT NULL,
  date_of_birth date NOT NULL,
  dob_verified boolean NOT NULL,
  is_adult_eligible boolean NOT NULL,
  consent_recruiter_discovery boolean NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.student_rollback_archive FROM PUBLIC, anon, authenticated;
ALTER TABLE public.student_rollback_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_rollback_archive FORCE ROW LEVEL SECURITY;

CREATE TABLE public.teacher_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  teacher_id uuid NOT NULL,
  student_id uuid NOT NULL,
  class_id uuid,
  cohort_id uuid,
  subject text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE SET NULL (class_id),
  FOREIGN KEY (institution_id, cohort_id) REFERENCES public.cohorts(institution_id, id) ON DELETE SET NULL (cohort_id),
  UNIQUE (institution_id, teacher_id, student_id)
);
REVOKE ALL ON TABLE public.teacher_assignments FROM PUBLIC, anon, authenticated;
ALTER TABLE public.teacher_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_assignments FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 6. Projects, Submissions, Evaluations, Certificates & Skills (Strict Relational Consistency)
-- ---------------------------------------------------------------------------
CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT,
  created_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  title text NOT NULL,
  short_description text NOT NULL DEFAULT '',
  domain text NOT NULL,
  stage_id text NOT NULL,
  academic_level text NOT NULL DEFAULT '',
  stream text,
  degree_track text,
  difficulty text NOT NULL DEFAULT 'Intermediate',
  estimated_hours integer NOT NULL DEFAULT 6 CHECK (estimated_hours > 0),
  duration_weeks integer NOT NULL DEFAULT 2 CHECK (duration_weeks > 0),
  description text NOT NULL,
  real_world_problem text NOT NULL DEFAULT '',
  learning_objectives text[] NOT NULL DEFAULT ARRAY[]::text[],
  instructions text[] NOT NULL DEFAULT ARRAY[]::text[],
  submission_requirements text[] NOT NULL DEFAULT ARRAY[]::text[],
  rubric jsonb NOT NULL DEFAULT '[]'::jsonb,
  milestones jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_skills text[] NOT NULL DEFAULT ARRAY[]::text[],
  default_deadline_days integer NOT NULL DEFAULT 14 CHECK (default_deadline_days > 0),
  is_industry_challenge boolean NOT NULL DEFAULT false,
  company_name text,
  featured boolean NOT NULL DEFAULT false,
  is_global_catalog boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((is_global_catalog = true AND institution_id IS NULL) OR (institution_id IS NOT NULL))
);
REVOKE ALL ON TABLE public.projects FROM PUBLIC, anon, authenticated;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects FORCE ROW LEVEL SECURITY;

CREATE TABLE public.project_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  assigned_by_teacher_id uuid,
  assigned_note text,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN (
    'not_started', 'in_progress', 'draft', 'submitted', 'ai_evaluated', 'returned', 'approved', 'revision_requested'
  )),
  bookmarked boolean NOT NULL DEFAULT false,
  completed_milestones text[] NOT NULL DEFAULT ARRAY[]::text[],
  started_at timestamptz,
  due_at timestamptz,
  last_projected_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, assigned_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (assigned_by_teacher_id),
  UNIQUE (institution_id, id),
  UNIQUE (institution_id, id, student_id),
  UNIQUE (student_id, project_id)
);
REVOKE ALL ON TABLE public.project_assignments FROM PUBLIC, anon, authenticated;
ALTER TABLE public.project_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_assignments FORCE ROW LEVEL SECURITY;

CREATE TABLE public.project_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  assignment_id uuid NOT NULL,
  student_id uuid NOT NULL,
  title text NOT NULL DEFAULT '',
  summary text NOT NULL,
  approach text NOT NULL DEFAULT '',
  artifact_url text,
  github_url text,
  demo_url text,
  notes text,
  reflection text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Enforces exact student ownership of the referenced assignment
  FOREIGN KEY (institution_id, assignment_id, student_id)
    REFERENCES public.project_assignments(institution_id, id, student_id) ON DELETE CASCADE,
  UNIQUE (institution_id, id),
  UNIQUE (institution_id, assignment_id, id, student_id)
);
REVOKE ALL ON TABLE public.project_submissions FROM PUBLIC, anon, authenticated;
ALTER TABLE public.project_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_submissions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  assignment_id uuid NOT NULL,
  submission_id uuid,
  student_id uuid NOT NULL,
  evaluator_type text NOT NULL CHECK (evaluator_type IN ('ai_provisional', 'teacher_final')),
  reviewer_teacher_id uuid,
  decision text NOT NULL CHECK (decision IN ('provisional', 'approved', 'returned', 'revision_requested', 'rejected')),
  score numeric(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
  rubric_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  strengths text[] NOT NULL DEFAULT ARRAY[]::text[],
  weaknesses text[] NOT NULL DEFAULT ARRAY[]::text[],
  suggestions text[] NOT NULL DEFAULT ARRAY[]::text[],
  feedback_text text NOT NULL DEFAULT '',
  engine_mode text,
  provider text,
  model_name text,
  evaluation_version integer NOT NULL DEFAULT 1,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Enforces exact student match with assignment AND when submission_id IS NOT NULL, exact match with submission's assignment + student
  FOREIGN KEY (institution_id, assignment_id, student_id)
    REFERENCES public.project_assignments(institution_id, id, student_id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, assignment_id, submission_id, student_id)
    REFERENCES public.project_submissions(institution_id, assignment_id, id, student_id) ON DELETE SET NULL (submission_id),
  FOREIGN KEY (institution_id, reviewer_teacher_id)
    REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (reviewer_teacher_id),
  UNIQUE (institution_id, id),
  UNIQUE (institution_id, id, student_id)
);
REVOKE ALL ON TABLE public.evaluations FROM PUBLIC, anon, authenticated;
ALTER TABLE public.evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  assignment_id uuid,
  evaluation_id uuid,
  issued_by_teacher_id uuid,
  title text NOT NULL,
  issuer text NOT NULL,
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  stage_label text NOT NULL,
  project_title text,
  skills_verified text[] NOT NULL DEFAULT ARRAY[]::text[],
  credential_code text NOT NULL UNIQUE,
  cert_type text NOT NULL DEFAULT 'academic' CHECK (cert_type IN ('academic', 'industry', 'excellence', 'project_completion')),
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, assignment_id, student_id) REFERENCES public.project_assignments(institution_id, id, student_id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, evaluation_id, student_id) REFERENCES public.evaluations(institution_id, id, student_id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, issued_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE RESTRICT,
  CHECK ((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND length(trim(COALESCE(revocation_reason, ''))) >= 5))
);
REVOKE ALL ON TABLE public.certificates FROM PUBLIC, anon, authenticated;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificates FORCE ROW LEVEL SECURITY;

CREATE TABLE public.skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  last_verified_by_teacher_id uuid,
  skill_name text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  level numeric(5,2) NOT NULL DEFAULT 0 CHECK (level >= 0 AND level <= 100),
  verified_count integer NOT NULL DEFAULT 0 CHECK (verified_count >= 0),
  last_updated_on timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, last_verified_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (last_verified_by_teacher_id),
  UNIQUE (student_id, skill_name)
);
REVOKE ALL ON TABLE public.skills FROM PUBLIC, anon, authenticated;
ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skills FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 7. Guidance, Career Catalogs, Mentorship, Portfolios & Messaging
-- ---------------------------------------------------------------------------
CREATE TABLE public.career_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid UNIQUE NOT NULL,
  interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommended_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.career_assessments FROM PUBLIC, anon, authenticated;
ALTER TABLE public.career_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.career_assessments FORCE ROW LEVEL SECURITY;

CREATE TABLE public.career_prep_profiles (
  student_id uuid PRIMARY KEY,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  completed_assessments text[] NOT NULL DEFAULT ARRAY[]::text[],
  completed_mock_interviews integer NOT NULL DEFAULT 0 CHECK (completed_mock_interviews >= 0),
  aptitude_score numeric(5,2) NOT NULL DEFAULT 0,
  communication_score numeric(5,2) NOT NULL DEFAULT 0,
  resume_updated_at timestamptz,
  resume_summary text,
  completed_course_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.career_prep_profiles FROM PUBLIC, anon, authenticated;
ALTER TABLE public.career_prep_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.career_prep_profiles FORCE ROW LEVEL SECURITY;

CREATE TABLE public.career_pathways (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE NOT NULL,
  title text NOT NULL,
  category text NOT NULL,
  overview text NOT NULL DEFAULT '',
  average_growth_outlook text NOT NULL DEFAULT '',
  required_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  education_pathways text[] NOT NULL DEFAULT ARRAY[]::text[],
  related_domains text[] NOT NULL DEFAULT ARRAY[]::text[],
  related_project_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  development_recommendations text[] NOT NULL DEFAULT ARRAY[]::text[],
  sample_roles text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.career_pathways FROM PUBLIC, anon, authenticated;
ALTER TABLE public.career_pathways ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.career_pathways FORCE ROW LEVEL SECURITY;

CREATE TABLE public.higher_ed_specializations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE NOT NULL,
  degree text NOT NULL,
  category text NOT NULL,
  specialization text NOT NULL,
  overview text NOT NULL DEFAULT '',
  related_domains text[] NOT NULL DEFAULT ARRAY[]::text[],
  relevant_project_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  required_skills text[] NOT NULL DEFAULT ARRAY[]::text[],
  learning_recommendations text[] NOT NULL DEFAULT ARRAY[]::text[],
  career_outcomes text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.higher_ed_specializations FROM PUBLIC, anon, authenticated;
ALTER TABLE public.higher_ed_specializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.higher_ed_specializations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.mentors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE NOT NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  role_title text NOT NULL DEFAULT '',
  expertise text[] NOT NULL DEFAULT ARRAY[]::text[],
  bio text NOT NULL DEFAULT '',
  availability text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.mentors FROM PUBLIC, anon, authenticated;
ALTER TABLE public.mentors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentors FORCE ROW LEVEL SECURITY;

CREATE TABLE public.mentorship_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE RESTRICT,
  topic text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.mentorship_requests FROM PUBLIC, anon, authenticated;
ALTER TABLE public.mentorship_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentorship_requests FORCE ROW LEVEL SECURITY;

CREATE TABLE public.guidance_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  counsellor_id uuid NOT NULL,
  scheduled_for timestamptz NOT NULL,
  topic text NOT NULL,
  focus_area text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  outcome_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, counsellor_id) REFERENCES public.counsellors(institution_id, id) ON DELETE RESTRICT
);
REVOKE ALL ON TABLE public.guidance_meetings FROM PUBLIC, anon, authenticated;
ALTER TABLE public.guidance_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guidance_meetings FORCE ROW LEVEL SECURITY;

CREATE TABLE public.counsellor_guidance_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid UNIQUE NOT NULL,
  counsellor_id uuid,
  note_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id, counsellor_id) REFERENCES public.counsellors(institution_id, id) ON DELETE SET NULL (counsellor_id)
);
REVOKE ALL ON TABLE public.counsellor_guidance_notes FROM PUBLIC, anon, authenticated;
ALTER TABLE public.counsellor_guidance_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.counsellor_guidance_notes FORCE ROW LEVEL SECURITY;

CREATE TABLE public.parent_teacher_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  parent_id uuid NOT NULL,
  student_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('parent', 'teacher')),
  subject text NOT NULL DEFAULT '',
  body text NOT NULL,
  read_by_teacher boolean NOT NULL DEFAULT false,
  read_by_parent boolean NOT NULL DEFAULT false,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, parent_id, student_id) REFERENCES public.guardian_links(institution_id, parent_id, student_id) ON DELETE RESTRICT,
  FOREIGN KEY (institution_id, teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE RESTRICT
);
REVOKE ALL ON TABLE public.parent_teacher_messages FROM PUBLIC, anon, authenticated;
ALTER TABLE public.parent_teacher_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_teacher_messages FORCE ROW LEVEL SECURITY;

CREATE TABLE public.student_portfolios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid UNIQUE NOT NULL,
  slug text UNIQUE NOT NULL,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'institution', 'consented_recruiters')),
  featured_project_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.student_portfolios FROM PUBLIC, anon, authenticated;
ALTER TABLE public.student_portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_portfolios FORCE ROW LEVEL SECURITY;

CREATE TABLE public.student_timeline_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  event_type text NOT NULL,
  stage_id text,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  occurred_on date NOT NULL DEFAULT CURRENT_DATE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.student_timeline_events FROM PUBLIC, anon, authenticated;
ALTER TABLE public.student_timeline_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_timeline_events FORCE ROW LEVEL SECURITY;

CREATE TABLE public.learning_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  title text NOT NULL,
  category text NOT NULL,
  stage_id text,
  resource_url text,
  summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.learning_resources FROM PUBLIC, anon, authenticated;
ALTER TABLE public.learning_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_resources FORCE ROW LEVEL SECURITY;

CREATE TABLE public.opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  title text NOT NULL,
  kind text NOT NULL,
  stage_id text,
  external_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.opportunities FROM PUBLIC, anon, authenticated;
ALTER TABLE public.opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunities FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 8. Recruitment Portal (Strict Application/Job/Candidate Interview Consistency)
-- ---------------------------------------------------------------------------
CREATE TABLE public.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  recruiter_id uuid,
  created_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  title text NOT NULL,
  location text NOT NULL DEFAULT 'Remote',
  work_mode text NOT NULL DEFAULT 'Hybrid',
  employment_type text NOT NULL DEFAULT 'Full-time',
  salary_band text NOT NULL DEFAULT '',
  description text NOT NULL,
  required_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  eligible_degrees text[] NOT NULL DEFAULT ARRAY[]::text[],
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paused', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, recruiter_id) REFERENCES public.recruiters(company_id, id) ON DELETE SET NULL (recruiter_id),
  UNIQUE (company_id, id)
);
REVOKE ALL ON TABLE public.jobs FROM PUBLIC, anon, authenticated;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs FORCE ROW LEVEL SECURITY;

CREATE TABLE public.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  cover_note text NOT NULL DEFAULT '',
  recruiter_notes text,
  match_score numeric(5,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'applied' CHECK (status IN (
    'applied', 'under_review', 'shortlisted', 'interview_scheduled', 'interviewing', 'offer_extended', 'offered', 'declined', 'rejected', 'withdrawn'
  )),
  last_projected_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, job_id) REFERENCES public.jobs(company_id, id) ON DELETE RESTRICT,
  UNIQUE (company_id, id),
  -- Composite parent key guaranteeing interviews match exact (company_id, application_id, job_id, candidate_id)
  UNIQUE (company_id, id, job_id, candidate_id),
  UNIQUE (job_id, candidate_id)
);
REVOKE ALL ON TABLE public.applications FROM PUBLIC, anon, authenticated;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications FORCE ROW LEVEL SECURITY;

CREATE TABLE public.interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  application_id uuid NOT NULL,
  job_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  scheduled_at timestamptz NOT NULL,
  mode text NOT NULL DEFAULT 'Video Panel',
  interviewer text NOT NULL DEFAULT '',
  meeting_url text,
  notes text,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'rescheduled', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, application_id, job_id, candidate_id)
    REFERENCES public.applications(company_id, id, job_id, candidate_id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE public.interviews FROM PUBLIC, anon, authenticated;
ALTER TABLE public.interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interviews FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 9. Notifications, Security, Outbox, Migration Checkpoints & v1 Evolutions
-- ---------------------------------------------------------------------------
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  institution_id uuid REFERENCES public.institutions(id) ON DELETE CASCADE,
  recipient_account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_profile_legacy_id text,
  recipient_role text NOT NULL DEFAULT 'all',
  category text NOT NULL DEFAULT 'security',
  title text NOT NULL,
  message text NOT NULL,
  action_url text,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;

CREATE TABLE public.password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  token_hash text UNIQUE,
  delivery_method text NOT NULL DEFAULT 'email' CHECK (delivery_method IN ('email', 'admin_assisted', 'dev_local')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.password_resets FROM PUBLIC, anon, authenticated;
ALTER TABLE public.password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_resets FORCE ROW LEVEL SECURITY;

CREATE TABLE public.login_rate_limits (
  bucket_key text PRIMARY KEY,
  scope text NOT NULL DEFAULT 'login' CHECK (scope IN ('login', 'forgot_password', 'reset_password', 'guardian_invite', 'verification', 'api')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '1 day'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC, anon, authenticated;
ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_rate_limits FORCE ROW LEVEL SECURITY;

CREATE TABLE public.migration_runs (
  run_key text PRIMARY KEY,
  source_revision bigint NOT NULL,
  payload_sha256 text NOT NULL,
  last_completed_step text NOT NULL,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'aborted_revision_conflict', 'failed')),
  entity_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  anomalies jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
REVOKE ALL ON TABLE public.migration_runs FROM PUBLIC, anon, authenticated;
ALTER TABLE public.migration_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.migration_runs FORCE ROW LEVEL SECURITY;

CREATE TABLE public.migration_sync_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  aggregate_version bigint NOT NULL CHECK (aggregate_version > 0),
  operation text NOT NULL CHECK (operation IN ('upsert', 'delete', 'withdraw_consent', 'verify_dob', 'snapshot_sync')),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'retry_scheduled', 'processed', 'dead_letter')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  lease_token uuid,
  last_error text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_processing_requires_lease CHECK (
    status <> 'processing' OR (locked_at IS NOT NULL AND locked_by IS NOT NULL AND lease_token IS NOT NULL)
  ),
  UNIQUE (aggregate_type, aggregate_id, aggregate_version)
);
REVOKE ALL ON TABLE public.migration_sync_outbox FROM PUBLIC, anon, authenticated;
ALTER TABLE public.migration_sync_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.migration_sync_outbox FORCE ROW LEVEL SECURITY;

CREATE TABLE public.migration_sync_checkpoints (
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  last_projected_version bigint NOT NULL DEFAULT 0,
  last_sequence_no bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (aggregate_type, aggregate_id)
);
REVOKE ALL ON TABLE public.migration_sync_checkpoints FROM PUBLIC, anon, authenticated;
ALTER TABLE public.migration_sync_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.migration_sync_checkpoints FORCE ROW LEVEL SECURITY;

CREATE TABLE public.phoenix_state_standby (
  id text PRIMARY KEY DEFAULT 'main',
  source_version bigint NOT NULL CHECK (source_version > 0),
  payload_sha256 text NOT NULL,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.phoenix_state_standby FROM PUBLIC, anon, authenticated;
ALTER TABLE public.phoenix_state_standby ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phoenix_state_standby FORCE ROW LEVEL SECURITY;

-- Additive evolutions on live v1 tables
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES public.institutions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS audit_reason text,
  ADD COLUMN IF NOT EXISTS source_stage text NOT NULL DEFAULT 'phase1_compat';

ALTER TABLE public.revoked_sessions
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reason text;

ALTER TABLE public.consent_records
  DROP CONSTRAINT IF EXISTS consent_records_student_id_fkey,
  ALTER COLUMN student_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS student_uuid uuid REFERENCES public.students(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS actor_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL;

COMMIT;

-- =============================================================================
-- POST-M2 VERIFICATION QUERIES
-- =============================================================================
-- SELECT table_name FROM information_schema.tables WHERE table_schema = 'phoenix_v1_archive' ORDER BY 1;
-- SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1;
