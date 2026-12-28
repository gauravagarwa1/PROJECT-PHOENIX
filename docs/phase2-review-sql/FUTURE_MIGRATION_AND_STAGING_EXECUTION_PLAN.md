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


## 8. Phase 2A repository inspection — canonical seed and CI gap (2026-12-28)

### Confirmed application bootstrap behavior

The canonical demo/test database factory is `createSeedDatabase()` in `src/data/seedDatabase.ts`. The server-side wrapper `buildSeededDatabase()` in `src/lib/serverDb.ts` calls it, sets the initial revision to 1, normalizes demo accounts, and clears audit/session/guardian/consent records before first persistence.

When Supabase `phoenix_state` has no `id = 'main'` row, `readServerDb()` currently calls `buildSeededDatabase()` and persists it with expected revision 0. This is the application's existing first-boot initialization path. It is a better source of the canonical seed payload than inventing a SQL JSON fixture. The client-side `createClientInitialDatabase()` in `src/lib/emptyDatabase.ts` is deliberately a public curriculum/reference-only skeleton and must NOT be used as the server database seed.

**Important sequencing detail:** the normal first-boot application path must be tested against the exact migration state it will encounter. `writeServerDb()` first tries `write_phoenix_state_if_revision`; if that RPC is absent it has a guarded fallback. The current runtime concurrency migration creates that RPC later in timestamp order. We must verify the fallback path and concurrency behavior on the Phase 1 baseline before relying on it for staging bootstrap. Do not call the app bootstrap against staging until that exact path has passed a disposable integration test.

### Existing CI limitation

The current `.github/workflows/phase2-postgres17.yml` and `00_supabase_test_shim.sql` test M1–M4 against a **hand-built minimal Supabase-like schema and synthetic revision-101 state fixture**. They do not replay the five historical `supabase/migrations/` files, do not use the canonical TypeScript `buildSeededDatabase()` payload, and do not include the later `20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql` migration. Thus the existing M1–M4 CI success is valuable but is not proof that the complete repository migration history works from an empty database.

### Next implementation task

Create a second, separate PostgreSQL 17.12 CI job (retain the current focused M1–M4 job) that:

1. Starts from a clean disposable database and creates only the minimum Supabase role/auth compatibility shim needed by the repository migrations.
2. Applies all five existing `supabase/migrations/` files in timestamp order.
3. Exercises the real application seed factory through a safe, deterministic test harness, or generates a fixture from its exported TypeScript factory without copying real secrets or relying on demo credentials. Confirm the expected `phoenix_state` row and required Phase 1 dependency tables exist.
4. Applies M1, M2, M3, M4 in order, then applies the existing December 26 04:00 runtime concurrency migration.
5. Runs schema, RLS, grants, RPC, concurrency, backfill precondition, and rollback checks against that complete history.
6. Uploads logs and records the exact commit and migration checksums.

Keep this as an isolated CI test job first. Do not modify or run the live staging database as part of this implementation step.

### Updated Phase 2A gate

- [x] Identify the canonical server seed factory and distinguish it from the client-safe empty database.
- [x] Identify the current CI fixture as synthetic rather than a replay of the complete migration history.
- [ ] Test the exact first-boot seed persistence path on disposable PostgreSQL 17.
- [ ] Add and pass the complete historical migration-chain CI job.
- [ ] Review any migration compatibility fixes and rerun all existing CI checks.
- [ ] Only then prepare a staging backup/recovery point and request explicit staging rehearsal approval.


## 9. Full-chain CI implementation added (2026-12-28)

A separate isolated PostgreSQL 17.12 full-chain CI job has now been added without removing or replacing the existing focused M1–M4 job.

New files:
- `docs/phase2-review-sql/full-chain-integration/00_supabase_compatibility.sql` — minimum Supabase auth-role/function compatibility only; it intentionally does not create application tables.
- `docs/phase2-review-sql/full-chain-integration/generate-canonical-seed.ts` — calls the application's actual `buildSeededDatabase()` factory and writes a private temporary JSON fixture; it does not print the payload.
- `docs/phase2-review-sql/full-chain-integration/10_full_chain_assertions.sql` — smoke assertions for canonical state, archive parity, archived legacy table, normalized tables, atomic RPC, rate-limit RPC, and forced RLS.
- `docs/phase2-review-sql/full-chain-integration/run-full-chain-pg17.sh` — refuses remote/Supabase database URLs and runs only against localhost.
- `.github/workflows/phase2-postgres17.yml` — adds a separate `full-history-migration-chain` job on its own disposable PostgreSQL 17.12 service port/database; existing M1–M4 job remains intact.

Commit containing the workflow job: `11348b7b8a545b504d3d20dea8237f23879e3bc1`.

**Verification status:** implementation is committed, but a completed GitHub Actions run has not yet been observed. The job's first execution is the next verification gate. No live Supabase staging or production database was contacted by this CI implementation.
