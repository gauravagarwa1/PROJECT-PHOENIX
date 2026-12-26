# PROJECT PHOENIX — Phase 2 Migration Strategy, Dependency Checks & Atomic Operations (Final Review Revision)

**Branch:** `phoenix-improvement`  
**Rule:** Planning document only — **DO NOT** create SQL files, modify Supabase data, or alter `phoenix_state` until approved.

---

## 1. Pre-Migration Dependency Audit Checklist (Must Run Before Replacing Any Live Table)

Live inspection confirmed `student_profiles`, `audit_logs`, and `revoked_sessions` are **actively referenced** by Phase 1 runtime code (`src/lib/serverDb.ts`, `src/lib/rateLimit.ts`) AND have existing database FKs/policies/indexes (`consent_records_student_id_fkey`, `student_profiles_select_self`, 24 `server_only_deny_clients` policies, 34 indexes). **Never drop or replace even an `empty` table without running this full dependency inventory first:**

1. **Dependent Foreign Keys (Inbound & Outbound):**
   ```sql
   SELECT conname, conrelid::regclass AS source_table, confrelid::regclass AS referenced_table, pg_get_constraintdef(oid)
   FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace ORDER BY 2, 1;
   ```
2. **Dependent Views, Materialized Views, Functions, Triggers & Custom Types:**
   ```sql
   SELECT distinct classid::regclass, objid, refobjid::regclass, deptype
   FROM pg_depend WHERE refobjid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r') AND deptype IN ('n','a','i');
   ```
   Also inspect `pg_proc` (`pg_get_functiondef`) and `pg_trigger` for functions referencing replaced table names.
3. **Existing RLS Policies, Privileges & Indexes:** Query `pg_policies`, `information_schema.role_table_grants` (`anon`, `authenticated`, `service_role`), and `pg_indexes` (`schemaname = 'public'`).
4. **Live Runtime Application Queries (`src/` grep verification):**
   - `src/lib/serverDb.ts`: writes `phoenix_state`, `audit_logs`, `revoked_sessions`, reads `student_profiles` + writes `consent_records`.
   - `src/lib/rateLimit.ts`: queries `audit_logs`.
   - **Dependency-Safe Sequencing Strategy:** Keep existing `audit_logs` & `revoked_sessions` online and compatible (or update `serverDb.ts` & `rateLimit.ts` in the same coordinated Phase 2 release branch behind `PHOENIX_STORAGE_MODE`), deploy backup + additive `uuid` tables (or safely migrate empty unused tables only after checking `pg_depend`), and verify zero runtime query breakage on `stage_a` / `stage_b`!

---

## 2. Proposed Migration Sequence (Approved Only After Review)

| Migration Step | Scope | Dependency & Safety Guard |
|---|---|---|
| **M1:** `20261226000000_m1_archive_and_preflight.sql` | Create `public.phoenix_state_archive` (`rev = 101`) & `public.audit_logs_v1_backup` (`98` rows). Capture read-only dependency inventory assertions. | Zero drops; `phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles` untouched. |
| **M2:** `20261226010000_m2_uuid_schema.sql` | Preserve non-empty `phoenix_state`, `audit_logs`, `revoked_sessions`, `student_profiles`, `consent_records` online; move verified `0`-row colliding v1 tables (`institutions`, `projects`, etc.) via non-destructive `ALTER TABLE ... SET SCHEMA phoenix_v1_archive`; create normalized `uuid`-PK schema (`accounts`, `account_credentials`, `students` [`dob_verified`, `5 years` Class 6+ sanity], `public_candidate_profiles`, multi-inst `parents`, `guardian_links`, `guardian_links_rollback_archive`, `migration_sync_outbox`, etc.). | Pre-flight guard aborts if any archived v1 table has unexpected rows (`> 0`). Zero `DROP TABLE` statements. Coordinated with `serverDb.ts` release. |
| **M3:** `20261226020000_m3_grants_triggers_indexes_rls.sql` | Revoke `PUBLIC`, `anon`, `authenticated` defaults; apply zero-access protected-column `GRANT`/`REVOKE` on `accounts` & `students`; install `phoenix_is_normal_client()` / `phoenix_is_service_server()` / `phoenix_is_migration_runner()` role helpers; attach dynamic `CURRENT_DATE` (`5y` sanity / `18y + dob_verified`) & immutability triggers; apply covering FK indexes & 6-role RLS policies. | Verify with `get_advisors(security)` and `get_advisors(performance)` after staging apply. |
| **M4:** `20261226030000_m4_atomic_rpcs_and_outbox.sql` | Install `service_role`-only transactional RPCs (`register_verified_parent_atomic`, `withdraw_recruiter_consent_atomic`, `check_and_record_rate_limit`, `claim_outbox_batch`, `reclaim_stale_outbox_locks`) and `recruiter_application_views` redaction view. | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;` |

---

## 3. Atomic Guardian Registration Transaction Flow (`#5` & `#6`)

`POST /api/auth/register` (`role: "parent"`) executes **one atomic database function `public.register_verified_parent_atomic`** inside a single PostgreSQL `BEGIN ... COMMIT` transaction:
1. Check duplicate case-insensitive email in `accounts` (`23505` -> rollback + `409`).
2. Locate verified `student` by `lower(email)` (`P0002` -> rollback + `404`).
3. Atomically lock & redeem unused unexpired invite matching `(student_id, institution_id, code_hash)` via `UPDATE guardian_invites SET used_at = now() WHERE ... AND used_at IS NULL AND expires_at > now() RETURNING id`. Failure raises exception -> full rollback -> `403`.
4. Insert `accounts` (`primary_role = 'parent'`, **`institution_id = NULL`** so parent accounts can later link additional children from any institution!).
5. Insert `account_credentials` (`password_hash`, `session_generation = 0`).
6. Insert `parents` (institution-agnostic) and `guardian_links` (`parent_id`, `student_id`, `institution_id = v_student_institution_id`, `invite_id`) and update `guardian_invites.used_by_parent_id = v_parent_id`.
7. Insert `audit_logs` (`AUTH_PARENT_REGISTERED_VERIFIED`).
- **Any failure at Step 4, 5, 6, or 7 rolls back Step 3 completely:** invite remains unconsumed (`used_at IS NULL`), zero orphan accounts/profiles exist, and HTTP returns `409`/`503` cleanly.

---

## 4. Transactional Dual-Write, Conflict Resolution & Outbox Sync (`#5`)

- **Stage A (`jsonb_primary`):** Existing behavior (`phoenix_state` read/write + `audit_logs` / `revoked_sessions` fail-closed SQL persistence).
- **Stage B (`dual_write_verify`):** `phoenix_state` remains authoritative for reads. Every write runs inside a **single PostgreSQL RPC transaction** updating BOTH normalized SQL tables AND `phoenix_state` + inserting an idempotent event into `migration_sync_outbox` (`idempotency_key UNIQUE`). Partial write = full SQL rollback + `HTTP 503` (zero divergence!).
- **Stage C (`relational_primary`):** Normalized PostgreSQL tables become the single authoritative source. Mutations execute single ACID transactions AND append deterministic `migration_sync_outbox` projection records consumed asynchronously (retry with exponential backoff) solely to update a warm standby JSONB backup snapshot — **never** failing live user traffic on outbox consumer lag while monitoring dead-letters tightly.

---

## 5. Rollback Rehearsal & Cutover Criteria (`#8`)

No production switch to `Stage C` occurs until all 5 gates pass on an isolated **Staging Branch Clone** of `fiqfszrqwyjngkolcdoy`:
1. Execute M1–M4 + backfill (`--dry-run` -> `--apply`) cleanly on cloned production data.
2. Execute synthetic Stage C writes covering every table (`accounts`, `account_credentials`, DOB verification, consent grant & withdrawal, `guardian_invites` + `guardian_links`, `project_submissions`, `evaluations`, `certificates`, `revoked_sessions`, `applications`, `interviews`, `notifications`, `audit_logs`).
3. Execute full reverse-export (`scripts/export-relational-to-phoenix-state.ts`) inside `REPEATABLE READ` snapshot back into `phoenix_state` AND test restore onto `jsonb_primary`.
4. Run automated parity report verifying exact row count, relationship, hash, multi-institution rollback preservation, and security parity.
5. Record actual **measured RPO (`~0` when write-paused + reverse-projected)** and **measured RTO (exact timed minutes in rehearsal)** in sign-off log.
