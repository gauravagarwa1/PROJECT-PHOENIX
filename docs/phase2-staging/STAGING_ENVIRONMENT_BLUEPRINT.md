# Project Phoenix — Staging Environment Blueprint

**Branch:** `phoenix-improvement`  
**Status:** Preparation Blueprint (**No Staging Supabase Project Provisioned or Connected Yet**)  
**Production Reference (Strictly Blocked / Never Target):** `fiqfszrqwyjngkolcdoy`  
**Staging Reference Placeholder:** `<STAGING_PROJECT_REF>`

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
| `PHOENIX_ENV` | **Runner Guard (Server/CLI)** | `"staging"` | Required by `staging-env-guard.ts`. |
| `PHOENIX_STAGING_PROJECT_REF` | **Runner Guard (Server/CLI)** | `"<STAGING_PROJECT_REF>"` | Explicit allowlist; blocks `fiqfszrqwyjngkolcdoy` unconditionally. |
| `PHOENIX_CONFIRM_STAGING_MUTATION` | **Runner Mutation Gate** | `"I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY"` | Required alongside `--confirm-staging` for `--apply`, outbox drain, and `--commit`. |
| `RESEND_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` | **Server-Only** | Unset or sandbox keys | Keep unset during DB rehearsal to avoid sending external emails or burning prod AI quota. |

---

## 2. Staging Architecture & Isolation

- **[Recommendation]** Provision a dedicated Supabase project (`project-phoenix-staging`) rather than sharing schemas with `fiqfszrqwyjngkolcdoy`. If a Supabase Branching workflow is unavailable on the current plan, a second separate Supabase project provides hard database, auth, storage, network, and billing isolation.
- **[Recommendation]** Deploy the staging Next.js preview exclusively from a dedicated staging Vercel Preview Environment (`phoenix-improvement` branch) with branch-scoped environment variables (`Preview` scope only, never `Production`).
- **[Verified]** All production client requests, webhooks, Vercel Production env vars, and `fiqfszrqwyjngkolcdoy` databases remain completely untouched.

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
