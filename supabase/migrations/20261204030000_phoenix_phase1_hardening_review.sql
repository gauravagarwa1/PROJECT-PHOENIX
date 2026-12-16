


-- PROJECT PHOENIX — Phase 1 Supabase Review Migration (DO NOT AUTO-APPLY)
-- Non-destructive hardening, defense-in-depth privilege tightening, and index maintenance.
-- Review carefully before executing manually in the Supabase SQL Editor or via `supabase db push`.

-- 1. Defense-in-depth: remove anon privileges on student/catalog/job tables
revoke all on table public.student_profiles from anon;
revoke all on table public.projects from anon;
revoke all on table public.job_postings from anon;

-- 2. Index to support efficient cleanup of expired revoked session tokens
create index if not exists idx_revoked_sessions_expires_at
  on public.revoked_sessions (expires_at);

-- 3. Ensure adult-recruitment constraint matches Class 6-12 + age >= 18 rule explicitly
-- (Verify no existing rows violate before adding; current relational table check already matches)
comment on table public.phoenix_state is
  'Server-authoritative Phase 1 state document; accessed strictly via service_role on Next.js API routes.';

comment on table public.consent_records is
  'Consent audit log; student_id references public.student_profiles(id). Backfill student_profiles before requiring relational FK mirrors.';
