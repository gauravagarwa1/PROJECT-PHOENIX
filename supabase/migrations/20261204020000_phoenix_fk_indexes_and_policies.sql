-- PROJECT PHOENIX — Covering Foreign Key Indexes & Explicit RLS Policies
-- Resolves Supabase Performance Advisor (0001_unindexed_foreign_keys) & Security Advisor (0008_rls_enabled_no_policy)

create index if not exists idx_certificates_issued_by_teacher on public.certificates (issued_by_teacher_id);
create index if not exists idx_counsellor_profiles_inst on public.counsellor_profiles (institution_id);
create index if not exists idx_institution_profiles_inst on public.institution_profiles (institution_id);
create index if not exists idx_interviews_application on public.interviews (application_id);
create index if not exists idx_interviews_job on public.interviews (job_id);
create index if not exists idx_job_postings_recruiter on public.job_postings (recruiter_id);
create index if not exists idx_mentorship_requests_student on public.mentorship_requests (student_id);
create index if not exists idx_project_assignments_project on public.project_assignments (project_id);
create index if not exists idx_project_submissions_assignment on public.project_submissions (assignment_id);
create index if not exists idx_project_submissions_project on public.project_submissions (project_id);
create index if not exists idx_student_profiles_inst on public.student_profiles (institution_id);
create index if not exists idx_teacher_profiles_inst on public.teacher_profiles (institution_id);
create index if not exists idx_teacher_reviews_teacher on public.teacher_reviews (teacher_id);
create index if not exists idx_users_institution on public.users (institution_id);
create index if not exists idx_verified_skills_teacher on public.verified_skills (last_verified_by_teacher_id);

-- Explicit deny-direct-client policies for server-mediated tables (service_role / server secret bypasses RLS cleanly)
do $$
declare
  server_only_tables text[] := array[
    'phoenix_state', 'users', 'user_roles', 'revoked_sessions', 'audit_logs',
    'consent_records', 'institutions', 'teacher_profiles', 'parent_profiles',
    'counsellor_profiles', 'institution_profiles', 'recruiter_profiles',
    'project_assignments', 'project_submissions', 'ai_evaluations',
    'teacher_reviews', 'verified_skills', 'student_portfolios',
    'certificates', 'career_recommendations', 'mentorship_requests',
    'job_applications', 'interviews', 'notifications'
  ];
  t text;
begin
  foreach t in array server_only_tables
  loop
    execute format('drop policy if exists server_only_deny_clients on public.%I;', t);
    execute format(
      'create policy server_only_deny_clients on public.%I as restrictive for all to anon, authenticated using (false) with check (false);',
      t
    );
  end loop;
end $$;
