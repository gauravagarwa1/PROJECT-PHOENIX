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
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  readServerDb,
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

    // Protect administrator registration if invite code is configured in production
    if (
      input.role === "admin" &&
      process.env.PHOENIX_ADMIN_INVITE_CODE &&
      input.adminInviteCode !== process.env.PHOENIX_ADMIN_INVITE_CODE
    ) {
      return NextResponse.json(
        { ok: false, error: "Valid administrator invite code is required." },
        { status: 403 }
      );
    }

    const now = new Date().toISOString();
    const idSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const accountId = `acc-${idSuffix}`;
    const institution = input.institution?.trim() || "Phoenix International School";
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
        bio: `Joined Project Phoenix (${classOrYear}) to explore ${interestDomain} through hands-on projects.`,
        location,
        teacherIds: [db.teachers[0]?.id ?? "tea-meera"],
        counsellorId: db.counsellors[0]?.id ?? "cou-kavita",
        interests: [
          { domain: interestDomain, score: 80, projectsCompleted: 0, trend: "emerging" },
          { domain: "Science", score: 68, projectsCompleted: 0, trend: "steady" },
          { domain: "Design", score: 64, projectsCompleted: 0, trend: "steady" },
        ],
        skills: [
          {
            name: "Critical Thinking",
            category: "Analytical",
            level: 65,
            verifiedCount: 0,
            lastUpdated: now.slice(0, 10),
          },
          {
            name: "Technical Documentation",
            category: "Communication",
            level: 60,
            verifiedCount: 0,
            lastUpdated: now.slice(0, 10),
          },
        ],
        completedProjectsCount: 0,
        overallProgress: 12,
        streakDays: 1,
        badges: ["Phoenix Member"],
        timeline: [
          {
            id: `tl-${idSuffix}`,
            date: now.slice(0, 10),
            stageId: stage,
            title: "Joined Project Phoenix Ecosystem",
            description: `Created real-time learner profile in ${classOrYear} at ${institution}.`,
            type: "assessment",
          },
        ],
        needsGuidance: false,
      };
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
          classesHandled: ["Class 8-A", "Class 10-A"],
          institution,
          bio: "Educator guiding project-based learning and verifying student skills.",
        },
        ...db.teachers,
      ];
    } else if (input.role === "parent") {
      // Security fix: NEVER silently fall back to an unrelated child (such as db.students[0])!
      const childEmail = input.childEmail?.trim().toLowerCase();
      if (!childEmail) {
        return NextResponse.json(
          {
            ok: false,
            error: "Please enter your child's registered student email to link your parent account securely.",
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
            error: `No registered student found for '${childEmail}'. Register the student account first or verify the email.`,
          },
          { status: 404 }
        );
      }

      linkedProfileId = `par-${idSuffix}`;
      title = `Parent of ${matchedChild.name}`;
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

    const newAccount: DemoAccount = {
      id: accountId,
      email: emailNorm,
      passwordHash: hashPassword(input.password),
      isDemo: false,
      isActive: true,
      role: input.role as UserRole,
      name: input.name.trim(),
      title,
      avatarInitials: getInitials(input.name),
      linkedProfileId,
      institution,
      createdAt: now,
    };

    nextDb.accounts = [newAccount, ...db.accounts];
    nextDb.notifications = [
      {
        id: `notif-${idSuffix}`,
        recipientRole: newAccount.role,
        recipientProfileId: linkedProfileId,
        title: `Welcome to Project Phoenix, ${newAccount.name}!`,
        message: `Your ${newAccount.role} account is active and verified.`,
        category: "career",
        createdAt: now,
        read: false,
        actionHref: `/${newAccount.role}`,
      },
      ...db.notifications,
    ];

    const auditedDb = appendAuditLog(nextDb, {
      actorUserId: accountId,
      actorRole: newAccount.role,
      action: "ACCOUNT_REGISTERED",
      targetType: "account",
      targetId: accountId,
      metadata: { linkedProfileId, role: newAccount.role },
    });

    const saved = await writeServerDb(auditedDb);

    const sessionBase = {
      accountId: newAccount.id,
      role: newAccount.role,
      email: newAccount.email,
      name: newAccount.name,
      linkedProfileId: newAccount.linkedProfileId,
      isDemo: false,
    };

    const token = signSessionToken(sessionBase);
    const actorPayload = {
      ...sessionBase,
      jti: "reg",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 604800,
    };

    const res = NextResponse.json({
      ok: true,
      session: { ...sessionBase, loggedInAt: now },
      db: scopeDatabaseForActor(saved, actorPayload),
    });
    const isHttps =
      req.nextUrl.protocol === "https:" ||
      req.headers.get("x-forwarded-proto") === "https";
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (err) {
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
