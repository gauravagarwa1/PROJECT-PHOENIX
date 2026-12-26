# Project Phoenix — Phase 2 Controlled Staging Preparation Report

- **Branch:** `phoenix-improvement`
- **Verified Code/CI Baseline Commit Prior to Staging Docs/Guards:** `a24921334ced0da1189ac4a2808367e08f2668ab` (GitHub Actions PostgreSQL 17.12 CI Run [`51942547699`](https://github.com/gauravagarwa1/PROJECT-PHOENIX/actions/runs/51942547699))
- **Report Date:** `2026-12-26` (Asia/Calcutta)
- **Production Safety Status:** **Zero live Supabase mutations, zero M1–M4 promotions to `supabase/migrations/`, zero deployment, zero secret exposure.**

---

## 1. Files Inspected & Created / Updated

### Created Staging Preparation Suite (`docs/phase2-staging/` + Guard Module)
1. [`docs/phase2-review-sql/scripts/staging-env-guard.ts`](../phase2-review-sql/scripts/staging-env-guard.ts) — Fail-closed staging environment validation, production ref (`fiqfszrqwyjngkolcdoy`) blocking, credential separation check, disposable PG URL enforcement, and log/PII redaction helper.
2. [`docs/phase2-staging/STAGING_ENVIRONMENT_BLUEPRINT.md`](./STAGING_ENVIRONMENT_BLUEPRINT.md) — Staging isolation architecture, env var boundary audit, PG 17.12, Auth redirect, Storage bucket, network, monitoring, and cleanup plan.
3. [`docs/phase2-staging/BACKUP_AND_DATA_PROTECTION.md`](./BACKUP_AND_DATA_PROTECTION.md) — Backup layers, restore rehearsal mandate, unmeasured RPO/RTO baseline, and full 10-entity anonymization specification.
4. [`docs/phase2-staging/M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md) — 22-stage ordered staging procedure with preconditions, SQL/commands, pass/fail criteria, abort rules, and recovery actions.
5. [`docs/phase2-staging/BACKFILL_AND_ROLLBACK_VALIDATION.md`](./BACKFILL_AND_ROLLBACK_VALIDATION.md) — Line-level audit of backfill, outbox worker, and reverse projection behavior + failure boundaries.
6. [`docs/phase2-staging/STAGING_GO_NO_GO_CHECKLIST.md`](./STAGING_GO_NO_GO_CHECKLIST.md) — 13-gate approval checklist with explicit A/B/C gating criteria.
7. [`docs/phase2-staging/PHASE_2_STAGING_PREPARATION_REPORT.md`](./PHASE_2_STAGING_PREPARATION_REPORT.md) — This readiness summary.

### Hardened Scripts & Regression Tests
- [`docs/phase2-review-sql/scripts/backfill-phase2-relational.ts`](../phase2-review-sql/scripts/backfill-phase2-relational.ts) — CLI gated by `assertStagingMigrationEnv(..., { requiresWriteConfirmation: mode === 'apply' })` + redacted stdout summary.
- [`docs/phase2-review-sql/scripts/drain-outbox-worker.ts`](../phase2-review-sql/scripts/drain-outbox-worker.ts) — CLI gated by `assertStagingMigrationEnv(..., { requiresWriteConfirmation: true })` + redacted stdout metrics.
- [`docs/phase2-review-sql/scripts/export-relational-to-phoenix-state.ts`](../phase2-review-sql/scripts/export-relational-to-phoenix-state.ts) — CLI gated by `assertStagingMigrationEnv(..., { requiresWriteConfirmation: commit })`, `PHOENIX_EXPECTED_REVISION` support, and redacted stdout parity report.
- [`docs/phase2-review-sql/postgres-integration/run-pg17-tests.sh`](../phase2-review-sql/postgres-integration/run-pg17-tests.sh) & [`run-pg17-tests.ps1`](../phase2-review-sql/postgres-integration/run-pg17-tests.ps1) — Fail-closed rejection if `PHOENIX_PG_TEST_URL` references any Supabase/remote host.
- [`src/__tests__/phase2StagingSafety.test.ts`](../../src/__tests__/phase2StagingSafety.test.ts) — Automated tests covering production project rejection, missing staging confirmation, missing env vars, mismatched env identity, credential separation, dry-run non-mutation, backfill idempotency, rollback conflict handling, and sensitive data log redaction.

---

## 2. Environment Safety Audit Findings (Verified vs. Recommended)

- **[Verified]** `.env.local` exists locally and contains configured entries for `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PHOENIX_AUTH_SECRET`, `PHOENIX_ALLOW_EPHEMERAL_STORAGE`, `NEXT_PUBLIC_ENABLE_DEMO_AUTH`, and `VERCEL_OIDC_TOKEN` (no values printed or exposed).
- **[Verified Risk Resolved]** `.env.local` currently points `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_URL` at production Supabase ref **`fiqfszrqwyjngkolcdoy`**. Prior to this task, all 3 Phase 2 Node scripts read `SUPABASE_URL ?? NEXT_PUBLIC_SUPABASE_URL` without target validation, meaning running a script from a developer shell with `.env.local` loaded could target production. All scripts now **fail closed** unless `PHOENIX_ENV=staging` + explicit `PHOENIX_STAGING_PROJECT_REF` allowlist match + explicit write confirmation (when mutating) AND explicitly **block `fiqfszrqwyjngkolcdoy`**.
- **[Verified CLI Inventory]** `supabase` CLI, `vercel` CLI, `docker`, and `psql` are **not installed** on the authoring workstation (`node` `v26.13.1`, `npm`/`npx` `11.20.0`, `node_modules/.bin/sucrase-node`, `vitest`, `next`, `tsc`, `eslint` are present). The runbook accounts for this honestly without inventing unavailable CLI flags.

---

## 3. Verification Summary (Distinguishing Verified vs. Untested)

- **Executed & Verified Locally:**
  - `npx tsc --noEmit`
  - `npm run lint`
  - `npm test` (including new `phase2StagingSafety.test.ts` testing env guards, credential separation, dry-run non-mutation, idempotency, rollback `40001` conflict, and PII/secret redaction)
  - `npm run build`
- **Executed & Verified in Disposable PostgreSQL 17.12 CI (`.github/workflows/phase2-postgres17.yml`):**
  - Confirmed M1–M4 + `pg17_integration_suite.sql` + 2-session guardian invite race + 2-session rate-limit race execute cleanly on `postgres:17.12-alpine`.
- **Not Yet Tested / Pending Provisioned Staging Project:**
  - Actual live Supabase staging deployment, pre/post dump restore test, Stage 14–21 backfill/consent/rollback rehearsal against `<STAGING_PROJECT_REF>`, actual **Measured RPO / RTO**, and Supabase Advisors execution on staging.

---

## 4. Items Requiring Manual Action by User

1. **Provision isolated staging Supabase project (`project-phoenix-staging`, PG 17.12, `ap-south-1`)** or staging branch completely separate from `fiqfszrqwyjngkolcdoy`.
2. **Generate dedicated staging credentials** (new `PHOENIX_AUTH_SECRET`, staging `SUPABASE_SERVICE_ROLE_KEY`, staging `NEXT_PUBLIC_SUPABASE_ANON_KEY`, staging `PHOENIX_ADMIN_INVITE_CODE`) and configure them on a staging bastion / Vercel Preview (`phoenix-improvement` branch only).
3. **Seed strictly synthetic/anonymized data** matching the anonymization specification in [`BACKUP_AND_DATA_PROTECTION.md`](./BACKUP_AND_DATA_PROTECTION.md) — **never restore un-anonymized production user data into staging**.
4. **Take and verify restore of pre-migration staging backup** from a bastion with PostgreSQL 17 `pg_dump` / `psql`.
5. **Execute Stages 1–15** of [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md) (M1–M4 + backfill `--dry-run`) and record human approval (`Stage 16`) before running `--apply --confirm-staging`, consent redaction checks, outbox/rollback timing (`Measured RPO/RTO`), and Supabase Advisors.

---

## 5. Final Verdict

**B. READY FOR STAGING REHEARSAL**  
*(All preparation documentation, anonymization rules, 22-step runbook, fail-closed staging script guards, and automated safety tests are complete. Controlled execution awaits user provisioning of the isolated `<STAGING_PROJECT_REF>` project and human approval at Stage 16.)*
