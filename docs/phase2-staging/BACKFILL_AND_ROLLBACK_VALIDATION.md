# Project Phoenix — Backfill & Rollback Technical Validation

**Branch:** `phoenix-improvement`  
**Inspected Scripts:**
- [`docs/phase2-review-sql/scripts/backfill-phase2-relational.ts`](../phase2-review-sql/scripts/backfill-phase2-relational.ts)
- [`docs/phase2-review-sql/scripts/drain-outbox-worker.ts`](../phase2-review-sql/scripts/drain-outbox-worker.ts)
- [`docs/phase2-review-sql/scripts/export-relational-to-phoenix-state.ts`](../phase2-review-sql/scripts/export-relational-to-phoenix-state.ts)
- [`docs/phase2-review-sql/scripts/staging-env-guard.ts`](../phase2-review-sql/scripts/staging-env-guard.ts)
- [`docs/phase2-review-sql/migrations/20261226030000_m4_atomic_rpcs_and_outbox.sql`](../phase2-review-sql/migrations/20261226030000_m4_atomic_rpcs_and_outbox.sql)

> **RPO / RTO Honesty Statement:** Actual Recovery Point Objective (**RPO**) and Recovery Time Objective (**RTO**) values are **NOT YET MEASURED** and **MUST NOT BE CLAIMED** until Stage 20 of [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md) executes end-to-end against a provisioned Supabase staging instance.

---

## 1. Backfill Script Assessment (`backfill-phase2-relational.ts`)

| Dimension | Verified Code Behavior | Honest Risks & Boundaries |
|---|---|---|
| **Idempotency** | Uses deterministic UUIDv5-style `deterministicUuid(...)` keys (`inst:`, `company:`, `account:`, `student:`, etc.) and `ON CONFLICT` (`legacy_id`, `name`, `institution_id,label`, `account_id`, `jti`, `id`). Resumed runs read `existingCredByAccUuid` so valid existing `scrypt` password hashes/salts in `account_credentials` are **never overwritten** with fresh random salts. | If `account_credentials` was migrated by another mechanism with malformed hashes, reset flag `requires_password_reset = true` is set; accounts without usable hashes must complete password recovery rather than inheriting fake passwords. |
| **Transaction Boundaries & Crash Recovery** | Executes in 7 discrete checkpointed phases (`STEP_ORDER`), persisting checkpoints (`migration_runs.last_completed_step`, `source_revision`, `payload_sha256`, `entity_counts`) after every step parity check. | Because the PostgREST adapter (`createSupabaseBackfillAdapter`) issues per-table `upsert` calls across steps rather than wrapping all 40 tables in one giant PostgreSQL transaction, an interrupted apply relies on **idempotent checkpoint `--resume`** rather than single-transaction rollback. This requires source writes (`phoenix_state`) to remain quiescent during `--apply`. |
| **Source Mutation & Conflict Detection** | `assertNoSourceMutation()` re-reads `phoenix_state.revision` and `payloadSha256` before/after every step, recording `status: 'aborted_revision_conflict'` and throwing immediately on concurrent source mutation. | Assumes live runtime traffic during Stage A -> Stage B cutover uses Stage B read-only / maintenance window or reconciles delta outbox events afterward. |
| **Missing Accounts (Profile-Only Records)** | `profileOnlyRecordsWithoutAccount` explicitly records legacy seed/profile-only `students`, `teachers`, `parents`, and `counsellors` lacking rows in `accounts[]`; sets `account_id = NULL` and **never fabricates synthetic accounts or login credentials**. | Staging rehearsal must confirm downstream application screens handle `account_id = NULL` profile-only seed fixtures gracefully. |
| **Foreign Key & Tenant Consistency** | Resolves `institution_id` consistently; validates `teacher_assignments` cross-institution edges and skips cross-institution mismatches with explicit `anomalies` warnings rather than failing silently; validates `applications -> jobs` and `interviews -> (company_id, application_id, job_id, candidate_id)`. | Staging rehearsal against anonymized real-shaped data is required to catch any historical cross-institution edge anomalies in dry-run (`Stage 14`) before `--apply`. |
| **Consent & Age Eligibility** | Sets synthetic `(refYear - age)-01-01` placeholder DOBs with `dob_verified = false`, forcing `is_adult_eligible = false`, `consent_recruiter_discovery = false`, and `public_candidate_profiles.is_discoverable = false` on unverified historical records. | Matches Decision 1 strictly; any student expecting employer discovery post-cutover must undergo verified DOB onboarding first. |
| **Audit Traceability** | Merges SQL `audit_logs` + JSONB `auditLogs` into deduplicated `audit_logs` tagged `source_stage = 'phase2_backfill'`, and records step metadata/anomalies inside `migration_runs`. | Audit JSON payloads pass through `redactSensitiveForLog()` in CLI output. |

---

## 2. Outbox Engine Assessment (`drain-outbox-worker.ts` + M4)

| Dimension | Verified Behavior (Code + PG17 CI Run `51942547699`) | Residual Considerations |
|---|---|---|
| **Causal Per-Aggregate Ordering** | `claim_outbox_batch` picks the lowest `aggregate_version` per `(aggregate_type, aggregate_id)` only when zero `processing`/`dead_letter` predecessors exist AND `aggregate_version = cp + 1`; unique partial index `uq_p2_outbox_one_processing_per_agg` guarantees single active flight per aggregate. | Missing predecessor versions (`> cp + 1`) hold safely with `P0001` instead of skipping out of order. |
| **Worker Lease Fencing** | Assigns CSPRNG UUID `lease_token = gen_random_uuid()` on claim and requires matching `(id, locked_by, lease_token)` + unexpired 5-minute lease inside `apply_outbox_event_atomic` & `mark_outbox_event_result`. | Proven in PG17 CI Test 8 even across identical worker strings (`worker-pid-100`) and simulated stale locks. |
| **Retries, Dead-Letter & `snapshot_sync`** | Failures increment `attempt_count` with bounded exponential backoff up to `10` attempts -> `dead_letter`; replay requires `platform_admins.can_replay_outbox = true`; `snapshot_sync` writes real SHA-256 payload into `phoenix_state_standby`. | Throughput & latency under burst concurrency on hosted Supabase remain unmeasured until staging soak tests run. |

---

## 3. Reverse-Projection Assessment (`export-relational-to-phoenix-state.ts` + M4)

| Dimension | Verified Behavior (Code + PG17 CI Run `51942547699`) | Residual Considerations |
|---|---|---|
| **Snapshot Consistency** | `export_relational_snapshot_jsonb()` reads all normalized tables inside one SQL function snapshot (`STABLE`), reconstructing `PhoenixDatabase` (`projectSnapshotToPhoenixDatabase`) alongside exact `parityCounts` and SHA-256 checksum. | When called inside a `REPEATABLE READ` transaction, guarantees zero cross-table skew. |
| **Atomic Reverse Commit & Conflict Handling** | `commit_reverse_projection_atomic(...)` requires `platform_admins.can_commit_global_rollback = true`, non-empty `reason (>= 5 chars)`, locks `phoenix_state ('main') FOR UPDATE`, raises `40001` on `expected_revision` mismatch, and atomically updates `guardian_links_rollback_archive`, `student_rollback_archive`, `phoenix_state`, and `audit_logs`. | **Updated CLI Safeguard:** Added `PHOENIX_EXPECTED_REVISION` env support + `assertStagingMigrationEnv` (`requiresWriteConfirmation` on `--commit`). If an operator runs `--commit` without passing `PHOENIX_EXPECTED_REVISION`, it defaults to `0` and safely aborts with `40001` if `phoenix_state.revision != 0` (fail-closed!). |
| **Multi-Institution Parent & Data Loss Risk** | Primary child maps to legacy `ParentProfile.childStudentId` (`verified_at ASC, id ASC`), while secondary cross-institution links preserve cleanly in `guardian_links_rollback_archive` (`is_primary_legacy = false`) with `multiChildWarnings` emitted. Exact DOB/verification/consent flags preserve in `student_rollback_archive`. | **Legacy UI Constraint:** After a Tier 2 rollback to v1 JSONB mode, v1 UI routes (`parent/page.tsx`) only display the primary child until Phase 2 re-cutover restores secondary links from `guardian_links_rollback_archive`. |

---

## 4. Environment Safeguard Verification

All three CLI tools plus `run-pg17-tests.sh` / `.ps1` now invoke [`staging-env-guard.ts`](./../phase2-review-sql/scripts/staging-env-guard.ts) (or shell/PS1 URI filters):
- **Refuses** missing or non-staging `PHOENIX_ENV`.
- **Refuses** known production Supabase ref `fiqfszrqwyjngkolcdoy` anywhere in `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `PHOENIX_STAGING_PROJECT_REF`, or `PHOENIX_PG_TEST_URL`.
- **Refuses** write/mutation commands without both `PHOENIX_CONFIRM_STAGING_MUTATION=I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY` and `--confirm-staging`.
- **Redacts** credentials, emails, hashes, DOBs, and private notes before writing stdout summaries.
