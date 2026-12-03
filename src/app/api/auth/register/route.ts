import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword, SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth";
import { readServerDb, sanitizeDatabaseForClient, writeServerDb } from "@/lib/serverDb";
import {
  AcademicStageId,
  DemoAccount,
  DomainName,
  StudentProfile,
  UserRole,
} from "@/types/phoenix";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  name: z.string().min(2, "Full name is required"),
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  role: z.enum(["student", "teacher", "parent", "counsellor", "admin", "recruiter"]),
  institution: z.string().min(2).optional(),
  location: z.string().optional(),
  // Student fields
  classOrYear: z.string().optional(),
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
  // Parent fields
  childEmail: z.string().optional(),
  relation: z.string().optional(),
  // Recruiter fields
  companyName: z.string().optional(),
  industry: z.string().optional(),
});

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "PX";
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
    const raw = await req.json();
    const parsed = registerSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid registration details" },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const emailNorm = input.email.trim().toLowerCase();
    const db = await readServerDb();

    if (db.accounts.some((a) => a.email.toLowerCase() === emailNorm)) {
      return NextResponse.json(
        { ok: false, error: "An account with this email already exists. Please sign in instead." },
        { status: 409 }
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
      const age = input.age ?? (stage.startsWith("stage_1") ? 12 : stage.startsWith("stage_2") ? 15 : stage.startsWith("stage_3") ? 17 : 21);
      const isAdultStage =
        stage === "stage_4_graduation" ||
        stage === "stage_5_career_prep" ||
        stage === "stage_6_employment";
      const isAdultEligible = isAdultStage && age >= 18;
      const classOrYear = input.classOrYear?.trim() || defaultClassForStage(stage);
      const interestDomain = (input.primaryInterest || "Technology") as DomainName;
      linkedProfileId = `stu-${idSuffix}`;
      title = `${classOrYear} Learner`;

      const newStudent: StudentProfile = {
        id: linkedProfileId,
        name: input.name.trim(),
        email: emailNorm,
        classOrYear,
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
          { name: "Critical Thinking", category: "Analytical", level: 65, verifiedCount: 0, lastUpdated: now.slice(0, 10) },
          { name: "Technical Documentation", category: "Communication", level: 60, verifiedCount: 0, lastUpdated: now.slice(0, 10) },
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
      linkedProfileId = `par-${idSuffix}`;
      const matchedChild = input.childEmail
        ? db.students.find((s) => s.email.toLowerCase() === input.childEmail!.trim().toLowerCase())
        : undefined;
      const childStudent = matchedChild ?? db.students[0];
      title = `Parent of ${childStudent.name}`;
      nextDb.parents = [
        {
          id: linkedProfileId,
          name: input.name.trim(),
          email: emailNorm,
          relation: input.relation?.trim() || "Parent",
          childStudentId: childStudent.id,
        },
        ...db.parents,
      ];
    } else if (input.role === "counsellor") {
      linkedProfileId = `cou-${idSuffix}`;
      title = `Career & Academic Counsellor`;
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
            tagline: `Hiring verified graduates on Project Phoenix.`,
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
        message: `Your real-time ${newAccount.role} account is active and synced across sessions.`,
        category: "career",
        createdAt: now,
        read: false,
        actionHref: `/${newAccount.role}`,
      },
      ...db.notifications,
    ];

    const saved = await writeServerDb(nextDb);

    const sessionPayload = {
      accountId: newAccount.id,
      role: newAccount.role,
      email: newAccount.email,
      name: newAccount.name,
      linkedProfileId: newAccount.linkedProfileId,
      isDemo: false,
    };

    const token = signSessionToken(sessionPayload);
    const res = NextResponse.json({
      ok: true,
      session: { ...sessionPayload, loggedInAt: now },
      db: sanitizeDatabaseForClient(saved),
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
  } catch {
    return NextResponse.json(
      { ok: false, error: "Registration failed. Please check your details." },
      { status: 500 }
    );
  }
}
