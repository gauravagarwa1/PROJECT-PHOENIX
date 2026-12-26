# PROJECT PHOENIX — Phase 2 Normalized Schema Design (Final Review Revision)

**Scope:** Target PostgreSQL 17.12 normalized relational schema (`uuid` primary keys, PostgreSQL 15+ column-specific `ON DELETE SET NULL (<col>)` composite FKs, server/DB-enforced `dob_verified = true` + dynamic `CURRENT_DATE` adult eligibility trigger, column-grant-enforced `accounts`, multi-institution `parents` via scoped `guardian_links`, immutable `certificates` & `audit_logs`, and `migration_sync_outbox`).  
**Execution Status:** Architecture specification only — **DO NOT create or execute SQL migrations** until implementation approval.

---

## 1. Security & PostgreSQL Invariants Enforced

1. **No Sensitive Columns Exposed; Explicit Column Grants (No Column-RLS Myth):**
   - `account_credentials`, `guardian_invites`, `password_resets`, `revoked_sessions`, `login_rate_limits`, `migration_sync_outbox`, and `platform_admins` have `REVOKE ALL FROM anon, authenticated`.
   - `accounts` uses explicit PostgreSQL column-level `GRANT SELECT (id, full_name, title, avatar_initials, created_at, updated_at)` for `authenticated` and grants **zero** direct `SELECT` or `UPDATE` on `primary_role`, `institution_id`, `is_active`, `is_demo`, `email`, `auth_user_id`, or `legacy_id` (mutations flow through trusted server endpoints / audited RPCs), reinforced by `BEFORE UPDATE` immutability triggers keyed on `phoenix_is_normal_client()`.
   - `students` uses explicit PostgreSQL column-level `GRANT SELECT` excluding `date_of_birth`, `dob_verified`, `is_adult_eligible`, `consent_recruiter_discovery`, `institution_id`, `is_demo`, `guidance_reason`, `roll_number`, and `email` for `authenticated` (with zero direct client `UPDATE` on protected eligibility/tenant columns); students read safe profile/consent views via Next.js server endpoints or audited RPCs.
2. **Dynamic, Verified Adult Eligibility (Zero Hard-Coded Dates):**
   - Adult eligibility requires **`dob_verified = true`** AND **`date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date`** (evaluated dynamically in PostgreSQL trigger + runtime verification, with zero static date literals) AND `stage_id IN ('stage_4_graduation','stage_5_career_prep','stage_6_employment')`.
   - Unverified historical or synthetic DOB records (`dob_verified = false`) MUST remain `is_adult_eligible = false` and `consent_recruiter_discovery = false`.
3. **PostgreSQL 15+ Column-Specific Composite FK Actions:**
   - Every optional composite foreign key uses `ON DELETE SET NULL (<optional_column>)` so PostgreSQL nullifies ONLY the optional nullable reference column without attempting to null `NOT NULL institution_id` or `company_id`.
   - Issued `certificates` use `ON DELETE RESTRICT` across `student_id`, `assignment_id`, `evaluation_id`, and `issued_by_teacher_id` so immutability triggers never conflict with cascade nullification.
4. **Multi-Institution Parent Identity:**
   - `accounts` (`primary_role = 'parent'`) and `parents` carry **`institution_id = NULL`** (allowing one parent to link verified children enrolled across different schools), while each `guardian_links` row binds `(institution_id, student_id)` strictly to that child's institution and `parent_teacher_messages` validates `(institution_id, parent_id, student_id)` via composite FK against `guardian_links`.

---

## 2. Normalized Entity Specifications (32 Core & Auxiliary Tables)

### Domain A — Institutions, Accounts, Credentials & Platform Ops

1. **`institutions`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
   - `name text NOT NULL`, `slug text NOT NULL UNIQUE`
   - `institution_type text NOT NULL CHECK (institution_type IN ('school','college','university','training_institute')) DEFAULT 'school'`
   - `location text`, `status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived'))`, `archived_at timestamptz`
   - `is_demo boolean NOT NULL DEFAULT false`, `created_at`, `updated_at`

2. **`academic_years`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `label text NOT NULL`, `starts_on date NOT NULL`, `ends_on date NOT NULL`, `is_current boolean NOT NULL DEFAULT false`
   - `UNIQUE (institution_id, label)`, `UNIQUE (institution_id, id)`
   - Partial unique index: `(institution_id) WHERE is_current = true`

3. **`accounts`** *(Non-secret identity only; column-level grants enforced)*
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`, `auth_user_id uuid UNIQUE`
   - `email text NOT NULL` *(unique case-insensitively on `lower(email)`)*
   - `full_name text NOT NULL`, `title text NOT NULL DEFAULT 'Member'`, `avatar_initials text`
   - `primary_role text NOT NULL CHECK (primary_role IN ('student','teacher','parent','counsellor','admin','recruiter'))`
   - `institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `is_demo boolean NOT NULL DEFAULT false`, `is_active boolean NOT NULL DEFAULT true`
   - `created_at`, `updated_at`
   - `CONSTRAINT chk_account_institution_by_role CHECK ((primary_role IN ('recruiter','parent')) OR (institution_id IS NOT NULL))`

4. **`account_credentials`** *(Server-only `service_role`; zero `anon`/`authenticated` grants)*
   - `account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE`
   - `password_hash text` *(non-null required at API/RPC registration for all non-demo users)*
   - `session_generation integer NOT NULL DEFAULT 0 CHECK (session_generation >= 0)`
   - `password_updated_at timestamptz`, `updated_at timestamptz NOT NULL DEFAULT now()`

5. **`platform_admins`** *(Server-only global operators — strictly separate from school `admin` and `service_role`)*
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT`
   - `granted_by_account_id uuid REFERENCES public.accounts(id) ON DELETE RESTRICT`
   - `is_active boolean NOT NULL DEFAULT true`, `created_at timestamptz NOT NULL DEFAULT now()`

6. **`user_roles`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE`
   - `role text NOT NULL CHECK (role IN ('student','teacher','parent','counsellor','admin','recruiter'))`
   - `institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `granted_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL`
   - `granted_at timestamptz NOT NULL DEFAULT now()`
   - `UNIQUE (account_id, role, institution_id)`

---

### Domain B — Academic Structure, Students, Staff, Parents & Recruiters

7. **`classes`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `academic_year_id uuid NOT NULL`
   - `FOREIGN KEY (institution_id, academic_year_id) REFERENCES public.academic_years(institution_id, id) ON DELETE RESTRICT`
   - `stage_id text NOT NULL CHECK (stage_id IN ('stage_1_6_8','stage_2_9_10','stage_3_11_12','stage_4_graduation','stage_5_career_prep','stage_6_employment'))`
   - `grade_label text NOT NULL`, `section text NOT NULL DEFAULT 'A'`
   - `UNIQUE (institution_id, academic_year_id, grade_label, section)`, `UNIQUE (institution_id, id)`

8. **`cohorts`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `academic_year_id uuid NOT NULL`, `class_id uuid`
   - `FOREIGN KEY (institution_id, academic_year_id) REFERENCES public.academic_years(institution_id, id) ON DELETE RESTRICT`
   - `FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE SET NULL (class_id)`
   - `name text NOT NULL`, `stage_id text NOT NULL`, `stream_or_track text`
   - `UNIQUE (institution_id, academic_year_id, name)`, `UNIQUE (institution_id, id)`

9. **`counsellors`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
   - `account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT`
   - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
   - `full_name text NOT NULL`, `email text NOT NULL`, `specialization text NOT NULL`, `archived_at timestamptz`, `created_at`, `updated_at`
   - `UNIQUE (institution_id, id)`

10. **`students`** *(Protected school record — NEVER directly selectable by recruiters)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `academic_year_id uuid`, `class_id uuid`, `cohort_id uuid`, `counsellor_id uuid`
    - `FOREIGN KEY (institution_id, academic_year_id) REFERENCES public.academic_years(institution_id, id) ON DELETE SET NULL (academic_year_id)`
    - `FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE SET NULL (class_id)`
    - `FOREIGN KEY (institution_id, cohort_id) REFERENCES public.cohorts(institution_id, id) ON DELETE SET NULL (cohort_id)`
    - `FOREIGN KEY (institution_id, counsellor_id) REFERENCES public.counsellors(institution_id, id) ON DELETE SET NULL (counsellor_id)`
    - `full_name text NOT NULL`, `email text NOT NULL`, `roll_number text`, `class_or_year text NOT NULL`, `section text`
    - `stage_id text NOT NULL CHECK (stage_id IN ('stage_1_6_8','stage_2_9_10','stage_3_11_12','stage_4_graduation','stage_5_career_prep','stage_6_employment'))`
    - **`date_of_birth date NOT NULL`** *(no hard-coded calendar comparison in `CHECK`; dynamic age enforced in trigger + query!)*
    - **`dob_verified boolean NOT NULL DEFAULT false`** *(MUST be `true` for adult eligibility)*
    - `is_adult_eligible boolean NOT NULL DEFAULT false`
    - `consent_recruiter_discovery boolean NOT NULL DEFAULT false`
    - `is_demo boolean NOT NULL DEFAULT false`
    - `stream text CHECK (stream IN ('Science','Commerce','Humanities','Vocational','Undecided'))`, `degree text`, `specialization text`
    - `bio text NOT NULL DEFAULT ''`, `location text NOT NULL DEFAULT ''`
    - `overall_progress integer NOT NULL DEFAULT 0 CHECK (overall_progress >= 0 AND overall_progress <= 100)`
    - `completed_projects_count integer NOT NULL DEFAULT 0 CHECK (completed_projects_count >= 0)`
    - `streak_days integer NOT NULL DEFAULT 0 CHECK (streak_days >= 0)`, `badges text[] NOT NULL DEFAULT '{}'`
    - `needs_guidance boolean NOT NULL DEFAULT false`, `guidance_reason text`
    - `resume_headline text`, `target_career_legacy_id text`, `created_at`, `updated_at`
    - `UNIQUE (institution_id, id)`
    - **Static Calendar-Independent `CHECK` Constraints:**
      - `CONSTRAINT chk_dob_bounds CHECK (date_of_birth >= DATE '1920-01-01' AND date_of_birth <= DATE '2100-01-01')`
      - `CONSTRAINT chk_adult_requires_verified_dob_and_stage CHECK (is_adult_eligible = false OR (dob_verified = true AND stage_id IN ('stage_4_graduation','stage_5_career_prep','stage_6_employment')))`
      - `CONSTRAINT chk_consent_requires_adult CHECK (is_adult_eligible = true OR consent_recruiter_discovery = false)`
    - **Four-Layer DOB & Eligibility Trigger Specification (`fn_enforce_student_adult_eligibility`, `BEFORE INSERT OR UPDATE`):**
      - Layer 1 — Format & Class 6+ sanity: enforces `NEW.date_of_birth >= DATE '1920-01-01'` and `NEW.date_of_birth <= (CURRENT_DATE - INTERVAL '5 years')::date` so Class 6 learners (typically 9–11+ years old) are supported while impossible/future dates are rejected.
      - Layer 2 — Verification (`dob_verified`): unverified historical/self-entered DOBs keep `dob_verified = false` until guardian/institutional/trusted server verification sets `true`.
      - Layer 3 — Dynamic adult eligibility (`is_adult_eligible`): recomputes `NEW.is_adult_eligible := (NEW.dob_verified = true AND NEW.date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date AND NEW.stage_id IN ('stage_4_graduation','stage_5_career_prep','stage_6_employment'))`.
      - Layer 4 — Recruiter discovery gate: forces `IF NOT NEW.is_adult_eligible THEN NEW.consent_recruiter_discovery := false; END IF;` and syncs `public_candidate_profiles.is_discoverable := (NEW.dob_verified AND NEW.is_adult_eligible AND NEW.consent_recruiter_discovery AND NOT NEW.is_demo)`.
      - Rejects direct modification of protected columns (`date_of_birth`, `dob_verified`, `is_adult_eligible`, `institution_id`, `is_demo`) whenever `phoenix_is_normal_client()` is true.
      - **`AFTER INSERT OR UPDATE` Sync Trigger (`fn_sync_public_candidate_profile`):** Upserts `public_candidate_profiles` setting `is_discoverable = (NEW.dob_verified = true AND NEW.is_adult_eligible = true AND NEW.consent_recruiter_discovery = true AND NEW.is_demo = false)` *(separating real discoverable candidates from synthetic fixtures cleanly!)*.

11. **`public_candidate_profiles`** *(Only table recruiters can query for candidate discovery; zero PII/school columns)*
    - `student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE`
    - `display_name text NOT NULL`, `headline text NOT NULL DEFAULT ''`, `degree text`, `specialization text`, `location text NOT NULL DEFAULT ''`
    - `stage_id text NOT NULL CHECK (stage_id IN ('stage_4_graduation','stage_5_career_prep','stage_6_employment'))`
    - `verified_skills_summary jsonb NOT NULL DEFAULT '[]'::jsonb`, `approved_projects_count integer NOT NULL DEFAULT 0`
    - `is_discoverable boolean NOT NULL DEFAULT false`, `is_demo boolean NOT NULL DEFAULT false`
    - `updated_at timestamptz NOT NULL DEFAULT now()`

12. **`teachers`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `full_name text NOT NULL`, `email text NOT NULL`, `department text NOT NULL DEFAULT 'Interdisciplinary Projects'`, `classes_handled text[] NOT NULL DEFAULT '{}'`, `bio text NOT NULL DEFAULT ''`, `archived_at timestamptz`, `created_at`, `updated_at`
    - `UNIQUE (institution_id, id)`

13. **`parents`** *(Institution-agnostic parent identity; supports children in multiple institutions via `guardian_links`)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT`
    - `full_name text NOT NULL`, `email text NOT NULL`, `created_at`, `updated_at`

14. **`companies` & `recruiters`**
    - `companies`: `id uuid PK`, `legacy_id text UNIQUE`, `name text UNIQUE`, `industry`, `location`, `tagline`, `description`, `status ('active'|'archived')`, `verified_partner`, `is_demo`, timestamps.
    - `recruiters`: `id uuid PK`, `legacy_id text UNIQUE`, `account_id UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT`, `company_id NOT NULL REFERENCES companies(id) ON DELETE RESTRICT`, `full_name`, `email`, `title`, timestamps, `UNIQUE (company_id, id)`.

---

### Domain C — Composite-FK Tenant-Enforced Tables (`ON DELETE SET NULL (<col>)` Verified)

15. **`guardian_invites`** *(Server-only `service_role`; `code_hash` hidden from clients)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `student_id uuid NOT NULL`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE`
    - `code_hash text NOT NULL`, `expires_at timestamptz NOT NULL`, `used_at timestamptz`
    - `used_by_parent_id uuid REFERENCES public.parents(id) ON DELETE SET NULL` *(single-column FK -> clean)*
    - `created_by_account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT`
    - `created_by_role text NOT NULL CHECK (created_by_role IN ('student','admin'))`, `created_at`
    - `UNIQUE (institution_id, id)`

16. **`guardian_links`** *(Each parent-child link independently scoped to the child's `institution_id`)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
    - `parent_id uuid NOT NULL REFERENCES public.parents(id) ON DELETE RESTRICT`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `student_id uuid NOT NULL`, `invite_id uuid`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, invite_id) REFERENCES public.guardian_invites(institution_id, id) ON DELETE SET NULL (invite_id)` *(column-specific PostgreSQL 15+ syntax — preserves `institution_id`!)*
    - `relation text NOT NULL DEFAULT 'Parent'`, `verified_at timestamptz NOT NULL DEFAULT now()`, `revoked_at timestamptz`
    - `UNIQUE (parent_id, student_id)`, `UNIQUE (institution_id, parent_id, student_id)`

17. **`teacher_assignments`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `teacher_id uuid NOT NULL`, `student_id uuid`, `class_id uuid`, `cohort_id uuid`
    - `FOREIGN KEY (institution_id, teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE CASCADE`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE`
    - `FOREIGN KEY (institution_id, class_id) REFERENCES public.classes(institution_id, id) ON DELETE CASCADE`
    - `FOREIGN KEY (institution_id, cohort_id) REFERENCES public.cohorts(institution_id, id) ON DELETE CASCADE`
    - `assigned_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL`, `assigned_at`
    - `CONSTRAINT chk_teacher_assignment_target CHECK (student_id IS NOT NULL OR class_id IS NOT NULL OR cohort_id IS NOT NULL)`

18. **`projects`** *(Global catalog `institution_id IS NULL` protected by trigger + RLS)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `created_by_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL`
    - Schema fields (`title`, `short_description`, `description`, `stage_id`, `academic_level`, `stream`, `degree_track`, `domain`, `difficulty`, `estimated_hours`, `real_world_problem`, `learning_objectives`, `skills`, `instructions`, `milestones`, `submission_requirements`, `rubric`, `default_deadline_days`, `is_industry_challenge`, `company_id`, `featured`, timestamps)

19. **`project_assignments`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `student_id uuid NOT NULL`, `project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT`, `assigned_by_teacher_id uuid`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, assigned_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (assigned_by_teacher_id)`
    - `assigned_note text`, `deadline date`, `status text NOT NULL`, `bookmarked boolean`, `completed_milestones text[]`, `started_at`, `created_at`, `updated_at`
    - `UNIQUE (student_id, project_id)`, `UNIQUE (institution_id, id)`

20. **`project_submissions`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `assignment_id uuid NOT NULL`, `student_id uuid NOT NULL`, `project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, assignment_id) REFERENCES public.project_assignments(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT`
    - `title`, `summary`, `approach`, `deliverable_url` (`CHECK (deliverable_url IS NULL OR deliverable_url = '' OR deliverable_url ~* '^https?://')`), `artifact_notes`, `reflection`, `version`, `submitted_at`, `updated_at`
    - `UNIQUE (institution_id, id)`

21. **`evaluations`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `assignment_id uuid NOT NULL`, `submission_id uuid`, `student_id uuid NOT NULL`, `evaluator_teacher_id uuid`
    - `FOREIGN KEY (institution_id, assignment_id) REFERENCES public.project_assignments(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, submission_id) REFERENCES public.project_submissions(institution_id, id) ON DELETE SET NULL (submission_id)`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, evaluator_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (evaluator_teacher_id)`
    - `UNIQUE (institution_id, id)` *(all scoring/rubric/feedback columns unchanged)*

22. **`certificates`** *(Immutable once issued — ALL linked FKs use `ON DELETE RESTRICT` so system FK SET NULL never clashes with immutability trigger)*
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `legacy_id text UNIQUE`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `student_id uuid NOT NULL`, `assignment_id uuid`, `evaluation_id uuid`, `issued_by_teacher_id uuid`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, assignment_id) REFERENCES public.project_assignments(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, evaluation_id) REFERENCES public.evaluations(institution_id, id) ON DELETE RESTRICT`
    - `FOREIGN KEY (institution_id, issued_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE RESTRICT`
    - `title`, `issuer`, `issue_date`, `stage_label`, `project_title`, `skills_verified`, `credential_code UNIQUE`, `cert_type`, `revoked_at`, `revocation_reason`, `created_at`

23. **`skills`**
    - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
    - `institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT`
    - `student_id uuid NOT NULL`, `last_verified_by_teacher_id uuid`
    - `FOREIGN KEY (institution_id, student_id) REFERENCES public.students(institution_id, id) ON DELETE CASCADE`
    - `FOREIGN KEY (institution_id, last_verified_by_teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE SET NULL (last_verified_by_teacher_id)`
    - `skill_name`, `category`, `level`, `verified_count`, `last_updated_on`, `UNIQUE (student_id, skill_name)`

24. **`career_assessments`**, **`guidance_meetings`**, **`counsellor_guidance_notes`**, **`parent_teacher_messages`**:
    - `career_assessments`: `FOREIGN KEY (institution_id, student_id) REFERENCES students(institution_id, id) ON DELETE CASCADE`
    - `guidance_meetings`: `FOREIGN KEY (institution_id, student_id)` + `FOREIGN KEY (institution_id, counsellor_id)` `ON DELETE RESTRICT`
    - `counsellor_guidance_notes`: `FOREIGN KEY (institution_id, student_id)` + `FOREIGN KEY (institution_id, counsellor_id)` `ON DELETE CASCADE`
    - `parent_teacher_messages`:
      - `FOREIGN KEY (institution_id, parent_id, student_id) REFERENCES public.guardian_links(institution_id, parent_id, student_id) ON DELETE RESTRICT` *(enforces verified active parent-child relationship within child's exact institution!)*
      - `FOREIGN KEY (institution_id, teacher_id) REFERENCES public.teachers(institution_id, id) ON DELETE RESTRICT`

25. **`jobs`**, **`applications`**, **`interviews`** *(Commercial company boundary)*
    - `jobs`: `company_id NOT NULL REFERENCES companies(id) ON DELETE RESTRICT`, `FOREIGN KEY (company_id, recruiter_id) REFERENCES recruiters(company_id, id) ON DELETE SET NULL (recruiter_id)`, `UNIQUE (company_id, id)`
    - `applications`: `company_id NOT NULL`, `FOREIGN KEY (company_id, job_id) REFERENCES jobs(company_id, id) ON DELETE RESTRICT`, `candidate_id REFERENCES students(id) ON DELETE RESTRICT`, `UNIQUE (company_id, id)`, `UNIQUE (job_id, candidate_id)`
    - `interviews`: `company_id NOT NULL`, `FOREIGN KEY (company_id, application_id) REFERENCES applications(company_id, id) ON DELETE CASCADE`, `FOREIGN KEY (company_id, job_id) REFERENCES jobs(company_id, id) ON DELETE CASCADE`, `candidate_id REFERENCES students(id) ON DELETE RESTRICT`

26. **`learning_resources`**, **`opportunities`**, **`notifications`**, **`audit_logs`** *(append-only trigger)*, **`revoked_sessions`**, **`password_resets`**, **`login_rate_limits`**, **`student_portfolios`**, **`student_timeline_events`**, **`consent_records`**, **`guardian_links_rollback_archive`**, and **`migration_sync_outbox`**:
    - `migration_sync_outbox`: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `sequence_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE`, `idempotency_key text NOT NULL UNIQUE`, `aggregate_type text NOT NULL`, `aggregate_id text NOT NULL`, `aggregate_version bigint NOT NULL CHECK (aggregate_version > 0)`, `operation text NOT NULL`, `payload jsonb NOT NULL`, `status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','retry_scheduled','processed','dead_letter'))`, `attempt_count int NOT NULL DEFAULT 0`, `next_attempt_at timestamptz NOT NULL DEFAULT now()`, `locked_at timestamptz`, `last_error text`, `processed_at timestamptz`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (aggregate_type, aggregate_id, aggregate_version)` — paired with `migration_sync_checkpoints` (`last_projected_version` monotonic stale-write guard).
    - `guardian_links_rollback_archive`: `parent_id uuid NOT NULL`, `student_id uuid NOT NULL`, `institution_id uuid NOT NULL`, `link_role text NOT NULL`, `is_primary_legacy boolean NOT NULL DEFAULT false`, `revoked_at timestamptz`, `captured_at timestamptz NOT NULL DEFAULT now()`, `PRIMARY KEY (parent_id, student_id)`.
