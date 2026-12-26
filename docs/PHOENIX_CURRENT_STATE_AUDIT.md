# PROJECT PHOENIX — Current State Technical Audit (Phase 0)

**Audit Date:** 2026-12-25  
**Repository:** `gauravagarwa1/PROJECT-PHOENIX`  
**Live Deployment:** `https://phoenix-origin.vercel.app/` (Vercel Deployment `dpl_672Ehnrf3PVE991sEWEAm69Pfb2S`, commit `ee640a9`, `READY`)  
**Scope:** Read-only code, architecture, database, API, security, UX, and deployment inspection across the complete codebase. No runtime code or database records were modified.

---

## 1. Executive Summary & Overall Architecture

Project Phoenix is currently a **Next.js 15 App Router + React 19 + TypeScript + Tailwind CSS** monolithic full-stack web application backed by **Supabase PostgreSQL**. While the project includes a 27-table normalized SQL schema (`supabase/migrations/*`) and a full multi-role UI spanning 6 portals (`73` compiled routes), the **live runtime architecture operates as a single-document JSON store (`public.phoenix_state`) synchronized through one primary endpoint (`GET/POST /api/phoenix`) and cached in browser `React Context` / `localStorage`**.

### Current Runtime Stack & Verified Metrics
- **Framework:** Next.js `15.5.29` (App Router), React `19.0.0`, TypeScript `5.8.2`, Tailwind CSS `3.4.17`
- **Libraries:** Framer Motion `12.4.7`, Recharts `2.15.1`, React Hook Form `7.54.2`, Zod `3.24.2`, `@supabase/supabase-js` `2.120.0`, Vitest `5.1.2`
- **Verification Baseline (verified pre-audit on clean build):**
  - `npx tsc --noEmit`: 0 errors
  - `npm run lint`: 0 warnings or errors
  - `npm test`: 4 test files passed, `42 passed (42)` tests
  - `npm run build`: Compiled 59 static pages + dynamic/API routes (`Middleware` `34.2 kB`)
- **Hosting Topology Mismatch:**
  - **Vercel (`prj_qQyMn9XJROsEpReeZTU3rspCnXZ3`):** Serverless functions deployed in `iad1` (US East), Node `26.x`, SSO protection enabled on `.vercel.app` previews (`all_except_custom_domains`).
  - **Supabase (`fiqfszrqwyjngkolcdoy`):** PostgreSQL `17.12.0.002` hosted in `ap-south-1` (Mumbai, India). Every `readServerDb()` and `writeServerDb()` traverses US East ↔ India carrying the entire ecosystem JSON payload.

---

## 2. Database & Persistence Audit (Actual Supabase State)

Live read-only inspection via Supabase MCP (`list_tables`, `list_migrations`, `get_advisors`, `execute_sql`) verified the following production database state:

| Metric / Object | Verified State in Live Supabase | Notes |
|---|---|---|
| Applied Migrations | 5 migrations (`20261204171332` through `20261216092211`) | Matches files in `supabase/migrations/` |
| Security Advisors | `0` lints | RLS enabled & forced on all tables; `anon`/`authenticated` restricted |
| Performance Advisors | `34` `unused_index` INFO lints | Every FK/lookup index on normalized tables has never been scanned |
| `public.phoenix_state` | **1 row** (`max(revision) = 100`) | **Actual active runtime storage for 100% of app data** |
| `public.audit_logs` | **97 rows** | Receives best-effort mirror upserts from `writeServerDb()` & `login/route.ts` |
| `public.users`, `student_profiles`, `projects`, `project_submissions`, `consent_records`, `revoked_sessions`, `verified_skills`, `job_postings`, `job_applications`, `interviews`, `notifications`, `certificates`, etc. | **0 rows across every normalized relational table** | Migrations exist on paper, but **zero core runtime reads or writes target these tables** |

### Specific Database & Schema Inconsistencies Found
1. **Single-Row JSON Overwrite & Lost Update Race (`src/lib/serverDb.ts`):**
   - `readServerDb()` selects the entire `payload` JSONB from `phoenix_state` (`WHERE id = 'main'`) and caches it in `globalStore.__phoenixDbCache`.
   - `writeServerDb()` upserts `id = 'main'` with `revision: baseRevision + 1` **without** an atomic PostgreSQL transaction or optimistic `WHERE revision = $expected` guard. Two concurrent mutations (e.g., Student submitting a project while Teacher grades another) silently overwrite one another.
2. **Broken Auxiliary Relational Mirroring (`src/lib/serverDb.ts:225-248`):**
   - `writeServerDb()` attempts an auxiliary upsert to `public.consent_records` only if a row exists in `public.student_profiles`. Because `student_profiles` has `0` rows, relational consent mirroring **silently no-ops on every consent toggle**.
3. **Missing Normalized Tables for Implemented App Features (`supabase/migrations/20261204010000_phoenix_relational_schema.sql`):**
   - Implemented in TypeScript (`src/types/phoenix.ts`) & `POST /api/phoenix`, but **missing from SQL schema**:
     - `parent_teacher_messages` (`ParentTeacherMessage`)
     - `password_resets` (`PasswordResetRecord`)
     - `student_interests`, `student_timeline_events`, `guidance_meetings`, `career_prep_progress`, `companies`, `mentors`
   - Columns present in `StudentProfile` (`rollNumber`, `resumeHeadline`, `badges`, `streakDays`) do not exist in `public.student_profiles`.
   - `private_counsellor_notes` sits as a nullable column directly on `public.student_profiles` rather than an access-isolated `counsellor_notes` table.
4. **Inconsistent Demo Reset Behavior (`src/app/api/phoenix/route.ts:1020`):**
   - `case "reset"` calls `PhoenixRepository.resetDemoData()` instead of `resetServerDb()` from `src/lib/serverDb.ts`. `PhoenixRepository.resetDemoData()` calls `createSeedDatabase()` without tagging `accounts` with `isDemo: true, isActive: true` or initializing `revokedSessions` / `consentRecords` arrays cleanly (and attempts a pointless client `localStorage` write on the server).
5. **No Server-Side Binary File Storage:**
   - Despite submission forms referencing `"Included Artifacts & Files Note"` and `"Deliverable / Prototype URL"`, zero `supabase.storage` buckets or upload routes exist. The only `<input type="file">` in the entire app is `DataManagementPanel` (`src/components/ui/PhoenixUI.tsx:255`) for local JSON backup import.

---

## 3. Codebase Structural Audit: Dead Code, Duplicate Paths & Broken Links

### Unused / Dead Code & Duplicate API Paths
1. **`src/services/supabaseAdapter.ts` (`SupabasePersistenceAdapter`)** — **100% unused**; zero imports anywhere in `src/`.
2. **`POST /api/evaluate` (`src/app/api/evaluate/route.ts`)** — **Unused by the frontend** (only imported in `src/__tests__/supabaseAndSecurity.test.ts`). Student submission triggers AI evaluation inside `POST /api/phoenix` (`action: "save_or_submit"`).
3. **`GET /api/candidates` (`src/app/api/candidates/route.ts`)** — **Unused by the frontend** (only imported in tests). Recruiter candidate pages filter `db.students` returned from `GET /api/phoenix`.
4. **Next.js Server Actions** — None used (`0` occurrences of `"use server"`). All mutations funnel through `/api/phoenix` and `/api/auth/*`.

### Broken Workflows, Hardcoded Demo Leaks & Runtime Crash Vectors
1. **`src/app/teacher/submissions/page.tsx` ignores `?focus=` link:** Teacher Overview (`src/app/teacher/page.tsx:121`) links to `/teacher/submissions?focus=${sp.id}`, but `TeacherSubmissionsPage` never reads `focus` from query parameters and always defaults to the first `ai_evaluated` submission.
2. **`src/app/page.tsx:119` (`Quick Demo` race condition):** `handleInstantDemo` calls `quickLoginRole("student")` without `await` before `router.push("/student")`, racing against `src/middleware.ts` cookie check and failing silently when `NEXT_PUBLIC_ENABLE_DEMO_AUTH=false`.
3. **`src/app/parent/report/page.tsx:31-40` (Hardcoded Demo Content):** `areasForImprovement` and `suggestedActivities` contain hardcoded text referencing `"Solar Audit"`, `"Neighborhood Kirana Digital Inventory Prototype"`, `"Dr. Kavita Rao's Dec 6 Stream Evidence Review"`, and `"VerdantGrid Energy"` for **every registered parent**, even brand-new real families.
4. **`src/app/admin/analytics/page.tsx:30-37` (Static Mock Chart Data):** `trendData` (`Jul` through `Dec`) is a hardcoded array that completely ignores live DB records and `stageFilter`.
5. **`src/app/recruiter/jobs/page.tsx:60-61` (Hardcoded Company on Job Creation):** `onSubmit` hardcodes `companyId: "comp-novapay"` and `companyName: "NovaPay Labs"`. Newly registered recruiters posting jobs create jobs owned by NovaPay Labs, which `scopeDatabaseForActor` then hides from their own scoped dashboard.
6. **`src/app/recruiter/candidates/page.tsx:23` & `candidates/[id]/page.tsx:52` (Null Crash on Empty Jobs):** `computeCandidateJobMatch(cand, activeJob, db.studentProjects)` crashes with `TypeError: Cannot read properties of undefined (reading 'requiredSkills')` if a new non-demo recruiter opens Candidate Discovery before creating a job (`db.jobs.length === 0`).
7. **Broken Foreign Key in `recruiter/candidates/[id]/page.tsx:56-70`:** `handleScheduleInterview` creates a local `app-${Date.now()}` ID after firing an un-awaited `updateApplicationStatus()`, while the server generates its own `app-${Date.now()}` timestamp — leaving `interview.applicationId` orphaned.
8. **Parent Notification & Messaging Gaps on New Accounts:**
   - `POST /api/auth/register` creates a `parent_profiles` entry (`childStudentId`) but fails to set `student.parentId`, so teacher approval notifications (`phoenixRepository.ts:488`) never fire for newly registered parents.
   - `POST /api/auth/register` initializes newly registered students with `teacherIds: []` and teachers with `classesHandled: []`. Because `scopeDatabaseForActor` only exposes teachers matching `student.teacherIds`, newly registered parents see an **empty teacher dropdown** on `/parent/messages`, and **no UI exists in Admin Portal** to link teachers or counsellors to students.
9. **`src/app/admin/students/page.tsx:61-68` (Hardcoded Enrollment Defaults):** Enrolling a student via Admin modal hardcodes `institution: "Phoenix International School"`, `teacherIds: ["tea-meera"]`, fake initial skill/interest progress (`overallProgress: 20`), and creates no auth login account (`DemoAccount`).
10. **`src/app/student/submit/[id]/page.tsx:105-128` (Un-awaited Async UI Modal):** Animates 5 fake timed stages (`520ms * 5`), sets `evalDone = true`, and navigates to AI Feedback **without awaiting** the `/api/phoenix` response or surfacing HTTP/AI failures. Modal title still reads `"(Demo Simulation)"`.
11. **`src/app/counsellor/meetings/page.tsx:17,117` & `recruiter/interviews/page.tsx:39`:** Hardcode fixed completion notes without user input forms.
12. **Client-Side Empty-Array Unhandled Pages:** `src/lib/studentHelpers.ts` (`getActiveStudent`, `getActiveTeacher`, `getActiveParent`, `getActiveCounsellor`) returns `undefined` when arrays are empty. Teacher Overview (`teacher/page.tsx`) uses optional chaining cleanly, whereas `teacher/assignments/page.tsx`, `teacher/submissions/page.tsx`, and most Student subpages (`journey`, `projects`, `my-projects`, `submit`, `skills`, `interests`, `careers`, `skill-gap`, `recommendations`, `industry`, `jobs`, `portfolio`, `certificates`, `settings`) assume `student` / `teacher` is always defined.
13. **Client-Bundled Seed Secrets & Outdated Copy:**
    - `PhoenixContext.tsx` and `PhoenixRepository.ts` import `createSeedDatabase()` into client JS bundles (`Phoenix123` plain-text credentials & sample counsellor notes ship to browsers).
    - `/login` displays `"0 Registered + 6 Demo Sandbox Accounts"` pre-login because it counts `db.accounts` before `/api/phoenix` authenticates.
    - Landing footer (`src/app/page.tsx:478`) still claims `"Competition Demonstration Build · Browser Local Persistence"`.
14. **CI Workflow Breakage (`.github/workflows/capture-screenshots.yml`):** Runs `npm run build && npm run start` in GitHub Actions without `PHOENIX_AUTH_SECRET` or `SUPABASE_*`, causing `scripts/capture-screenshots.mjs` `Instant Enter` login to fail with `503` in production mode.

---

## 4. UI / UX, Accessibility, Responsiveness & Performance Audit

### Missing Empty & Error States
Pages that render blank containers or lack `<EmptyState>` when arrays are empty (notably for freshly registered real accounts):
- `teacher/assignments/page.tsx` (empty `assignedList` & empty `db.students`)
- `teacher/feedback/page.tsx` (`reviewed.length === 0`)
- `parent/development/page.tsx` (`child.timeline.length === 0`), `parent/projects/page.tsx` (`items.length === 0`), `parent/skills/page.tsx` (`skills.length === 0`), `parent/feedback/page.tsx` (`reviewed.length === 0`)
- `counsellor/meetings/page.tsx` (`guidanceMeetings.length === 0`), `counsellor/reports/page.tsx` (`db.students.length === 0`)
- `admin/teachers/page.tsx`, `admin/projects/page.tsx`, `admin/analytics/page.tsx`
- `recruiter/jobs/page.tsx`, `recruiter/applications/page.tsx`, `recruiter/interviews/page.tsx`
- `student/higher-ed/page.tsx` & `student/industry/page.tsx` (partner/mentor empty states if custom tenant has 0 partner data)

### Accessibility & Interaction Gaps
- **`ModalShell` (`src/components/ui/MotionPrimitives.tsx:183`):** Missing `Escape` key handler, `aria-labelledby`, focus trap, and initial focus management.
- **Notification Popover (`src/components/layout/PortalShell.tsx:660`):** Lacks outside-click and `Escape` dismissal.
- **Icon-Only Buttons & Form Labels:** Forms across `teacher/assignments`, `submit/[id]`, `admin/students`, `recruiter/jobs`, `student/settings` rely on sibling `<label>` tags without `htmlFor`/`id` association on most inputs.
- **Toast Error Handling:** `PhoenixContext` fires all mutations with `void sendScopedOperation(...)` (except `sendParentTeacherMessage`), so forms like `teacher/assignments`, `recruiter/jobs`, and `submit/[id]` reset or advance optimistically even when an API request fails!

### Performance Bottlenecks
1. **Full Payload Transfer & Rewrite:** Every mutation calls `writeServerDb(nextDb)` rewriting the entire 29-project + users + submissions JSONB document to `ap-south-1` Supabase from `iad1` Vercel and returning the full scoped `db` in every POST response.
2. **Failed Login DB Rewrite:** Failed logins call `writeServerDb` purely to append one audit log entry to the monolithic JSON blob.
3. **SSE Single-Instance Limitation (`/api/events`):** `subscribeToDbUpdates()` uses in-memory `globalThis`, so cross-Lambda real-time notifications rely on the 30-second HTTP poll (`refreshFromServer()`).
4. **Client JS Bundle Bloat:** `src/data/seedDatabase.ts` (1,238 lines) + `seedProjects.ts` + `seedCatalog.ts` are bundled inside `PhoenixProvider` for initial client state.
