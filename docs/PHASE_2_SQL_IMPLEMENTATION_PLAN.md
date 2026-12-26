# PROJECT PHOENIX — Phase 2 SQL & Compatibility Implementation Plan (Final Corrected Revision)

**Branch:** `phoenix-improvement`  
**Status:** Pre-Implementation Review Specification (**Zero SQL Executed; Production Database Untouched**)  
**Target Engine:** PostgreSQL `17.12.0.002` (`fiqfszrqwyjngkolcdoy`)  
**Review-Only Artifacts Directory:** [`docs/phase2-review-sql/`](./phase2-review-sql/README.md) *(isolated outside `supabase/migrations/` so historical migrations and production remain untouched)*

---

## 1. Clear Separation of DOB & Recruitment Eligibility Rules

Every rule below is strictly distinct across PostgreSQL `CHECK` constraints, triggers, and runtime APIs:

| Rule Layer | Column / Mechanism | Exact Logic | Purpose |
|---|---|---|---|
| **1. DOB Format & Sanity** | `students.date_of_birth date NOT NULL` + `chk_dob_bounds` + `BEFORE INSERT OR UPDATE` trigger | `date_of_birth >= DATE '1920-01-01'` AND `date_of_birth <= (CURRENT_DATE - INTERVAL '5 years')::date` | Validates realistic human birthdates while supporting learners **from Class 6 onwards** (including younger ~9–11 year-old Class 6 entrants) and rejecting future dates, infants, or nonsensical pre-1920 dates. |
| **2. DOB Verification** | `students.dob_verified boolean NOT NULL DEFAULT false` | Records whether identity/birthday was verified (`true` for verified registration/institution onboarding; `false` for historical placeholder backfill from legacy integer `age`). **Independent of student age** — a Class 6 student can have `dob_verified = true` while remaining ineligible for recruitment. | Prevents synthetic or unverified historical ages from masquerading as verified adult proof. |
| **3. Adult Eligibility** | `students.is_adult_eligible boolean NOT NULL DEFAULT false` + `chk_adult_requires_verified_dob_and_stage` + trigger `fn_enforce_student_adult_eligibility` | `NEW.is_adult_eligible := (COALESCE(NEW.dob_verified, false) = true AND NEW.date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date AND NEW.stage_id IN ('stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment'))`. If `false`, `NEW.consent_recruiter_discovery := false`. | Guarantees zero school-age (Class 6–12), underage (`< 18`), or unverified (`dob_verified = false`) students can ever hold `is_adult_eligible = true`. Zero hard-coded calendar literals. |
| **4. Recruiter Discovery Eligibility** | `public_candidate_profiles.is_discoverable boolean` + `fn_sync_public_candidate_profile` + dynamic `CURRENT_DATE` query check | `is_discoverable := (NEW.dob_verified = true AND NEW.is_adult_eligible = true AND NEW.consent_recruiter_discovery = true AND NEW.is_demo = false)`. Recruiter reads also verify live `CURRENT_DATE` age `>= 18`. | Separates professional candidate discovery completely from school records, demo fixtures, unverified histories, and withdrawn/non-consenting adults. |

---

## 2. Reconciled Protected-Column Privilege Model (Zero Contradiction Across Docs)

Resolving the prior contradiction between `PHASE_2_SQL_IMPLEMENTATION_PLAN.md` and `PHASE_2_PRE_MIGRATION_CHECKLIST.md`:

- **Chosen Design:** **`authenticated` direct table privileges NEVER include protected governance, PII, or eligibility-state columns** on either `public.accounts` or `public.students`.
  - **`public.accounts`:** `REVOKE ALL FROM PUBLIC, anon, authenticated;` followed by `GRANT SELECT (id, full_name, title, avatar_initials, created_at, updated_at) ON public.accounts TO authenticated;` — **zero `authenticated` `SELECT` or `UPDATE` access** on `primary_role`, `institution_id`, `is_active`, `is_demo`, `email`, `auth_user_id`, or `legacy_id`.
  - **`public.students`:** `REVOKE ALL FROM PUBLIC, anon, authenticated;` followed by `GRANT SELECT (id, legacy_id, account_id, full_name, class_label, section, stage_id, class_id, cohort_id, stream, degree, specialization, bio, location, career_goal, target_career_legacy_id, overall_progress, completed_projects_count, streak_days, badges, resume_headline, avatar_initials, is_active, created_at, updated_at) ON public.students TO authenticated;` — **zero `authenticated` `SELECT` or `UPDATE` access** on `date_of_birth`, `dob_verified`, `is_adult_eligible`, `consent_recruiter_discovery`, `institution_id`, `is_demo`, `guidance_reason`, `roll_number`, or `email`.
  - **Server-Side Projection for Authorized UI State:** When the Next.js backend serves `/api/auth/me` or `/api/phoenix` for the owning student's settings panel (`student/settings`), trusted server logic (`service_role`) returns explicitly scoped DTO flags (`dobVerified`, `isAdultEligibleForRecruitment`, `consentToRecruiterDiscovery`) strictly to the authenticated owner — **never raw `date_of_birth`** to employers, peers, or unverified callers.
  - **Defense-in-Depth Triggers:** Both `public.accounts` and `public.students` ALSO enforce `BEFORE UPDATE` triggers rejecting protected-column tampering even if an unintended role privilege exists.

---

## 3. Strengthened Database Role Authorization (Beyond Raw `current_setting('role', true)`)

Checking `current_setting('role', true) <> 'service_role'` alone breaks migrations running as `postgres` / `supabase_admin` and does not distinguish audited app admins from raw infrastructure credentials. All Phase 2 triggers and RPCs use dedicated helper classification functions (`SECURITY INVOKER`, `STABLE`, `SET search_path = ''`):

1. **Normal Authenticated Users (`current_user IN ('anon', 'authenticated')`):** Subject to strict column `GRANT`s, restrictive RLS policies, and `BEFORE UPDATE` triggers blocking any mutation to `primary_role`, `institution_id`, `is_active`, `is_demo`, `date_of_birth`, `dob_verified`, `is_adult_eligible`, `certificates`, `audit_logs`, and global catalog `projects`.
2. **Server-Side Service Operations (`current_user = 'service_role'`):** Executed exclusively by Next.js server routes using `SUPABASE_SERVICE_ROLE_KEY`. Still bound by business/immutability triggers (`fn_enforce_student_adult_eligibility`, `fn_protect_audit_logs_append_only`, `fn_protect_immutable_certificates`).
3. **Database Migrations (`current_user IN ('postgres', 'supabase_admin')`):** Authorized for schema DDL and controlled backfill; still subject to `audit_logs` & `certificates` append-only/immutability rules during normal runtime.
4. **Audited Administrative Operations (`app.actor_account_id` + `app.actor_role` + `app.audit_reason` transaction-local GUCs):**
   - Privileged actions executed by `service_role` on behalf of an institution `admin` or `platform_admins` operator (e.g., certificate revocation `revoked_at`, institution archival, manual DOB verification `dob_verified = true`, or account deactivation) MUST set transaction-local PostgreSQL context (`set_config('app.actor_account_id', ...)` etc.) inside the same database transaction and write an `audit_logs` entry. Triggers on `certificates` revocation validate non-empty `revocation_reason` AND `app.actor_account_id IS NOT NULL`.

---

## 4. Non-Destructive Migration Sequence (M1 – M4 Under `docs/phase2-review-sql/`)

Zero `DROP TABLE` statements appear in M1–M4:

- **M1 (`20261226000000_m1_archive_and_preflight.sql`):** Archives `phoenix_state` (`phoenix_state_archive`) and `audit_logs` (`audit_logs_v1_backup`) and asserts dependency/empty preflight checks.
- **M2 (`20261226010000_m2_uuid_schema.sql`):** Creates `phoenix_v1_archive` schema and moves **only** verified-empty unused v1 colliding tables (`institutions`, `user_roles`, `projects`, `project_assignments`, `project_submissions`, `certificates`, `interviews`, `notifications`, `student_portfolios`) via `ALTER TABLE ... SET SCHEMA phoenix_v1_archive` (**zero `DROP TABLE`**) while keeping `phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`, and `consent_records` intact and operational for existing Phase 1 code; creates all normalized UUID tables with PostgreSQL 15+ `ON DELETE SET NULL (<col>)` composite FKs and `ON DELETE RESTRICT` on `certificates`, applying immediate `REVOKE ALL FROM PUBLIC, anon, authenticated` + `FORCE RLS` after every table. Evolves `audit_logs` and `revoked_sessions` strictly **additively** (`ADD COLUMN IF NOT EXISTS`) so Phase 1 callers (`serverDb.ts`, `rateLimit.ts`) remain functional during rolling deploys.
- **M3 (`20261226020000_m3_grants_triggers_indexes_rls.sql`):** Attaches column-level `GRANT`s, role-classification helpers, dynamic DOB & `dob_verified` triggers, `public_candidate_profiles` sync triggers, immutable `accounts`/`students`/`certificates`/`audit_logs`/`projects` triggers, covering indexes, and multi-tenant RLS policies (`parents` multi-institution scoped per `guardian_links`).
- **M4 (`20261226030000_m4_atomic_rpcs_and_outbox.sql`):** Attaches `SECURITY INVOKER` + `SET search_path = ''` RPCs (`register_verified_parent_atomic`, `withdraw_recruiter_consent_atomic`, `check_and_record_rate_limit`, `claim_outbox_batch`, `reclaim_stale_outbox_locks`, and redacted `recruiter_application_views` showing `"Consent Withdrawn"`).

---

## 5. Complete Transactional Outbox Architecture (`migration_sync_outbox`)

- **Ordering Guarantees:** Global strictly monotonic `sequence_no bigint GENERATED ALWAYS AS IDENTITY` for ordered polling **combined with per-entity causal versioning** `(aggregate_type, aggregate_id, aggregate_version)` enforced via `UNIQUE (aggregate_type, aggregate_id, aggregate_version)`.
- **Stale Overwrite Prevention:** Target projection/entity records store `last_projected_version` (and optimistic revision checks); workers update using `WHERE target.last_projected_version < event.aggregate_version`, silently discarding stale out-of-order replays cleanly.
- **Idempotency & Concurrency:** Unique `idempotency_key text NOT NULL UNIQUE`; parallel Vercel workers claim batches atomically via `SELECT ... FROM migration_sync_outbox WHERE status IN ('pending','retry_scheduled') AND next_attempt_at <= now() ORDER BY sequence_no ASC LIMIT 50 FOR UPDATE SKIP LOCKED`.
- **Retry, Crash Recovery & Dead-Letter Handling:**
  - Interrupted/crashed workers leaving rows stuck in `'processing'` beyond `locked_at < now() - interval '5 minutes'` are automatically reclaimed by `reclaim_stale_outbox_locks()`.
  - Failed deliveries compute exponential backoff (`attempts < 10`) -> `'retry_scheduled'`; exhausting `10` attempts transitions the row to `'dead_letter'` with `last_error` for operator inspection without blocking other aggregates.
- **Safe Replay, Missing-Event Detection & Reconciliation:** Periodic reconciliation checks sequence gaps, compares `MAX(aggregate_version)` and table row counts/checksums against standby JSONB snapshots, and safely replays repaired events by resetting `status = 'pending', attempts = 0` without risk of duplicate mutation.

---

## 6. Measurable Deployment Guarantees (No Unsupported Claims)

Instead of claiming zero-risk guarantees, Phase 2 cutover requires verified, measurable staging evidence:
- **Rolling-Deploy Continuity:** Existing `phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`, and `consent_records` remain non-destructively compatible during M1–M4 rollout, verifiable by running the existing Phase 1 test suite + `/api/health` canary check before enabling `Stage B`.
- **Stage B Atomicity:** Dual writes run inside a single PostgreSQL transaction checking optimistic `expected_revision` (aborting cleanly with `503` on lock/constraint failure).
- **Stage C Cutover Prerequisite:** Requires passing all **19** automated security, outbox (out-of-order + duplicate), and reverse-export staging tests with measured staging **RPO** and **RTO** recorded.
