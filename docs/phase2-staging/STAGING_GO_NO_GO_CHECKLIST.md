# Project Phoenix — Phase 2 Controlled Staging Go / No-Go Checklist

- **Branch:** `phoenix-improvement`
- **Target Environment:** Isolated Supabase Staging Project (`efuunjsqzjmkhpvtjjhh` — provisioned, currently empty)
- **Production Reference (Strictly Off-Limits):** `fiqfszrqwyjngkolcdoy`

---

## Pre-Rehearsal Readiness Status (Authoring Gate)

- **Code, SQL, Email & Preview Isolation Guards Ready:** Yes (implemented in repository; Vercel Preview env vars and live staging DB bootstrap still require manual configuration & approval below).
- **Live Staging / Resend Email QA Status:** **Not Yet Executed** (pending Vercel Preview env setup, Phase 1 DB bootstrap on `efuunjsqzjmkhpvtjjhh`, verified Resend staging domain, and QA allowlists).
- **Current Gate Verdict Before Live Staging Execution:** **`B. READY FOR STAGING REHEARSAL`**

> **Strict Verdict Policy:** Verdict **`C. STAGING REHEARSAL PASSED — AWAITING HUMAN SIGN-OFF`** **CANNOT** be granted based on local Vitest runs, mocked Resend tests, or disposable PostgreSQL 17.12 CI alone. Every gate below must carry live Supabase staging evidence first.

---

## Mandatory Staging Approval Gates (1 – 13)

| # | Gate | Required Evidence | Live Staging Status | Operator / Timestamp |
|---|---|---|---|---|
| 1 | **Staging project identity confirmed** | `efuunjsqzjmkhpvtjjhh` provisioned separately; `PHOENIX_ENV=staging`; offline preflight & read-only PG check pass; Phase 1 bootstrap pending | `[ ]` Project Provisioned (`[x]`), Phase 1 Bootstrap Pending `[ ]` | — |
| 2 | **Production & Preview isolated** | Runtime & email isolation guards verified in tests (`[x]`); Vercel Preview staging Supabase, auth secret & Resend allowlist vars configured (`[ ]`) | `[ ]` Automated Guards Tested (`[x]`), Live Vercel Preview `[ ]` | — |
| 3 | **Backup restored successfully** | Pre-migration snapshot checksummed (`sha256sum`) and restored onto scratch target with parity confirmed | `[ ]` Pending Staging Execution | — |
| 4 | **Anonymized / synthetic dataset reviewed** | Zero real names, emails, phones, DOBs, passwords, or counselling notes in staging (`anonymization_audit_signed`) | `[ ]` Pending Staging Execution | — |
| 5 | **M1–M4 reviewed and checksummed** | M1–M4 remain isolated in `docs/phase2-review-sql/migrations/`; executed sequentially on staging with exit `0` | `[ ]` Pending Staging Execution | — |
| 6 | **RLS & column-grant tests passed** | Staging PostgREST `authenticated` JWTs receive `42501` on protected `accounts`/`students` columns and `account_credentials` | `[ ]` Pending Staging Execution | — |
| 7 | **All six role scenarios passed** | Live staging checks passed for Student, Teacher, multi-institution Parent, Counsellor, Inst Admin A vs B, and Recruiter Co A vs B | `[ ]` Pending Staging Execution | — |
| 8 | **Backfill dry-run reviewed** | `--dry-run` anomaly & 40-table source count report inspected with zero blocking errors | `[ ]` Pending Staging Execution | — |
| 9 | **Human approval recorded before apply** | Explicit release manager sign-off before `--apply --confirm-staging` execution | `[ ]` Pending Human Approval | — |
| 10 | **Reverse projection & consent redaction tested** | `--apply`, outbox drain, `withdraw_recruiter_consent_atomic` (`Consent Withdrawn` + `submitted_month = NULL`), and `export-relational-to-phoenix-state --commit` 100% parity confirmed | `[ ]` Pending Staging Execution | — |
| 11 | **RPO / RTO measured** | Actual elapsed staging reverse-projection `RTO = ___m ___s` and data-loss check `RPO = ___` recorded | `[ ]` **NOT MEASURED YET** | — |
| 12 | **Supabase Advisors reviewed** | Security Advisor (`0` security findings) and Performance Advisor triaged on `<STAGING_PROJECT_REF>` | `[ ]` Pending Staging Execution | — |
| 13 | **Monitoring & recovery verified** | `reconcile_outbox_state()` healthy (`0` gaps / stale locks), `audit_logs` active, redacted logs confirmed, staging cleanup scheduled | `[ ]` Pending Staging Execution | — |

---

## Final Rehearsal Verdict Options

- [ ] **A. NOT READY** *(select if any gate fails or reveals data loss / RLS / cross-tenant / privacy regression)*
- [x] **B. READY FOR STAGING REHEARSAL** *(pre-execution status: CI + safety guards verified, awaiting staging project & rehearsal execution)*
- [ ] **C. STAGING REHEARSAL PASSED — AWAITING HUMAN SIGN-OFF** *(unlock ONLY after all 13 live staging gates above are checked with recorded evidence)*
