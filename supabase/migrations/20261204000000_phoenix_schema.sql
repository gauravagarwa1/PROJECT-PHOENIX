-- PROJECT PHOENIX — Production PostgreSQL Schema & Row-Level Security
-- Authored following Supabase Postgres Best Practices:
-- 1. Lowercase snake_case identifiers everywhere
-- 2. RLS enabled & forced on all public tables
-- 3. Explicit `TO authenticated` / ownership predicates wrapped in `(select auth.uid())`
-- 4. Foreign key & lookup indexes for query performance

-- 1. Server-authoritative state table (accessed strictly by server-side secret/service_role client)
create table if not exists public.phoenix_state (
  id text primary key,
  revision bigint not null default 1,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.phoenix_state enable row level security;
alter table public.phoenix_state force row level security;

-- Lock down direct public/anon/authenticated Data API access to `phoenix_state`
-- because it contains serialized account metadata; server routes mediate access safely.
revoke all on table public.phoenix_state from anon, authenticated;

-- 2. Normalized relational tables for multi-tenant Supabase deployments
create table if not exists public.phoenix_profiles (
  id text primary key,
  auth_user_id uuid unique,
  email text not null unique,
  role text not null check (role in ('student', 'teacher', 'parent', 'counsellor', 'admin', 'recruiter')),
  full_name text not null,
  class_or_year text,
  stage_id text,
  age integer,
  is_adult_eligible boolean not null default false,
  consent_recruiter_discovery boolean not null default false,
  institution text not null default 'Phoenix International School',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists phoenix_profiles_auth_user_idx on public.phoenix_profiles (auth_user_id);
create index if not exists phoenix_profiles_role_idx on public.phoenix_profiles (role);
create index if not exists phoenix_profiles_recruiter_pool_idx
  on public.phoenix_profiles (is_adult_eligible, consent_recruiter_discovery)
  where is_adult_eligible = true and consent_recruiter_discovery = true;

alter table public.phoenix_profiles enable row level security;
alter table public.phoenix_profiles force row level security;

create policy phoenix_profiles_select_own on public.phoenix_profiles
  for select
  to authenticated
  using ((select auth.uid()) = auth_user_id);

create policy phoenix_profiles_update_own on public.phoenix_profiles
  for update
  to authenticated
  using ((select auth.uid()) = auth_user_id)
  with check (
    (select auth.uid()) = auth_user_id
    and (is_adult_eligible = true or consent_recruiter_discovery = false)
  );

-- 3. Student project submissions & teacher evaluations
create table if not exists public.phoenix_submissions (
  id text primary key,
  student_profile_id text not null references public.phoenix_profiles(id) on delete cascade,
  project_id text not null,
  status text not null check (status in ('not_started', 'in_progress', 'draft', 'submitted', 'ai_evaluated', 'returned', 'approved')),
  submission_payload jsonb,
  ai_report jsonb,
  teacher_review jsonb,
  deadline date,
  updated_at timestamptz not null default now()
);

create index if not exists phoenix_submissions_student_idx on public.phoenix_submissions (student_profile_id);
create index if not exists phoenix_submissions_status_idx on public.phoenix_submissions (status);

alter table public.phoenix_submissions enable row level security;
alter table public.phoenix_submissions force row level security;

create policy phoenix_submissions_select_own on public.phoenix_submissions
  for select
  to authenticated
  using (
    exists (
      select 1 from public.phoenix_profiles p
      where p.id = student_profile_id
        and p.auth_user_id = (select auth.uid())
    )
  );

create policy phoenix_submissions_upsert_own on public.phoenix_submissions
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.phoenix_profiles p
      where p.id = student_profile_id
        and p.auth_user_id = (select auth.uid())
    )
  );
