import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createSeedDatabase } from "@/data/seedDatabase";
import {
  AuthConfigurationError,
  getAuthSecret,
  hashPasswordResetToken,
  signSessionToken,
  validatePasswordStrength,
  verifySessionToken,
} from "@/lib/auth";
import { issuePasswordResetForAccount } from "@/lib/passwordReset";
import { canAccessJobDiscovery } from "@/lib/studentHelpers";
import {
  appendAuditLog,
  canAccessStudentRecord,
  isSessionRevoked,
  scopeDatabaseForActor,
} from "@/lib/authorization";
import {
  checkLoginRateLimit,
  clearFailedLogins,
  recordFailedLogin,
  resetAllRateLimitsForTests,
} from "@/lib/rateLimit";
import {
  aiProviderOutputSchema,
  runAIEvaluationServer,
} from "@/services/aiEvaluationService";

describe("Phase 3 — Secret Enforcement, Password Strength, Rate Limiting & Revocation", () => {
  const origEnv = process.env.NODE_ENV;
  const origSecret = process.env.PHOENIX_AUTH_SECRET;

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = origEnv;
    if (origSecret === undefined) {
      delete process.env.PHOENIX_AUTH_SECRET;
    } else {
      process.env.PHOENIX_AUTH_SECRET = origSecret;
    }
    resetAllRateLimitsForTests();
  });

  it("throws AuthConfigurationError in production if PHOENIX_AUTH_SECRET is missing or short", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.PHOENIX_AUTH_SECRET;
    expect(() => getAuthSecret()).toThrow(AuthConfigurationError);

    process.env.PHOENIX_AUTH_SECRET = "too-short";
    expect(() => getAuthSecret()).toThrow(AuthConfigurationError);

    process.env.PHOENIX_AUTH_SECRET = "a-very-strong-32-plus-char-production-secret-key";
    expect(getAuthSecret()).toBe("a-very-strong-32-plus-char-production-secret-key");
  });

  it("enforces strong password policy", () => {
    expect(validatePasswordStrength("weak").valid).toBe(false);
    expect(validatePasswordStrength("alllowercase1").valid).toBe(false);
    expect(validatePasswordStrength("NoDigitsHere").valid).toBe(false);
    expect(validatePasswordStrength("Phoenix2026").valid).toBe(true);
  });

  it("rate-limits brute force logins after 5 failed attempts and resets on success", () => {
    const key = "127.0.0.1:user@phoenix.edu";
    for (let i = 0; i < 5; i++) {
      expect(checkLoginRateLimit(key).allowed).toBe(true);
      recordFailedLogin(key);
    }
    const blocked = checkLoginRateLimit(key);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    clearFailedLogins(key);
    expect(checkLoginRateLimit(key).allowed).toBe(true);
  });

  it("detects revoked session jti after logout", () => {
    const token = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });
    const decoded = verifySessionToken(token)!;
    expect(decoded.jti).toBeTruthy();

    let db = createSeedDatabase();
    expect(isSessionRevoked(db, decoded.jti)).toBe(false);

    db = {
      ...db,
      revokedSessions: [
        {
          jti: decoded.jti,
          userId: decoded.accountId,
          revokedAt: new Date().toISOString(),
          expiresAt: new Date(decoded.exp * 1000).toISOString(),
        },
      ],
    };
    expect(isSessionRevoked(db, decoded.jti)).toBe(true);
  });
});

describe("Phase 5 & 6 — RBAC Scoping, Child Safety & Audit Logging", () => {
  it("prevents students from viewing other students or private counsellor notes", () => {
    const db = createSeedDatabase();
    const scoped = scopeDatabaseForActor(db, {
      jti: "j1",
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      iat: 1,
      exp: 9999999999,
    });

    expect(scoped.students).toHaveLength(1);
    expect(scoped.students[0].id).toBe("stu-aarav");
    expect(scoped.students[0].privateCounsellorNotes).toBeUndefined();
    expect(scoped.auditLogs).toHaveLength(0);
  });

  it("restricts parents strictly to their linked child without counsellor notes", () => {
    const db = createSeedDatabase();
    const aarav = db.students.find((s) => s.id === "stu-aarav")!;
    const kabir = db.students.find((s) => s.id === "stu-kabir-8")!;
    const parentActor = {
      jti: "j2",
      accountId: "acc-parent",
      role: "parent" as const,
      email: "parent@phoenix.demo",
      name: "Rajesh Sharma",
      linkedProfileId: "par-rajesh",
      iat: 1,
      exp: 9999999999,
    };

    expect(canAccessStudentRecord(parentActor, aarav, db)).toBe(true);
    expect(canAccessStudentRecord(parentActor, kabir, db)).toBe(false);

    const scoped = scopeDatabaseForActor(db, parentActor);
    expect(scoped.students).toHaveLength(1);
    expect(scoped.students[0].id).toBe("stu-aarav");
    expect(scoped.students[0].privateCounsellorNotes).toBeUndefined();
  });

  it("restricts recruiters strictly to consented adult graduates and hides minors & opted-out adults", () => {
    const db = createSeedDatabase();
    const recruiterActor = {
      jti: "j3",
      accountId: "acc-recruiter",
      role: "recruiter" as const,
      email: "recruiter@phoenix.demo",
      name: "Neha Kapoor",
      linkedProfileId: "rec-neha",
      iat: 1,
      exp: 9999999999,
    };

    const scoped = scopeDatabaseForActor(db, recruiterActor);
    expect(scoped.students.every((s) => s.isAdultEligibleForRecruitment && s.consentToRecruiterDiscovery)).toBe(
      true
    );
    expect(scoped.students.some((s) => s.id === "stu-aarav")).toBe(false);
    expect(scoped.students.some((s) => s.id === "grad-mehak-private")).toBe(false);
  });

  it("records immutable audit logs visible only to administrators", () => {
    let db = createSeedDatabase();
    db = appendAuditLog(db, {
      actorUserId: "acc-admin",
      actorRole: "admin",
      action: "TEST_AUDIT_EVENT",
      targetType: "system",
      targetId: "check",
    });

    const adminScoped = scopeDatabaseForActor(db, {
      jti: "j4",
      accountId: "acc-admin",
      role: "admin",
      email: "admin@phoenix.demo",
      name: "Admin",
      linkedProfileId: "adm-vikram",
      iat: 1,
      exp: 9999999999,
    });
    expect(adminScoped.auditLogs?.length).toBe(1);
  });
});

describe("Phase 7 — Provider-Independent AI Evaluation & Graceful Fallback", () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.AI_API_KEY;
  });

  it("validates AI JSON schema strictly and rejects malformed AI payloads", () => {
    const invalid = aiProviderOutputSchema.safeParse({
      criterionScores: { creativity: 150 }, // invalid > 100 & missing keys
      strengths: [],
    });
    expect(invalid.success).toBe(false);
  });

  it("falls back cleanly to deterministic_fallback with versioning and provisional status when no AI key is set", async () => {
    const db = createSeedDatabase();
    const project = db.projects.find((p) => p.id === "proj-smart-water")!;
    const progress = db.studentProjects.find((sp) => sp.id === "sp-aarav-water")!;

    const report = await runAIEvaluationServer(project, progress, db.projects);
    expect(report.engineMode).toBe("deterministic_fallback");
    expect(report.isProvisional).toBe(true);
    expect(report.evaluationVersion).toBeGreaterThanOrEqual(1);
    expect(report.history?.length).toBeGreaterThanOrEqual(1);
    expect(report.rationale).toBeTruthy();
  });
});

describe("Password Reset Security & Token Redaction", () => {
  it("stores only SHA-256 tokenHash (never raw token) and invalidates previous open resets", () => {
    const db = createSeedDatabase();
    const targetAcc = db.accounts.find((a) => a.id === "acc-student")!;
    const first = issuePasswordResetForAccount(db, targetAcc, "email");
    expect(first.rawToken.length).toBeGreaterThanOrEqual(64);
    expect(first.record.tokenHash).toBe(hashPasswordResetToken(first.rawToken));
    expect(first.record.tokenHash).not.toBe(first.rawToken);

    const second = issuePasswordResetForAccount(first.nextDb, targetAcc, "admin_assisted");
    expect(second.nextDb.passwordResets).toHaveLength(2);
    expect(second.nextDb.passwordResets?.[0].usedAt).toBeUndefined();
    expect(second.nextDb.passwordResets?.[1].usedAt).toBeTruthy();
  });

  it("strips tokenHash for admins and hides passwordResets completely from non-admin roles", () => {
    const db = createSeedDatabase();
    const targetAcc = db.accounts.find((a) => a.id === "acc-student")!;
    const issued = issuePasswordResetForAccount(db, targetAcc, "admin_assisted");

    const adminScoped = scopeDatabaseForActor(issued.nextDb, {
      jti: "j-adm",
      accountId: "acc-admin",
      role: "admin",
      email: "admin@phoenix.demo",
      name: "Admin",
      linkedProfileId: "adm-vikram",
      iat: 1,
      exp: 9999999999,
    });
    expect(adminScoped.passwordResets).toHaveLength(1);
    expect(adminScoped.passwordResets?.[0].tokenHash).toBeUndefined();
    expect(adminScoped.passwordResets?.[0].email).toBe(targetAcc.email);

    const studentScoped = scopeDatabaseForActor(issued.nextDb, {
      jti: "j-stu",
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav",
      linkedProfileId: "stu-aarav",
      iat: 1,
      exp: 9999999999,
    });
    expect(studentScoped.passwordResets).toEqual([]);
  });
});

describe("Grade-Gated Job Discovery Eligibility", () => {
  it("hides Job Discovery below Class 12 and enables it from Class 12 onwards", () => {
    expect(canAccessJobDiscovery({ stageId: "stage_1_6_8", classOrYear: "Class 6" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_1_6_8", classOrYear: "Class 8" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_2_9_10", classOrYear: "Class 10" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_3_11_12", classOrYear: "Class 11" })).toBe(false);

    expect(canAccessJobDiscovery({ stageId: "stage_3_11_12", classOrYear: "Class 12" })).toBe(true);
    expect(canAccessJobDiscovery({ stageId: "stage_3_11_12", classOrYear: "Grade XII" })).toBe(true);
    expect(canAccessJobDiscovery({ stageId: "stage_4_graduation", classOrYear: "B.Tech Year 4" })).toBe(true);
    expect(canAccessJobDiscovery({ stageId: "stage_5_career_prep", classOrYear: "Final Year" })).toBe(true);
    expect(canAccessJobDiscovery({ stageId: "stage_6_employment", classOrYear: "Graduate" })).toBe(true);
  });
});

describe("Parent-Teacher Messaging Isolation", () => {
  it("scopes parentTeacherMessages strictly to linked parent/teacher and hides them from unrelated roles", () => {
    const db = {
      ...createSeedDatabase(),
      parentTeacherMessages: [
        {
          id: "ptm-1",
          studentId: "stu-aarav",
          studentName: "Aarav Sharma",
          parentId: "par-rajesh",
          parentName: "Rajesh Sharma",
          teacherId: "tea-meera",
          teacherName: "Meera Nair",
          senderRole: "parent" as const,
          subject: "Water system milestone",
          message: "When is the prototype review?",
          createdAt: new Date().toISOString(),
          readByTeacher: false,
          readByParent: true,
        },
        {
          id: "ptm-2",
          studentId: "stu-kabir-8",
          studentName: "Kabir Verma",
          parentId: "par-other",
          parentName: "Other Parent",
          teacherId: "tea-other",
          teacherName: "Other Teacher",
          senderRole: "parent" as const,
          subject: "Other child query",
          message: "Private message",
          createdAt: new Date().toISOString(),
          readByTeacher: false,
          readByParent: true,
        },
      ],
    };

    const parentScoped = scopeDatabaseForActor(db, {
      jti: "j-par",
      accountId: "acc-parent",
      role: "parent",
      email: "parent@phoenix.demo",
      name: "Rajesh Sharma",
      linkedProfileId: "par-rajesh",
      iat: 1,
      exp: 9999999999,
    });
    expect(parentScoped.parentTeacherMessages).toHaveLength(1);
    expect(parentScoped.parentTeacherMessages?.[0].id).toBe("ptm-1");

    const teacherScoped = scopeDatabaseForActor(db, {
      jti: "j-tea",
      accountId: "acc-teacher",
      role: "teacher",
      email: "teacher@phoenix.demo",
      name: "Meera Nair",
      linkedProfileId: "tea-meera",
      iat: 1,
      exp: 9999999999,
    });
    expect(teacherScoped.parentTeacherMessages?.some((m) => m.id === "ptm-1")).toBe(true);
    expect(teacherScoped.parentTeacherMessages?.some((m) => m.id === "ptm-2")).toBe(false);

    const studentScoped = scopeDatabaseForActor(db, {
      jti: "j-stu",
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav",
      linkedProfileId: "stu-aarav",
      iat: 1,
      exp: 9999999999,
    });
    expect(studentScoped.parentTeacherMessages).toEqual([]);
  });
});

describe("Clean-Slate New Account Isolation", () => {
  it("isolates newly registered non-demo accounts from demo students, teachers, jobs, and notifications", () => {
    const base = createSeedDatabase();
    const newStudentId = "stu-1799000000000-new1";
    const newAdminId = "adm-1799000000001-new2";
    const newRecruiterId = "rec-1799000000002-new3";

    const db = {
      ...base,
      accounts: [
        {
          id: "acc-new-student",
          email: "new.student@school.edu",
          isDemo: false,
          isActive: true,
          role: "student" as const,
          name: "New Student",
          title: "Class 10 Learner",
          avatarInitials: "NS",
          linkedProfileId: newStudentId,
          institution: "Fresh Academy",
        },
        {
          id: "acc-new-admin",
          email: "new.admin@fresh.edu",
          isDemo: false,
          isActive: true,
          role: "admin" as const,
          name: "New Admin",
          title: "Institution Administrator",
          avatarInitials: "NA",
          linkedProfileId: newAdminId,
          institution: "Fresh Academy",
        },
        {
          id: "acc-new-recruiter",
          email: "hr@newco.io",
          isDemo: false,
          isActive: true,
          role: "recruiter" as const,
          name: "New Recruiter",
          title: "Talent Lead · NewCo",
          avatarInitials: "NR",
          linkedProfileId: newRecruiterId,
          institution: "NewCo",
        },
        ...base.accounts,
      ],
      students: [
        {
          id: newStudentId,
          name: "New Student",
          email: "new.student@school.edu",
          classOrYear: "Class 10",
          stageId: "stage_2_9_10" as const,
          age: 15,
          isAdultEligibleForRecruitment: false,
          consentToRecruiterDiscovery: false,
          institution: "Fresh Academy",
          bio: "",
          location: "India",
          teacherIds: [],
          interests: [],
          skills: [],
          completedProjectsCount: 0,
          overallProgress: 0,
          streakDays: 0,
          badges: [],
          timeline: [],
        },
        ...base.students,
      ],
    };

    const studentScoped = scopeDatabaseForActor(db, {
      jti: "j-new-stu",
      accountId: "acc-new-student",
      role: "student",
      email: "new.student@school.edu",
      name: "New Student",
      linkedProfileId: newStudentId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    });
    expect(studentScoped.students).toHaveLength(1);
    expect(studentScoped.students[0].overallProgress).toBe(0);
    expect(studentScoped.teachers).toEqual([]);
    expect(studentScoped.counsellors).toEqual([]);
    expect(studentScoped.studentProjects).toEqual([]);
    expect(studentScoped.notifications).toEqual([]);

    const adminScoped = scopeDatabaseForActor(db, {
      jti: "j-new-adm",
      accountId: "acc-new-admin",
      role: "admin",
      email: "new.admin@fresh.edu",
      name: "New Admin",
      linkedProfileId: newAdminId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    });
    expect(adminScoped.students.some((s) => s.id === "stu-aarav")).toBe(false);
    expect(adminScoped.teachers).toEqual([]);
    expect(adminScoped.jobs).toEqual([]);
    expect(adminScoped.applications).toEqual([]);

    const recruiterScoped = scopeDatabaseForActor(db, {
      jti: "j-new-rec",
      accountId: "acc-new-recruiter",
      role: "recruiter",
      email: "hr@newco.io",
      name: "New Recruiter",
      linkedProfileId: newRecruiterId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    });
    expect(recruiterScoped.students).toEqual([]);
    expect(recruiterScoped.jobs).toEqual([]);
    expect(recruiterScoped.applications).toEqual([]);
    expect(recruiterScoped.interviews).toEqual([]);
  });
});
