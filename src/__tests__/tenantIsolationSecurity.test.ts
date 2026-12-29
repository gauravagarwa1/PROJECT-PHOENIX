import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth";
import {
  canAccessStudentRecord,
  canRecruiterAccessJob,
  isSameCompany,
  isSameTenantInstitution,
  scopeDatabaseForActor,
} from "@/lib/authorization";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import { resetAllRateLimitsForTests } from "@/lib/rateLimit";
import {
  clearServerDbCacheForTests,
  readServerDb,
  resetServerDb,
  writeServerDb,
} from "@/lib/serverDb";
import { GET as phoenixGet, POST as phoenixPost } from "@/app/api/phoenix/route";
import { POST as guardianInvitePost } from "@/app/api/auth/guardian-invite/route";
import { POST as adminResetLinkPost } from "@/app/api/auth/admin-reset-link/route";
import { GET as candidatesGet } from "@/app/api/candidates/route";
import { POST as evaluatePost } from "@/app/api/evaluate/route";
import { GET as eventsGet } from "@/app/api/events/route";
import {
  CounsellorProfile,
  DemoAccount,
  IndustryCompany,
  JobPosting,
  ParentProfile,
  ParentTeacherMessage,
  StudentProfile,
  TeacherProfile,
} from "@/types/phoenix";

function makeReq(
  url: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
  }
): NextRequest {
  const headers = new Headers();
  if (options?.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options?.token) {
    headers.set("Cookie", `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  return new NextRequest(url, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Multi-Tenant & Cross-Institution Isolation Security Suite", () => {
  const envBackup = { ...process.env };

  beforeEach(async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";
    process.env.PHOENIX_AUTH_SECRET = "tenant-isolation-secret-at-least-32-chars";
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    await resetServerDb();
  });

  afterEach(() => {
    process.env = { ...envBackup };
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    vi.restoreAllMocks();
  });

  it("enforces immutable institutionId and companyId even when display names collide identically", async () => {
    const base = await readServerDb();

    // Two distinct tenants sharing the identical display name "Delhi Public School"
    const instAId = "inst-dps-north";
    const instBId = "inst-dps-south";
    const sharedSchoolName = "Delhi Public School";

    const adminAccA: DemoAccount = {
      id: "acc-dps-a-admin",
      email: "admin@dps-north.edu",
      isDemo: false,
      isActive: true,
      role: "admin",
      name: "Admin North",
      title: "Principal · Delhi Public School",
      avatarInitials: "AN",
      linkedProfileId: "adm-dps-a",
      institution: sharedSchoolName,
      institutionId: instAId,
    };
    const adminAccB: DemoAccount = {
      id: "acc-dps-b-admin",
      email: "admin@dps-south.edu",
      isDemo: false,
      isActive: true,
      role: "admin",
      name: "Admin South",
      title: "Principal · Delhi Public School",
      avatarInitials: "AS",
      linkedProfileId: "adm-dps-b",
      institution: sharedSchoolName,
      institutionId: instBId,
    };
    const stuBAcc: DemoAccount = {
      id: "acc-dps-b-stu",
      email: "stu.south@dps-south.edu",
      isDemo: false,
      isActive: true,
      role: "student",
      name: "Riya South",
      title: "Student · Delhi Public School",
      avatarInitials: "RS",
      linkedProfileId: "stu-dps-b",
      institution: sharedSchoolName,
      institutionId: instBId,
    };

    const stuA: StudentProfile = {
      ...base.students[0],
      id: "stu-dps-a",
      name: "Aryan North",
      email: "aryan.north@dps-north.edu",
      institution: sharedSchoolName,
      institutionId: instAId,
      isDemo: false,
      teacherIds: [],
      counsellorId: undefined,
      parentId: undefined,
    };
    const stuB: StudentProfile = {
      ...base.students[0],
      id: "stu-dps-b",
      name: "Riya South",
      email: "stu.south@dps-south.edu",
      institution: sharedSchoolName,
      institutionId: instBId,
      isDemo: false,
      teacherIds: [],
      counsellorId: undefined,
      parentId: undefined,
    };

    const db = await writeServerDb({
      ...base,
      accounts: [adminAccA, adminAccB, stuBAcc, ...base.accounts],
      students: [stuA, stuB, ...base.students],
    });

    expect(isSameTenantInstitution(adminAccA, stuA)).toBe(true);
    expect(isSameTenantInstitution(adminAccA, stuB)).toBe(false);
    expect(isSameCompany({ companyId: "comp-1", companyName: "Apex" }, { companyId: "comp-2", companyName: "Apex" })).toBe(false);

    const adminAActor = {
      jti: "jti-dps-a",
      accountId: adminAccA.id,
      role: "admin" as const,
      email: adminAccA.email,
      name: adminAccA.name,
      linkedProfileId: adminAccA.linkedProfileId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    };

    expect(canAccessStudentRecord(adminAActor, stuA, db)).toBe(true);
    expect(canAccessStudentRecord(adminAActor, stuB, db)).toBe(false);

    const scoped = scopeDatabaseForActor(db, adminAActor);
    expect(scoped.students.map((s) => s.id)).toEqual(["stu-dps-a"]);
    expect(scoped.accounts.map((a) => a.id)).toEqual(["acc-dps-a-admin"]);

    // Cross-tenant admin-reset-link and guardian-invite must both return 403 even with identical institution names
    const adminAToken = signSessionToken({
      accountId: adminAccA.id,
      role: "admin",
      email: adminAccA.email,
      name: adminAccA.name,
      linkedProfileId: adminAccA.linkedProfileId,
      isDemo: false,
    });

    const resetRes = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: adminAToken,
        body: { accountId: stuBAcc.id },
      })
    );
    expect(resetRes.status).toBe(403);

    const inviteRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: adminAToken,
        body: { studentId: stuB.id },
      })
    );
    expect(inviteRes.status).toBe(403);
  });

  it("blocks recruiter title-substring company leakage and unassigned recruiter wildcard enumeration", async () => {
    const base = await readServerDb();
    const techCo: IndustryCompany = {
      id: "comp-tech",
      name: "Tech",
      industry: "Software",
      location: "Guwahati",
      tagline: "Core Tech",
      description: "Internal Tech Co",
      verifiedPartner: true,
    };
    const rivalTechCorp: IndustryCompany = {
      id: "comp-techcorp-rival",
      name: "TechCorp",
      industry: "Software",
      location: "Bengaluru",
      tagline: "Rival Co",
      description: "Rival TechCorp",
      verifiedPartner: true,
    };

    const recAccTechCorp: DemoAccount = {
      id: "acc-rec-techcorp",
      email: "talent@techcorp.io",
      isDemo: false,
      isActive: true,
      role: "recruiter",
      name: "Talent Lead",
      title: "Talent Lead at TechCorp",
      avatarInitials: "TL",
      linkedProfileId: "rec-techcorp",
      institution: "TechCorp",
      companyId: "comp-techcorp-rival",
    };

    const recUnassigned: DemoAccount = {
      id: "acc-rec-empty",
      email: "empty@nowhere.io",
      isDemo: false,
      isActive: true,
      role: "recruiter",
      name: "Unassigned Rec",
      title: "Recruiter",
      avatarInitials: "UR",
      linkedProfileId: "rec-empty",
      institution: "",
    };

    const techJob: JobPosting = {
      id: "job-tech-1",
      companyId: "comp-tech",
      companyName: "Tech",
      recruiterProfileId: "rec-other-tech",
      createdByAccountId: "acc-other-tech",
      title: "Backend Intern",
      location: "Guwahati",
      workMode: "Remote",
      employmentType: "Full-time",
      salaryBand: "6 LPA",
      description: "Role",
      requiredSkills: [{ name: "SQL", minLevel: 60 }],
      eligibleDegrees: ["B.Tech"],
      status: "open",
      createdAt: "2026-12-10T00:00:00Z",
    };

    const db = await writeServerDb({
      ...base,
      companies: [techCo, rivalTechCorp, ...base.companies],
      accounts: [recAccTechCorp, recUnassigned, ...base.accounts],
      jobs: [techJob, ...base.jobs],
    });

    const techCorpActor = {
      jti: "j-tc",
      accountId: recAccTechCorp.id,
      role: "recruiter" as const,
      email: recAccTechCorp.email,
      name: recAccTechCorp.name,
      linkedProfileId: recAccTechCorp.linkedProfileId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    };
    const emptyActor = {
      jti: "j-empty",
      accountId: recUnassigned.id,
      role: "recruiter" as const,
      email: recUnassigned.email,
      name: recUnassigned.name,
      linkedProfileId: recUnassigned.linkedProfileId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    };

    // Previously `"talent lead at techcorp".includes("tech")` leaked `comp-tech`!
    const scopedTechCorp = scopeDatabaseForActor(db, techCorpActor);
    expect(scopedTechCorp.companies.map((c) => c.id)).toEqual(["comp-techcorp-rival"]);
    expect(canRecruiterAccessJob(techCorpActor, techJob, db)).toBe(false);

    // Previously empty institution matched `!actorInstitution` wildcard and returned ALL companies!
    const scopedEmpty = scopeDatabaseForActor(db, emptyActor);
    expect(scopedEmpty.companies).toEqual([]);
  });

  it("blocks cross-tenant admin IDORs on student state, applications, interviews, messaging, and self-institution changes", async () => {
    const base = await readServerDb();

    const adminAccA: DemoAccount = {
      id: "acc-inst-a-adm",
      email: "admin@inst-a.edu",
      isDemo: false,
      isActive: true,
      role: "admin",
      name: "Admin A",
      title: "Admin · Alpha University",
      avatarInitials: "AA",
      linkedProfileId: "adm-inst-a",
      institution: "Alpha University",
      institutionId: "inst-alpha",
    };

    const recAccB: DemoAccount = {
      id: "acc-comp-b-rec",
      email: "hr@beta-hire.com",
      isDemo: false,
      isActive: true,
      role: "recruiter",
      name: "Recruiter B",
      title: "Recruiter · Beta Hire",
      avatarInitials: "RB",
      linkedProfileId: "rec-comp-b",
      institution: "Beta Hire",
      companyId: "comp-beta",
    };

    const stuInstA: StudentProfile = {
      ...base.students.find((s) => s.id === "grad-rohan")!,
      id: "stu-inst-a-1",
      name: "Nikhil Alpha",
      email: "nikhil@inst-a.edu",
      institution: "Alpha University",
      institutionId: "inst-alpha",
      isDemo: false,
      teacherIds: ["tea-inst-a"],
      parentId: "par-inst-a",
      dobVerified: true,
      dateOfBirth: "2001-01-01",
      isAdultEligibleForRecruitment: true,
      consentToRecruiterDiscovery: true,
    };

    const stuInstB: StudentProfile = {
      ...base.students.find((s) => s.id === "grad-rohan")!,
      id: "stu-inst-b-1",
      name: "Kiran Beta",
      email: "kiran@inst-b.edu",
      institution: "Beta Institute",
      institutionId: "inst-beta",
      isDemo: false,
      teacherIds: ["tea-inst-b"],
      parentId: "par-inst-b",
      dobVerified: true,
      dateOfBirth: "2001-02-02",
      isAdultEligibleForRecruitment: true,
      consentToRecruiterDiscovery: true,
    };

    const stuBAcc: DemoAccount = {
      id: "acc-stu-inst-b",
      email: "kiran@inst-b.edu",
      isDemo: false,
      isActive: true,
      role: "student",
      name: "Kiran Beta",
      title: "Graduate",
      avatarInitials: "KB",
      linkedProfileId: stuInstB.id,
      institution: "Beta Institute",
      institutionId: "inst-beta",
    };

    const parAccA: DemoAccount = {
      id: "acc-par-a",
      email: "parent.a@family.in",
      isDemo: false,
      isActive: true,
      role: "parent",
      name: "Parent A",
      title: "Parent",
      avatarInitials: "PA",
      linkedProfileId: "par-inst-a",
    };
    const parProfileA: ParentProfile = {
      id: "par-inst-a",
      name: "Parent A",
      email: "parent.a@family.in",
      relation: "Parent",
      childStudentId: stuInstA.id,
    };
    const teacherA: TeacherProfile = {
      id: "tea-inst-a",
      name: "Teacher Alpha",
      email: "t.a@inst-a.edu",
      department: "CS",
      classesHandled: ["Class 12"],
      institution: "Alpha University",
      institutionId: "inst-alpha",
      bio: "Faculty",
    };
    const teacherAUnassigned: TeacherProfile = {
      id: "tea-inst-a-other",
      name: "Teacher Alpha Two",
      email: "t2.a@inst-a.edu",
      department: "Math",
      classesHandled: ["Class 11"],
      institution: "Alpha University",
      institutionId: "inst-alpha",
      bio: "Faculty",
    };
    const teacherB: TeacherProfile = {
      id: "tea-inst-b",
      name: "Teacher Beta",
      email: "t.b@inst-b.edu",
      department: "Physics",
      classesHandled: ["Class 12"],
      institution: "Beta Institute",
      institutionId: "inst-beta",
      bio: "Faculty",
    };
    const counsellorB: CounsellorProfile = {
      id: "cou-inst-b",
      name: "Counsellor Beta",
      email: "c.b@inst-b.edu",
      specialization: "Careers",
      institution: "Beta Institute",
      institutionId: "inst-beta",
    };

    const jobB: JobPosting = {
      id: "job-beta-1",
      companyId: "comp-beta",
      companyName: "Beta Hire",
      recruiterProfileId: recAccB.linkedProfileId,
      createdByAccountId: recAccB.id,
      title: "Beta Data Role",
      location: "Remote",
      workMode: "Remote",
      employmentType: "Full-time",
      salaryBand: "8 LPA",
      description: "Data role",
      requiredSkills: [{ name: "Python", minLevel: 60 }],
      eligibleDegrees: ["B.Tech"],
      status: "open",
      createdAt: "2026-12-10T00:00:00Z",
    };

    const pausedJobB: JobPosting = {
      ...jobB,
      id: "job-beta-paused",
      status: "paused",
    };

    const msgB: ParentTeacherMessage = {
      id: "ptm-inst-b-1",
      studentId: stuInstB.id,
      studentName: stuInstB.name,
      parentId: "par-inst-b",
      parentName: "Parent B",
      teacherId: teacherB.id,
      teacherName: teacherB.name,
      senderRole: "parent",
      subject: "Beta Internal",
      message: "Confidential",
      createdAt: "2026-12-11T00:00:00Z",
      readByTeacher: false,
      readByParent: true,
    };

    await writeServerDb({
      ...base,
      accounts: [adminAccA, recAccB, stuBAcc, parAccA, ...base.accounts],
      students: [stuInstA, stuInstB, ...base.students],
      teachers: [teacherA, teacherAUnassigned, teacherB, ...base.teachers],
      parents: [parProfileA, ...base.parents],
      counsellors: [counsellorB, ...base.counsellors],
      jobs: [jobB, pausedJobB, ...base.jobs],
      parentTeacherMessages: [msgB],
    });

    const adminAToken = signSessionToken({
      accountId: adminAccA.id,
      role: "admin",
      email: adminAccA.email,
      name: adminAccA.name,
      linkedProfileId: adminAccA.linkedProfileId,
      isDemo: false,
    });
    const stuBToken = signSessionToken({
      accountId: stuBAcc.id,
      role: "student",
      email: stuBAcc.email,
      name: stuBAcc.name,
      linkedProfileId: stuBAcc.linkedProfileId,
      isDemo: false,
    });
    const parAToken = signSessionToken({
      accountId: parAccA.id,
      role: "parent",
      email: parAccA.email,
      name: parAccA.name,
      linkedProfileId: parAccA.linkedProfileId,
      isDemo: false,
    });

    // VULN-01: Admin A blocked from mutating Inst B student state
    for (const actionBody of [
      { action: "toggle_bookmark", studentId: stuInstB.id, projectId: "proj-smart-water" },
      { action: "start_project", studentId: stuInstB.id, projectId: "proj-smart-water" },
      { action: "toggle_milestone", studentId: stuInstB.id, projectId: "proj-smart-water", milestoneId: "m1" },
      {
        action: "save_or_submit",
        studentId: stuInstB.id,
        projectId: "proj-smart-water",
        mode: "draft",
        payload: { title: "X", summary: "Summary text", approach: "Approach", deliverableUrl: "", artifactNotes: "", reflection: "" },
      },
      { action: "request_mentorship", studentId: stuInstB.id, mentorId: base.mentors[0].id, topic: "AI Mentorship", message: "Cross tenant" },
      { action: "update_career_prep", studentId: stuInstB.id, patch: { completedMockInterviews: 2 } },
    ]) {
      const res = await phoenixPost(
        makeReq("http://localhost/api/phoenix", {
          method: "POST",
          token: adminAToken,
          body: actionBody,
        })
      );
      expect(res.status).toBe(403);
    }

    // VULN-02: Student B cannot reassign their own institution via update_student_profile
    const selfSwitchRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuBToken,
        body: {
          action: "update_student_profile",
          studentId: stuInstB.id,
          patch: { institution: "Alpha University" },
        },
      })
    );
    expect(selfSwitchRes.status).toBe(403);

    // VULN-03: Admin A cannot touch Company B jobs/applications/interviews; Student B cannot apply to demo jobs or paused jobs
    const crossJobAppRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: adminAToken,
        body: {
          action: "update_application",
          jobId: jobB.id,
          candidateId: stuInstA.id,
          matchScore: 75,
          status: "shortlisted",
          coverNote: "Hijacked",
        },
      })
    );
    expect(crossJobAppRes.status).toBe(403);

    const crossSchedRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: adminAToken,
        body: {
          action: "schedule_interview",
          applicationId: "app-x",
          jobId: jobB.id,
          candidateId: stuInstB.id,
          companyName: jobB.companyName,
          jobTitle: jobB.title,
          scheduledFor: "2026-12-30T10:00:00Z",
          mode: "Video Panel",
          interviewer: "Spoof",
        },
      })
    );
    expect(crossSchedRes.status).toBe(403);

    const demoJobApplyRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuBToken,
        body: {
          action: "update_application",
          jobId: "job-novapay-da",
          candidateId: stuInstB.id,
          matchScore: 75,
          status: "applied",
          coverNote: "Demo job bypass attempt",
        },
      })
    );
    expect(demoJobApplyRes.status).toBe(403);

    const pausedJobApplyRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuBToken,
        body: {
          action: "update_application",
          jobId: pausedJobB.id,
          candidateId: stuInstB.id,
          matchScore: 75,
          status: "applied",
          coverNote: "Closed job bypass attempt",
        },
      })
    );
    expect(pausedJobApplyRes.status).toBe(409);

    // VULN-04: Parent A / Admin A cannot message Inst B teachers or unassigned teachers, nor mark Inst B messages read
    const crossSchoolMsgRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: parAToken,
        body: {
          action: "send_parent_teacher_message",
          studentId: stuInstA.id,
          teacherId: teacherB.id,
          subject: "Cross-tenant ping",
          message: "Should fail 403",
        },
      })
    );
    expect(crossSchoolMsgRes.status).toBe(403);

    const unassignedTeacherMsgRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: parAToken,
        body: {
          action: "send_parent_teacher_message",
          studentId: stuInstA.id,
          teacherId: teacherAUnassigned.id,
          subject: "Unassigned teacher",
          message: "Should fail 403",
        },
      })
    );
    expect(unassignedTeacherMsgRes.status).toBe(403);

    const crossReadMsgRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: adminAToken,
        body: {
          action: "mark_parent_teacher_message_read",
          messageId: msgB.id,
        },
      })
    );
    expect(crossReadMsgRes.status).toBe(403);

    // Custom project created by Inst A admin is scoped to Inst A and hidden from Inst B student
    const customProjRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: adminAToken,
        body: {
          action: "create_custom_project",
          project: {
            title: "Alpha Internal Capstone",
            shortDescription: "Alpha only",
            description: "Detailed custom project description for Alpha University.",
            stageId: "stage_4_graduation",
            academicLevel: "Graduation",
            domain: "Technology",
            difficulty: "Advanced",
            estimatedHours: 20,
            realWorldProblem: "Solve campus routing problem.",
            learningObjectives: ["Build API"],
            skills: ["TypeScript"],
            instructions: ["Step 1"],
            milestones: [{ id: "m1", title: "Design", description: "Architecture" }],
            submissionRequirements: ["Repo URL"],
            rubric: [
              { key: "creativity", label: "Creativity", weight: 20, description: "Novelty" },
              { key: "problemSolving", label: "Problem Solving", weight: 20, description: "Logic" },
              { key: "practicalImplementation", label: "Implementation", weight: 20, description: "Code" },
              { key: "researchQuality", label: "Research", weight: 15, description: "Depth" },
              { key: "communication", label: "Communication", weight: 15, description: "Clarity" },
              { key: "subjectKnowledge", label: "Subject Knowledge", weight: 10, description: "Core" },
            ],
            defaultDeadlineDays: 14,
          },
        },
      })
    );
    expect(customProjRes.status).toBe(200);
    const updatedDb = await readServerDb();
    const stuBScoped = scopeDatabaseForActor(updatedDb, {
      jti: "j-stb",
      accountId: stuBAcc.id,
      role: "student",
      email: stuBAcc.email,
      name: stuBAcc.name,
      linkedProfileId: stuBAcc.linkedProfileId,
      isDemo: false,
      iat: 1,
      exp: 9999999999,
    });
    expect(stuBScoped.projects.some((p) => p.title === "Alpha Internal Capstone")).toBe(false);
    expect(stuBScoped.projects.some((p) => p.id === "proj-smart-water")).toBe(true);

    // Recruiter /api/candidates excludes school-age minors and non-consented/demo candidates cleanly
    const recBToken = signSessionToken({
      accountId: recAccB.id,
      role: "recruiter",
      email: recAccB.email,
      name: recAccB.name,
      linkedProfileId: recAccB.linkedProfileId,
      isDemo: false,
    });
    const candRes = await candidatesGet(
      makeReq("http://localhost/api/candidates", { token: recBToken })
    );
    expect(candRes.status).toBe(200);
    const candJson = await candRes.json();
    expect(candJson.candidates.some((c: { id: string }) => c.id === stuInstB.id)).toBe(true);
    expect(candJson.candidates.some((c: { id: string }) => c.id === "stu-aarav")).toBe(false);
    expect(candJson.candidates.some((c: { id: string }) => c.id === "grad-rohan")).toBe(false);

    // Non-demo Inst A admin calling GET /api/candidates sees strictly Inst A eligible graduates
    const adminCandRes = await candidatesGet(
      makeReq("http://localhost/api/candidates", { token: adminAToken })
    );
    expect(adminCandRes.status).toBe(200);
    const adminCandJson = await adminCandRes.json();
    expect(adminCandJson.candidates.some((c: { id: string }) => c.id === stuInstA.id)).toBe(true);
    expect(adminCandJson.candidates.some((c: { id: string }) => c.id === stuInstB.id)).toBe(false);
    expect(adminCandJson.candidates.some((c: { id: string }) => c.id === "grad-rohan")).toBe(false);
  });

  it("blocks unverified non-demo accounts across protected APIs even with valid signed tokens while preserving demo account access", async () => {
    const base = await readServerDb();

    const unverifiedAdmin: DemoAccount = {
      id: "acc-unverified-adm",
      email: "pending.admin@phoenixschool.org",
      isDemo: false,
      isActive: true,
      emailVerified: false,
      role: "admin",
      name: "Pending Admin",
      title: "Admin · North Academy",
      avatarInitials: "PA",
      linkedProfileId: "adm-unverified",
      institution: "North Academy",
      institutionId: "inst-north",
      sessionGeneration: 0,
    };

    const unverifiedStudentAcc: DemoAccount = {
      id: "acc-unverified-stu",
      email: "pending.stu@north.edu",
      isDemo: false,
      isActive: true,
      emailVerified: false,
      role: "student",
      name: "Pending Student",
      title: "Class 10 Learner",
      avatarInitials: "PS",
      linkedProfileId: "stu-unverified-1",
      institution: "North Academy",
      institutionId: "inst-north",
      sessionGeneration: 0,
    };

    const unverifiedStudentProfile: StudentProfile = {
      ...base.students[0],
      id: "stu-unverified-1",
      name: "Pending Student",
      email: "pending.stu@north.edu",
      institution: "North Academy",
      institutionId: "inst-north",
      isDemo: false,
      teacherIds: [],
      counsellorId: undefined,
      parentId: undefined,
    };

    await writeServerDb({
      ...base,
      accounts: [unverifiedAdmin, unverifiedStudentAcc, ...base.accounts],
      students: [unverifiedStudentProfile, ...base.students],
    });

    const signedUnverifiedAdminToken = signSessionToken({
      accountId: unverifiedAdmin.id,
      role: "admin",
      email: unverifiedAdmin.email,
      name: unverifiedAdmin.name,
      linkedProfileId: unverifiedAdmin.linkedProfileId,
      isDemo: false,
      gen: 0,
    });
    const signedUnverifiedStuToken = signSessionToken({
      accountId: unverifiedStudentAcc.id,
      role: "student",
      email: unverifiedStudentAcc.email,
      name: unverifiedStudentAcc.name,
      linkedProfileId: unverifiedStudentAcc.linkedProfileId,
      isDemo: false,
      gen: 0,
    });

    // Valid signed session tokens for unverified non-demo accounts MUST be rejected with 403 across all protected APIs
    expect(
      (await phoenixGet(makeReq("http://localhost/api/phoenix", { token: signedUnverifiedStuToken }))).status
    ).toBe(403);
    expect(
      (
        await phoenixPost(
          makeReq("http://localhost/api/phoenix", {
            method: "POST",
            token: signedUnverifiedStuToken,
            body: { action: "toggle_bookmark", studentId: unverifiedStudentProfile.id, projectId: "proj-smart-water" },
          })
        )
      ).status
    ).toBe(403);
    expect(
      (await candidatesGet(makeReq("http://localhost/api/candidates", { token: signedUnverifiedAdminToken }))).status
    ).toBe(403);
    expect(
      (
        await evaluatePost(
          makeReq("http://localhost/api/evaluate", {
            method: "POST",
            token: signedUnverifiedStuToken,
            body: { projectId: "proj-smart-water", progress: {} },
          })
        )
      ).status
    ).toBe(403);
    expect(
      (await eventsGet(makeReq("http://localhost/api/events", { token: signedUnverifiedStuToken }))).status
    ).toBe(403);
    expect(
      (
        await guardianInvitePost(
          makeReq("http://localhost/api/auth/guardian-invite", {
            method: "POST",
            token: signedUnverifiedStuToken,
            body: {},
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await adminResetLinkPost(
          makeReq("http://localhost/api/auth/admin-reset-link", {
            method: "POST",
            token: signedUnverifiedAdminToken,
            body: { accountId: unverifiedStudentAcc.id },
          })
        )
      ).status
    ).toBe(403);

    // Once emailVerified becomes true, authorized operations succeed cleanly
    const curDb = await readServerDb();
    await writeServerDb({
      ...curDb,
      accounts: curDb.accounts.map((a) =>
        a.id === unverifiedStudentAcc.id || a.id === unverifiedAdmin.id
          ? { ...a, emailVerified: true }
          : a
      ),
    });
    expect(
      (await phoenixGet(makeReq("http://localhost/api/phoenix", { token: signedUnverifiedStuToken }))).status
    ).toBe(200);
    expect(
      (
        await guardianInvitePost(
          makeReq("http://localhost/api/auth/guardian-invite", {
            method: "POST",
            token: signedUnverifiedStuToken,
            body: {},
          })
        )
      ).status
    ).toBe(200);

    // Seeded demo accounts retain intentional access without emailVerified blocking showcase workflows
    const demoStuToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      isDemo: true,
      gen: 0,
    });
    expect(
      (await phoenixGet(makeReq("http://localhost/api/phoenix", { token: demoStuToken }))).status
    ).toBe(200);
  });

  it("blocks demo-to-customer and customer-to-demo IDORs even when sharing the default institution display name", async () => {
    const base = await readServerDb();

    // Real non-demo admin who registered using default display name "Phoenix International School"
    const custAdminSameName: DemoAccount = {
      id: "acc-cust-phx-name",
      email: "admin@real-phoenix-customer.org",
      isDemo: false,
      isActive: true,
      emailVerified: true,
      role: "admin",
      name: "Real Customer Admin",
      title: "Admin · Phoenix International School",
      avatarInitials: "RC",
      linkedProfileId: "adm-cust-phx",
      institution: "Phoenix International School",
      sessionGeneration: 0,
    };
    const custStuAccount: DemoAccount = {
      id: "acc-cust-stu-phx",
      email: "stu@real-phoenix-customer.org",
      isDemo: false,
      isActive: true,
      emailVerified: true,
      role: "student",
      name: "Real Customer Student",
      title: "Class 10 Learner",
      avatarInitials: "RS",
      linkedProfileId: "stu-cust-phx",
      institution: "Phoenix International School",
      sessionGeneration: 0,
    };

    await writeServerDb({
      ...base,
      accounts: [custAdminSameName, custStuAccount, ...base.accounts],
      students: [
        {
          ...base.students[0],
          id: "stu-cust-phx",
          name: "Real Customer Student",
          email: "stu@real-phoenix-customer.org",
          institution: "Phoenix International School",
          isDemo: false,
          teacherIds: [],
          parentId: undefined,
          counsellorId: undefined,
        },
        ...base.students,
      ],
    });

    const custAdminToken = signSessionToken({
      accountId: custAdminSameName.id,
      role: "admin",
      email: custAdminSameName.email,
      name: custAdminSameName.name,
      linkedProfileId: custAdminSameName.linkedProfileId,
      isDemo: false,
      gen: 0,
    });
    const demoAdminToken = signSessionToken({
      accountId: "acc-admin",
      role: "admin",
      email: "admin@phoenix.demo",
      name: "Vikram Malhotra",
      linkedProfileId: "adm-vikram",
      isDemo: true,
      gen: 0,
    });

    // Customer admin at "Phoenix International School" CANNOT mutate demo stu-aarav or invite guardians for stu-aarav
    const mutateDemoRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: custAdminToken,
        body: { action: "toggle_bookmark", studentId: "stu-aarav", projectId: "proj-smart-water" },
      })
    );
    expect(mutateDemoRes.status).toBe(403);

    const inviteDemoRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: custAdminToken,
        body: { studentId: "stu-aarav" },
      })
    );
    expect(inviteDemoRes.status).toBe(403);

    // Demo admin CANNOT invite guardians for a customer student or trigger admin-reset-link on a customer account
    const demoInviteCustRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: demoAdminToken,
        body: { studentId: "stu-cust-phx" },
      })
    );
    expect(demoInviteCustRes.status).toBe(403);

    const demoResetCustRes = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: demoAdminToken,
        body: { accountId: custStuAccount.id },
      })
    );
    expect(demoResetCustRes.status).toBe(403);
  });
});
