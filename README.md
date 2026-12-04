# PROJECT PHOENIX — Student Development, Career Discovery & Employment Ecosystem

**Discover. Develop. Demonstrate. Become.**

Project Phoenix is a multi-role full-stack educational and career development platform spanning **Class 6 through Graduation and Consent-Based Employment**, built with Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, Supabase PostgreSQL, and provider-independent AI evaluation.

**Live Production URL:** [phoenix-origin.vercel.app](https://phoenix-origin.vercel.app)  
**Source Repository:** [github.com/gauravagarwa1/PROJECT-PHOENIX](https://github.com/gauravagarwa1/PROJECT-PHOENIX)

---

## Architecture & Security Summary

See [docs/ARCHITECTURE_AND_SECURITY.md](docs/ARCHITECTURE_AND_SECURITY.md) for detailed API, RBAC, database, and AI documentation.

### Six Role-Scoped Portals
1. **Student Portal (`/student/*`):** Project library (29 seeded projects), milestones, drafts/submissions, provisional AI feedback, verified skills, interests, career discovery, skill gap analysis, higher-ed specializations, industry challenges & mentors, consent-gated job discovery (adults only), portfolio, and certificates.
2. **Teacher Portal (`/teacher/*`):** Authorized student roster, project assignments, submission review & final grading (approvals update verified skills and issue certificates), analytics, and feedback history.
3. **Parent Portal (`/parent/*`):** Linked child development timeline, project progress, skills/interests, teacher feedback, and annual report (private counsellor notes never exposed).
4. **Counsellor Portal (`/counsellor/*`):** Assigned student evidence profiles, private counselling notes, interest/skill assessments, non-coercive stream exploration, career pathways, and guidance meetings.
5. **Institution Admin Portal (`/admin/*`):** Institutional users, academic structure, project briefs, analytics, persistence status, and immutable security audit logs.
6. **Recruiter Portal (`/recruiter/*`):** Job management, consenting adult candidate discovery (school-age Class 6–12 minors strictly excluded at DB + API layers), match reports, applications, and interview scheduling.

### Authentication, RBAC & Privacy Safeguards
- **Salted `scrypt` password hashing** (`src/lib/auth.ts`) with password strength enforcement (8+ chars, upper, lower, digit).
- **HMAC-SHA256 signed `HttpOnly` session cookies** with unique `jti`, server-side **session revocation** on logout (`revoked_sessions`), and **login brute-force rate limiting** (`src/lib/rateLimit.ts`, 5 failures / 15 min → HTTP `429`).
- **Strict secret management:** Production requires `PHOENIX_AUTH_SECRET` (32+ chars) with zero hardcoded production fallback.
- **Scoped server-side RBAC (`src/lib/authorization.ts`) & edge guard (`src/middleware.ts`):** Unrestricted full-DB snapshot writes on `/api/phoenix` have been removed; every mutation runs through Zod-validated, role-verified actions with ownership checks and audit logging.
- **Child Safety:** School-age learners (`age < 18` or Class 6–12) cannot opt into recruitment discovery (enforced via Postgres `CHECK` constraints, server authorization, and `/api/candidates`).

### Live AI Evaluation (Provider-Independent)
- Implemented in `src/services/aiEvaluationService.ts` (`runAIEvaluationServer`).
- Supports `AI_PROVIDER=gemini` (`GEMINI_API_KEY`) or `AI_PROVIDER=openai` (`OPENAI_API_KEY`) with PII stripped from prompts and strict Zod validation (`aiProviderOutputSchema`).
- Falls back cleanly to a clearly labelled deterministic rubric evaluator (`deterministic_fallback`) when no AI API key is configured.
- All AI evaluations remain **provisional** until reviewed and approved by a human teacher.

---

## Environment Variables

Copy `.env.example` to `.env.local` for local runs, or configure in **Vercel → Project Settings → Environment Variables**:

| Variable | Required? | Purpose |
|---|---|---|
| `PHOENIX_AUTH_SECRET` | **Required in production** | 32+ char secret for HMAC-SHA256 session tokens |
| `NEXT_PUBLIC_SUPABASE_URL` | Required for Supabase | Supabase project URL (`https://<ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Required for Supabase | Supabase publishable/anon key |
| `SUPABASE_URL` | Required for server DB | Supabase project URL (server-only) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Required for server DB** | Server-only service-role/secret key (never expose in `NEXT_PUBLIC_*`) |
| `AI_PROVIDER` | Optional | `"gemini"` or `"openai"` |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Optional | API key for live AI rubric evaluation |
| `NEXT_PUBLIC_ENABLE_DEMO_AUTH` | Optional | `"true"` to show quick demo role cards in production |
| `PHOENIX_ADMIN_INVITE_CODE` | Optional | Invite code required to register new Admin accounts |
| `ALLOW_DEMO_RESET` | Optional | `"true"` to permit Admin demo-data reset in production |

---

## Supabase PostgreSQL Setup

Migrations in `supabase/migrations/`:
1. `20261204000000_phoenix_schema.sql` — `phoenix_state` server persistence table + RLS.
2. `20261204010000_phoenix_relational_schema.sql` — 27 normalized tables (`institutions`, `users`, `user_roles`, `student_profiles`, `teacher_profiles`, `parent_profiles`, `counsellor_profiles`, `institution_profiles`, `recruiter_profiles`, `projects`, `project_assignments`, `project_submissions`, `ai_evaluations`, `teacher_reviews`, `verified_skills`, `student_portfolios`, `certificates`, `career_recommendations`, `mentorship_requests`, `job_postings`, `job_applications`, `interviews`, `notifications`, `consent_records`, `audit_logs`, `revoked_sessions`) with RLS forced on every table and child-safety `CHECK` constraints.
3. `20261204020000_phoenix_fk_indexes_and_policies.sql` — Covering foreign-key indexes and restrictive client access policies.

---

## Run Locally & Test

```bash
# 1. Install dependencies
npm ci

# 2. Configure environment
cp .env.example .env.local
# Edit .env.local with your PHOENIX_AUTH_SECRET and Supabase keys

# 3. Run automated tests, typecheck, lint, and build
npm test
npx tsc --noEmit
npm run lint
npm run build

# 4. Start development or production server
npm run dev
# or: npm run start
```

---

## Vercel Deployment

1. Connect `gauravagarwa1/PROJECT-PHOENIX` in Vercel (or deploy via `npx vercel --prod`).
2. Add the environment variables from `.env.example` (especially `PHOENIX_AUTH_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and optional AI keys).
3. Disable Vercel Deployment Protection if external evaluators should access the live site without signing into Vercel.

---

## Browser screenshots

These screenshots were captured from the running Next.js application using Chromium/Playwright.

**Landing page**

![Project Phoenix landing page](docs/screenshots/01-phoenix-landing.png)

**Curriculum explorer**

![Project Phoenix curriculum explorer](docs/screenshots/02-curriculum-explorer.png)

**Demo role selector**

![Project Phoenix demo role selector](docs/screenshots/03-demo-role-selector.png)

**Student dashboard**

![Project Phoenix student dashboard](docs/screenshots/04-student-dashboard-demo.png)
