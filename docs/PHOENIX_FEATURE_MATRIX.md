# PROJECT PHOENIX — Complete Feature & Route Inventory Matrix (Phase 0)

Every route, portal feature, API handler, and integration in the codebase is classified using observed source files and live database behavior—not page existence alone.

**Classification Key:**
- **Working**: Functional end-to-end with server persistence, RBAC, validation, and dynamic state.
- **Partially Implemented**: Core UI/API exists, but suffers from broken links, hardcoded defaults, missing empty/error handling, or incomplete multi-user workflows.
- **UI Demonstration Only**: Static UI/hardcoded arrays without live backend state or mutations.
- **Missing Backend Integration**: Backend logic/DB schema exists independently or UI bypasses dedicated API/tables (e.g. relational PostgreSQL tables).
- **Duplicate Functionality**: Overlapping endpoints/components serving the same flow.
- **Broken or Inaccessible**: Fails at runtime on real/new-account data or broken cross-portal flows.

---

## 1. Public & Authentication Pages

| Route | Key Source File(s) | Status | Observed Implementation Details |
|---|---|---|---|
| `/` | `src/app/page.tsx` | **Partially Implemented** | Interactive 6-stage journey & stakeholder tabs work. **Bug:** `Quick Demo` button calls un-awaited `quickLoginRole("student")` before `router.push("/student")`, racing Edge middleware; footer displays outdated local-storage/demo copy. |
| `/explore` | `src/app/explore/page.tsx` | **Working** | Filters seeded curriculum projects (`db.projects`) by stage + renders Class 9–10 stream guide. |
| `/login` | `src/app/login/page.tsx` | **Partially Implemented** | Credential form & conditional Demo Quick-Role grid work cleanly with hydration guard. **Gap:** Pre-login badge counts client-bundled `seedDatabase` (`0 Registered`) rather than real server account count. |
| `/register` | `src/app/register/page.tsx` | **Partially Implemented** | Salted `scrypt` registration with Confirm Password, Roll No/Section, clean-slate zeroed metrics. **Gaps:** Parent auto-links to any `childEmail` without verification & doesn't set `student.parentId`; Admin registration unguarded if `PHOENIX_ADMIN_INVITE_CODE` unset; Teacher registers with 0 linked students. |
| `/forgot-password` | `src/app/forgot-password/page.tsx` | **Working** | Rate-limited token request (`POST /api/auth/forgot-password`), supports Resend email or `admin_assisted` notification mode. |
| `/reset-password` | `src/app/reset-password/page.tsx` | **Partially Implemented** | Validates SHA-256 hashed 15-min token & updates password. **Bug:** Doesn't revoke existing active sessions or clear `${ip}:${email}` login rate-limit key. |

---

## 2. Student Portal (`/student/*` — 18 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/student` | Overview Dashboard | **Working** | KPIs, active deadlines, skill chart, top career matches, timeline, aligned with 8-section sidebar. Minor: falls back silently if `student` undefined on non-student preview. |
| `/student/journey` | Learning Journey & Stream Signals | **Working** | 6-stage progression + `computeStreamEvidence()` advisory cards. Lacks explicit `if (!student)` guard. |
| `/student/projects` | Explore Project Library | **Working** | Multi-filter search, bookmarking, start project, unified `ProjectsSectionTabs` strip. |
| `/student/projects/[id]` | Project Brief & Milestones | **Working** | Interactive milestone toggle (`toggle_milestone` persisted), rubric view, bookmark, submit link. |
| `/student/my-projects` | My Projects & Submissions | **Working** | `ProjectsSectionTabs` + inner status tabs (`All Projects`, `My Active Projects`, `Completed Projects`, `Submissions & Reviews`). |
| `/student/submit/[id]` | Draft & Submission Workspace | **Partially Implemented** | Saves drafts & submits to `POST /api/phoenix`. **Bugs:** Fake `520ms` interval modal completes without awaiting server response or surfacing API failure; modal says `(Demo Simulation)`; `deliverableUrl` accepts raw unvalidated strings (no real file upload). |
| `/student/ai-feedback` | AI Feedback Report | **Working** | `CareerGuidanceTabs`, provisional/finalized banner, Recharts breakdown, provider badge & evaluation versioning. *(History array stored in object but UI only shows latest version, not historical version switcher.)* |
| `/student/skills` | My Skills & Interests (`Skills` tab) | **Working** | Merged `SkillsAndInterestsView` with accessible `tablist`, Competency Radar, skill cards, empty states. |
| `/student/interests` | My Skills & Interests (`Interests` tab) | **Working** | Deep-link route rendering `SkillsAndInterestsView` initialized to `Interests` tab (`bar` chart + affinity cards). |
| `/student/careers` | Career Discovery Engine | **Working** | `CareerGuidanceTabs`, 11 categories, evidence ranking (`computeCareerRecommendations`), target career save. |
| `/student/skill-gap` | Skill Gap Analysis | **Working** | `CareerGuidanceTabs`, target role readiness & grouped bar chart (`computeSkillGapReport`). |
| `/student/recommendations` | Career Prep & Courses | **Partially Implemented** | `CareerGuidanceTabs`, saves completed course IDs, aptitude score, mock interview counter, resume summary via `update_career_prep`. **Limitation:** Micro-courses & 2 aptitude questions are static client arrays; mock interview lacks AI/teacher feedback. |
| `/student/higher-ed` | Higher Education & Streams | **Working** | Combines Class 11–12 streams (`computeStreamEvidence`) & Stage 4 degree specializations (`db.specializations`) with project deep links. |
| `/student/industry` | Industry & Mentors | **Partially Implemented** | Mentorship requests persist to DB (`request_mentorship`). **Gap:** Partner companies section explicitly labelled `(Fictional Competition Profiles)`; no mentor portal/workflow exists to accept or reply to requests. |
| `/student/jobs` | Job Discovery (Class 12+) | **Working** | Server + sidebar gated (`canAccessJobDiscovery`); Class 12 preview mode vs Graduation 18+ consent toggle & application submit. |
| `/student/portfolio` | My Portfolio | **Partially Implemented** | Showcases teacher-verified builds, skills, certificates, and Print/PDF. **Missing:** Public shareable URL (`/portfolio/[slug]`) & visibility toggle (`student_portfolios` table exists in SQL, unimplemented in app). |
| `/student/certificates` | Certificates | **Working** | Verified academic/industry/excellence certificates with credential modal & print. Issued automatically on teacher approval. |
| `/student/settings` | Profile & Settings | **Working** | View/Edit student personal & academic details (Roll No, Section, Stream, Degree, Headline, Target Career), privacy safeguards, change-password form, JSON export. |

---

## 3. Teacher Portal (`/teacher/*` — 7 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/teacher` | Teacher Overview | **Working** | Live KPIs, pending submission queue, recent approvals, guarded against empty teacher/student state. |
| `/teacher/students` | Student Roster & Inspection | **Working** | Search + Class + Academic Stage filters, progress modal, empty state. **Gap:** Newly registered teachers start with 0 students and have no self-serve/admin linking workflow. |
| `/teacher/assignments` | Assign Practical Projects | **Broken / Partial on New Accounts** | Works in demo mode. **Bugs:** Hardcodes `defaultValues.studentId = "stu-aarav"`; crashes if `teacher` undefined (`teacher.id`); no empty states when `db.students` or `assignedList` is empty. |
| `/teacher/submissions` | Submission Grading & Approval | **Partially Implemented** | Adjusts 6 rubric criteria, recalculates final score, approves (updating verified skills/interests/certificates) or returns. **Bugs:** Ignores `?focus=` URL query param from `/teacher`; no validation error when feedback empty; lacks `teacher` null guard. |
| `/teacher/analytics` | Class Analytics & Progression | **Working** | Class, Section, Academic Stage filters, cohort KPIs, interactive Class-Wise Progression breakdown + Recharts graphs + student table. |
| `/teacher/feedback` | Feedback History | **Partially Implemented** | Displays teacher reviews log. **Missing:** Empty state (`reviewed.length === 0`). |
| `/teacher/messages` | Parent Messages | **Working** | Reads parent messages, unread badges, marks read, sends replies persisted via `send_parent_teacher_message`. |

---

## 4. Parent Portal (`/parent/*` — 8 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/parent` | Parent Overview | **Working** | Linked child metrics, verified milestones, privacy boundary notice (`privateCounsellorNotes` hidden), empty guard if unlinked. |
| `/parent/development` | Child Development Timeline | **Partially Implemented** | Shows 3 school stage cards + child timeline. **Missing:** Empty state when `child.timeline` is empty for newly registered learners. |
| `/parent/projects` | Project Progress | **Partially Implemented** | Displays child projects & teacher remarks. **Missing:** Empty state when `items.length === 0`. |
| `/parent/skills` | Skills & Interests | **Partially Implemented** | Skill bars + interest bar chart. **Missing:** Empty states when `skills`/`interests` are empty. |
| `/parent/feedback` | Teacher Feedback | **Partially Implemented** | Lists teacher-reviewed submissions + quick link to message teacher. **Missing:** Empty state when `reviewed.length === 0`. |
| `/parent/messages` | Message a Teacher | **Broken on New Accounts** | Works for demo (`par-rajesh`). **Bug:** `scopeDatabaseForActor` returns `teachers: []` whenever `student.teacherIds` is empty (all newly registered students), leaving the teacher dropdown blank and disabling send! |
| `/parent/careers` | Career Exploration | **Working** | Advisory stream affinity & top 4 exploratory career matches (`0%` un-scored clean empty explanation on 0 skills). |
| `/parent/report` | Annual Development Report | **Broken / Hardcoded Leak** | **Critical Bug:** Lines 31–40 hardcode Aarav Sharma's `"Solar Audit"`, `"Neighborhood Kirana"`, and `"Dr. Kavita Rao's Dec 6 Stream Evidence Review"` for ALL registered parents! |

---

## 5. Counsellor Portal (`/counsellor/*` — 7 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/counsellor` | Counsellor Overview | **Working** | Needs-guidance queue, scheduled meetings, caseload KPIs, empty fallbacks. |
| `/counsellor/students` | Student Evidence Profiles & Notes | **Working** | Multi-criteria search/class/stage/guidance filters + protected `privateCounsellorNotes` editor. **Gap:** New students have `counsellorId: undefined` with no admin assignment UI. |
| `/counsellor/assessments` | Interest & Skill Check | **Working** | Recharts verified skill vs interest comparison + empty caseload guard. |
| `/counsellor/streams` | Stream Exploration Workbench | **Working** | Non-coercive advisory stream cards + empty caseload guard. |
| `/counsellor/careers` | Career Pathways Explorer | **Working** | Evidence-ranked career gaps per student + empty caseload guard. |
| `/counsellor/meetings` | Guidance Meetings | **Partially Implemented** | Schedules meetings & sends notification. **Gaps:** Defaults to `"stu-aarav"`; `Mark Session Completed` hardcodes static `summaryNotes` without an input box; missing empty states. |
| `/counsellor/reports` | Student Development Reports | **Partially Implemented** | Printable multi-student summary. **Missing:** Empty state when `db.students.length === 0`. |

---

## 6. Institution Administrator Portal (`/admin/*` — 7 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/admin` | Institution Overview | **Working** | Live institution KPIs & class-progress/skill distribution charts with empty-data fallbacks. |
| `/admin/students` | Student Management | **Partially Implemented** | Search, stage filter, visibility filter, Enroll Student modal. **Bugs:** Modal hardcodes `institution: "Phoenix International School"`, `teacherIds: ["tea-meera"]`, fake initial `overallProgress: 20`/skills, and creates NO login account. |
| `/admin/teachers` | Teacher Management | **UI Demonstration Only** | Read-only roster cards (`db.teachers`). Cannot add teachers, edit `classesHandled`, or assign teachers/counsellors to students. Missing empty state. |
| `/admin/structure` | Academic Structure | **UI Demonstration Only** | Renders static `ACADEMIC_STAGES` and `STREAM_EXPLORATION_GUIDES` catalog; no live institutional classes/sections management or counts. |
| `/admin/projects` | Project Management | **Partially Implemented** | Creates custom projects (`create_custom_project`). Cannot edit, archive, or delete projects; rubric silently clones `db.projects[0]?.rubric`. |
| `/admin/analytics` | Performance Analytics | **UI Demonstration Only (Broken)** | **`trendData` (`Jul`–`Dec`) is hardcoded fake data** ignoring real completions and `stageFilter`. |
| `/admin/settings` | Settings, Password Help & Audit Logs | **Partially Implemented** | Displays `/api/health`, export/reset, audit log viewer, and password reset generator. **Security Flaw:** Returns raw reset URL directly in admin UI & lacks cross-tenant institution scope checks on reset API. |

---

## 7. Company / Recruiter Portal (`/recruiter/*` — 6 Routes)

| Route | Feature | Status | Observed Implementation Details |
|---|---|---|---|
| `/recruiter` | Recruiter Overview | **Working** | Enforces adult + consent filter, KPIs, match bar chart, active pipeline, empty fallbacks. |
| `/recruiter/candidates` | Candidate Discovery | **Broken on Empty Jobs** | Server & client child-safety guard works (`getEligibleRecruiterCandidates`). **Bug:** Crashes with `TypeError` (`activeJob` undefined) if recruiter has 0 jobs; ignores `GET /api/candidates` endpoint. |
| `/recruiter/candidates/[id]` | Candidate Portfolio & Interview | **Broken on Empty Jobs / ID Mismatch** | Strict adult/consent check + printable portfolio evidence. **Bugs:** Crashes if `db.jobs` is empty; `handleScheduleInterview` creates mismatched synthetic `applicationId`; modal button reads `"Confirm Demo Interview"`. |
| `/recruiter/jobs` | Job Management | **Broken for Real Recruiters** | Form validation works. **Bug:** Hardcodes `companyId: "comp-novapay"`, `companyName: "NovaPay Labs"` on `createJob()`, hiding newly created jobs from non-NovaPay recruiters! Also missing empty state. |
| `/recruiter/applications` | Candidate Applications | **Partially Implemented** | Status dropdown persists to server with adult/consent guard. **Missing:** Empty state when `applications.length === 0`. |
| `/recruiter/interviews` | Interview Management | **Partially Implemented** | Lists interviews & marks completed. **Missing:** Note input on completion (hardcodes summary) + empty state. |

---

## 8. Shared Infrastructure, APIs & Background Subsystems

| Component / Route | Purpose | Status | Observed Classification Reason |
|---|---|---|---|
| `src/lib/serverDb.ts` | Server DB read/write | **Missing Relational Integration** | Reads/writes single JSON blob in `public.phoenix_state`; 26 relational PostgreSQL tables have 0 rows. |
| `src/lib/auth.ts` | Password hashing & HMAC tokens | **Working** | Salted `scrypt`, `timingSafeEqual`, strict `PHOENIX_AUTH_SECRET` check in production. |
| `src/lib/authorization.ts` | RBAC, child safety, data scoping | **Partially Implemented** | Strong student/parent/recruiter scoping; **gaps** on cross-tenant admin reset, `notification` per-profile filtering, and cross-recruiter job ownership checks. |
| `src/lib/rateLimit.ts` | Login/reset brute-force protection | **Partially Implemented** | 5 attempts / 15m in-memory `Map`; bypassed across distributed Vercel serverless instances. |
| `src/middleware.ts` | Edge route cookie guard | **Working (Presence Only)** | Checks presence & dot structure of `phoenix_session`; signature verified downstream in APIs. |
| `src/app/api/phoenix/route.ts` | Main scoped read/write API | **Working (Monolithic JSON)** | Replaced unsafe snapshot writes with 24 Zod-validated actions, though mutates monolithic blob and misses ownership checks on `job`/`meeting`/`notif` actions. |
| `src/app/api/evaluate/route.ts` | Standalone AI evaluation endpoint | **Duplicate / Unused** | Validated & audited, never called by any UI component. |
| `src/app/api/candidates/route.ts` | Standalone recruiter candidate API | **Duplicate / Unused** | Strictly enforces minor/consent exclusions & audits access, never called by UI. |
| `src/app/api/events/route.ts` | Server-Sent Events stream | **Partially Implemented** | Works on single Node instance (`subscribeToDbUpdates`), fails across multi-instance Vercel serverless cold starts (relies on 30s polling). |
| `src/app/api/health/route.ts` | DB/AI readiness probe | **Working** | Tests live `phoenix_state` connectivity and reports `persistenceBackend` & `aiEngineMode`. |
| `src/services/aiEvaluationService.ts` | OpenAI / Gemini + deterministic fallback | **Working** | PII-stripped prompt, Zod schema verification, evaluation versioning; live mode untested if env API keys unset (`deterministic_fallback` currently active). |
| `src/services/supabaseAdapter.ts` | Legacy PersistenceAdapter wrapper | **Duplicate / Unused** | Dead code with 0 references in `src/`. |
| Supabase Storage / Real File Uploads | Project artifacts & certificates | **Missing Backend Integration** | Not implemented anywhere; deliverable artifacts are text URLs only. |
