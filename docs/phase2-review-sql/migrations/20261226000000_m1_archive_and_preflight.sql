-- =============================================================================
-- REVIEW-ONLY SQL PROPOSAL: M1 — Archive Existing State & Exact Backup Parity
-- File: docs/phase2-review-sql/migrations/20261226000000_m1_archive_and_preflight.sql
-- Status: UNEXECUTED REVIEW ARTIFACT (DO NOT COPY TO supabase/migrations/ UNREVIEWED)
-- Target Engine: PostgreSQL 17.12+ (uses core pg_catalog.sha256, zero extensions)
-- =============================================================================
--
-- 1. PURPOSE
--    Capture immutable pre-Phase-2 backups of active v1 data (`phoenix_state`
--    and `audit_logs`), record exact source revision and SHA-256 payload digest,
--    and assert strict backup parity + dependency/row-count preconditions before M2.
--
-- 2. AFFECTED TABLES & EXISTING DEPENDENCIES
--    - Reads: public.phoenix_state, public.audit_logs, public.student_profiles,
--             public.revoked_sessions, public.consent_records
--    - Verifies 0-row precondition on all 11 colliding Phase 1 tables scheduled for M2 archive
--      and asserts zero unexpected colliding tables exist in public before M2
--    - Creates: public.phoenix_state_archive, public.audit_logs_v1_backup
--
-- 3. TRANSACTION & FAILURE HANDLING
--    Single transactional block (`BEGIN; ... COMMIT;`).
--    Aborts cleanly (`RAISE EXCEPTION`) if:
--      (a) `public.phoenix_state` (`id = 'main'`) is missing or > 1 row;
--      (b) backup `source_revision` or `payload_sha256` fails exact equality with live `phoenix_state`;
--      (c) backup `audit_logs_v1_backup` count or deterministic digest fails exact parity with `audit_logs`;
--      (d) any of the 11 colliding Phase 1 tables holds > 0 rows, already exists in
--          `phoenix_v1_archive`, or an unexpected Phase 2 target table already exists in `public`.
--
-- 4. ROLLBACK CONSIDERATIONS
--    M1 creates additive archive tables only and never alters or drops live tables.
--
-- 5. VERIFICATION QUERIES (included at bottom)
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Immutable pre-Phase-2 backup tables (zero PUBLIC/anon/authenticated access)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.phoenix_state_archive (
  archive_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_tag text NOT NULL UNIQUE,
  source_id text NOT NULL,
  source_revision bigint NOT NULL,
  payload_sha256 text NOT NULL,
  payload_bytes integer NOT NULL CHECK (payload_bytes >= 0),
  payload jsonb NOT NULL,
  source_updated_at timestamptz,
  captured_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.phoenix_state_archive FROM PUBLIC, anon, authenticated;
ALTER TABLE public.phoenix_state_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phoenix_state_archive FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS phoenix_state_archive_deny_clients ON public.phoenix_state_archive;
CREATE POLICY phoenix_state_archive_deny_clients ON public.phoenix_state_archive
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.audit_logs_v1_backup (
  backup_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_tag text NOT NULL,
  legacy_id text NOT NULL,
  actor_user_id text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_sha256 text NOT NULL,
  source_created_at timestamptz NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (snapshot_tag, legacy_id)
);

REVOKE ALL ON TABLE public.audit_logs_v1_backup FROM PUBLIC, anon, authenticated;
ALTER TABLE public.audit_logs_v1_backup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs_v1_backup FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_v1_backup_deny_clients ON public.audit_logs_v1_backup;
CREATE POLICY audit_logs_v1_backup_deny_clients ON public.audit_logs_v1_backup
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- ---------------------------------------------------------------------------
-- 2. Capture idempotent pre-Phase-2 snapshots with SHA-256 digests
-- ---------------------------------------------------------------------------
INSERT INTO public.phoenix_state_archive (
  snapshot_tag, source_id, source_revision, payload_sha256, payload_bytes, payload, source_updated_at
)
SELECT
  'pre_phase2_baseline',
  ps.id,
  COALESCE(ps.revision, 0),
  encode(sha256(convert_to(ps.payload::text, 'UTF8')), 'hex'),
  octet_length(ps.payload::text),
  ps.payload,
  ps.updated_at
FROM public.phoenix_state ps
WHERE ps.id = 'main'
ON CONFLICT (snapshot_tag) DO NOTHING;

INSERT INTO public.audit_logs_v1_backup (
  snapshot_tag, legacy_id, actor_user_id, actor_role, action, target_type, target_id, metadata, row_sha256, source_created_at
)
SELECT
  'pre_phase2_baseline',
  al.id,
  al.actor_user_id,
  al.actor_role,
  al.action,
  al.target_type,
  al.target_id,
  al.metadata,
  encode(
    sha256(
      convert_to(
        concat_ws('|', al.id, al.actor_user_id, al.actor_role, al.action, al.target_type, COALESCE(al.target_id, ''), al.metadata::text, al.created_at::text),
        'UTF8'
      )
    ),
    'hex'
  ),
  al.created_at
FROM public.audit_logs al
ON CONFLICT (snapshot_tag, legacy_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Strict Exact Backup Parity & Pre-M2 Dependency Assertions
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_main_count bigint;
  v_live_rev bigint;
  v_live_sha text;
  v_bak_rev bigint;
  v_bak_sha text;
  v_audit_src_count bigint;
  v_audit_bak_count bigint;
  v_audit_src_agg_hash text;
  v_audit_bak_agg_hash text;
  v_tbl text;
  v_cnt bigint;
  v_colliding_empty_tables CONSTANT text[] := ARRAY[
    'institutions',
    'user_roles',
    'projects',
    'project_assignments',
    'project_submissions',
    'certificates',
    'mentorship_requests',
    'student_portfolios',
    'interviews',
    'notifications',
    'login_rate_limits'
  ];
  v_m2_non_colliding_tables CONSTANT text[] := ARRAY[
    'academic_years',
    'classes',
    'cohorts',
    'companies',
    'accounts',
    'account_credentials',
    'platform_admins',
    'students',
    'public_candidate_profiles',
    'teachers',
    'parents',
    'counsellors',
    'recruiters',
    'guardian_invites',
    'guardian_links',
    'guardian_links_rollback_archive',
    'student_rollback_archive',
    'teacher_assignments',
    'evaluations',
    'skills',
    'career_assessments',
    'career_prep_profiles',
    'career_pathways',
    'higher_ed_specializations',
    'mentors',
    'guidance_meetings',
    'counsellor_guidance_notes',
    'parent_teacher_messages',
    'student_timeline_events',
    'learning_resources',
    'opportunities',
    'jobs',
    'applications',
    'password_resets',
    'migration_runs',
    'migration_sync_outbox',
    'migration_sync_checkpoints',
    'phoenix_state_standby'
  ];
BEGIN
  SELECT count(*) INTO v_main_count FROM public.phoenix_state WHERE id = 'main';
  IF v_main_count <> 1 THEN
    RAISE EXCEPTION 'M1 parity failed: expected exactly 1 main row in public.phoenix_state, found %', v_main_count;
  END IF;

  SELECT COALESCE(revision, 0), encode(sha256(convert_to(payload::text, 'UTF8')), 'hex')
  INTO v_live_rev, v_live_sha
  FROM public.phoenix_state
  WHERE id = 'main';

  SELECT source_revision, payload_sha256
  INTO v_bak_rev, v_bak_sha
  FROM public.phoenix_state_archive
  WHERE snapshot_tag = 'pre_phase2_baseline';

  IF v_bak_rev IS DISTINCT FROM v_live_rev OR v_bak_sha IS DISTINCT FROM v_live_sha THEN
    RAISE EXCEPTION 'M1 backup parity mismatch on phoenix_state: live(rev=%, sha=%) != archive(rev=%, sha=%). Write activity occurred or existing snapshot is stale.',
      v_live_rev, v_live_sha, v_bak_rev, v_bak_sha;
  END IF;

  SELECT count(*),
         COALESCE(
           encode(sha256(convert_to(string_agg(
             encode(sha256(convert_to(concat_ws('|', id, actor_user_id, actor_role, action, target_type, COALESCE(target_id, ''), metadata::text, created_at::text), 'UTF8')), 'hex'),
             ',' ORDER BY id ASC
           ), 'UTF8')), 'hex'),
           'empty'
         )
  INTO v_audit_src_count, v_audit_src_agg_hash
  FROM public.audit_logs;

  SELECT count(*),
         COALESCE(
           encode(sha256(convert_to(string_agg(row_sha256, ',' ORDER BY legacy_id ASC), 'UTF8')), 'hex'),
           'empty'
         )
  INTO v_audit_bak_count, v_audit_bak_agg_hash
  FROM public.audit_logs_v1_backup
  WHERE snapshot_tag = 'pre_phase2_baseline';

  IF v_audit_bak_count <> v_audit_src_count OR v_audit_bak_agg_hash <> v_audit_src_agg_hash THEN
    RAISE EXCEPTION 'M1 backup parity mismatch on audit_logs: live(count=%, sha=%) != backup(count=%, sha=%)',
      v_audit_src_count, v_audit_src_agg_hash, v_audit_bak_count, v_audit_bak_agg_hash;
  END IF;

  FOREACH v_tbl IN ARRAY v_colliding_empty_tables LOOP
    IF to_regclass(format('phoenix_v1_archive.%I', v_tbl)) IS NOT NULL THEN
      RAISE EXCEPTION 'M1 preflight aborted: archive table phoenix_v1_archive.% already exists', v_tbl;
    END IF;
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_cnt;
      IF v_cnt > 0 THEN
        RAISE EXCEPTION 'M1 preflight aborted: public.% has % unexpected row(s); cannot archive without explicit backfill', v_tbl, v_cnt;
      END IF;
    END IF;
  END LOOP;

  FOREACH v_tbl IN ARRAY v_m2_non_colliding_tables LOOP
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      RAISE EXCEPTION 'M1 preflight aborted: unexpected Phase 2 table collision detected on public.%', v_tbl;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- =============================================================================
-- 5. POST-M1 READ-ONLY VERIFICATION QUERIES
-- =============================================================================
-- SELECT psa.snapshot_tag, psa.source_revision, psa.payload_sha256,
--        COALESCE(ps.revision, 0) AS live_revision,
--        encode(sha256(convert_to(ps.payload::text, 'UTF8')), 'hex') AS live_sha256,
--        psa.payload_sha256 = encode(sha256(convert_to(ps.payload::text, 'UTF8')), 'hex') AS parity_ok
-- FROM public.phoenix_state_archive psa
-- JOIN public.phoenix_state ps ON ps.id = 'main'
-- WHERE psa.snapshot_tag = 'pre_phase2_baseline';
