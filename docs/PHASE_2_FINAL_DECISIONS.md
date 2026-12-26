# PROJECT PHOENIX — Phase 2 Final Architecture Decisions

**Branch:** `phoenix-improvement`  
**Status:** Decisions Locked for SQL Implementation Review (**Zero SQL Executed, Zero Code Modified**)  
**Scope:** Formalizes the 4 approved architectural decisions and cleanly separates **Verified Repository Facts** from **Locked Phase 2 Implementation Designs**.

---

## 1. Verified Baseline Facts vs. Phase 2 Decisions

| Dimension | Verified Repository & Live DB Facts (Observed in Session) | Locked Phase 2 Implementation Rule |
|---|---|---|
| Live database state | `project-phoenix` (`fiqfszrqwyjngkolcdoy`, PostgreSQL `17.12.0.002`, `ap-south-1`) holds `27` public tables (`5` applied migrations in `supabase_migrations`); `phoenix_state` (`1` row, `rev = 101`), `audit_logs` (`98` rows), `25` remaining tables (`0` rows). | Begin new migrations cleanly at `20261226000000_...`; archive existing rows before altering or introducing `uuid` normalized tables. |
| Phase 1 runtime SQL callers | `src/lib/serverDb.ts` directly writes `audit_logs` (`text` id) & `revoked_sessions`, reads `student_profiles(id)` before writing `consent_records`; `src/lib/rateLimit.ts` queries `audit_logs`; `src/lib/supabaseAdmin.ts` queries `phoenix_state(id)`. | Maintain runtime compatibility during Stage A → Stage B deployment transitions (never break `audit_logs`, `revoked_sessions`, `student_profiles`, or `phoenix_state` under live Phase 1 traffic). |
| JSONB student DOB gap | `src/types/phoenix.ts` (`StudentProfile`) & live `phoenix_state` store integer `age` only; `7/10` students lack `accounts` rows; `6/9` accounts hold plaintext demo `password`. | Backfill assigns placeholder `(2026 - age)-01-01` with `dob_verified = false`, forcing `is_adult_eligible = false`, `consent_recruiter_discovery = false`, and `is_discoverable = false`. |
| Candidate visibility implementation | `src/lib/authorization.ts` filters `applications` by `visibleStudentIds.has(a.candidateId)`, which currently drops applied rows completely upon consent withdrawal; `src/app/api/candidates/route.ts` rewrites full `phoenix_state` via `writeServerDb` to log reads. | Redact candidate PII/skills/portfolio immediately on consent withdrawal while retaining restricted application metadata (`"Consent Withdrawn"`); write discovery audits directly to `audit_logs`. |

---

## 2. Formalized Decisions (A1 – A4)

### Decision 1 — Historical Students Without Verified DOB & Demo Isolation
- **Rule:**
  1. Every existing or imported student record lacking a verified real birthday retains **`dob_verified = false`**.
  2. PostgreSQL `CHECK` constraints (`chk_adult_requires_verified_dob_and_stage`, `chk_consent_requires_adult`) and `BEFORE INSERT OR UPDATE` trigger (`fn_enforce_student_adult_eligibility`) unconditionally enforce:
     - `dob_verified = false` ⇒ `is_adult_eligible = false` AND `consent_recruiter_discovery = false`.
  3. `public_candidate_profiles.is_discoverable` is computed strictly as:
     `dob_verified = true AND is_adult_eligible = true AND consent_recruiter_discovery = true AND is_demo = false`.
  4. All historical synthetic profiles remain **ineligible (`is_discoverable = false`)** for real employer discovery until their DOB is formally verified via an audited verification workflow.
  5. Demo showcase records remain strictly tagged `is_demo = true`, isolated from real customer accounts/employers by `is_demo = false` filters on real discovery pools and controlled by the server-only `PHOENIX_ENABLE_DEMO_SHOWCASE` gate established in Phase 1.

---

### Decision 2 — Consent Withdrawal After an Application
- **Rule:** When an eligible adult candidate withdraws recruiter discovery consent (`consent_recruiter_discovery = false`):
  1. **Immediate Discovery Removal:** Within the same database transaction, `public_candidate_profiles.is_discoverable` flips to `false` and an immutable append-only record (`granted = false`) writes to `public.consent_records` + `audit_logs`. Candidate immediately disappears from candidate search (`/api/candidates`), approved `project_submissions`, `evaluations`, and `certificates` views.
  2. **Post-Application Redaction (`applications` & `interviews`):** Previously submitted `applications` and `interviews` rows owned by `company_id` are **preserved** (never deleted silently) for compliance/hiring audit integrity, **but** recruiter-facing DTO projections and SQL views **redact**:
     - Candidate name / display name → `"Consent Withdrawn"`
     - Portfolio summary, skills list, cover note, submitted deliverable links, teacher evaluations, and certificates → `[]` / `null` / redacted
     - UI/API status exposes explicit boolean `consentWithdrawn: true` and label `"Consent Withdrawn"`, blocking any new interview scheduling or shortlisting actions (`HTTP 403`).
  3. **Audit History:** Full historical consent toggle timestamps remain immutable inside `consent_records` and `audit_logs` (accessible only to the student, school compliance/admin if applicable, and platform ops — never exposing withdrawn candidate profiles to employers).

---

### Decision 3 — Legacy Migrations Preservation
- **Rule:**
  1. Preserve `supabase/migrations/20261204000000_phoenix_schema.sql` (plus `010000`, `020000`, `030000`) **completely unchanged** in git history (`supabase/migrations/`).
  2. Do **not** edit, delete, or rewrite any previously committed or applied migration (`20261204171332` through `20261216092211`).
  3. All Phase 2 schema evolutions will be authored cleanly as new forward-only timestamped migrations starting at `20261226000000_...` after passing dependency verification.

---

### Decision 4 — Coupled Transactional Outbox & `serverDb.ts` Compatibility Design
- **Rule:** `migration_sync_outbox` and `src/lib/serverDb.ts` transition are designed and deployed as **one unified storage abstraction (`PHOENIX_STORAGE_MODE`)**:
  - **Stage A (`jsonb_primary`):** Existing behavior (`phoenix_state` read/write + fail-closed `audit_logs` & `revoked_sessions` direct SQL calls). Zero behavioral regression.
  - **Stage B (`dual_write_verify`):** Disable cross-request stale `globalStore.__phoenixDbCache` trusting on Supabase mode; execute every mutation inside a **single PostgreSQL RPC transaction** that performs optimistic revision check (`WHERE revision = expected_revision`) on `phoenix_state`, applies normalized relational SQL updates, updates `phoenix_state`, and appends a durable `migration_sync_outbox` record (`idempotency_key UNIQUE`). Partial writes roll back atomically (`HTTP 503` — zero divergence!).
  - **Stage C (`relational_primary`):** Next.js APIs read and write strictly from normalized PostgreSQL tables inside single transactions, enqueueing idempotent reverse-projection events into `migration_sync_outbox` drained asynchronously (with exponential backoff retries, dead-letter visibility, and reconciliation checksums) to keep standby JSONB snapshots warm without blocking live requests.
