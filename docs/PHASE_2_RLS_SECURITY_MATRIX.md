# PROJECT PHOENIX — Phase 2 Multi-Tenant & Role RLS Security Matrix (Final Review Revision)

**PostgreSQL Security Principles Applied:**
1. **RLS Is Row-Level Only — Never Column-Level:** Secrets live in server-only tables (`account_credentials`, `guardian_invites`, `password_resets`, `revoked_sessions`, `login_rate_limits`, `platform_admins`, `migration_sync_outbox`) with **`REVOKE ALL FROM anon, authenticated`**.
2. **Column-Level `GRANT` + `BEFORE UPDATE` Immutability Triggers on `accounts` & `students`:** `authenticated` users receive **no column privilege** (`UPDATE`/`SELECT`) on `primary_role`, `institution_id`, `is_active`, `is_demo`, `date_of_birth`, `dob_verified`, or `is_adult_eligible`, and `BEFORE UPDATE` triggers independently block tampering even on server/edge paths.
3. **Platform Admin Separation:** `platform_admins` table governs global operations strictly separately from both `accounts.primary_role = 'admin'` (single institution) and `SUPABASE_SERVICE_ROLE_KEY` runtime infrastructure access.
4. **Multi-Institution Parents Scoped per `guardian_links`:** `parents` carries no `institution_id`; every parent read/write policy checks active verified `guardian_links` (`revoked_at IS NULL`) matching the child's exact `institution_id`.
5. **Strict Child Safety & Recruiter Isolation:** Recruiters have **zero `SELECT` privileges or RLS policies on `students`** and read ONLY `public_candidate_profiles` where `is_discoverable = true AND is_demo = false` (`dob_verified = true`, `>= 18` dynamically, Stage 4–6, active consent) and `company_id`-locked jobs/applications/interviews.

---

## 1. PostgreSQL Privileges & Column-Protection Matrix

| Table | `anon` Grants | `authenticated` Column / Table Access | Enforced Protection Mechanism |
|---|---|---|---|
| `account_credentials` | NONE | **NONE (`42501 permission denied`)** | `REVOKE ALL ON TABLE public.account_credentials FROM anon, authenticated;` + `server_only_deny_clients` RLS |
| `guardian_invites`, `password_resets`, `revoked_sessions`, `login_rate_limits`, `migration_sync_outbox`, `platform_admins` | NONE | **NONE (`42501 permission denied`)** | `REVOKE ALL` + `server_only_deny_clients` (`USING (false) WITH CHECK (false)`) |
| `accounts` | NONE | `SELECT (id, full_name, title, avatar_initials, created_at, updated_at)` self ONLY (`REVOKE SELECT` on `primary_role`, `institution_id`, `is_active`, `is_demo`, `email`, `auth_user_id`, `legacy_id`); NO direct `UPDATE` granted to clients | Zero `SELECT`/`UPDATE` on protected governance columns + RLS `auth_user_id = (select auth.uid())` + **`BEFORE UPDATE` trigger** gated by `NOT phoenix_is_normal_client()` |
| `students` | NONE | `SELECT` restricted to safe academic/display columns (`id`, `legacy_id`, `account_id`, `full_name`, `class_label`, `section`, `stage_id`, `class_id`, `cohort_id`, `stream`, `degree`, `specialization`, `bio`, `location`, `career_goal`, `target_career_legacy_id`, `overall_progress`, `completed_projects_count`, `streak_days`, `badges`, `resume_headline`, `avatar_initials`, `is_active`, `created_at`, `updated_at`) per scoped role (NO recruiter!); zero direct `SELECT`/`UPDATE` on `date_of_birth`, `dob_verified`, `is_adult_eligible`, `consent_recruiter_discovery`, `institution_id`, `is_demo`, `guidance_reason`, `roll_number`, `email` | Column-level `REVOKE` on all protected/eligibility/PII columns + **BEFORE INSERT OR UPDATE trigger** computing `is_adult_eligible` dynamically (`dob_verified = true` AND `date_of_birth <= CURRENT_DATE - 18y`) and rejecting client writes when `phoenix_is_normal_client()` |
| `public_candidate_profiles` | NONE | `SELECT` ONLY for verified active `recruiters` (`WHERE is_discoverable = true`) & owning `student` | Contains zero `date_of_birth`, `email`, `roll_number`, school notes, or minors |
| `counsellor_guidance_notes` | NONE | Counsellor owner ONLY (`counsellor_id = self` & same `institution_id`) | Separate table with zero student/parent/teacher/recruiter grants/policies |

---

## 2. Six-Role + Platform Admin Access Matrix

| Table | Student | Teacher | Parent (Multi-Institution Capable) | Counsellor | Institution Admin (`institution_id`) | Recruiter (`company_id`) | Platform Admin (`platform_admins`) |
|---|---|---|---|---|---|---|---|
| `institutions` | `SELECT` own | `SELECT` own | `SELECT` linked child's institutions via `guardian_links` ONLY | `SELECT` own | `SELECT`/`UPDATE` own *(no `DELETE`)* | **NONE** | Global onboarding / archival (logged) |
| `accounts` | Safe cols self | Safe cols self | Safe cols self | Safe cols self | `SELECT` safe cols + `UPDATE (is_active)` within own `institution_id` | Safe cols self | Global safe ops (audited) |
| `account_credentials` | **NONE** | **NONE** | **NONE** | **NONE** | **NONE** | **NONE** | **NONE** *(reset via tokenized email / `service_role` RPC only)* |
| `parents` | `SELECT` linked verified parents | **NONE** | `SELECT`/`UPDATE (full_name)` self ONLY | **NONE** | `SELECT` parents with active `guardian_links` in own `institution_id` | **NONE** | Audit lookup |
| `guardian_links` | `SELECT` own links | `SELECT` linked to own assigned students only | `SELECT` own active links (`revoked_at IS NULL`) across any linked child's school | **NONE** | `SELECT`/`UPDATE (revoked_at)` strictly where `guardian_links.institution_id = admin.institution_id` | **NONE** | Ops |
| `students` | Own row *(protected columns read-only)* | Assigned via `teacher_assignments` & same `institution_id` ONLY | Active verified `guardian_links` child ONLY | Assigned (`counsellor_id = self` & same `institution_id`) | All in own `institution_id` | **NONE (Direct table `SELECT` revoked)** | Ops |
| `public_candidate_profiles` | Own row | **NONE** | **NONE** | **NONE** | **NONE** | `SELECT` **ONLY `WHERE is_discoverable = true`** | Audit |
| `teacher_assignments`, `project_assignments`, `project_submissions`, `evaluations` | Own student records *(cannot create `teacher_review`)* | Assigned students in same `institution_id` ONLY | Active `guardian_links` child *(submissions/approved evals only)* | Assigned students in same `institution_id` | Own `institution_id` | **Approved submissions & evals ONLY** if candidate exists in `public_candidate_profiles (is_discoverable = true)` | Read/Audit |
| `certificates` | Own *(immutable)* | Assigned students in same `institution_id` | Active `guardian_links` child | Assigned students | Own `institution_id` *(read + audited `revoked_at` only)* | **ONLY** where student exists in `public_candidate_profiles (is_discoverable = true)` | Audit |
| `parent_teacher_messages` | **NONE** | Assigned student + verified `guardian_links` within same `institution_id` | Verified `guardian_links` `(institution_id, parent_id, student_id)` ONLY | **NONE** | Own `institution_id` | **NONE** | Audit |
| `jobs`, `applications`, `interviews` | `jobs`: `SELECT` open; `applications`/`interviews`: own adult rows | **NONE** | **NONE** | **NONE** | **NONE** | `company_id = current_recruiter.company_id` AND candidate currently discoverable / consented | Audit |
| `audit_logs` | **NONE** | **NONE** | **NONE** | **NONE** | `SELECT` own `institution_id` *(append-only)* | **NONE** | Global read |

---

## 3. Verification SQL Policy Snippets (Column Protection + Multi-Inst Parent + Indirect Recruiter Guard)

```sql
-- 1. Enforce exact zero-protected-column grants on accounts, students & credentials isolation
REVOKE ALL ON TABLE public.account_credentials FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, full_name, title, avatar_initials, created_at, updated_at)
  ON public.accounts TO authenticated;

REVOKE ALL ON TABLE public.students FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, legacy_id, account_id, stage_id, class_id, cohort_id, class_label, section, stream, specialization, location, bio, resume_headline, career_goal, avatar_initials, is_active, created_at, updated_at)
  ON public.students TO authenticated;

-- 2. Trigger preventing column elevation on accounts using trusted current_user / role-helper check
CREATE OR REPLACE FUNCTION public.fn_protect_account_immutable_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF public.phoenix_is_normal_client() THEN
    IF NEW.primary_role IS DISTINCT FROM OLD.primary_role
       OR NEW.institution_id IS DISTINCT FROM OLD.institution_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      RAISE EXCEPTION 'Forbidden modification of protected account governance columns' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 3. Multi-Institution Parent Policy on students (joins guardian_links on student's exact institution_id)
CREATE POLICY students_select_verified_multi_inst_parent ON public.students
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.guardian_links gl
      JOIN public.parents p ON p.id = gl.parent_id
      JOIN public.accounts a ON a.id = p.account_id
      WHERE gl.student_id = students.id
        AND gl.institution_id = students.institution_id
        AND gl.revoked_at IS NULL
        AND a.auth_user_id = (SELECT auth.uid())
        AND a.is_active = true
        AND a.primary_role = 'parent'
    )
  );

-- 4. Indirect Access Guard: Recruiter reading approved certificates / submissions MUST pass live discoverability + adult verified DOB
CREATE POLICY certificates_recruiter_consented_only ON public.certificates
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.public_candidate_profiles pcp
      JOIN public.students s ON s.id = pcp.student_id
      JOIN public.recruiters r ON true
      JOIN public.accounts a ON a.id = r.account_id
      WHERE pcp.student_id = certificates.student_id
        AND pcp.is_discoverable = true
        AND s.dob_verified = true
        AND s.is_adult_eligible = true
        AND s.consent_recruiter_discovery = true
        AND s.date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date
        AND a.auth_user_id = (SELECT auth.uid())
        AND a.is_active = true
        AND a.primary_role = 'recruiter'
    )
  );
```
