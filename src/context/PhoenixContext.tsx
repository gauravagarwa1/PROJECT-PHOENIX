"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DemoSession, PhoenixRepository } from "@/services/phoenixRepository";
import {
  AcademicStageId,
  ApplicationStatus,
  CareerPrepProgress,
  CriterionScores,
  GuidanceMeeting,
  InterviewRecord,
  JobPosting,
  MentorshipRequest,
  PhoenixDatabase,
  ProjectDefinition,
  StudentProfile,
  UserRole,
} from "@/types/phoenix";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react";

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: "success" | "error" | "info";
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  institution?: string;
  location?: string;
  classOrYear?: string;
  stageId?: AcademicStageId;
  age?: number;
  primaryInterest?: string;
  childEmail?: string;
  relation?: string;
  companyName?: string;
  industry?: string;
}

interface PhoenixContextValue {
  db: PhoenixDatabase;
  session: DemoSession | null;
  isHydrated: boolean;
  syncStatus: "live" | "syncing" | "local";
  loginWithCredentials: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; role?: UserRole }>;
  registerAccount: (
    payload: RegisterPayload
  ) => Promise<{ ok: boolean; error?: string; role?: UserRole }>;
  quickLoginRole: (role: UserRole) => Promise<DemoSession | null>;
  logout: () => Promise<void>;
  refreshFromServer: () => Promise<void>;
  addToast: (toast: Omit<ToastMessage, "id">) => void;
  resetDemoData: () => void;
  importJsonData: (jsonText: string) => { ok: boolean; error?: string };
  exportJsonData: () => string;
  // Workflow actions
  toggleBookmark: (studentId: string, projectId: string) => void;
  startProject: (studentId: string, projectId: string) => void;
  toggleMilestone: (studentId: string, projectId: string, milestoneId: string) => void;
  saveOrSubmitProject: (params: {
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
  }) => void;
  reviewSubmission: (params: {
    studentProjectId: string;
    teacherId: string;
    teacherName: string;
    decision: "approved" | "returned";
    finalScore: number;
    adjustedScores?: CriterionScores;
    feedback: string;
  }) => void;
  assignProject: (params: {
    studentId: string;
    projectId: string;
    teacherId: string;
    deadline: string;
    note: string;
  }) => void;
  updateStudentProfile: (studentId: string, patch: Partial<StudentProfile>) => void;
  requestMentorship: (req: Omit<MentorshipRequest, "id" | "createdAt" | "status">) => void;
  createJob: (job: Omit<JobPosting, "id" | "createdAt" | "status">) => void;
  toggleJobStatus: (jobId: string, status: JobPosting["status"]) => void;
  updateApplicationStatus: (params: {
    jobId: string;
    candidateId: string;
    matchScore: number;
    status: ApplicationStatus;
    coverNote: string;
    recruiterNotes?: string;
  }) => void;
  scheduleInterview: (params: {
    applicationId: string;
    jobId: string;
    candidateId: string;
    companyName: string;
    jobTitle: string;
    scheduledFor: string;
    mode: InterviewRecord["mode"];
    interviewer: string;
    notes?: string;
  }) => void;
  updateInterviewStatus: (interviewId: string, status: InterviewRecord["status"], notes?: string) => void;
  scheduleGuidanceMeeting: (meeting: Omit<GuidanceMeeting, "id" | "status">) => void;
  completeGuidanceMeeting: (meetingId: string, summaryNotes: string) => void;
  createCustomProject: (project: Omit<ProjectDefinition, "id">) => void;
  addStudentRecord: (student: Omit<StudentProfile, "id">) => void;
  updateCareerPrep: (studentId: string, patch: Partial<CareerPrepProgress>) => void;
  markNotificationRead: (notifId: string) => void;
  dismissNotification: (notifId: string) => void;
  markAllNotificationsRead: (role: UserRole) => void;
}

const PhoenixContext = createContext<PhoenixContextValue | null>(null);

export function PhoenixProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<PhoenixDatabase>(() => PhoenixRepository.loadDatabase());
  const [session, setSession] = useState<DemoSession | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"live" | "syncing" | "local">("syncing");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const lastRevisionRef = useRef<number>(db.revision ?? 0);

  const refreshFromServer = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        revision?: number;
        db?: PhoenixDatabase;
      };
      if (data.ok && data.db) {
        lastRevisionRef.current = data.revision ?? data.db.revision ?? 1;
        setDb(data.db);
        if (typeof window !== "undefined") {
          window.localStorage.setItem("phoenix_ecosystem_db_v1", JSON.stringify(data.db));
        }
        setSyncStatus("live");
      }
    } catch {
      setSyncStatus("local");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const localSession = PhoenixRepository.loadSession();
    setSession(localSession);

    const bootstrap = async () => {
      try {
        const [meRes, dbRes] = await Promise.all([
          fetch("/api/auth/me", { cache: "no-store" }),
          fetch("/api/phoenix", { cache: "no-store" }),
        ]);

        if (!active) return;

        if (meRes.ok) {
          const meData = (await meRes.json()) as {
            authenticated?: boolean;
            session?: DemoSession | null;
          };
          if (meData.authenticated && meData.session) {
            PhoenixRepository.saveSessionDirect(meData.session);
            setSession(meData.session);
          }
        }

        if (dbRes.ok) {
          const dbData = (await dbRes.json()) as {
            ok?: boolean;
            revision?: number;
            db?: PhoenixDatabase;
          };
          if (dbData.ok && dbData.db) {
            lastRevisionRef.current = dbData.revision ?? dbData.db.revision ?? 1;
            setDb(dbData.db);
            window.localStorage.setItem("phoenix_ecosystem_db_v1", JSON.stringify(dbData.db));
            setSyncStatus("live");
          }
        }
      } catch {
        setSyncStatus("local");
      } finally {
        if (active) setIsHydrated(true);
      }
    };

    void bootstrap();

    // Real-time Server-Sent Events subscription + periodic resilience sync
    let es: EventSource | null = null;
    if (typeof window !== "undefined" && typeof EventSource !== "undefined") {
      es = new EventSource("/api/events");
      es.addEventListener("connected", () => {
        if (active) setSyncStatus("live");
      });
      es.addEventListener("db-updated", (ev) => {
        if (!active) return;
        try {
          const info = JSON.parse((ev as MessageEvent).data) as { revision?: number };
          if (!info.revision || info.revision > lastRevisionRef.current) {
            void refreshFromServer();
          }
        } catch {
          void refreshFromServer();
        }
      });
      es.onerror = () => {
        if (active) setSyncStatus("local");
      };
    }

    const pollInterval = setInterval(() => {
      if (active) void refreshFromServer();
    }, 8000);

    return () => {
      active = false;
      clearInterval(pollInterval);
      if (es) es.close();
    };
  }, [refreshFromServer]);

  const addToast = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const loginWithCredentials = useCallback(
    async (email: string, password: string) => {
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          session?: DemoSession;
          db?: PhoenixDatabase;
        };
        if (!res.ok || !data.ok || !data.session) {
          return { ok: false, error: data.error ?? "Invalid email or password." };
        }
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("phoenix_active_student_id");
        }
        PhoenixRepository.saveSessionDirect(data.session);
        setSession(data.session);
        if (data.db) {
          lastRevisionRef.current = data.db.revision ?? lastRevisionRef.current;
          setDb(data.db);
        }
        addToast({
          title: `Signed in as ${data.session.name}`,
          description: `Active portal: ${data.session.role.toUpperCase()}`,
          variant: "success",
        });
        return { ok: true, role: data.session.role };
      } catch {
        return { ok: false, error: "Network error while signing in." };
      }
    },
    [addToast]
  );

  const registerAccount = useCallback(
    async (payload: RegisterPayload) => {
      try {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          session?: DemoSession;
          db?: PhoenixDatabase;
        };
        if (!res.ok || !data.ok || !data.session) {
          return { ok: false, error: data.error ?? "Could not create account." };
        }
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("phoenix_active_student_id");
        }
        PhoenixRepository.saveSessionDirect(data.session);
        setSession(data.session);
        if (data.db) {
          lastRevisionRef.current = data.db.revision ?? lastRevisionRef.current;
          setDb(data.db);
          if (typeof window !== "undefined") {
            window.localStorage.setItem("phoenix_ecosystem_db_v1", JSON.stringify(data.db));
          }
        }
        addToast({
          title: `Account Created! Welcome, ${data.session.name}`,
          description: `Your real-time ${data.session.role} portal is ready.`,
          variant: "success",
        });
        return { ok: true, role: data.session.role };
      } catch {
        return { ok: false, error: "Network error while creating account." };
      }
    },
    [addToast]
  );

  const quickLoginRole = useCallback(
    async (role: UserRole) => {
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quickDemoRole: role }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          session?: DemoSession;
          db?: PhoenixDatabase;
        };
        if (res.ok && data.ok && data.session) {
          if (typeof window !== "undefined") {
            window.localStorage.removeItem("phoenix_active_student_id");
          }
          PhoenixRepository.saveSessionDirect(data.session);
          setSession(data.session);
          if (data.db) {
            setDb(data.db);
          }
          addToast({
            title: `Entered ${role.charAt(0).toUpperCase() + role.slice(1)} Portal`,
            description: `Signed in as ${data.session.name}`,
            variant: "success",
          });
          return data.session;
        }
      } catch {
        // Fallback to local demo account
      }
      const account = db.accounts.find((a) => a.role === role);
      if (!account) return null;
      const saved = PhoenixRepository.saveSession(account);
      setSession(saved);
      return saved;
    },
    [db.accounts, addToast]
  );

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors on sign out
    }
    PhoenixRepository.clearSession();
    if (typeof window !== "undefined") {
      window.localStorage.removeItem("phoenix_active_student_id");
    }
    setSession(null);
    addToast({ title: "Signed out cleanly", variant: "info" });
  }, [addToast]);

  const resetDemoData = useCallback(() => {
    const fresh = PhoenixRepository.resetDemoData();
    setDb(fresh);
    addToast({
      title: "Platform data reset",
      description: "Restored default Phoenix records across client & server.",
      variant: "info",
    });
  }, [addToast]);

  const importJsonData = useCallback(
    (jsonText: string) => {
      const res = PhoenixRepository.importDatabaseJson(jsonText);
      if (res.ok) {
        setDb(res.db);
        addToast({
          title: "JSON data imported",
          description: "Workspace state restored and synced.",
          variant: "success",
        });
        return { ok: true };
      }
      addToast({ title: "Import failed", description: res.error, variant: "error" });
      return { ok: false, error: res.error };
    },
    [addToast]
  );

  const exportJsonData = useCallback(() => {
    return PhoenixRepository.exportDatabaseJson(db);
  }, [db]);

  const toggleBookmark = useCallback((studentId: string, projectId: string) => {
    setDb((prev) => PhoenixRepository.toggleBookmark(prev, studentId, projectId));
  }, []);

  const startProject = useCallback(
    (studentId: string, projectId: string) => {
      setDb((prev) => PhoenixRepository.startProject(prev, studentId, projectId));
      addToast({ title: "Project added to your active workspace", variant: "success" });
    },
    [addToast]
  );

  const toggleMilestone = useCallback((studentId: string, projectId: string, milestoneId: string) => {
    setDb((prev) => PhoenixRepository.toggleMilestone(prev, studentId, projectId, milestoneId));
  }, []);

  const saveOrSubmitProject = useCallback(
    (params: {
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
    }) => {
      setDb((prev) => PhoenixRepository.saveProjectDraftOrSubmit(prev, params).db);
      addToast({
        title:
          params.mode === "draft"
            ? "Draft saved & synced"
            : "Submission evaluated by AI Engine",
        description:
          params.mode === "submit"
            ? "Provisional AI feedback is ready and sent to your teacher in real time."
            : "You can return anytime to finish and submit.",
        variant: "success",
      });
    },
    [addToast]
  );

  const reviewSubmission = useCallback(
    (params: {
      studentProjectId: string;
      teacherId: string;
      teacherName: string;
      decision: "approved" | "returned";
      finalScore: number;
      adjustedScores?: CriterionScores;
      feedback: string;
    }) => {
      setDb((prev) => PhoenixRepository.reviewSubmissionAsTeacher(prev, params));
      addToast({
        title:
          params.decision === "approved"
            ? "Submission Approved & Skills Updated"
            : "Submission Returned for Improvement",
        description:
          params.decision === "approved"
            ? "Student portfolio, skill levels, certificate, and parent report synced."
            : "Student has been notified with your revision feedback.",
        variant: params.decision === "approved" ? "success" : "info",
      });
    },
    [addToast]
  );

  const assignProject = useCallback(
    (params: {
      studentId: string;
      projectId: string;
      teacherId: string;
      deadline: string;
      note: string;
    }) => {
      setDb((prev) => PhoenixRepository.assignProjectToStudent(prev, params));
      addToast({
        title: "Project assigned successfully",
        description: "Student notified with deadline and instructions.",
        variant: "success",
      });
    },
    [addToast]
  );

  const updateStudentProfile = useCallback(
    (studentId: string, patch: Partial<StudentProfile>) => {
      setDb((prev) => PhoenixRepository.updateStudentProfile(prev, studentId, patch));
      addToast({ title: "Profile settings saved", variant: "success" });
    },
    [addToast]
  );

  const requestMentorship = useCallback(
    (req: Omit<MentorshipRequest, "id" | "createdAt" | "status">) => {
      setDb((prev) => PhoenixRepository.addMentorshipRequest(prev, req));
      addToast({
        title: "Mentorship request sent",
        description: "Industry mentor will review your topic shortly.",
        variant: "success",
      });
    },
    [addToast]
  );

  const createJob = useCallback(
    (job: Omit<JobPosting, "id" | "createdAt" | "status">) => {
      setDb((prev) => PhoenixRepository.createJobPosting(prev, job));
      addToast({ title: "Job posting published", variant: "success" });
    },
    [addToast]
  );

  const toggleJobStatus = useCallback((jobId: string, status: JobPosting["status"]) => {
    setDb((prev) => PhoenixRepository.toggleJobStatus(prev, jobId, status));
  }, []);

  const updateApplicationStatus = useCallback(
    (params: {
      jobId: string;
      candidateId: string;
      matchScore: number;
      status: ApplicationStatus;
      coverNote: string;
      recruiterNotes?: string;
    }) => {
      setDb((prev) => PhoenixRepository.applyOrShortlistCandidate(prev, params));
      addToast({
        title: `Candidate status: ${params.status.replace("_", " ")}`,
        variant: "success",
      });
    },
    [addToast]
  );

  const scheduleInterview = useCallback(
    (params: {
      applicationId: string;
      jobId: string;
      candidateId: string;
      companyName: string;
      jobTitle: string;
      scheduledFor: string;
      mode: InterviewRecord["mode"];
      interviewer: string;
      notes?: string;
    }) => {
      setDb((prev) => PhoenixRepository.scheduleInterview(prev, params));
      addToast({ title: "Interview scheduled", variant: "success" });
    },
    [addToast]
  );

  const updateInterviewStatus = useCallback(
    (interviewId: string, status: InterviewRecord["status"], notes?: string) => {
      setDb((prev) => PhoenixRepository.updateInterviewStatus(prev, interviewId, status, notes));
      addToast({ title: `Interview marked ${status}`, variant: "info" });
    },
    [addToast]
  );

  const scheduleGuidanceMeeting = useCallback(
    (meeting: Omit<GuidanceMeeting, "id" | "status">) => {
      setDb((prev) => PhoenixRepository.scheduleGuidanceMeeting(prev, meeting));
      addToast({ title: "Guidance meeting scheduled", variant: "success" });
    },
    [addToast]
  );

  const completeGuidanceMeeting = useCallback(
    (meetingId: string, summaryNotes: string) => {
      setDb((prev) => PhoenixRepository.completeGuidanceMeeting(prev, meetingId, summaryNotes));
      addToast({ title: "Guidance meeting notes saved", variant: "success" });
    },
    [addToast]
  );

  const createCustomProject = useCallback(
    (project: Omit<ProjectDefinition, "id">) => {
      setDb((prev) => PhoenixRepository.createCustomProject(prev, project));
      addToast({ title: "New project added to library", variant: "success" });
    },
    [addToast]
  );

  const addStudentRecord = useCallback(
    (student: Omit<StudentProfile, "id">) => {
      setDb((prev) => PhoenixRepository.addStudentRecord(prev, student));
      addToast({ title: "Student profile created", variant: "success" });
    },
    [addToast]
  );

  const updateCareerPrep = useCallback(
    (studentId: string, patch: Partial<CareerPrepProgress>) => {
      setDb((prev) => PhoenixRepository.updateCareerPrep(prev, studentId, patch));
      addToast({ title: "Career prep progress updated", variant: "success" });
    },
    [addToast]
  );

  const markNotificationRead = useCallback((notifId: string) => {
    setDb((prev) => PhoenixRepository.markNotificationRead(prev, notifId));
  }, []);

  const dismissNotification = useCallback((notifId: string) => {
    setDb((prev) => PhoenixRepository.dismissNotification(prev, notifId));
  }, []);

  const markAllNotificationsRead = useCallback((role: UserRole) => {
    setDb((prev) => PhoenixRepository.markAllNotificationsRead(prev, role));
  }, []);

  return (
    <PhoenixContext.Provider
      value={{
        db,
        session,
        isHydrated,
        syncStatus,
        loginWithCredentials,
        registerAccount,
        quickLoginRole,
        logout,
        refreshFromServer,
        addToast,
        resetDemoData,
        importJsonData,
        exportJsonData,
        toggleBookmark,
        startProject,
        toggleMilestone,
        saveOrSubmitProject,
        reviewSubmission,
        assignProject,
        updateStudentProfile,
        requestMentorship,
        createJob,
        toggleJobStatus,
        updateApplicationStatus,
        scheduleInterview,
        updateInterviewStatus,
        scheduleGuidanceMeeting,
        completeGuidanceMeeting,
        createCustomProject,
        addStudentRecord,
        updateCareerPrep,
        markNotificationRead,
        dismissNotification,
        markAllNotificationsRead,
      }}
    >
      {children}

      {/* Global Toast Container */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.22 }}
              className="pointer-events-auto rounded-xl border border-phoenix-200 bg-white/95 backdrop-blur-md p-3.5 shadow-card-hover flex items-start gap-3"
            >
              <div className="mt-0.5 shrink-0">
                {t.variant === "success" && <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
                {t.variant === "error" && <AlertTriangle className="h-5 w-5 text-rose-600" />}
                {t.variant === "info" && <Info className="h-5 w-5 text-phoenix-600" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-navy">{t.title}</p>
                {t.description && (
                  <p className="text-xs text-navy-600 mt-0.5 leading-relaxed">{t.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-navy-500 hover:text-navy p-0.5 rounded"
                aria-label="Dismiss notification"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </PhoenixContext.Provider>
  );
}

export function usePhoenix() {
  const ctx = useContext(PhoenixContext);
  if (!ctx) {
    throw new Error("usePhoenix must be used inside PhoenixProvider");
  }
  return ctx;
}
