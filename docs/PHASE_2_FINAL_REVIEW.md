# PROJECT PHOENIX — Phase 2 Final Architecture Review & Readiness Gate (Corrected Revision)

**Branch:** `phoenix-improvement`  
**Target Database:** Supabase Project `project-phoenix` (`fiqfszrqwyjngkolcdoy`, PostgreSQL `17.12.0.002`, Region: `ap-south-1`)  
**Implementation Status:** Review-Only Documentation & SQL Proposal Prepared (`docs/phase2-review-sql/`) — **Zero SQL Executed, Zero Historical Migrations Altered, Zero Live Data Modified**

> ## FINAL ARCHITECTURE STATUS: **READY FOR IMPLEMENTATION REVIEW**
> **Verified vs. Proposed Boundary:** Phase 1 hardening tests (`53/53`) and live database inspection (`27` tables, `phoenix_state` rev `101`, `98` `audit_logs` rows) are **observed facts**. All Phase 2 SQL files (`M1–M4` under `docs/phase2-review-sql/`), triggers, column grants, atomic RPCs, outbox workers, and the 19 Phase 2 security tests below are **PROPOSED / UNEXECUTED** until reviewed, approved, and verified on an isolated staging branch.

---

## 1. Final Corrections Summary (Points 1 – 6 Addressed)

| # | Defect Addressed | Exact Architectural & SQL Correction | Status |
|---|---|---|---|
| **1** | **DOB Validation vs. Verification vs. Eligibility vs. Discovery** | Separated cleanly: `date_of_birth` sanity accepts `>= '1920-01-01'` and `<= CURRENT_DATE - 5 years` (supporting all Class 6–12 learners without failing young Class 6 entrants); `dob_verified` proves identity verification (`false` on historical backfill); `is_adult_eligible` enforces `dob_verified = true AND >= 18y AND Stage 4..6` dynamically against `CURRENT_DATE`; `public_candidate_profiles.is_discoverable` requires `dob_verified AND is_adult_eligible AND consent_recruiter_discovery AND NOT is_demo`. | Spec + Proposed M2/M3 SQL updated *(Untested runtime)* |
| **2** | **Contradictory Protected-Column Privileges** | Reconciled cleanly: `anon` & `authenticated` have **ZERO** `SELECT` or `UPDATE` access to `accounts` protected columns (`primary_role`, `institution_id`, `is_active`, `is_demo`, `email`, `auth_user_id`, `legacy_id`), `students` protected columns (`date_of_birth`, `dob_verified`, `is_adult_eligible`, `consent_recruiter_discovery`, `institution_id`, `is_demo`, `guidance_reason`, `roll_number`, `email`), and zero access to server-only tables (`account_credentials`, `guardian_invites`, `password_resets`, `platform_admins`, etc.). Server APIs project safe owner DTOs. | Spec + Checklist + Proposed M3 SQL aligned *(Untested runtime)* |
| **3** | **Brittle `current_setting('role', true)` Role Checks** | Replaced with explicit `phoenix_is_normal_client()`, `phoenix_is_service_server()`, and `phoenix_is_migration_runner()` role classifiers using PostgreSQL `current_user`, plus audited transaction-local GUCs (`app.actor_account_id`, `app.actor_role`, `app.audit_reason`) for controlled `certificates` revocation and admin ops, preserving migration capability as `postgres`/`supabase_admin`. | Spec + Proposed M3/M4 SQL updated *(Untested runtime)* |
| **4** | **Incomplete Transactional Outbox Design** | Specified full outbox guarantees: global `sequence_no` + per-entity `(aggregate_type, aggregate_id, aggregate_version)` strict ordering, optimistic `last_projected_version` stale-overwrite rejection, `idempotency_key UNIQUE`, `FOR UPDATE SKIP LOCKED` worker claims, 5-minute stale-lock reclamation for crashed workers, exponential backoff -> dead-letter at `10` attempts, gap detection, safe replay, plus tests #18–#19. | Spec + Proposed M4 SQL + Worker Draft created *(Untested runtime)* |
| **5** | **Multi-Institution Parent Rollback Fidelity** | Reverse-projection script preserves every multi-institution `guardian_links` row in `public.guardian_links_rollback_archive` (and detects multi-child parents in reconciliation reports) while mapping primary link into legacy `ParentProfile.childStudentId`. Single-child families roll back 1:1; multi-child rollback retention must be proven in staging rehearsal before cutover. | Spec + `PHASE_2_ROLLBACK_PLAN.md` + Export Draft updated *(Untested runtime)* |
| **6** | **Overstated Guarantees Removed** | Replaced absolute guarantees ("100% eliminates race risk", etc.) across all Phase 2 docs with testable conditions and explicit distinction between Phase 1 verified tests vs unexecuted Phase 2 proposals. | All Phase 2 docs scrubbed |

---

## 2. Database Relationship & Deletion-Action Review Summary

*(Complete 24-row table review preserved in `PHASE_2_SCHEMA_DESIGN.md` & verified inside `20261226010000_m2_uuid_schema.sql`:)*
- **Zero `DROP TABLE` anywhere in M1–M4:** Empty unused v1 colliding tables archive non-destructively into `phoenix_v1_archive` (`ALTER TABLE ... SET SCHEMA`), while live runtime tables (`phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`) stay active cleanly.
- **PostgreSQL 15+ Column-Specific Composite FKs:** All optional tenant/company references (`students`, `cohorts`, `guardian_links`, `project_assignments`, `evaluations`, `skills`, `jobs`) use `ON DELETE SET NULL (<optional_col>)` leaving `institution_id` / `company_id` `NOT NULL`.
- **Immutable Provenance Protection:** All 4 FKs on `certificates` enforce `ON DELETE RESTRICT` cleanly alongside `fn_protect_immutable_certificates`, permitting only audited one-time `revoked_at` + `revocation_reason` transitions.

---

## 3. Revised Security, Outbox & Rollback Regression Test Matrix (19 Proposed Tests — Status: NOT YET RUN)

| # | Test Scenario | Target Enforcement Layer | Expected Outcome |
|---|---|---|---|
| 1 | Student A accessing Student B | Direct RLS (`authenticated` JWT) + API | `0` rows; `403` API. |
| 2 | Institution A accessing Institution B | Composite FKs + RLS + API | `0` rows; `403` API. |
| 3 | Teacher accessing unassigned student | `teacher_assignments` RLS + API | `0` rows; `403` API. |
| 4 | Parent accessing unverified / revoked child | `guardian_links` (`revoked_at IS NULL`) | `0` rows. |
| 5 | Multi-institution parent isolation | Parent linked to Child 1 (`Inst A`) & Child 2 (`Inst B`) | Parent views both children; `Inst A` admin sees ONLY Child 1's link. |
| 6 | Recruiter accessing minor (`age 9–17` / Class 6–12) | Revoked `students` access + `public_candidate_profiles` + `recruiter_application_views` | `42501` on `students`; `0` discoverable rows; Class 6 age 9 onboarding succeeds with `is_adult_eligible = false`. |
| 7 | Recruiter accessing unverified adult (`dob_verified = false`) | Trigger `fn_enforce_student_adult_eligibility` + backfill check | Forces `is_adult_eligible = false`, `is_discoverable = false`; `0` recruiter rows. |
| 8 | Calendar-advance dynamic DOB eligibility | Test mocking `CURRENT_DATE` boundary (17y364d vs 18y0d) + `dob_verified = true` | `false` day before 18th birthday, `true` on/after 18th birthday with zero static `DATE` failures. |
| 9 | Post-application consent withdrawal redaction & race | Concurrent `Promise.all([withdrawConsent, scheduleInterview])` + `recruiter_application_views` | Candidate vanishes from search/certs/submissions; `applications` shows `"Consent Withdrawn"` with empty `skills`/`portfolio`/`cover_note`; concurrent interview returns `403`. |
| 10 | Company A accessing Company B jobs/apps/interviews | Composite FK `(company_id, job_id)` + RLS + API | `0` rows under RLS; `403` API; `23503` on cross-company FK insert. |
| 11 | Direct Data API query against secret tables & protected columns | Real `authenticated` Supabase JWT client (`anon` key) calling `.from("account_credentials")`, `.from("guardian_invites")`, `.from("students").select("dob_verified,is_adult_eligible,date_of_birth")`, `.from("accounts").select("primary_role,institution_id")` | **`42501 permission denied`** across all protected columns/tables! |
| 12 | Direct Data API column self-escalation attempt | `authenticated` JWT calling `.from("accounts").update({ primary_role: "admin" })` & `.from("students").update({ dob_verified: true, is_adult_eligible: true })` | **`42501 permission denied`** via revoked `UPDATE` privileges AND trigger! |
| 13 | Cross-institution composite FK insertion | SQL insert linking Teacher (`Inst A`) + Student (`Inst B`) | Rejected with `23503 foreign_key_violation`. |
| 14 | Composite FK `ON DELETE SET NULL (<col>)` vs `certificates` `RESTRICT` | Delete optional unassigned teacher (`project_assignments`); attempt deleting teacher on issued `certificates` | Assignment `assigned_by_teacher_id` nulls cleanly preserving `institution_id`; issued certificate delete blocked (`23503`). |
| 15 | Atomic parent registration — concurrent double redemption & failure rollback | `Promise.all([regParent1, regParent2])`; plus injected error inside `register_verified_parent_atomic` | Conc: `1` `200`, `1` `403`; Failure: invite stays `used_at IS NULL` & `0` orphan rows. |
| 16 | Certificate, audit-log, global-project & role-helper protection | Mutate cert score (`service_role`), delete `audit_logs`, modify global project as school admin, run M1–M4 as `postgres` | Mutations rejected (`42501`/`P0001`), audited one-time cert revocation succeeds, migration runs cleanly as `postgres`. |
| 17 | Stage B failure & multi-institution Stage C rollback rehearsal | Stage B fault injection + `export-relational-to-phoenix-state.ts` on 2-school parent dataset | Stage B rolls back atomically (`503`); rollback preserves multi-school links in archive & passes primary-child parity. |
| 18 | **Outbox out-of-order delivery recovery** | Process `aggregate_version = 2` before `aggregate_version = 1` | Version 1 is skipped cleanly; version 2 state is NOT overwritten. |
| 19 | **Outbox duplicate processing, crash reclaim & dead-letter isolation** | Replay identical `idempotency_key`; age `locked_at > 5m`; fail poison event 10 times | Exact-once projection; crashed lock reclaimed cleanly; poison item isolated to `'dead_letter'` without blocking other aggregates. |

---

## 4. Proposed Review-Only SQL & Script Inventory ([`docs/phase2-review-sql/`](./phase2-review-sql/README.md))

| File (Review-Only Proposal — Not Applied) | Purpose |
|---|---|
| `migrations/20261226000000_m1_archive_and_preflight.sql` | Non-destructive snapshots (`phoenix_state_archive`, `audit_logs_v1_backup`) + live dependency/row-count preflight audit. |
| `migrations/20261226010000_m2_uuid_schema.sql` | Archives verified-empty colliding v1 tables to `phoenix_v1_archive` (`0` `DROP TABLE`), keeps `phoenix_state`/`audit_logs`/`revoked_sessions`/`student_profiles`/`consent_records` Phase 1 compatible, creates normalized UUID tables with `ON DELETE SET NULL (<col>)` & `ON DELETE RESTRICT`. |
| `migrations/20261226020000_m3_grants_triggers_indexes_rls.sql` | `PUBLIC`/`anon`/`authenticated` `REVOKE ALL`, reconciled column-level `GRANT`s, trusted role helpers, dynamic DOB + `dob_verified` triggers, `public_candidate_profiles` consent sync, immutability triggers, covering/partial indexes, and 6-role + multi-institution parent RLS policies. |
| `migrations/20261226030000_m4_atomic_rpcs_and_outbox.sql` | Hardened `SECURITY INVOKER` + `SET search_path = ''` RPCs (`register_verified_parent_atomic`, `withdraw_recruiter_consent_atomic`, atomic rate limits, `claim_outbox_batch` `FOR UPDATE SKIP LOCKED`, `reclaim_stale_outbox_locks`, redacted `recruiter_application_views`). |
| `scripts/backfill-phase2-relational.ts` | Idempotent dry-run / apply backfill translating `phoenix_state` (`dob_verified = false`, scrypt demo hashes, submissionless evaluations, multi-inst `guardian_links`) + parity validator. |
| `scripts/drain-outbox-worker.ts` | Outbox batch processor enforcing per-entity causal ordering, stale-version protection, exponential backoff, crash lock reclamation, dead-letter handling, and gap reconciliation. |
| `scripts/export-relational-to-phoenix-state.ts` | `REPEATABLE READ` Stage C reverse-projector rebuilding `phoenix_state` + `guardian_links_rollback_archive` + parity verification. |

---

## 5. Remaining Blockers Before Production SQL Execution

1. **User Sign-Off on M1–M4 Review SQL & Reconciled Column Privileges** (`docs/phase2-review-sql/`).
2. **Pre-Migration Dependency Check Run on Staging Clone** (confirming exact `pg_constraint` / `pg_depend` outputs on `fiqfszrqwyjngkolcdoy` staging branch before promoting M1–M4 to real `supabase/migrations/`).
3. **Coordinated `serverDb.ts` / `rateLimit.ts` Stage B Implementation + 19 Integration Tests Passed** (including direct Supabase Data API tests and outbox concurrency tests).
4. **Measured Staging Rollback Rehearsal Completed** (recording actual staging RPO, RTO, multi-institution parent archive fidelity, and `get_advisors` clean output).
