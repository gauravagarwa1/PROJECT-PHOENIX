# Project Phoenix — Future-Proof Database Migration & Staging Execution Plan

**Branch:** `phoenix-improvement`  
**Environment:** staging project `efuunjsqzjmkhpvtjjhh` (fresh, empty); production is out of scope.  
**Status:** planning and repository verification only. No Supabase schema changes have been applied.

## 1. Architecture decision

Use **one canonical, forward-only Supabase migration history** that supports both installation paths:

1. **Fresh installation:** replay the complete ordered migration history from an empty PostgreSQL database.
2. **Existing Phase 1 installation:** apply only the pending forward migrations after verifying the database's migration history and actual schema.

Do not maintain two independently evolving schema definitions (one for fresh installs and another for upgrades). That creates drift. Do not rewrite already-applied migration files. Keep the existing Phase 1 migration files immutable and append new migrations in timestamp order.

The M1–M4 files currently under `docs/phase2-review-sql/migrations/` remain review artifacts. They must not be copied into `supabase/migrations/` until the compatibility checks below pass.

## 2. What repository inspection found

The current branch contains **five** existing Supabase migrations:

- `20261204000000_phoenix_schema.sql`
- `20261204010000_phoenix_relational_schema.sql`
- `20261204020000_phoenix_fk_indexes_and_policies.sql`
- `20261204030000_phoenix_phase1_hardening_review.sql`
- `20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql`

The review-only M1–M4 scripts are timestamped `20261226000000` through `20261226030000`. Therefore their eventual chronological position is **after the four December 4 migrations and before the existing December 26 04:00 runtime migration**. This order must be tested as one complete chain, not inferred from the separate M1–M4 CI harness.

M1 expects exactly one `public.phoenix_state` row with `id = 'main'`, and reads `public.audit_logs`, `student_profiles`, `revoked_sessions`, and `consent_records`. The current first Phase 1 migration creates the `phoenix_state` table but does not seed its required `main` row. The current empty staging database has zero public tables and zero recorded migrations. This explains why M1 cannot be run directly on the current empty staging project.

The Phase 1 relational migration also creates legacy tables whose names overlap with M2's new normalized tables. M2 expects the nine listed colliding tables to be empty before moving them to `phoenix_v1_archive`. This precondition must be tested against the full Phase 1 migration chain.

## 3. Safe fresh-staging sequence

This is the proposed rehearsal order; it is **not an authorization to execute it**.

1. Confirm branch HEAD, working-tree/repository state, migration file hashes, and staging project ref.
2. Export/retain a staging recovery point and document restore steps. Staging is disposable, but recovery evidence is still required.
3. Apply the existing Phase 1 migrations to the empty staging database in timestamp order.
4. Bootstrap the minimum valid `phoenix_state` baseline row using the application's actual canonical seed payload and revision convention. Do not invent an empty or demo payload. Confirm the expected source payload is available and reviewed first.
5. Verify the M1 dependency tables exist, the nine colliding tables contain zero rows, and the state baseline has exactly one row.
6. Run M1, then M2, M3, and M4 in order, each with preflight and post-migration assertions.
7. Apply/test the existing `20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql` in the correct chronological position and verify it remains compatible with the Phase 2 schema. The complete chain must be run in a disposable PostgreSQL 17.12 CI database before live staging execution.
8. Run the real staging backfill in dry-run mode, inspect counts/checksums, then separately approve any write-mode rehearsal.
9. Test outbox worker behavior, RLS/JWT access using actual Supabase roles, reverse projection, injected failures, and restore/rollback procedures.
10. Verify Supabase Security Advisor findings, application runtime integration, and measured recovery objectives before staging sign-off.

If any prerequisite, count, hash, schema, or permission check fails, stop. Do not bypass a guard to make the migration pass.

## 4. Existing Phase 1 upgrade path

For an existing deployment, never replay the full history over an already-migrated database. First compare the database's `supabase_migrations.schema_migrations` history with the repository and inspect the actual schema/data. Take and verify a recoverable backup. Then apply only missing forward migrations in the exact supported order. M1's backup parity and zero-row assertions must pass; a non-empty colliding table requires a separately designed, reviewed data migration—not a forced schema move.

## 5. Execution safety rules

- Staging only for rehearsal. Production remains untouched and requires a separate explicit release approval.
- Do not use the read-only staging role for DDL, migration execution, or backfill writes. Use the approved migration mechanism and narrowly scoped privileged connection only after approval.
- Never put database passwords, service-role keys, or connection strings in Git, logs, prompts, or reports.
- Never run the admin Supabase SQL tool and describe it as a read-only-role test. Validate client behavior with the real `anon`/`authenticated` JWT roles and verify service-only paths separately.
- Do not use `IF NOT EXISTS`, skip flags, or manual migration-history edits to conceal schema drift.
- Preserve the existing M1–M4 SQL and CI harness until the full historical migration chain is validated.
- Record exact commit SHA, migration hashes, commands, outputs, row counts, and test evidence for each gate.

## 6. Phase status

| Workstream | Status | Evidence / remaining gate |
|---|---|---|
| Phase 1 — Existing application and database foundation | Implemented in repository; live staging baseline not yet replayed | Five historical Supabase migration files exist. |
| Phase 2A — Normalized schema and security design (M1–M4) | SQL proposal and disposable PostgreSQL CI passed | Live Supabase staging rehearsal pending; full historical chain compatibility must be tested. |
| Phase 2B — Backfill (S1) | In-memory simulation passed | Real staging dry-run, then approved write rehearsal and exact data parity. |
| Phase 2C — Outbox/worker (S2) | In-memory simulation passed | Live PostgreSQL/Supabase worker, lease, retry, and concurrency rehearsal. |
| Phase 2D — Reverse projection/rollback (S3) | In-memory simulation and disposable PostgreSQL checks passed | Live atomic RPC, failure-injection, restore, and measured RPO/RTO. |
| Phase 2E — Runtime cutover (Stage B/C) | Not complete | `serverDb.ts` and API routes still use `phoenix_state` JSONB; normalized-table runtime integration and dual-write/read cutover remain. |
| Phase 2 staging sign-off | Not approved | Full migration chain, live RLS/JWT, backfill, outbox, rollback, Advisor, and runtime gates remain. |
| Production rollout | Not started / not approved | Requires staging sign-off, separate backup/restore validation, release review, and explicit production approval. |

## 7. Immediate next actions

1. Inspect the canonical application seed payload and how `phoenix_state` is initialized; add a deterministic, reviewed staging bootstrap only if the application does not already provide one.
2. Build a **full-chain PostgreSQL 17.12 integration test** that runs all five existing migrations, the bootstrap step, M1–M4, and the December 26 runtime migration in timestamp order.
3. Fix any incompatibilities in review artifacts and rerun static checks, TypeScript tests, and the full PostgreSQL integration suite.
4. Only after CI passes, prepare the staging recovery point and request explicit approval for the staging schema rehearsal.

**Current gate:** Phase 2 is at **controlled staging rehearsal preparation**, not live migration execution and not production readiness.
