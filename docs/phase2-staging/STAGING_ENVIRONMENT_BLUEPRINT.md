# Project Phoenix — Staging Environment Blueprint

- **Branch:** `phoenix-improvement`
- **Status:** Isolation Guards Implemented in Code (**Live Staging DB Bootstrap & Vercel Preview Env Setup Pending Owner Configuration**)
- **Production Reference (Strictly Blocked / Never Target):** `fiqfszrqwyjngkolcdoy`
- **Provisioned Staging Project Reference:** `efuunjsqzjmkhpvtjjhh` (`project-phoenix-staging`, currently `0` tables / `0` migrations)

---

## 0. Staging Readiness Ledger (Code Safeguards vs. Manual Config vs. Checks)

| Category | Status | Verified Details |
|---|---|---|
| **Implemented Code Safeguards** | **Complete on `phoenix-improvement`** | • Fail-closed outbound email guard in `src/lib/emailSafety.ts` enforcing `PHOENIX_STAGING_EMAIL_ALLOWLIST` / `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST`, verified non-sandbox `EMAIL_FROM`, token/secret redaction, and non-enumerating responses.<br>• Runtime Preview/staging Supabase isolation in `src/lib/supabaseAdmin.ts`, `src/lib/serverDb.ts`, and `src/lib/rateLimit.ts` refusing `fiqfszrqwyjngkolcdoy`, conflicting `VERCEL_ENV=preview` + `PHOENIX_ENV=production`, mismatched URLs, and missing staging Supabase keys in `NODE_ENV=production`. |
| **Environment Vars Still Requiring Manual Owner Config** | **Pending Owner Action** | `.env.staging.example` contains placeholders only. Vercel **Preview** currently sets ONLY `PHOENIX_ALLOW_EPHEMERAL_STORAGE="false"` and `NEXT_PUBLIC_ENABLE_DEMO_AUTH="false"`. Owner must manually populate staging `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, staging-only `PHOENIX_AUTH_SECRET`, `PHOENIX_ENV=staging`, `NEXT_PUBLIC_APP_URL`, staging `RESEND_API_KEY`, verified staging `EMAIL_FROM`, and QA allowlists in Vercel **Preview** (leaving Production untouched). |
| **Checks Passed** | **Verified Offline & Disposable PG17 CI** | `npx tsc --noEmit`, `npm test` (including mocked `emailSafety.test.ts` & `phase2StagingSafety.test.ts`), `npm run lint`, `npm run build`, local `.env.staging` offline preflight & read-only PG check, and GitHub Actions `Phase 2 PostgreSQL 17 Integration`. |
| **Checks Still Pending Live Execution** | **Not Yet Run** | Vercel Preview end-to-end deployment test with staging env vars, Phase 1 migration + seed bootstrap on `efuunjsqzjmkhpvtjjhh`, live allowlisted Resend QA email verification test, Phase 2 M1–M4 staging rehearsal, and measured staging RPO/RTO. |

---

## 1. Environment Safety Audit & Separation Matrix

### Verified Findings from Local Repository Configuration
- `.env.example` documents `PHOENIX_AUTH_SECRET`, `PHOENIX_ADMIN_INVITE_CODE`, `PHOENIX_ENABLE_DEMO_SHOWCASE`, `NEXT_PUBLIC_ENABLE_DEMO_AUTH`, `ALLOW_DEMO_RESET`, `RESEND_API_KEY`, `EMAIL_FROM`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PHOENIX_ALLOW_EPHEMERAL_STORAGE`, `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `OPENAI_API_KEY`, `OPENAI_MODEL`.
- `src/app/api/` routes also read `NEXTAUTH_SECRET` (fallback auth secret name), `SUPABASE_SECRET_KEY` (alternate server key name), `NEXT_PUBLIC_APP_URL`, `PHOENIX_TRUST_PROXY_HEADERS`, `PHOENIX_STORAGE_MODE` (planned Stage B/C), and `VERCEL_OIDC_TOKEN` (present in `.env.local`).
- Local `.env.local` currently configures `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PHOENIX_AUTH_SECRET`, `PHOENIX_ALLOW_EPHEMERAL_STORAGE`, `NEXT_PUBLIC_ENABLE_DEMO_AUTH`, and `VERCEL_OIDC_TOKEN` — with **both URL variables pointing to production ref `fiqfszrqwyjngkolcdoy`**.
- Prior to hardening, CLI migration tools (`backfill-phase2-relational.ts`, `drain-outbox-worker.ts`, `export-relational-to-phoenix-state.ts`) defaulted to reading `SUPABASE_URL ?? NEXT_PUBLIC_SUPABASE_URL` with zero target validation. **Fixed** via [`staging-env-guard.ts`](../phase2-review-sql/scripts/staging-env-guard.ts), which enforces fail-closed blocking on any production ref (`fiqfszrqwyjngkolcdoy`).

### Public vs. Server-Only Variables

| Variable | Classification | Staging Requirement | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | **Public (browser-bundled)** | `https://<STAGING_PROJECT_REF>.supabase.co` | Must match `SUPABASE_URL` ref exactly. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Public (browser-bundled)** | Staging publishable/anon key | Distinct from `SUPABASE_SERVICE_ROLE_KEY`. |
| `NEXT_PUBLIC_ENABLE_DEMO_AUTH` | **Public (browser UI toggle)** | `"false"` (test real auth) or `"true"` (if explicitly testing demo cards under server flag) | Never grants access alone (`PHOENIX_ENABLE_DEMO_SHOWCASE` controls server). |
| `NEXT_PUBLIC_APP_URL` | **Public** | Staging Vercel preview/branch URL | Used for password reset links (`resolveRequestOrigin`). |
| `SUPABASE_URL` | **Server-Only** | `https://<STAGING_PROJECT_REF>.supabase.co` | Never target `fiqfszrqwyjngkolcdoy`. |
| `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY` | **Server-Only (Privileged)** | Separate staging secret key | Bypasses RLS; strictly prohibited in `NEXT_PUBLIC_*`. |
| `PHOENIX_AUTH_SECRET` | **Server-Only** | Distinct random 64-hex string for staging | Must NOT reuse production signing secret (isolates staging cookies). |
| `PHOENIX_ADMIN_INVITE_CODE` | **Server-Only** | Staging-specific invite code | Required when registering non-demo admins in `NODE_ENV=production` builds. |
| `PHOENIX_ENABLE_DEMO_SHOWCASE` | **Server-Only** | `"false"` during security rehearsal | Prevents quickDemoRole / demo account bypass testing ambiguity. |
| `PHOENIX_ALLOW_EPHEMERAL_STORAGE` | **Server-Only** | `"false"` | Guarantees missing DB creds fail HTTP `503` instead of silent `/tmp` fallback. |
| `PHOENIX_ENV` | **Runner Guard (Server/CLI)** | `"staging"` | Enables restricted email & migration staging guards. Must never be `"production"` on Vercel Preview. |
| `PHOENIX_STAGING_PROJECT_REF` | **Runner Guard (Server/CLI)** | `"efuunjsqzjmkhpvtjjhh"` *(staging ref)* | Explicit allowlist; blocks `fiqfszrqwyjngkolcdoy` unconditionally. |
| `PHOENIX_CONFIRM_STAGING_MUTATION` | **Runner Mutation Gate** | `"I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY"` | Required alongside `--confirm-staging` for `--apply`, outbox drain, and `--commit`. |
| `RESEND_API_KEY` | **Server-Only** | Separate staging Resend key (`re_...`, never production key) | Configured **manually by owner** in Vercel Preview / `.env.staging`. Never prefix with `NEXT_PUBLIC_`. |
| `EMAIL_FROM` | **Server-Only** | `"Project Phoenix Staging <staging-noreply@your-verified-domain.com>"` | Explicit verified staging sender domain required in `staging` / Vercel Preview; `onboarding@resend.dev` & production domains are rejected. |
| `PHOENIX_STAGING_EMAIL_ALLOWLIST` | **Server-Only** | Comma-separated exact QA email addresses | Fail-closed when unset/empty/malformed in `PHOENIX_ENV=staging` or `VERCEL_ENV=preview`. |
| `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST` | **Server-Only** | Optional comma-separated exact domains | Matches exact recipient domain only (never subdomains). |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | **Server-Only** | Unset or staging-only quota keys | Keep unset during DB rehearsal to avoid burning prod AI quota. |

---

## 2. Staging Architecture & Vercel Preview Isolation

- **[Verified Supabase Separation]** Staging Supabase project `efuunjsqzjmkhpvtjjhh` (`project-phoenix-staging`, `ap-south-1`, PostgreSQL `17.12`) is strictly isolated from production `fiqfszrqwyjngkolcdoy`.
- **[Verified Vercel Git Branch Mapping (`prj_qQyMn9XJROsEpReeZTU3rspCnXZ3`)]**
  - `main` deploys to **Vercel Production** (`phoenix-origin.vercel.app`), which holds all production Supabase variables and production `PHOENIX_AUTH_SECRET` — **leave 100% untouched**.
  - `phoenix-improvement` deploys strictly as a **Vercel Preview** deployment (`target: null`, branch alias `https://project-phoenix-git-phoenix-improvement-gauravagarwal13252-3327.vercel.app`) with Vercel SSO Deployment Protection enabled (`all_except_custom_domains`).
  - Vercel Preview currently configures only `PHOENIX_ALLOW_EPHEMERAL_STORAGE="false"` and `NEXT_PUBLIC_ENABLE_DEMO_AUTH="false"`. Zero Supabase secrets or Resend keys have been provisioned on Preview yet.
- **[Required Manual Configuration by Project Owner (Vercel Preview Scope ONLY)]**
  Configure the following in **Vercel -> Project Settings -> Environment Variables -> Preview** (optionally scoped to branch `phoenix-improvement`; **NEVER modify Production**):
  1. `NEXT_PUBLIC_SUPABASE_URL` = `https://efuunjsqzjmkhpvtjjhh.supabase.co`
  2. `NEXT_PUBLIC_SUPABASE_ANON_KEY` = staging publishable key (`sb_publishable_...` from `efuunjsqzjmkhpvtjjhh`)
  3. `SUPABASE_URL` = `https://efuunjsqzjmkhpvtjjhh.supabase.co`
  4. `SUPABASE_SERVICE_ROLE_KEY` = staging secret key (`sb_secret_...` from `efuunjsqzjmkhpvtjjhh`)
  5. `PHOENIX_AUTH_SECRET` = freshly generated staging-only random 64-hex string (distinct from Production)
  6. `PHOENIX_ENV` = `staging`
  7. `NEXT_PUBLIC_APP_URL` = `https://project-phoenix-git-phoenix-improvement-gauravagarwal13252-3327.vercel.app`
  8. `RESEND_API_KEY` = staging-only Resend API key (do not reuse production Resend key)
  9. `EMAIL_FROM` = verified staging sender domain (e.g., `"Project Phoenix Staging <staging-noreply@your-verified-staging-domain>"`)
  10. `PHOENIX_STAGING_EMAIL_ALLOWLIST` and/or `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST` = approved QA inbox addresses / domains
  11. Retain `PHOENIX_ALLOW_EPHEMERAL_STORAGE="false"`, `PHOENIX_ENABLE_DEMO_SHOWCASE="false"`, `NEXT_PUBLIC_ENABLE_DEMO_AUTH="false"`, and `ALLOW_DEMO_RESET="false"`.

### Resend Domain Setup, Fail-Closed Email Guard, Testing & Troubleshooting

- **Resend Setup (Manual Owner Steps):**
  1. Create a staging-scoped Resend API key (restricted to sending on your staging subdomain/domain).
  2. Verify a dedicated staging sender domain or subdomain (e.g. `staging.yourdomain.com`) in Resend by publishing its DNS `SPF`, `DKIM`, and `DMARC` records.
  3. Set `EMAIL_FROM` to that verified address — [src/lib/emailSafety.ts](../../src/lib/emailSafety.ts) automatically rejects missing `EMAIL_FROM`, Resend's sandbox `onboarding@resend.dev` / `*.resend.dev`, placeholder domains, header CRLF characters, and any production sender domain (`PHOENIX_PRODUCTION_EMAIL_DOMAIN` / `phoenix-origin.vercel.app`).
  4. Populate `PHOENIX_STAGING_EMAIL_ALLOWLIST` (exact QA addresses) and/or `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST` (exact domains). Leaving both empty in `PHOENIX_ENV=staging` or `VERCEL_ENV=preview` **fails closed** and blocks all outbound emails before invoking `fetch("https://api.resend.com/emails", ...)`.
- **Route Enforcement & Anti-Enumeration Guarantees:**
  - `sendEmailVerificationEmail()` and `sendPasswordResetEmail()` both call `validateOutboundEmailDispatch()` and scrub tokens/keys via `redactEmailLogSecrets()` on transport failures.
  - `/api/auth/register` and `/api/auth/admin-reset-link` validate recipient allowlist, sender config, and staging origin before persisting accounts/tokens.
  - `/api/auth/resend-verification` and `/api/auth/forgot-password` return generic non-enumerating `200` responses without issuing or rotating tokens when an email target is outside the staging allowlist.
- **Testing & Troubleshooting:**
  - Run automated mocked email safety & Preview isolation verification offline via `npm test` ([src/__tests__/emailSafety.test.ts](../../src/__tests__/emailSafety.test.ts)) — zero live emails dispatched.
  - *Troubleshooting `503` on registration / forgot-password in Preview:* confirm `RESEND_API_KEY`, verified `EMAIL_FROM`, HTTPS non-production `NEXT_PUBLIC_APP_URL`, non-production Supabase URLs, and a valid entry in `PHOENIX_STAGING_EMAIL_ALLOWLIST` / `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST` (wildcards `*` and blank trailing commas fail closed intentionally).
  - *Troubleshooting silent `200` on forgot-password / resend in Preview:* check whether the test email belongs to the active QA allowlist; non-allowlisted recipients intentionally trigger non-enumerating `200` responses without contacting Resend.

---

## 3. Required Supabase Staging Project Configuration & PostgreSQL Version

- **[Verified Requirement]** PostgreSQL **17.12+** (matches production `17.12.0.002` recorded in [`PHASE_2_FINAL_DECISIONS.md`](../PHASE_2_FINAL_DECISIONS.md) and CI `postgres:17.12-alpine`).
- **[Recommendation]** Provision in region `ap-south-1` (Mumbai) alongside Vercel function region `bom1` to match production latency characteristics.
- **[Verified Extensions Required]** `pgcrypto` (used by `gen_random_uuid()`, `sha256` / `encode(..., 'hex')`, rate limiting, invite hashes). No unsupported custom extensions are used by M1–M4.

---

## 4. Auth Configuration & Redirect URLs

- **[Verified Architecture]** Application session cookies (`phoenix_session`) are currently minted and verified server-side via HMAC-SHA256 (`src/lib/auth.ts`) with scrypt hashes stored in `phoenix_state` / `account_credentials`.
- **[Verified Schema Dependency]** M2/M3 RLS helpers (`phoenix_rls_*`) and `auth.uid()` rely on Supabase Auth schema (`auth.uid()`, `accounts.auth_user_id`).
- **[Recommendation for Staging Auth Config]**
  - Site URL: `https://<STAGING_VERCEL_PREVIEW_DOMAIN>`
  - Redirect URLs allowlist: `https://<STAGING_VERCEL_PREVIEW_DOMAIN>/**`, `http://localhost:3000/**` (local dev only when `.env.local` points to `<STAGING_PROJECT_REF>`).
  - Never add production domain (`phoenix-origin.vercel.app`) to staging Auth redirects, and vice versa.
  - Disable third-party OAuth providers on staging unless staging-specific OAuth app credentials exist.

---

## 5. Storage Bucket & Policy Plan

- **[Verified Repository State]** Today, student deliverables use URL links (`deliverableUrl` validated via `isSafeHttpUrl` in `src/lib/auth.ts`), and **zero** active `supabase.storage` buckets or file-upload API routes exist in `src/` or `supabase/migrations/`.
- **[Recommendation When Storage Uploads Are Introduced]**
  - Bucket `phoenix-staging-submissions` (private, `public = false`, max file size enforced e.g. `10 MB`, MIME allowlist `application/pdf`, `image/png`, `image/jpeg`).
  - Bucket `phoenix-staging-certificates` (private/signed URL only).
  - Prefix object paths strictly by `<institution_id>/<student_id>/<assignment_id>/...` so RLS storage policies check owning student / assigned teacher / same-institution admin and reject cross-tenant reads/writes (`consent_withdrawn` blocks recruiter access).
  - Never sync real production Storage objects into staging.

---

## 6. Edge Functions & Secrets Separation

- **[Verified Repository State]** No active Supabase Edge Functions (`supabase/functions/`) exist in the repository; all backend endpoints run inside Next.js API routes (`src/app/api/**`).
- **[Separation Rule]** Staging secrets (`PHOENIX_AUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `PHOENIX_ADMIN_INVITE_CODE`) must be uniquely generated per environment. Use `RESEND_API_KEY=""` (or a Resend test/sink domain) so staging password resets never email real users.

---

## 7. RLS & Database Role Requirements

- **[Verified in M2/M3/M4 & PG17 CI]**
  - Roles required: standard Supabase `anon`, `authenticated`, `service_role`, `postgres` / `supabase_admin`.
  - All 52 public tables (`49` M2 + `3` evolved v1 tables) must have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
  - `anon` holds zero privileges on student, account, privacy, and operational tables.
  - `authenticated` holds restricted column grants (`SELECT` only on safe projections of `accounts` and `students`), while RLS delegates strictly to M3's 10 `phoenix_rls_*` `SECURITY DEFINER` boolean helpers (`SET search_path = ''`, `SET row_security = off`).
  - Recruiters read applications/interviews strictly through `recruiter_application_views` and `recruiter_interview_views`.

---

## 8. Network & Access Restrictions

- **[Recommendation]**
  - Restrict staging Supabase SQL Editor & direct Postgres (`5432` / `6543`) network access (IP allowlist / SSO MFA) to release operators only.
  - Enable Vercel Preview Authentication / Deployment Protection on the staging URL so public web crawlers and unauthenticated visitors cannot access synthetic rehearsal portals.
  - Require SSL (`sslmode=verify-full` or Supabase default TLS) for all Postgres `psql` connections during staging runbook execution.

---

## 9. Monitoring & Log Retention

- **[Verified Controls]** `audit_logs` stores append-only security/auth/consent/rollback records; `migration_sync_outbox` + `reconcile_outbox_state()` report `pending_count`, `stale_processing_count`, `dead_letter_count`, and `causal_version_gap_count`.
- **[Staging Redaction Rule]** All CLI scripts route JSON output through `redactSensitiveForLog()` so keys, tokens, password hashes, emails, phones, DOBs, and private notes are redacted from stdout logs.
- **[Recommendation]** Retain staging Postgres logs and CI test artifacts for `14`–`30` days (`phase2-postgres17.yml` retains logs `14` days).

---

## 10. Cost Considerations & Cleanup Policy

- **[Recommendation]**
  - Use a small disposable staging tier (`Free` or `Pro` branch/sandbox project paused immediately after sign-off).
  - Run `DELETE FROM login_rate_limits WHERE updated_at < now() - interval '1 day';` or scheduled cleanup during soak tests so synthetic load does not bloat operational tables.
  - **Cleanup Policy:** After staging rehearsal passes sign-off (`C`), export all audit metrics/timings (`RPO`/`RTO`, parity reports, Advisor outputs), wipe or pause the temporary staging project, and never leave stale staging service-role keys active in developer `.env.local` files.
