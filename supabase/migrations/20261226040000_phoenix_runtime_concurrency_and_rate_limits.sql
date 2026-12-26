-- PROJECT PHOENIX — Forward-Only Runtime Concurrency & Distributed Rate-Limit Migration
-- NOTE: Unexecuted migration proposal for controlled Supabase SQL deployment.
-- Preserves all historical migrations unchanged.
-- Follows PostgreSQL & Supabase security best practices:
--   - Explicit search_path = '' on all functions
--   - RLS enabled and forced, with anon/authenticated direct access revoked
--   - Functions executable strictly by service_role

-- ---------------------------------------------------------------------------
-- 1. Atomic Optimistic Concurrency Function for public.phoenix_state
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.write_phoenix_state_if_revision(
  p_expected_revision bigint,
  p_next_revision bigint,
  p_payload jsonb,
  p_updated_at timestamptz DEFAULT now()
)
RETURNS TABLE (
  applied boolean,
  current_revision bigint
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing_rev bigint;
BEGIN
  IF p_next_revision IS NULL OR p_next_revision <= 0 THEN
    RAISE EXCEPTION 'p_next_revision must be positive';
  END IF;

  -- Bootstrap row only if expected revision is <= 0 (initial seed write)
  IF COALESCE(p_expected_revision, 0) <= 0 THEN
    INSERT INTO public.phoenix_state (id, revision, payload, updated_at)
    VALUES ('main', p_next_revision, p_payload, COALESCE(p_updated_at, now()))
    ON CONFLICT (id) DO NOTHING
    RETURNING public.phoenix_state.revision INTO v_existing_rev;

    IF v_existing_rev IS NOT NULL THEN
      applied := true;
      current_revision := v_existing_rev;
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;

  -- Atomic compare-and-swap update on row id = 'main'
  UPDATE public.phoenix_state
     SET revision = p_next_revision,
         payload = p_payload,
         updated_at = COALESCE(p_updated_at, now())
   WHERE id = 'main'
     AND revision = p_expected_revision
   RETURNING public.phoenix_state.revision INTO v_existing_rev;

  IF v_existing_rev IS NOT NULL THEN
    applied := true;
    current_revision := v_existing_rev;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT s.revision INTO v_existing_rev
    FROM public.phoenix_state s
   WHERE s.id = 'main';

  applied := false;
  current_revision := COALESCE(v_existing_rev, 0);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.write_phoenix_state_if_revision(bigint, bigint, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_phoenix_state_if_revision(bigint, bigint, jsonb, timestamptz)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Persistent Distributed Rate-Limit Table (zero raw PII stored)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  bucket_key text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('login', 'forgot_password', 'reset_password', 'guardian_invite', 'verification', 'api')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_rate_limits_expires_idx
  ON public.login_rate_limits (expires_at);

CREATE INDEX IF NOT EXISTS login_rate_limits_scope_updated_idx
  ON public.login_rate_limits (scope, updated_at DESC);

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_rate_limits FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.login_rate_limits TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Atomic Check-and-Increment Rate-Limit RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_and_record_rate_limit(
  p_bucket_key text,
  p_scope text,
  p_max_attempts integer,
  p_window_seconds integer,
  p_block_seconds integer
)
RETURNS TABLE (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer,
  attempt_count integer
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_window_interval interval;
  v_block_interval interval;
  v_expires_at timestamptz;
  v_row public.login_rate_limits%ROWTYPE;
  v_next_count integer;
  v_next_blocked timestamptz;
BEGIN
  IF p_bucket_key IS NULL OR length(trim(p_bucket_key)) = 0 THEN
    RAISE EXCEPTION 'p_bucket_key is required';
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts < 1 THEN
    RAISE EXCEPTION 'p_max_attempts must be >= 1';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'p_window_seconds must be >= 1';
  END IF;
  IF p_block_seconds IS NULL OR p_block_seconds < 1 THEN
    RAISE EXCEPTION 'p_block_seconds must be >= 1';
  END IF;

  v_window_interval := make_interval(secs => p_window_seconds);
  v_block_interval := make_interval(secs => p_block_seconds);
  v_expires_at := v_now + GREATEST(v_window_interval, v_block_interval);

  -- Lock or insert the bucket row atomically
  INSERT INTO public.login_rate_limits (
    bucket_key, scope, attempt_count, window_started_at, blocked_until, expires_at, updated_at
  )
  VALUES (
    p_bucket_key, p_scope, 0, v_now, NULL, v_expires_at, v_now
  )
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT *
    INTO v_row
    FROM public.login_rate_limits l
   WHERE l.bucket_key = p_bucket_key
     FOR UPDATE;

  -- Active block check
  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
    allowed := false;
    remaining := 0;
    retry_after_seconds := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.blocked_until - v_now)))::integer);
    attempt_count := v_row.attempt_count;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Reset counter if window or prior block has expired
  IF (v_row.window_started_at + v_window_interval <= v_now)
     OR (v_row.blocked_until IS NOT NULL AND v_row.blocked_until <= v_now) THEN
    v_next_count := 1;
    v_next_blocked := CASE WHEN p_max_attempts <= 1 THEN v_now + v_block_interval ELSE NULL END;

    UPDATE public.login_rate_limits
       SET scope = p_scope,
           attempt_count = v_next_count,
           window_started_at = v_now,
           blocked_until = v_next_blocked,
           expires_at = GREATEST(v_expires_at, COALESCE(v_next_blocked, v_now)),
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;
  ELSE
    v_next_count := v_row.attempt_count + 1;
    v_next_blocked := CASE WHEN v_next_count >= p_max_attempts THEN v_now + v_block_interval ELSE NULL END;

    UPDATE public.login_rate_limits
       SET scope = p_scope,
           attempt_count = v_next_count,
           blocked_until = v_next_blocked,
           expires_at = GREATEST(v_expires_at, COALESCE(v_next_blocked, v_now)),
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;
  END IF;

  IF v_next_blocked IS NOT NULL THEN
    allowed := true; -- Current threshold attempt is allowed only if not exceeding max_attempts; callers enforce limit strictly:
    IF v_next_count > p_max_attempts THEN
      allowed := false;
      remaining := 0;
      retry_after_seconds := p_block_seconds;
      attempt_count := v_next_count;
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;

  allowed := true;
  remaining := GREATEST(0, p_max_attempts - v_next_count);
  retry_after_seconds := 0;
  attempt_count := v_next_count;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_record_rate_limit(text, text, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_record_rate_limit(text, text, integer, integer, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reset_rate_limit_bucket(p_bucket_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.login_rate_limits WHERE bucket_key = p_bucket_key;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_rate_limit_bucket(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_rate_limit_bucket(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.cleanup_expired_rate_limits()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.login_rate_limits
   WHERE expires_at < now();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_rate_limits()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_rate_limits()
  TO service_role;
