# PROJECT PHOENIX — Phase 2 Database Architecture & Current-State Audit (Final Review Revision)

**Branch:** `phoenix-improvement`  
**Supabase Project:** `project-phoenix` (`ref: fiqfszrqwyjngkolcdoy`, Region: `ap-south-1`, PostgreSQL `17.12.0.002`)  
**Status:** Design & Pre-Implementation Audit Only (Zero SQL executed; `phoenix_state` untouched)

---

## 1. Live Database Baseline & Key Audit Findings

Direct read-only audit of `fiqfszrqwyjngkolcdoy`, `supabase/migrations/`, and runtime code (`src/lib/serverDb.ts`, `src/lib/rateLimit.ts`) confirmed:
- `27` public tables exist with `RLS` + `FORCE RLS` enabled (`0` security advisor lints).
- `phoenix_state` holds **`1` row (`revision = 101`)**; `audit_logs` holds **`98` rows** (`93` overlapping JSONB + `5` newer direct rows); all other **`25` normalized tables have `0` rows** and currently use `text` PKs.
- **Runtime Dependency Alert:** Phase 1 production code already executes live queries against `public.phoenix_state`, `public.audit_logs`, `public.revoked_sessions`, `public.student_profiles`, and `public.consent_records` — making explicit dependency analysis mandatory before evolving any schema table.
- **JSONB Cleanliness Findings (`phoenix_state`):** `6/9` accounts carry plaintext demo `password` without `passwordHash`; `7/10` students lack an `accounts` row; `8/12` `approved` teacher evaluations lack a nested `submission` payload; `4/4` jobs lack `recruiterProfileId`; `"NovaPay Labs"` company sits inside `accounts.institution`; `3` `revokedSessions` exist in JSONB vs `0` in SQL.

---

## 2. Target Multi-Domain Normalized Architecture

```mermaid
flowchart TB
  subgraph Platform["Platform Governance Domain (Server-Only)"]
    PA["platform_admins (Global Ops — Distinct from service_role)"]
    AC["account_credentials (Zero anon/authenticated Grants)"]
    RL["login_rate_limits (Atomic Rate Counters)"]
    RS["revoked_sessions (JTI Blocklist)"]
    AL["audit_logs (Immutable Append-Only Trigger)"]
    OUT["migration_sync_outbox (Transactional Stage B/C Sync)"]
  end

  subgraph Family["Parent Multi-Institution Identity"]
    PAR["parents (institution_id = NULL)"]
  end

  subgraph Tenant["Academic Tenant Domain (Composite FK: institution_id)"]
    INST["institutions (status, archived_at)"]
    AY["academic_years"]
    CLS["classes & cohorts"]
    ACC["accounts (Column-Grant Protected Identity)"]
    STU["students (date_of_birth + dob_verified + dynamic trigger)"]
    TEA["teachers & teacher_assignments"]
    GI["guardian_invites (Server-Only) & guardian_links"]
    COU["counsellors & counsellor_guidance_notes & guidance_meetings"]
    PTM["parent_teacher_messages (FK -> guardian_links & teachers)"]
    PRJ["projects -> project_assignments -> project_submissions -> evaluations -> certificates (Immutable)"]
  end

  subgraph Recruitment["Commercial Employment Domain (Composite FK: company_id)"]
    CMP["companies"]
    REC["recruiters"]
    JOBS["jobs -> applications -> interviews"]
    PCP["public_candidate_profiles (Only dob_verified & >=18 & Adult Stage & Active Consent)"]
  end

  INST --> AY --> CLS
  INST --> STU
  INST --> TEA
  INST --> COU
  PAR --- GI
  STU --- GI
  GI --> PTM
  STU -. "DB Trigger Sync ONLY When dob_verified=true AND >=18 AND Consented" .-> PCP
  CMP --> REC --> JOBS
  PCP --> JOBS
```

### Core Architectural Properties
1. **Verified Adult Child Safety:** `is_adult_eligible = true` requires `dob_verified = true`, `date_of_birth <= CURRENT_DATE - INTERVAL '18 years'` (dynamic PostgreSQL trigger — zero static calendar date literals!), and Stage 4–6. Recruiters query `public_candidate_profiles` only, never `students`.
2. **Column-Level & Secret Isolation:** `account_credentials`, `guardian_invites`, `password_resets`, `platform_admins`, `login_rate_limits`, `revoked_sessions`, and `migration_sync_outbox` are strictly `service_role`-only. `accounts` and `students` restrict column grants & enforce `BEFORE UPDATE` triggers protecting `primary_role`, `institution_id`, `date_of_birth`, `dob_verified`, and `is_adult_eligible`.
3. **Database-Enforced Tenant Integrity:** Composite foreign keys `(institution_id, ...)` & `(company_id, ...)` using PostgreSQL 15+ `ON DELETE SET NULL (<optional_col>)` guarantee cross-institution and cross-company isolation at the database engine level, while multi-institution parents connect flexibly across schools through per-child scoped `guardian_links`.
