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
  readServerDb,
} from "./serverDb";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";
import {
  AuditLogRecord,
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
    if (isSessionRevoked(db, payload.jti)) {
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

export function canAccessStudentRecord(
  actor: SignedSessionPayload,
  student: StudentProfile,
  db: PhoenixDatabase
): boolean {
  switch (actor.role) {
    case "student":
      return student.id === actor.linkedProfileId;
    case "parent": {
      const parent = db.parents.find((p) => p.id === actor.linkedProfileId);
      return Boolean(parent && parent.childStudentId === student.id);
    }
    case "teacher":
      return (
        student.teacherIds.includes(actor.linkedProfileId) ||
        db.studentProjects.some(
          (sp) =>
            sp.studentId === student.id &&
            sp.assignedByTeacherId === actor.linkedProfileId
        )
      );
    case "counsellor":
      return student.counsellorId === actor.linkedProfileId;
    case "admin":
      return true;
    case "recruiter":
      return (
        student.age >= 18 &&
        (student.stageId === "stage_4_graduation" ||
          student.stageId === "stage_5_career_prep" ||
          student.stageId === "stage_6_employment") &&
        student.isAdultEligibleForRecruitment === true &&
        student.consentToRecruiterDiscovery === true
      );
  }
}

function stripPrivateStudentFields(
  student: StudentProfile,
  allowCounsellorNotes: boolean
): StudentProfile {
  if (allowCounsellorNotes) return student;
  const { privateCounsellorNotes: _omit, ...safe } = student;
  void _omit;
  return safe;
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
        return (
          !isDemoAccount(a) &&
          !demoProfileIds.has(a.linkedProfileId) &&
          (!actorInstitution ||
            (a.institution?.trim().toLowerCase() ?? "") === actorInstitution)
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
    visibleStudents = getEligibleRecruiterCandidates(db.students)
      .filter((s) => isDemoActor || !demoProfileIds.has(s.id))
      .map((s) => stripPrivateStudentFields(s, false));
  } else {
    visibleStudents = db.students
      .filter((s) => {
        if (!isDemoActor) {
          if (demoProfileIds.has(s.id)) return false;
          if (
            actor.role === "admin" &&
            actorInstitution &&
            s.institution.trim().toLowerCase() !== actorInstitution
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
    : actor.role === "recruiter"
      ? db.jobs.filter(
          (j) =>
            !SEED_DEMO_JOB_IDS.has(j.id) &&
            (!actorInstitution ||
              j.companyName.trim().toLowerCase() === actorInstitution ||
              actorAccount?.title.toLowerCase().includes(j.companyName.trim().toLowerCase()))
        )
      : actor.role === "student" || actor.role === "admin"
        ? db.jobs.filter((j) => !SEED_DEMO_JOB_IDS.has(j.id))
        : [];

  const visibleJobIds = new Set(visibleJobs.map((j) => j.id));

  const visibleCompanies = isDemoActor
    ? db.companies
    : actor.role === "recruiter"
      ? db.companies.filter(
          (c) =>
            !SEED_DEMO_COMPANY_IDS.has(c.id) &&
            (!actorInstitution ||
              c.name.trim().toLowerCase() === actorInstitution ||
              actorAccount?.title.toLowerCase().includes(c.name.trim().toLowerCase()))
        )
      : db.companies.filter((c) => !SEED_DEMO_COMPANY_IDS.has(c.id));

  const visibleApplications =
    actor.role === "recruiter" || actor.role === "admin"
      ? db.applications.filter(
          (a) =>
            visibleStudentIds.has(a.candidateId) &&
            (isDemoActor || visibleJobIds.has(a.jobId))
        )
      : actor.role === "student"
        ? db.applications.filter((a) => a.candidateId === actor.linkedProfileId)
        : [];

  const visibleInterviews =
    actor.role === "recruiter" || actor.role === "admin"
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
              (!actorInstitution ||
                t.institution.trim().toLowerCase() === actorInstitution)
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
              (!actorInstitution ||
                c.institution.trim().toLowerCase() === actorInstitution)
          )
        : actor.role === "student" || actor.role === "parent"
          ? db.counsellors.filter((c) =>
              visibleStudents.some((st) => st.counsellorId === c.id)
            )
          : [];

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
    projects: db.projects,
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
