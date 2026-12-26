# PROJECT PHOENIX — Phase 2 Old-to-New Data Mapping Specification (Final Review Revision)

**Source:** `public.phoenix_state` (`id = 'main'`, JSONB `payload`, `revision = 101`) + `public.audit_logs` (`98` SQL rows)  
**Target:** Normalized PostgreSQL 17.12 schema (`uuid` primary keys, `dob_verified` adult gate, multi-institution `parents`, column-protected `accounts`, isolated `account_credentials`, and composite FKs)

---

## 1. JSONB-to-Relational Mapping Rules

| Source Field / Entity | Target Table(s) | Exact Mapping, Cleaning & Security Rules |
|---|---|---|
| `accounts[].institution`, `students[].institution`, `teachers[].institution`, `counsellors[].institution` | `institutions`, `academic_years` | Distinct educational institutions (`Alliance University`, `Phoenix Institute of Technology`, `Phoenix International School`, `Phoenix Liberal Arts University`, `Phoenix School of Design`) get `institutions` rows + active `'2026-2027'` `academic_years`. Commercial companies (`NovaPay Labs`, etc.) map strictly to `companies`. |
| `accounts[]` | `accounts`, **`account_credentials`**, `user_roles`, `recruiters`, **`parents`** | Identity columns -> `accounts`. Credentials (`passwordHash`, `sessionGeneration`, `passwordUpdatedAt`) -> **`account_credentials`**. Plaintext `password` on the `6` demo accounts is scrypt-hashed into `account_credentials.password_hash` and discarded. For `role = 'recruiter'`, `accounts.institution_id = NULL` and create `recruiters(company_id)`. **For `role = 'parent'`, `accounts.institution_id = NULL` and create institution-agnostic `parents` row**, migrating child links into `guardian_links(institution_id, parent_id, student_id)`. |
| `students[]` | `students`, **`public_candidate_profiles`**, `classes`, `cohorts`, `skills`, `career_assessments`, `student_timeline_events`, **`counsellor_guidance_notes`**, `student_portfolios` | **DOB Verification Rule (`#1` & `#2`):** Historical `phoenix_state` students store integer `age` only (`date_of_birth` absent). Backfill assigns placeholder `(2026 - age)-01-01` with **`dob_verified = false`** for ALL backfilled students unless real DOB exists, and **always forces `is_adult_eligible = false` and `consent_recruiter_discovery = false`** when `dob_verified = false`. Consequently, unverified historical students have `public_candidate_profiles.is_discoverable = false` (invisible to recruiters) until verified (`dob_verified = true`)! *Seed demo showcase fixtures (`is_demo = true`) remain isolated to demo views unless explicitly verified per Decision #1 in `PHASE_2_FINAL_REVIEW.md`.* |
| `teachers[]` + `students[].teacherIds[]` | `teachers`, `teacher_assignments` | Every assignment enforces matching `(institution_id, teacher_id)` and `(institution_id, student_id)`. Any cross-institution legacy reference fails dry-run pre-validation cleanly. |
| `parents[]` | `parents`, **`guardian_links`** | `parents` holds identity (`id`, `account_id`, `full_name`, `email`). Each verified parent-child relationship inserts a `guardian_links` row inheriting `students.institution_id` so multi-school families connect seamlessly via independent institution-scoped `guardian_links`. |
| `guardianInvites[]` | `guardian_invites` | Enforces `(institution_id, student_id)` composite FK and `parents.id` nullable `used_by_parent_id`. |
| `studentProjects[]` | `project_assignments`, `project_submissions`, `evaluations` | All `14` items -> `project_assignments` (`(institution_id, student_id)` FK). Items with `submission` (`4`) -> `project_submissions`. `aiReport` (`3`) & `teacherReview` (`12`, including `8` without nested `submission`) -> `evaluations` (`assignment_id NOT NULL`, `submission_id NULLABLE`). |
| `certificates[]` | `certificates` | Linked with `ON DELETE RESTRICT` to `(institution_id, student_id)`, `(institution_id, assignment_id)`, `(institution_id, evaluation_id)`, `(institution_id, issued_by_teacher_id)`. |
| `jobs[]`, `applications[]`, `interviews[]` | `jobs`, `applications`, `interviews` | All 4 jobs resolve `company_id` from `companies` (`recruiter_id` mapped to company recruiter or `NULL` via `ON DELETE SET NULL (recruiter_id)`). `applications` & `interviews` bind `(company_id, job_id)` and `(company_id, application_id)`. |
| `parentTeacherMessages[]` | `parent_teacher_messages` | Backfill checks active `guardian_links (institution_id, parent_id, student_id)` before insert so composite FK guarantees parent authorization + institution consistency. |
| `notifications[]`, `revokedSessions[]`, `auditLogs[]`, `passwordResets[]`, `consentRecords[]` | Respective SQL tables | Deduplicate `audit_logs` (`98` SQL union `93` JSONB = `98` unique records) keeping original `created_at` & `legacy_id`; merge unexpired `revoked_sessions` (`3` JSONB -> SQL); resolve `notifications` broadcast (`1` missing `recipientProfileId` -> `institution_id` scoped broadcast). |

---

## 2. Pre-Backfill Validation Assertions

Before any `--apply` run, dry-run validation (`--dry-run`) asserts:
1. `0` duplicate case-insensitive emails in `accounts`.
2. `0` unverified (`dob_verified = false`) or under-18 students carrying `is_adult_eligible = true` or `consent_recruiter_discovery = true`.
3. `0` `public_candidate_profiles` rows with `is_discoverable = true` when `dob_verified = false`, `is_demo = true` in non-demo pools, minor age, or `consent_recruiter_discovery = false`.
4. `0` cross-institution FK mismatches across all 12 tenant tables and `0` cross-company mismatches across `jobs`/`applications`/`interviews`.
5. `0` plaintext passwords or unhashed reset/invite secrets in target SQL tables.
