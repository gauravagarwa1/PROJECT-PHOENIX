# Project Phoenix — PostgreSQL 17 Backup, Restore Verification & Data Protection Guide

**Branch:** `phoenix-improvement`  
**Production Reference (Strictly Off-Limits):** `fiqfszrqwyjngkolcdoy`

---

## 1. Honest Verification Baseline

- Live backups of production (`fiqfszrqwyjngkolcdoy`) or live staging (`efuunjsqzjmkhpvtjjhh`) have **not** been executed here (strictly outside authorization for tooling implementation).
- PostgreSQL client tooling installed on the Windows authoring workstation currently reports **`PostgreSQL 19.0`** (`C:\Program Files\PostgreSQL\19\bin`). Because staging and CI run **PostgreSQL `17.12`**, both backup and restore-verification tools **fail closed** unless **PostgreSQL `17.x`** `pg_dump`, `pg_restore`, and `psql` binaries are present (or specified via `--pg-bin-dir` / `PHOENIX_PG17_BIN_DIR`).
- Automated unit verification runs offline against synthetic fixtures and mocks, while end-to-end PostgreSQL `17.12` backup (`full` + `schema-only`) and scratch-restore verification are wired into [`docs/phase2-review-sql/postgres-integration/run-pg17-tests.sh`](../phase2-review-sql/postgres-integration/run-pg17-tests.sh) (CI on `ubuntu-latest` with `postgres:17.12-alpine` + `postgresql-client-17`).
- No production personal data may ever be loaded into staging or scratch databases without verified anonymization (Section 10).

---

## 2. Architecture & Tooling Overview

| Component | Path | Responsibility |
|---|---|---|
| **Core Library** | [`docs/phase2-review-sql/scripts/pg17-backup-lib.ts`](../phase2-review-sql/scripts/pg17-backup-lib.ts) | Client/server PG `17.x` validation, target identity guards (`staging-env-guard.ts`), secret scrubbing, `PGPASSWORD`-isolated execution, `pg_restore --list` TOC check, SHA-256 verification, manifest generation, scratch restore verification report |
| **Backup CLI + Wrappers** | [`pg17-backup.ts`](../phase2-review-sql/scripts/pg17-backup.ts), [`pg17-backup.ps1`](../phase2-review-sql/scripts/pg17-backup.ps1), [`pg17-backup.sh`](../phase2-review-sql/scripts/pg17-backup.sh) | Compressed custom-format dumps (`--format=custom --compress=6 --no-owner --no-privileges`), `full` and `schema-only` modes, `.dump.sha256`, `.manifest.json` |
| **Restore Verifier + Wrappers** | [`pg17-restore-verify.ts`](../phase2-review-sql/scripts/pg17-restore-verify.ts), [`pg17-restore-verify.ps1`](../phase2-review-sql/scripts/pg17-restore-verify.ps1), [`pg17-restore-verify.sh`](../phase2-review-sql/scripts/pg17-restore-verify.sh) | Separate fail-closed restore-verification tool writing strictly to disposable local PG `17.x` scratch databases and producing `.restore-verify.json` |

Every dump generates three co-located artifacts inside `.phoenix-backups/` (git-ignored):
1. `phoenix-<projectIdentifier>-<backupType>-<utcTimestamp>.dump` (compressed PostgreSQL custom archive)
2. `...dump.sha256` (standard `<sha256>  <filename>` checksum file)
3. `...dump.manifest.json` (non-secret metadata: UTC timestamp, PG 17 client & server versions, `backupType`, byte size, SHA-256 checksum, `projectIdentifier`, `pg_restore --list` TOC entry count, `schemaTables`, `selectedTableRowCounts`, and non-secret `phoenix_state` revision & payload SHA-256 digest)

---

## 3. Required Environment Variables

### Backup Source Variables (Staging Mode — Default)

| Variable | Required | Purpose & Safety Rules |
|---|---|---|
| `PHOENIX_ENV` | **Yes** | Must equal `staging` |
| `PHOENIX_STAGING_PROJECT_REF` | **Yes** | Allowlisted staging project ref (e.g. `efuunjsqzjmkhpvtjjhh`). Must never contain `fiqfszrqwyjngkolcdoy` or placeholders. |
| `STAGING_BACKUP_DATABASE_URL` or `PG_STAGING_URL` | **Yes** | Staging PostgreSQL URI (`postgresql://...`). Must target `db.<ref>.supabase.co` or `*.pooler.supabase.com` with username ending in `.<ref>` and SSL mode `require`, `verify-ca`, or `verify-full`. **Session pooler port `5432` or direct DB port `5432` is required for `pg_dump`.** |
| `PHOENIX_PG17_BIN_DIR` | Optional | Directory containing PostgreSQL `17.x` `pg_dump`, `pg_restore`, and `psql` binaries (required when system `PATH` points to PG 16/18/19). |
| `PHOENIX_BACKUP_DIR` / `--output-dir` | Optional | Destination folder for dumps/manifests (defaults to `.phoenix-backups/`). |

### Disposable Source Override (Local/CI Synthetic Tests ONLY)

| Variable | Required | Purpose & Safety Rules |
|---|---|---|
| `PHOENIX_PG_DISPOSABLE_SOURCE_URL` or `PHOENIX_PG_TEST_URL` | Only with `--disposable-test --allow-disposable` | Must target an isolated local/container host (`127.0.0.1`, `localhost`, `::1`, `postgres`, `postgres17`, `host.docker.internal`). Refuses any Supabase/remote host. |

### Scratch Restore Verification Variables

| Variable | Required | Purpose & Safety Rules |
|---|---|---|
| `PHOENIX_PG_SCRATCH_URL` | **Yes** | Dedicated local disposable PG `17.x` URI (`127.0.0.1`, `localhost`, `postgres17`, etc.) with a safe scratch database name such as `phoenix_restore_scratch` (never `postgres`, `template0`, `template1`, `production`, `staging`, or any Supabase/remote ref). |
| `PHOENIX_CONFIRM_SCRATCH_RESTORE` | **Yes** | Must equal `I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY` **AND** CLI flag `--confirm-scratch-restore` must be passed. |

---

## 4. Windows Backup Instructions (PowerShell)

1. **Install PostgreSQL 17.x side-by-side** (if system `PATH` currently resolves to PostgreSQL 19.0 or another major version):
   ```powershell
   winget install PostgreSQL.PostgreSQL.17
   & "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" --version
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --version
   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" --version
   ```
   Confirm all three report `PostgreSQL 17.x`.
2. **Set approved staging backup URI** in your local git-ignored `.env.staging` (or current PowerShell session only — never `.env.local` and never commit it):
   ```powershell
   $env:PHOENIX_PG17_BIN_DIR = "C:\Program Files\PostgreSQL\17\bin"
   ```
3. **Create a compressed full backup** (after explicit staging approval):
   ```powershell
   .\docs\phase2-review-sql\scripts\pg17-backup.ps1 `
     -EnvFile ".env.staging" `
     -BackupType "full" `
     -Schemas "public" `
     -OutputDir ".phoenix-backups"
   ```
4. **Create a compressed schema-only backup** (also captures `phoenix_v1_archive` if Phase 2 M2 is applied):
   ```powershell
   .\docs\phase2-review-sql\scripts\pg17-backup.ps1 `
     -EnvFile ".env.staging" `
     -BackupType "schema-only" `
     -Schemas "public,phoenix_v1_archive" `
     -OutputDir ".phoenix-backups"
   ```

---

## 5. Linux Backup Instructions (Bash)

1. **Install PostgreSQL 17 client tools (`17.x`):**
   ```bash
   sudo apt-get update && sudo apt-get install -y postgresql-client-17
   pg_dump --version && pg_restore --version && psql --version
   ```
2. **Create a compressed full backup** (after explicit staging approval):
   ```bash
   bash docs/phase2-review-sql/scripts/pg17-backup.sh \
     --env-file .env.staging \
     --backup-type full \
     --schemas public \
     --output-dir .phoenix-backups
   ```
3. **Create a compressed schema-only backup:**
   ```bash
   bash docs/phase2-review-sql/scripts/pg17-backup.sh \
     --env-file .env.staging \
     --backup-type schema-only \
     --schemas public,phoenix_v1_archive \
     --output-dir .phoenix-backups
   ```

---

## 6. Restore Verification Instructions (Disposable Scratch DB Only)

A backup does **not** count as valid until SHA-256 verification, `pg_restore --list`, and scratch restoration parity checks all pass:

1. Start an isolated local/disposable PostgreSQL `17.x` server (e.g., `postgres:17.12-alpine` container or local PG 17 instance). Never point `PHOENIX_PG_SCRATCH_URL` at staging or production.
2. **Linux / macOS:**
   ```bash
   export PHOENIX_PG_SCRATCH_URL="postgresql://postgres:<LOCAL_SCRATCH_PW>@127.0.0.1:55432/phoenix_restore_scratch"
   export PHOENIX_CONFIRM_SCRATCH_RESTORE="I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY"

   bash docs/phase2-review-sql/scripts/pg17-restore-verify.sh \
     --backup-file .phoenix-backups/<archive>.dump \
     --confirm-scratch-restore \
     --drop-scratch-after
   ```
3. **Windows PowerShell:**
   ```powershell
   $env:PHOENIX_PG_SCRATCH_URL = "postgresql://postgres:<LOCAL_SCRATCH_PW>@127.0.0.1:55432/phoenix_restore_scratch"
   $env:PHOENIX_CONFIRM_SCRATCH_RESTORE = "I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY"
   $env:PHOENIX_PG17_BIN_DIR = "C:\Program Files\PostgreSQL\17\bin"

   .\docs\phase2-review-sql\scripts\pg17-restore-verify.ps1 `
     -BackupFile ".phoenix-backups\<archive>.dump" `
     -ConfirmScratchRestore `
     -DropScratchAfter
   ```
4. **What the verifier checks automatically:**
   - Rejects any remote/Supabase/production target (`fiqfszrqwyjngkolcdoy`), staging ref, or protected DB name (`postgres`, `template0`, `template1`, `staging`, `production`).
   - Validates `.manifest.json` structure and computes live archive SHA-256 against **both** `.manifest.json` and `.dump.sha256` before touching any database.
   - Runs `pg_restore --list` to verify archive TOC readability.
   - Recreates the scratch database (`DROP DATABASE IF EXISTS ... WITH (FORCE)` + `CREATE DATABASE ...`), loads Supabase role/auth compatibility (`00_roles_auth_only_shim.sql`), and runs `pg_restore --exit-on-error --no-owner --no-privileges`.
   - Verifies schema table presence (`missingTables = []`), table row count parity (`restored === expected` for `full`; `0` rows per table for `schema-only`), `0` invalid indexes (`pg_index`), `0` unvalidated constraints (`pg_constraint`), and exact `phoenix_state.revision` & `payload` SHA-256 match (for `full` backups containing `phoenix_state`).
   - Emits a secret-free `.restore-verify.json` report.

---

## 7. Recovery Procedure & Unmeasured RPO / RTO Policy

- **Never overwrite live staging or production automatically.** `pg17-restore-verify` is strictly isolated to local/disposable scratch databases.
- **Controlled Staging Recovery (manual, approval-gated):**
  1. Confirm staging application writes are halted (maintenance window) and identify the verified pre-incident `.dump`, `.dump.sha256`, `.manifest.json`, and `.restore-verify.json` report.
  2. Re-verify `sha256sum -c <archive>.dump.sha256` and `pg_restore --list <archive>.dump` on the operator bastion (`pg_restore --version` = `17.x`).
  3. On an approved, explicitly verified staging maintenance connection, clean the affected staging schema / recreate target objects per approved change ticket, restore via `pg_restore --exit-on-error --no-owner --no-privileges --schema=public`, and re-verify row counts + `phoenix_state` SHA-256 digest + `SELECT version();` + Supabase Security Advisors.
- **RPO / RTO Honesty Baseline:** Actual Recovery Point Objective (**RPO**) and Recovery Time Objective (**RTO**) remain **NOT YET MEASURED** until Stage 20 of [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md) executes live against `efuunjsqzjmkhpvtjjhh`. (Note: Supabase Free tier does not provide managed PITR, making pre-change PG `17.x` `pg_dump` + scratch verification mandatory.)

---

## 8. Backup Retention Recommendations

| Environment / Artifact | Retention | Storage Controls |
|---|---|---|
| **Pre-Phase-1 / Pre-M1..M4 Staging Dumps** | Delete cleanly **within 30 days** after staging rehearsal completion/cleanup | Encrypted at rest (`AES-256`/KMS) on bastion or private artifact store; **never** commit `.phoenix-backups/`, `.dump`, `.sha256`, `.manifest.json`, or `.restore-verify.json` to Git |
| **Schema-Only Baseline Archives** | Retain across active release cycle | May be retained longer as non-PII DDL reference inside encrypted release artifacts |
| **Restore Verification Reports (`.restore-verify.json`)** | Retain alongside deployment audit records (`14–30` days) | Verify zero secrets/URIs via `redactSensitiveForLog` before attaching to release tickets |

---

## 9. Security Precautions

- **Zero hardcoded credentials:** Connections come only from approved runtime/env-file variables (`STAGING_BACKUP_DATABASE_URL`, `PG_STAGING_URL`, `PHOENIX_PG_SCRATCH_URL`).
- **No passwords in process `argv` or logs:** Tools strip URIs into `--host`, `--port`, `--username`, `--dbname` and pass `PGPASSWORD`/`PGSSLMODE` solely inside child process `env`. All stdout, stderr, manifests, and reports pass through strict secret scrubbing and assertion checks (`assertObjectContainsNoSecrets`).
- **Fail-closed identity:** Missing `PHOENIX_ENV=staging`, missing `PHOENIX_STAGING_PROJECT_REF`, placeholder refs, unknown hostnames not matching `PHOENIX_STAGING_PROJECT_REF`, weak `sslmode`, or any production ref (`fiqfszrqwyjngkolcdoy`) fail immediately before invoking `pg_dump` or `pg_restore`.
- **Git hygiene:** `.gitignore` ignores `.phoenix-backups/`, `backups/`, `*.dump`, `*.pgdump`, `*.backup`, `*.dump.sha256`, `*.manifest.json`, and `*.restore-verify.json`, alongside `.env*`.
- **Zero real PII:** Scratch testing must use synthetic data only (Section 10).

---

## 10. Synthetic & Anonymization Specification (Zero Real PII in Staging)

| Entity / Category | Anonymization & Referential Integrity Rules | Preserved Fields | Destroyed / Regenerated Fields |
|---|---|---|---|
| **Accounts & Profiles** | Map every account `id` / UUID deterministically inside a one-way salted staging map; assign synthetic emails `staging.<role>.<n>@staging.phoenix.invalid`; assign fresh synthetic scrypt password hashes; keep `sessionGeneration = 0`. | `id`, `role`, `is_active`, `is_demo`, `institution` FK | Real `name` -> `User <Role> <N>`, real `email`, real `passwordHash`, real `title`, `auth_user_id`. |
| **Institutions & Companies** | Rename real schools/universities/employers to `Staging Academy A`, `Staging Institute B`, `Staging Partner Co <N>`. | Distinct IDs / groupings, `type`, `verified_partner` | Real institution/company legal names, real locations. |
| **Student Records** | Replace `name`, `email`, `rollNumber`, `section`, `bio`, `location`. Preserve `stageId`, `skills`, `interests`, `teacherIds` linkage, and historical test state (`dob_verified = false`). | `id`, `stageId`, FK links, aggregate progress % | Real student names, emails, roll numbers, DOBs, home locations. |
| **Guardian Relationships & Invites** | Keep multi-institution parent->child FK edges across synthetic fixtures; regenerate all invite codes (`PHX-GDN-...`) and SHA-256 `codeHash` values. | Multi-institution link cardinality (`guardian_links`, `guardian_invites`) | Real parent names/phones/emails, production invite hashes. |
| **Teacher Assignments & Submissions** | Preserve `(institution_id, teacher_id, student_id)` and `(assignment_id, submission_id, evaluation_id)` FKs; sanitize URLs to `https://example.invalid/...`. | Foreign-key integrity, rubric scores, statuses | Real deliverable URLs, personal reflections. |
| **Recruiter Profiles, Jobs, Applications & Interviews** | Use synthetic companies (`Staging Corp Alpha`/`Beta`), sanitize `cover_note`, `meeting_url` (`https://meet.example.invalid/<id>`), interviewer names, and notes. | `company_id` isolation, statuses, FKs | Personal cover letters, real meeting URLs, notes. |
| **Counsellor Notes & Audit/Reset Logs** | Replace 100% of counselling text with `"Synthetic staging guidance note #<id>"`; purge real reset tokens and active `jti` sessions; strip actor emails / IP hashes. | Table shape, action ordering | Confidential notes, tokens, real PII. |

---

## 11. Troubleshooting

| Error Code / Symptom | Cause | Resolution |
|---|---|---|
| `PG17_VERSION_MISMATCH` (`major version 19 detected`) | `PATH` resolves to PG 19 (or PG 16) instead of PG 17 | Install PostgreSQL `17.x` side-by-side (`C:\Program Files\PostgreSQL\17\bin` on Windows or `postgresql-client-17` on Linux) and pass `--pg-bin-dir` / `PHOENIX_PG17_BIN_DIR` |
| `PG17_BINARY_MISSING` | `pg_dump`, `pg_restore`, or `psql` not found | Install PostgreSQL 17 client tools and verify `pg_dump --version`, `pg_restore --version`, and `psql --version` |
| `PRODUCTION_TARGET_BLOCKED` | Target URI, `PHOENIX_STAGING_PROJECT_REF`, or manifest references `fiqfszrqwyjngkolcdoy` | Remove production ref immediately; verify `.env.staging` only references `efuunjsqzjmkhpvtjjhh` |
| `INVALID_TARGET_CONFIG` (identity mismatch) | Backup URI host/username doesn't match `PHOENIX_STAGING_PROJECT_REF` or lacks SSL | Ensure Supabase host is `db.<ref>.supabase.co` or pooler user ends with `.<ref>` with `sslmode=require` (port `5432`) |
| `SCRATCH_TARGET_UNSAFE` / `CONFIRMATION_REQUIRED` | Scratch URI points to Supabase/remote host, uses `postgres`/protected DB name, or lacks confirmation | Point `PHOENIX_PG_SCRATCH_URL` to a local PG 17 DB (e.g. `127.0.0.1:55432/phoenix_restore_scratch`), set `PHOENIX_CONFIRM_SCRATCH_RESTORE=I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY`, and pass `--confirm-scratch-restore` |
| `CHECKSUM_MISMATCH` / `ARCHIVE_INTEGRITY_FAILED` | `.dump` corrupted, truncated, or mismatched against `.manifest.json` / `.sha256` | Re-run backup; never force-restore an archive that fails SHA-256 or `pg_restore --list` |
| `pg_restore` fails on `auth.uid()` or `authenticated` role | Vanilla local PG 17 lacks Supabase compatibility roles/functions | Omit `--no-supabase-shim` (enabled by default in `pg17-restore-verify` to apply `00_roles_auth_only_shim.sql`) |
