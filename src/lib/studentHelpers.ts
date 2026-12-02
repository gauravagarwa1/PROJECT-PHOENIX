import { PhoenixDatabase, StudentProfile } from "@/types/phoenix";

const ACTIVE_PREVIEW_STUDENT_KEY = "phoenix_active_student_id";

export function getActiveStudent(db: PhoenixDatabase): StudentProfile {
  if (typeof window !== "undefined") {
    const savedId = window.localStorage.getItem(ACTIVE_PREVIEW_STUDENT_KEY);
    if (savedId) {
      const found = db.students.find((s) => s.id === savedId);
      if (found) return found;
    }
  }
  return db.students.find((s) => s.id === "stu-aarav") ?? db.students[0];
}

export function setActivePreviewStudentId(studentId: string): void {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(ACTIVE_PREVIEW_STUDENT_KEY, studentId);
  }
}
