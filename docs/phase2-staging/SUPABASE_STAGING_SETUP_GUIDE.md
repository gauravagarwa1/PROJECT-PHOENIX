# Project Phoenix — Beginner-Friendly Supabase Staging Project Setup Guide

**Repository:** `gauravagarwa1/PROJECT-PHOENIX` (`phoenix-improvement` branch)  
**Target Environment:** Isolated Staging (`project-phoenix-staging`)  
**Production Reference (Do NOT Use):** `fiqfszrqwyjngkolcdoy`

> **CRITICAL SAFETY RULE:** Always keep staging 100% separate from production. Never reuse your production database password, `PHOENIX_AUTH_SECRET`, or production Supabase API keys in staging, and never import real student/parent/teacher personal data into staging.

---

## Step-by-Step Setup Instructions

### 1. Open the Supabase Dashboard
1. Sign in to the Supabase web dashboard at `https://supabase.com/dashboard`.
2. Select your organization (do **not** open your existing production project `project-phoenix` / `fiqfszrqwyjngkolcdoy` for edits).

### 2. Create a New Project
1. Click **New project** in your organization dashboard.

### 3. Name the Project Clearly
1. Under **Name**, enter **`project-phoenix-staging`**.
2. Avoid generic names so it is impossible to confuse staging with production when looking at tabs or billing.

### 4. Choose a Region Close to Assam / India Pilot Users
1. Under **Region**, select **`South Asia (Mumbai)` (`ap-south-1`)**.
2. This minimizes latency for pilot users in Assam and across India and matches the production region geometry while remaining an isolated database.

### 5. Set a Unique, Strong Database Password
1. Generate a brand-new, strong database password (`>= 24` random characters) using the **Generate a password** button or a password manager.
2. Save this password in your password manager under **Project Phoenix — STAGING DB**.
3. **Never** reuse your production Supabase database password.
4. Click **Create new project** and wait a few minutes for provisioning to finish. Confirm PostgreSQL version is **17.x** (`17.12`+ matches Phase 2 verification).

### 6. Record the Staging Project Reference & API Keys Securely
Once the project is ready, note down these values from the Supabase Dashboard and copy [`.env.staging.example`](../../.env.staging.example) to a local, git-ignored `.env.staging` file (never overwrite `.env.local` unless explicitly switching local dev, and never commit `.env.staging`):

| Variable | Where to Find It in Supabase Dashboard | Safety Rule |
|---|---|---|
| `PHOENIX_STAGING_PROJECT_REF` | **Project Settings → General → Reference ID** (20-letter ID, e.g. `abcdefghijklmno...`) | Must **never** be `fiqfszrqwyjngkolcdoy`. |
| `SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_URL` | **Project Settings → Data API → Project URL** (`https://<ref>.supabase.co`) | Both must point to the exact same staging ref. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Project Settings → API Keys → Publishable / `anon` key** | Safe for client/browser use; must differ from service-role key. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Project Settings → API Keys → Secret / `service_role` key** (click Reveal) | **SERVER-ONLY.** Never put in any `NEXT_PUBLIC_*` variable or commit to Git. |

For Next.js staging runs, also generate fresh staging values for:
- `PHOENIX_AUTH_SECRET`: run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` to create a new 64-character secret used **only** for staging.
- `PHOENIX_ADMIN_INVITE_CODE`: any new staging-only passphrase for admin registration testing.

- Before enabling `RESEND_API_KEY` on staging, review [`.env.staging.example`](../../.env.staging.example) and [`STAGING_ENVIRONMENT_BLUEPRINT.md`](./STAGING_ENVIRONMENT_BLUEPRINT.md#2-staging-architecture--vercel-preview-isolation) so verified sender domain (`EMAIL_FROM`), Vercel Preview isolation, and fail-closed `PHOENIX_STAGING_EMAIL_ALLOWLIST` are configured together.

### 7. Configure Authentication Redirect URLs for Staging Only
1. In the left sidebar of `project-phoenix-staging`, go to **Authentication → URL Configuration**.
2. Set **Site URL** to your staging preview URL (e.g., `https://<your-staging-vercel-preview-domain>`).
3. Under **Redirect URLs**, add only staging URLs:
   - `https://<your-staging-vercel-preview-domain>/**`
   - `http://localhost:3000/**` *(only if testing staging locally)*
4. **Do NOT** add your live production URL (`phoenix-origin.vercel.app`) to staging Redirect URLs.

### 8. Keep Production & Staging Credentials Separate
- Keep production secrets strictly in Vercel **Production** env scope and away from `.env.staging`.
- Store staging secrets only in `.env.staging` locally (protected by `.gitignore`'s `.env*` rule) and, when deploying a preview later, exclusively under Vercel **Preview** scope targeting the staging branch.
- Verify credential separation locally with our preflight script before connecting:
  ```bash
  npx tsx docs/phase2-review-sql/scripts/staging-preflight.ts --env-file .env.staging
  ```

### 9. Configure Database Access & Backups
1. In **Project Settings → Database**, verify **SSL enforcement / Network Restrictions** allow only authorized team IPs or secure operator access if available on your plan.
2. Enable/verify **Backups / PITR** (or ensure a verified `pg_dump` backup workflow from an operator bastion is ready before testing any Phase 2 SQL).
3. Confirm extension `pgcrypto` is enabled under **Database → Extensions**.

### 10. Never Import Production Personal Data
- Do **not** restore production user tables, student emails, phone numbers, dates of birth, password hashes, or counselling notes into `project-phoenix-staging`.
- Only use synthetic test data (`buildSeededDatabase()` or synthetic test accounts described in [`BACKUP_AND_DATA_PROTECTION.md`](./BACKUP_AND_DATA_PROTECTION.md)).

---

## Next Checks Once You Create `.env.staging`
1. Run offline preflight (connects to **no** database):
   ```bash
   npx tsx docs/phase2-review-sql/scripts/staging-preflight.ts --env-file .env.staging
   ```
2. Run the strictly read-only PostgreSQL connectivity check (requires `STAGING_READONLY_DATABASE_URL` + `psql` to query `version()` & `current_database()` inside `BEGIN TRANSACTION READ ONLY;`; otherwise returns `blocked` without making REST OpenAPI calls):
   ```bash
   npx tsx docs/phase2-review-sql/scripts/staging-connectivity-check.ts --env-file .env.staging
   ```
3. Only after both pass and you review [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md), proceed cleanly with supervised rehearsal.
