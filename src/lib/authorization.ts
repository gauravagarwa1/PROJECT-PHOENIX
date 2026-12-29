import { NextRequest, NextResponse } from "next/server";
import {
  AuthConfigurationError,
  SESSION_COOKIE_NAME,
  SignedSessionPayload,
  verifySessionToken,
} from "./auth";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  isSessionRevokedInDb,
  readServerDb,
} from "./serverDb";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";
import {
  AuditLogRecord,
  JobPosting,
  NotificationItem,
  PhoenixDatabase,
  StudentProfile,
  UserRole,
} from "@/types/phoenix";

export interface AuthenticatedContext {
  actor: SignedSessionPayload;
  db: PhoenixDatabase;
}

export function isSessionRevoked(db: PhoenixDatabase, jti: string): boolean {
  return Boolean(db.revokedSessions?.some((r) => r.jti === jti));
}

export function appendAuditLog(
  db: PhoenixDatabase,
  entry: Omit<AuditLogRecord, "id" | "createdAt">
): PhoenixDatabase {
  const record: AuditLogRecord = {
    ...entry,
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  const existing = db.auditLogs ?? [];
  return {
    ...db,
    auditLogs: [record, ...existing].slice(0, 500),
  };
}

export async function requireAuthenticatedActor(
  req: NextRequest
): Promise<
  | { ok: true; ctx: AuthenticatedContext }
  | { ok: false; response: NextResponse }
> {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const payload = verifySessionToken(token);
    if (!payload) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Authentication required. Please sign in." },
          { status: 401 }
        ),
      };
    }

    const db = await readServerDb();
    if (isSessionRevoked(db, payload.jti) || (await isSessionRevokedInDb(payload.jti))) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Session has been revoked. Please sign in again." },
          { status: 401 }
        ),
      };
    }

    const account = db.accounts.find((a) => a.id === payload.accountId);
    if (!account || account.isActive === false) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Account not found or deactivated." },
          { status: 401 }
        ),
      };
    }

    if (!account.isDemo && account.emailVerified === false) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            ok: false,
            error: "Email verification is required before accessing this account.",
          },
          { status: 403 }
        ),
      };
    }

    if ((payload.gen ?? 0) !== (account.sessionGeneration ?? 0)) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            ok: false,
            error: "Session invalidated after a password update. Please sign in again.",
          },
          { status: 401 }
        ),
      };
    }

    if (
      account.role !== payload.role ||
      account.linkedProfileId !== payload.linkedProfileId
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Session role mismatch. Please sign in again." },
          { status: 401 }
        ),
      };
    }

    return { ok: true, ctx: { actor: payload, db } };
  } catch (err) {
    if (
      err instanceof AuthConfigurationError ||
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: err.message },
          { status: 503 }
        ),
      };
    }
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Authentication verification failed." },
        { status: 401 }
      ),
    };
  }
}

export interface TenantEntity {
  institution?: string | null;
  institutionId?: string | null;
}

export interface CompanyEntity {
  companyId?: string | null;
  companyName?: string | null;
}

export function isSameInstitution(
  instA?: string | null,
  instB?: string | null
): boolean {
  const a = instA?.trim().toLowerCase() ?? "";
  const b = instB?.trim().toLowerCase() ?? "";
  return Boolean(a && b && a === b);
}

/**
 * Compares tenants using immutable `institutionId` first whenever both entities
 * carry one (preventing display-name collisions such as two different "Delhi Public School"
 * tenants from collapsing together). Falls back to exact trimmed-lowercase institution
 * name only when legacy/unmigrated records do not both specify an `institutionId`.
 */
export function isSameTenantInstitution(
  entityA?: TenantEntity | null,
  entityB?: TenantEntity | null
): boolean {
  const idA = entityA?.institutionId?.trim().toLowerCase() ?? "";
  const idB = entityB?.institutionId?.trim().toLowerCase() ?? "";
  if (idA && idB) {
    return idA === idB;
  }
  return isSameInstitution(entityA?.institution, entityB?.institution);
}

export function isSameCompany(
  companyA?: CompanyEntity | null,
  companyB?: CompanyEntity | null
): boolean {
  const idA = companyA?.companyId?.trim().toLowerCase() ?? "";
  const idB = companyB?.companyId?.trim().toLowerCase() ?? "";
  if (idA && idB) {
    return idA === idB;
  }
  return isSameInstitution(companyA?.companyName, companyB?.companyName);
}

export function isSeedDemoJobId(jobId: string): boolean {
  return SEED_DEMO_JOB_IDS.has(jobId);
}

export function isSeedDemoProfileId(profileId: string): boolean {
  return SEED_DEMO_PROFILE_IDS.has(profileId);
}

export function resolveRecruiterCompanyName(
  actor: SignedSessionPayload,
  db: PhoenixDatabase
): string {
  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const inst = actorAccount?.institution?.trim();
  if (inst) return inst;
  const fromTitle = actorAccount?.title?.split("·").pop()?.trim();
  return fromTitle || actor.name;
}

export function canRecruiterAccessJob(
  actor: SignedSessionPayload,
  job: JobPosting,
  db: PhoenixDatabase
): boolean {
  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const isDemoActor = Boolean(
    actor.isDemo ||
      actor.email.toLowerCase().endsWith("@phoenix.demo") ||
      actorAccount?.isDemo
  );

  if (actor.role === "admin") {
    if (isDemoActor) return true;
    const hasActorTenant = Boolean(
      actorAccount?.institutionId?.trim() || actorAccount?.institution?.trim()
    );
    if (!hasActorTenant) return false;
    return (
      !SEED_DEMO_JOB_IDS.has(job.id) &&
      Boolean(job.createdByAccountId) &&
      db.accounts.some(
        (a) =>
          a.id === job.createdByAccountId &&
          isSameTenantInstitution(a, actorAccount)
      )
    );
  }

  if (actor.role !== "recruiter") return false;

  if (isDemoActor) {
    return SEED_DEMO_JOB_IDS.has(job.id) || job.recruiterProfileId === actor.linkedProfileId;
  }

  if (SEED_DEMO_JOB_IDS.has(job.id)) return false;
  if (
    actorAccount?.companyId?.trim() &&
    job.companyId?.trim() &&
    actorAccount.companyId.trim().toLowerCase() !== job.companyId.trim().toLowerCase()
  ) {
    return false;
  }
  if (job.recruiterProfileId) {
    return job.recruiterProfileId === actor.linkedProfileId;
  }
  const actorCompany = resolveRecruiterCompanyName(actor, db);
  return isSameCompany(
    { companyId: actorAccount?.companyId, companyName: actorCompany },
    job
  );
}

export function canAccessNotification(
  actor: SignedSessionPayload,
  notif: NotificationItem
): boolean {
  const roleMatches =
    notif.recipientRole === actor.role || notif.recipientRole === "all";
  if (!roleMatches) return false;
  if (notif.recipientProfileId) {
    return notif.recipientProfileId === actor.linkedProfileId;
  }
  return Boolean(actor.isDemo);
}

export function requireRole(
  actor: SignedSessionPayload,
  allowedRoles: UserRole[]
): NextResponse | null {
  if (!allowedRoles.includes(actor.role)) {
    return NextResponse.json(
      {
        ok: false,
        error: `Forbidden: role '${actor.role}' is not permitted for this operation.`,
      },
      { status: 403 }
    );
  }
  return null;
}

const ADULT_STAGE_IDS = new Set([
  "stage_4_graduation",
  "stage_5_career_prep",
  "stage_6_employment",
]);

/**
 * Computes whole-year age at a reference UTC date from an ISO YYYY-MM-DD DOB.
 * Returns null if missing or invalid.
 */
export function computeAgeFromDob(dob?: string, now: Date = new Date()): number | null {
  if (!dob || typeof dob !== "string") return null;
  const match = dob.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const birth = new Date(Date.UTC(year, month - 1, day));
  if (
    birth.getUTCFullYear() !== year ||
    birth.getUTCMonth() !== month - 1 ||
    birth.getUTCDate() !== day
  ) {
    return null;
  }

  const nowYear = now.getUTCFullYear();
  const nowMonth = now.getUTCMonth() + 1;
  const nowDay = now.getUTCDate();
  let age = nowYear - year;
  if (nowMonth < month || (nowMonth === month && nowDay < day)) {
    age -= 1;
  }
  return age;
}

/**
 * Server-enforced live adult eligibility check using current date when DOB is present,
 * rejecting unverified DOBs (`dobVerified === false`) and school-age stages.
 */
export function isAdultStudentEligible(
  student: StudentProfile,
  now: Date = new Date()
): boolean {
  if (!ADULT_STAGE_IDS.has(student.stageId)) return false;
  if (student.isAdultEligibleForRecruitment !== true) return false;
  if (student.dobVerified === false) return false;

  if (student.dateOfBirth !== undefined) {
    const liveAge = computeAgeFromDob(student.dateOfBirth, now);
    return liveAge !== null && liveAge >= 18;
  }

  return student.age >= 18;
}

export function isDiscoverableCandidate(
  student: StudentProfile,
  options?: { includeDemo?: boolean; now?: Date; accounts?: PhoenixDatabase["accounts"] }
): boolean {
  const includeDemo = options?.includeDemo ?? false;
  if (!includeDemo) {
    if (student.isDemo === true) {
      return false;
    }
    if (
      options?.accounts?.some(
        (a) => a.linkedProfileId === student.id && Boolean(a.isDemo)
      )
    ) {
      return false;
    }
  }
  return (
    isAdultStudentEligible(student, options?.now) &&
    student.consentToRecruiterDiscovery === true
  );
}

export function canAccessStudentRecord(
  actor: SignedSessionPayload,
  student: StudentProfile,
  db: PhoenixDatabase
): boolean {
  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const isDemoActor = Boolean(
    actor.isDemo ||
      actor.email.toLowerCase().endsWith("@phoenix.demo") ||
      actorAccount?.isDemo
  );
  const isDemoStudent = Boolean(
    student.isDemo ||
      SEED_DEMO_PROFILE_IDS.has(student.id) ||
      db.accounts.some(
        (a) =>
          a.linkedProfileId === student.id &&
          (a.isDemo || a.email.toLowerCase().endsWith("@phoenix.demo"))
      )
  );

  // Non-demo customer accounts must never access or mutate seeded demo student records
  // even when they share a default institution display name such as "Phoenix International School".
  if (!isDemoActor && isDemoStudent) {
    return false;
  }

  switch (actor.role) {
    case "student":
      return student.id === actor.linkedProfileId;
    case "parent": {
      const parent = db.parents.find((p) => p.id === actor.linkedProfileId);
      if (!parent || parent.childStudentId !== student.id) return false;
      if (!isDemoActor && (student.isDemo || SEED_DEMO_PROFILE_IDS.has(student.id))) {
        return false;
      }
      return true;
    }
    case "teacher": {
      const isAssigned =
        student.teacherIds.includes(actor.linkedProfileId) ||
        db.studentProjects.some(
          (sp) =>
            sp.studentId === student.id &&
            sp.assignedByTeacherId === actor.linkedProfileId
        );
      if (!isAssigned) return false;
      if (isDemoActor) return true;
      const teacherProfile = db.teachers.find((t) => t.id === actor.linkedProfileId);
      const teacherTenant = teacherProfile ?? actorAccount;
      return Boolean(teacherTenant && isSameTenantInstitution(teacherTenant, student));
    }
    case "counsellor": {
      if (student.counsellorId !== actor.linkedProfileId) return false;
      if (isDemoActor) return true;
      const counsellorProfile = db.counsellors.find((c) => c.id === actor.linkedProfileId);
      const counsellorTenant = counsellorProfile ?? actorAccount;
      return Boolean(
        counsellorTenant && isSameTenantInstitution(counsellorTenant, student)
      );
    }
    case "admin": {
      if (isDemoActor) return true;
      if (!actorAccount?.institutionId?.trim() && !actorAccount?.institution?.trim()) {
        return false;
      }
      return isSameTenantInstitution(actorAccount, student);
    }
    case "recruiter":
      return isDiscoverableCandidate(student, {
        includeDemo: isDemoActor,
        accounts: db.accounts,
      });
  }
}

function stripPrivateStudentFields(
  student: StudentProfile,
  roleOrCounsellor: boolean | SignedSessionPayload["role"]
): StudentProfile {
  const allowCounsellorNotes =
    roleOrCounsellor === true || roleOrCounsellor === "counsellor";
  const isRecruiter = roleOrCounsellor === "recruiter";

  const { privateCounsellorNotes: _omit, ...withoutNotes } = student;
  void _omit;

  if (isRecruiter) {
    const {
      guidanceReason: _gr,
      parentId: _pid,
      rollNumber: _rn,
      email: _em,
      dateOfBirth: _dob,
      dobVerified: _dobVer,
      ...recruiterSafe
    } = withoutNotes;
    void _gr;
    void _pid;
    void _rn;
    void _em;
    void _dob;
    void _dobVer;
    return {
      ...recruiterSafe,
      email: "",
    };
  }

  return allowCounsellorNotes ? student : withoutNotes;
}

const SEED_DEMO_PROFILE_IDS = new Set([
  "stu-aarav",
  "stu-ananya-6",
  "stu-kabir-8",
  "stu-diya-12",
  "grad-rohan",
  "grad-sneha",
  "grad-arjun-bio",
  "grad-mehak-private",
  "tea-meera",
  "tea-arjun",
  "tea-sonia",
  "par-rajesh",
  "cou-kavita",
  "adm-vikram",
  "rec-neha",
]);

const SEED_DEMO_JOB_IDS = new Set([
  "job-novapay-da",
  "job-novapay-ux",
  "job-verdant-analyst",
  "job-medbridge-ops",
]);

const SEED_DEMO_COMPANY_IDS = new Set([
  "comp-novapay",
  "comp-verdantgrid",
  "comp-medbridge",
]);

/**
 * Returns a strict role-scoped & record-filtered projection of PhoenixDatabase.
 * Ensures no role ever receives unauthorized student profiles, counsellor notes,
 * password hashes, or recruiter-restricted minor records.
 * Newly registered non-demo accounts only receive their own scoped records and
 * never inherit demo/seed records.
 */
export function scopeDatabaseForActor(
  db: PhoenixDatabase,
  actor: SignedSessionPayload
): PhoenixDatabase {
  const isDemoAccount = (a: { isDemo?: boolean; email: string }) =>
    Boolean(a.isDemo || a.email.toLowerCase().endsWith("@phoenix.demo"));

  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const isDemoActor = Boolean(
    actor.isDemo ||
      actor.email.toLowerCase().endsWith("@phoenix.demo") ||
      (actorAccount && isDemoAccount(actorAccount))
  );
  const actorInstitution = actorAccount?.institution?.trim().toLowerCase() ?? "";

  const demoProfileIds = new Set([
    ...SEED_DEMO_PROFILE_IDS,
    ...db.accounts.filter((a) => isDemoAccount(a)).map((a) => a.linkedProfileId),
  ]);

  const safeAccounts = db.accounts
    .filter((a) => {
      if (isDemoActor) {
        return actor.role === "admin" || a.id === actor.accountId || isDemoAccount(a);
      }
      if (actor.role === "admin") {
        const hasActorTenant = Boolean(
          actorAccount?.institutionId?.trim() || actorInstitution
        );
        return (
          !isDemoAccount(a) &&
          !demoProfileIds.has(a.linkedProfileId) &&
          hasActorTenant &&
          isSameTenantInstitution(a, actorAccount)
        );
      }
      return a.id === actor.accountId;
    })
    .map(({ passwordHash: _h, password: _p, ...safe }) => {
      void _h;
      void _p;
      return safe;
    });

  let visibleStudents: StudentProfile[] = [];
  if (actor.role === "recruiter") {
    visibleStudents = getEligibleRecruiterCandidates(db.students, {
      includeDemo: isDemoActor,
    })
      .filter((s) => isDemoActor || (!demoProfileIds.has(s.id) && !s.isDemo))
      .map((s) => stripPrivateStudentFields(s, "recruiter"));
  } else {
    visibleStudents = db.students
      .filter((s) => {
        if (!isDemoActor) {
          if (demoProfileIds.has(s.id) || s.isDemo) return false;
          if (
            actor.role === "admin" &&
            (!actorAccount || !isSameTenantInstitution(actorAccount, s))
          ) {
            return false;
          }
        }
        return canAccessStudentRecord(actor, s, db);
      })
      .map((s) => stripPrivateStudentFields(s, actor.role === "counsellor"));
  }

  const visibleStudentIds = new Set(visibleStudents.map((s) => s.id));

  const visibleStudentProjects = db.studentProjects.filter((sp) => {
    if (!visibleStudentIds.has(sp.studentId)) return false;
    if (actor.role === "recruiter") return sp.status === "approved";
    return true;
  });

  const visibleCertificates = db.certificates.filter((c) =>
    visibleStudentIds.has(c.studentId)
  );

  const visibleNotifications = db.notifications.filter((n) => {
    if (!isDemoActor) {
      return n.recipientProfileId === actor.linkedProfileId;
    }
    return (
      (n.recipientRole === actor.role || n.recipientRole === "all") &&
      (!n.recipientProfileId || n.recipientProfileId === actor.linkedProfileId)
    );
  });

  const visibleJobs = isDemoActor
    ? db.jobs
    : actor.role === "recruiter" || actor.role === "admin"
      ? db.jobs.filter((j) => canRecruiterAccessJob(actor, j, db))
      : actor.role === "student"
        ? db.jobs.filter((j) => !SEED_DEMO_JOB_IDS.has(j.id))
        : [];

  const visibleJobIds = new Set(visibleJobs.map((j) => j.id));

  const actorCompanyId = actorAccount?.companyId?.trim().toLowerCase() ?? "";
  const actorCompanyName = resolveRecruiterCompanyName(actor, db).trim().toLowerCase();

  const visibleCompanies = isDemoActor
    ? db.companies
    : actor.role === "recruiter"
      ? db.companies.filter((c) => {
          if (SEED_DEMO_COMPANY_IDS.has(c.id)) return false;
          if (actorCompanyId) {
            return c.id.trim().toLowerCase() === actorCompanyId;
          }
          return Boolean(actorCompanyName) && c.name.trim().toLowerCase() === actorCompanyName;
        })
      : db.companies.filter((c) => !SEED_DEMO_COMPANY_IDS.has(c.id));

  const visibleApplications =
    actor.role === "recruiter"
      ? db.applications
          .filter((a) => isDemoActor || visibleJobIds.has(a.jobId))
          .map((a) =>
            visibleStudentIds.has(a.candidateId)
              ? a
              : {
                  ...a,
                  candidateId: `redacted-${a.id}`,
                  appliedAt: "",
                  status: "Consent Withdrawn" as const,
                  matchScore: 0,
                  coverNote:
                    "Candidate profile and application details redacted following consent withdrawal.",
                  recruiterNotes: undefined,
                }
          )
      : actor.role === "admin"
        ? db.applications.filter(
            (a) =>
              visibleStudentIds.has(a.candidateId) &&
              (isDemoActor || visibleJobIds.has(a.jobId))
          )
        : actor.role === "student"
          ? db.applications.filter((a) => a.candidateId === actor.linkedProfileId)
          : [];

  const visibleInterviews =
    actor.role === "recruiter"
      ? db.interviews
          .filter((i) => isDemoActor || visibleJobIds.has(i.jobId))
          .map((i) =>
            visibleStudentIds.has(i.candidateId)
              ? i
              : {
                  ...i,
                  candidateId: `redacted-${i.id}`,
                  scheduledFor: "",
                  status: "Consent Withdrawn" as const,
                  interviewer: "Redacted",
                  notes: "Candidate details redacted — Consent Withdrawn.",
                }
          )
      : actor.role === "admin"
        ? db.interviews.filter(
            (i) =>
              visibleStudentIds.has(i.candidateId) &&
              (isDemoActor || visibleJobIds.has(i.jobId))
          )
        : actor.role === "student"
          ? db.interviews.filter((i) => i.candidateId === actor.linkedProfileId)
          : [];

  const visibleParents =
    actor.role === "parent"
      ? db.parents.filter((p) => p.id === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.parents.filter(
            (p) =>
              isDemoActor ||
              (!demoProfileIds.has(p.id) && visibleStudentIds.has(p.childStudentId))
          )
        : [];

  const visibleTeachers = isDemoActor
    ? db.teachers
    : actor.role === "teacher"
      ? db.teachers.filter((t) => t.id === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.teachers.filter(
            (t) =>
              !demoProfileIds.has(t.id) &&
              Boolean(actorAccount && (actorAccount.institutionId?.trim() || actorInstitution)) &&
              isSameTenantInstitution(t, actorAccount)
          )
        : actor.role === "student" || actor.role === "parent"
          ? db.teachers.filter((t) =>
              visibleStudents.some((st) => st.teacherIds.includes(t.id))
            )
          : [];

  const visibleCounsellors = isDemoActor
    ? db.counsellors
    : actor.role === "counsellor"
      ? db.counsellors.filter((c) => c.id === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.counsellors.filter(
            (c) =>
              !demoProfileIds.has(c.id) &&
              Boolean(actorAccount && (actorAccount.institutionId?.trim() || actorInstitution)) &&
              isSameTenantInstitution(c, actorAccount)
          )
        : actor.role === "student" || actor.role === "parent"
          ? db.counsellors.filter((c) =>
              visibleStudents.some((st) => st.counsellorId === c.id)
            )
          : [];

  const visibleProjects = isDemoActor
    ? db.projects
    : db.projects.filter((p) => {
        if (!p.institution && !p.institutionId && p.isGlobalCatalog !== false) {
          return true;
        }
        return Boolean(actorAccount && isSameTenantInstitution(p, actorAccount));
      });

  const visibleGuidanceMeetings =
    actor.role === "counsellor" || actor.role === "admin"
      ? db.guidanceMeetings.filter((m) => visibleStudentIds.has(m.studentId))
      : actor.role === "student"
        ? db.guidanceMeetings.filter((m) => m.studentId === actor.linkedProfileId)
        : [];

  const visibleMentorshipRequests =
    actor.role === "student"
      ? db.mentorshipRequests.filter((m) => m.studentId === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.mentorshipRequests.filter((m) => visibleStudentIds.has(m.studentId))
        : [];

  const visibleCareerPrep =
    actor.role === "student"
      ? db.careerPrep.filter((c) => c.studentId === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.careerPrep.filter((c) => visibleStudentIds.has(c.studentId))
        : [];

  const visibleAccountIds = new Set(safeAccounts.map((a) => a.id));

  return {
    version: db.version,
    revision: db.revision,
    updatedAt: db.updatedAt,
    seededAt: db.seededAt,
    accounts: safeAccounts,
    students: visibleStudents,
    teachers: visibleTeachers,
    parents: visibleParents,
    counsellors: visibleCounsellors,
    projects: visibleProjects,
    studentProjects: visibleStudentProjects,
    certificates: visibleCertificates,
    careers: db.careers,
    specializations: db.specializations,
    companies: visibleCompanies,
    mentors: db.mentors,
    mentorshipRequests: visibleMentorshipRequests,
    jobs: visibleJobs,
    applications: visibleApplications,
    interviews: visibleInterviews,
    guidanceMeetings: visibleGuidanceMeetings,
    careerPrep: visibleCareerPrep,
    notifications: visibleNotifications,
    consentRecords:
      actor.role === "admin"
        ? (db.consentRecords ?? []).filter(
            (c) => isDemoActor || visibleStudentIds.has(c.studentId)
          )
        : actor.role === "student"
          ? (db.consentRecords ?? []).filter((c) => c.studentId === actor.linkedProfileId)
          : [],
    auditLogs:
      actor.role === "admin"
        ? (db.auditLogs ?? []).filter(
            (log) => isDemoActor || visibleAccountIds.has(log.actorUserId)
          )
        : [],
    passwordResets:
      actor.role === "admin"
        ? (db.passwordResets ?? [])
            .filter((r) => isDemoActor || visibleAccountIds.has(r.accountId))
            .map(({ tokenHash: _omit, ...safe }) => {
              void _omit;
              return safe;
            })
        : [],
    guardianInvites:
      actor.role === "admin"
        ? (db.guardianInvites ?? [])
            .filter((g) => isDemoActor || visibleStudentIds.has(g.studentId))
            .map(({ codeHash: _omit, ...safe }) => {
              void _omit;
              return safe;
            })
        : actor.role === "student"
          ? (db.guardianInvites ?? [])
              .filter((g) => g.studentId === actor.linkedProfileId)
              .map(({ codeHash: _omit, ...safe }) => {
                void _omit;
                return safe;
              })
          : [],
    parentTeacherMessages:
      actor.role === "admin"
        ? (db.parentTeacherMessages ?? []).filter(
            (m) => isDemoActor || visibleStudentIds.has(m.studentId)
          )
        : actor.role === "parent"
          ? (db.parentTeacherMessages ?? []).filter(
              (m) =>
                m.parentId === actor.linkedProfileId &&
                visibleStudentIds.has(m.studentId)
            )
          : actor.role === "teacher"
            ? (db.parentTeacherMessages ?? []).filter(
                (m) =>
                  m.teacherId === actor.linkedProfileId &&
                  visibleStudentIds.has(m.studentId)
              )
            : [],
  };
}
