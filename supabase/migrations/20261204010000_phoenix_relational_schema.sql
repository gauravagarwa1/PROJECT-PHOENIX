-- PROJECT PHOENIX — Complete Normalized Production Schema & Row-Level Security
-- Migration: 20261204010000_phoenix_relational_schema.sql
-- Standards: lowercase snake_case identifiers, explicit FK indexes, strict RLS with (select auth.uid())

-- 1. Institutions
create table if not exists public.institutions (
  id text primary key,
  name text not null,
  type text not null default 'school_and_higher_ed',
  location text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Users & Roles
create table if not exists public.users (
  id text primary key,
  auth_user_id uuid unique,
  email text not null unique,
  password_hash text,
  full_name text not null,
  avatar_initials text,
  is_demo boolean not null default false,
  is_active boolean not null default true,
  institution_id text references public.institutions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  id bigint generated always as identity primary key,
  user_id text not null references public.users(id) on delete cascade,
  role text not null check (role in ('student', 'teacher', 'parent', 'counsellor', 'admin', 'recruiter')),
  granted_at timestamptz not null default now(),
  unique (user_id, role)
);

-- 3. Role-Specific Profiles
create table if not exists public.student_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  institution_id text references public.institutions(id) on delete set null,
  class_or_year text not null,
  section text,
  stage_id text not null check (stage_id in (
    'stage_1_6_8', 'stage_2_9_10', 'stage_3_11_12',
    'stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment'
  )),
  age integer not null check (age >= 10 and age <= 100),
  is_adult_eligible boolean not null default false,
  consent_recruiter_discovery boolean not null default false,
  stream text,
  degree text,
  specialization text,
  bio text,
  location text,
  overall_progress integer not null default 0 check (overall_progress >= 0 and overall_progress <= 100),
  completed_projects_count integer not null default 0,
  needs_guidance boolean not null default false,
  guidance_reason text,
  private_counsellor_notes text,
  target_career_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_minor_never_recruiter_eligible check (
    (age >= 18 and stage_id in ('stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment'))
    or (is_adult_eligible = false and consent_recruiter_discovery = false)
  ),
  constraint chk_consent_requires_adult check (
    is_adult_eligible = true or consent_recruiter_discovery = false
  )
);

create table if not exists public.teacher_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  institution_id text references public.institutions(id) on delete set null,
  department text not null,
  classes_handled text[] not null default '{}',
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.parent_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  relation text not null default 'Parent',
  child_student_id text not null references public.student_profiles(id) on delete cascade,
  verified_guardian boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.counsellor_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  institution_id text references public.institutions(id) on delete set null,
  specialization text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.institution_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  institution_id text references public.institutions(id) on delete set null,
  title text not null default 'Institution Administrator',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.recruiter_profiles (
  id text primary key,
  user_id text unique references public.users(id) on delete cascade,
  company_id text not null,
  company_name text not null,
  industry text,
  location text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Projects, Assignments, Submissions, AI Evaluations & Teacher Reviews
create table if not exists public.projects (
  id text primary key,
  title text not null,
  short_description text not null,
  description text not null,
  stage_id text not null,
  academic_level text not null,
  stream text,
  degree_track text,
  domain text not null,
  difficulty text not null check (difficulty in ('Beginner', 'Intermediate', 'Advanced', 'Industry')),
  estimated_hours integer not null default 8,
  rubric jsonb not null default '[]'::jsonb,
  skills text[] not null default '{}',
  is_industry_challenge boolean not null default false,
  company_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_assignments (
  id text primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  project_id text not null references public.projects(id) on delete cascade,
  assigned_by_teacher_id text references public.teacher_profiles(id) on delete set null,
  assigned_note text,
  deadline date,
  status text not null default 'not_started',
  completed_milestones text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, project_id)
);

create table if not exists public.project_submissions (
  id text primary key,
  assignment_id text not null references public.project_assignments(id) on delete cascade,
  student_id text not null references public.student_profiles(id) on delete cascade,
  project_id text not null references public.projects(id) on delete cascade,
  title text not null,
  summary text not null,
  approach text not null,
  deliverable_url text,
  artifact_notes text,
  reflection text,
  version integer not null default 1,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_evaluations (
  id text primary key,
  submission_id text not null references public.project_submissions(id) on delete cascade,
  provider text not null,
  model_name text,
  evaluation_version integer not null default 1,
  overall_score integer not null check (overall_score >= 0 and overall_score <= 100),
  criterion_scores jsonb not null,
  strengths text[] not null default '{}',
  weaknesses text[] not null default '{}',
  identified_mistakes text[] not null default '{}',
  improvement_suggestions text[] not null default '{}',
  rationale text,
  is_provisional boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.teacher_reviews (
  id text primary key,
  submission_id text not null references public.project_submissions(id) on delete cascade,
  teacher_id text not null references public.teacher_profiles(id) on delete cascade,
  decision text not null check (decision in ('approved', 'returned')),
  final_score integer not null check (final_score >= 0 and final_score <= 100),
  adjusted_scores jsonb,
  feedback text not null,
  reviewed_at timestamptz not null default now()
);

-- 5. Verified Skills, Portfolios, Certificates, Careers & Mentorship
create table if not exists public.verified_skills (
  id bigint generated always as identity primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  skill_name text not null,
  category text not null,
  level integer not null check (level >= 0 and level <= 100),
  verified_count integer not null default 0,
  last_verified_by_teacher_id text references public.teacher_profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (student_id, skill_name)
);

create table if not exists public.student_portfolios (
  id text primary key,
  student_id text not null unique references public.student_profiles(id) on delete cascade,
  headline text,
  is_public_share_enabled boolean not null default false,
  share_slug text unique,
  updated_at timestamptz not null default now()
);

create table if not exists public.certificates (
  id text primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  title text not null,
  issuer text not null,
  issue_date date not null,
  stage_label text not null,
  project_title text,
  skills_verified text[] not null default '{}',
  credential_code text not null unique,
  cert_type text not null check (cert_type in ('academic', 'industry', 'excellence')),
  issued_by_teacher_id text references public.teacher_profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.career_recommendations (
  id bigint generated always as identity primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  career_id text not null,
  match_percentage integer not null check (match_percentage >= 0 and match_percentage <= 100),
  explanation text not null,
  created_at timestamptz not null default now(),
  unique (student_id, career_id)
);

create table if not exists public.mentorship_requests (
  id text primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  mentor_id text not null,
  topic text not null,
  message text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'completed')),
  created_at timestamptz not null default now()
);

-- 6. Recruitment (Adult Consented Graduates Only)
create table if not exists public.job_postings (
  id text primary key,
  company_id text not null,
  company_name text not null,
  recruiter_id text references public.recruiter_profiles(id) on delete set null,
  title text not null,
  location text not null,
  work_mode text not null,
  employment_type text not null,
  salary_band text not null,
  description text not null,
  required_skills jsonb not null default '[]'::jsonb,
  eligible_degrees text[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'paused', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.job_applications (
  id text primary key,
  job_id text not null references public.job_postings(id) on delete cascade,
  candidate_id text not null references public.student_profiles(id) on delete cascade,
  status text not null check (status in ('applied', 'under_review', 'shortlisted', 'interview_scheduled', 'offer_extended', 'declined')),
  match_score integer not null check (match_score >= 0 and match_score <= 100),
  cover_note text,
  recruiter_notes text,
  applied_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, candidate_id)
);

create table if not exists public.interviews (
  id text primary key,
  application_id text not null references public.job_applications(id) on delete cascade,
  job_id text not null references public.job_postings(id) on delete cascade,
  candidate_id text not null references public.student_profiles(id) on delete cascade,
  scheduled_for timestamptz not null,
  mode text not null,
  interviewer text not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'rescheduled')),
  notes text,
  created_at timestamptz not null default now()
);

-- 7. Notifications, Consent Records, Session Revocation, Rate Limiting & Audit Logs
create table if not exists public.notifications (
  id text primary key,
  recipient_role text not null,
  recipient_profile_id text,
  title text not null,
  message text not null,
  category text not null,
  is_read boolean not null default false,
  action_href text,
  created_at timestamptz not null default now()
);

create table if not exists public.consent_records (
  id text primary key,
  student_id text not null references public.student_profiles(id) on delete cascade,
  consent_type text not null,
  granted boolean not null,
  actor_user_id text not null,
  ip_hash text,
  recorded_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id text primary key,
  actor_user_id text not null,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.revoked_sessions (
  jti text primary key,
  user_id text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz not null default now()
);

-- Indexes for query & RLS performance
create index if not exists idx_users_email on public.users (email);
create index if not exists idx_user_roles_user on public.user_roles (user_id);
create index if not exists idx_student_profiles_stage on public.student_profiles (stage_id);
create index if not exists idx_student_profiles_consent on public.student_profiles (is_adult_eligible, consent_recruiter_discovery);
create index if not exists idx_parent_child on public.parent_profiles (child_student_id);
create index if not exists idx_assignments_student on public.project_assignments (student_id);
create index if not exists idx_assignments_teacher on public.project_assignments (assigned_by_teacher_id);
create index if not exists idx_submissions_student on public.project_submissions (student_id);
create index if not exists idx_ai_eval_submission on public.ai_evaluations (submission_id);
create index if not exists idx_teacher_reviews_sub on public.teacher_reviews (submission_id);
create index if not exists idx_verified_skills_student on public.verified_skills (student_id);
create index if not exists idx_certificates_student on public.certificates (student_id);
create index if not exists idx_applications_job on public.job_applications (job_id);
create index if not exists idx_applications_candidate on public.job_applications (candidate_id);
create index if not exists idx_interviews_candidate on public.interviews (candidate_id);
create index if not exists idx_notifications_recipient on public.notifications (recipient_role, recipient_profile_id);
create index if not exists idx_consent_student on public.consent_records (student_id);
create index if not exists idx_audit_actor on public.audit_logs (actor_user_id, created_at desc);

-- Enable & Force RLS on every public table
do $$
declare
  tbl text;
begin
  for tbl in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('alter table public.%I force row level security;', tbl);
  end loop;
end $$;

-- Lock down sensitive auth/audit/revocation tables from anon & authenticated Data API roles
revoke all on table public.users from anon, authenticated;
revoke all on table public.revoked_sessions from anon, authenticated;
revoke all on table public.audit_logs from anon, authenticated;

-- Safe read policies for authenticated catalog & user-scoped views
drop policy if exists projects_select_authenticated on public.projects;
create policy projects_select_authenticated on public.projects
  for select to authenticated using (true);

drop policy if exists jobs_select_authenticated on public.job_postings;
create policy jobs_select_authenticated on public.job_postings
  for select to authenticated using (status = 'open');

-- Child-safety & consent-enforced policy on student_profiles
drop policy if exists student_profiles_select_self on public.student_profiles;
create policy student_profiles_select_self on public.student_profiles
  for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.id = user_id and u.auth_user_id = (select auth.uid())
    )
  );
