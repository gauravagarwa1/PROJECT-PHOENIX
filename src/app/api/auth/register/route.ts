import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthConfigurationError,
  hashPassword,
  SESSION_COOKIE_NAME,
  signSessionToken,
  validatePasswordStrength,
} from "@/lib/auth";
import { appendAuditLog, scopeDatabaseForActor } from "@/lib/authorization";
import { hashGuardianInviteCode } from "@/lib/guardianInvite";
import { generateEmailVerificationToken, sendEmailVerificationEmail, EMAIL_VERIFICATION_TTL_MS } from "@/lib/emailVerification";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  readServerDb,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";
import {
  AcademicStageId,
  DemoAccount,
  DomainName,
  StudentProfile,
  UserRole,
} from "@/types/phoenix";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  name: z.string().trim().min(2, "Full name is required"),
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum(["student", "teacher", "parent", "counsellor", "admin", "recruiter"]),
  institution: z.string().min(2).optional(),
  location: z.string().optional(),
  adminInviteCode: z.string().optional(),
  rollNumber: z.string().trim().max(40).optional(),
  classOrYear: z.string().optional(),
  section: z.string().trim().max(24).optional(),
  stageId: z
    .enum([
      "stage_1_6_8",
      "stage_2_9_10",
      "stage_3_11_12",
      "stage_4_graduation",
      "stage_5_career_prep",
      "stage_6_employment",
    ])
    .optional(),
  age: z.coerce.number().min(10).max(80).optional(),
  primaryInterest: z.string().optional(),
  childEmail: z.string().optional(),
  guardianInviteCode: z.string().trim().optional(),
  relation: z.string().optional(),
  companyName: z.string().optional(),
  industry: z.string().optional(),
});

function getInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "PX"
  );
}

function defaultClassForStage(stage: AcademicStageId): string {
  switch (stage) {
    case "stage_1_6_8":
      return "Class 7";
    case "stage_2_9_10":
      return "Class 10";
    case "stage_3_11_12":
      return "Class 12";
    case "stage_4_graduation":
      return "Graduation Year 2";
    case "stage_5_career_prep":
      return "Final Year Career Prep";
    case "stage_6_employment":
      return "Graduate Candidate";
  }
}

export async function POST(req: NextRequest) {
  try {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Malformed JSON request body." },
        { status: 400 }
      );
    }
    const parsed = registerSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid registration details" },
        { status: 400 }
      );
    }

    const input = parsed.data;

    // Public self-service registration must never grant institution or employer privileges.
    // Teacher, counsellor, administrator, and recruiter accounts require a separately
    // verified invitation/approval workflow; a client-supplied role is not proof of authority.
    if (!["student", "parent"].includes(input.role)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "This role requires an approved institution or organisation invitation. Please contact your Project Phoenix administrator.",
          code: "ROLE_INVITATION_REQUIRED",
        },
        { status: 403 }
      );
    }

    const strength = validatePasswordStrength(input.password);
    if (!strength.valid) {
      return NextResponse.json({ ok: false, error: strength.message }, { status: 400 });
    }

    const emailNorm = input.email.trim().toLowerCase();
    const db = await readServerDb();

    if (db.accounts.some((a) => a.email.toLowerCase() === emailNorm)) {
      return NextResponse.json(
        { ok: false, error: "An account with this email already exists. Please sign in instead." },
        { status: 409 }
      );
    }

    // Protect administrator registration: require invite code always in production,
    // and enforce matching whenever PHOENIX_ADMIN_INVITE_CODE is configured.
    if (input.role === "admin") {
      const configuredCode = process.env.PHOENIX_ADMIN_INVITE_CODE?.trim() ?? "";
      if (process.env.NODE_ENV === "production" && !configuredCode) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Self-registration for institution administrators is disabled unless PHOENIX_ADMIN_INVITE_CODE is configured.",
          },
          { status: 403 }
        );
      }
      if (configuredCode) {
        const providedBuf = Buffer.from(input.adminInviteCode?.trim() ?? "");
        const expectedBuf = Buffer.from(configuredCode);
        const matches =
          providedBuf.length === expectedBuf.length &&
          crypto.timingSafeEqual(providedBuf, expectedBuf);
        if (!matches) {
          return NextResponse.json(
            { ok: false, error: "Valid administrator invite code is required." },
            { status: 403 }
          );
        }
      }
    }

    const emailProviderConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    if (process.env.NODE_ENV === "production" && !emailProviderConfigured) {
      return NextResponse.json(
        { ok: false, error: "Email verification is not configured. Please try again later." },
        { status: 503 }
      );
    }

    const now = new Date().toISOString();
    const idSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const accountId = `acc-${idSuffix}`;
    let institution = input.institution?.trim() || "Phoenix International School";
    const location = input.location?.trim() || "India";
    let linkedProfileId = `prof-${idSuffix}`;
    let title = "Member";

    const nextDb = { ...db };

    if (input.role === "student") {
      const stage: AcademicStageId = input.stageId ?? "stage_2_9_10";
      const age =
        input.age ??
        (stage.startsWith("stage_1")
          ? 12
          : stage.startsWith("stage_2")
            ? 15
            : stage.startsWith("stage_3")
              ? 17
              : 21);
      const isAdultStage =
        stage === "stage_4_graduation" ||
        stage === "stage_5_career_prep" ||
        stage === "stage_6_employment";
      const isAdultEligible = isAdultStage && age >= 18;
      const classOrYear = input.classOrYear?.trim() || defaultClassForStage(stage);
      const rollNumber = input.rollNumber?.trim() || undefined;
      const section = input.section?.trim() || undefined;
      const interestDomain = (input.primaryInterest || "Technology") as DomainName;
      linkedProfileId = `stu-${idSuffix}`;
      title = `${classOrYear} Learner`;

      const newStudent: StudentProfile = {
        id: linkedProfileId,
        name: input.name.trim(),
        email: emailNorm,
        ...(rollNumber ? { rollNumber } : {}),
        classOrYear,
        ...(section ? { section } : {}),
        stageId: stage,
        age,
        isAdultEligibleForRecruitment: isAdultEligible,
        consentToRecruiterDiscovery: false,
        institution,
        bio: "",
        location,
        teacherIds: [],
        interests: [],
        skills: [],
        completedProjectsCount: 0,
        overallProgress: 0,
        streakDays: 0,
        badges: [],
        timeline: [],
        needsGuidance: false,
      };
      void interestDomain;
      nextDb.students = [newStudent, ...db.students];
    } else if (input.role === "teacher") {
      linkedProfileId = `tea-${idSuffix}`;
      title = `Faculty Mentor · ${institution}`;
      nextDb.teachers = [
        {
          id: linkedProfileId,
          name: input.name.trim(),
          email: emailNorm,
          department: "Interdisciplinary Projects",
          classesHandled: [],
          institution,
          bio: "",
        },
        ...db.teachers,
      ];
    } else if (input.role === "parent") {
      // Require BOTH child's registered student email AND a valid single-use Guardian Invite Code
      const childEmail = input.childEmail?.trim().toLowerCase();
      const rawInviteCode = input.guardianInviteCode?.trim();
      if (!childEmail || !rawInviteCode) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Please enter both your child's registered student email and a valid guardian invitation code.",
          },
          { status: 400 }
        );
      }
      const matchedChild = db.students.find(
        (s) => s.email.toLowerCase() === childEmail
      );
      if (!matchedChild) {
        return NextResponse.json(
          {
            ok: false,
            error: `No registered student found for '${childEmail}'. Verify the student email first.`,
          },
          { status: 404 }
        );
      }

      const expectedHash = hashGuardianInviteCode(rawInviteCode);
      const nowMs = Date.now();
      const validInvite = (db.guardianInvites ?? []).find(
        (inv) =>
          inv.studentId === matchedChild.id &&
          inv.codeHash === expectedHash &&
          !inv.usedAt &&
          new Date(inv.expiresAt).getTime() > nowMs
      );
      if (!validInvite) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Invalid, expired, or already used guardian invitation code for this student.",
          },
          { status: 403 }
        );
      }

      linkedProfileId = `par-${idSuffix}`;
      title = `Parent of ${matchedChild.name}`;
      institution = matchedChild.institution;

      nextDb.guardianInvites = (db.guardianInvites ?? []).map((inv) =>
        inv.id === validInvite.id
          ? { ...inv, usedAt: now, usedByParentId: linkedProfileId }
          : inv
      );
      nextDb.students = db.students.map((st) =>
        st.id === matchedChild.id ? { ...st, parentId: linkedProfileId } : st
      );
      nextDb.parents = [
        {
          id: linkedProfileId,
          name: input.name.trim(),
          email: emailNorm,
          relation: input.relation?.trim() || "Parent",
          childStudentId: matchedChild.id,
        },
        ...db.parents,
      ];
    } else if (input.role === "counsellor") {
      linkedProfileId = `cou-${idSuffix}`;
      title = "Career & Academic Counsellor";
      nextDb.counsellors = [
        {
          id: linkedProfileId,
          name: input.name.trim(),
          email: emailNorm,
          specialization: "Evidence-Based Stream & Career Guidance",
          institution,
        },
        ...db.counsellors,
      ];
    } else if (input.role === "admin") {
      linkedProfileId = `adm-${idSuffix}`;
      title = `Institution Administrator · ${institution}`;
    } else if (input.role === "recruiter") {
      linkedProfileId = `rec-${idSuffix}`;
      const compName = input.companyName?.trim() || institution;
      institution = compName;
      title = `Talent Lead · ${compName}`;
      if (!db.companies.some((c) => c.name.toLowerCase() === compName.toLowerCase())) {
        nextDb.companies = [
          {
            id: `comp-${idSuffix}`,
            name: compName,
            industry: input.industry?.trim() || "Technology & Services",
            location,
            tagline: "Hiring verified graduates on Project Phoenix.",
            description: `${compName} discovers consenting graduation candidates through verified project evidence.`,
            verifiedPartner: true,
          },
          ...db.companies,
        ];
      }
    }

    const { rawToken: verificationToken, tokenHash: verificationTokenHash } =
      generateEmailVerificationToken();
    const verificationRecord = {
      id: `emv-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      accountId,
      email: emailNorm,
      tokenHash: verificationTokenHash,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS).toISOString(),
      createdAt: now,
    };

    const newAccount: DemoAccount = {
      id: accountId,
      email: emailNorm,
      passwordHash: hashPassword(input.password),
      isDemo: false,
      isActive: false,
      emailVerified: false,
      role: input.role as UserRole,
      name: input.name.trim(),
      title,
      avatarInitials: getInitials(input.name),
      linkedProfileId,
      institution,
      createdAt: now,
      sessionGeneration: 0,
    };

    nextDb.accounts = [newAccount, ...db.accounts];
    nextDb.emailVerifications = [
      verificationRecord,
      ...(db.emailVerifications ?? []).filter((entry) => entry.accountId !== accountId),
    ].slice(0, 500);

    const auditedDb = appendAuditLog(nextDb, {
      actorUserId: accountId,
      actorRole: newAccount.role,
      action: "ACCOUNT_REGISTERED",
      targetType: "account",
      targetId: accountId,
      metadata: { linkedProfileId, role: newAccount.role },
    });

    const saved = await writeServerDb(auditedDb, {
      expectedRevision: db.revision,
      strictAudit: true,
    });

    const verificationUrl = `${(process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin).replace(/\\/+$/, "")}/verify-email?token=${verificationToken}`;
    if (emailProviderConfigured) {
      const delivery = await sendEmailVerificationEmail(emailNorm, newAccount.name, verificationUrl);
      if (!delivery.sent) {
        return NextResponse.json(
          { ok: false, error: "Your account was created but the verification email could not be sent. Please request a new verification email." },
          { status: 502 }
        );
      }
    }

    return NextResponse.json({
      ok: true,
      verificationRequired: true,
      message: "Account created. Check your email to verify your address before signing in.",
      ...(!emailProviderConfigured && process.env.NODE_ENV !== "production"
        ? { developmentVerificationUrl: verificationUrl }
        : {}),
    }, { status: 201 });
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Concurrent account registration conflict. Please retry.",
          code: "REVISION_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (
      err instanceof AuthConfigurationError ||
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Registration failed. Please check your details." },
      { status: 500 }
    );
  }
}
