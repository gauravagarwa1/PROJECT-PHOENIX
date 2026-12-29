import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSafeHttpUrl } from "@/lib/auth";
import {
  appendAuditLog,
  canAccessNotification,
  canAccessStudentRecord,
  canRecruiterAccessJob,
  isAdultStudentEligible,
  isDiscoverableCandidate,
  isSameCompany,
  isSameTenantInstitution,
  isSeedDemoJobId,
  requireAuthenticatedActor,
  requireRole,
  resolveRecruiterCompanyName,
  scopeDatabaseForActor,
} from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  resetDemoRecordsPreservingCustomerData,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";
import { runAIEvaluationServer } from "@/services/aiEvaluationService";
import { PhoenixRepository } from "@/services/phoenixRepository";
import { computeCandidateJobMatch } from "@/services/recommendationService";
import {
  AcademicStageId,
  DomainName,
  PhoenixDatabase,
  ProjectDefinition,
  StudentProfile,
} from "@/types/phoenix";

export const dynamic = "force-dynamic";

const criterionScoresSchema = z.object({
  creativity: z.number().min(0).max(100),
  problemSolving: z.number().min(0).max(100),
  practicalImplementation: z.number().min(0).max(100),
  researchQuality: z.number().min(0).max(100),
  communication: z.number().min(0).max(100),
  subjectKnowledge: z.number().min(0).max(100),
});

const stageIdEnum = z.enum([
  "stage_1_6_8",
  "stage_2_9_10",
  "stage_3_11_12",
  "stage_4_graduation",
  "stage_5_career_prep",
  "stage_6_employment",
]);

const customProjectSchema = z.object({
  title: z.string().min(3),
  shortDescription: z.string().min(3),
  description: z.string().min(3),
  stageId: stageIdEnum,
  academicLevel: z.string().min(2),
  stream: z.enum(["Science", "Commerce", "Humanities", "Vocational", "Undecided"]).optional(),
  degreeTrack: z.string().optional(),
  domain: z.string().min(2),
  difficulty: z.enum(["Beginner", "Intermediate", "Advanced", "Industry"]),
  estimatedHours: z.number().min(1).max(500),
  realWorldProblem: z.string().min(3),
  learningObjectives: z.array(z.string()).min(1),
  skills: z.array(z.string()).min(1),
  instructions: z.array(z.string()).min(1),
  milestones: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
    })
  ),
  submissionRequirements: z.array(z.string()).min(1),
  rubric: z.array(
    z.object({
      key: z.enum([
        "creativity",
        "problemSolving",
        "practicalImplementation",
        "researchQuality",
        "communication",
        "subjectKnowledge",
      ]),
      label: z.string(),
      weight: z.number(),
      description: z.string(),
    })
  ),
  defaultDeadlineDays: z.number().min(1).max(365),
  isIndustryChallenge: z.boolean().optional(),
  companyName: z.string().optional(),
  featured: z.boolean().optional(),
});

const addStudentSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  rollNumber: z.string().trim().max(40).optional(),
  classOrYear: z.string().min(2),
  section: z.string().trim().max(24).optional(),
  stageId: stageIdEnum,
  age: z.number().int().min(10).max(100),
  isAdultEligibleForRecruitment: z.boolean(),
  consentToRecruiterDiscovery: z.boolean(),
  institution: z.string().min(2),
  stream: z.enum(["Science", "Commerce", "Humanities", "Vocational", "Undecided"]).optional(),
  degree: z.string().optional(),
  specialization: z.string().optional(),
  bio: z.string(),
  location: z.string(),
  parentId: z.string().optional(),
  teacherIds: z.array(z.string()),
  counsellorId: z.string().optional(),
  interests: z.array(
    z.object({
      domain: z.string(),
      score: z.number().min(0).max(100),
      projectsCompleted: z.number().min(0),
      trend: z.enum(["rising", "steady", "emerging"]),
    })
  ),
  skills: z.array(
    z.object({
      name: z.string(),
      category: z.enum(["Technical", "Analytical", "Communication", "Creative", "Business", "Domain"]),
      level: z.number().min(0).max(100),
      verifiedCount: z.number().min(0),
      lastUpdated: z.string(),
    })
  ),
  completedProjectsCount: z.number().min(0),
  overallProgress: z.number().min(0).max(100),
  streakDays: z.number().min(0),
  badges: z.array(z.string()),
  timeline: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      stageId: stageIdEnum,
      title: z.string(),
      description: z.string(),
      type: z.enum(["project", "skill", "assessment", "certificate", "counselling", "career"]),
    })
  ),
});

const operationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle_bookmark"),
    studentId: z.string(),
    projectId: z.string(),
  }),
  z.object({
    action: z.literal("start_project"),
    studentId: z.string(),
    projectId: z.string(),
  }),
  z.object({
    action: z.literal("toggle_milestone"),
    studentId: z.string(),
    projectId: z.string(),
    milestoneId: z.string(),
  }),
  z.object({
    action: z.literal("save_or_submit"),
    studentId: z.string(),
    projectId: z.string(),
    mode: z.enum(["draft", "submit"]),
    payload: z.object({
      title: z.string().min(1),
      summary: z.string(),
      approach: z.string(),
      deliverableUrl: z.string(),
      artifactNotes: z.string(),
      reflection: z.string(),
    }),
  }),
  z.object({
    action: z.literal("teacher_review"),
    studentProjectId: z.string(),
    decision: z.enum(["approved", "returned"]),
    finalScore: z.number().min(0).max(100),
    adjustedScores: criterionScoresSchema.optional(),
    feedback: z.string().min(3),
  }),
  z.object({
    action: z.literal("teacher_assign"),
    studentId: z.string(),
    projectId: z.string(),
    deadline: z.string().min(4),
    note: z.string().min(2),
  }),
  z.object({
    action: z.literal("update_student_profile"),
    studentId: z.string(),
    patch: z.object({
      name: z.string().trim().min(2).max(80).optional(),
      institution: z.string().trim().min(2).max(120).optional(),
      classOrYear: z.string().trim().min(2).max(40).optional(),
      rollNumber: z.string().trim().max(40).optional(),
      section: z.string().trim().max(24).optional(),
      stream: z
        .enum(["Science", "Commerce", "Humanities", "Vocational", "Undecided"])
        .optional(),
      degree: z.string().trim().max(80).optional(),
      specialization: z.string().trim().max(80).optional(),
      bio: z.string().trim().max(600).optional(),
      location: z.string().trim().max(120).optional(),
      resumeHeadline: z.string().trim().max(160).optional(),
      targetCareerId: z.string().trim().max(64).optional(),
      consentToRecruiterDiscovery: z.boolean().optional(),
      privateCounsellorNotes: z.string().optional(),
    }),
  }),
  z.object({
    action: z.literal("request_mentorship"),
    studentId: z.string(),
    mentorId: z.string(),
    topic: z.string().min(3),
    message: z.string().min(5),
  }),
  z.object({
    action: z.literal("update_career_prep"),
    studentId: z.string(),
    patch: z.object({
      completedAssessments: z.array(z.string()).optional(),
      completedMockInterviews: z.number().optional(),
      aptitudeScore: z.number().min(0).max(100).optional(),
      communicationScore: z.number().min(0).max(100).optional(),
      resumeUpdatedAt: z.string().optional(),
      resumeSummary: z.string().optional(),
      completedCourseIds: z.array(z.string()).optional(),
    }),
  }),
  z.object({
    action: z.literal("create_job"),
    job: z.object({
      companyId: z.string(),
      companyName: z.string(),
      title: z.string().min(3),
      location: z.string().min(2),
      workMode: z.enum(["Hybrid", "Remote", "On-site"]),
      employmentType: z.enum(["Full-time", "Graduate Trainee", "Internship-to-Hire"]),
      salaryBand: z.string().min(2),
      description: z.string().min(10),
      requiredSkills: z.array(z.object({ name: z.string(), minLevel: z.number() })),
      eligibleDegrees: z.array(z.string()),
    }),
  }),
  z.object({
    action: z.literal("toggle_job_status"),
    jobId: z.string(),
    status: z.enum(["open", "paused", "closed"]),
  }),
  z.object({
    action: z.literal("update_application"),
    jobId: z.string(),
    candidateId: z.string(),
    matchScore: z.number().min(0).max(100),
    status: z.enum([
      "applied",
      "under_review",
      "shortlisted",
      "interview_scheduled",
      "offer_extended",
      "declined",
    ]),
    coverNote: z.string(),
    recruiterNotes: z.string().optional(),
  }),
  z.object({
    action: z.literal("schedule_interview"),
    applicationId: z.string(),
    jobId: z.string(),
    candidateId: z.string(),
    companyName: z.string(),
    jobTitle: z.string(),
    scheduledFor: z.string(),
    mode: z.enum(["Video Panel", "Technical Assessment", "Portfolio Walkthrough"]),
    interviewer: z.string(),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal("update_interview"),
    interviewId: z.string(),
    status: z.enum(["scheduled", "completed", "rescheduled"]),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal("schedule_meeting"),
    studentId: z.string(),
    title: z.string().min(3),
    scheduledDate: z.string(),
    focusArea: z.string().min(3),
  }),
  z.object({
    action: z.literal("complete_meeting"),
    meetingId: z.string(),
    summaryNotes: z.string().min(3),
  }),
  z.object({
    action: z.literal("create_custom_project"),
    project: customProjectSchema,
  }),
  z.object({
    action: z.literal("add_student_record"),
    student: addStudentSchema,
  }),
  z.object({
    action: z.literal("send_parent_teacher_message"),
    studentId: z.string().trim().min(1),
    teacherId: z.string().trim().min(1),
    parentId: z.string().trim().optional(),
    subject: z.string().trim().min(2, "Subject must be at least 2 characters").max(120),
    message: z.string().trim().min(3, "Message must be at least 3 characters").max(1000),
  }),
  z.object({
    action: z.literal("mark_parent_teacher_message_read"),
    messageId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("mark_notif_read"),
    notifId: z.string(),
  }),
  z.object({
    action: z.literal("dismiss_notif"),
    notifId: z.string(),
  }),
  z.object({
    action: z.literal("mark_all_notifs_read"),
  }),
  z.object({
    action: z.literal("reset"),
  }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  return NextResponse.json({
    ok: true,
    revision: db.revision ?? 1,
    session: {
      accountId: actor.accountId,
      role: actor.role,
      email: actor.email,
      name: actor.name,
      linkedProfileId: actor.linkedProfileId,
      isDemo: Boolean(actor.isDemo),
      loggedInAt: new Date(actor.iat * 1000).toISOString(),
    },
    db: scopeDatabaseForActor(db, actor),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;

  try {
    const raw = await req.json();
    const parsed = operationSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error:
            parsed.error.issues[0]?.message ??
            "Unsupported or invalid database operation. Unrestricted snapshot writes are disabled.",
        },
        { status: 400 }
      );
    }

    const op = parsed.data;
    let nextDb: PhoenixDatabase = db;

    switch (op.action) {
      case "toggle_bookmark":
      case "start_project":
      case "toggle_milestone": {
        const roleErr = requireRole(actor, ["student", "admin"]);
        if (roleErr) return roleErr;
        if (actor.role === "student" && op.studentId !== actor.linkedProfileId) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify another student's project state." },
            { status: 403 }
          );
        }
        const targetStudent = db.students.find((s) => s.id === op.studentId);
        if (!targetStudent) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, targetStudent, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify student state outside your institution." },
            { status: 403 }
          );
        }
        if (op.action === "toggle_bookmark") {
          nextDb = PhoenixRepository.toggleBookmark(db, op.studentId, op.projectId);
        } else if (op.action === "start_project") {
          nextDb = PhoenixRepository.startProject(db, op.studentId, op.projectId);
        } else {
          nextDb = PhoenixRepository.toggleMilestone(
            db,
            op.studentId,
            op.projectId,
            op.milestoneId
          );
        }
        break;
      }

      case "save_or_submit": {
        const roleErr = requireRole(actor, ["student", "admin"]);
        if (roleErr) return roleErr;
        if (actor.role === "student" && op.studentId !== actor.linkedProfileId) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot submit work on behalf of another student." },
            { status: 403 }
          );
        }
        const submitStudent = db.students.find((s) => s.id === op.studentId);
        if (!submitStudent) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, submitStudent, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot submit work for a student outside your institution." },
            { status: 403 }
          );
        }
        const trimmedUrl = op.payload.deliverableUrl.trim();
        if (trimmedUrl && !isSafeHttpUrl(trimmedUrl)) {
          return NextResponse.json(
            {
              ok: false,
              error: "Deliverable URL must be a valid http:// or https:// link.",
            },
            { status: 400 }
          );
        }
        const project = db.projects.find((p) => p.id === op.projectId);
        if (!project) {
          return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
        }

        const res = PhoenixRepository.saveProjectDraftOrSubmit(db, {
          studentId: op.studentId,
          projectId: op.projectId,
          mode: op.mode,
          payload: { ...op.payload, deliverableUrl: trimmedUrl },
        });
        nextDb = res.db;

        if (op.mode === "submit") {
          const liveReport = await runAIEvaluationServer(
            project,
            res.updatedProgress,
            nextDb.projects
          );
          nextDb = {
            ...nextDb,
            studentProjects: nextDb.studentProjects.map((sp) =>
              sp.id === res.updatedProgress.id ? { ...sp, aiReport: liveReport } : sp
            ),
          };
          nextDb = appendAuditLog(nextDb, {
            actorUserId: actor.accountId,
            actorRole: actor.role,
            action: "PROJECT_SUBMITTED_AI_EVALUATED",
            targetType: "submission",
            targetId: res.updatedProgress.id,
            metadata: {
              projectId: op.projectId,
              engineMode: liveReport.engineMode,
              score: liveReport.overallScore,
            },
          });
        }
        break;
      }

      case "teacher_review": {
        const roleErr = requireRole(actor, ["teacher", "admin"]);
        if (roleErr) return roleErr;
        const targetSp = db.studentProjects.find((sp) => sp.id === op.studentProjectId);
        if (!targetSp) {
          return NextResponse.json({ ok: false, error: "Submission not found." }, { status: 404 });
        }
        const student = db.students.find((s) => s.id === targetSp.studentId);
        if (!student || !canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: not authorized to grade this student." },
            { status: 403 }
          );
        }

        const teacher = db.teachers.find((t) => t.id === actor.linkedProfileId);
        nextDb = PhoenixRepository.reviewSubmissionAsTeacher(db, {
          studentProjectId: op.studentProjectId,
          teacherId: actor.linkedProfileId,
          teacherName: teacher?.name ?? actor.name,
          decision: op.decision,
          finalScore: op.finalScore,
          adjustedScores: op.adjustedScores,
          feedback: op.feedback,
        });
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: op.decision === "approved" ? "TEACHER_APPROVED_SUBMISSION" : "TEACHER_RETURNED_SUBMISSION",
          targetType: "submission",
          targetId: op.studentProjectId,
          metadata: { studentId: student.id, finalScore: op.finalScore },
        });
        break;
      }

      case "teacher_assign": {
        const roleErr = requireRole(actor, ["teacher", "admin"]);
        if (roleErr) return roleErr;
        const student = db.students.find((s) => s.id === op.studentId);
        if (!student || !canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: not authorized to assign projects to this student." },
            { status: 403 }
          );
        }
        const project = db.projects.find((p) => p.id === op.projectId);
        if (!project) {
          return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
        }
        nextDb = PhoenixRepository.assignProjectToStudent(db, {
          studentId: op.studentId,
          projectId: op.projectId,
          teacherId: actor.linkedProfileId,
          deadline: op.deadline,
          note: op.note,
        });
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "PROJECT_ASSIGNED",
          targetType: "student",
          targetId: op.studentId,
          metadata: { projectId: op.projectId, deadline: op.deadline },
        });
        break;
      }

      case "update_student_profile": {
        const student = db.students.find((s) => s.id === op.studentId);
        if (!student) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (actor.role === "student" && student.id !== actor.linkedProfileId) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot edit another student's profile." },
            { status: 403 }
          );
        }
        if (actor.role === "counsellor") {
          if (!canAccessStudentRecord(actor, student, db)) {
            return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
          }
          nextDb = PhoenixRepository.updateStudentProfile(db, op.studentId, {
            privateCounsellorNotes: op.patch.privateCounsellorNotes,
          });
          nextDb = appendAuditLog(nextDb, {
            actorUserId: actor.accountId,
            actorRole: actor.role,
            action: "COUNSELLOR_NOTES_UPDATED",
            targetType: "student",
            targetId: op.studentId,
          });
          break;
        }
        if (actor.role !== "student" && actor.role !== "admin") {
          return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot edit student profile across institutions." },
            { status: 403 }
          );
        }

        // Enforce server-side live adult eligibility on consent changes
        const isVerifiedAdult = isAdultStudentEligible(student);

        const requestedConsent = op.patch.consentToRecruiterDiscovery;
        if (requestedConsent === true && !isVerifiedAdult) {
          return NextResponse.json(
            {
              ok: false,
              error:
                "Child safety lock: school-age learners and minors under 18 cannot enable recruiter discovery.",
            },
            { status: 403 }
          );
        }

        const safePatch: Partial<StudentProfile> = {
          consentToRecruiterDiscovery:
            requestedConsent !== undefined
              ? Boolean(isVerifiedAdult && requestedConsent)
              : Boolean(isVerifiedAdult && student.consentToRecruiterDiscovery),
        };
        if (op.patch.name !== undefined) safePatch.name = op.patch.name;
        if (op.patch.institution !== undefined) {
          const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
          const isDemoActor = Boolean(
            actor.isDemo ||
              actor.email.toLowerCase().endsWith("@phoenix.demo") ||
              actorAccount?.isDemo
          );
          if (!isDemoActor && actor.role === "student") {
            const incomingInst = op.patch.institution.trim().toLowerCase();
            const currentInst = student.institution.trim().toLowerCase();
            if (incomingInst !== currentInst) {
              return NextResponse.json(
                {
                  ok: false,
                  error: "Forbidden: students cannot reassign their own institution.",
                },
                { status: 403 }
              );
            }
          }
          if (actor.role === "admin" && !isDemoActor) {
            if (
              !actorAccount ||
              !isSameTenantInstitution(actorAccount, {
                institution: op.patch.institution,
                institutionId: student.institutionId,
              })
            ) {
              return NextResponse.json(
                { ok: false, error: "Forbidden: cannot reassign student across institutions." },
                { status: 403 }
              );
            }
          }
          safePatch.institution = op.patch.institution;
        }
        if (op.patch.classOrYear !== undefined) safePatch.classOrYear = op.patch.classOrYear;
        if (op.patch.rollNumber !== undefined) {
          safePatch.rollNumber = op.patch.rollNumber.trim() || undefined;
        }
        if (op.patch.section !== undefined) {
          safePatch.section = op.patch.section.trim() || undefined;
        }
        if (op.patch.stream !== undefined) safePatch.stream = op.patch.stream;
        if (op.patch.degree !== undefined) {
          safePatch.degree = op.patch.degree.trim() || undefined;
        }
        if (op.patch.specialization !== undefined) {
          safePatch.specialization = op.patch.specialization.trim() || undefined;
        }
        if (op.patch.bio !== undefined) safePatch.bio = op.patch.bio;
        if (op.patch.location !== undefined) safePatch.location = op.patch.location;
        if (op.patch.resumeHeadline !== undefined) {
          safePatch.resumeHeadline = op.patch.resumeHeadline.trim() || undefined;
        }
        if (op.patch.targetCareerId !== undefined) {
          safePatch.targetCareerId = op.patch.targetCareerId.trim() || undefined;
        }
        nextDb = PhoenixRepository.updateStudentProfile(db, op.studentId, safePatch);

        if (safePatch.name) {
          nextDb = {
            ...nextDb,
            accounts: nextDb.accounts.map((acc) =>
              acc.linkedProfileId === op.studentId && !acc.isDemo
                ? { ...acc, name: safePatch.name as string }
                : acc
            ),
          };
        }

        if (requestedConsent === undefined) {
          nextDb = appendAuditLog(nextDb, {
            actorUserId: actor.accountId,
            actorRole: actor.role,
            action: "STUDENT_PROFILE_UPDATED",
            targetType: "student",
            targetId: student.id,
          });
        }

        if (requestedConsent !== undefined) {
          const consentId = `con-${Date.now()}`;
          nextDb = {
            ...nextDb,
            consentRecords: [
              {
                id: consentId,
                studentId: student.id,
                consentType: "recruiter_discovery",
                granted: Boolean(isVerifiedAdult && requestedConsent),
                actorUserId: actor.accountId,
                recordedAt: new Date().toISOString(),
              },
              ...(nextDb.consentRecords ?? []),
            ],
          };
          nextDb = appendAuditLog(nextDb, {
            actorUserId: actor.accountId,
            actorRole: actor.role,
            action: requestedConsent ? "RECRUITER_CONSENT_GRANTED" : "RECRUITER_CONSENT_WITHDRAWN",
            targetType: "student",
            targetId: student.id,
          });
        }
        break;
      }

      case "request_mentorship": {
        const roleErr = requireRole(actor, ["student", "admin"]);
        if (roleErr) return roleErr;
        if (actor.role === "student" && op.studentId !== actor.linkedProfileId) {
          return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
        }
        const mentorshipStudent = db.students.find((s) => s.id === op.studentId);
        if (!mentorshipStudent) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, mentorshipStudent, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot request mentorship outside your institution." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.addMentorshipRequest(db, {
          studentId: op.studentId,
          mentorId: op.mentorId,
          topic: op.topic,
          message: op.message,
        });
        break;
      }

      case "update_career_prep": {
        const roleErr = requireRole(actor, ["student", "admin"]);
        if (roleErr) return roleErr;
        if (actor.role === "student" && op.studentId !== actor.linkedProfileId) {
          return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
        }
        const prepStudent = db.students.find((s) => s.id === op.studentId);
        if (!prepStudent) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, prepStudent, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot update career prep outside your institution." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.updateCareerPrep(db, op.studentId, op.patch);
        break;
      }

      case "create_job": {
        const roleErr = requireRole(actor, ["recruiter", "admin"]);
        if (roleErr) return roleErr;
        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const resolvedCompanyName =
          actor.role === "recruiter"
            ? resolveRecruiterCompanyName(actor, db)
            : op.job.companyName.trim() || "Phoenix Partner";
        const matchedCompany = db.companies.find((c) =>
          actorAccount?.companyId?.trim()
            ? c.id.trim().toLowerCase() === actorAccount.companyId.trim().toLowerCase()
            : c.name.trim().toLowerCase() === resolvedCompanyName.toLowerCase()
        );
        const authoritativeJob = {
          ...op.job,
          companyId:
            actor.role === "recruiter"
              ? actorAccount?.companyId?.trim() ||
                matchedCompany?.id ||
                `comp-${actor.linkedProfileId}`
              : matchedCompany?.id ?? op.job.companyId,
          companyName: matchedCompany?.name ?? resolvedCompanyName,
          ...(actor.role === "recruiter" ? { recruiterProfileId: actor.linkedProfileId } : {}),
          createdByAccountId: actor.accountId,
        };
        nextDb = PhoenixRepository.createJobPosting(db, authoritativeJob);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "JOB_CREATED",
          targetType: "job",
          targetId: op.job.title,
        });
        break;
      }

      case "toggle_job_status": {
        const roleErr = requireRole(actor, ["recruiter", "admin"]);
        if (roleErr) return roleErr;
        const targetJob = db.jobs.find((j) => j.id === op.jobId);
        if (!targetJob) {
          return NextResponse.json({ ok: false, error: "Job posting not found." }, { status: 404 });
        }
        if (!canRecruiterAccessJob(actor, targetJob, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify another company's job posting." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.toggleJobStatus(db, op.jobId, op.status);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "JOB_STATUS_UPDATED",
          targetType: "job",
          targetId: op.jobId,
          metadata: { status: op.status },
        });
        break;
      }

      case "update_application": {
        const roleErr = requireRole(actor, ["student", "recruiter", "admin"]);
        if (roleErr) return roleErr;
        const candidate = db.students.find((s) => s.id === op.candidateId);
        if (!candidate) {
          return NextResponse.json({ ok: false, error: "Candidate not found." }, { status: 404 });
        }
        const job = db.jobs.find((j) => j.id === op.jobId);
        if (!job) {
          return NextResponse.json({ ok: false, error: "Job posting not found." }, { status: 404 });
        }
        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const isDemoActor = Boolean(
          actor.isDemo ||
            actor.email.toLowerCase().endsWith("@phoenix.demo") ||
            actorAccount?.isDemo
        );
        if (
          (actor.role === "recruiter" || actor.role === "admin") &&
          !canRecruiterAccessJob(actor, job, db)
        ) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify applications for another company's job." },
            { status: 403 }
          );
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, candidate, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify applications outside your institution." },
            { status: 403 }
          );
        }
        if (
          !isAdultStudentEligible(candidate) ||
          (actor.role === "recruiter" &&
            !isDiscoverableCandidate(candidate, {
              includeDemo: isDemoActor,
              accounts: db.accounts,
            }))
        ) {
          return NextResponse.json(
            {
              ok: false,
              error: "Privacy safeguard: candidate is either school-age or has not consented to recruitment.",
            },
            { status: 403 }
          );
        }
        if (actor.role === "student") {
          if (candidate.id !== actor.linkedProfileId) {
            return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
          }
          if (!isDemoActor && isSeedDemoJobId(job.id)) {
            return NextResponse.json(
              { ok: false, error: "Forbidden: demo job postings are closed to customer accounts." },
              { status: 403 }
            );
          }
          if (job.status !== "open") {
            return NextResponse.json(
              { ok: false, error: "This role is not currently accepting applications." },
              { status: 409 }
            );
          }
        }
        const computedMatch = computeCandidateJobMatch(candidate, job, db.studentProjects).matchScore;

        nextDb = PhoenixRepository.applyOrShortlistCandidate(db, {
          jobId: op.jobId,
          candidateId: op.candidateId,
          matchScore: computedMatch,
          status: actor.role === "student" ? "applied" : op.status,
          coverNote: op.coverNote,
          recruiterNotes: actor.role === "student" ? undefined : op.recruiterNotes,
        });
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "APPLICATION_UPDATED",
          targetType: "application",
          targetId: `${op.jobId}:${op.candidateId}`,
          metadata: { status: actor.role === "student" ? "applied" : op.status },
        });
        break;
      }

      case "schedule_interview": {
        const roleErr = requireRole(actor, ["recruiter", "admin"]);
        if (roleErr) return roleErr;
        const candidate = db.students.find((s) => s.id === op.candidateId);
        if (
          !candidate ||
          !isDiscoverableCandidate(candidate, {
            includeDemo: Boolean(actor.isDemo || actor.email.toLowerCase().endsWith("@phoenix.demo")),
            accounts: db.accounts,
          })
        ) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: candidate is not eligible/consented for recruitment." },
            { status: 403 }
          );
        }
        const job = db.jobs.find((j) => j.id === op.jobId);
        if (!job) {
          return NextResponse.json({ ok: false, error: "Job posting not found." }, { status: 404 });
        }
        if (!canRecruiterAccessJob(actor, job, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot schedule interviews for another company's role." },
            { status: 403 }
          );
        }
        if (actor.role === "admin" && !canAccessStudentRecord(actor, candidate, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot schedule interviews outside your institution." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.scheduleInterview(db, {
          ...op,
          companyName: job.companyName,
          jobTitle: job.title,
        });
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "INTERVIEW_SCHEDULED",
          targetType: "interview",
          targetId: op.candidateId,
          metadata: { jobId: op.jobId },
        });
        break;
      }

      case "update_interview": {
        const roleErr = requireRole(actor, ["recruiter", "admin"]);
        if (roleErr) return roleErr;
        const interview = db.interviews.find((i) => i.id === op.interviewId);
        if (!interview) {
          return NextResponse.json({ ok: false, error: "Interview not found." }, { status: 404 });
        }
        const interviewJob = db.jobs.find((j) => j.id === interview.jobId);
        if (interviewJob && !canRecruiterAccessJob(actor, interviewJob, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify another company's interview." },
            { status: 403 }
          );
        }
        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const isDemoActor = Boolean(
          actor.isDemo ||
            actor.email.toLowerCase().endsWith("@phoenix.demo") ||
            actorAccount?.isDemo
        );
        if (!interviewJob) {
          if (actor.role === "recruiter") {
            const actorCompany = resolveRecruiterCompanyName(actor, db);
            if (
              !isSameCompany(
                { companyId: actorAccount?.companyId, companyName: actorCompany },
                { companyName: interview.companyName }
              )
            ) {
              return NextResponse.json(
                { ok: false, error: "Forbidden: cannot modify another company's interview." },
                { status: 403 }
              );
            }
          } else if (actor.role === "admin" && !isDemoActor) {
            return NextResponse.json(
              { ok: false, error: "Forbidden: interview references an inaccessible or missing job posting." },
              { status: 403 }
            );
          }
        }
        const interviewCandidate = db.students.find((s) => s.id === interview.candidateId);
        if (
          !interviewCandidate ||
          (actor.role === "admin" && !canAccessStudentRecord(actor, interviewCandidate, db)) ||
          !isDiscoverableCandidate(interviewCandidate, {
            includeDemo: isDemoActor,
            accounts: db.accounts,
          })
        ) {
          return NextResponse.json(
            {
              ok: false,
              error:
                "Privacy safeguard: candidate consent withdrawn or ineligible; interview updates blocked.",
            },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.updateInterviewStatus(db, op.interviewId, op.status, op.notes);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "INTERVIEW_UPDATED",
          targetType: "interview",
          targetId: op.interviewId,
          metadata: { status: op.status },
        });
        break;
      }

      case "schedule_meeting": {
        const roleErr = requireRole(actor, ["counsellor", "admin"]);
        if (roleErr) return roleErr;
        const student = db.students.find((s) => s.id === op.studentId);
        if (!student || !canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
        }
        nextDb = PhoenixRepository.scheduleGuidanceMeeting(db, {
          studentId: op.studentId,
          counsellorId: actor.linkedProfileId,
          title: op.title,
          scheduledDate: op.scheduledDate,
          focusArea: op.focusArea,
        });
        break;
      }

      case "complete_meeting": {
        const roleErr = requireRole(actor, ["counsellor", "admin"]);
        if (roleErr) return roleErr;
        const meeting = db.guidanceMeetings.find((m) => m.id === op.meetingId);
        if (!meeting) {
          return NextResponse.json({ ok: false, error: "Guidance meeting not found." }, { status: 404 });
        }
        const student = db.students.find((s) => s.id === meeting.studentId);
        if (!student || !canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot complete meeting outside your scope." },
            { status: 403 }
          );
        }
        if (
          actor.role === "counsellor" &&
          meeting.counsellorId !== actor.linkedProfileId
        ) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: not authorized to update another counsellor's meeting." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.completeGuidanceMeeting(db, op.meetingId, op.summaryNotes);
        break;
      }

      case "create_custom_project": {
        const roleErr = requireRole(actor, ["admin", "teacher"]);
        if (roleErr) return roleErr;
        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const isDemoActor = Boolean(
          actor.isDemo ||
            actor.email.toLowerCase().endsWith("@phoenix.demo") ||
            actorAccount?.isDemo
        );
        const normalizedProject: Omit<ProjectDefinition, "id"> = {
          ...op.project,
          stageId: op.project.stageId as AcademicStageId,
          domain: op.project.domain as DomainName,
          ...(isDemoActor
            ? {}
            : {
                institution: actorAccount?.institution,
                institutionId: actorAccount?.institutionId,
                isGlobalCatalog: false,
              }),
        };
        nextDb = PhoenixRepository.createCustomProject(db, normalizedProject);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "PROJECT_CREATED",
          targetType: "project",
          targetId: op.project.title,
        });
        break;
      }

      case "add_student_record": {
        const roleErr = requireRole(actor, ["admin"]);
        if (roleErr) return roleErr;
        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const authoritativeInstitution =
          !actor.isDemo && actorAccount?.institution?.trim()
            ? actorAccount.institution.trim()
            : op.student.institution;
        const safeStudent: Omit<StudentProfile, "id"> = {
          ...op.student,
          institution: authoritativeInstitution,
          institutionId: !actor.isDemo ? actorAccount?.institutionId : undefined,
          stageId: op.student.stageId as AcademicStageId,
          interests: op.student.interests.map((i) => ({
            ...i,
            domain: i.domain as DomainName,
          })),
          // Unverified admin-enrolled records never enter recruiter discovery without verified DOB & student opt-in
          dobVerified: false,
          isAdultEligibleForRecruitment: false,
          consentToRecruiterDiscovery: false,
        };
        nextDb = PhoenixRepository.addStudentRecord(db, safeStudent);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "ADMIN_ENROLLED_STUDENT",
          targetType: "student",
          targetId: op.student.email,
        });
        break;
      }

      case "send_parent_teacher_message": {
        const roleErr = requireRole(actor, ["parent", "teacher", "admin"]);
        if (roleErr) return roleErr;

        const student = db.students.find((s) => s.id === op.studentId);
        if (!student) {
          return NextResponse.json({ ok: false, error: "Student not found." }, { status: 404 });
        }
        if (!canAccessStudentRecord(actor, student, db)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot message about an unrelated student." },
            { status: 403 }
          );
        }

        const teacher =
          actor.role === "teacher"
            ? db.teachers.find((t) => t.id === actor.linkedProfileId)
            : db.teachers.find((t) => t.id === op.teacherId);
        if (!teacher) {
          return NextResponse.json({ ok: false, error: "Teacher not found." }, { status: 404 });
        }

        const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
        const isDemoActor = Boolean(
          actor.isDemo ||
            actor.email.toLowerCase().endsWith("@phoenix.demo") ||
            actorAccount?.isDemo
        );
        if (!isDemoActor) {
          if (!isSameTenantInstitution(teacher, student)) {
            return NextResponse.json(
              {
                ok: false,
                error: "Forbidden: cannot send messages across different institutions.",
              },
              { status: 403 }
            );
          }
          const teacherLinkedToStudent =
            student.teacherIds.includes(teacher.id) ||
            db.studentProjects.some(
              (sp) => sp.studentId === student.id && sp.assignedByTeacherId === teacher.id
            );
          if (actor.role === "parent" && !teacherLinkedToStudent) {
            return NextResponse.json(
              {
                ok: false,
                error: "Forbidden: teacher is not assigned to the linked student.",
              },
              { status: 403 }
            );
          }
        }

        const parent =
          actor.role === "parent"
            ? db.parents.find(
                (p) => p.id === actor.linkedProfileId && p.childStudentId === student.id
              )
            : db.parents.find(
                (p) =>
                  (op.parentId ? p.id === op.parentId : true) &&
                  p.childStudentId === student.id
              );

        if (!parent) {
          return NextResponse.json(
            { ok: false, error: "No linked parent profile found for this student." },
            { status: 404 }
          );
        }

        const senderRole: "parent" | "teacher" =
          actor.role === "teacher" ? "teacher" : "parent";
        const nowIso = new Date().toISOString();
        const msgRecord = {
          id: `ptm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          studentId: student.id,
          studentName: student.name,
          parentId: parent.id,
          parentName: parent.name,
          teacherId: teacher.id,
          teacherName: teacher.name,
          senderRole,
          subject: op.subject.trim(),
          message: op.message.trim(),
          createdAt: nowIso,
          readByTeacher: senderRole === "teacher",
          readByParent: senderRole === "parent",
        };

        const notifForRecipient =
          senderRole === "parent"
            ? {
                id: `not-ptm-${Date.now()}`,
                recipientRole: "teacher" as const,
                recipientProfileId: teacher.id,
                title: `Message from ${parent.name}`,
                message: `Regarding ${student.name}: ${op.subject.trim()}`,
                category: "feedback" as const,
                createdAt: nowIso,
                read: false,
                actionHref: "/teacher/messages",
              }
            : {
                id: `not-ptm-${Date.now()}`,
                recipientRole: "parent" as const,
                recipientProfileId: parent.id,
                title: `Reply from ${teacher.name}`,
                message: `Regarding ${student.name}: ${op.subject.trim()}`,
                category: "feedback" as const,
                createdAt: nowIso,
                read: false,
                actionHref: "/parent/messages",
              };

        nextDb = {
          ...db,
          parentTeacherMessages: [msgRecord, ...(db.parentTeacherMessages ?? [])].slice(0, 200),
          notifications: [notifForRecipient, ...db.notifications].slice(0, 100),
        };
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "PARENT_TEACHER_MESSAGE_SENT",
          targetType: "student",
          targetId: student.id,
          metadata: { senderRole, teacherId: teacher.id, parentId: parent.id },
        });
        break;
      }

      case "mark_parent_teacher_message_read": {
        const roleErr = requireRole(actor, ["parent", "teacher", "admin"]);
        if (roleErr) return roleErr;
        const targetMsg = (db.parentTeacherMessages ?? []).find(
          (m) => m.id === op.messageId
        );
        if (!targetMsg) {
          return NextResponse.json({ ok: false, error: "Message not found." }, { status: 404 });
        }
        const msgStudent = db.students.find((s) => s.id === targetMsg.studentId);
        const authorized =
          (actor.role === "parent" && targetMsg.parentId === actor.linkedProfileId) ||
          (actor.role === "teacher" && targetMsg.teacherId === actor.linkedProfileId) ||
          (actor.role === "admin" &&
            Boolean(msgStudent && canAccessStudentRecord(actor, msgStudent, db)));
        if (!authorized) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot update another tenant or user's message." },
            { status: 403 }
          );
        }
        nextDb = {
          ...db,
          parentTeacherMessages: (db.parentTeacherMessages ?? []).map((m) => {
            if (m.id !== op.messageId) return m;
            if (actor.role === "parent" && m.parentId === actor.linkedProfileId) {
              return { ...m, readByParent: true };
            }
            if (actor.role === "teacher" && m.teacherId === actor.linkedProfileId) {
              return { ...m, readByTeacher: true };
            }
            if (actor.role === "admin") {
              return { ...m, readByTeacher: true, readByParent: true };
            }
            return m;
          }),
        };
        break;
      }

      case "mark_notif_read": {
        const target = db.notifications.find((n) => n.id === op.notifId);
        if (!target) {
          return NextResponse.json({ ok: false, error: "Notification not found." }, { status: 404 });
        }
        if (!canAccessNotification(actor, target)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot modify another user's notification." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.markNotificationRead(db, op.notifId);
        break;
      }

      case "dismiss_notif": {
        const target = db.notifications.find((n) => n.id === op.notifId);
        if (!target) {
          return NextResponse.json({ ok: false, error: "Notification not found." }, { status: 404 });
        }
        if (!canAccessNotification(actor, target)) {
          return NextResponse.json(
            { ok: false, error: "Forbidden: cannot dismiss another user's notification." },
            { status: 403 }
          );
        }
        nextDb = PhoenixRepository.dismissNotification(db, op.notifId);
        break;
      }

      case "mark_all_notifs_read": {
        nextDb = PhoenixRepository.markAllNotificationsRead(
          db,
          actor.role,
          actor.linkedProfileId,
          Boolean(actor.isDemo)
        );
        break;
      }

      case "reset": {
        const roleErr = requireRole(actor, ["admin"]);
        if (roleErr) return roleErr;
        if (process.env.NODE_ENV === "production") {
          return NextResponse.json(
            {
              ok: false,
              error: "Database reset operations are permanently disabled in production.",
            },
            { status: 403 }
          );
        }
        nextDb = resetDemoRecordsPreservingCustomerData(db);
        nextDb = appendAuditLog(nextDb, {
          actorUserId: actor.accountId,
          actorRole: actor.role,
          action: "ADMIN_RESET_DEMO_DATA",
          targetType: "database",
          targetId: "demo_records",
        });
        break;
      }
    }

    const saved = await writeServerDb(nextDb, {
      expectedRevision: db.revision,
      strictAudit: true,
    });
    return NextResponse.json({
      ok: true,
      revision: saved.revision,
      db: scopeDatabaseForActor(saved, actor),
    });
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Another update occurred at the same time. Please refresh and submit again.",
          code: "REVISION_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, error: "Malformed request or operation failed." },
      { status: 400 }
    );
  }
}
