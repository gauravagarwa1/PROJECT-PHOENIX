# PROJECT PHOENIX — Production Implementation Roadmap (Phase 0 -> Go-Live)

**Constraint Summary:** Preserve Next.js 15 / React 19 / TypeScript / Tailwind CSS architecture, UI design language, and all 6 portals while eliminating the monolithic `phoenix_state` JSON bottleneck, fixing multi-tenant security/IDOR gaps, completing incomplete portal workflows, and moving live storage to Supabase PostgreSQL + Supabase Storage.

---

## Phase 1: Critical Security, Auth Hardening & Tenancy Fixes
**Estimated Complexity:** **Medium** (2–3 focused iterations)  
**Priority:** Immediate (must precede relational data migration & public onboarding)

### Objectives & File Targets
1. **Eliminate Client-Bundled Demo Secrets (`SEC-01`):**
   - Modify `src/context/PhoenixContext.tsx`: remove `createSeedDatabase()` initial client state import; initialize with a minimal empty `PhoenixDatabase` skeleton until `/api/phoenix` / `/api/auth/me` responds.
   - Expose safe non-PII public counts/metadata for `/login` (`demoAuthEnabled`, optional aggregate counts) via `/api/health` or lightweight auth metadata endpoint.
2. **Fix Cross-Tenant & Ownership Vulnerabilities (`SEC-03`, `SEC-04`, `SEC-06`, `SEC-07`):**
   - `src/app/api/auth/admin-reset-link/route.ts`: enforce institution boundary (`actorAccount.institution === targetAccount.institution`) and remove raw token return from Admin JSON when email dispatch is configured (or gate under explicit institutional audit workflow).
   - `src/app/api/auth/register/route.ts`: require mandatory `PHOENIX_ADMIN_INVITE_CODE` for admin signup in production; block unverified auto-linking for `parent` accounts (`SEC-02`) by introducing a student/admin-issued Guardian Invite Code or pending verification state; fix parent registration to populate `matchedChild.parentId`.
   - `src/app/api/phoenix/route.ts`: enforce ownership checks on `toggle_job_status`, `update_interview`, `create_job`, and `complete_meeting`; scope `mark_notif_read`, `dismiss_notif`, and `mark_all_notifs_read` strictly by `recipientProfileId === actor.linkedProfileId`.
   - `src/lib/auth.ts` + `src/lib/authorization.ts` + `reset-password/route.ts` + `change-password/route.ts`: store `passwordUpdatedAt` on accounts and reject tokens issued prior to `passwordUpdatedAt`; fix `clearFailedLogins` key mismatch on reset.
3. **Hardening Rate Limiting, URL Validation & Edge Auth (`SEC-05`, `SEC-08`, `SEC-11`):**
   - Add Web Crypto HMAC signature/expiry check inside `src/middleware.ts`.
   - Enforce `http(s)://` URL schema check on `deliverableUrl` in `src/app/api/phoenix/route.ts` & `src/app/api/evaluate/route.ts`.
   - Stop calling full `writeServerDb()` on failed logins in `src/app/api/auth/login/route.ts` (insert directly to `audit_logs`).

---

## Phase 2: Database Migration from `phoenix_state` JSONB to Normalized Supabase PostgreSQL
**Estimated Complexity:** **High** (Largest architectural upgrade)  
**Prerequisites:** Non-destructive backfill migration from existing `public.phoenix_state` row (`revision = 100`) into normalized tables; zero data loss.

### Required Database Schema Updates (1 New Incremental Migration)
Review existing 27 tables in `supabase/migrations/20261204010000_phoenix_relational_schema.sql` and add missing relational tables/columns **without duplicating existing tables**:
1. Alter `public.student_profiles`: add `roll_number text`, `resume_headline text`, `badges text[] default '{}'`, `streak_days integer not null default 0`.
2. Add missing normalized tables (all with `ENABLE + FORCE ROW LEVEL SECURITY`, FK indexes, and restrictive client policies):
   - `public.student_teacher_links` (`student_id`, `teacher_id`, `assigned_at`) — replaces `student.teacherIds` array cleanly & enables Teacher/Admin student assignment!
   - `public.student_counsellor_links` / `counsellor_id` FK on `student_profiles` + isolated `public.counsellor_notes` (moves `private_counsellor_notes` out of `student_profiles` for cleaner defense-in-depth).
   - `public.parent_teacher_messages` (`id`, `student_id`, `parent_id`, `teacher_id`, `sender_role`, `subject`, `message`, `read_by_teacher`, `read_by_parent`, `created_at`).
   - `public.password_resets` (`id`, `account_id`, `email`, `token_hash`, `delivery_method`, `expires_at`, `used_at`, `created_at`).
   - `public.login_rate_limits` (`rate_key` PK, `failures_count`, `window_started_at`, `blocked_until`) — eliminates Serverless cold-start bypass of in-memory `rateLimit.ts`.
   - `public.student_interests` (`student_id`, `domain`, `score`, `projects_completed`, `trend`).
   - `public.student_timeline_events` (`id`, `student_id`, `stage_id`, `event_date`, `title`, `description`, `event_type`).
   - `public.guidance_meetings` (`id`, `student_id`, `counsellor_id`, `title`, `scheduled_date`, `focus_area`, `status`, `summary_notes`).
   - `public.career_prep_progress` (`student_id` PK, `completed_assessments`, `completed_mock_interviews`, `aptitude_score`, `communication_score`, `resume_summary`, `completed_course_ids`, `resume_updated_at`).
   - `public.companies` & `public.mentors` & `public.careers` & `public.specializations` (or keep curated reference catalogs in code + DB sync).

### Backend Refactoring Targets
- Write an idempotent one-time backfill script (`scripts/backfill-phoenix-relational.ts`) to migrate existing `phoenix_state` JSON accounts, students, teachers, parents, projects, submissions, reviews, certificates, jobs, applications, and consent records safely into normalized rows.
- Refactor `src/lib/serverDb.ts`, `src/lib/authorization.ts`, `src/app/api/auth/*`, and `src/app/api/phoenix/route.ts` to execute **targeted row-level PostgreSQL reads/writes** via `supabaseAdmin` instead of loading/overwriting the entire 200KB JSON blob.
- Update `src/lib/serverDb.ts` & `src/app/api/events/route.ts`: move away from `globalThis` memory cache and emit lightweight revision/Postgres change notifications (or Supabase Realtime / scoped poll).
- Fix region latency: either configure Vercel `regions` in `vercel.json` / project settings to `bom1` (Mumbai, matching Supabase `ap-south-1`) or co-locate functions with the database.

---

## Phase 3: Domain Workflows, Null-Safety & Bug Fixes Across All 6 Portals
**Estimated Complexity:** **Medium**

### Specific Bug Fixes by Portal
1. **Landing & Shared Components:**
   - `src/app/page.tsx`: `await quickLoginRole("student")` before navigation; hide/route Quick Demo to `/login` when demo mode is off; update footer wording to reflect live persistence.
   - `src/components/ui/MotionPrimitives.tsx`: add `Escape` key handler & `aria-labelledby` to `ModalShell`.
   - `src/components/layout/PortalShell.tsx`: add click-outside & `Escape` handlers to Notification popover; remove unused `supabaseAdapter.ts`.
   - `src/lib/studentHelpers.ts`: make `getActiveStudent/Teacher/Parent/Counsellor` explicitly return `| undefined` and handle missing profiles cleanly across all portal routes without `TypeError`.
2. **Student Portal:**
   - `src/app/student/submit/[id]/page.tsx`: await `saveOrSubmitProject` server completion inside the modal (no premature "done" state if API returns an error), update modal copy dynamically based on `aiEngineMode` (`live_ai` vs `deterministic_fallback`), and enforce safe URL schema on `deliverableUrl`.
   - `src/app/student/portfolio/page.tsx` + new `/portfolio/[slug]/page.tsx`: wire public portfolio sharing toggle & slug backed by `public.student_portfolios`.
   - Deduplicate `POST /api/evaluate` (either have `submit/[id]` call `/api/evaluate` or consolidate cleanly).
3. **Teacher Portal:**
   - `src/app/teacher/submissions/page.tsx`: read `?focus=` query parameter cleanly from `window.location.search`; add explicit feedback validation message; null-guard `teacher`.
   - `src/app/teacher/assignments/page.tsx`: remove hardcoded `"stu-aarav"` / `"proj-cs-pathfinder"` defaults; populate from active `db.students` & `db.projects`; add `<EmptyState>` when no students are assigned.
   - `src/app/teacher/feedback/page.tsx`: add `<EmptyState>`.
4. **Parent Portal:**
   - `src/app/parent/report/page.tsx`: **delete hardcoded Aarav Sharma strings** (`areasForImprovement`, `suggestedActivities`) and derive improvement notes and next suggested projects dynamically from `child`'s returned/missing rubric skills, `computeSkillGapReport`, and `guidanceMeetings`.
   - `src/app/parent/development/page.tsx`, `projects/page.tsx`, `skills/page.tsx`, `feedback/page.tsx`: add `<EmptyState>` components for clean-slate students.
5. **Counsellor Portal:**
   - `src/app/counsellor/meetings/page.tsx`: remove hardcoded default `"stu-aarav"` and hardcoded completion note; add modal/input for counsellor's actual meeting summary notes; add `<EmptyState>`.
   - `src/app/counsellor/reports/page.tsx`: add `<EmptyState>`.
6. **Institution Admin Portal:**
   - `src/app/admin/students/page.tsx`: remove hardcoded `"Phoenix International School"`, `"tea-meera"`, and fake `overallProgress: 20`; inherit admin's institution and create linked `users` account (or pending invite token).
   - `src/app/admin/teachers/page.tsx`: convert from view-only cards into active **Teacher Management** (create/invite teacher, edit `classesHandled`, **assign teachers & counsellors to students** so newly registered parents/teachers connect cleanly!).
   - `src/app/admin/analytics/page.tsx`: **replace hardcoded `trendData` (`Jul`–`Dec`)** with real time-series aggregation derived from `studentProjects.updatedAt` / `submittedAt` and `reviewedAt` respecting `stageFilter`.
   - `src/app/admin/structure/page.tsx`: show real institution class/section student counts alongside stage tracks.
7. **Recruiter Portal:**
   - `src/app/recruiter/jobs/page.tsx`: derive `companyId` & `companyName` from logged-in `recruiter_profiles` instead of hardcoding `comp-novapay` / `"NovaPay Labs"`; add `<EmptyState>`.
   - `src/app/recruiter/candidates/page.tsx` & `candidates/[id]/page.tsx`: guard `activeJob` when `db.jobs.length === 0` (render candidate skills/projects gracefully with an `"Add a job posting to score match"` prompt instead of crashing); link `/api/candidates` cleanly or deprecate duplicate route; fix `applicationId` linkage bug on interview scheduling & rename `"Confirm Demo Interview"` -> `"Schedule Interview"`.
   - `src/app/recruiter/applications/page.tsx` & `interviews/page.tsx`: add `<EmptyState>` and editable interview completion notes.

---

## 4. Phase 4: Real File Uploads (Supabase Storage), Live AI Hardening & Production Polish
**Estimated Complexity:** **Medium**

1. **Supabase Storage for Student Submission Artifacts:**
   - Create a private Supabase Storage bucket (`project-artifacts`) with signed upload/download URL API route (`/api/artifacts/upload-url`), size/MIME validation (PDF, PNG, JPEG, CSV, ZIP <= 10 MB), and teacher/recruiter-scoped signed read access (strictly honoring child-safety & consent gates).
2. **AI Evaluation Enhancements (`src/services/aiEvaluationService.ts`):**
   - Pass `project.submissionRequirements` and milestone completion context into `buildSanitizedEvaluationPrompt`.
   - Expose AI evaluation history switcher in `student/ai-feedback/page.tsx` & `teacher/submissions/page.tsx` backed by `public.ai_evaluations`.
   - Configure `GEMINI_API_KEY` or `OPENAI_API_KEY` in Vercel to validate live AI responses end-to-end (retaining `deterministic_fallback` if unset).
3. **Resilience & CI Alignment:**
   - Update `.github/workflows/capture-screenshots.yml` with non-prod ephemeral flags (`PHOENIX_ALLOW_EPHEMERAL_STORAGE=true`, test secret) or run `next dev` so automated screenshot captures succeed cleanly on pushes to `main`.

---

## 5. Phase 5: Comprehensive End-to-End Testing & Deployment Verification
**Estimated Complexity:** **Low–Medium**

1. Expand Vitest integration suites (`src/__tests__/`) to cover:
   - Relational Supabase repository read/write & concurrency checks
   - Cross-tenant admin isolation & guardian verification
   - Recruiter company ownership, empty-job rendering, notification scoping
   - Parent Annual Report dynamic output (zero leaked seed strings)
2. Add authenticated Playwright end-to-end tests covering Student submission -> AI feedback -> Teacher approval -> Certificate/Skill sync -> Parent report -> Consented Graduate Job Discovery -> Recruiter pipeline.
3. Run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, verify Supabase Advisors (`0` security lints, active index scans), and validate live Vercel deployment across all 6 portals.
