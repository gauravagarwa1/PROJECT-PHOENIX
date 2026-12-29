-- =============================================================================
-- Disposable PostgreSQL 17 Supabase Role, Auth & Legacy v1 Schema Bootstrap
-- Loaded strictly inside ephemeral test instances (NEVER run on production).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
    CREATE ROLE supabase_admin NOLOGIN SUPERUSER;
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, supabase_admin;

-- Mirror Supabase default privileges so objects created by postgres in M1..M4
-- grant service_role access automatically while anon/authenticated remain revoked until granted.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO service_role;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, supabase_admin;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.jwt()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;

-- Minimal Supabase v1 baseline tables expected by M1 & M2
CREATE TABLE IF NOT EXISTS public.phoenix_state (
  id text PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 1,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id text PRIMARY KEY,
  actor_user_id text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.revoked_sessions (
  jti text PRIMARY KEY,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.student_profiles (
  id text PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.consent_records (
  id text PRIMARY KEY,
  student_id text NOT NULL REFERENCES public.student_profiles(id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  granted boolean NOT NULL,
  actor_user_id text NOT NULL,
  ip_hash text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- All 11 verified 0-row colliding Phase 1 tables archived into phoenix_v1_archive by M2
CREATE TABLE IF NOT EXISTS public.institutions (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.user_roles (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.projects (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.project_assignments (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.project_submissions (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.certificates (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.mentorship_requests (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.student_portfolios (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.interviews (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.notifications (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  bucket_key text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('login', 'forgot_password', 'reset_password', 'guardian_invite', 'verification', 'api')),
  attempt_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed baseline phoenix_state (revision 101) & initial audit_log for M1 parity check
INSERT INTO public.phoenix_state (id, revision, payload, updated_at)
VALUES (
  'main',
  101,
  jsonb_build_object(
    'version', 2,
    'revision', 101,
    'seededAt', '2026-12-01T00:00:00.000Z',
    'accounts', '[]'::jsonb,
    'students', '[]'::jsonb
  ),
  now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.audit_logs (id, actor_user_id, actor_role, action, target_type, target_id)
VALUES ('audit-v1-seed-1', 'system', 'admin', 'SEED_V1', 'phoenix_state', 'main')
ON CONFLICT (id) DO NOTHING;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
