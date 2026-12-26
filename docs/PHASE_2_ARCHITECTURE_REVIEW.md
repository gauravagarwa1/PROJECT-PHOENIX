# PROJECT PHOENIX — Phase 2 Architecture Correction & Security Review

**Branch:** `phoenix-improvement`  
**Status:** Design Correction Complete (Documentation Updated); **Zero SQL / Code / Data Changes Applied**  
**Documents Reviewed & Updated:**
- [`PHASE_2_SCHEMA_DESIGN.md`](./PHASE_2_SCHEMA_DESIGN.md)
- [`PHASE_2_DATA_MAPPING.md`](./PHASE_2_DATA_MAPPING.md)
- [`PHASE_2_MIGRATION_PLAN.md`](./PHASE_2_MIGRATION_PLAN.md)
- [`PHASE_2_RLS_SECURITY_MATRIX.md`](./PHASE_2_RLS_SECURITY_MATRIX.md)
- [`PHASE_2_ROLLBACK_PLAN.md`](./PHASE_2_ROLLBACK_PLAN.md)
- [`PHASE_2_FINAL_REVIEW.md`](./PHASE_2_FINAL_REVIEW.md) *(Canonical Final Readiness Sign-Off — includes `dob_verified = true` enforcement, dynamic `CURRENT_DATE` trigger, PostgreSQL 15+ column-specific `ON DELETE SET NULL (<col>)` composite FKs, multi-institution parent model, column-level `GRANT` enforcement, atomic `register_verified_parent_atomic` RPC, pre-migration dependency checks, and 17-item security test matrix)*

---

## Status Classification Key

- **Completed (Documentation Correction Only):** Flaw identified and architectural specification rewritten cleanly across all Phase 2 design documents.
- **Proposed (Not Yet Implemented):** SQL migrations, PostgreSQL triggers/composite FKs, TypeScript repository refactors, backfill scripts, and executable test suites awaiting explicit approval before Phase 2 implementation begins.

---

## 1. Security & Architecture Corrections Summary

### Issue 1 — False Assumption of Column-Level Security via RLS (`accounts`, `guardian_invites`, `password_resets`)
- **Status:** Documentation Corrected *(Proposed for Phase 2 SQL & API Implementation)*
- **Original Issue:** [`PHASE_2_RLS_SECURITY_MATRIX.md`](./PHASE_2_RLS_SECURITY_MATRIX.md) previously claimed `accounts: Student -> SELECT self (no password_hash)` and `guardian_invites: Student -> SELECT self (code_hash masked)`. In PostgreSQL, **RLS operates strictly at the row level, not column level**: any `TO authenticated` `SELECT` policy exposes every column on the row (`password_hash`, `session_generation`, `is_platform_admin`, `code_hash`, `token_hash`) via Supabase PostgREST Data API queries. Additionally, keeping `is_platform_admin` inline on `accounts` risked role-elevation confusion against institution `admin` and `service_role`.
- **Proposed Correction & Schema Changes:**
  - Isolate secrets into dedicated **zero-client-grant tables** (`REVOKE ALL FROM anon, authenticated`, explicit `server_only_deny_clients` RLS):
    - Split credentials out of `accounts` into **`public.account_credentials`** (`account_id uuid PK`, `password_hash`, `session_generation`, `password_updated_at`) — unreachable from any browser JWT or Data API query.
    - Separate platform operators into **`public.platform_admins`** (`id`, `account_id UNIQUE`, `granted_by_account_id`, `is_active`, `created_at`) — removing `is_platform_admin` from `accounts` and decoupling platform administration from `SUPABASE_SERVICE_ROLE_KEY` runtime credentials.
    - Keep `guardian_invites` (`code_hash`) and `password_resets` (`token_hash`) **100% server-only (`service_role`)**, exposing student/admin invite status strictly through masked API DTO projections (`/api/auth/guardian-invite` or safe DB view excluding `code_hash`) and never letting clients update `primary_role` or `institution_id`.
  - Confirm `SUPABASE_SERVICE_ROLE_KEY` stays strictly inside server-side API handlers/RPCs (`src/lib/supabaseAdmin.ts`) and never enters `NEXT_PUBLIC_*` variables or Edge/browser bundles.
- **Security Implications:** Eliminates accidental Data API secret leaks (`password_hash`, `token_hash`, `code_hash`), prevents column-level privilege escalation on `accounts`, and separates infrastructure `service_role` DB privileges from application-level platform-operator accounts.

---

### Issue 2 — Single-Column Foreign Keys Permit Cross-Institution Poisoning
- **Status:** Documentation Corrected *(Proposed for Phase 2 SQL Implementation)*
- **Original Issue:** Single-column foreign keys (`teacher_id REFERENCES teachers(id)`, `student_id REFERENCES students(id)`) allowed a row stamped with `institution_id = Inst A` to link a teacher, student, parent, assignment, evaluation, certificate, counsellor note, or message belonging to `Inst B`. Even with RLS checks in API code, database integrity did not enforce institution equality.
- **Proposed Correction & Schema Changes:**
  - Add composite uniqueness `UNIQUE (institution_id, id)` on parent entity tables (`students`, `teachers`, `parents`, `counsellors`, `classes`, `cohorts`, `projects` [when custom], `project_assignments`, `project_submissions`, `evaluations`, `guardian_invites`) and `UNIQUE (company_id, id)` on commercial recruitment entities (`recruiters`, `jobs`, `applications`).
  - Convert cross-entity references into **composite foreign keys** across all 12 tenant tables (`teacher_assignments`, `guardian_links`, `guardian_invites`, `project_assignments`, `project_submissions`, `evaluations`, `certificates`, `skills`, `career_assessments`, `guidance_meetings`, `counsellor_guidance_notes`, `parent_teacher_messages`), plus `jobs`/`applications`/`interviews` on `(company_id, ...)`.
  - For `project_assignments`, add a `BEFORE INSERT OR UPDATE` constraint trigger verifying that `projects.institution_id IS NULL OR projects.institution_id = project_assignments.institution_id` (allowing global platform catalog projects while rejecting cross-school custom project references).
- **Security Implications:** Makes cross-institution relationship spoofing mathematically impossible at the PostgreSQL constraint engine level, even against buggy API routes or administrative scripts.

---

### Issue 3 — Child Safety, Mutable/Client-Trusted Age & Mixed Professional Records
- **Status:** Documentation Corrected *(Proposed for Phase 2 SQL & API Implementation)*
- **Original Issue:** Storing a static `age integer` in `students` becomes stale after birthdays, trusted client/registration `age`, allowed `students` row access for recruiters (`students_select_consenting_adult_recruiter`) to sit on the same table containing school-only fields (`roll_number`, `needs_guidance`, `guidance_reason`, `institution_id`, email, age), and risked indirect leaks via `applications`, `certificates`, `project_submissions`, and search queries.
- **Proposed Correction & Schema Changes:**
  - Replace trusted client `age` with a protected **`date_of_birth date`** column (strictly hidden from recruiter DTOs, public portfolios, and client self-edit payloads — writable only at verified registration / institution admin onboarding with audit trail). Keep `legacy_age_estimate` only as temporary read-only migration annotation where DOB is missing on historical mock rows until backfilled/verified.
  - Enforce eligibility **server-side & via PostgreSQL invariants**:
    - `is_adult_eligible boolean` & trigger-enforced rule requiring **`dob_verified = true`** AND `date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')::date` AND `stage_id IN ('stage_4_graduation','stage_5_career_prep','stage_6_employment')` (zero hard-coded calendar literals).
    - Students CANNOT mutate `date_of_birth`, `dob_verified`, `is_adult_eligible`, or force `consent_recruiter_discovery = true` unless the DB trigger verifies verified adult DOB (`>= 18y`) and adult stage.
  - **Separate Public Professional Profile (`public_candidate_profiles`):**
    - Extract recruiter-facing attributes into a separate projection table **`public.public_candidate_profiles`** (`student_id PK`, `display_name`, `headline`, `degree`, `specialization`, `location`, `verified_skills jsonb`, `approved_projects_summary jsonb`, `is_discoverable boolean`, `updated_at`), automatically cleared (`is_discoverable = false`) by database trigger whenever `consent_recruiter_discovery` is withdrawn (`false`) or `is_adult_eligible` is `false`.
    - **Consent Withdrawal:** Recording `consent_recruiter_discovery = false` writes an immutable `consent_records` entry (`granted = false`), immediately flips `public_candidate_profiles.is_discoverable = false`, and locks recruiter visibility across candidate search, `certificates`, `project_submissions`, and unshortlisted discovery views.
- **Security Implications:** Recruiters never query the `students` base table directly; minors (`date_of_birth` under 18 or Class 6–12) and withdrawn/non-consenting adults have zero rows discoverable in `public_candidate_profiles` or through indirect joins.

---

### Issue 4 — Recruiter & Commercial Tenant Isolation Gaps
- **Status:** Documentation Corrected *(Proposed for Phase 2 SQL & API Implementation)*
- **Original Issue:** Direct `job_postings` or `applications` / `interviews` queries could risk Company A reading Company B records if job ownership wasn't structurally linked through `company_id`, or if candidate discovery leaked private school attributes when inspecting applications.
- **Proposed Correction & Schema Changes:**
  - Composite FKs `(company_id, job_id)` on `applications` and `(company_id, application_id)` + `(company_id, job_id)` on `interviews`; `(company_id, recruiter_id)` on `jobs`.
  - Recruiter RLS policies permit `SELECT`/`UPDATE` **only** where `company_id = current_recruiter_company_id()` AND related candidate queries read through consent-checked `public_candidate_profiles` / approved evidence DTOs (never private student fields, `date_of_birth`, school notes, or drafts).
  - Restrict `applications` / `interviews` visibility on candidate withdrawal: existing applications to jobs the candidate explicitly applied to retain anonymized withdrawal status OR respect consent flags per compliance decision (`Unresolved Decision #3`), while search/discovery/certificates/submissions immediately hide withdrawn candidates.

---

### Issue 5 — Flawed Dual-Write & Unrealistic 14-Day Rollback Claim
- **Status:** Documentation Corrected *(Proposed for Phase 2 Implementation)*
- **Original Issue:** Earlier `PHASE_2_MIGRATION_PLAN.md` and `PHASE_2_ROLLBACK_PLAN.md` implied "zero-risk rollback" by keeping `phoenix_state` around for 14 days and loosely dual-writing without specifying transactional boundaries, conflict resolution, or recovery after new relational writes occur post-cutover. Keeping a stale JSONB blob does NOT preserve relational writes made after cutover unless actively synchronized!
- **Proposed Correction & Schema Changes:**
  - Define explicit single-writer authority per migration phase:
    - **Stage A (`jsonb_primary`):** `phoenix_state` is authoritative (with `audit_logs` + `revoked_sessions` mirrored non-silently).
    - **Stage B (`dual_write_verify`):** `phoenix_state` remains authoritative for reads; mutations execute inside a single PostgreSQL RPC/transaction that updates `phoenix_state` + relational tables **atomically** (or records durable entries in **`public.migration_sync_outbox`** with `idempotency_key`), returning `503` on failed writes (never partial silent drift!).
    - **Stage C (`relational_primary`):** Normalized PostgreSQL tables become authoritative (`BEGIN ... COMMIT` single transactions); writes enqueue deterministic projection events into `migration_sync_outbox` drained to a shadow `phoenix_state` replica during the canary rollback window, OR trigger an explicit reverse-export parity pipeline during maintenance cutback.
  - Explicitly document RPO/RTO trade-offs in `PHASE_2_MIGRATION_PLAN.md` & `PHASE_2_ROLLBACK_PLAN.md` without false "zero-risk" claims.

---

### Issue 6 — Lifecycle Data Integrity Hardening
- **Status:** Documentation Corrected *(Proposed for Phase 2 SQL Implementation)*
- **Original Issue:** Deletion behavior (`ON DELETE CASCADE` vs `RESTRICT`), certificate mutability, global catalog safety, audit log immutability, and account role elevation protections were underspecified.
- **Proposed Correction & Schema Changes:**
  - **Institution Deletion / Archival:** Add `status ('active'|'archived')` & `archived_at` on `institutions`; set `ON DELETE RESTRICT` on `accounts`, `students`, `teachers`, `parents`, `counsellors`, `projects`, `certificates` so institutions cannot be deleted while historical records exist.
  - **Certificate Immutability:** Enforce `BEFORE UPDATE OR DELETE` trigger on `certificates` blocking mutation or deletion after issuance (permitting only setting `revoked_at` + `revocation_reason` by authorized admin audit).
  - **Audit Log Immutability:** Enforce `BEFORE UPDATE OR DELETE` trigger on `audit_logs` raising `insufficient_privilege` / exception so logs remain strictly append-only.
  - **Global Project Catalog Protection:** RLS + trigger prevents institution `admin` or `teacher` roles from modifying or deleting `projects` where `institution_id IS NULL` (`is_global_catalog = true`); only `platform_admins` / migrations may alter global curriculum definitions.
  - **Account Role Elevation Prevention:** Users cannot self-modify `primary_role` or `institution_id`, and `user_roles` / `platform_admins` cannot be granted by institution admins (`CHECK` + trigger audit).
  - **Foreign-Key Deletion Behavior:** Optional composite FKs use PostgreSQL 15+ column-specific `ON DELETE SET NULL (<optional_col>)` (never bare `ON DELETE SET NULL` which attempts to null `institution_id`/`company_id`). Immutable `certificates` uses `ON DELETE RESTRICT` across all FKs so triggers never collide with cascade updates. Audit-critical links (`institutions`, `companies`, `students` with certificates/applications) use `ON DELETE RESTRICT`; soft actor attributions use `ON DELETE SET NULL`; strict child artifacts cascade cleanly. *(See [`PHASE_2_FINAL_REVIEW.md`](./PHASE_2_FINAL_REVIEW.md) for the complete deletion-action review and multi-institution parent model.)*

---

### Issue 7 — Rate Limiting & Outbox Resilience
- **Status:** Documentation Corrected *(Proposed for Phase 2 Implementation)*
- Confirmed `login_rate_limits` remains completely separate from append-only `audit_logs`, backed by atomic `INSERT ... ON CONFLICT DO UPDATE` PostgreSQL RPCs (or optional Upstash Redis behind a shared interface), with opportunistic/cron TTL purging of expired windows (`blocked_until < now() - interval '24 hours'`).

---

## 2. Comprehensive Required Security Test Plan (13 Verification Scenarios)

Every scenario below MUST be automated in Phase 2 integration tests (`Vitest` against real/test PostgreSQL + RLS assertions with `SET LOCAL ROLE authenticated` / session JWT claims + Next API routes) before switching `PHOENIX_STORAGE_MODE`:

| # | Test Scenario | Target Enforcement Layer | Expected Assertion |
|---|---|---|---|
| 1 | **Student A accessing Student B** | RLS (`students`, `project_assignments`, `project_submissions`, `evaluations`, `certificates`, `skills`) + `/api/phoenix` | `0` rows returned on direct `SELECT`; `403` on API read/write targeting Student B's IDs. |
| 2 | **Institution A accessing Institution B** | Composite FKs + RLS (`institution_id`) + `/api/auth/admin-reset-link` + `/api/auth/guardian-invite` | `403` on API cross-tenant calls; `0` rows returned on Admin B queries against Inst A records. |
| 3 | **Teacher accessing an unassigned student** | `teacher_assignments` RLS + `canAccessStudentRecord` | `403` on `teacher_assign` / `teacher_review`; `0` rows on direct `SELECT` without `teacher_assignments` link in same school. |
| 4 | **Parent accessing an unverified child** | `guardian_links` (`revoked_at IS NULL`) + `guardian_invites` atomic check | `403` when guardian code is missing/expired/invalid/wrong child; `0` child rows when unverified or link revoked. |
| 5 | **Recruiter accessing a minor** | DB `CHECK` (`date_of_birth`, `stage_id`), `public_candidate_profiles` (`is_discoverable = false`), API `/api/candidates` & `/api/phoenix` | Attempting to set minor `is_adult_eligible = true` raises DB `CHECK`/trigger error; recruiter receives `0` minor rows across search, apps, certs, and `403` on interview/application API. |
| 6 | **Recruiter accessing a non-consenting adult** | `public_candidate_profiles.is_discoverable` + `consent_records` + API guards | Opted-out adult (`consent_recruiter_discovery = false`) excluded from recruiter discovery, certificate/project views (`0` rows), and interview scheduling (`403`). |
| 7 | **Company A accessing Company B applications** | Composite FK `(company_id, job_id)` + RLS on `jobs`, `applications`, `interviews` | Cross-company `UPDATE`/`SELECT` returns `0` rows under RLS and `403` on API; inserting `applications` with mismatched `company_id` vs `jobs.company_id` fails FK constraint (`23503`). |
| 8 | **User accessing `password_hash` (or `code_hash` / `token_hash`)** | Table isolation (`account_credentials`, `guardian_invites`, `password_resets` revoked from `anon`/`authenticated`) + API sanitizer | Direct Supabase `authenticated` Data API `SELECT` fails with `permission denied` (`42501`); no API response contains `passwordHash`, `codeHash`, or `tokenHash`. |
| 9 | **Student modifying adult eligibility / `date_of_birth` / `primary_role`** | DB `UPDATE` `WITH CHECK` + immutable trigger + Zod API schema | Student `PATCH`/`UPDATE` attempting to alter `is_adult_eligible`, `date_of_birth`, `stage_id`, `primary_role`, or `institution_id` fails cleanly (`400`/`403` API & `42501`/trigger error in SQL). |
| 10 | **Cross-institution foreign-key insertion** | Composite FKs `(institution_id, teacher_id)`, `(institution_id, student_id)`, etc. | Attempting to insert `teacher_assignments` or `project_assignments` linking Teacher (Inst A) + Student (Inst B) fails SQL constraint (`23503`). |
| 11 | **Guardian invitation double redemption (concurrency race)** | Atomic SQL `UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING *` | Firing `Promise.all([registerParent1, registerParent2])` with the same code yields exactly **1 success (`200`)** and **1 conflict/forbidden (`403`/`409`)**. |
| 12 | **Consent withdrawal** | Consent trigger (`students` -> `public_candidate_profiles` + `consent_records`) + API | Flipping `consent_recruiter_discovery = false` writes an immutable `consent_records` audit row, sets `public_candidate_profiles.is_discoverable = false`, and immediately removes candidate from subsequent recruiter search/APIs (`0` matches). |
| 13 | **Failed dual-write & rollback** | Stage B atomic transaction / `migration_sync_outbox` + Stage C reverse projector | Injecting DB write failure returns `503` without partial state divergence; simulated rollback from Stage B (`PHOENIX_STORAGE_MODE=jsonb_primary`) and Stage C reverse-export pass full parity assertions. |

---

## 3. Open / Unresolved Decisions Requiring User Approval

1. **Legacy Seed Student `date_of_birth` Values:** Live `phoenix_state` (`revision = 101`) stores integer `age` (e.g., `15`, `12`, `22`) without exact birthdays on the 10 existing student profiles. Decide whether backfill should map synthetic DOBs (`(2026 - age)-01-01` marked `dob_verified = false`) for seeded demo students while strictly requiring verified `date_of_birth` on real new user registrations (`dob_verified = true`).
2. **Existing Unlinked Applications Upon Consent Withdrawal:** When an adult graduate explicitly applied to a company (`applications` row exists) and *later* withdraws platform-wide recruiter discovery consent (`consent_recruiter_discovery = false`), decide whether:
   - *(Recommended)* New discovery/search/profile views stop immediately (`is_discoverable = false`), AND previously submitted job applications show as `"Candidate Withdrew Consent / Profile Restricted"` (hiding portfolio/skills), **or** keep active applied-to job threads visible only for jobs the candidate explicitly applied to until withdrawn per-application.
3. **`phoenix_profiles` / `phoenix_submissions` Cleanup vs. Ignoring Unused Migration File:** Verify whether `supabase/migrations/20261204000000_phoenix_schema.sql` (whose tables do not exist in live `public`) should remain archived in git history while the Phase 2 baseline clean migrations start at `20261226000000_...`.
4. **Stage B Dual-Write Transaction Mechanism:** Approve implementing Stage B (`dual_write_verify`) inside a unified transactional Supabase RPC + `migration_sync_outbox` retry queue (eliminating split-brain writes cleanly, at the cost of holding brief row locks during migration canary) rather than optimistic best-effort JS dual writes.
