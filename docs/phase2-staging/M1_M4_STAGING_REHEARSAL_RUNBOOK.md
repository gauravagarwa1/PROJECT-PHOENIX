# Project Phoenix — Phase 2 M1–M4 Staging Rehearsal Runbook

**Branch:** `phoenix-improvement`  
**Scope:** Controlled Staging Rehearsal Only (**NEVER run these steps against production `fiqfszrqwyjngkolcdoy`**)

> **CLI & Tooling Check Note:**  
> Inspection of the authoring workstation confirmed `supabase` CLI, `vercel` CLI, `docker`, and `psql` are **not** installed locally. Staging operators MUST run `psql` steps from a release bastion or CI runner with **PostgreSQL 17.x `psql`** installed (or Supabase Staging SQL Editor for M1–M4 DDL where noted), and run Node/TypeScript scripts (`backfill-phase2-relational.ts`, `drain-outbox-worker.ts`, `export-relational-to-phoenix-state.ts`) via Node 22+ (`npx tsx` if installed, or bundled local `node` + `sucrase-node` verified in `node_modules/.bin/sucrase-node`). Never run `supabase db push`, `apply_migration`, or modify `supabase/migrations/`.

---

## Safety Environment Exports (Required Before Running Any Node Script)

```bash
export PHOENIX_ENV="staging"
export PHOENIX_STAGING_PROJECT_REF="<STAGING_PROJECT_REF>"
export SUPABASE_URL="https://<STAGING_PROJECT_REF>.supabase.co"
export NEXT_PUBLIC_SUPABASE_URL="https://<STAGING_PROJECT_REF>.supabase.co"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="<STAGING_ANON_KEY>"
export SUPABASE_SERVICE_ROLE_KEY="<STAGING_SERVICE_ROLE_KEY>"
export PG_STAGING_URL="postgresql://postgres:<STAGING_DB_PASSWORD>@db.<STAGING_PROJECT_REF>.supabase.co:5432/postgres?sslmode=require"
```

---

## Ordered Staging Rehearsal Stages (1 – 22)

### Stage 1 — Confirm Staging Identity
- **Preconditions:** Dedicated staging Supabase project provisioned; `fiqfszrqwyjngkolcdoy` NOT present in staging env.
- **Exact Check:**
  - Verify `$PHOENIX_ENV == "staging"` and `$PHOENIX_STAGING_PROJECT_REF != "fiqfszrqwyjngkolcdoy"`.
  - Run SQL check: `SELECT current_database(), inet_server_addr(), current_setting('app.settings.jwt_secret', true) IS NOT NULL;`
- **Expected Output:** Project ref matches `<STAGING_PROJECT_REF>` only; `SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_URL` match.
- **Pass/Fail Criteria:** PASS iff project ref is explicitly allowlisted staging ref; FAIL if ambiguous or matches `fiqfszrqwyjngkolcdoy`.
- **Evidence to Retain:** Screenshot/log of environment variable names (values masked) and staging project ref confirmation.
- **Abort Condition:** Any reference to `fiqfszrqwyjngkolcdoy` or missing `PHOENIX_STAGING_PROJECT_REF`.
- **Recovery Action:** Unset env vars immediately; re-open clean staging shell.

### Stage 2 — Confirm Backup Integrity
- **Preconditions:** Synthetic staging dataset seeded; pre-rehearsal full dump + schema dump taken on bastion (`pg_dump` 17.x) via [`pg17-backup.ps1`](../phase2-review-sql/scripts/pg17-backup.ps1) / [`pg17-backup.sh`](../phase2-review-sql/scripts/pg17-backup.sh) and scratch-verified via [`pg17-restore-verify.ps1`](../phase2-review-sql/scripts/pg17-restore-verify.ps1) / [`pg17-restore-verify.sh`](../phase2-review-sql/scripts/pg17-restore-verify.sh) (see [`BACKUP_AND_DATA_PROTECTION.md`](./BACKUP_AND_DATA_PROTECTION.md)).
- **Exact Command:** `bash docs/phase2-review-sql/scripts/pg17-backup.sh --env-file .env.staging --backup-type full --schemas public` followed by `bash docs/phase2-review-sql/scripts/pg17-restore-verify.sh --backup-file .phoenix-backups/<archive>.dump --confirm-scratch-restore --drop-scratch-after` (requires PostgreSQL 17 client tools).
- **Expected Output:** Non-zero SHA-256 hash, `.manifest.json` TOC (`phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`, `consent_records`), and `.restore-verify.json` `ok: true`.
- **Pass/Fail Criteria:** PASS iff checksum recorded AND test restore verified on isolated scratch target.
- **Evidence to Retain:** Recorded SHA-256 checksum and test restore verification log.
- **Abort Condition:** Missing dump, unreadable archive, or unverified restore.
- **Recovery Action:** Re-capture clean dump before running any SQL.

### Stage 3 — Verify PostgreSQL Version
- **Preconditions:** Stage 1 & 2 passed.
- **Exact Command:** `psql "$PG_STAGING_URL" -v ON_ERROR_STOP=1 -At -c "SELECT version();"`
- **Expected Output:** `PostgreSQL 17.12` (or newer 17.x patch).
- **Pass/Fail Criteria:** Major version `17` confirmed (supports column-specific `ON DELETE SET NULL (<col>)` used in M2).
- **Evidence to Retain:** Output string from `SELECT version();`.
- **Abort Condition:** PostgreSQL version `< 17`.
- **Recovery Action:** Re-provision staging project on PostgreSQL 17.12+.

### Stage 4 — Verify Extension and Role Prerequisites
- **Preconditions:** Stage 3 passed.
- **Exact Command:**
  ```sql
  SELECT extname, extversion FROM pg_extension WHERE extname IN ('pgcrypto', 'uuid-ossp');
  SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY 1;
  ```
- **Expected Output:** `pgcrypto` installed; `anon`, `authenticated`, `service_role` exist.
- **Pass/Fail Criteria:** Required extension and all 3 Supabase API roles present.
- **Evidence to Retain:** Query result table.
- **Abort Condition:** `pgcrypto` or Supabase roles missing.
- **Recovery Action:** Enable `pgcrypto` on staging (`CREATE EXTENSION IF NOT EXISTS pgcrypto;`) cleanly before M1.

### Stage 5 — Capture Baseline Schema and Record Counts
- **Preconditions:** Synthetic/anonymized v1 baseline data present in `phoenix_state`.
- **Exact SQL:**
  ```sql
  SELECT id, revision, encode(pg_catalog.sha256(convert_to(payload::text, 'UTF8')), 'hex') AS payload_sha256 FROM public.phoenix_state;
  SELECT count(*) AS audit_count FROM public.audit_logs;
  SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1;
  ```
- **Expected Output:** Baseline revision (`>= 1`), deterministic `payload_sha256`, baseline `27` public tables, 0 rows in the 9 colliding v1 stub tables.
- **Pass/Fail Criteria:** Baseline row counts and checksum recorded cleanly.
- **Evidence to Retain:** Pre-M1 manifest JSON/text.
- **Abort Condition:** Any unexpected existing rows in the 9 colliding v1 stub tables (`teacher_profiles`, `parent_profiles`, etc.) without prior triage.
- **Recovery Action:** Investigate non-empty stub tables before M2 moves them to `phoenix_v1_archive`.

### Stage 6 — Run M1 (`20261226000000_m1_archive_and_preflight.sql`)
- **Preconditions:** Stages 1–5 passed; exact file checksum verified against `docs/phase2-review-sql/migrations/20261226000000_m1_archive_and_preflight.sql`.
- **Exact Command:** `psql "$PG_STAGING_URL" -v ON_ERROR_STOP=1 -f docs/phase2-review-sql/migrations/20261226000000_m1_archive_and_preflight.sql`
- **Expected Output:** Transaction `BEGIN` -> `COMMIT` cleanly with zero errors.
- **Pass/Fail Criteria:** Exit `0`; zero `RAISE EXCEPTION` parity errors.
- **Evidence to Retain:** Full `psql` stdout/stderr log.
- **Abort Condition:** Non-zero exit or preflight parity failure.
- **Recovery Action:** Automatic single-transaction rollback on error; inspect `phoenix_state` vs stub table state.

### Stage 7 — Validate M1
- **Exact SQL:**
  ```sql
  SELECT snapshot_tag, source_revision, payload_sha256 FROM public.phoenix_state_archive;
  SELECT count(*) FROM public.audit_logs_v1_backup;
  ```
- **Expected Output:** Exact revision and `payload_sha256` match Stage 5; `audit_logs_v1_backup` row count equals `audit_logs`.
- **Pass/Fail Criteria:** Exact 1:1 parity across both archive tables.
- **Evidence to Retain:** Validation query output.
- **Abort Condition:** Hash or count mismatch.
- **Recovery Action:** Do not proceed to M2; restore/re-check M1 preflight.

### Stage 8 — Run M2 (`20261226010000_m2_uuid_schema.sql`)
- **Preconditions:** Stage 7 passed.
- **Exact Command:** `psql "$PG_STAGING_URL" -v ON_ERROR_STOP=1 -f docs/phase2-review-sql/migrations/20261226010000_m2_uuid_schema.sql`
- **Expected Output:** Clean `COMMIT` moving 9 empty v1 stub tables into `phoenix_v1_archive`, evolving 3 v1 tables, creating 49 UUID tables with RLS enabled & forced.
- **Pass/Fail Criteria:** Exit `0`.
- **Evidence to Retain:** Execution log.
- **Abort Condition:** Any DDL/FK/constraint error.
- **Recovery Action:** Single transaction rolls back automatically; inspect dependent constraints via `pg_constraint`.

### Stage 9 — Validate M2
- **Exact SQL:**
  ```sql
  SELECT count(*) FROM information_schema.tables WHERE table_schema = 'phoenix_v1_archive';
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
  ```
- **Expected Output:** `9` archived tables in `phoenix_v1_archive`; `0` public tables lacking `relrowsecurity` or `relforcerowsecurity`.
- **Pass/Fail Criteria:** Every public table has RLS enabled and forced; M2 table count matches inventory.
- **Evidence to Retain:** Validation query output.
- **Abort Condition:** Any public table missing `FORCE ROW LEVEL SECURITY` or `< 9` archived tables.
- **Recovery Action:** Halt immediately; restore pre-M1 backup if half-applied (should be atomic).

### Stage 10 — Run M3 (`20261226020000_m3_grants_triggers_indexes_rls.sql`)
- **Preconditions:** Stage 9 passed.
- **Exact Command:** `psql "$PG_STAGING_URL" -v ON_ERROR_STOP=1 -f docs/phase2-review-sql/migrations/20261226020000_m3_grants_triggers_indexes_rls.sql`
- **Expected Output:** Clean `COMMIT` creating `phoenix_rls_*` helpers, column grants, triggers, indexes, and RLS policies.
- **Pass/Fail Criteria:** Exit `0`.
- **Evidence to Retain:** Execution log.
- **Abort Condition:** Any privilege, trigger, index, or policy creation error.
- **Recovery Action:** Atomic rollback on error; verify existing policy names / dependencies.

### Stage 11 — Validate RLS and Grants
- **Exact SQL:**
  ```sql
  SELECT table_name, column_name, privilege_type
  FROM information_schema.column_privileges
  WHERE grantee IN ('anon', 'authenticated')
    AND table_schema = 'public'
    AND table_name IN ('accounts', 'students', 'account_credentials')
  ORDER BY 1, 2;
  SELECT proname, prosecdef, proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND prosecdef = true ORDER BY 1;
  ```
- **Expected Output:** Zero `SELECT`/`UPDATE` on protected columns (`primary_role`, `auth_user_id`, `institution_id`, `is_active`, `dob_verified`, `date_of_birth`, `consent_recruiter_discovery`, `is_adult_eligible`) and zero grants on `account_credentials`; `prosecdef = true` functions are strictly `phoenix_rls_*` helpers with `search_path=''` and `row_security=off`.
- **Pass/Fail Criteria:** Exact match to least-privilege security matrix.
- **Evidence to Retain:** Privilege and `pg_proc` audit output.
- **Abort Condition:** Any unexpected column grant, `PUBLIC` execute privilege, or unpinned `search_path`.
- **Recovery Action:** Abort before M4/backfill; tighten grant/function DDL cleanly.

### Stage 12 — Run M4 (`20261226030000_m4_atomic_rpcs_and_outbox.sql`)
- **Preconditions:** Stage 11 passed.
- **Exact Command:** `psql "$PG_STAGING_URL" -v ON_ERROR_STOP=1 -f docs/phase2-review-sql/migrations/20261226030000_m4_atomic_rpcs_and_outbox.sql`
- **Expected Output:** Clean `COMMIT` creating atomic RPCs and `recruiter_application_views` / `recruiter_interview_views`.
- **Pass/Fail Criteria:** Exit `0`.
- **Evidence to Retain:** Execution log.
- **Abort Condition:** Compilation error or unexpected grant error.
- **Recovery Action:** Automatic rollback; fix SQL before continuing.

### Stage 13 — Validate RPCs, Outbox & Constraints
- **Exact SQL:**
  ```sql
  SELECT public.reconcile_outbox_state();
  SELECT routine_name FROM information_schema.routine_privileges
  WHERE routine_schema = 'public' AND grantee IN ('PUBLIC', 'anon') AND routine_name LIKE '%atomic%';
  ```
- **Expected Output:** `reconcile_outbox_state()` returns clean zero-error counts; `0` atomic RPCs executable by `PUBLIC` or `anon`.
- **Pass/Fail Criteria:** All `service_role`-only RPCs revoked from `PUBLIC`/`anon`/`authenticated`.
- **Evidence to Retain:** RPC ACL verification log.
- **Abort Condition:** Any `PUBLIC`/`anon`/`authenticated` privilege on write/admin RPCs.
- **Recovery Action:** Halt; restore clean `REVOKE ALL` on RPC.

### Stage 14 — Run Relational Backfill in Dry-Run Mode
- **Preconditions:** Stages 1–13 passed; `PHOENIX_ENV=staging`, `PHOENIX_STAGING_PROJECT_REF=<STAGING_PROJECT_REF>` set; **do NOT pass `--apply`**.
- **Exact Command:** `npx tsx docs/phase2-review-sql/scripts/backfill-phase2-relational.ts --dry-run` (or `./node_modules/.bin/sucrase-node docs/phase2-review-sql/scripts/backfill-phase2-relational.ts --dry-run`)
- **Expected Output:** JSON summary with `mode: "dry-run"`, `sourceRevision`, `payloadSha256`, `entityCounts` (`source` counts for all 40 migrated/evolved tables), `profileOnlyRecordsWithoutAccount`, `accountsRequiringPasswordReset`, and `anomalies`. Zero writes executed against staging tables.
- **Pass/Fail Criteria:** Exit `0`, zero blocking `severity: "error"` anomalies, zero DB mutations.
- **Evidence to Retain:** Redacted JSON dry-run output file.
- **Abort Condition:** Any `severity: "error"` anomaly (missing job/student FK, corrupted account reference) or environment guard rejection.
- **Recovery Action:** Fix source staging anomaly in synthetic fixture or mapping logic before requesting apply approval.

### Stage 15 — Review All Mappings & Rejected Records
- **Preconditions:** Stage 14 output captured.
- **Action:** Inspect `anomalies`, `profileOnlyRecordsWithoutAccount`, and `accountsRequiringPasswordReset` in Stage 14 JSON output. Verify cross-institution seed `teacher_assignments` warnings are understood and zero real records lose integrity.
- **Pass/Fail Criteria:** Zero unexplained errors; all warnings explicitly documented.
- **Evidence to Retain:** Signed anomaly triage note.
- **Abort Condition:** Unexplained anomaly or unexpected account count mismatch.
- **Recovery Action:** Resolve anomaly cleanly and re-run Stage 14.

### Stage 16 — Explicit Human Approval Gate Before Any Apply Operation
- **Preconditions:** Stages 1–15 passed and documented in [`STAGING_GO_NO_GO_CHECKLIST.md`](./STAGING_GO_NO_GO_CHECKLIST.md).
- **Action:** Release owner explicitly approves staging apply (`PHOENIX_CONFIRM_STAGING_MUTATION=I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY`).
- **Pass/Fail Criteria:** Explicit recorded sign-off before proceeding to Stage 17.
- **Evidence to Retain:** Approval timestamp & operator identity.
- **Abort Condition:** Missing human approval -> **STOP AT STAGE 16**.

### Stage 17 — Run Controlled Backfill (`--apply`)
- **Preconditions:** Stage 16 approval granted; export `PHOENIX_CONFIRM_STAGING_MUTATION=I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY`.
- **Exact Command:** `npx tsx docs/phase2-review-sql/scripts/backfill-phase2-relational.ts --apply --confirm-staging`
- **Expected Output:** `migration_runs.status = 'completed'`, all 40 migrated/evolved tables report `matched: true`.
- **Pass/Fail Criteria:** Exit `0`, zero entity count mismatches. If interrupted mid-run, inspect `migration_runs` and resume safely with `--apply --resume --confirm-staging`.
- **Evidence to Retain:** Redacted backfill summary JSON & `migration_runs` row.
- **Abort Condition:** `Source revision conflict`, entity parity mismatch, or mid-run constraint error.
- **Recovery Action:** Check `migration_runs.status`; if `phoenix_state` mutated concurrently, stabilize writers, wipe incomplete synthetic staging run (or resume if source unchanged), and re-run cleanly.

### Stage 18 — Validate Record Counts, Foreign Keys & Tenant Isolation
- **Preconditions:** Stage 17 passed.
- **Exact Checks:**
  - Verify `migration_runs` parity matches all 40 tables and the 5 `intentionally_empty_v1` tables hold `0` rows.
  - Test authenticated PostgREST JWT queries for all 6 staging test personas (Student, Teacher, Parent with 2-institution children, Counsellor, Inst Admin A vs B, Recruiter Company A vs B) confirming cross-institution block and `account_credentials` `42501` denial.
- **Pass/Fail Criteria:** Zero cross-tenant leakage; 100% count match.
- **Evidence to Retain:** Redacted HTTP status & count verification matrix.
- **Abort Condition:** Any role sees unauthorized row or `42501` fails.
- **Recovery Action:** Fail rehearsal (`A. NOT READY`); revert staging / fix RLS & retest.

### Stage 19 — Test Consent Withdrawal & Recruiter Redaction
- **Preconditions:** Synthetic adult graduate fixture with `dob_verified = true` applied to a synthetic job on staging.
- **Exact Checks:**
  - Invoke `withdraw_recruiter_consent_atomic(...)`; verify candidate disappears from `public_candidate_profiles` (`is_discoverable = false`), `recruiter_application_views` returns `status = 'Consent Withdrawn'`, `submitted_month = NULL`, `visible_candidate_id = NULL`, and shortlisting / `update_interview` triggers block (`42501`).
- **Pass/Fail Criteria:** Instant redaction & mutation block verified.
- **Evidence to Retain:** Redacted SQL query output before/after withdrawal.
- **Abort Condition:** Any identifying field or `submitted_month` leaks after withdrawal.
- **Recovery Action:** Fail rehearsal (`A. NOT READY`).

### Stage 20 — Test Outbox Recovery & Reverse Projection (Measure RPO & RTO)
- **Preconditions:** Synthetic mutation performed on staging after Stage 17; record start clock for RTO measurement.
- **Exact Commands:**
  - Outbox worker test: `npx tsx docs/phase2-review-sql/scripts/drain-outbox-worker.ts --confirm-staging`
  - Reverse export dry-run parity: `npx tsx docs/phase2-review-sql/scripts/export-relational-to-phoenix-state.ts`
  - Reverse export atomic commit (with `PHOENIX_EXPECTED_REVISION=<rev>`, `PHOENIX_OPERATOR_ACCOUNT_ID=<plat_admin_uuid>`, `PHOENIX_ROLLBACK_REASON="Staging rollback rehearsal"`):  
    `npx tsx docs/phase2-review-sql/scripts/export-relational-to-phoenix-state.ts --commit --confirm-staging`
- **Expected Output:** Outbox `reconcile_outbox_state()` healthy (`causal_version_gap_count = 0`); reverse export `parityCounts` 100% `matched: true`; `guardian_links_rollback_archive` preserves any multi-institution links; atomic conflict (`wrong expectedRevision`) raises `40001` cleanly.
- **Pass/Fail Criteria:** Zero data loss across rollback + measured wall-clock RPO/RTO recorded.
- **Evidence to Retain:** Outbox drain JSON, reverse-projection parity JSON, and **Measured Staging RPO / RTO** timings.
- **Abort Condition:** Parity mismatch, outbox corruption, or rollback commit failure.
- **Recovery Action:** Restore pre-M1 dump (Stage 2) onto staging and diagnose defect.

### Stage 21 — Run Supabase Security & Performance Advisors
- **Preconditions:** Stages 1–20 complete.
- **Action:** Run Supabase Advisors (`Security` and `Performance`) against staging via Supabase Dashboard or MCP tool targeting `<STAGING_PROJECT_REF>` only.
- **Expected Output:** `0` unresolved security advisor errors/warnings (RLS enabled on all tables, no unpinned `search_path`, no exposed views/secrets).
- **Pass/Fail Criteria:** Zero security advisor findings; performance findings triaged cleanly.
- **Evidence to Retain:** Exported Advisor summary.
- **Abort Condition:** Unexplained RLS/security exposure advisor finding.
- **Recovery Action:** Remediate M3/M4 SQL and re-test before sign-off.

### Stage 22 — Record Results & Evidence
- **Action:** Populate [`STAGING_GO_NO_GO_CHECKLIST.md`](./STAGING_GO_NO_GO_CHECKLIST.md) with actual measured counts, staging RPO/RTO, Advisor results, and CI/staging logs; await explicit human sign-off (`C`).
