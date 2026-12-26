# Project Phoenix — Backup, Data Protection & Anonymization Plan

**Branch:** `phoenix-improvement`  
**Status:** Preparation Plan (**Zero Live Staging/Production Backups Read or Executed Here**)

---

## 1. Honest Verification Baseline

- Backups of live production (`fiqfszrqwyjngkolcdoy`) have **not** been queried, downloaded, or verified in this session (strictly outside task authorization).
- No production data may ever be copied directly into staging without running a verified anonymization pass first.
- For controlled Phase 2 staging rehearsal, **synthetic seed data (`buildSeededDatabase()` + synthetic edge-case fixtures)** is the default baseline. If a schema clone is later needed, only an explicit pre-anonymized synthetic snapshot may be loaded.

---

## 2. Backup Layers (Pre-Rehearsal & Pre/Post-Migration)

> **CLI Note:** Neither `supabase` CLI nor `vercel` CLI nor `pg_dump` is installed on the local Windows authoring workstation. Operators running backups from a release bastion with PostgreSQL 17 client tools (`pg_dump` / `psql` 17.x) or Supabase Dashboard PITR must verify client version compatibility (`pg_dump --version` = `17.x`) before execution.

| Backup Type | Purpose | Scope | Storage & Encryption |
|---|---|---|---|
| **Full Database Snapshot (PITR / Logical Dump)** | Complete point-in-time recovery prior to any M1–M4 rehearsal | `public` + `auth` (or staging equivalent) | Supabase automated PITR snapshot + encrypted (`AES-256` / KMS) off-box backup artifact verified by `sha256sum`. |
| **Schema-Only Backup** | Clean structural baseline & `pg_depend` diffing (`schema.sql`) | `public` DDL, constraints, indexes, policies, grants, functions | Retained in encrypted release artifact store (never containing user rows). |
| **Data-Only Pre/Post-Migration Archive** | Fast table comparison (`M1` in-DB archive + pre-backfill dump) | `phoenix_state` (`main`), `audit_logs`, `revoked_sessions`, `consent_records`, `student_profiles` | Stored inside `public.phoenix_state_archive` & `public.audit_logs_v1_backup` by **M1**, plus external compressed dump with SHA-256 checksum. |
| **Auth & Storage** | Staging identity & bucket isolation | Separate staging `auth.users` & private staging buckets (no prod storage copy) | Separate staging project; zero cross-project credentials. |

---

## 3. Backup Integrity Verification & Restore Rehearsal

A backup does **NOT** count as valid until restored and checked:
1. Compute and record cryptographic checksum (`sha256sum <backup_file>`) immediately after dump creation.
2. Restore backup onto an **isolated disposable restore target** (staging restore project or clean ephemeral PG 17 container).
3. Verify table counts, schema version (`supabase_migrations`), `phoenix_state.revision`, and SHA-256 digest of `phoenix_state.payload` match the captured pre-migration manifest.
4. Record restore start timestamp, completion timestamp, and verified row parity before granting rehearsal pass.

---

## 4. RPO & RTO Policy (Unmeasured Until Rehearsal)

- **Important:** Actual RPO and RTO metrics are **NOT YET MEASURED** on Supabase staging. Do not claim numeric RPO/RTO SLA compliance until recorded during Stage 20 of [`M1_M4_STAGING_REHEARSAL_RUNBOOK.md`](./M1_M4_STAGING_REHEARSAL_RUNBOOK.md).
- **Target Rehearsal Objectives to Validate:**
  - *Stage B rollback (`jsonb_primary` switch):* target `RPO = 0` (to be proven via single-transaction dual-write verification).
  - *Stage C Tier 2 reverse-projection (`commit_reverse_projection_atomic`):* measure total wall-clock elapsed time (`maintenance read-only on` -> `outbox drain` -> `reverse export commit` -> `verification smoke checks`) as **Measured Staging RTO**, and verify `0` lost committed transactions (`RPO`).

---

## 5. Synthetic & Anonymization Specification (Zero Real PII in Staging)

Any dataset loaded into staging must use purely synthetic records or pass all rules below while **preserving referential integrity**:

| Entity / Category | Anonymization & Referential Integrity Rules | Preserved Fields | Destroyed / Regenerated Fields |
|---|---|---|---|
| **Accounts & Profiles** | Map every account `id` / UUID deterministically inside a one-way salted staging map; assign synthetic emails `staging.<role>.<n>@staging.phoenix.invalid`; assign fresh synthetic scrypt password hashes (`StagingTest@2026!` or randomized); keep `sessionGeneration = 0`. | `id`, `role`, `is_active`, `is_demo`, `institution` FK | Real `name` -> `User <Role> <N>`, real `email`, real `passwordHash`, real `title`, `auth_user_id`. |
| **Institutions & Companies** | Rename real schools/universities/employers to `Staging Academy A`, `Staging Institute B`, `Staging Partner Co <N>`. Preserve distinct tenant grouping so cross-institution isolation tests remain valid. | Distinct IDs / groupings, `type`, `verified_partner` | Real institution/company legal names, locations -> generic cities (`Test City A/B`). |
| **Student Records** | Replace `name`, `email`, `rollNumber`, `section`, `bio`, `location`. Preserve `stageId`, `skills`, `interests`, `teacherIds` linkage, and historical test state (`dob_verified = false`, `is_adult_eligible = false`, `consent_recruiter_discovery = false` for unverified historical records; synthetic `2004-05-10` with `dob_verified = true` only for explicit adult test fixtures). | `id`, `stageId`, FK links, aggregate progress %, skill/project relations | Real student names, real emails, real roll numbers, real dates of birth, exact home locations. |
| **Guardian Relationships & Invites** | Keep multi-institution parent->child FK edges across synthetic `Staging Parent <N>` and `Staging Student <N>` profiles; regenerate all invite codes (`PHX-GDN-...`) and SHA-256 `codeHash` values using staging test codes. | Multi-institution link cardinality (`guardian_links`, `guardian_invites` expiry states) | Real parent names/phones/emails, production invite code hashes. |
| **Teacher Assignments & Submissions** | Preserve `(institution_id, teacher_id, student_id)` and `(assignment_id, submission_id, evaluation_id)` FKs; sanitize `deliverableUrl` / `artifact_url` to `https://example.invalid/artifact/<id>` and replace free-text reflections with synthetic rubric text. | Foreign-key integrity, rubric scores, statuses | Real deliverable URLs, personal names inside project titles/reflections. |
| **Recruiter Profiles & Jobs** | Map to synthetic company IDs and `Staging Recruiter <N>`; preserve `company_id` separation across at least two synthetic companies (`Staging Corp Alpha`, `Staging Corp Beta`). | `company_id` isolation, job status, skill requirements | Real recruiter names, real company contact details, real salary/internal notes. |
| **Applications & Interviews** | Preserve `(company_id, application_id, job_id, candidate_id)` linkage and pre-existing `consent_withdrawn` / `shortlisted` test states; sanitize `cover_note`, `meeting_url` (`https://meet.example.invalid/<id>`), `interviewer`, and `notes`. | Statuses, company/job/candidate FKs | Personal cover letters, real meeting URLs, real interviewer names, notes. |
| **Counsellor Notes** | Strip **100%** of real guidance narrative (`privateCounsellorNotes`, `note_body`, `guidanceReason`) and replace with synthetic fixture strings (`"Synthetic staging guidance note #<id>"`). | Row existence, counsellor/student/institution FKs | All real confidential counselling text and guidance reasons. |
| **Audit & Consent Logs** | Strip real `email`, `ip_hash`, `metadata` PII, and `target_id` emails; map `actor_user_id` to anonymized account IDs; keep `action` / timestamp ordering cleanly. | Action types, chronological ordering, structural shape | Real actor emails, real IP hashes, personal identifiers in `metadata`. |
| **Password Resets, Revoked Sessions & Files** | Purge/replace all active production reset tokens and real session `jti` entries; generate synthetic expired/unused tokens cleanly. Never import production uploaded files or signed storage paths. | Table structure / expiry boundary test cases | Real `tokenHash`, real `jti`, real file metadata/URLs. |

---

## 6. Access Control & Retention

- Only authorized release engineers may hold staging `SUPABASE_SERVICE_ROLE_KEY` and backup dumps; **zero** staging credentials may be committed to git or stored in shared plain-text tickets.
- Pre- and post-rehearsal backup files are encrypted at rest and **deleted cleanly within 30 days** of staging cleanup.
