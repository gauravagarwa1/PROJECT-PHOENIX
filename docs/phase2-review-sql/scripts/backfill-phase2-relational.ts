/**
 * REVIEW-ONLY SCRIPT: Complete Idempotent JSONB -> Relational Backfill
 * File: docs/phase2-review-sql/scripts/backfill-phase2-relational.ts
 * Status: UNEXECUTED REVIEW ARTIFACT (Supports --dry-run, --apply, --resume & partial-failure recovery)
 */

import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PhoenixDatabase, StudentProfile } from '../../../src/types/phoenix';
import { assertStagingMigrationEnv, redactSensitiveForLog } from './staging-env-guard';

export type BackfillMode = 'dry-run' | 'apply';

export interface BackfillAnomaly {
  severity: 'error' | 'warning';
  entity: string;
  id: string;
  message: string;
}

export interface EntityCountReport {
  source: number;
  destination: number;
  matched: boolean;
}

export type M2TableCategory =
  | 'migrated_from_source'
  | 'intentionally_empty_v1'
  | 'system_operational'
  | 'rollback_or_archive'
  | 'evolved_v1_table';

export const M2_COMPLETE_TABLE_INVENTORY: Record<string, { category: M2TableCategory; notes: string }> = {
  institutions: { category: 'migrated_from_source', notes: 'Derived from distinct educational institutions across accounts, students, teachers, and counsellors' },
  academic_years: { category: 'migrated_from_source', notes: 'Initial active academic year derived from seededAt calendar cycle (overridable via options)' },
  classes: { category: 'intentionally_empty_v1', notes: 'Reserved for structured relational timetables; v1 stores text labels in students.class_label / section' },
  cohorts: { category: 'intentionally_empty_v1', notes: 'Reserved for multi-class relational cohorts created after Phase 2 institution onboarding' },
  companies: { category: 'migrated_from_source', notes: 'Commercial employers migrated from PhoenixDatabase.companies' },
  accounts: { category: 'migrated_from_source', notes: 'Login accounts migrated from PhoenixDatabase.accounts (zero synthetic accounts created for profile-only records)' },
  account_credentials: { category: 'migrated_from_source', notes: '1:1 scrypt credentials for real accounts only; existing valid hashes preserved across resumes' },
  user_roles: { category: 'migrated_from_source', notes: 'Initial role binding per real account in public.accounts' },
  platform_admins: { category: 'intentionally_empty_v1', notes: 'Out-of-band DBA-only platform operators; never inferred automatically from JSONB profiles' },
  students: { category: 'migrated_from_source', notes: 'Learner profiles; profile-only legacy students keep account_id = NULL without fabricated credentials' },
  public_candidate_profiles: { category: 'migrated_from_source', notes: 'Derived 1:1 discovery projection; forced is_discoverable = false when dob_verified = false' },
  teachers: { category: 'migrated_from_source', notes: 'Mentor/teacher profiles; profile-only seed teachers keep account_id = NULL without credentials' },
  parents: { category: 'migrated_from_source', notes: 'Institution-agnostic guardian identities (account_id NULL if profile-only)' },
  counsellors: { category: 'migrated_from_source', notes: 'Guidance counsellors (account_id NULL if profile-only)' },
  recruiters: { category: 'migrated_from_source', notes: 'Derived from accounts where primary_role = recruiter, linked to commercial companies' },
  guardian_invites: { category: 'migrated_from_source', notes: 'Hashed single-use guardian verification invitations' },
  guardian_links: { category: 'migrated_from_source', notes: 'Institution-scoped verified parent-to-child links' },
  guardian_links_rollback_archive: { category: 'rollback_or_archive', notes: 'Populated atomically during Stage C reverse export to preserve multi-institution guardian links' },
  student_rollback_archive: { category: 'rollback_or_archive', notes: 'Populated atomically during Stage C reverse export to preserve DOB, dob_verified, consent & account mappings' },
  teacher_assignments: { category: 'migrated_from_source', notes: 'Same-institution student-to-teacher mappings; legacy cross-institution seed links skipped cleanly with warnings' },
  projects: { category: 'migrated_from_source', notes: 'Global project curriculum catalog' },
  project_assignments: { category: 'migrated_from_source', notes: 'Student project lifecycle records (`studentProjects`)' },
  project_submissions: { category: 'migrated_from_source', notes: 'Submitted student artifacts linked to `(institution_id, assignment_id, student_id)`' },
  evaluations: { category: 'migrated_from_source', notes: 'Provisional AI reports & final teacher reviews (nullable `submission_id` for legacy reviews)' },
  certificates: { category: 'migrated_from_source', notes: 'Immutable issued certificates (`ON DELETE RESTRICT` across all provenance FKs)' },
  skills: { category: 'migrated_from_source', notes: 'Normalized student skill records' },
  career_assessments: { category: 'migrated_from_source', notes: 'Interest affinity signals extracted per student' },
  career_prep_profiles: { category: 'migrated_from_source', notes: 'Mock interview & resume prep metrics (`careerPrep`)' },
  career_pathways: { category: 'migrated_from_source', notes: 'Reference career pathways (`careers`)' },
  higher_ed_specializations: { category: 'migrated_from_source', notes: 'Reference degree/stream specializations (`specializations`)' },
  mentors: { category: 'migrated_from_source', notes: 'External industry mentors (`mentors`)' },
  mentorship_requests: { category: 'migrated_from_source', notes: 'Student-to-mentor outreach requests' },
  guidance_meetings: { category: 'migrated_from_source', notes: 'Scheduled/completed counsellor meetings' },
  counsellor_guidance_notes: { category: 'migrated_from_source', notes: 'Confidential counsellor notes isolated from students/parents/recruiters' },
  parent_teacher_messages: { category: 'migrated_from_source', notes: 'Verified guardian-teacher correspondence' },
  student_portfolios: { category: 'migrated_from_source', notes: 'Per-student visibility-controlled portfolio metadata' },
  student_timeline_events: { category: 'migrated_from_source', notes: 'Longitudinal Stage 1-6 achievement events' },
  learning_resources: { category: 'intentionally_empty_v1', notes: 'Reserved for structured standalone course/resource CMS entries in Phase 2+' },
  opportunities: { category: 'intentionally_empty_v1', notes: 'Reserved for non-job scholarships/competitions catalog in Phase 2+' },
  jobs: { category: 'migrated_from_source', notes: 'Commercial company job postings' },
  applications: { category: 'migrated_from_source', notes: 'Student job applications (`company_id` scoped)' },
  interviews: { category: 'migrated_from_source', notes: 'Interview schedules enforcing `(company_id, application_id, job_id, candidate_id)` consistency' },
  notifications: { category: 'migrated_from_source', notes: 'User and broadcast portal notifications' },
  password_resets: { category: 'migrated_from_source', notes: 'Hashed password recovery tokens' },
  login_rate_limits: { category: 'system_operational', notes: 'Runtime PostgreSQL rate-limiting counter buckets' },
  migration_runs: { category: 'system_operational', notes: 'Idempotent backfill step checkpoints, source revision & SHA-256 locks' },
  migration_sync_outbox: { category: 'system_operational', notes: 'Transactional Stage B/C event outbox queue with CSPRNG lease_token fencing' },
  migration_sync_checkpoints: { category: 'system_operational', notes: 'Per-aggregate causal projection version watermarks' },
  phoenix_state_standby: { category: 'system_operational', notes: 'Warm-standby relational JSONB projection updated atomically by snapshot_sync outbox events' },
  audit_logs: { category: 'evolved_v1_table', notes: 'Live v1 SQL table additively evolved & merged cleanly with JSONB auditLogs' },
  revoked_sessions: { category: 'evolved_v1_table', notes: 'Live v1 SQL table additively evolved with JWT `jti` revocations' },
  consent_records: { category: 'evolved_v1_table', notes: 'Live v1 SQL table additively evolved with `student_uuid` & `institution_id`' },
};

export interface BackfillResult {
  mode: BackfillMode;
  runKey: string;
  sourceRevision: number;
  payloadSha256: string;
  academicYearUsed: { label: string; startsOn: string; endsOn: string };
  resumedFromStep?: string;
  completedSteps: string[];
  anomalies: BackfillAnomaly[];
  entityCounts: Record<string, EntityCountReport>;
  tableInventory: typeof M2_COMPLETE_TABLE_INVENTORY;
  accountsRequiringPasswordReset: string[];
  profileOnlyRecordsWithoutAccount: {
    students: string[];
    teachers: string[];
    parents: string[];
    counsellors: string[];
  };
}

export interface BackfillStoreAdapter {
  readSourceState(): Promise<{
    revision: number;
    payload: PhoenixDatabase;
    sqlAuditLogs: Array<{
      id: string;
      actor_user_id: string;
      actor_role: string;
      action: string;
      target_type: string;
      target_id?: string | null;
      metadata?: Record<string, unknown>;
      created_at: string;
    }>;
  }>;
  getMigrationRun(runKey: string): Promise<{
    run_key: string;
    source_revision: number;
    payload_sha256: string;
    last_completed_step: string;
    status: string;
  } | null>;
  saveMigrationRun(run: {
    run_key: string;
    source_revision: number;
    payload_sha256: string;
    last_completed_step: string;
    status: 'in_progress' | 'completed' | 'aborted_revision_conflict' | 'failed';
    entity_counts: Record<string, EntityCountReport>;
    anomalies: BackfillAnomaly[];
  }): Promise<void>;
  upsertMany(table: string, rows: Array<Record<string, unknown>>, onConflict: string): Promise<Array<Record<string, unknown>>>;
  selectAll(table: string): Promise<Array<Record<string, unknown>>>;
}

/**
 * Password hash formatter matching `src/lib/auth.ts` (`salt:hexDerivedKey`) 100% identically.
 */
export function formatCompatibleScryptHash(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function isCompatibleScryptHash(storedHash?: string | null): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  return parts.length === 2 && /^[0-9a-f]{32}$/i.test(parts[0]) && /^[0-9a-f]{128}$/i.test(parts[1]);
}

export function stableHashJson(value: unknown): string {
  const canonicalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonicalize);
    if (v && typeof v === 'object') {
      return Object.keys(v as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          acc[k] = canonicalize((v as Record<string, unknown>)[k]);
          return acc;
        }, {});
    }
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

/**
 * Deterministic fallback DOB calculation anchored to `seededAt` UTC year (never wall-clock year),
 * ensuring repeated backfill runs generate identical dates while ALWAYS setting `dobVerified = false`.
 */
export function deriveDeterministicFallbackDob(
  student: Partial<StudentProfile> & { dateOfBirth?: string; dobVerified?: boolean },
  seededAtIso: string
): { dateOfBirth: string; dobVerified: boolean } {
  if (student.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(student.dateOfBirth)) {
    return {
      dateOfBirth: student.dateOfBirth,
      dobVerified: Boolean(student.dobVerified),
    };
  }
  const parsedAnchor = new Date(seededAtIso || '2026-12-01T00:00:00.000Z');
  const anchorYear = Number.isNaN(parsedAnchor.getTime()) ? 2026 : parsedAnchor.getUTCFullYear();
  const safeAge =
    typeof student.age === 'number' && Number.isFinite(student.age)
      ? Math.min(80, Math.max(5, Math.trunc(student.age)))
      : 15;
  return {
    dateOfBirth: `${anchorYear - safeAge}-01-01`,
    dobVerified: false,
  };
}

export function computeAdultEligibilityFromDob(
  dateOfBirth: string,
  dobVerified: boolean,
  stageId: string,
  asOfDate = new Date()
): boolean {
  if (!dobVerified) return false;
  if (!['stage_4_graduation', 'stage_5_career_prep', 'stage_6_employment'].includes(stageId)) {
    return false;
  }
  const dob = new Date(`${dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(dob.getTime())) return false;
  const cutoff = new Date(Date.UTC(asOfDate.getUTCFullYear() - 18, asOfDate.getUTCMonth(), asOfDate.getUTCDate()));
  return dob <= cutoff;
}

export function mapLegacyStageId(stageId?: string): string {
  const allowed = new Set([
    'stage_1_6_8',
    'stage_2_9_10',
    'stage_3_11_12',
    'stage_4_graduation',
    'stage_5_career_prep',
    'stage_6_employment',
  ]);
  if (stageId && allowed.has(stageId)) return stageId;
  const s = (stageId ?? '').toLowerCase();
  if (s.includes('6_8') || s.includes('foundation')) return 'stage_1_6_8';
  if (s.includes('9_10') || s.includes('middle')) return 'stage_2_9_10';
  if (s.includes('11_12') || s.includes('senior')) return 'stage_3_11_12';
  if (s.includes('grad')) return 'stage_4_graduation';
  if (s.includes('prep')) return 'stage_5_career_prep';
  if (s.includes('employ')) return 'stage_6_employment';
  return 'stage_2_9_10';
}

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const STEP_ORDER = [
  'tenants',
  'accounts_credentials',
  'role_entities_and_links',
  'projects_submissions_evaluations_certs',
  'guidance_career_mentorship',
  'recruitment',
  'security_notifications_audits',
] as const;

/**
 * Derives an initial academic year cycle deterministically from `seededAt` (defaults to Indian April-March cycle,
 * overridable via options) rather than hardcoding literal dates inline.
 */
export function deriveAcademicYearRange(
  seededAtIso: string,
  startMonth = 4,
  overrideLabel?: string
): { label: string; startsOn: string; endsOn: string } {
  if (overrideLabel && /^(\d{4})-(\d{4})$/.test(overrideLabel.trim())) {
    const [, startYearStr, endYearStr] = overrideLabel.trim().match(/^(\d{4})-(\d{4})$/)!;
    const mm = String(startMonth).padStart(2, '0');
    const prevMonth = startMonth === 1 ? 12 : startMonth - 1;
    const endMm = String(prevMonth).padStart(2, '0');
    const endDay = prevMonth === 2 ? 28 : [4, 6, 9, 11].includes(prevMonth) ? 30 : 31;
    return {
      label: `${startYearStr}-${endYearStr}`,
      startsOn: `${startYearStr}-${mm}-01`,
      endsOn: `${endYearStr}-${endMm}-${String(endDay).padStart(2, '0')}`,
    };
  }
  const ref = new Date(seededAtIso || '2026-12-01T00:00:00.000Z');
  const year = Number.isNaN(ref.getTime()) ? 2026 : ref.getUTCFullYear();
  const month = (Number.isNaN(ref.getTime()) ? 11 : ref.getUTCMonth()) + 1;
  const startYear = month >= startMonth ? year : year - 1;
  const endYear = startYear + 1;
  const mm = String(startMonth).padStart(2, '0');
  const prevMonth = startMonth === 1 ? 12 : startMonth - 1;
  const endMm = String(prevMonth).padStart(2, '0');
  const endDay = prevMonth === 2 ? 28 : [4, 6, 9, 11].includes(prevMonth) ? 30 : 31;
  return {
    label: `${startYear}-${endYear}`,
    startsOn: `${startYear}-${mm}-01`,
    endsOn: `${endYear}-${endMm}-${String(endDay).padStart(2, '0')}`,
  };
}

export async function runCompleteBackfill(
  adapter: BackfillStoreAdapter,
  options: {
    mode: BackfillMode;
    runKey?: string;
    resume?: boolean;
    failAfterStep?: string;
    strictTenantValidation?: boolean;
    academicYearLabel?: string;
    academicYearStartMonth?: number;
  } = { mode: 'dry-run' }
): Promise<BackfillResult> {
  const mode = options.mode;
  const runKey = options.runKey ?? 'phase2_backfill_main';
  const anomalies: BackfillAnomaly[] = [];
  const accountsRequiringPasswordReset: string[] = [];

  const initialSource = await adapter.readSourceState();
  const payload = initialSource.payload;
  const startRevision = initialSource.revision;
  const payloadSha256 = stableHashJson(payload);
  const academicYearUsed = deriveAcademicYearRange(
    payload.seededAt,
    options.academicYearStartMonth ?? 4,
    options.academicYearLabel
  );

  const accounts = payload.accounts ?? [];
  const students = payload.students ?? [];
  const teachers = payload.teachers ?? [];
  const parents = payload.parents ?? [];
  const counsellors = payload.counsellors ?? [];
  const projects = payload.projects ?? [];
  const studentProjects = payload.studentProjects ?? [];
  const certificates = payload.certificates ?? [];
  const careers = payload.careers ?? [];
  const specializations = payload.specializations ?? [];
  const companies = payload.companies ?? [];
  const mentors = payload.mentors ?? [];
  const mentorshipRequests = payload.mentorshipRequests ?? [];
  const jobs = payload.jobs ?? [];
  const applications = payload.applications ?? [];
  const interviews = payload.interviews ?? [];
  const guidanceMeetings = payload.guidanceMeetings ?? [];
  const careerPrep = payload.careerPrep ?? [];
  const notifications = payload.notifications ?? [];
  const guardianInvites = payload.guardianInvites ?? [];
  const parentTeacherMessages = payload.parentTeacherMessages ?? [];
  const revokedSessions = payload.revokedSessions ?? [];
  const passwordResets = payload.passwordResets ?? [];
  const consentRecords = payload.consentRecords ?? [];
  const jsonAuditLogs = payload.auditLogs ?? [];

  // Deduplicate audit logs across SQL + JSONB cleanly
  const mergedAuditMap = new Map<string, Record<string, unknown>>();
  for (const a of initialSource.sqlAuditLogs) mergedAuditMap.set(a.id, a);
  for (const a of jsonAuditLogs) {
    if (!mergedAuditMap.has(a.id)) mergedAuditMap.set(a.id, a as unknown as Record<string, unknown>);
  }

  // Preflight validation
  const seenEmails = new Map<string, string>();
  for (const acc of accounts) {
    const email = (acc.email ?? '').trim().toLowerCase();
    if (!email) {
      anomalies.push({ severity: 'error', entity: 'accounts', id: acc.id, message: 'Missing email' });
      continue;
    }
    const dup = seenEmails.get(email);
    if (dup) {
      anomalies.push({
        severity: 'error',
        entity: 'accounts',
        id: acc.id,
        message: `Duplicate case-insensitive email ${email} (conflicts with ${dup})`,
      });
    } else {
      seenEmails.set(email, acc.id);
    }
    if (!isCompatibleScryptHash(acc.passwordHash) && !acc.password) {
      accountsRequiringPasswordReset.push(acc.id);
      anomalies.push({
        severity: 'warning',
        entity: 'account_credentials',
        id: acc.id,
        message: 'Account lacks usable legacy credential; marked requires_password_reset=true for email reset flow',
      });
    }
  }

  // Validate institution & referential coherence across collections
  const institutionNames = new Set<string>();
  for (const a of accounts) {
    if (a.role !== 'recruiter' && a.role !== 'parent' && a.institution?.trim()) institutionNames.add(a.institution.trim());
  }
  for (const s of students) {
    if (!s.institution?.trim()) {
      anomalies.push({ severity: 'error', entity: 'students', id: s.id, message: 'Student missing institution' });
    } else {
      institutionNames.add(s.institution.trim());
    }
  }
  for (const t of teachers) {
    if (t.institution?.trim()) institutionNames.add(t.institution.trim());
  }
  for (const c of counsellors) {
    if (c.institution?.trim()) institutionNames.add(c.institution.trim());
  }

  const companyNames = new Map<string, string>();
  for (const c of companies) companyNames.set(c.id, c.name);
  const studentByIdPreflight = new Map(students.map((s) => [s.id, s]));
  const teacherByIdPreflight = new Map(teachers.map((t) => [t.id, t]));
  const projectByIdPreflight = new Map(projects.map((p) => [p.id, p]));
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const appById = new Map(applications.map((a) => [a.id, a]));

  let expectedEvaluations = 0;
  let expectedSubmissions = 0;
  for (const sp of studentProjects) {
    const st = studentByIdPreflight.get(sp.studentId);
    if (!st) {
      anomalies.push({
        severity: 'error',
        entity: 'project_assignments',
        id: sp.id,
        message: `Assignment ${sp.id} references unknown student ${sp.studentId}`,
      });
    }
    if (!projectByIdPreflight.has(sp.projectId)) {
      anomalies.push({
        severity: 'error',
        entity: 'project_assignments',
        id: sp.id,
        message: `Assignment ${sp.id} references unknown project ${sp.projectId}`,
      });
    }
    if (sp.assignedByTeacherId) {
      const tc = teacherByIdPreflight.get(sp.assignedByTeacherId);
      if (st && tc && tc.institution.trim() !== st.institution.trim()) {
        anomalies.push({
          severity: options.strictTenantValidation ? 'error' : 'warning',
          entity: 'project_assignments',
          id: sp.id,
          message: `Legacy cross-institution assignedByTeacherId sanitized to NULL: teacher ${tc.id} (${tc.institution}) != student ${st.id} (${st.institution})`,
        });
      }
    }
    if (sp.submission) {
      if (!sp.submission.id || !sp.submission.summary?.trim()) {
        anomalies.push({
          severity: 'error',
          entity: 'project_submissions',
          id: sp.submission.id ?? sp.id,
          message: `Malformed submission on assignment ${sp.id}`,
        });
      }
      expectedSubmissions += 1;
    }
    if (sp.aiReport) {
      if (sp.submission && sp.aiReport.submissionId && sp.aiReport.submissionId !== sp.submission.id) {
        anomalies.push({
          severity: 'error',
          entity: 'evaluations',
          id: sp.aiReport.id,
          message: `Evaluation ${sp.aiReport.id} submissionId (${sp.aiReport.submissionId}) does not match assignment submission (${sp.submission.id})`,
        });
      }
      expectedEvaluations += 1;
    }
    if (sp.teacherReview) {
      const revTc = teacherByIdPreflight.get(sp.teacherReview.teacherId);
      if (st && revTc && revTc.institution.trim() !== st.institution.trim()) {
        anomalies.push({
          severity: options.strictTenantValidation ? 'error' : 'warning',
          entity: 'evaluations',
          id: sp.id,
          message: `Legacy cross-institution teacher review sanitized cleanly (preserved in metadata.legacyReviewer): teacher ${revTc.id} (${revTc.institution}) != student ${st.id} (${st.institution})`,
        });
      }
      expectedEvaluations += 1;
    }
  }

  for (const iv of interviews) {
    const app = appById.get(iv.applicationId);
    if (!app || app.jobId !== iv.jobId || app.candidateId !== iv.candidateId) {
      anomalies.push({
        severity: 'error',
        entity: 'interviews',
        id: iv.id,
        message: `Interview ${iv.id} inconsistent with application ${iv.applicationId} (jobId/candidateId mismatch)`,
      });
    }
  }

  let expectedSkills = 0;
  let expectedTimeline = 0;
  let expectedNotes = 0;
  let expectedAssessments = 0;
  let expectedTeacherAssignments = 0;
  for (const st of students) {
    expectedSkills += (st.skills ?? []).length;
    expectedTimeline += (st.timeline ?? []).length;
    if (st.privateCounsellorNotes?.trim()) expectedNotes += 1;
    if ((st.interests ?? []).length > 0) expectedAssessments += 1;
    for (const tid of new Set(st.teacherIds ?? [])) {
      const tc = teacherByIdPreflight.get(tid);
      if (tc && tc.institution.trim() === st.institution.trim()) {
        expectedTeacherAssignments += 1;
      } else if (tc) {
        anomalies.push({
          severity: options.strictTenantValidation ? 'error' : 'warning',
          entity: 'teacher_assignments',
          id: `${st.id}:${tid}`,
          message: `Skipped legacy cross-institution teacher link: teacher ${tc.id} (${tc.institution}) != student ${st.id} (${st.institution})`,
        });
      }
    }
  }
  const expectedGuardianLinks = parents.filter((p) => Boolean(p.childStudentId)).length;
  const expectedRecruiters = accounts.filter((a) => a.role === 'recruiter').length;

  const fatalCount = anomalies.filter((a) => a.severity === 'error').length;
  if (fatalCount > 0) {
    throw new Error(`Backfill preflight aborted with ${fatalCount} fatal validation error(s): ${anomalies.filter((a) => a.severity === 'error').map((a) => a.message).join('; ')}`);
  }

  const buildCounts = (destCounts: Record<string, number>): Record<string, EntityCountReport> => {
    const pairs: Array<[string, number]> = [
      ['institutions', institutionNames.size],
      ['academic_years', institutionNames.size],
      ['companies', companies.length],
      ['accounts', accounts.length],
      ['account_credentials', accounts.length],
      ['user_roles', accounts.length],
      ['students', students.length],
      ['public_candidate_profiles', students.length],
      ['teachers', teachers.length],
      ['teacher_assignments', expectedTeacherAssignments],
      ['parents', parents.length],
      ['guardian_links', expectedGuardianLinks],
      ['counsellors', counsellors.length],
      ['recruiters', expectedRecruiters],
      ['guardian_invites', guardianInvites.length],
      ['projects', projects.length],
      ['project_assignments', studentProjects.length],
      ['project_submissions', expectedSubmissions],
      ['evaluations', expectedEvaluations],
      ['certificates', certificates.length],
      ['skills', expectedSkills],
      ['career_assessments', expectedAssessments],
      ['career_prep_profiles', careerPrep.length],
      ['career_pathways', careers.length],
      ['higher_ed_specializations', specializations.length],
      ['mentors', mentors.length],
      ['mentorship_requests', mentorshipRequests.length],
      ['guidance_meetings', guidanceMeetings.length],
      ['counsellor_guidance_notes', expectedNotes],
      ['parent_teacher_messages', parentTeacherMessages.length],
      ['student_portfolios', students.length],
      ['student_timeline_events', expectedTimeline],
      ['jobs', jobs.length],
      ['applications', applications.length],
      ['interviews', interviews.length],
      ['notifications', notifications.length],
      ['revoked_sessions', revokedSessions.length],
      ['password_resets', passwordResets.length],
      ['consent_records', consentRecords.length],
      ['audit_logs', mergedAuditMap.size],
    ];
    const out: Record<string, EntityCountReport> = {};
    for (const [k, src] of pairs) {
      const dst = destCounts[k] ?? 0;
      out[k] = { source: src, destination: dst, matched: src === dst };
    }
    return out;
  };

  // Identify profile-only records lacking a matching row in accounts[] (never create fake accounts/credentials)
  const accByProfileId = new Map(accounts.map((a) => [a.linkedProfileId, a]));
  const profileOnlyRecordsWithoutAccount = {
    students: [] as string[],
    teachers: [] as string[],
    parents: [] as string[],
    counsellors: [] as string[],
  };
  for (const st of students) {
    if (!accByProfileId.has(st.id)) {
      profileOnlyRecordsWithoutAccount.students.push(st.id);
      anomalies.push({
        severity: 'warning',
        entity: 'students',
        id: st.id,
        message: 'Profile-only student record without account in accounts[]; migrated with account_id = NULL and zero login credentials',
      });
    }
  }
  for (const tc of teachers) {
    if (!accByProfileId.has(tc.id)) {
      profileOnlyRecordsWithoutAccount.teachers.push(tc.id);
      anomalies.push({
        severity: 'warning',
        entity: 'teachers',
        id: tc.id,
        message: 'Profile-only teacher record without account in accounts[]; migrated with account_id = NULL and zero login credentials',
      });
    }
  }
  for (const pr of parents) {
    if (!accByProfileId.has(pr.id)) {
      profileOnlyRecordsWithoutAccount.parents.push(pr.id);
      anomalies.push({
        severity: 'warning',
        entity: 'parents',
        id: pr.id,
        message: 'Profile-only parent record without account in accounts[]; migrated with account_id = NULL',
      });
    }
  }
  for (const cn of counsellors) {
    if (!accByProfileId.has(cn.id)) {
      profileOnlyRecordsWithoutAccount.counsellors.push(cn.id);
      anomalies.push({
        severity: 'warning',
        entity: 'counsellors',
        id: cn.id,
        message: 'Profile-only counsellor record without account in accounts[]; migrated with account_id = NULL',
      });
    }
  }

  const expectedCounts = buildCounts({
    institutions: institutionNames.size,
    academic_years: institutionNames.size,
    companies: companies.length,
    accounts: accounts.length,
    account_credentials: accounts.length,
    user_roles: accounts.length,
    students: students.length,
    public_candidate_profiles: students.length,
    teachers: teachers.length,
    teacher_assignments: expectedTeacherAssignments,
    parents: parents.length,
    guardian_links: expectedGuardianLinks,
    counsellors: counsellors.length,
    recruiters: expectedRecruiters,
    guardian_invites: guardianInvites.length,
    projects: projects.length,
    project_assignments: studentProjects.length,
    project_submissions: expectedSubmissions,
    evaluations: expectedEvaluations,
    certificates: certificates.length,
    skills: expectedSkills,
    career_assessments: expectedAssessments,
    career_prep_profiles: careerPrep.length,
    career_pathways: careers.length,
    higher_ed_specializations: specializations.length,
    mentors: mentors.length,
    mentorship_requests: mentorshipRequests.length,
    guidance_meetings: guidanceMeetings.length,
    counsellor_guidance_notes: expectedNotes,
    parent_teacher_messages: parentTeacherMessages.length,
    student_portfolios: students.length,
    student_timeline_events: expectedTimeline,
    jobs: jobs.length,
    applications: applications.length,
    interviews: interviews.length,
    notifications: notifications.length,
    revoked_sessions: revokedSessions.length,
    password_resets: passwordResets.length,
    consent_records: consentRecords.length,
    audit_logs: mergedAuditMap.size,
  });

  if (mode === 'dry-run') {
    return {
      mode,
      runKey,
      sourceRevision: startRevision,
      payloadSha256,
      academicYearUsed,
      completedSteps: [],
      anomalies,
      entityCounts: expectedCounts,
      tableInventory: M2_COMPLETE_TABLE_INVENTORY,
      accountsRequiringPasswordReset,
      profileOnlyRecordsWithoutAccount,
    };
  }

  // Check migration checkpoint / revision lock
  const priorRun = await adapter.getMigrationRun(runKey);
  let startStepIndex = 0;
  let resumedFromStep: string | undefined;
  if (priorRun) {
    if (priorRun.source_revision !== startRevision || priorRun.payload_sha256 !== payloadSha256) {
      throw new Error(
        `Source revision or checksum changed since checkpoint '${runKey}': checkpoint=(rev=${priorRun.source_revision}, sha=${priorRun.payload_sha256}), live=(rev=${startRevision}, sha=${payloadSha256}).`
      );
    }
    if (priorRun.status === 'completed') {
      const existingCounts: Record<string, number> = {};
      for (const tbl of Object.keys(expectedCounts)) {
        existingCounts[tbl] = (await adapter.selectAll(tbl)).length;
      }
      return {
        mode,
        runKey,
        sourceRevision: startRevision,
        payloadSha256,
        academicYearUsed,
        resumedFromStep: 'completed',
        completedSteps: [...STEP_ORDER],
        anomalies,
        entityCounts: buildCounts(existingCounts),
        tableInventory: M2_COMPLETE_TABLE_INVENTORY,
        accountsRequiringPasswordReset,
        profileOnlyRecordsWithoutAccount,
      };
    }
    if (options.resume) {
      const idx = STEP_ORDER.indexOf(priorRun.last_completed_step as (typeof STEP_ORDER)[number]);
      if (idx >= 0) {
        startStepIndex = idx + 1;
        resumedFromStep = priorRun.last_completed_step;
      }
    }
  }

  // Precompute deterministic UUIDs so resumed / partial reruns are 100% idempotent
  const instUuid = (name: string) => deterministicUuid(`inst:${name}`);
  const companyUuid = (legacyId: string) => deterministicUuid(`company:${legacyId}`);
  const accountUuid = (legacyId: string) => deterministicUuid(`account:${legacyId}`);
  const studentUuid = (legacyId: string) => deterministicUuid(`student:${legacyId}`);
  const teacherUuid = (legacyId: string) => deterministicUuid(`teacher:${legacyId}`);
  const parentUuid = (legacyId: string) => deterministicUuid(`parent:${legacyId}`);
  const counsellorUuid = (legacyId: string) => deterministicUuid(`counsellor:${legacyId}`);
  const projectUuid = (legacyId: string) => deterministicUuid(`project:${legacyId}`);
  const assignmentUuid = (legacyId: string) => deterministicUuid(`assign:${legacyId}`);
  const submissionUuid = (legacyId: string) => deterministicUuid(`sub:${legacyId}`);
  const evalUuid = (legacyId: string) => deterministicUuid(`eval:${legacyId}`);
  const jobUuid = (legacyId: string) => deterministicUuid(`job:${legacyId}`);
  const appUuid = (legacyId: string) => deterministicUuid(`app:${legacyId}`);

  const studentByLegacy = new Map(students.map((s) => [s.id, s]));
  const completedSteps: string[] = STEP_ORDER.slice(0, startStepIndex);

  const assertNoSourceMutation = async (atStep: string) => {
    const live = await adapter.readSourceState();
    const liveSha = stableHashJson(live.payload);
    if (live.revision !== startRevision || liveSha !== payloadSha256) {
      await adapter.saveMigrationRun({
        run_key: runKey,
        source_revision: startRevision,
        payload_sha256: payloadSha256,
        last_completed_step: atStep,
        status: 'aborted_revision_conflict',
        entity_counts: {},
        anomalies,
      });
      throw new Error(
        `Source revision conflict detected during step '${atStep}': started rev=${startRevision}, live rev=${live.revision}.`
      );
    }
  };

  const checkpointStep = async (stepName: string, stepTables: string[]) => {
    await assertNoSourceMutation(stepName);

    const stepCounts: Record<string, EntityCountReport> = {};
    for (const tbl of stepTables) {
      const actualLen = (await adapter.selectAll(tbl)).length;
      const expectedLen = expectedCounts[tbl].source;
      stepCounts[tbl] = { source: expectedLen, destination: actualLen, matched: actualLen === expectedLen };
      if (actualLen !== expectedLen) {
        throw new Error(
          `Step '${stepName}' entity parity mismatch on '${tbl}': expected=${expectedLen}, actual=${actualLen}`
        );
      }
    }

    completedSteps.push(stepName);
    await adapter.saveMigrationRun({
      run_key: runKey,
      source_revision: startRevision,
      payload_sha256: payloadSha256,
      last_completed_step: stepName,
      status: 'in_progress',
      entity_counts: stepCounts,
      anomalies,
    });
    if (options.failAfterStep === stepName) {
      throw new Error(`Injected partial failure immediately after checkpoint step '${stepName}'.`);
    }
  };

  try {
    // Step 0: Tenants
    if (startStepIndex <= 0) {
      await assertNoSourceMutation('tenants:start');
      await adapter.upsertMany(
        'institutions',
        Array.from(institutionNames).map((name) => ({
          id: instUuid(name),
          legacy_id: name,
          name,
          type: name.toLowerCase().includes('school') ? 'school' : 'university',
          is_active: true,
        })),
        'name'
      );
      await adapter.upsertMany(
        'academic_years',
        Array.from(institutionNames).map((name) => ({
          id: deterministicUuid(`ay:${name}:${academicYearUsed.label}`),
          institution_id: instUuid(name),
          label: academicYearUsed.label,
          starts_on: academicYearUsed.startsOn,
          ends_on: academicYearUsed.endsOn,
          is_current: true,
        })),
        'institution_id,label'
      );
      await adapter.upsertMany(
        'companies',
        companies.map((c) => ({
          id: companyUuid(c.id),
          legacy_id: c.id,
          name: c.name,
          industry: c.industry,
          location: c.location,
          tagline: c.tagline,
          description: c.description,
          verified_partner: c.verifiedPartner,
          is_active: true,
        })),
        'legacy_id'
      );
      await checkpointStep('tenants', ['institutions', 'academic_years', 'companies']);
    }

    // Step 1: Accounts, Idempotent Credentials (never overwrite valid hashes with new salt), Roles
    if (startStepIndex <= 1) {
      await assertNoSourceMutation('accounts_credentials:start');
      const existingCreds = await adapter.selectAll('account_credentials');
      const existingCredByAccUuid = new Map(existingCreds.map((c) => [String(c.account_id), c]));

      await adapter.upsertMany(
        'accounts',
        accounts.map((acc) => ({
          id: accountUuid(acc.id),
          legacy_id: acc.id,
          email: acc.email.trim().toLowerCase(),
          full_name: acc.name,
          primary_role: acc.role,
          title: acc.title,
          institution_id:
            acc.role === 'parent' || acc.role === 'recruiter' || !acc.institution?.trim()
              ? null
              : instUuid(acc.institution.trim()),
          avatar_initials: acc.avatarInitials,
          is_active: acc.isActive ?? true,
          is_demo: Boolean(acc.isDemo),
        })),
        'legacy_id'
      );

      await adapter.upsertMany(
        'account_credentials',
        accounts.map((acc) => {
          const accId = accountUuid(acc.id);
          const existingRow = existingCredByAccUuid.get(accId);
          const existingHash = existingRow && isCompatibleScryptHash(String(existingRow.password_hash ?? ''))
            ? String(existingRow.password_hash)
            : null;
          const validSourceHash = isCompatibleScryptHash(acc.passwordHash) ? acc.passwordHash! : null;
          // Preserve existing valid credential on resumed/duplicate backfill instead of re-salting
          const usableHash = validSourceHash ?? existingHash ?? (acc.password ? formatCompatibleScryptHash(acc.password) : null);
          return {
            account_id: accId,
            password_hash: usableHash,
            requires_password_reset: usableHash === null,
            session_generation:
              existingRow && validSourceHash === null
                ? Number(existingRow.session_generation ?? acc.sessionGeneration ?? 0)
                : (acc.sessionGeneration ?? 0),
            password_updated_at:
              existingHash && validSourceHash === null && existingRow?.password_updated_at
                ? String(existingRow.password_updated_at)
                : (acc.passwordUpdatedAt ?? payload.seededAt),
          };
        }),
        'account_id'
      );

      await adapter.upsertMany(
        'user_roles',
        accounts.map((acc) => ({
          id: deterministicUuid(`role:${acc.id}`),
          account_id: accountUuid(acc.id),
          institution_id:
            acc.role === 'parent' || acc.role === 'recruiter' || !acc.institution?.trim()
              ? null
              : instUuid(acc.institution.trim()),
          role: acc.role,
        })),
        'account_id,role,institution_id'
      );
      await checkpointStep('accounts_credentials', ['accounts', 'account_credentials', 'user_roles']);
    }

    // Step 2: Role entities (account_id = NULL strictly for profile-only records), portfolios, skills, links
    if (startStepIndex <= 2) {
      await assertNoSourceMutation('role_entities_and_links:start');
      await adapter.upsertMany(
        'students',
        students.map((st) => {
          const acc = accByProfileId.get(st.id);
          const stageId = mapLegacyStageId(st.stageId);
          const { dateOfBirth, dobVerified } = deriveDeterministicFallbackDob(st, payload.seededAt);
          return {
            id: studentUuid(st.id),
            legacy_id: st.id,
            // Nullable for profile-only seed/legacy learners; zero synthetic UUIDs or fake credentials
            account_id: acc ? accountUuid(acc.id) : null,
            institution_id: instUuid(st.institution.trim()),
            full_name: st.name,
            class_label: st.classOrYear,
            section: st.section ?? null,
            stage_id: stageId,
            stream: st.stream ?? null,
            degree: st.degree ?? null,
            specialization: st.specialization ?? null,
            bio: st.bio,
            location: st.location,
            career_goal: st.targetCareerId ?? null,
            target_career_legacy_id: st.targetCareerId ?? null,
            overall_progress: st.overallProgress,
            completed_projects_count: st.completedProjectsCount,
            streak_days: st.streakDays,
            badges: st.badges ?? [],
            resume_headline: st.resumeHeadline ?? '',
            date_of_birth: dateOfBirth,
            dob_verified: dobVerified,
            // Synthetic historical ages NEVER qualify for adult recruiter eligibility or discovery
            is_adult_eligible: false,
            consent_recruiter_discovery: false,
            needs_guidance: Boolean(st.needsGuidance),
            guidance_reason: st.guidanceReason ?? null,
            roll_number: st.rollNumber ?? null,
            email: st.email.toLowerCase(),
            is_active: true,
            is_demo: Boolean(acc?.isDemo),
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'public_candidate_profiles',
        students.map((st) => {
          const acc = accByProfileId.get(st.id);
          return {
            student_id: studentUuid(st.id),
            display_name: st.name,
            headline: st.resumeHeadline ?? '',
            stage_label: st.classOrYear,
            degree: st.degree ?? null,
            specialization: st.specialization ?? null,
            city: st.location,
            verified_skills: st.skills ?? [],
            verified_projects_count: st.completedProjectsCount,
            portfolio_slug: `phoenix-${st.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            is_discoverable: false,
            is_demo: Boolean(acc?.isDemo),
          };
        }),
        'student_id'
      );

      await adapter.upsertMany(
        'student_portfolios',
        students.map((st) => ({
          id: deterministicUuid(`portfolio:${st.id}`),
          institution_id: instUuid(st.institution.trim()),
          student_id: studentUuid(st.id),
          slug: `phoenix-${st.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          visibility: 'private',
          featured_project_ids: [],
        })),
        'student_id'
      );

      await adapter.upsertMany(
        'teachers',
        teachers.map((tc) => {
          const acc = accByProfileId.get(tc.id);
          return {
            id: teacherUuid(tc.id),
            legacy_id: tc.id,
            account_id: acc ? accountUuid(acc.id) : null,
            institution_id: instUuid(tc.institution.trim()),
            full_name: tc.name,
            email: tc.email.toLowerCase(),
            department: tc.department,
            classes_handled: tc.classesHandled ?? [],
            bio: tc.bio,
            is_active: true,
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'parents',
        parents.map((pr) => {
          const acc = accByProfileId.get(pr.id);
          return {
            id: parentUuid(pr.id),
            legacy_id: pr.id,
            account_id: acc ? accountUuid(acc.id) : null,
            full_name: pr.name,
            email: pr.email.toLowerCase(),
            relation: pr.relation,
            is_active: true,
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'counsellors',
        counsellors.map((cn) => {
          const acc = accByProfileId.get(cn.id);
          return {
            id: counsellorUuid(cn.id),
            legacy_id: cn.id,
            account_id: acc ? accountUuid(acc.id) : null,
            institution_id: instUuid(cn.institution.trim()),
            full_name: cn.name,
            email: cn.email.toLowerCase(),
            specialty: cn.specialization,
            is_active: true,
          };
        }),
        'legacy_id'
      );

      const recruiterAccounts = accounts.filter((a) => a.role === 'recruiter');
      await adapter.upsertMany(
        'recruiters',
        recruiterAccounts.map((acc) => {
          const matchedComp = companies.find((c) => acc.institution && c.name.toLowerCase() === acc.institution.toLowerCase()) ?? companies[0];
          return {
            id: deterministicUuid(`recruiter:${acc.id}`),
            legacy_id: acc.linkedProfileId || acc.id,
            account_id: accountUuid(acc.id),
            company_id: matchedComp ? companyUuid(matchedComp.id) : companyUuid('comp-default'),
            full_name: acc.name,
            designation: acc.title,
            is_active: acc.isActive ?? true,
          };
        }),
        'account_id'
      );

      const taRows: Array<Record<string, unknown>> = [];
      for (const st of students) {
        for (const tid of new Set(st.teacherIds ?? [])) {
          const tc = teacherByIdPreflight.get(tid);
          if (!tc || tc.institution.trim() !== st.institution.trim()) continue;
          taRows.push({
            id: deterministicUuid(`ta:${st.id}:${tid}`),
            institution_id: instUuid(st.institution.trim()),
            teacher_id: teacherUuid(tid),
            student_id: studentUuid(st.id),
            is_active: true,
          });
        }
      }
      await adapter.upsertMany('teacher_assignments', taRows, 'institution_id,teacher_id,student_id');

      const glRows: Array<Record<string, unknown>> = [];
      for (const pr of parents) {
        if (!pr.childStudentId) continue;
        const child = studentByLegacy.get(pr.childStudentId);
        if (!child) continue;
        glRows.push({
          id: deterministicUuid(`gl:${pr.id}:${child.id}`),
          institution_id: instUuid(child.institution.trim()),
          parent_id: parentUuid(pr.id),
          student_id: studentUuid(child.id),
          link_role: 'parent',
          verified_at: payload.seededAt,
        });
      }
      await adapter.upsertMany('guardian_links', glRows, 'parent_id,student_id');

      const skillRows: Array<Record<string, unknown>> = [];
      const timelineRows: Array<Record<string, unknown>> = [];
      const noteRows: Array<Record<string, unknown>> = [];
      const assessRows: Array<Record<string, unknown>> = [];
      for (const st of students) {
        const instId = instUuid(st.institution.trim());
        const stId = studentUuid(st.id);
        for (const sk of st.skills ?? []) {
          skillRows.push({
            id: deterministicUuid(`skill:${st.id}:${sk.name}`),
            institution_id: instId,
            student_id: stId,
            skill_name: sk.name,
            category: sk.category,
            level: sk.level,
            verified_count: sk.verifiedCount,
            last_updated_on: sk.lastUpdated,
          });
        }
        for (const ev of st.timeline ?? []) {
          timelineRows.push({
            id: deterministicUuid(`tl:${st.id}:${ev.id}`),
            legacy_id: `${st.id}:${ev.id}`,
            institution_id: instId,
            student_id: stId,
            event_type: ev.type,
            stage_id: ev.stageId,
            title: ev.title,
            description: ev.description,
            occurred_on: ev.date,
          });
        }
        if (st.privateCounsellorNotes?.trim()) {
          noteRows.push({
            id: deterministicUuid(`cgn:${st.id}`),
            institution_id: instId,
            student_id: stId,
            counsellor_id: st.counsellorId ? counsellorUuid(st.counsellorId) : null,
            note_text: st.privateCounsellorNotes,
          });
        }
        if ((st.interests ?? []).length > 0) {
          assessRows.push({
            id: deterministicUuid(`assess:${st.id}`),
            institution_id: instId,
            student_id: stId,
            interests: st.interests,
          });
        }
      }
      await adapter.upsertMany('skills', skillRows, 'student_id,skill_name');
      await adapter.upsertMany('student_timeline_events', timelineRows, 'legacy_id');
      await adapter.upsertMany('counsellor_guidance_notes', noteRows, 'student_id');
      await adapter.upsertMany('career_assessments', assessRows, 'student_id');
      await checkpointStep('role_entities_and_links', [
        'students',
        'public_candidate_profiles',
        'student_portfolios',
        'teachers',
        'parents',
        'counsellors',
        'recruiters',
        'teacher_assignments',
        'guardian_links',
        'skills',
        'student_timeline_events',
        'counsellor_guidance_notes',
        'career_assessments',
      ]);
    }

    // Step 3: Projects, assignments, submissions, evaluations & certificates
    if (startStepIndex <= 3) {
      await adapter.upsertMany(
        'projects',
        projects.map((p) => ({
          id: projectUuid(p.id),
          legacy_id: p.id,
          institution_id: null,
          title: p.title,
          short_description: p.shortDescription,
          domain: p.domain,
          stage_id: p.stageId,
          academic_level: p.academicLevel,
          stream: p.stream ?? null,
          degree_track: p.degreeTrack ?? null,
          difficulty: p.difficulty,
          estimated_hours: p.estimatedHours,
          description: p.description,
          real_world_problem: p.realWorldProblem,
          learning_objectives: p.learningObjectives ?? [],
          instructions: p.instructions ?? [],
          submission_requirements: p.submissionRequirements ?? [],
          rubric: p.rubric ?? [],
          milestones: p.milestones ?? [],
          target_skills: p.skills ?? [],
          default_deadline_days: p.defaultDeadlineDays,
          is_industry_challenge: Boolean(p.isIndustryChallenge),
          company_name: p.companyName ?? null,
          featured: Boolean(p.featured),
          is_global_catalog: true,
        })),
        'legacy_id'
      );

      await adapter.upsertMany(
        'project_assignments',
        studentProjects.map((sp) => {
          const st = studentByLegacy.get(sp.studentId);
          const assignedTc = sp.assignedByTeacherId ? teacherByIdPreflight.get(sp.assignedByTeacherId) : undefined;
          const sameInstAssignedTc = st && assignedTc && assignedTc.institution.trim() === st.institution.trim() ? assignedTc : undefined;
          return {
            id: assignmentUuid(sp.id),
            legacy_id: sp.id,
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            project_id: projectUuid(sp.projectId),
            student_id: studentUuid(sp.studentId),
            assigned_by_teacher_id: sameInstAssignedTc ? teacherUuid(sameInstAssignedTc.id) : null,
            assigned_note: sp.assignedNote ?? null,
            status: sp.status,
            bookmarked: sp.bookmarked,
            completed_milestones: sp.completedMilestones ?? [],
            started_at: sp.startedAt ?? null,
            due_at: sp.deadline ?? null,
            updated_at: sp.updatedAt,
          };
        }),
        'legacy_id'
      );

      const subRows: Array<Record<string, unknown>> = [];
      const evalRows: Array<Record<string, unknown>> = [];
      for (const sp of studentProjects) {
        const st = studentByLegacy.get(sp.studentId);
        const instId = instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]);
        const aId = assignmentUuid(sp.id);
        const stId = studentUuid(sp.studentId);
        let subId: string | null = null;
        if (sp.submission) {
          subId = submissionUuid(sp.submission.id);
          subRows.push({
            id: subId,
            legacy_id: sp.submission.id,
            institution_id: instId,
            assignment_id: aId,
            student_id: stId,
            title: sp.submission.title,
            summary: sp.submission.summary,
            approach: sp.submission.approach,
            artifact_url: sp.submission.deliverableUrl || null,
            notes: sp.submission.artifactNotes || null,
            reflection: sp.submission.reflection,
            version: sp.submission.version,
            submitted_at: sp.submission.submittedAt,
          });
        }
        if (sp.aiReport) {
          evalRows.push({
            id: evalUuid(sp.aiReport.id),
            legacy_id: sp.aiReport.id,
            institution_id: instId,
            assignment_id: aId,
            submission_id: subId,
            student_id: stId,
            evaluator_type: 'ai_provisional',
            decision: 'provisional',
            score: sp.aiReport.overallScore,
            rubric_breakdown: sp.aiReport.criterionScores,
            strengths: sp.aiReport.strengths ?? [],
            weaknesses: sp.aiReport.weaknesses ?? [],
            suggestions: sp.aiReport.improvementSuggestions ?? [],
            feedback_text: sp.aiReport.summary,
            engine_mode: sp.aiReport.engineMode,
            provider: sp.aiReport.provider ?? null,
            model_name: sp.aiReport.modelName ?? null,
            evaluation_version: sp.aiReport.evaluationVersion ?? 1,
            created_at: sp.aiReport.evaluatedAt,
          });
        }
        if (sp.teacherReview) {
          const revTc = teacherByIdPreflight.get(sp.teacherReview.teacherId);
          const sameInstRevTc = st && revTc && revTc.institution.trim() === st.institution.trim() ? revTc : undefined;
          evalRows.push({
            id: evalUuid(`tr:${sp.id}`),
            legacy_id: `tr:${sp.id}`,
            institution_id: instId,
            assignment_id: aId,
            submission_id: subId,
            student_id: stId,
            evaluator_type: 'teacher_final',
            reviewer_teacher_id: sameInstRevTc ? teacherUuid(sameInstRevTc.id) : null,
            decision: sp.teacherReview.decision,
            score: sp.teacherReview.finalScore,
            rubric_breakdown: sp.teacherReview.adjustedScores ?? {},
            feedback_text: sp.teacherReview.feedback,
            metadata: sameInstRevTc
              ? {}
              : {
                  legacyReviewer: {
                    teacherId: sp.teacherReview.teacherId,
                    teacherName: sp.teacherReview.teacherName,
                  },
                },
            created_at: sp.teacherReview.reviewedAt,
          });
        }
      }
      await adapter.upsertMany('project_submissions', subRows, 'legacy_id');
      await adapter.upsertMany('evaluations', evalRows, 'legacy_id');

      await adapter.upsertMany(
        'certificates',
        certificates.map((cert) => {
          const st = studentByLegacy.get(cert.studentId);
          return {
            id: deterministicUuid(`cert:${cert.id}`),
            legacy_id: cert.id,
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            student_id: studentUuid(cert.studentId),
            title: cert.title,
            issuer: cert.issuer,
            issue_date: cert.issueDate,
            stage_label: cert.stageLabel,
            project_title: cert.projectTitle ?? null,
            skills_verified: cert.skillsVerified ?? [],
            credential_code: cert.credentialCode,
            cert_type: cert.type,
          };
        }),
        'legacy_id'
      );
      await checkpointStep('projects_submissions_evaluations_certs', [
        'projects',
        'project_assignments',
        'project_submissions',
        'evaluations',
        'certificates',
      ]);
    }

    // Step 4: Guidance, Career Catalogs & Mentorship
    if (startStepIndex <= 4) {
      await adapter.upsertMany(
        'career_pathways',
        careers.map((c) => ({
          id: deterministicUuid(`career:${c.id}`),
          legacy_id: c.id,
          title: c.title,
          category: c.category,
          overview: c.overview,
          average_growth_outlook: c.averageGrowthOutlook,
          required_skills: c.requiredSkills ?? [],
          education_pathways: c.educationPathways ?? [],
          related_domains: c.relatedDomains ?? [],
          related_project_ids: c.relatedProjectIds ?? [],
          development_recommendations: c.developmentRecommendations ?? [],
          sample_roles: c.sampleRoles ?? [],
        })),
        'legacy_id'
      );
      await adapter.upsertMany(
        'higher_ed_specializations',
        specializations.map((sp) => ({
          id: deterministicUuid(`spec:${sp.id}`),
          legacy_id: sp.id,
          degree: sp.degree,
          category: sp.category,
          specialization: sp.specialization,
          overview: sp.overview,
          related_domains: sp.relatedDomains ?? [],
          relevant_project_ids: sp.relevantProjectIds ?? [],
          required_skills: sp.requiredSkills ?? [],
          learning_recommendations: sp.learningRecommendations ?? [],
          career_outcomes: sp.careerOutcomes ?? [],
        })),
        'legacy_id'
      );
      await adapter.upsertMany(
        'mentors',
        mentors.map((m) => ({
          id: deterministicUuid(`mentor:${m.id}`),
          legacy_id: m.id,
          company_id: m.companyId ? companyUuid(m.companyId) : null,
          full_name: m.name,
          role_title: m.role,
          expertise: m.expertise ?? [],
          bio: m.bio,
          availability: m.availability,
        })),
        'legacy_id'
      );
      await adapter.upsertMany(
        'mentorship_requests',
        mentorshipRequests.map((mr) => {
          const st = studentByLegacy.get(mr.studentId);
          return {
            id: deterministicUuid(`mreq:${mr.id}`),
            legacy_id: mr.id,
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            student_id: studentUuid(mr.studentId),
            mentor_id: deterministicUuid(`mentor:${mr.mentorId}`),
            topic: mr.topic,
            message: mr.message,
            status: mr.status,
            created_at: mr.createdAt,
          };
        }),
        'legacy_id'
      );
      await adapter.upsertMany(
        'career_prep_profiles',
        careerPrep.map((cp) => {
          const st = studentByLegacy.get(cp.studentId);
          return {
            student_id: studentUuid(cp.studentId),
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            completed_assessments: cp.completedAssessments ?? [],
            completed_mock_interviews: cp.completedMockInterviews,
            aptitude_score: cp.aptitudeScore,
            communication_score: cp.communicationScore,
            resume_updated_at: cp.resumeUpdatedAt ?? null,
            resume_summary: cp.resumeSummary ?? null,
            completed_course_ids: cp.completedCourseIds ?? [],
          };
        }),
        'student_id'
      );
      await adapter.upsertMany(
        'guidance_meetings',
        guidanceMeetings.map((gm) => {
          const st = studentByLegacy.get(gm.studentId);
          return {
            id: deterministicUuid(`gm:${gm.id}`),
            legacy_id: gm.id,
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            student_id: studentUuid(gm.studentId),
            counsellor_id: counsellorUuid(gm.counsellorId),
            scheduled_for: gm.scheduledDate,
            topic: gm.title,
            focus_area: gm.focusArea,
            status: gm.status,
            outcome_summary: gm.summaryNotes ?? null,
          };
        }),
        'legacy_id'
      );
      await adapter.upsertMany(
        'parent_teacher_messages',
        parentTeacherMessages.map((msg) => {
          const st = studentByLegacy.get(msg.studentId);
          return {
            id: deterministicUuid(`ptm:${msg.id}`),
            legacy_id: msg.id,
            institution_id: instUuid(st ? st.institution.trim() : Array.from(institutionNames)[0]),
            parent_id: parentUuid(msg.parentId),
            student_id: studentUuid(msg.studentId),
            teacher_id: teacherUuid(msg.teacherId),
            sender_role: msg.senderRole,
            subject: msg.subject,
            body: msg.message,
            read_by_teacher: msg.readByTeacher,
            read_by_parent: msg.readByParent,
            is_read: msg.senderRole === 'parent' ? msg.readByTeacher : msg.readByParent,
            created_at: msg.createdAt,
          };
        }),
        'legacy_id'
      );
      await checkpointStep('guidance_career_mentorship', [
        'career_pathways',
        'higher_ed_specializations',
        'mentors',
        'mentorship_requests',
        'career_prep_profiles',
        'guidance_meetings',
        'parent_teacher_messages',
      ]);
    }

    // Step 5: Recruitment (strict company/job/application/candidate consistency)
    if (startStepIndex <= 5) {
      await adapter.upsertMany(
        'jobs',
        jobs.map((j) => ({
          id: jobUuid(j.id),
          legacy_id: j.id,
          company_id: companyUuid(j.companyId),
          created_by_account_id: j.createdByAccountId ? accountUuid(j.createdByAccountId) : null,
          title: j.title,
          location: j.location,
          work_mode: j.workMode,
          employment_type: j.employmentType,
          salary_band: j.salaryBand,
          description: j.description,
          required_skills: j.requiredSkills ?? [],
          eligible_degrees: j.eligibleDegrees ?? [],
          status: j.status,
          created_at: j.createdAt,
        })),
        'legacy_id'
      );

      await adapter.upsertMany(
        'applications',
        applications.map((app) => {
          const job = jobById.get(app.jobId);
          if (!job) throw new Error(`Missing job ${app.jobId} for application ${app.id}`);
          return {
            id: appUuid(app.id),
            legacy_id: app.id,
            company_id: companyUuid(job.companyId),
            job_id: jobUuid(app.jobId),
            candidate_id: studentUuid(app.candidateId),
            cover_note: app.coverNote,
            recruiter_notes: app.recruiterNotes ?? null,
            match_score: app.matchScore,
            status: app.status,
            created_at: app.appliedAt,
            updated_at: app.updatedAt,
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'interviews',
        interviews.map((iv) => {
          const app = appById.get(iv.applicationId)!;
          const job = jobById.get(app.jobId)!;
          return {
            id: deterministicUuid(`iv:${iv.id}`),
            legacy_id: iv.id,
            company_id: companyUuid(job.companyId),
            application_id: appUuid(iv.applicationId),
            job_id: jobUuid(iv.jobId),
            candidate_id: studentUuid(iv.candidateId),
            scheduled_at: iv.scheduledFor,
            mode: iv.mode,
            interviewer: iv.interviewer,
            notes: iv.notes ?? null,
            status: iv.status,
          };
        }),
        'legacy_id'
      );
      await checkpointStep('recruitment', ['jobs', 'applications', 'interviews']);
    }

    // Step 6: Notifications, security tokens & audit logs
    if (startStepIndex <= 6) {
      await adapter.upsertMany(
        'guardian_invites',
        guardianInvites.map((gi) => {
          const st = studentByLegacy.get(gi.studentId);
          return {
            id: deterministicUuid(`gi:${gi.id}`),
            legacy_id: gi.id,
            institution_id: instUuid(gi.institution || st?.institution || Array.from(institutionNames)[0]),
            student_id: studentUuid(gi.studentId),
            code_hash: gi.codeHash ?? deterministicUuid(`missing-hash:${gi.id}`),
            invited_parent_email: '*',
            expires_at: gi.expiresAt,
            used_at: gi.usedAt ?? null,
            used_by_parent_id: gi.usedByParentId ? parentUuid(gi.usedByParentId) : null,
            issued_by_account_id: accountUuid(gi.createdByUserId),
            created_at: gi.createdAt,
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'notifications',
        notifications.map((n) => {
          const acc = n.recipientProfileId ? accByProfileId.get(n.recipientProfileId) : undefined;
          return {
            id: deterministicUuid(`notif:${n.id}`),
            legacy_id: n.id,
            recipient_account_id: acc ? accountUuid(acc.id) : null,
            recipient_profile_legacy_id: n.recipientProfileId ?? null,
            recipient_role: n.recipientRole,
            category: n.category,
            title: n.title,
            message: n.message,
            action_url: n.actionHref ?? null,
            is_read: n.read,
            created_at: n.createdAt,
          };
        }),
        'legacy_id'
      );

      await adapter.upsertMany(
        'revoked_sessions',
        revokedSessions.map((rs) => ({
          jti: rs.jti,
          user_id: rs.userId,
          account_id: accounts.some((a) => a.id === rs.userId) ? accountUuid(rs.userId) : null,
          expires_at: rs.expiresAt,
          revoked_at: rs.revokedAt,
        })),
        'jti'
      );

      await adapter.upsertMany(
        'password_resets',
        passwordResets.map((pr) => ({
          id: deterministicUuid(`pwr:${pr.id}`),
          legacy_id: pr.id,
          account_id: accountUuid(pr.accountId),
          token_hash: pr.tokenHash ?? null,
          delivery_method: pr.deliveryMethod,
          expires_at: pr.expiresAt,
          used_at: pr.usedAt ?? null,
          created_at: pr.createdAt,
        })),
        'legacy_id'
      );

      await adapter.upsertMany(
        'consent_records',
        consentRecords.map((cr) => {
          const st = studentByLegacy.get(cr.studentId);
          return {
            id: cr.id,
            student_id: cr.studentId,
            student_uuid: st ? studentUuid(st.id) : null,
            institution_id: st ? instUuid(st.institution.trim()) : null,
            consent_type: cr.consentType,
            granted: cr.granted,
            actor_user_id: cr.actorUserId,
            recorded_at: cr.recordedAt,
          };
        }),
        'id'
      );

      await adapter.upsertMany(
        'audit_logs',
        Array.from(mergedAuditMap.values()).map((al) => ({
          id: String(al.id),
          actor_user_id: String(al.actor_user_id ?? al.actorUserId ?? 'system'),
          actor_role: String(al.actor_role ?? al.actorRole ?? 'system'),
          action: String(al.action),
          target_type: String(al.target_type ?? al.targetType ?? 'system'),
          target_id: (al.target_id ?? al.targetId ?? null) as string | null,
          metadata: (al.metadata ?? {}) as Record<string, unknown>,
          created_at: String(al.created_at ?? al.createdAt ?? payload.seededAt),
          source_stage: 'phase2_backfill',
        })),
        'id'
      );
      await checkpointStep('security_notifications_audits', [
        'guardian_invites',
        'notifications',
        'revoked_sessions',
        'password_resets',
        'consent_records',
        'audit_logs',
      ]);
    }

    // Verify exact destination row counts for EVERY entity
    const destCounts: Record<string, number> = {};
    const allTables = Object.keys(expectedCounts);
    for (const tbl of allTables) {
      destCounts[tbl] = (await adapter.selectAll(tbl)).length;
    }
    const entityCounts = buildCounts(destCounts);
    const mismatches = Object.entries(entityCounts).filter(([, c]) => !c.matched);
    if (mismatches.length > 0) {
      throw new Error(
        `Entity count parity mismatch after backfill: ${mismatches.map(([k, v]) => `${k}(src=${v.source},dst=${v.destination})`).join(', ')}`
      );
    }

    await adapter.saveMigrationRun({
      run_key: runKey,
      source_revision: startRevision,
      payload_sha256: payloadSha256,
      last_completed_step: 'completed',
      status: 'completed',
      entity_counts: entityCounts,
      anomalies,
    });

    return {
      mode,
      runKey,
      sourceRevision: startRevision,
      payloadSha256,
      academicYearUsed,
      resumedFromStep,
      completedSteps,
      anomalies,
      entityCounts,
      tableInventory: M2_COMPLETE_TABLE_INVENTORY,
      accountsRequiringPasswordReset,
      profileOnlyRecordsWithoutAccount,
    };
  } catch (err) {
    if (!String(err).includes('Source revision conflict')) {
      await adapter.saveMigrationRun({
        run_key: runKey,
        source_revision: startRevision,
        payload_sha256: payloadSha256,
        last_completed_step: completedSteps[completedSteps.length - 1] ?? 'preflight',
        status: 'failed',
        entity_counts: {},
        anomalies,
      });
    }
    throw err;
  }
}

export function createSupabaseBackfillAdapter(supabase: SupabaseClient): BackfillStoreAdapter {
  return {
    async readSourceState() {
      const [{ data: stateRow, error: stateErr }, { data: auditRows, error: auditErr }] = await Promise.all([
        supabase.from('phoenix_state').select('id, payload, revision').eq('id', 'main').single(),
        supabase.from('audit_logs').select('id, actor_user_id, actor_role, action, target_type, target_id, metadata, created_at'),
      ]);
      if (stateErr || !stateRow?.payload) {
        throw new Error(`Failed to read phoenix_state: ${stateErr?.message ?? 'missing main row'}`);
      }
      if (auditErr) throw new Error(`Failed to read audit_logs: ${auditErr.message}`);
      return {
        revision: Number(stateRow.revision ?? 0),
        payload: stateRow.payload as PhoenixDatabase,
        sqlAuditLogs: (auditRows ?? []) as Array<{
          id: string;
          actor_user_id: string;
          actor_role: string;
          action: string;
          target_type: string;
          target_id?: string | null;
          metadata?: Record<string, unknown>;
          created_at: string;
        }>,
      };
    },
    async getMigrationRun(runKey) {
      const { data, error } = await supabase.from('migration_runs').select('*').eq('run_key', runKey).maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    async saveMigrationRun(run) {
      const { error } = await supabase.from('migration_runs').upsert(
        {
          ...run,
          updated_at: new Date().toISOString(),
          completed_at: run.status === 'completed' ? new Date().toISOString() : null,
        },
        { onConflict: 'run_key' }
      );
      if (error) throw new Error(error.message);
    },
    async upsertMany(table, rows, onConflict) {
      if (rows.length === 0) return [];
      const { data, error } = await supabase.from(table).upsert(rows, { onConflict }).select('*');
      if (error) throw new Error(`Upsert ${table} failed: ${error.message}`);
      return (data ?? []) as Array<Record<string, unknown>>;
    },
    async selectAll(table) {
      const { data, error } = await supabase.from(table).select('*');
      if (error) throw new Error(`Select ${table} failed: ${error.message}`);
      return (data ?? []) as Array<Record<string, unknown>>;
    },
  };
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('backfill-phase2-relational.ts');

if (isCli) {
  const mode: BackfillMode = process.argv.includes('--apply') ? 'apply' : 'dry-run';
  const resume = process.argv.includes('--resume');
  const explicitConfirm = process.argv.includes('--confirm-staging');
  try {
    const envCheck = assertStagingMigrationEnv(process.env, {
      operation: `backfill-phase2-relational (${mode})`,
      requiresWriteConfirmation: mode === 'apply',
      explicitConfirmFlag: explicitConfirm,
    });
    const client = createClient(envCheck.supabaseUrl, envCheck.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    runCompleteBackfill(createSupabaseBackfillAdapter(client), { mode, resume })
      .then((res) => console.log(JSON.stringify(redactSensitiveForLog(res), null, 2)))
      .catch((err) => {
        console.error('Backfill failed:', err instanceof Error ? err.message : String(err));
        process.exit(1);
      });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
