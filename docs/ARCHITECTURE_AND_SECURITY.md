# PROJECT PHOENIX — Production Architecture, Security & Database Guide

## 1. Authentication & Session Security
- **Password Hashing:** Salted Node `crypto.scryptSync` (`salt:64-byte-derived-hex`) in [src/lib/auth.ts](file:///c:/Users/gaura/OneDrive/Desktop/Project%20Phonex/src/lib/auth.ts), verified via `crypto.timingSafeEqual`.
- **Password Strength:** Minimum 8 characters, uppercase, lowercase, and numeric character required on registration (`validatePasswordStrength`).
- **Signing Secret Policy:** In `NODE_ENV=production`, `PHOENIX_AUTH_SECRET` (32+ chars) is strictly required; missing or short secrets raise `AuthConfigurationError` (`503`) rather than falling back to a hardcoded string.
- **Session Cookies & Revocation:** `HttpOnly`, `SameSite=Lax`, protocol-aware `Secure` cookies carry an HMAC-SHA256 signed payload containing a unique `jti`. `POST /api/auth/logout` records `jti` in `revoked_sessions` so logged-out tokens are immediately rejected server-side.
- **Brute-Force Protection:** [src/lib/rateLimit.ts](file:///c:/Users/gaura/OneDrive/Desktop/Project%20Phonex/src/lib/rateLimit.ts) blocks repeated failed logins (5 failures / 15 min window → HTTP `429` with `Retry-After`).

## 2. Role-Based Access Control (RBAC) & Child Safety
- **Edge Route Guard:** [src/middleware.ts](file:///c:/Users/gaura/OneDrive/Desktop/Project%20Phonex/src/middleware.ts) redirects unauthenticated requests from `/student/*`, `/teacher/*`, `/parent/*`, `/counsellor/*`, `/admin/*`, `/recruiter/*` to `/login`.
- **Server-Side Scoped Data Projection:** [src/lib/authorization.ts](file:///c:/Users/gaura/OneDrive/Desktop/Project%20Phonex/src/lib/authorization.ts) enforces `requireAuthenticatedActor`, `requireRole`, `canAccessStudentRecord`, and `scopeDatabaseForActor` on every API route.
- **No Unrestricted DB Snapshots:** `POST /api/phoenix` rejects arbitrary `db` snapshots and executes only Zod-validated, role-verified actions (`save_or_submit`, `teacher_review`, `teacher_assign`, `update_student_profile`, `update_application`, etc.).
- **Child Safety & Consent:**
  - `student_profiles` enforces PostgreSQL `CHECK` constraints (`chk_minor_never_recruiter_eligible`, `chk_consent_requires_adult`).
  - `GET /api/candidates` requires `recruiter` or `admin` role, filters strictly via `getEligibleRecruiterCandidates`, strips PII (`email`, `parentId`, `privateCounsellorNotes`), and logs `RECRUITER_CANDIDATE_DISCOVERY` to `audit_logs`.
  - Parent registration requires a matching registered student email and never falls back to another student.

## 3. Supabase PostgreSQL Setup
Migrations are located in `supabase/migrations/`:
1. `20261204000000_phoenix_schema.sql` — `phoenix_state` server store + initial RLS policies.
2. `20261204010000_phoenix_relational_schema.sql` — 27 normalized tables (`institutions`, `users`, `user_roles`, `student_profiles`, `teacher_profiles`, `parent_profiles`, `counsellor_profiles`, `institution_profiles`, `recruiter_profiles`, `projects`, `project_assignments`, `project_submissions`, `ai_evaluations`, `teacher_reviews`, `verified_skills`, `student_portfolios`, `certificates`, `career_recommendations`, `mentorship_requests`, `job_postings`, `job_applications`, `interviews`, `notifications`, `consent_records`, `audit_logs`, `revoked_sessions`) with RLS forced on every table.
3. `20261204020000_phoenix_fk_indexes_and_policies.sql` — covering FK indexes and restrictive client policies.

Required server-only environment variables:
- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (never prefix secret keys with `NEXT_PUBLIC_`).

## 4. Provider-Independent AI Evaluation
- Implemented in [src/services/aiEvaluationService.ts](file:///c:/Users/gaura/OneDrive/Desktop/Project%20Phonex/src/services/aiEvaluationService.ts) (`runAIEvaluationServer`).
- Supports `AI_PROVIDER=gemini` (`GEMINI_API_KEY`) or `AI_PROVIDER=openai` (`OPENAI_API_KEY`), strips student PII before transmission, validates JSON output with `aiProviderOutputSchema`, versions every evaluation (`evaluationVersion` + `history`), and falls back cleanly to `deterministic_fallback` if no API key is configured.
- AI reports always keep `isProvisional: true`; only human teacher review (`teacher_review`) can approve submissions, update verified skills, or issue certificates.
