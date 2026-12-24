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

/**
 * Returns a strict role-scoped & record-filtered projection of PhoenixDatabase.
 * Ensures no role ever receives unauthorized student profiles, counsellor notes,
 * password hashes, or recruiter-restricted minor records.
 */
export function scopeDatabaseForActor(
  db: PhoenixDatabase,
  actor: SignedSessionPayload
): PhoenixDatabase {
  const safeAccounts = db.accounts
    .filter((a) => actor.role === "admin" || a.id === actor.accountId || a.isDemo)
    .map(({ passwordHash: _h, password: _p, ...safe }) => {
      void _h;
      void _p;
      return safe;
    });

  let visibleStudents: StudentProfile[] = [];
  if (actor.role === "recruiter") {
    visibleStudents = getEligibleRecruiterCandidates(db.students).map((s) =>
      stripPrivateStudentFields(s, false)
    );
  } else {
    visibleStudents = db.students
      .filter((s) => canAccessStudentRecord(actor, s, db))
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

  const visibleNotifications = db.notifications.filter(
    (n) =>
      (n.recipientRole === actor.role || n.recipientRole === "all") &&
      (!n.recipientProfileId || n.recipientProfileId === actor.linkedProfileId)
  );

  const visibleApplications =
    actor.role === "recruiter" || actor.role === "admin"
      ? db.applications.filter((a) => visibleStudentIds.has(a.candidateId))
      : actor.role === "student"
        ? db.applications.filter((a) => a.candidateId === actor.linkedProfileId)
        : [];

  const visibleInterviews =
    actor.role === "recruiter" || actor.role === "admin"
      ? db.interviews.filter((i) => visibleStudentIds.has(i.candidateId))
      : actor.role === "student"
        ? db.interviews.filter((i) => i.candidateId === actor.linkedProfileId)
        : [];

  const visibleParents =
    actor.role === "parent"
      ? db.parents.filter((p) => p.id === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.parents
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
        ? db.mentorshipRequests
        : [];

  const visibleCareerPrep =
    actor.role === "student"
      ? db.careerPrep.filter((c) => c.studentId === actor.linkedProfileId)
      : actor.role === "admin"
        ? db.careerPrep
        : [];

  return {
    version: db.version,
    revision: db.revision,
    updatedAt: db.updatedAt,
    seededAt: db.seededAt,
    accounts: safeAccounts,
    students: visibleStudents,
    teachers: db.teachers,
    parents: visibleParents,
    counsellors: db.counsellors,
    projects: db.projects,
    studentProjects: visibleStudentProjects,
    certificates: visibleCertificates,
    careers: db.careers,
    specializations: db.specializations,
    companies: db.companies,
    mentors: db.mentors,
    mentorshipRequests: visibleMentorshipRequests,
    jobs: db.jobs,
    applications: visibleApplications,
    interviews: visibleInterviews,
    guidanceMeetings: visibleGuidanceMeetings,
    careerPrep: visibleCareerPrep,
    notifications: visibleNotifications,
    consentRecords:
      actor.role === "admin"
        ? db.consentRecords ?? []
        : actor.role === "student"
          ? (db.consentRecords ?? []).filter((c) => c.studentId === actor.linkedProfileId)
          : [],
    auditLogs: actor.role === "admin" ? db.auditLogs ?? [] : [],
    passwordResets:
      actor.role === "admin"
        ? (db.passwordResets ?? []).map(({ tokenHash: _omit, ...safe }) => {
            void _omit;
            return safe;
          })
        : [],
    parentTeacherMessages:
      actor.role === "admin"
        ? db.parentTeacherMessages ?? []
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
