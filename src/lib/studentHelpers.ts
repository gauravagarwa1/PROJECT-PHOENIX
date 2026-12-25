import { DemoSession, PhoenixRepository } from "@/services/phoenixRepository";
import {
  CounsellorProfile,
  ParentProfile,
  PhoenixDatabase,
  StudentProfile,
  TeacherProfile,
} from "@/types/phoenix";

const ACTIVE_PREVIEW_STUDENT_KEY = "phoenix_active_student_id";

export function getActiveStudent(
  db: PhoenixDatabase,
  explicitSession?: DemoSession | null
): StudentProfile {
  if (typeof window !== "undefined") {
    const savedId = window.localStorage.getItem(ACTIVE_PREVIEW_STUDENT_KEY);
    if (savedId) {
      const found = db.students.find((s) => s.id === savedId);
      if (found) return found;
    }
  }
  const activeSession = explicitSession ?? PhoenixRepository.loadSession();
  if (activeSession?.role === "student") {
    const own = db.students.find((s) => s.id === activeSession.linkedProfileId);
    if (own) return own;
    if (!activeSession.isDemo) return db.students[0];
  }
  return db.students.find((s) => s.id === "stu-aarav") ?? db.students[0];
}

export function setActivePreviewStudentId(studentId: string): void {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(ACTIVE_PREVIEW_STUDENT_KEY, studentId);
    window.dispatchEvent(new Event("phoenix-active-student-change"));
  }
}

/**
 * Job Discovery starts from Class 12 onwards (Class 12 exploration preview +
 * Graduation/Career Prep/Employment full access). Learners below Class 12 never
 * see the Job Discovery option.
 */
export function canAccessJobDiscovery(
  student: Pick<StudentProfile, "stageId" | "classOrYear"> | null | undefined
): boolean {
  if (!student) return false;
  if (
    student.stageId === "stage_4_graduation" ||
    student.stageId === "stage_5_career_prep" ||
    student.stageId === "stage_6_employment"
  ) {
    return true;
  }
  if (student.stageId === "stage_3_11_12") {
    const normalized = student.classOrYear.trim().toLowerCase();
    return /\b12\b/.test(normalized) || normalized.includes("xii");
  }
  return false;
}

export function getActiveTeacher(
  db: PhoenixDatabase,
  explicitSession?: DemoSession | null
): TeacherProfile {
  const activeSession = explicitSession ?? PhoenixRepository.loadSession();
  if (activeSession?.role === "teacher") {
    const own = db.teachers.find((t) => t.id === activeSession.linkedProfileId);
    if (own) return own;
  }
  return db.teachers[0];
}

export function getActiveParent(
  db: PhoenixDatabase,
  explicitSession?: DemoSession | null
): ParentProfile {
  const activeSession = explicitSession ?? PhoenixRepository.loadSession();
  if (activeSession?.role === "parent") {
    const own = db.parents.find((p) => p.id === activeSession.linkedProfileId);
    if (own) return own;
  }
  return db.parents[0];
}

export function getActiveCounsellor(
  db: PhoenixDatabase,
  explicitSession?: DemoSession | null
): CounsellorProfile {
  const activeSession = explicitSession ?? PhoenixRepository.loadSession();
  if (activeSession?.role === "counsellor") {
    const own = db.counsellors.find((c) => c.id === activeSession.linkedProfileId);
    if (own) return own;
  }
  return db.counsellors[0];
}
