# PROJECT PHOENIX — Phase 1 Final Security Completion & Sign-Off Report

**Branch:** `phoenix-improvement`  
**Phase Status:** Phase 1 Implementation & Final Security Sign-Off Verification Complete (Stopped prior to Phase 2, awaiting approval)  
**Production Safety Verification:** Zero SQL DDL migrations executed, zero Supabase records modified, zero commits pushed, and zero deployments triggered.

---

## 1. Executive Summary & Latest Verification Results

All source files, authentication handlers, authorization helpers, rate-limiting logic, guardian invitation flows, and demo isolation controls for `SEC-01` through `SEC-12` were audited directly against source code and verified with automated regression tests.

**Verification Run (Executed After All Final Sign-Off Edits):**
- `npx tsc --noEmit`: Passed (`0` errors)
- `npm run lint`: Passed (`No ESLint warnings or errors`)
- `npm test` (`vitest run`): Passed (`5` test files, `53/53` tests passed, `0` failed)
- `npm run build` (`next build`): Passed (`59/59` static/dynamic pages built; Edge Middleware `34.8 kB`)

---

## 2. Classification of Security Items (`SEC-01` through `SEC-12`)

### A. Fully Completed in Phase 1 (Implemented & Verified by Tests)

| ID | Area | Verified Code Evidence |
|---|---|---|
| **SEC-01** | Client-bundled secrets & seed PII removal | `src/context/PhoenixContext.tsx` uses `createClientInitialDatabase()` (`src/lib/emptyDatabase.ts`), containing public curriculum catalogs only (zero `accounts`, zero `Phoenix123`, zero `students`, zero `privateCounsellorNotes`). `GET /api/auth/meta` (`src/app/api/auth/meta/route.ts`) omits all password/hash fields. `src/lib/studentHelpers.ts` returns `\| undefined` with empty/loading guards on all 17 affected client routes. |
| **SEC-02** | Guardian invitation & parent linking verification | `src/lib/guardianInvite.ts` + `POST /api/auth/guardian-invite` + `POST /api/auth/register`. Requires valid student/same-institution admin invite (`48h` TTL, `PHX-GDN-...` hashed via SHA-256 `codeHash`), single-use `usedAt` lock, matching `studentId`, and `childEmail`. Verified parent views scope strictly to linked `childStudentId`. |
| **SEC-04** | API record ownership in `POST /api/phoenix` | Server-derived job company/creator on `create_job`; `canRecruiterAccessJob()` on `toggle_job_status`, `schedule_interview`, and `update_interview`; child-safety/consent check before job lookup on `schedule_interview`; `counsellorId` ownership on `complete_meeting`; explicit project lookup & `canAccessStudentRecord()` on `teacher_assign` / `teacher_review`. |
| **SEC-06** | Notification ownership & scoped bulk read | `canAccessNotification()` blocks cross-user `mark_notif_read` / `dismiss_notif` (`403`); `markAllNotificationsRead()` restricts updates to `actor.linkedProfileId` for non-demo users. |
| **SEC-07** | Password reset/change revocation & token redaction | `sessionGeneration` increments on `reset-password` and `change-password` (`requireAuthenticatedActor()` rejects older sessions with `401`). `forgot-password` and `admin-reset-link` never expose raw tokens or `devResetPath`/`resetPath` in HTTP JSON. `reset-password` clears `clearLoginRateKeys()`. |
| **SEC-08** | `deliverableUrl` protocol validation | `isSafeHttpUrl()` enforces strictly `http:` or `https:` in `POST /api/phoenix` (`save_or_submit`) and `POST /api/evaluate` (`400` on `javascript:` / `data:` URIs). |
| **SEC-10** | Server-only demo showcase & `quickDemoRole` hardening | Added explicit server-only `PHOENIX_ENABLE_DEMO_SHOWCASE` (`isDemoShowcaseServerEnabled()`, `isDemoAuthEnabled()`, `isDemoRoleSwitchingAllowed()` in `src/lib/auth.ts`). In `NODE_ENV="production"` without `PHOENIX_ENABLE_DEMO_SHOWCASE="true"`, `quickDemoRole`, `@phoenix.demo` password login, and `/api/auth/meta` demo cards are strictly disabled (`403` / `demoCards: []`), regardless of `NEXT_PUBLIC_ENABLE_DEMO_AUTH` or pre-existing `isDemo` cookies. |
| **SEC-11** | Edge Middleware Web Crypto HMAC verification | `src/lib/edgeAuth.ts` (`verifySessionTokenEdge()`) + `src/middleware.ts` validate HMAC-SHA256 signatures and `exp` timestamps at the Edge and clear invalid cookies on `/login` redirect. |
| **SEC-12** | Production reset disablement & customer-safe dev reset | `POST /api/phoenix` (`case "reset"`) permanently returns `403` in `NODE_ENV === "production"` (removing `ALLOW_DEMO_RESET` production bypass). Non-production reset calls `resetDemoRecordsPreservingCustomerData()` (`src/lib/serverDb.ts`), which restores seeded `@phoenix.demo` records only while strictly preserving registered customer accounts, profiles, submissions, jobs, invites, and audit logs. |

### B. Partially Completed (Runtime Security Bridge Active; Relational Migration Deferred to Phase 2)

| ID | Area | What Works Now vs. What Remains |
|---|---|---|
| **SEC-03** | Cross-tenant admin isolation & production invite gate | **Completed now:** Same-institution checks (`isSameInstitution`) enforced on `admin-reset-link`, `guardian-invite`, and `add_student_record`; production admin signup gated by `PHOENIX_ADMIN_INVITE_CODE` (`timingSafeEqual`). **Remaining (Phase 2):** Tenant isolation compares normalized `institution` strings rather than immutable `institutions.id` foreign keys. |
| **SEC-05** | Rate limiting & direct login audit logging | **Completed now:** Dual per-IP (`5/15m`) + cross-IP per-account (`10/15m`) rate limiting, direct `recordAuditLogDirect()` on logins in `supabase-postgres` mode without rewriting `phoenix_state`, and cross-instance `checkDistributedLoginRateLimit()` via `public.audit_logs`. Failed direct `audit_logs` writes throw `503`. **Remaining (Phase 2):** Dedicated atomic PostgreSQL `login_rate_limits` table / Redis needed (detailed in Section 4). |
| **SEC-09** | Database session revocation & authentication failure reporting | **Completed now:** `public.revoked_sessions` is populated by `mirrorRevokedSessionDirect()` on `logout` and `change-password`, checked fail-closed by `isSessionRevokedInDb()` inside `requireAuthenticatedActor()` (throws `503` on DB lookup errors), and all authentication audit/email failures surface non-silent `502`/`503` errors. **Remaining (Phase 2):** Entity records (`accounts`, `students`, `passwordResets`, `guardianInvites`, `studentProjects`, etc.) still read/write via `public.phoenix_state` JSONB rather than normalized relational SQL queries. |

### C. Deferred to Phase 2

1. **Full Relational PostgreSQL Migration (`phoenix_state` Replacement):** Migrate reads/writes across `serverDb.ts`, `authorization.ts`, `auth/*`, and `api/phoenix/route.ts` to the normalized SQL schema with `institutions.id` FKs and row-level SQL transactions.
2. **Atomic Distributed Rate Limiter (`public.login_rate_limits` or Upstash Redis):** Replace in-memory `Map` + `audit_logs` heuristic.
3. **Atomic Single-Use SQL Redemption for Guardian Invites & Password Resets:** Replace JSONB read-modify-write updates with `UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING *` to eliminate concurrent race windows.
4. **Admin Roster & Teacher/Counsellor Assignment Workflows (Phase 3):** UI and server workflows for assigning newly registered teachers to cohorts/students.

### D. Unresolved Security Issues / Residual Risks (Honest Sign-Off Assessment)

1. **JSONB Read-Modify-Write Concurrency Race (Medium — Resolved in Phase 2):** While `usedAt` and `sessionGeneration` are validated strictly in `register` and `reset-password`, concurrent requests reading `phoenix_state` simultaneously can experience optimistic overwrite races until operations move to atomic row-level PostgreSQL transactions in Phase 2.
2. **Distributed Log-Amplification & Unknown-Email Brute-Force Surface (Medium — Resolved in Phase 2):** Discussed in detail in Section 4 below; requires a dedicated atomic rate-limit table or Redis store.
3. **Institution Name Collision Risk (Low/Medium — Resolved in Phase 2):** Until immutable `institutions.id` UUID FKs replace case-insensitive text matching (`isSameInstitution`), two schools must avoid sharing the exact same institution string, and admins/counsellors/recruiters should only be linked via verified institution records.

---

## 3. Deep Verification of SEC-09, SEC-10 & SEC-12

### SEC-09: Database Session Revocation & Non-Silent Auth Error Handling
- **Database Revocation Verified (`src/lib/serverDb.ts`, `src/lib/authorization.ts`, `logout/route.ts`, `change-password/route.ts`):**
  - On `logout` and `change-password`, the caller's `jti` is persisted to both `phoenix_state.revokedSessions` AND directly to PostgreSQL `public.revoked_sessions` via `mirrorRevokedSessionDirect()`.
  - `requireAuthenticatedActor()` checks both `isSessionRevoked(db, payload.jti)` AND `await isSessionRevokedInDb(payload.jti)` (`revoked_sessions` SQL table), plus `(payload.gen ?? 0) === (account.sessionGeneration ?? 0)` (which invalidates all multi-device sessions immediately on `reset-password` or `change-password`).
  - `isSessionRevokedInDb()` inspects Supabase `{ error }` and throws `DatabasePersistenceError` (`HTTP 503`) on failure so revocation checks **fail closed** rather than silently trusting a potentially revoked token.
- **No Silent Failures on Authentication Events:**
  - `recordAuditLogDirect()` and `mirrorRevokedSessionDirect()` return `DirectDbWriteResult` (`{ ok, error }`) after checking PostgREST `{ error }` responses.
  - `login/route.ts` throws `DatabasePersistenceError` (`HTTP 503`) if `recordAuditLogDirect()` fails on failed login, successful login, or demo login.
  - `logout/route.ts` clears the browser cookie (`Max-Age=0`) and returns `HTTP 503` if `writeServerDb` or `mirrorRevokedSessionDirect` fails.
  - `change-password/route.ts` returns `HTTP 503` if `mirrorRevokedSessionDirect` fails; `reset-password/route.ts` returns `HTTP 503` if `recordAuditLogDirect` fails.
  - `forgot-password/route.ts` checks `sendPasswordResetEmail()` result (`HTTP 502` on provider failure) and throws `DatabasePersistenceError` (`503`) if demo audit persistence fails.
  - `admin-reset-link/route.ts` logs audit persistence errors explicitly server-side and returns `HTTP 503`/`502` if reset token storage or email dispatch fails.
- **Remaining JSONB Dependency:** Account credentials, active `sessionGeneration`, `passwordResets`, and `guardianInvites` still read from and write to `public.phoenix_state` (`payload` JSONB) until Phase 2 migrates all routes to normalized tables.

### SEC-10: Quick Demo Role Switching Hardening
- `src/lib/auth.ts` enforces a server-only environment flag `PHOENIX_ENABLE_DEMO_SHOWCASE`:
  - `isDemoShowcaseServerEnabled()` returns `false` whenever `NODE_ENV === "production"` unless `PHOENIX_ENABLE_DEMO_SHOWCASE === "true"` (strictly ignoring `NEXT_PUBLIC_ENABLE_DEMO_AUTH=true` and `isDemo` cookies in real customer production deployments).
  - `login/route.ts` checks `isDemoRoleSwitchingAllowed(callerIsDemoSession)` on `quickDemoRole` AND blocks password logins for `isDemo` / `@phoenix.demo` accounts (`HTTP 403`) whenever `isDemoShowcaseServerEnabled()` is `false`.
  - `/api/auth/meta` (`isDemoAuthEnabled()`) also obeys `isDemoShowcaseServerEnabled()`, suppressing demo cards cleanly when disabled server-side.

### SEC-12: Demo Reset Isolation & Production Disablement
- **Production Disabled:** `case "reset"` in `src/app/api/phoenix/route.ts` rejects any request with `HTTP 403` whenever `process.env.NODE_ENV === "production"`, regardless of `ALLOW_DEMO_RESET`.
- **Demo-Only Isolation in Non-Production:** `resetDemoRecordsPreservingCustomerData()` (`src/lib/serverDb.ts`) resets only seeded demo entities (`@phoenix.demo` accounts, seeded student/teacher/parent/counsellor profiles, demo projects/jobs/applications/interviews/notifications) while explicitly preserving all registered non-demo accounts, profiles, student submissions, certificates, jobs, applications, guardian invites, consent records, parent-teacher messages, and audit logs.

---

## 4. Rate Limiting Technical Review (`src/lib/rateLimit.ts`, `login/route.ts`, `forgot-password/route.ts`)

1. **Trusted Client IP Headers:** `extractClientIp()` checks `x-vercel-forwarded-for` first, then `x-real-ip`, then the first hop of `x-forwarded-for`, falling back to `"local"`.
2. **Can Spoofed Headers Bypass Limits?**
   - Inside Vercel's edge runtime, `x-vercel-forwarded-for` and `x-real-ip` are set by the platform edge and strip untrusted client values.
   - Outside Vercel (or if forwarded through an untrusted proxy stripping platform headers), `x-forwarded-for` can be spoofed by a client. For existing/known target emails, `acct:${email}` (`MAX_ACCOUNT_ATTEMPTS = 10`) still blocks credential stuffing regardless of IP rotation; however, IP-only limits on `forgot:ip:${ip}`, `reset:ip:${ip}`, or attacks spraying 1,000+ unknown random emails remain vulnerable to header spoofing across non-Vercel proxies.
3. **Behavior Across Multiple Vercel Instances:**
   - The in-memory `Map` (`globalThis.__phoenixLoginRateLimiter`) is local to each serverless Lambda container and resets on cold starts.
   - Across Lambda instances, `checkDistributedLoginRateLimit()` queries Supabase `public.audit_logs` for consecutive recent `AUTH_LOGIN_FAILED` entries matching `target_id = normEmail` within the 15-minute window (locking at `>= 10` consecutive failures). Note: `forgot:ip` and `reset:ip` use only per-instance in-memory tracking in Phase 1.
4. **What Happens When Supabase Audit-Log Writes Fail:**
   - Verified in source code and tests: `recordAuditLogDirect()` returns `{ ok: false, error }`, causing `POST /api/auth/login` (and `reset-password`, `forgot-password` demo audit) to return `HTTP 503 DatabasePersistenceError` rather than succeeding silently or permitting unlogged brute-force attempts.
5. **Can Attackers Cause Excessive Audit-Log Writes?**
   - **Yes — bounded per known email, unbounded across random emails/requests.** Each failed login against any email triggers one `recordAuditLogDirect()` upsert to `audit_logs` (up to `10` times per email before distributed lockout triggers, assuming audit writes succeed). However, an attacker spraying random non-existent emails or repeatedly calling `forgot-password` from distributed/spoofed IPs across multiple Lambda containers can still trigger high audit-log insert volume.
6. **Conclusion — Dedicated Atomic PostgreSQL Table or Redis Needed?**
   - **Yes, required for Phase 2.** An atomic PostgreSQL `public.login_rate_limits` table (`INSERT ... ON CONFLICT DO UPDATE` with `failures_count` + `blocked_until`) or Upstash Redis counter MUST replace the `audit_logs` count heuristic and in-memory IP maps in Phase 2 to achieve atomic concurrency guarantees, multi-instance IP enforcement (`forgot`, `reset`, `login`), and immunity to `audit_logs` table bloat.

---

## 5. Guardian Invitations Verification (`SEC-02`)

Audited directly across `src/lib/guardianInvite.ts`, `src/app/api/auth/guardian-invite/route.ts`, `src/app/api/auth/register/route.ts`, and `src/lib/authorization.ts`:
- **Authorized Issuers Only:** `POST /api/auth/guardian-invite` permits only `role === "student"` (restricted strictly to `actor.linkedProfileId`, `403` if passing another `studentId`) and `role === "admin"` (restricted to same institution via `isSameInstitution(actorAccount?.institution, student.institution)`, `403` across institutions).
- **Single-Use:** `issueGuardianInviteForStudent()` invalidates previous open invites for that student; `POST /api/auth/register` matches `!inv.usedAt` and marks `usedAt: now, usedByParentId: linkedProfileId`. Reuse returns `403`. *(Note: moving from JSONB to Phase 2 SQL `UPDATE ... WHERE used_at IS NULL` will close concurrent race windows.)*
- **Expiration:** Codes expire after `GUARDIAN_INVITE_TTL_MS` (`48 hours`); `register/route.ts` verifies `new Date(inv.expiresAt).getTime() > nowMs` (`403` when expired).
- **Never Exposed in Database Reads:** Raw `PHX-GDN-...` strings are never persisted; only SHA-256 `codeHash` is stored, and `scopeDatabaseForActor()` deletes `codeHash` from admin/student views while hiding `guardianInvites` (`[]`) from all other roles.
- **Strict Linked Child Access:** Parent registration binds `childStudentId: matchedChild.id` server-side; `canAccessStudentRecord()` and `scopeDatabaseForActor()` return ONLY students where `parent.childStudentId === student.id`.
- **Non-Transferable Across Children:** `register/route.ts` matches BOTH `inv.studentId === matchedChild.id` AND `inv.codeHash === expectedHash`; submitting Child A's invite code for Child B's email fails with `403` without consuming Child A's invite.

---

## 6. Independent Regression Tests & Verification Output

Ran across all **5 Vitest files (`53` tests)** after final code edits (`src/__tests__/phase1Security.test.ts`, `supabaseAndSecurity.test.ts`, `securityAndRbac.test.ts`, `phoenixEcosystem.test.ts`, `studentNavigation.test.ts`), covering:
- All 6 roles (`student`, `teacher`, `parent`, `counsellor`, `admin`, `recruiter`) authorization & RBAC boundaries
- Cross-institution access blocks (`admin-reset-link`, `guardian-invite`, `teacher_assign`, `add_student_record`)
- Cross-user record ownership (`student` profile/projects, `counsellor` meetings, `recruiter` jobs/interviews, `parentTeacherMessages`)
- Demo authentication disabled & server-only `PHOENIX_ENABLE_DEMO_SHOWCASE` check (`403` on password login, `403` on `quickDemoRole` even with active `isDemo` cookie, empty `/api/auth/meta` cards)
- Demo reset disabled (`403` in production even with `ALLOW_DEMO_RESET="true"`) + dev-mode isolation preserving customer accounts/data
- Database session revocation (`revoked_sessions` write/read, fail-closed `503` on DB lookup error, non-silent `503` on logout persistence failure)
- Password reset & change (`sessionGeneration` invalidation, non-silent `503`/`502` on audit/email failures, rate-limit reset, zero leaked tokens)
- Parent-child authorization (expired code rejection `403`, cross-child code transfer rejection `403`, reuse rejection `403`, linked-child-only read scoping)
- Recruiter access to minors & unconsented adults (`403` unconditionally prior to job lookup)
- Notification ownership (`403` cross-user `mark_notif_read` / `dismiss_notif`, profile-scoped `mark_all_notifs_read`)

### Files Modified During This Final Sign-Off Verification Pass
- `.env.example`
- `src/lib/auth.ts`
- `src/lib/rateLimit.ts`
- `src/lib/serverDb.ts`
- `src/app/api/auth/login/route.ts`
- `src/app/api/auth/logout/route.ts`
- `src/app/api/auth/change-password/route.ts`
- `src/app/api/auth/reset-password/route.ts`
- `src/app/api/auth/forgot-password/route.ts`
- `src/app/api/auth/admin-reset-link/route.ts`
- `src/app/api/phoenix/route.ts`
- `src/__tests__/supabaseAndSecurity.test.ts`
- `src/__tests__/phase1Security.test.ts`
- `docs/PHASE_1_SECURITY_COMPLETION_REPORT.md`
