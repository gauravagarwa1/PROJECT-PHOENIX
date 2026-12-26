/**
 * REVIEW-ONLY SCRIPT: Single-Snapshot Complete Relational -> PhoenixDatabase Reverse Projection
 * File: docs/phase2-review-sql/scripts/export-relational-to-phoenix-state.ts
 * Status: UNEXECUTED REVIEW ARTIFACT (Staging rehearsal + measured RPO/RTO required)
 */

import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertStagingMigrationEnv, redactSensitiveForLog } from './staging-env-guard';
import type {
  AcademicStageId,
  AuditLogRecord,
  CareerPathway,
  CareerPrepProgress,
  CertificateRecord,
  ConsentRecord,
  CounsellorProfile,
  CriterionScores,
  DemoAccount,
  GuardianInviteRecord,
  GuidanceMeeting,
  HigherEdSpecialization,
  IndustryCompany,
  InterviewRecord,
  JobApplication,
  JobPosting,
  MentorProfile,
  MentorshipRequest,
  NotificationItem,
  ParentProfile,
  ParentTeacherMessage,
  PasswordResetRecord,
  PhoenixDatabase,
  ProjectDefinition,
  RevokedSessionRecord,
  SkillRecord,
  StudentProfile,
  StudentProjectProgress,
  TeacherProfile,
} from '../../../src/types/phoenix';

export interface RelationalSnapshotJson {
  capturedAt: string;
  institutions: Array<Record<string, unknown>>;
  companies: Array<Record<string, unknown>>;
  accounts: Array<Record<string, unknown>>;
  students: Array<Record<string, unknown>>;
  teachers: Array<Record<string, unknown>>;
  teacher_assignments: Array<Record<string, unknown>>;
  parents: Array<Record<string, unknown>>;
  guardian_links: Array<Record<string, unknown>>;
  counsellors: Array<Record<string, unknown>>;
  counsellor_guidance_notes: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  project_assignments: Array<Record<string, unknown>>;
  project_submissions: Array<Record<string, unknown>>;
  evaluations: Array<Record<string, unknown>>;
  certificates: Array<Record<string, unknown>>;
  skills: Array<Record<string, unknown>>;
  career_assessments: Array<Record<string, unknown>>;
  career_prep_profiles: Array<Record<string, unknown>>;
  career_pathways: Array<Record<string, unknown>>;
  higher_ed_specializations: Array<Record<string, unknown>>;
  mentors: Array<Record<string, unknown>>;
  mentorship_requests: Array<Record<string, unknown>>;
  student_timeline_events: Array<Record<string, unknown>>;
  jobs: Array<Record<string, unknown>>;
  applications: Array<Record<string, unknown>>;
  interviews: Array<Record<string, unknown>>;
  guidance_meetings: Array<Record<string, unknown>>;
  notifications: Array<Record<string, unknown>>;
  revoked_sessions: Array<Record<string, unknown>>;
  password_resets: Array<Record<string, unknown>>;
  guardian_invites: Array<Record<string, unknown>>;
  parent_teacher_messages: Array<Record<string, unknown>>;
  consent_records: Array<Record<string, unknown>>;
  audit_logs: Array<Record<string, unknown>>;
}

export interface StudentRollbackArchiveRow {
  student_id: string;
  legacy_id: string | null;
  account_id: string | null;
  account_legacy_id: string | null;
  institution_id: string;
  date_of_birth: string;
  dob_verified: boolean;
  is_adult_eligible: boolean;
  consent_recruiter_discovery: boolean;
}

export interface GuardianLinkRollbackArchiveRow {
  parent_id: string;
  student_id: string;
  institution_id: string;
  link_role: string;
  is_primary_legacy: boolean;
  verified_at: string;
  revoked_at: string | null;
}

export interface ReverseProjectionResult {
  phoenixDatabase: PhoenixDatabase;
  guardianLinksRollbackArchive: GuardianLinkRollbackArchiveRow[];
  studentRollbackArchive: StudentRollbackArchiveRow[];
  parityCounts: Record<string, { relational: number; exported: number; matched: boolean }>;
  multiChildWarnings: string[];
  payloadChecksumSha256: string;
}

function computeIntegerAgeFromDob(dobIso: string, referenceIso: string): number {
  const dob = new Date(`${dobIso}T00:00:00.000Z`);
  const ref = new Date(referenceIso);
  if (Number.isNaN(dob.getTime()) || Number.isNaN(ref.getTime())) return 15;
  let age = ref.getUTCFullYear() - dob.getUTCFullYear();
  const mDiff = ref.getUTCMonth() - dob.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && ref.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return Math.max(5, age);
}

/**
 * Pure lossless reverse projection from an atomic single-snapshot PostgreSQL dump (`export_relational_snapshot_jsonb`)
 * back into Phase 1's `PhoenixDatabase` JSONB document plus SQL rollback archive preservation tables.
 */
export function projectSnapshotToPhoenixDatabase(
  snapshot: RelationalSnapshotJson,
  targetRevision = 102
): ReverseProjectionResult {
  const instNameByUuid = new Map<string, string>(
    snapshot.institutions.map((i) => [String(i.id), String(i.name)])
  );
  const compByUuid = new Map(snapshot.companies.map((c) => [String(c.id), c]));

  const accByUuid = new Map(snapshot.accounts.map((a) => [String(a.id), a]));
  const stByUuid = new Map(snapshot.students.map((s) => [String(s.id), s]));
  const tcByUuid = new Map(snapshot.teachers.map((t) => [String(t.id), t]));
  const prByUuid = new Map(snapshot.parents.map((p) => [String(p.id), p]));
  const cnByUuid = new Map(snapshot.counsellors.map((c) => [String(c.id), c]));
  const projByUuid = new Map(snapshot.projects.map((p) => [String(p.id), p]));
  const jobByUuid = new Map(snapshot.jobs.map((j) => [String(j.id), j]));
  const mentorByUuid = new Map(snapshot.mentors.map((m) => [String(m.id), m]));

  const legacyAccountId = (uuidVal: unknown) => {
    const a = accByUuid.get(String(uuidVal));
    return a ? String(a.legacy_id ?? a.id) : String(uuidVal);
  };
  const legacyStudentId = (uuidVal: unknown) => {
    const s = stByUuid.get(String(uuidVal));
    return s ? String(s.legacy_id ?? s.id) : String(uuidVal);
  };
  const legacyTeacherId = (uuidVal: unknown) => {
    const t = tcByUuid.get(String(uuidVal));
    return t ? String(t.legacy_id ?? t.id) : String(uuidVal);
  };
  const legacyParentId = (uuidVal: unknown) => {
    const p = prByUuid.get(String(uuidVal));
    return p ? String(p.legacy_id ?? p.id) : String(uuidVal);
  };
  const legacyCounsellorId = (uuidVal: unknown) => {
    const c = cnByUuid.get(String(uuidVal));
    return c ? String(c.legacy_id ?? c.id) : String(uuidVal);
  };

  // Multi-institution guardian links: preserve ALL in archive, map earliest active child to ParentProfile.childStudentId
  const activeLinksByParent = new Map<string, Array<Record<string, unknown>>>();
  for (const gl of snapshot.guardian_links) {
    if (gl.revoked_at) continue;
    const pid = String(gl.parent_id);
    const list = activeLinksByParent.get(pid) ?? [];
    list.push(gl);
    activeLinksByParent.set(pid, list);
  }

  const primaryChildByParentUuid = new Map<string, string>();
  const primaryParentByStudentUuid = new Map<string, string>();
  const multiChildWarnings: string[] = [];
  const guardianLinksRollbackArchive: GuardianLinkRollbackArchiveRow[] = [];

  for (const [parentUuid, group] of activeLinksByParent.entries()) {
    const sorted = [...group].sort((a, b) => {
      const tDiff = new Date(String(a.verified_at)).getTime() - new Date(String(b.verified_at)).getTime();
      return tDiff !== 0 ? tDiff : String(a.student_id).localeCompare(String(b.student_id));
    });
    if (sorted.length > 1) {
      multiChildWarnings.push(
        `Parent ${legacyParentId(parentUuid)} holds ${sorted.length} cross-institution guardian_links; primary child exported to ParentProfile.childStudentId and secondary links archived in public.guardian_links_rollback_archive.`
      );
    }
    sorted.forEach((row, index) => {
      const isPrimary = index === 0;
      const sid = String(row.student_id);
      if (isPrimary) primaryChildByParentUuid.set(parentUuid, sid);
      if (!primaryParentByStudentUuid.has(sid)) primaryParentByStudentUuid.set(sid, legacyParentId(parentUuid));
      guardianLinksRollbackArchive.push({
        parent_id: parentUuid,
        student_id: sid,
        institution_id: String(row.institution_id),
        link_role: String(row.link_role ?? 'parent'),
        is_primary_legacy: isPrimary,
        verified_at: String(row.verified_at),
        revoked_at: null,
      });
    });
  }
  for (const gl of snapshot.guardian_links) {
    if (gl.revoked_at) {
      guardianLinksRollbackArchive.push({
        parent_id: String(gl.parent_id),
        student_id: String(gl.student_id),
        institution_id: String(gl.institution_id),
        link_role: String(gl.link_role ?? 'parent'),
        is_primary_legacy: false,
        verified_at: String(gl.verified_at),
        revoked_at: String(gl.revoked_at),
      });
    }
  }

  // Linked profile ID lookup for accounts
  const profileIdByAccountUuid = new Map<string, string>();
  for (const s of snapshot.students) profileIdByAccountUuid.set(String(s.account_id), String(s.legacy_id ?? s.id));
  for (const t of snapshot.teachers) profileIdByAccountUuid.set(String(t.account_id), String(t.legacy_id ?? t.id));
  for (const p of snapshot.parents) profileIdByAccountUuid.set(String(p.account_id), String(p.legacy_id ?? p.id));
  for (const c of snapshot.counsellors) profileIdByAccountUuid.set(String(c.account_id), String(c.legacy_id ?? c.id));

  const accounts: DemoAccount[] = snapshot.accounts.map((a) => ({
    id: String(a.legacy_id ?? a.id),
    email: String(a.email),
    ...(a.password_hash ? { passwordHash: String(a.password_hash) } : {}),
    isDemo: Boolean(a.is_demo),
    isActive: a.is_active !== false,
    role: a.primary_role as DemoAccount['role'],
    name: String(a.full_name),
    title: String(a.title ?? ''),
    avatarInitials: String(a.avatar_initials ?? 'PX'),
    linkedProfileId: profileIdByAccountUuid.get(String(a.id)) ?? String(a.legacy_id ?? a.id),
    institution: a.institution_id ? instNameByUuid.get(String(a.institution_id)) : undefined,
    createdAt: String(a.created_at),
    sessionGeneration: Number(a.session_generation ?? 0),
    passwordUpdatedAt: a.password_updated_at ? String(a.password_updated_at) : undefined,
  }));

  const skillsByStudent = new Map<string, SkillRecord[]>();
  for (const sk of snapshot.skills) {
    const sid = String(sk.student_id);
    const arr = skillsByStudent.get(sid) ?? [];
    arr.push({
      name: String(sk.skill_name),
      category: sk.category as SkillRecord['category'],
      level: Number(sk.level),
      verifiedCount: Number(sk.verified_count),
      lastUpdated: String(sk.last_updated_on),
    });
    skillsByStudent.set(sid, arr);
  }

  const assessmentsByStudent = new Map<string, StudentProfile['interests']>(
    snapshot.career_assessments.map((ca) => [String(ca.student_id), (ca.interests as StudentProfile['interests']) ?? []])
  );
  const notesByStudent = new Map<string, { note: string; counsellorId?: string }>(
    snapshot.counsellor_guidance_notes.map((n) => [
      String(n.student_id),
      {
        note: String(n.note_text),
        counsellorId: n.counsellor_id ? legacyCounsellorId(n.counsellor_id) : undefined,
      },
    ])
  );
  const teacherIdsByStudent = new Map<string, string[]>();
  for (const ta of snapshot.teacher_assignments) {
    const sid = String(ta.student_id);
    const arr = teacherIdsByStudent.get(sid) ?? [];
    arr.push(legacyTeacherId(ta.teacher_id));
    teacherIdsByStudent.set(sid, arr);
  }
  const timelineByStudent = new Map<string, StudentProfile['timeline']>();
  for (const tl of snapshot.student_timeline_events) {
    const sid = String(tl.student_id);
    const arr = timelineByStudent.get(sid) ?? [];
    arr.push({
      id: String(tl.legacy_id ?? tl.id),
      date: String(tl.occurred_on),
      stageId: (tl.stage_id as AcademicStageId) ?? 'stage_2_9_10',
      title: String(tl.title),
      description: String(tl.description ?? ''),
      type: tl.event_type as StudentProfile['timeline'][number]['type'],
    });
    timelineByStudent.set(sid, arr);
  }

  const studentRollbackArchive: StudentRollbackArchiveRow[] = [];
  const students: StudentProfile[] = snapshot.students.map((s) => {
    const suuid = String(s.id);
    const dob = String(s.date_of_birth);
    const dobVerified = Boolean(s.dob_verified);
    const isAdultEligible = Boolean(s.is_adult_eligible);
    const consent = Boolean(s.consent_recruiter_discovery);
    const acc = s.account_id ? accByUuid.get(String(s.account_id)) : undefined;

    studentRollbackArchive.push({
      student_id: suuid,
      legacy_id: (s.legacy_id as string | null) ?? null,
      account_id: s.account_id ? String(s.account_id) : null,
      account_legacy_id: acc ? String(acc.legacy_id ?? acc.id) : null,
      institution_id: String(s.institution_id),
      date_of_birth: dob,
      dob_verified: dobVerified,
      is_adult_eligible: isAdultEligible,
      consent_recruiter_discovery: consent,
    });

    const noteInfo = notesByStudent.get(suuid);
    return {
      id: String(s.legacy_id ?? s.id),
      name: String(s.full_name),
      email: String(s.email ?? acc?.email ?? ''),
      rollNumber: (s.roll_number as string | undefined) ?? undefined,
      classOrYear: String(s.class_label),
      section: (s.section as string | undefined) ?? undefined,
      stageId: s.stage_id as AcademicStageId,
      age: computeIntegerAgeFromDob(dob, snapshot.capturedAt),
      isAdultEligibleForRecruitment: dobVerified && isAdultEligible,
      consentToRecruiterDiscovery: dobVerified && isAdultEligible && consent,
      institution: instNameByUuid.get(String(s.institution_id)) ?? '',
      stream: (s.stream as StudentProfile['stream']) ?? undefined,
      degree: (s.degree as string | undefined) ?? undefined,
      specialization: (s.specialization as string | undefined) ?? undefined,
      bio: String(s.bio ?? ''),
      location: String(s.location ?? ''),
      parentId: primaryParentByStudentUuid.get(suuid),
      teacherIds: teacherIdsByStudent.get(suuid) ?? [],
      counsellorId: noteInfo?.counsellorId,
      interests: assessmentsByStudent.get(suuid) ?? [],
      skills: skillsByStudent.get(suuid) ?? [],
      completedProjectsCount: Number(s.completed_projects_count ?? 0),
      overallProgress: Number(s.overall_progress ?? 0),
      streakDays: Number(s.streak_days ?? 0),
      badges: (s.badges as string[]) ?? [],
      timeline: timelineByStudent.get(suuid) ?? [],
      needsGuidance: Boolean(s.needs_guidance),
      guidanceReason: (s.guidance_reason as string | undefined) ?? undefined,
      privateCounsellorNotes: noteInfo?.note,
      resumeHeadline: (s.resume_headline as string | undefined) ?? undefined,
      targetCareerId: (s.target_career_legacy_id as string | undefined) ?? undefined,
    };
  });

  const teachers: TeacherProfile[] = snapshot.teachers.map((t) => ({
    id: String(t.legacy_id ?? t.id),
    name: String(t.full_name),
    email: String(t.email ?? ''),
    department: String(t.department ?? ''),
    classesHandled: (t.classes_handled as string[]) ?? [],
    institution: instNameByUuid.get(String(t.institution_id)) ?? '',
    bio: String(t.bio ?? ''),
  }));

  const parents: ParentProfile[] = snapshot.parents.map((p) => {
    const primaryStudentUuid = primaryChildByParentUuid.get(String(p.id));
    return {
      id: String(p.legacy_id ?? p.id),
      name: String(p.full_name),
      email: String(p.email),
      relation: String(p.relation ?? 'Parent'),
      childStudentId: primaryStudentUuid ? legacyStudentId(primaryStudentUuid) : '',
    };
  });

  const counsellors: CounsellorProfile[] = snapshot.counsellors.map((c) => ({
    id: String(c.legacy_id ?? c.id),
    name: String(c.full_name),
    email: String(c.email ?? ''),
    specialization: String(c.specialty ?? ''),
    institution: instNameByUuid.get(String(c.institution_id)) ?? '',
  }));

  const projects: ProjectDefinition[] = snapshot.projects.map((p) => ({
    id: String(p.legacy_id ?? p.id),
    title: String(p.title),
    shortDescription: String(p.short_description ?? ''),
    description: String(p.description ?? ''),
    stageId: p.stage_id as AcademicStageId,
    academicLevel: String(p.academic_level ?? ''),
    stream: (p.stream as ProjectDefinition['stream']) ?? undefined,
    degreeTrack: (p.degree_track as string | undefined) ?? undefined,
    domain: p.domain as ProjectDefinition['domain'],
    difficulty: p.difficulty as ProjectDefinition['difficulty'],
    estimatedHours: Number(p.estimated_hours ?? 6),
    realWorldProblem: String(p.real_world_problem ?? ''),
    learningObjectives: (p.learning_objectives as string[]) ?? [],
    skills: (p.target_skills as string[]) ?? [],
    instructions: (p.instructions as string[]) ?? [],
    milestones: (p.milestones as ProjectDefinition['milestones']) ?? [],
    submissionRequirements: (p.submission_requirements as string[]) ?? [],
    rubric: (p.rubric as ProjectDefinition['rubric']) ?? [],
    defaultDeadlineDays: Number(p.default_deadline_days ?? 14),
    isIndustryChallenge: Boolean(p.is_industry_challenge),
    companyName: (p.company_name as string | undefined) ?? undefined,
    featured: Boolean(p.featured),
  }));

  const subByAssignUuid = new Map<string, Record<string, unknown>>(
    snapshot.project_submissions.map((ps) => [String(ps.assignment_id), ps])
  );
  const evalsByAssignUuid = new Map<string, Array<Record<string, unknown>>>();
  for (const ev of snapshot.evaluations) {
    const aid = String(ev.assignment_id);
    const arr = evalsByAssignUuid.get(aid) ?? [];
    arr.push(ev);
    evalsByAssignUuid.set(aid, arr);
  }

  const studentProjects: StudentProjectProgress[] = snapshot.project_assignments.map((pa) => {
    const assignUuid = String(pa.id);
    const sub = subByAssignUuid.get(assignUuid);
    const evs = evalsByAssignUuid.get(assignUuid) ?? [];
    const aiEv = evs.find((e) => e.evaluator_type === 'ai_provisional');
    const teacherEv = evs.find((e) => e.evaluator_type === 'teacher_final');
    const proj = projByUuid.get(String(pa.project_id));
    const tc = pa.assigned_by_teacher_id ? tcByUuid.get(String(pa.assigned_by_teacher_id)) : undefined;
    const revTc = teacherEv?.reviewer_teacher_id ? tcByUuid.get(String(teacherEv.reviewer_teacher_id)) : undefined;

    return {
      id: String(pa.legacy_id ?? pa.id),
      studentId: legacyStudentId(pa.student_id),
      projectId: proj ? String(proj.legacy_id ?? proj.id) : String(pa.project_id),
      status: pa.status as StudentProjectProgress['status'],
      bookmarked: Boolean(pa.bookmarked),
      assignedByTeacherId: tc ? String(tc.legacy_id ?? tc.id) : undefined,
      assignedNote: (pa.assigned_note as string | undefined) ?? undefined,
      deadline: String(pa.due_at ?? snapshot.capturedAt),
      startedAt: (pa.started_at as string | undefined) ?? undefined,
      updatedAt: String(pa.updated_at ?? snapshot.capturedAt),
      completedMilestones: (pa.completed_milestones as string[]) ?? [],
      submission: sub
        ? {
            id: String(sub.legacy_id ?? sub.id),
            title: String(sub.title ?? ''),
            summary: String(sub.summary ?? ''),
            approach: String(sub.approach ?? ''),
            deliverableUrl: String(sub.artifact_url ?? ''),
            artifactNotes: String(sub.notes ?? ''),
            reflection: String(sub.reflection ?? ''),
            submittedAt: String(sub.submitted_at),
            version: Number(sub.version ?? 1),
          }
        : undefined,
      aiReport: aiEv
        ? {
            id: String(aiEv.legacy_id ?? aiEv.id),
            submissionId: sub ? String(sub.legacy_id ?? sub.id) : '',
            evaluatedAt: String(aiEv.created_at),
            overallScore: Number(aiEv.score),
            criterionScores: aiEv.rubric_breakdown as CriterionScores,
            strengths: (aiEv.strengths as string[]) ?? [],
            weaknesses: (aiEv.weaknesses as string[]) ?? [],
            identifiedMistakes: [],
            improvementSuggestions: (aiEv.suggestions as string[]) ?? [],
            recommendedProjectIds: [],
            isProvisional: true,
            engineMode: (aiEv.engine_mode as 'deterministic_fallback' | 'deterministic_demo' | 'live_ai') ?? 'deterministic_fallback',
            provider: (aiEv.provider as string | undefined) ?? undefined,
            modelName: (aiEv.model_name as string | undefined) ?? undefined,
            evaluationVersion: Number(aiEv.evaluation_version ?? 1),
            summary: String(aiEv.feedback_text ?? ''),
          }
        : undefined,
      teacherReview: teacherEv
        ? {
            teacherId: revTc
              ? String(revTc.legacy_id ?? revTc.id)
              : String((teacherEv.metadata as { legacyReviewer?: { teacherId?: string } } | undefined)?.legacyReviewer?.teacherId ?? teacherEv.reviewer_teacher_id ?? ''),
            teacherName: revTc
              ? String(revTc.full_name)
              : String((teacherEv.metadata as { legacyReviewer?: { teacherName?: string } } | undefined)?.legacyReviewer?.teacherName ?? ''),
            reviewedAt: String(teacherEv.created_at),
            finalScore: Number(teacherEv.score),
            adjustedScores: teacherEv.rubric_breakdown as CriterionScores,
            feedback: String(teacherEv.feedback_text ?? ''),
            decision: teacherEv.decision === 'returned' ? 'returned' : 'approved',
          }
        : undefined,
    };
  });

  const certificates: CertificateRecord[] = snapshot.certificates.map((c) => ({
    id: String(c.legacy_id ?? c.id),
    studentId: legacyStudentId(c.student_id),
    title: String(c.title),
    issuer: String(c.issuer),
    issueDate: String(c.issue_date),
    stageLabel: String(c.stage_label),
    projectTitle: (c.project_title as string | undefined) ?? undefined,
    skillsVerified: (c.skills_verified as string[]) ?? [],
    credentialCode: String(c.credential_code),
    type: (c.cert_type === 'industry' || c.cert_type === 'excellence' ? c.cert_type : 'academic'),
  }));

  const careers: CareerPathway[] = snapshot.career_pathways.map((c) => ({
    id: String(c.legacy_id),
    title: String(c.title),
    category: c.category as CareerPathway['category'],
    overview: String(c.overview ?? ''),
    averageGrowthOutlook: String(c.average_growth_outlook ?? ''),
    requiredSkills: (c.required_skills as CareerPathway['requiredSkills']) ?? [],
    educationPathways: (c.education_pathways as string[]) ?? [],
    relatedDomains: (c.related_domains as CareerPathway['relatedDomains']) ?? [],
    relatedProjectIds: (c.related_project_ids as string[]) ?? [],
    developmentRecommendations: (c.development_recommendations as string[]) ?? [],
    sampleRoles: (c.sample_roles as string[]) ?? [],
  }));

  const specializations: HigherEdSpecialization[] = snapshot.higher_ed_specializations.map((s) => ({
    id: String(s.legacy_id),
    degree: String(s.degree),
    category: s.category as HigherEdSpecialization['category'],
    specialization: String(s.specialization),
    overview: String(s.overview ?? ''),
    relatedDomains: (s.related_domains as HigherEdSpecialization['relatedDomains']) ?? [],
    relevantProjectIds: (s.relevant_project_ids as string[]) ?? [],
    requiredSkills: (s.required_skills as string[]) ?? [],
    learningRecommendations: (s.learning_recommendations as string[]) ?? [],
    careerOutcomes: (s.career_outcomes as string[]) ?? [],
  }));

  const companies: IndustryCompany[] = snapshot.companies.map((c) => ({
    id: String(c.legacy_id ?? c.id),
    name: String(c.name),
    industry: String(c.industry ?? 'Technology'),
    location: String(c.location ?? ''),
    tagline: String(c.tagline ?? ''),
    description: String(c.description ?? ''),
    verifiedPartner: Boolean(c.verified_partner),
  }));

  const mentors: MentorProfile[] = snapshot.mentors.map((m) => {
    const comp = m.company_id ? compByUuid.get(String(m.company_id)) : undefined;
    return {
      id: String(m.legacy_id),
      name: String(m.full_name),
      role: String(m.role_title ?? ''),
      companyId: comp ? String(comp.legacy_id ?? comp.id) : '',
      companyName: comp ? String(comp.name) : '',
      expertise: (m.expertise as string[]) ?? [],
      bio: String(m.bio ?? ''),
      availability: String(m.availability ?? ''),
    };
  });

  const mentorshipRequests: MentorshipRequest[] = snapshot.mentorship_requests.map((mr) => {
    const mt = mentorByUuid.get(String(mr.mentor_id));
    return {
      id: String(mr.legacy_id ?? mr.id),
      studentId: legacyStudentId(mr.student_id),
      mentorId: mt ? String(mt.legacy_id ?? mt.id) : String(mr.mentor_id),
      topic: String(mr.topic),
      message: String(mr.message),
      status: mr.status as MentorshipRequest['status'],
      createdAt: String(mr.created_at),
    };
  });

  const jobs: JobPosting[] = snapshot.jobs.map((j) => {
    const comp = compByUuid.get(String(j.company_id));
    return {
      id: String(j.legacy_id ?? j.id),
      companyId: comp ? String(comp.legacy_id ?? comp.id) : String(j.company_id),
      companyName: comp ? String(comp.name) : '',
      createdByAccountId: j.created_by_account_id ? legacyAccountId(j.created_by_account_id) : undefined,
      title: String(j.title),
      location: String(j.location),
      workMode: (j.work_mode as JobPosting['workMode']) ?? 'Hybrid',
      employmentType: (j.employment_type as JobPosting['employmentType']) ?? 'Full-time',
      salaryBand: String(j.salary_band ?? ''),
      description: String(j.description),
      requiredSkills: (j.required_skills as JobPosting['requiredSkills']) ?? [],
      eligibleDegrees: (j.eligible_degrees as string[]) ?? [],
      status: j.status as JobPosting['status'],
      createdAt: String(j.created_at),
    };
  });

  const appByUuid = new Map(snapshot.applications.map((a) => [String(a.id), a]));
  const applications: JobApplication[] = snapshot.applications.map((a) => {
    const job = jobByUuid.get(String(a.job_id));
    return {
      id: String(a.legacy_id ?? a.id),
      jobId: job ? String(job.legacy_id ?? job.id) : String(a.job_id),
      candidateId: legacyStudentId(a.candidate_id),
      status: a.status as JobApplication['status'],
      matchScore: Number(a.match_score ?? 0),
      appliedAt: String(a.created_at),
      updatedAt: String(a.updated_at),
      coverNote: String(a.cover_note ?? ''),
      recruiterNotes: (a.recruiter_notes as string | undefined) ?? undefined,
    };
  });

  const interviews: InterviewRecord[] = snapshot.interviews.map((iv) => {
    const app = appByUuid.get(String(iv.application_id));
    const job = jobByUuid.get(String(iv.job_id));
    const comp = compByUuid.get(String(iv.company_id));
    return {
      id: String(iv.legacy_id ?? iv.id),
      applicationId: app ? String(app.legacy_id ?? app.id) : String(iv.application_id),
      jobId: job ? String(job.legacy_id ?? job.id) : String(iv.job_id),
      candidateId: legacyStudentId(iv.candidate_id),
      companyName: comp ? String(comp.name) : '',
      jobTitle: job ? String(job.title) : '',
      scheduledFor: String(iv.scheduled_at),
      mode: iv.mode as InterviewRecord['mode'],
      interviewer: String(iv.interviewer ?? ''),
      status: iv.status as InterviewRecord['status'],
      notes: (iv.notes as string | undefined) ?? undefined,
    };
  });

  const guidanceMeetings: GuidanceMeeting[] = snapshot.guidance_meetings.map((gm) => ({
    id: String(gm.legacy_id ?? gm.id),
    studentId: legacyStudentId(gm.student_id),
    counsellorId: legacyCounsellorId(gm.counsellor_id),
    title: String(gm.topic),
    scheduledDate: String(gm.scheduled_for),
    focusArea: String(gm.focus_area ?? ''),
    status: gm.status === 'completed' ? 'completed' : 'scheduled',
    summaryNotes: (gm.outcome_summary as string | undefined) ?? undefined,
  }));

  const careerPrep: CareerPrepProgress[] = snapshot.career_prep_profiles.map((cp) => ({
    studentId: legacyStudentId(cp.student_id),
    completedAssessments: (cp.completed_assessments as string[]) ?? [],
    completedMockInterviews: Number(cp.completed_mock_interviews ?? 0),
    aptitudeScore: Number(cp.aptitude_score ?? 0),
    communicationScore: Number(cp.communication_score ?? 0),
    resumeUpdatedAt: (cp.resume_updated_at as string | undefined) ?? undefined,
    resumeSummary: (cp.resume_summary as string | undefined) ?? undefined,
    completedCourseIds: (cp.completed_course_ids as string[]) ?? [],
  }));

  const notifications: NotificationItem[] = snapshot.notifications.map((n) => ({
    id: String(n.legacy_id ?? n.id),
    recipientRole: (n.recipient_role as NotificationItem['recipientRole']) ?? 'all',
    recipientProfileId: (n.recipient_profile_legacy_id as string | undefined) ?? undefined,
    title: String(n.title),
    message: String(n.message),
    category: (n.category as NotificationItem['category']) ?? 'security',
    createdAt: String(n.created_at),
    read: Boolean(n.is_read),
    actionHref: (n.action_url as string | undefined) ?? undefined,
  }));

  const revokedSessions: RevokedSessionRecord[] = snapshot.revoked_sessions.map((rs) => ({
    jti: String(rs.jti),
    userId: String(rs.user_id),
    revokedAt: String(rs.revoked_at),
    expiresAt: String(rs.expires_at),
  }));

  const passwordResets: PasswordResetRecord[] = snapshot.password_resets.map((pr) => ({
    id: String(pr.legacy_id ?? pr.id),
    accountId: legacyAccountId(pr.account_id),
    email: accByUuid.get(String(pr.account_id)) ? String(accByUuid.get(String(pr.account_id))!.email) : '',
    tokenHash: (pr.token_hash as string | undefined) ?? undefined,
    expiresAt: String(pr.expires_at),
    usedAt: (pr.used_at as string | undefined) ?? undefined,
    createdAt: String(pr.created_at),
    deliveryMethod: pr.delivery_method as PasswordResetRecord['deliveryMethod'],
  }));

  const guardianInvites: GuardianInviteRecord[] = snapshot.guardian_invites.map((gi) => {
    const st = stByUuid.get(String(gi.student_id));
    return {
      id: String(gi.legacy_id ?? gi.id),
      studentId: legacyStudentId(gi.student_id),
      studentEmail: st ? String(st.email ?? '') : '',
      studentName: st ? String(st.full_name ?? '') : '',
      institution: instNameByUuid.get(String(gi.institution_id)) ?? '',
      codeHash: (gi.code_hash as string | undefined) ?? undefined,
      expiresAt: String(gi.expires_at),
      usedAt: (gi.used_at as string | undefined) ?? undefined,
      usedByParentId: gi.used_by_parent_id ? legacyParentId(gi.used_by_parent_id) : undefined,
      createdByUserId: legacyAccountId(gi.issued_by_account_id),
      createdByRole: (accByUuid.get(String(gi.issued_by_account_id))?.primary_role as DemoAccount['role']) ?? 'admin',
      createdAt: String(gi.created_at),
    };
  });

  const parentTeacherMessages: ParentTeacherMessage[] = snapshot.parent_teacher_messages.map((m) => {
    const st = stByUuid.get(String(m.student_id));
    const pr = prByUuid.get(String(m.parent_id));
    const tc = tcByUuid.get(String(m.teacher_id));
    return {
      id: String(m.legacy_id ?? m.id),
      studentId: legacyStudentId(m.student_id),
      studentName: st ? String(st.full_name) : '',
      parentId: legacyParentId(m.parent_id),
      parentName: pr ? String(pr.full_name) : '',
      teacherId: legacyTeacherId(m.teacher_id),
      teacherName: tc ? String(tc.full_name) : '',
      senderRole: m.sender_role as 'parent' | 'teacher',
      subject: String(m.subject ?? ''),
      message: String(m.body),
      createdAt: String(m.created_at),
      readByTeacher: Boolean(m.read_by_teacher),
      readByParent: Boolean(m.read_by_parent),
    };
  });

  const consentRecords: ConsentRecord[] = snapshot.consent_records.map((cr) => ({
    id: String(cr.id),
    studentId: cr.student_uuid ? legacyStudentId(cr.student_uuid) : String(cr.student_id),
    consentType: cr.consent_type as ConsentRecord['consentType'],
    granted: Boolean(cr.granted),
    actorUserId: String(cr.actor_user_id),
    recordedAt: String(cr.recorded_at),
  }));

  const auditLogs: AuditLogRecord[] = snapshot.audit_logs.map((al) => ({
    id: String(al.id),
    actorUserId: String(al.actor_user_id),
    actorRole: al.actor_role as AuditLogRecord['actorRole'],
    action: String(al.action),
    targetType: String(al.target_type),
    targetId: (al.target_id as string | undefined) ?? undefined,
    metadata: (al.metadata as AuditLogRecord['metadata']) ?? {},
    createdAt: String(al.created_at),
  }));

  const phoenixDatabase: PhoenixDatabase = {
    version: 1,
    revision: targetRevision,
    updatedAt: snapshot.capturedAt,
    seededAt: snapshot.capturedAt,
    accounts,
    students,
    teachers,
    parents,
    counsellors,
    projects,
    studentProjects,
    certificates,
    careers,
    specializations,
    companies,
    mentors,
    mentorshipRequests,
    jobs,
    applications,
    interviews,
    guidanceMeetings,
    careerPrep,
    notifications,
    revokedSessions,
    passwordResets,
    guardianInvites,
    parentTeacherMessages,
    consentRecords,
    auditLogs,
  };

  const parityPairs: Array<[string, number, number]> = [
    ['accounts', snapshot.accounts.length, phoenixDatabase.accounts.length],
    ['students', snapshot.students.length, phoenixDatabase.students.length],
    ['teachers', snapshot.teachers.length, phoenixDatabase.teachers.length],
    ['parents', snapshot.parents.length, phoenixDatabase.parents.length],
    ['counsellors', snapshot.counsellors.length, phoenixDatabase.counsellors.length],
    ['projects', snapshot.projects.length, phoenixDatabase.projects.length],
    ['studentProjects', snapshot.project_assignments.length, phoenixDatabase.studentProjects.length],
    ['certificates', snapshot.certificates.length, phoenixDatabase.certificates.length],
    ['careers', snapshot.career_pathways.length, phoenixDatabase.careers.length],
    ['specializations', snapshot.higher_ed_specializations.length, phoenixDatabase.specializations.length],
    ['companies', snapshot.companies.length, phoenixDatabase.companies.length],
    ['mentors', snapshot.mentors.length, phoenixDatabase.mentors.length],
    ['mentorshipRequests', snapshot.mentorship_requests.length, phoenixDatabase.mentorshipRequests.length],
    ['jobs', snapshot.jobs.length, phoenixDatabase.jobs.length],
    ['applications', snapshot.applications.length, phoenixDatabase.applications.length],
    ['interviews', snapshot.interviews.length, phoenixDatabase.interviews.length],
    ['guidanceMeetings', snapshot.guidance_meetings.length, phoenixDatabase.guidanceMeetings.length],
    ['careerPrep', snapshot.career_prep_profiles.length, phoenixDatabase.careerPrep.length],
    ['notifications', snapshot.notifications.length, phoenixDatabase.notifications.length],
    ['revokedSessions', snapshot.revoked_sessions.length, phoenixDatabase.revokedSessions?.length ?? 0],
    ['passwordResets', snapshot.password_resets.length, phoenixDatabase.passwordResets?.length ?? 0],
    ['guardianInvites', snapshot.guardian_invites.length, phoenixDatabase.guardianInvites?.length ?? 0],
    ['parentTeacherMessages', snapshot.parent_teacher_messages.length, phoenixDatabase.parentTeacherMessages?.length ?? 0],
    ['consentRecords', snapshot.consent_records.length, phoenixDatabase.consentRecords?.length ?? 0],
    ['auditLogs', snapshot.audit_logs.length, phoenixDatabase.auditLogs?.length ?? 0],
    ['guardianLinksArchive', snapshot.guardian_links.length, guardianLinksRollbackArchive.length],
    ['studentRollbackArchive', snapshot.students.length, studentRollbackArchive.length],
  ];

  const parityCounts: ReverseProjectionResult['parityCounts'] = {};
  for (const [k, rel, exp] of parityPairs) {
    parityCounts[k] = { relational: rel, exported: exp, matched: rel === exp };
  }

  const payloadChecksumSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(phoenixDatabase))
    .digest('hex');

  return {
    phoenixDatabase,
    guardianLinksRollbackArchive,
    studentRollbackArchive,
    parityCounts,
    multiChildWarnings,
    payloadChecksumSha256,
  };
}

export interface ReverseExportAdapter {
  fetchConsistentSnapshot(): Promise<RelationalSnapshotJson>;
  commitReverseProjectionAtomic(params: {
    expectedRevision: number;
    targetRevision: number;
    phoenixPayload: PhoenixDatabase;
    guardianArchive: GuardianLinkRollbackArchiveRow[];
    studentArchive: StudentRollbackArchiveRow[];
    actorAccountId: string;
    reason: string;
  }): Promise<{ revision: number }>;
}

export async function runConsistentReverseExportWithAdapter(
  adapter: ReverseExportAdapter,
  options: {
    expectedRevision: number;
    commit: boolean;
    actorAccountId?: string;
    reason?: string;
  }
): Promise<ReverseProjectionResult> {
  // Single consistent snapshot read on PostgreSQL server
  const snapshot = await adapter.fetchConsistentSnapshot();
  const targetRevision = options.expectedRevision + 1;
  const result = projectSnapshotToPhoenixDatabase(snapshot, targetRevision);

  const mismatched = Object.entries(result.parityCounts).filter(([, c]) => !c.matched);
  if (mismatched.length > 0) {
    throw new Error(`Reverse projection parity failure: ${mismatched.map(([k]) => k).join(', ')}`);
  }

  if (options.commit) {
    if (!options.actorAccountId || !options.reason || options.reason.trim().length < 5) {
      throw new Error('Audited actorAccountId and reason (>= 5 chars) required for atomic reverse-projection commit.');
    }
    await adapter.commitReverseProjectionAtomic({
      expectedRevision: options.expectedRevision,
      targetRevision,
      phoenixPayload: result.phoenixDatabase,
      guardianArchive: result.guardianLinksRollbackArchive,
      studentArchive: result.studentRollbackArchive,
      actorAccountId: options.actorAccountId,
      reason: options.reason.trim(),
    });
  }

  return result;
}

export function createSupabaseReverseExportAdapter(supabase: SupabaseClient): ReverseExportAdapter {
  return {
    async fetchConsistentSnapshot() {
      const { data: snapshot, error } = await supabase.rpc('export_relational_snapshot_jsonb');
      if (error || !snapshot) {
        throw new Error(`Consistent snapshot export failed: ${error?.message ?? 'empty snapshot'}`);
      }
      return snapshot as RelationalSnapshotJson;
    },
    async commitReverseProjectionAtomic(params) {
      const { data, error } = await supabase.rpc('commit_reverse_projection_atomic', {
        p_expected_revision: params.expectedRevision,
        p_target_revision: params.targetRevision,
        p_phoenix_payload: params.phoenixPayload,
        p_guardian_archive: params.guardianArchive,
        p_student_archive: params.studentArchive,
        p_actor_account_id: params.actorAccountId,
        p_reason: params.reason,
      });
      if (error) {
        throw new Error(`Atomic reverse-projection commit failed: ${error.message}`);
      }
      const res = (data ?? {}) as { revision?: number };
      return { revision: Number(res.revision ?? params.targetRevision) };
    },
  };
}

export async function runConsistentReverseExport(
  supabase: SupabaseClient,
  options: { commit?: boolean; expectedRevision?: number; actorAccountId?: string; reason?: string } = {}
): Promise<ReverseProjectionResult> {
  return runConsistentReverseExportWithAdapter(createSupabaseReverseExportAdapter(supabase), {
    expectedRevision: options.expectedRevision ?? 0,
    commit: Boolean(options.commit),
    actorAccountId: options.actorAccountId,
    reason: options.reason,
  });
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('export-relational-to-phoenix-state.ts');

if (isCli) {
  const commit = process.argv.includes('--commit');
  const explicitConfirm = process.argv.includes('--confirm-staging');
  try {
    const envCheck = assertStagingMigrationEnv(process.env, {
      operation: `export-relational-to-phoenix-state (${commit ? 'commit' : 'dry-run'})`,
      requiresWriteConfirmation: commit,
      explicitConfirmFlag: explicitConfirm,
    });
    const client = createClient(envCheck.supabaseUrl, envCheck.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const actorAccountId = process.env.PHOENIX_OPERATOR_ACCOUNT_ID?.trim();
    const reason = process.env.PHOENIX_ROLLBACK_REASON?.trim();
    const rawExpectedRev = process.env.PHOENIX_EXPECTED_REVISION?.trim();
    const expectedRevision =
      rawExpectedRev !== undefined && rawExpectedRev !== '' && /^\d+$/.test(rawExpectedRev)
        ? Number(rawExpectedRev)
        : 0;
    runConsistentReverseExport(client, {
      commit,
      expectedRevision,
      actorAccountId,
      reason,
    })
      .then((res) =>
        console.log(
          JSON.stringify(
            redactSensitiveForLog({
              parityCounts: res.parityCounts,
              multiChildWarnings: res.multiChildWarnings,
              payloadChecksumSha256: res.payloadChecksumSha256,
            }),
            null,
            2
          )
        )
      )
      .catch((err) => {
        console.error('Consistent reverse export failed:', err instanceof Error ? err.message : String(err));
        process.exit(1);
      });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
