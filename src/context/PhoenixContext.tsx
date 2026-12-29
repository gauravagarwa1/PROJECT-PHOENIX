"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createClientInitialDatabase } from "@/lib/emptyDatabase";
import {
  clearClientSession,
  DemoSession,
  exportDatabaseJsonText,
  importDatabaseJsonText,
  saveClientDatabaseCache,
  saveClientSessionDirect,
} from "@/lib/clientSession";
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
  adminInviteCode?: string;
  rollNumber?: string;
  classOrYear?: string;
  section?: string;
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
  persistenceBackend: string;
  aiEngineMode: string;
  loginWithCredentials: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; role?: UserRole; verificationRequired?: boolean; verificationUrl?: string }>;
  registerAccount: (
    payload: RegisterPayload
  ) => Promise<{ ok: boolean; error?: string; role?: UserRole; verificationRequired?: boolean; verificationUrl?: string }>;
  quickLoginRole: (role: UserRole) => Promise<DemoSession | null>;
  logout: () => Promise<void>;
  refreshFromServer: () => Promise<void>;
  addToast: (toast: Omit<ToastMessage, "id">) => void;
  resetDemoData: () => void;
  importJsonData: (jsonText: string) => { ok: boolean; error?: string };
  exportJsonData: () => string;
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
  sendParentTeacherMessage: (params: {
    studentId: string;
    teacherId: string;
    parentId?: string;
    subject: string;
    message: string;
  }) => Promise<boolean>;
  markParentTeacherMessageRead: (messageId: string) => void;
}

const PhoenixContext = createContext<PhoenixContextValue | null>(null);

export function PhoenixProvider({ children }: { children: React.ReactNode }) {
  // Start with a zero-secret curriculum catalog skeleton so SSR and client initial render avoid React #418 and never bundle demo passwords or student PII
  const [db, setDb] = useState<PhoenixDatabase>(() => createClientInitialDatabase());
  const [session, setSession] = useState<DemoSession | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"live" | "syncing" | "local">("syncing");
  const [persistenceBackend, setPersistenceBackend] = useState<string>("checking");
  const [aiEngineMode, setAiEngineMode] = useState<string>("deterministic_fallback");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const lastRevisionRef = useRef<number>(db.revision ?? 0);

  const addToast = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshFromServer = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix", { cache: "no-store" });
      if (res.status === 401) {
        setSyncStatus("local");
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        revision?: number;
        db?: PhoenixDatabase;
      };
      if (data.ok && data.db) {
        lastRevisionRef.current = data.revision ?? data.db.revision ?? 1;
        setDb(data.db);
        saveClientDatabaseCache(data.db);
        setSyncStatus("live");
      }
    } catch {
      setSyncStatus("local");
    }
  }, []);

  const sendScopedOperation = useCallback(
    async (body: Record<string, unknown>, onSuccessToast?: Omit<ToastMessage, "id">) => {
      try {
        const res = await fetch("/api/phoenix", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          revision?: number;
          db?: PhoenixDatabase;
        };
        if (!res.ok || !data.ok || !data.db) {
          addToast({
            title: "Action could not be completed",
            description: data.error ?? `Server returned ${res.status}`,
            variant: "error",
          });
          return false;
        }
        lastRevisionRef.current = data.revision ?? data.db.revision ?? lastRevisionRef.current;
        setDb(data.db);
        saveClientDatabaseCache(data.db);
        setSyncStatus("live");
        if (onSuccessToast) addToast(onSuccessToast);
        return true;
      } catch {
        addToast({
          title: "Network error",
          description: "Unable to reach server persistence endpoint.",
          variant: "error",
        });
        return false;
      }
    },
    [addToast]
  );

  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      try {
        const [phoenixRes, healthRes] = await Promise.all([
          fetch("/api/phoenix", { cache: "no-store" }),
          fetch("/api/health", { cache: "no-store" }),
        ]);

        if (!active) return;

        if (healthRes.ok) {
          const h = (await healthRes.json()) as {
            persistenceBackend?: string;
            aiEngineMode?: string;
          };
          if (h.persistenceBackend) setPersistenceBackend(h.persistenceBackend);
          if (h.aiEngineMode) setAiEngineMode(h.aiEngineMode);
        }

        if (phoenixRes.ok) {
          const data = (await phoenixRes.json()) as {
            ok?: boolean;
            revision?: number;
            session?: DemoSession | null;
            db?: PhoenixDatabase;
          };
          if (data.ok && data.session && data.db) {
            lastRevisionRef.current = data.revision ?? data.db.revision ?? 1;
            saveClientSessionDirect(data.session);
            saveClientDatabaseCache(data.db);
            setSession(data.session);
            setDb(data.db);
            setSyncStatus("live");
          } else {
            clearClientSession();
            setSession(null);
            setSyncStatus("local");
          }
        } else {
          clearClientSession();
          setSession(null);
          setSyncStatus("local");
        }
      } catch {
        setSyncStatus("local");
      } finally {
        if (active) setIsHydrated(true);
      }
    };

    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  // Open SSE real-time stream ONLY when authenticated
  useEffect(() => {
    if (!session) return;
    let active = true;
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
      if (
        active &&
        (typeof document === "undefined" || document.visibilityState === "visible")
      ) {
        void refreshFromServer();
      }
    }, 30000);

    return () => {
      active = false;
      clearInterval(pollInterval);
      if (es) es.close();
    };
  }, [session, refreshFromServer]);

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
        saveClientSessionDirect(data.session);
        setSession(data.session);
        if (data.db) {
          lastRevisionRef.current = data.db.revision ?? lastRevisionRef.current;
          setDb(data.db);
          saveClientDatabaseCache(data.db);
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
          verificationRequired?: boolean;
          developmentVerificationUrl?: string;
        };
        if (res.ok && data.ok && data.verificationRequired) {
          return { ok: true, verificationRequired: true, verificationUrl: data.developmentVerificationUrl };
        }
        if (!res.ok || !data.ok || !data.session) {
          return { ok: false, error: data.error ?? "Could not create account." };
        }
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("phoenix_active_student_id");
        }
        saveClientSessionDirect(data.session);
        setSession(data.session);
        if (data.db) {
          lastRevisionRef.current = data.db.revision ?? lastRevisionRef.current;
          setDb(data.db);
          saveClientDatabaseCache(data.db);
        }
        addToast({
          title: `Account Created! Welcome, ${data.session.name}`,
          description: `Your ${data.session.role} portal is ready.`,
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
          error?: string;
          session?: DemoSession;
          db?: PhoenixDatabase;
        };
        if (!res.ok || !data.ok || !data.session) {
          addToast({
            title: "Demo login unavailable",
            description: data.error ?? "Sign in with a registered account.",
            variant: "error",
          });
          return null;
        }
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("phoenix_active_student_id");
        }
        saveClientSessionDirect(data.session);
        setSession(data.session);
        if (data.db) {
          setDb(data.db);
          saveClientDatabaseCache(data.db);
        }
        addToast({
          title: `Entered ${role.charAt(0).toUpperCase() + role.slice(1)} Portal`,
          description: `Signed in as ${data.session.name}`,
          variant: "success",
        });
        return data.session;
      } catch {
        return null;
      }
    },
    [addToast]
  );

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors on sign out
    }
    clearClientSession();
    if (typeof window !== "undefined") {
      window.localStorage.removeItem("phoenix_active_student_id");
    }
    setDb(createClientInitialDatabase());
    setSession(null);
    addToast({ title: "Signed out & session revoked", variant: "info" });
  }, [addToast]);

  const resetDemoData = useCallback(() => {
    void sendScopedOperation(
      { action: "reset" },
      {
        title: "Platform data reset",
        description: "Restored default Phoenix records.",
        variant: "info",
      }
    );
  }, [sendScopedOperation]);

  const importJsonData = useCallback(
    (jsonText: string) => {
      const res = importDatabaseJsonText(jsonText);
      if (res.ok) {
        setDb(res.db);
        addToast({
          title: "JSON preview imported locally",
          description: "Local cache updated (server records remain protected).",
          variant: "info",
        });
        return { ok: true };
      }
      addToast({ title: "Import failed", description: res.error, variant: "error" });
      return { ok: false, error: res.error };
    },
    [addToast]
  );

  const exportJsonData = useCallback(() => {
    return exportDatabaseJsonText(db);
  }, [db]);

  const toggleBookmark = useCallback(
    (studentId: string, projectId: string) => {
      void sendScopedOperation({ action: "toggle_bookmark", studentId, projectId });
    },
    [sendScopedOperation]
  );

  const startProject = useCallback(
    (studentId: string, projectId: string) => {
      void sendScopedOperation(
        { action: "start_project", studentId, projectId },
        { title: "Project added to your active workspace", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const toggleMilestone = useCallback(
    (studentId: string, projectId: string, milestoneId: string) => {
      void sendScopedOperation({
        action: "toggle_milestone",
        studentId,
        projectId,
        milestoneId,
      });
    },
    [sendScopedOperation]
  );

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
      void sendScopedOperation(
        { action: "save_or_submit", ...params },
        {
          title:
            params.mode === "draft"
              ? "Draft saved to server"
              : "Submission evaluated & sent to teacher",
          description:
            params.mode === "submit"
              ? "Provisional AI feedback is ready and awaits human teacher approval."
              : "You can return anytime to finish and submit.",
          variant: "success",
        }
      );
    },
    [sendScopedOperation]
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
      void sendScopedOperation(
        {
          action: "teacher_review",
          studentProjectId: params.studentProjectId,
          decision: params.decision,
          finalScore: params.finalScore,
          adjustedScores: params.adjustedScores,
          feedback: params.feedback,
        },
        {
          title:
            params.decision === "approved"
              ? "Submission Approved & Verified Skills Updated"
              : "Submission Returned for Improvement",
          description:
            params.decision === "approved"
              ? "Student portfolio, skill levels, certificate, and parent report synced."
              : "Student notified with your revision feedback.",
          variant: params.decision === "approved" ? "success" : "info",
        }
      );
    },
    [sendScopedOperation]
  );

  const assignProject = useCallback(
    (params: {
      studentId: string;
      projectId: string;
      teacherId: string;
      deadline: string;
      note: string;
    }) => {
      void sendScopedOperation(
        {
          action: "teacher_assign",
          studentId: params.studentId,
          projectId: params.projectId,
          deadline: params.deadline,
          note: params.note,
        },
        {
          title: "Project assigned successfully",
          description: "Student notified with deadline and instructions.",
          variant: "success",
        }
      );
    },
    [sendScopedOperation]
  );

  const updateStudentProfile = useCallback(
    (studentId: string, patch: Partial<StudentProfile>) => {
      void sendScopedOperation(
        { action: "update_student_profile", studentId, patch },
        { title: "Profile & privacy settings saved", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const requestMentorship = useCallback(
    (req: Omit<MentorshipRequest, "id" | "createdAt" | "status">) => {
      void sendScopedOperation(
        { action: "request_mentorship", ...req },
        {
          title: "Mentorship request sent",
          description: "Industry mentor will review your topic shortly.",
          variant: "success",
        }
      );
    },
    [sendScopedOperation]
  );

  const createJob = useCallback(
    (job: Omit<JobPosting, "id" | "createdAt" | "status">) => {
      void sendScopedOperation(
        { action: "create_job", job },
        { title: "Job posting published", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const toggleJobStatus = useCallback(
    (jobId: string, status: JobPosting["status"]) => {
      void sendScopedOperation({ action: "toggle_job_status", jobId, status });
    },
    [sendScopedOperation]
  );

  const updateApplicationStatus = useCallback(
    (params: {
      jobId: string;
      candidateId: string;
      matchScore: number;
      status: ApplicationStatus;
      coverNote: string;
      recruiterNotes?: string;
    }) => {
      void sendScopedOperation(
        { action: "update_application", ...params },
        {
          title: `Application status: ${params.status.replace("_", " ")}`,
          variant: "success",
        }
      );
    },
    [sendScopedOperation]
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
      void sendScopedOperation(
        { action: "schedule_interview", ...params },
        { title: "Interview scheduled", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const updateInterviewStatus = useCallback(
    (interviewId: string, status: InterviewRecord["status"], notes?: string) => {
      void sendScopedOperation(
        { action: "update_interview", interviewId, status, notes },
        { title: `Interview marked ${status}`, variant: "info" }
      );
    },
    [sendScopedOperation]
  );

  const scheduleGuidanceMeeting = useCallback(
    (meeting: Omit<GuidanceMeeting, "id" | "status">) => {
      void sendScopedOperation(
        {
          action: "schedule_meeting",
          studentId: meeting.studentId,
          title: meeting.title,
          scheduledDate: meeting.scheduledDate,
          focusArea: meeting.focusArea,
        },
        { title: "Guidance meeting scheduled", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const completeGuidanceMeeting = useCallback(
    (meetingId: string, summaryNotes: string) => {
      void sendScopedOperation(
        { action: "complete_meeting", meetingId, summaryNotes },
        { title: "Guidance meeting notes saved", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const createCustomProject = useCallback(
    (project: Omit<ProjectDefinition, "id">) => {
      void sendScopedOperation(
        { action: "create_custom_project", project },
        { title: "New project added to library", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const addStudentRecord = useCallback(
    (student: Omit<StudentProfile, "id">) => {
      void sendScopedOperation(
        { action: "add_student_record", student },
        { title: "Student profile created", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const updateCareerPrep = useCallback(
    (studentId: string, patch: Partial<CareerPrepProgress>) => {
      void sendScopedOperation(
        { action: "update_career_prep", studentId, patch },
        { title: "Career prep progress updated", variant: "success" }
      );
    },
    [sendScopedOperation]
  );

  const markNotificationRead = useCallback(
    (notifId: string) => {
      void sendScopedOperation({ action: "mark_notif_read", notifId });
    },
    [sendScopedOperation]
  );

  const dismissNotification = useCallback(
    (notifId: string) => {
      void sendScopedOperation({ action: "dismiss_notif", notifId });
    },
    [sendScopedOperation]
  );

  const markAllNotificationsRead = useCallback(
    (_role: UserRole) => {
      void _role;
      void sendScopedOperation({ action: "mark_all_notifs_read" });
    },
    [sendScopedOperation]
  );

  const sendParentTeacherMessage = useCallback(
    async (params: {
      studentId: string;
      teacherId: string;
      parentId?: string;
      subject: string;
      message: string;
    }) => {
      return sendScopedOperation(
        { action: "send_parent_teacher_message", ...params },
        {
          title: "Message sent",
          description: "Your message was delivered and saved.",
          variant: "success",
        }
      );
    },
    [sendScopedOperation]
  );

  const markParentTeacherMessageRead = useCallback(
    (messageId: string) => {
      void sendScopedOperation({
        action: "mark_parent_teacher_message_read",
        messageId,
      });
    },
    [sendScopedOperation]
  );

  return (
    <PhoenixContext.Provider
      value={{
        db,
        session,
        isHydrated,
        syncStatus,
        persistenceBackend,
        aiEngineMode,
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
        sendParentTeacherMessage,
        markParentTeacherMessageRead,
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
