# Project Phoenix — Staging Environment Verification Report

- **Repository:** `gauravagarwa1/PROJECT-PHOENIX`
- **Branch:** `phoenix-improvement`
- **Prepared Baseline Commit:** `cf87509f0250c2f5bed6b57d1a6e7be0941bb157` (verification scripts, `.env.staging.example`, `.gitignore` template exceptions, setup guide, tests, and this report added cleanly on top)
- **Production Reference (Isolated & Blocked):** `fiqfszrqwyjngkolcdoy`
- **Staging Project Status:** **Not yet provisioned manually by user** (`<your-staging-project-ref>`)

---

## 1. Staging Setup Instructions & Configuration Template

1. Follow [`SUPABASE_STAGING_SETUP_GUIDE.md`](./SUPABASE_STAGING_SETUP_GUIDE.md) to manually create a dedicated Supabase project (`project-phoenix-staging`) in **`South Asia (Mumbai)` (`ap-south-1`)** on PostgreSQL **17.x**.
2. Copy [`.env.staging.example`](../../.env.staging.example) to `.env.staging` (strictly protected by `.gitignore`'s `.env*` rule — never overwrite `.env.local` and never commit `.env.staging`).
3. Populate staging-only values from Supabase Dashboard (`Project Settings -> General`, `Data API`, `API Keys`, `Authentication -> URL Configuration`):
   - `PHOENIX_ENV=staging`
   - `PHOENIX_STAGING_PROJECT_REF=<staging-ref>`
   - `SUPABASE_URL=https://<staging-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_URL=https://<staging-ref>.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY=<staging-secret-key>` *(server-only, never `NEXT_PUBLIC_*`)*
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging-anon-key>` *(distinct from service-role key)*
   - `PHOENIX_AUTH_SECRET=<new-staging-only-64-hex-secret>`
   - `PHOENIX_ADMIN_INVITE_CODE=<staging-admin-invite-code>`
   - `NEXT_PUBLIC_APP_URL=https://<staging-vercel-preview-domain>`

---

## 2. Staging / Production Isolation & Preflight Controls

Implemented in [`staging-env-guard.ts`](../phase2-review-sql/scripts/staging-env-guard.ts) and [`staging-preflight.ts`](../phase2-review-sql/scripts/staging-preflight.ts):
- Enforces `PHOENIX_ENV === 'staging'`.
- Requires an explicit `PHOENIX_STAGING_PROJECT_REF` allowlist and rejects placeholder strings (`<...>`, `your-...`).
- Unconditionally blocks known/configured production project refs (`fiqfszrqwyjngkolcdoy`) in `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `PHOENIX_STAGING_PROJECT_REF`, and `STAGING_READONLY_DATABASE_URL`.
- Fails if `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL` point to mismatched project refs.
- Verifies `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured, distinct, and zero `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` exists.
- Executes completely offline (`databaseConnected: false`) and **never logs credentials**.

---

## 3. Preflight & Read-Only Connectivity Execution Boundaries

### Executed in Mocked / Synthetic Automated Verification
All `13` staging/production separation scenarios (plus backfill dry-run/idempotency, reverse-projection conflict rollback, and secret redaction) were executed offline in [`src/__tests__/phase2StagingSafety.test.ts`](../../src/__tests__/phase2StagingSafety.test.ts) using synthetic environment variables and mocks — zero live Supabase connections or real secrets used.

### How to Execute Against Real Provisioned Staging
1. **Offline Identity Check (run first, touches no database):**
   ```bash
   npx tsx docs/phase2-review-sql/scripts/staging-preflight.ts --env-file .env.staging
   ```
2. **Read-Only Connectivity Check (`[`staging-connectivity-check.ts`](../phase2-review-sql/scripts/staging-connectivity-check.ts)`):**
   - For genuine PostgreSQL `version()` + `current_database()` verification inside `BEGIN TRANSACTION READ ONLY;`, set a dedicated least-privilege read-only Postgres URI (`STAGING_READONLY_DATABASE_URL`) on a host with `psql` installed and run:
     ```bash
     npx tsx docs/phase2-review-sql/scripts/staging-connectivity-check.ts --env-file .env.staging
     ```
   - If `STAGING_READONLY_DATABASE_URL` is omitted, the script uses **only** `NEXT_PUBLIC_SUPABASE_ANON_KEY` (`GET /auth/v1/health` service health ping — **never** `SUPABASE_SERVICE_ROLE_KEY`, avoiding `/rest/v1/` OpenAPI root which requires secret keys, and running **zero** data table queries) while explicitly documenting that PostgreSQL SQL `version()` verification still requires `STAGING_READONLY_DATABASE_URL` + `psql`.

---

## 4. What Has NOT Yet Been Verified (Honest Status)
- Live connectivity against a real `project-phoenix-staging` Supabase project (`NOT RUN` — staging project not yet created).
- Live PostgreSQL `SELECT version(), current_database()` against staging (`NOT RUN` — requires provisioned staging project + `psql`).
- Execution of M1–M4 against staging (`NOT RUN` and **MUST NOT RUN** until preflight, read-only check, backup/restore, anonymization audit, and human approval pass).

---

## 5. Strict Migration Execution Warning
- Review migrations `M1`–`M4` remain strictly inside [`docs/phase2-review-sql/migrations/`](../phase2-review-sql/migrations) and MUST NOT be moved into `supabase/migrations/`.
- **NEVER** run `supabase db push`, `supabase migration up`, `apply_migration`, or raw SQL against `fiqfszrqwyjngkolcdoy`.
- Even on staging, execute M1–M4 only sequentially per [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md) after Stage 1–5 verification and backup restoration succeed.

---

## 6. Manual Actions Required From User
1. Create `project-phoenix-staging` in Supabase Dashboard (`ap-south-1`, PostgreSQL `17.x`).
2. Create local `.env.staging` from `.env.staging.example` with staging-only keys and distinct `PHOENIX_AUTH_SECRET`.
3. Configure Auth Site URL & Redirect URLs strictly for staging.
4. Run `staging-preflight.ts --env-file .env.staging` and `staging-connectivity-check.ts --env-file .env.staging`.
