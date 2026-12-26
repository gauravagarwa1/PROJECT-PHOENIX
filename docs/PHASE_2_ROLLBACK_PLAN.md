# PROJECT PHOENIX — Phase 2 Rollback & Proven Rehearsal Plan (Final Review Revision)

**Rollback Readiness Principle:** Rollback after relational cutover must be **rehearsed and verified in staging** before any production switch. Production cutover (`Stage C: relational_primary`) is blocked until a complete reverse-projection rehearsal, data parity report, restore test, multi-institution parent preservation test, and measured RPO/RTO run cleanly on a staging database branch clone.

---

## 1. Complete Table-by-Table Reverse-Projection Inventory (`Relational -> phoenix_state`)

Every Phase 2 table maps explicitly during `scripts/export-relational-to-phoenix-state.ts` (inside a read-consistent `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ` snapshot):

| Normalized SQL Source Table(s) | Reverse Target (`PhoenixDatabase` / Backup) | Lossless Preservation & Downgrade Rules |
|---|---|---|
| `accounts` + `account_credentials` | `accounts[]` (`passwordHash`, `sessionGeneration`, `passwordUpdatedAt`, `institution` string resolved cleanly; parents resolve primary child's `institution` string for legacy compatibility) | 1:1 preservation of scrypt hashes & `sessionGeneration` so signed user sessions survive rollback without forcing password resets! |
| `platform_admins` | Archived in `platform_admins_backup` | Phase 1 schema has no separate table; kept intact in SQL ops table without leaking to `phoenix_state`. |
| `institutions` + `academic_years` + `classes` + `cohorts` | Resolved back into string `institution`, `classOrYear`, `section` | Educational institution names preserved cleanly. |
| `students` + `public_candidate_profiles` + `counsellor_guidance_notes` + `student_timeline_events` + `skills` | `students[]` | Maps `date_of_birth` -> exact integer age `extract(year from age(current_date, date_of_birth))`, sets `isAdultEligibleForRecruitment = (dob_verified AND is_adult_eligible)`, copies `skills[]`, `interests[]` (from `career_assessments`), `timeline[]`, and `privateCounsellorNotes` (from `counsellor_guidance_notes`). `dob_verified` flags also retain backup table preservation for re-upgrade! |
| `teachers` + `teacher_assignments` | `teachers[]`, `students[].teacherIds[]` | Explodes active `teacher_assignments` back to `teacherIds[]`. *(Cohort/class-only links expanded to matching students in that class/cohort.)* |
| `parents` + `guardian_links` | `parents[]`, `students[].parentId`, **`guardian_links_rollback_archive`** | Deterministically selects the earliest non-revoked child link (ordered by `verified_at ASC, id ASC`) as `parent.childStudentId` (`students[].parentId` set across all linked children where legacy `parentId` allows). **Every secondary or multi-institution `guardian_links` row is preserved in SQL `public.guardian_links_rollback_archive` (`is_primary_legacy = false`)** AND flagged in the pre-rollback parity report so zero multi-child links are dropped silently and re-upgrade restores every child link cleanly. |
| `counsellors` + `guidance_meetings` | `counsellors[]`, `guidanceMeetings[]` | 1:1 preservation. |
| `guardian_invites` | `guardianInvites[]` | Preserves `studentId`, `codeHash`, `expiresAt`, `usedAt`, `usedByParentId`. |
| `password_resets` | `passwordResets[]` | Preserves unexpired/recent `tokenHash` + `usedAt` so in-flight reset emails still work after rollback. |
| `revoked_sessions` | `revokedSessions[]` + SQL `public.revoked_sessions` | Unexpired revoked `jti` entries (`expires_at > now()`) remain active in both stores. |
| `consent_records` | `consentRecords[]` | Complete consent grant & withdrawal timeline exported 1:1. |
| `projects` | `projects[]` | Global + custom projects exported cleanly. |
| `project_assignments` + `project_submissions` + `evaluations` | `studentProjects[]` | Reassembles `status`, `bookmarked`, `completedMilestones`, nested `submission`, nested `aiReport`, and nested `teacherReview` (preserving historical reviews cleanly even when `submission_id IS NULL`). |
| `certificates` | `certificates[]` | Exact credential codes, scores, and `revoked_at` status preserved. |
| `career_assessments` + `learning_resources` + `opportunities` | `careerPrep[]`, `careers[]`, `specializations[]`, `mentors[]`, `mentorshipRequests[]` | 1:1 export. |
| `companies` + `recruiters` + `jobs` + `applications` + `interviews` | `companies[]`, `jobs[]`, `applications[]`, `interviews[]`, recruiter `accounts[]` | All open/paused/closed jobs, match scores, cover notes, and interviews preserved 1:1. |
| `parent_teacher_messages` | `parentTeacherMessages[]` | Preserves message body, read state, parent/teacher IDs. |
| `notifications` | `notifications[]` | Exports non-dismissed + recent notifications cleanly (`is_read`, `recipientRole`, `recipientProfileId`). |
| `audit_logs` | `auditLogs[]` + preserved SQL `public.audit_logs` | Deduplicated latest entries written into `phoenix_state` (`audit_logs` SQL table never truncated). |
| `login_rate_limits` | Preserved in SQL (`rate_limits` backup) | No JSONB target needed (runtime Phase 1 memory/audit fallback resumes automatically). |

---

## 2. Three-Tier Rollback Procedures & Measured Rehearsal Mandate

- **Tier 1 — Stage B (`dual_write_verify` → `jsonb_primary`):** Atomic Stage B transactions updated `phoenix_state` alongside normalized tables on every request. Flip `PHOENIX_STORAGE_MODE=jsonb_primary` (`RPO = 0`, instant env flip).
- **Tier 2 — Stage C (`relational_primary` → `jsonb_primary`):**
  1. Enable `PHOENIX_MAINTENANCE_READONLY=true` to freeze mutations cleanly (no split-brain writes during projection).
  2. Drain `migration_sync_outbox` OR execute `scripts/export-relational-to-phoenix-state.ts` (`REPEATABLE READ`) -> write `public.phoenix_state`.
  3. Validate parity counts & checksums -> flip `PHOENIX_STORAGE_MODE=jsonb_primary` -> disable maintenance mode -> run smoke checks (`login`, `register`, `guardian-invite`, `recruiter`, `logout`).
- **Tier 3 — Catastrophic Recovery:** Restore `public.phoenix_state_archive` (`snapshot_tag = 'pre_phase2_rev_101'`) + `audit_logs_v1_backup` or Supabase PITR recovery branch.

### Mandatory Pre-Cutover Staging Rehearsal Gate
Production cutover (`Stage B` -> `Stage C`) is **blocked** until the following evidence is recorded from an isolated Supabase staging clone:
1. Full rehearsal run executing M1–M4 + backfill (`--apply`), followed by synthetic Stage C writes across all 6 roles.
2. Live execution of Tier 2 reverse-export + restore back to `jsonb_primary`.
3. Passing parity verification script (row counts, relationship consistency, credential login continuity, multi-institution `guardian_links_rollback_archive` preservation, consent withdrawal persistence).
4. **Actual measured staging metrics recorded:** `Measured RPO = <actual>`, `Measured RTO = <actual minutes>`, signed off before scheduling production cutover.
