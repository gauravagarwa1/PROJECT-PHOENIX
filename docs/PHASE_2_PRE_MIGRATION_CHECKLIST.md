# PROJECT PHOENIX — Phase 2 Pre-Migration Verification Checklist (Final Corrected Revision)

**Rule:** All specifications and proposed SQL under [`docs/phase2-review-sql/`](./phase2-review-sql/README.md) are **UNEXECUTED PROPOSALS** until every item below passes with recorded verification output on Staging before Production.

---

## 1. Live Database Dependency & Compatibility Inventory (Pre-M1/M2 Gate)

- [ ] **Foreign Keys (`pg_constraint`):** Export all `contype = 'f'` constraints on `public`, verifying outbound/inbound links (`consent_records_student_id_fkey`, `parent_profiles_child_student_id_fkey`, etc.) before archiving any `0`-row v1 table into `phoenix_v1_archive`.
- [ ] **Views, Functions, Triggers & Types (`pg_depend`, `pg_proc`, `pg_trigger`):** Confirm zero unexpected dependencies reference any v1 table slated for `ALTER TABLE ... SET SCHEMA phoenix_v1_archive`.
- [ ] **Privileges & `PUBLIC` Audit (`role_table_grants`, `column_privileges`, `pg_proc.proacl`):** Verify baseline grants and confirm Phase 1 live tables (`phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`, `consent_records`) stay accessible to Phase 1 `service_role` callers during rolling rollout.
- [ ] **Application Runtime Verification (`src/`):** Re-verify `serverDb.ts`, `rateLimit.ts`, `supabaseAdmin.ts`, and `candidates/route.ts` compatibility against additive columns on `audit_logs`, `revoked_sessions`, and `consent_records`.

---

## 2. Backups & Non-Destructive Safeguards

- [ ] Take Supabase physical PITR / `pg_dump --schema=public --no-owner` off-box backup and record SHA-256 checksum.
- [ ] Verify historical migrations (`20261204000000`–`030000`) remain 100% unmodified.
- [ ] Confirm M1–M4 contain **zero `DROP TABLE` commands** and preserve `public.phoenix_state` (`revision >= 101`).

---

## 3. DOB Verification, Privilege Consistency & Data Integrity Checks

- [ ] **DOB Rules:** Verify backfill sets `dob_verified = false`, `is_adult_eligible = false`, `consent_recruiter_discovery = false`, and `public_candidate_profiles.is_discoverable = false` on ALL historical profiles lacking real verified DOBs, while `chk_dob_bounds` accepts Class 6 learners (`>= age 5`, `<= CURRENT_DATE - 5y`).
- [ ] **Demo Segregation:** Verify `@phoenix.demo` rows hold `is_demo = true` and `public_candidate_profiles.is_discoverable = false`.
- [ ] **Reconciled Protected Columns:** Verify `information_schema.column_privileges` grants **`authenticated` ZERO `SELECT` or `UPDATE` access** on:
  - `accounts`: `primary_role`, `institution_id`, `is_active`, `is_demo`, `email`, `auth_user_id`, `legacy_id`
  - `students`: `date_of_birth`, `dob_verified`, `is_adult_eligible`, `consent_recruiter_discovery`, `institution_id`, `is_demo`, `guidance_reason`, `roll_number`, `email`
- [ ] **Server-Only Secret Isolation:** Verify `PUBLIC`, `anon`, and `authenticated` hold **ZERO** privileges (`SELECT`/`INSERT`/`UPDATE`/`DELETE`/`EXECUTE`) on `account_credentials`, `guardian_invites`, `password_resets`, `revoked_sessions`, `login_rate_limits`, `migration_sync_outbox`, `platform_admins`, and RPCs.
- [ ] **Role Helper & Audit Context Validation:** Verify `phoenix_has_audit_context()` rejects `anon`/`authenticated` clients, invalid UUIDs, inactive accounts, and `< 5`-char reasons; verify `apply_outbox_event_atomic` (`verify_dob`) rejects forged/cross-tenant actors and writes `OUTBOX_DOB_VERIFIED` to `audit_logs`; verify one-time `certificates` revocation requires active audited actor + `revocation_reason`.
- [ ] **Consent Withdrawal View Check:** Verify `recruiter_application_views` returns `status = 'Consent Withdrawn'`, `candidate_display_label = 'Consent Withdrawn'`, `visible_application_id = NULL`, `visible_candidate_id = NULL`, `visible_created_at = NULL`, `submitted_month = NULL`, `visible_updated_at = NULL`, `visible_skills = '[]'`, `visible_portfolio_slug = NULL`, and `recruiter_interview_views` returns `mode = NULL` and `visible_scheduled_at = NULL` immediately after withdrawal.

---

## 4. Validation Gate Separation, PostgreSQL 17 Harness & Staging Prerequisites

### Completed Verification Gates
- **Static SQL Checks:** [`src/__tests__/phase2Implementation.test.ts`](../src/__tests__/phase2Implementation.test.ts) validates balanced parens/quotes/transactions, `SET search_path = ''`, zero `DROP TABLE`, strictly scoped M3 `phoenix_rls_*` `SECURITY DEFINER` boolean helpers (`SET search_path = ''`, `SET row_security = off`, zero `SECURITY DEFINER` in M1/M2/M4), causal outbox rules, lease tokens, privacy masking (`submitted_month`, `mode`), and hardened audit-context checks.
- **In-Memory Simulations:** Validates S1 backfill parity (`40` populated tables + profile-only null `account_id`), S2 worker lease/version/dead-letter simulation, S3 reverse-projection rollback simulation, and S4 gateway DTO redaction.
- **Disposable PostgreSQL 17.12 CI Execution (`.github/workflows/phase2-postgres17.yml`):** Run [`51940911337`](https://github.com/gauravagarwa1/PROJECT-PHOENIX/actions/runs/51940911337) (commit `1dbe8a4`) executed M1–M4, `pg17_integration_suite.sql`, two-session concurrent guardian invite redemption (`1` winner / `0` double-redemptions), and two-session concurrent rate-limit checks (`5` allowed / `3` blocked, persisted `6|blocked`) cleanly on `postgres:17.12-alpine`. *(Local workstation Docker/`psql` run remains `NOT RUN`.)*

### Staging Rehearsal Gates (Required Before Any Production Sign-Off; Phase 2 Is NOT Production-Ready)
- [ ] Pass all automated security, privilege, concurrency, outbox (out-of-order + duplicate delivery + stale-lock reclaim + dead-letter), and atomic rollback tests on an isolated Supabase staging clone.
- [ ] Verify multi-institution parent records (`guardian_links` across >= 2 institutions) survive reverse-projection into `guardian_links_rollback_archive` + primary `ParentProfile` cleanly during Tier 2 rollback rehearsal, with parity report & documented fallback UI behavior signed off.
- [ ] Run `get_advisors(security)` and `get_advisors(performance)` on staging (`0` security findings) and record **Measured Staging RPO** and **Measured Staging RTO**.
