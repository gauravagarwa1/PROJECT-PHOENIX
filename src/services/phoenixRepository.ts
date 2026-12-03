import { createSeedDatabase } from "@/data/seedDatabase";
import {
  ApplicationStatus,
  CareerPrepProgress,
  CriterionScores,
  DemoAccount,
  GuidanceMeeting,
  InterviewRecord,
  JobApplication,
  JobPosting,
  MentorshipRequest,
  NotificationItem,
  PhoenixDatabase,
  ProjectDefinition,
  StudentProfile,
  StudentProjectProgress,
  UserRole,
} from "@/types/phoenix";
import { evaluateSubmissionDeterministic } from "./aiEvaluationService";

const DB_STORAGE_KEY = "phoenix_ecosystem_db_v1";
const SESSION_STORAGE_KEY = "phoenix_demo_session_v1";
const CURRENT_DB_VERSION = 1;

export interface DemoSession {
  accountId: string;
  role: UserRole;
  email: string;
  name: string;
  linkedProfileId: string;
  isDemo?: boolean;
  loggedInAt: string;
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function validateDatabaseShape(candidate: unknown): candidate is PhoenixDatabase {
  if (!candidate || typeof candidate !== "object") return false;
  const obj = candidate as Partial<PhoenixDatabase>;
  return (
    typeof obj.version === "number" &&
    Array.isArray(obj.accounts) &&
    Array.isArray(obj.students) &&
    Array.isArray(obj.projects) &&
    Array.isArray(obj.studentProjects) &&
    obj.accounts.length > 0 &&
    obj.projects.length > 0
  );
}

export const PhoenixRepository = {
  /**
   * Loads the database from localStorage, seeding once if missing or corrupted.
   * Prevents duplicate seeding across refreshes.
   */
  loadDatabase(): PhoenixDatabase {
    if (!isBrowser()) {
      return createSeedDatabase();
    }
    try {
      const raw = window.localStorage.getItem(DB_STORAGE_KEY);
      if (!raw) {
        const seeded = createSeedDatabase();
        window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(seeded));
        return seeded;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!validateDatabaseShape(parsed) || parsed.version !== CURRENT_DB_VERSION) {
        const recovered = createSeedDatabase();
        window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(recovered));
        return recovered;
      }
      return parsed;
    } catch {
      const recovered = createSeedDatabase();
      try {
        window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(recovered));
      } catch {
        // Ignore storage quota errors gracefully
      }
      return recovered;
    }
  },

  saveDatabase(db: PhoenixDatabase): void {
    if (!isBrowser()) return;
    try {
      window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
      // Sync asynchronously to dynamic Next.js server persistence
      if (typeof fetch === "function") {
        void fetch("/api/phoenix", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ db }),
        }).catch(() => {});
      }
    } catch {
      // Ignore quota failures gracefully
    }
  },

  resetDemoData(): PhoenixDatabase {
    const fresh = createSeedDatabase();
    if (isBrowser()) {
      try {
        window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(fresh));
        if (typeof fetch === "function") {
          void fetch("/api/phoenix", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "reset" }),
          }).catch(() => {});
        }
      } catch {
        // Ignore storage errors
      }
    }
    return fresh;
  },

  exportDatabaseJson(db: PhoenixDatabase): string {
    return JSON.stringify(db, null, 2);
  },

  importDatabaseJson(jsonText: string): { ok: true; db: PhoenixDatabase } | { ok: false; error: string } {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      if (!validateDatabaseShape(parsed)) {
        return {
          ok: false,
          error: "Invalid Project Phoenix JSON format: missing required collections.",
        };
      }
      this.saveDatabase(parsed);
      return { ok: true, db: parsed };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to parse JSON.",
      };
    }
  },

  loadSession(): DemoSession | null {
    if (!isBrowser()) return null;
    try {
      const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<DemoSession>;
      if (!parsed.accountId || !parsed.role || !parsed.linkedProfileId) return null;
      return parsed as DemoSession;
    } catch {
      return null;
    }
  },

  saveSession(account: DemoAccount): DemoSession {
    const session: DemoSession = {
      accountId: account.id,
      role: account.role,
      email: account.email,
      name: account.name,
      linkedProfileId: account.linkedProfileId,
      isDemo: Boolean(account.isDemo),
      loggedInAt: new Date().toISOString(),
    };
    if (isBrowser()) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
    return session;
  },

  saveSessionDirect(session: DemoSession): DemoSession {
    if (isBrowser()) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
    return session;
  },

  clearSession(): void {
    if (!isBrowser()) return;
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  },

  // --- WORKFLOW MUTATIONS (Immutable updates returning updated PhoenixDatabase) ---

  toggleBookmark(db: PhoenixDatabase, studentId: string, projectId: string): PhoenixDatabase {
    const existing = db.studentProjects.find(
      (sp) => sp.studentId === studentId && sp.projectId === projectId
    );
    const now = new Date().toISOString();

    if (existing) {
      const updated = db.studentProjects.map((sp) =>
        sp.id === existing.id ? { ...sp, bookmarked: !sp.bookmarked, updatedAt: now } : sp
      );
      const next = { ...db, studentProjects: updated };
      this.saveDatabase(next);
      return next;
    }

    const project = db.projects.find((p) => p.id === projectId);
    const deadlineDate = new Date(
      Date.now() + (project?.defaultDeadlineDays ?? 14) * 86400000
    )
      .toISOString()
      .slice(0, 10);

    const newItem: StudentProjectProgress = {
      id: `sp-${Date.now()}`,
      studentId,
      projectId,
      status: "not_started",
      bookmarked: true,
      deadline: deadlineDate,
      updatedAt: now,
      completedMilestones: [],
    };
    const next = { ...db, studentProjects: [...db.studentProjects, newItem] };
    this.saveDatabase(next);
    return next;
  },

  startProject(db: PhoenixDatabase, studentId: string, projectId: string): PhoenixDatabase {
    const existing = db.studentProjects.find(
      (sp) => sp.studentId === studentId && sp.projectId === projectId
    );
    const now = new Date().toISOString();

    if (existing) {
      const nextStatus = existing.status === "not_started" ? "in_progress" : existing.status;
      const updated = db.studentProjects.map((sp) =>
        sp.id === existing.id
          ? {
              ...sp,
              status: nextStatus,
              startedAt: sp.startedAt ?? now,
              updatedAt: now,
            }
          : sp
      );
      const next = { ...db, studentProjects: updated };
      this.saveDatabase(next);
      return next;
    }

    const project = db.projects.find((p) => p.id === projectId);
    const deadlineDate = new Date(
      Date.now() + (project?.defaultDeadlineDays ?? 14) * 86400000
    )
      .toISOString()
      .slice(0, 10);

    const created: StudentProjectProgress = {
      id: `sp-${Date.now()}`,
      studentId,
      projectId,
      status: "in_progress",
      bookmarked: false,
      deadline: deadlineDate,
      startedAt: now,
      updatedAt: now,
      completedMilestones: [],
    };
    const next = { ...db, studentProjects: [...db.studentProjects, created] };
    this.saveDatabase(next);
    return next;
  },

  toggleMilestone(
    db: PhoenixDatabase,
    studentId: string,
    projectId: string,
    milestoneId: string
  ): PhoenixDatabase {
    const ensured = this.startProject(db, studentId, projectId);
    const now = new Date().toISOString();
    const updated = ensured.studentProjects.map((sp) => {
      if (sp.studentId !== studentId || sp.projectId !== projectId) return sp;
      const has = sp.completedMilestones.includes(milestoneId);
      const completedMilestones = has
        ? sp.completedMilestones.filter((m) => m !== milestoneId)
        : [...sp.completedMilestones, milestoneId];
      return { ...sp, completedMilestones, updatedAt: now };
    });
    const next = { ...ensured, studentProjects: updated };
    this.saveDatabase(next);
    return next;
  },

  saveProjectDraftOrSubmit(
    db: PhoenixDatabase,
    params: {
      studentId: string;
      projectId: string;
      mode: "draft" | "submit";
      payload: {
        title: string;
        summary: string;
        approach: string;
        deliverableUrl: string;
        artifactNotes: string;
        reflection: string;
      };
    }
  ): { db: PhoenixDatabase; updatedProgress: StudentProjectProgress } {
    const baseDb = this.startProject(db, params.studentId, params.projectId);
    const project = baseDb.projects.find((p) => p.id === params.projectId)!;
    const student = baseDb.students.find((s) => s.id === params.studentId);
    const now = new Date().toISOString();

    let updatedProgress!: StudentProjectProgress;
    const updatedList = baseDb.studentProjects.map((sp) => {
      if (sp.studentId !== params.studentId || sp.projectId !== params.projectId) return sp;
      const prevVersion = sp.submission?.version ?? 0;
      const submission = {
        id: sp.submission?.id ?? `sub-${Date.now()}`,
        ...params.payload,
        submittedAt: now,
        version: params.mode === "submit" ? prevVersion + 1 : Math.max(1, prevVersion),
      };

      const candidateProgress: StudentProjectProgress = {
        ...sp,
        status: params.mode === "draft" ? "draft" : "ai_evaluated",
        updatedAt: now,
        submission,
      };

      if (params.mode === "submit") {
        candidateProgress.aiReport = evaluateSubmissionDeterministic(
          project,
          candidateProgress,
          baseDb.projects
        );
      }

      updatedProgress = candidateProgress;
      return candidateProgress;
    });

    let notifications = baseDb.notifications;
    if (params.mode === "submit") {
      const notifStudent: NotificationItem = {
        id: `notif-${Date.now()}-s`,
        recipientRole: "student",
        recipientProfileId: params.studentId,
        title: `AI Provisional Feedback Ready: ${project.title}`,
        message: `Provisional score ${updatedProgress.aiReport?.overallScore}/100 generated. Pending teacher verification.`,
        category: "evaluation",
        createdAt: now,
        read: false,
        actionHref: "/student/ai-feedback",
      };
      const notifTeacher: NotificationItem = {
        id: `notif-${Date.now()}-t`,
        recipientRole: "teacher",
        title: `New Submission from ${student?.name ?? "Student"}`,
        message: `${project.title} submitted for AI review & teacher grading (Provisional: ${updatedProgress.aiReport?.overallScore}/100).`,
        category: "submission",
        createdAt: now,
        read: false,
        actionHref: "/teacher/submissions",
      };
      notifications = [notifTeacher, notifStudent, ...notifications];
    }

    const next = { ...baseDb, studentProjects: updatedList, notifications };
    this.saveDatabase(next);
    return { db: next, updatedProgress };
  },

  reviewSubmissionAsTeacher(
    db: PhoenixDatabase,
    params: {
      studentProjectId: string;
      teacherId: string;
      teacherName: string;
      decision: "approved" | "returned";
      finalScore: number;
      adjustedScores?: CriterionScores;
      feedback: string;
    }
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const targetSp = db.studentProjects.find((sp) => sp.id === params.studentProjectId);
    if (!targetSp) return db;

    const project = db.projects.find((p) => p.id === targetSp.projectId);
    const student = db.students.find((s) => s.id === targetSp.studentId);
    if (!project || !student) return db;

    const wasAlreadyApproved = targetSp.status === "approved";

    const updatedStudentProjects = db.studentProjects.map((sp) => {
      if (sp.id !== params.studentProjectId) return sp;
      return {
        ...sp,
        status: params.decision,
        updatedAt: now,
        aiReport: sp.aiReport
          ? {
              ...sp.aiReport,
              isProvisional: params.decision !== "approved",
              overallScore: params.decision === "approved" ? params.finalScore : sp.aiReport.overallScore,
              criterionScores: params.adjustedScores ?? sp.aiReport.criterionScores,
            }
          : undefined,
        teacherReview: {
          teacherId: params.teacherId,
          teacherName: params.teacherName,
          reviewedAt: now,
          finalScore: params.finalScore,
          adjustedScores: params.adjustedScores,
          feedback: params.feedback,
          decision: params.decision,
        },
      };
    });

    let updatedStudents = db.students;
    let updatedCertificates = db.certificates;

    if (params.decision === "approved") {
      updatedStudents = db.students.map((st) => {
        if (st.id !== student.id) return st;

        // Boost or add verified skills from the project
        const updatedSkills = [...st.skills];
        for (const skillName of project.skills) {
          const idx = updatedSkills.findIndex(
            (sk) => sk.name.toLowerCase() === skillName.toLowerCase()
          );
          if (idx >= 0) {
            const curr = updatedSkills[idx];
            updatedSkills[idx] = {
              ...curr,
              level: Math.min(98, Math.max(curr.level + 6, Math.round(params.finalScore * 0.9))),
              verifiedCount: wasAlreadyApproved ? curr.verifiedCount : curr.verifiedCount + 1,
              lastUpdated: now.slice(0, 10),
            };
          } else {
            updatedSkills.push({
              name: skillName,
              category: "Domain",
              level: Math.min(92, Math.max(68, Math.round(params.finalScore * 0.85))),
              verifiedCount: 1,
              lastUpdated: now.slice(0, 10),
            });
          }
        }

        // Update interest affinity for the project's domain
        const updatedInterests = [...st.interests];
        const iIdx = updatedInterests.findIndex(
          (i) => i.domain.toLowerCase() === project.domain.toLowerCase()
        );
        if (iIdx >= 0) {
          const curr = updatedInterests[iIdx];
          updatedInterests[iIdx] = {
            ...curr,
            score: Math.min(98, curr.score + (wasAlreadyApproved ? 0 : 4)),
            projectsCompleted: wasAlreadyApproved ? curr.projectsCompleted : curr.projectsCompleted + 1,
            trend: "rising",
          };
        } else {
          updatedInterests.push({
            domain: project.domain,
            score: 76,
            projectsCompleted: 1,
            trend: "emerging",
          });
        }

        const newTimeline = wasAlreadyApproved
          ? st.timeline
          : [
              {
                id: `tl-${Date.now()}`,
                date: now.slice(0, 10),
                stageId: st.stageId,
                title: `Teacher Approved: ${project.title}`,
                description: `${params.teacherName} finalized ${params.finalScore}/100 and verified ${project.skills.slice(0, 2).join(", ")}.`,
                type: "certificate" as const,
              },
              ...st.timeline,
            ];

        return {
          ...st,
          skills: updatedSkills,
          interests: updatedInterests,
          completedProjectsCount: wasAlreadyApproved
            ? st.completedProjectsCount
            : st.completedProjectsCount + 1,
          overallProgress: Math.min(100, st.overallProgress + (wasAlreadyApproved ? 0 : 3)),
          timeline: newTimeline,
        };
      });

      if (!wasAlreadyApproved) {
        updatedCertificates = [
          {
            id: `cert-${Date.now()}`,
            studentId: student.id,
            title: `Verified Project Completion: ${project.title}`,
            issuer: `${student.institution} · ${params.teacherName}`,
            issueDate: now.slice(0, 10),
            stageLabel: project.academicLevel,
            projectTitle: project.title,
            skillsVerified: project.skills.slice(0, 4),
            credentialCode: `PHX-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
            type: project.isIndustryChallenge ? "industry" : "academic",
          },
          ...updatedCertificates,
        ];
      }
    }

    const notifStudent: NotificationItem = {
      id: `notif-${Date.now()}-stu`,
      recipientRole: "student",
      recipientProfileId: student.id,
      title:
        params.decision === "approved"
          ? `Submission Approved: ${project.title}`
          : `Revision Requested: ${project.title}`,
      message:
        params.decision === "approved"
          ? `${params.teacherName} finalized score ${params.finalScore}/100 and updated your verified skills.`
          : `${params.teacherName} returned your project for improvement: "${params.feedback.slice(0, 90)}"`,
      category: "feedback",
      createdAt: now,
      read: false,
      actionHref: params.decision === "approved" ? "/student/skills" : `/student/submit/${project.id}`,
    };

    const extraNotifs: NotificationItem[] = [notifStudent];
    if (params.decision === "approved" && student.parentId) {
      extraNotifs.push({
        id: `notif-${Date.now()}-par`,
        recipientRole: "parent",
        recipientProfileId: student.parentId,
        title: `New Verified Project Milestone for ${student.name}`,
        message: `${project.title} was approved (${params.finalScore}/100). Skills & parent development report updated.`,
        category: "evaluation",
        createdAt: now,
        read: false,
        actionHref: "/parent/report",
      });
    }

    const next: PhoenixDatabase = {
      ...db,
      studentProjects: updatedStudentProjects,
      students: updatedStudents,
      certificates: updatedCertificates,
      notifications: [...extraNotifs, ...db.notifications],
    };
    this.saveDatabase(next);
    return next;
  },

  assignProjectToStudent(
    db: PhoenixDatabase,
    params: {
      studentId: string;
      projectId: string;
      teacherId: string;
      deadline: string;
      note: string;
    }
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const project = db.projects.find((p) => p.id === params.projectId);
    const existing = db.studentProjects.find(
      (sp) => sp.studentId === params.studentId && sp.projectId === params.projectId
    );

    let updatedStudentProjects: StudentProjectProgress[];
    if (existing) {
      updatedStudentProjects = db.studentProjects.map((sp) =>
        sp.id === existing.id
          ? {
              ...sp,
              assignedByTeacherId: params.teacherId,
              assignedNote: params.note,
              deadline: params.deadline,
              updatedAt: now,
            }
          : sp
      );
    } else {
      updatedStudentProjects = [
        ...db.studentProjects,
        {
          id: `sp-${Date.now()}`,
          studentId: params.studentId,
          projectId: params.projectId,
          status: "not_started",
          bookmarked: false,
          assignedByTeacherId: params.teacherId,
          assignedNote: params.note,
          deadline: params.deadline,
          updatedAt: now,
          completedMilestones: [],
        },
      ];
    }

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      recipientRole: "student",
      recipientProfileId: params.studentId,
      title: `New Project Assigned: ${project?.title ?? "Project"}`,
      message: `Deadline: ${params.deadline}. ${params.note}`,
      category: "assignment",
      createdAt: now,
      read: false,
      actionHref: `/student/projects/${params.projectId}`,
    };

    const next = {
      ...db,
      studentProjects: updatedStudentProjects,
      notifications: [notif, ...db.notifications],
    };
    this.saveDatabase(next);
    return next;
  },

  updateStudentProfile(
    db: PhoenixDatabase,
    studentId: string,
    patch: Partial<StudentProfile>
  ): PhoenixDatabase {
    const updatedStudents = db.students.map((s) =>
      s.id === studentId
        ? {
            ...s,
            ...patch,
            // Hard safety rule: never allow school-age learners to become recruiter-discoverable
            consentToRecruiterDiscovery: s.isAdultEligibleForRecruitment
              ? (patch.consentToRecruiterDiscovery ?? s.consentToRecruiterDiscovery)
              : false,
          }
        : s
    );
    const next = { ...db, students: updatedStudents };
    this.saveDatabase(next);
    return next;
  },

  addMentorshipRequest(
    db: PhoenixDatabase,
    req: Omit<MentorshipRequest, "id" | "createdAt" | "status">
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const created: MentorshipRequest = {
      ...req,
      id: `mr-${Date.now()}`,
      status: "pending",
      createdAt: now,
    };
    const next = {
      ...db,
      mentorshipRequests: [created, ...db.mentorshipRequests],
    };
    this.saveDatabase(next);
    return next;
  },

  createJobPosting(
    db: PhoenixDatabase,
    job: Omit<JobPosting, "id" | "createdAt" | "status">
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const created: JobPosting = {
      ...job,
      id: `job-${Date.now()}`,
      status: "open",
      createdAt: now,
    };
    const next = { ...db, jobs: [created, ...db.jobs] };
    this.saveDatabase(next);
    return next;
  },

  toggleJobStatus(db: PhoenixDatabase, jobId: string, status: JobPosting["status"]): PhoenixDatabase {
    const updated = db.jobs.map((j) => (j.id === jobId ? { ...j, status } : j));
    const next = { ...db, jobs: updated };
    this.saveDatabase(next);
    return next;
  },

  applyOrShortlistCandidate(
    db: PhoenixDatabase,
    params: {
      jobId: string;
      candidateId: string;
      matchScore: number;
      status: ApplicationStatus;
      coverNote: string;
      recruiterNotes?: string;
    }
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const existing = db.applications.find(
      (a) => a.jobId === params.jobId && a.candidateId === params.candidateId
    );
    const job = db.jobs.find((j) => j.id === params.jobId);
    const candidate = db.students.find((s) => s.id === params.candidateId);

    let updatedApps: JobApplication[];
    if (existing) {
      updatedApps = db.applications.map((a) =>
        a.id === existing.id
          ? {
              ...a,
              status: params.status,
              updatedAt: now,
              recruiterNotes: params.recruiterNotes ?? a.recruiterNotes,
            }
          : a
      );
    } else {
      updatedApps = [
        {
          id: `app-${Date.now()}`,
          jobId: params.jobId,
          candidateId: params.candidateId,
          status: params.status,
          matchScore: params.matchScore,
          appliedAt: now,
          updatedAt: now,
          coverNote: params.coverNote,
          recruiterNotes: params.recruiterNotes,
        },
        ...db.applications,
      ];
    }

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      recipientRole: "recruiter",
      title: `Application Updated: ${candidate?.name ?? "Candidate"}`,
      message: `${job?.title ?? "Role"} status set to ${params.status.replace("_", " ")}.`,
      category: "recruitment",
      createdAt: now,
      read: false,
      actionHref: "/recruiter/applications",
    };

    const next = {
      ...db,
      applications: updatedApps,
      notifications: [notif, ...db.notifications],
    };
    this.saveDatabase(next);
    return next;
  },

  scheduleInterview(
    db: PhoenixDatabase,
    params: {
      applicationId: string;
      jobId: string;
      candidateId: string;
      companyName: string;
      jobTitle: string;
      scheduledFor: string;
      mode: InterviewRecord["mode"];
      interviewer: string;
      notes?: string;
    }
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const interview: InterviewRecord = {
      id: `int-${Date.now()}`,
      ...params,
      status: "scheduled",
    };

    const updatedApps = db.applications.map((a) =>
      a.id === params.applicationId
        ? { ...a, status: "interview_scheduled" as const, updatedAt: now }
        : a
    );

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      recipientRole: "recruiter",
      title: `Interview Scheduled · ${params.jobTitle}`,
      message: `${params.mode} scheduled for ${params.scheduledFor.slice(0, 10)}.`,
      category: "interview",
      createdAt: now,
      read: false,
      actionHref: "/recruiter/interviews",
    };

    const next = {
      ...db,
      interviews: [interview, ...db.interviews],
      applications: updatedApps,
      notifications: [notif, ...db.notifications],
    };
    this.saveDatabase(next);
    return next;
  },

  updateInterviewStatus(
    db: PhoenixDatabase,
    interviewId: string,
    status: InterviewRecord["status"],
    notes?: string
  ): PhoenixDatabase {
    const updated = db.interviews.map((i) =>
      i.id === interviewId ? { ...i, status, notes: notes ?? i.notes } : i
    );
    const next = { ...db, interviews: updated };
    this.saveDatabase(next);
    return next;
  },

  scheduleGuidanceMeeting(
    db: PhoenixDatabase,
    meeting: Omit<GuidanceMeeting, "id" | "status">
  ): PhoenixDatabase {
    const now = new Date().toISOString();
    const created: GuidanceMeeting = {
      ...meeting,
      id: `gm-${Date.now()}`,
      status: "scheduled",
    };
    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      recipientRole: "student",
      recipientProfileId: meeting.studentId,
      title: `Counselling Meeting: ${meeting.title}`,
      message: `Scheduled for ${meeting.scheduledDate.slice(0, 10)} · Focus: ${meeting.focusArea}`,
      category: "counselling",
      createdAt: now,
      read: false,
      actionHref: "/student/careers",
    };
    const next = {
      ...db,
      guidanceMeetings: [created, ...db.guidanceMeetings],
      notifications: [notif, ...db.notifications],
    };
    this.saveDatabase(next);
    return next;
  },

  completeGuidanceMeeting(
    db: PhoenixDatabase,
    meetingId: string,
    summaryNotes: string
  ): PhoenixDatabase {
    const updated = db.guidanceMeetings.map((m) =>
      m.id === meetingId ? { ...m, status: "completed" as const, summaryNotes } : m
    );
    const next = { ...db, guidanceMeetings: updated };
    this.saveDatabase(next);
    return next;
  },

  createCustomProject(
    db: PhoenixDatabase,
    project: Omit<ProjectDefinition, "id">
  ): PhoenixDatabase {
    const created: ProjectDefinition = {
      ...project,
      id: `proj-custom-${Date.now()}`,
    };
    const next = { ...db, projects: [created, ...db.projects] };
    this.saveDatabase(next);
    return next;
  },

  addStudentRecord(
    db: PhoenixDatabase,
    student: Omit<StudentProfile, "id">
  ): PhoenixDatabase {
    const created: StudentProfile = {
      ...student,
      id: `stu-${Date.now()}`,
    };
    const next = { ...db, students: [created, ...db.students] };
    this.saveDatabase(next);
    return next;
  },

  updateCareerPrep(
    db: PhoenixDatabase,
    studentId: string,
    patch: Partial<CareerPrepProgress>
  ): PhoenixDatabase {
    const existing = db.careerPrep.find((c) => c.studentId === studentId);
    let updated: CareerPrepProgress[];
    if (existing) {
      updated = db.careerPrep.map((c) =>
        c.studentId === studentId ? { ...c, ...patch } : c
      );
    } else {
      updated = [
        ...db.careerPrep,
        {
          studentId,
          completedAssessments: [],
          completedMockInterviews: 0,
          aptitudeScore: 75,
          communicationScore: 75,
          completedCourseIds: [],
          ...patch,
        },
      ];
    }
    const next = { ...db, careerPrep: updated };
    this.saveDatabase(next);
    return next;
  },

  markNotificationRead(db: PhoenixDatabase, notifId: string): PhoenixDatabase {
    const updated = db.notifications.map((n) =>
      n.id === notifId ? { ...n, read: true } : n
    );
    const next = { ...db, notifications: updated };
    this.saveDatabase(next);
    return next;
  },

  dismissNotification(db: PhoenixDatabase, notifId: string): PhoenixDatabase {
    const updated = db.notifications.filter((n) => n.id !== notifId);
    const next = { ...db, notifications: updated };
    this.saveDatabase(next);
    return next;
  },

  markAllNotificationsRead(db: PhoenixDatabase, role: UserRole): PhoenixDatabase {
    const updated = db.notifications.map((n) =>
      n.recipientRole === role || n.recipientRole === "all" ? { ...n, read: true } : n
    );
    const next = { ...db, notifications: updated };
    this.saveDatabase(next);
    return next;
  },
};
