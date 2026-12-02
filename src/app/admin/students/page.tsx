"use client";

import React, { useState } from "react";
import { UserPlus } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { AcademicStageId } from "@/types/phoenix";

export default function AdminStudentsPage() {
  const { db, addStudentRecord } = usePhoenix();
  const [openAdd, setOpenAdd] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [classOrYear, setClassOrYear] = useState("Class 9");
  const [stageId, setStageId] = useState<AcademicStageId>("stage_2_9_10");
  const [age, setAge] = useState(14);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const isAdult = stageId === "stage_4_graduation" || stageId === "stage_5_career_prep" || stageId === "stage_6_employment";
    addStudentRecord({
      name,
      email,
      classOrYear,
      stageId,
      age,
      isAdultEligibleForRecruitment: isAdult && age >= 18,
      consentToRecruiterDiscovery: false,
      institution: "Phoenix International School",
      bio: "Newly enrolled Phoenix learner.",
      location: "Bengaluru, India",
      teacherIds: ["tea-meera"],
      interests: [{ domain: "Science", score: 75, projectsCompleted: 0, trend: "emerging" }],
      skills: [{ name: "Critical Thinking", category: "Analytical", level: 65, verifiedCount: 0, lastUpdated: "2026-12-01" }],
      completedProjectsCount: 0,
      overallProgress: 20,
      streakDays: 1,
      badges: ["New Explorer"],
      timeline: [],
    });
    setName("");
    setEmail("");
    setOpenAdd(false);
  };

  return (
    <PortalShell role="admin">
      <PageHeader
        badge="Directory"
        title="Institution Student Management"
        description="Manage enrolled learners from Class 6 through Graduation, with automatic child-safety isolation."
        actions={
          <button
            type="button"
            onClick={() => setOpenAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            <UserPlus className="h-4 w-4" /> Enroll Student
          </button>
        }
      />

      <HoverLiftCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-lavender-50 border-b border-phoenix-100 text-navy-600 uppercase">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Class / Year</th>
                <th className="px-4 py-3">Institution</th>
                <th className="px-4 py-3">Completed</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Recruiter Visibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-phoenix-100">
              {db.students.map((st) => (
                <tr key={st.id} className="hover:bg-lavender-50/40">
                  <td className="px-4 py-3 font-bold text-navy">
                    {st.name}
                    <div className="text-[11px] font-normal text-navy-500">{st.email}</div>
                  </td>
                  <td className="px-4 py-3">{st.classOrYear}</td>
                  <td className="px-4 py-3 text-navy-600">{st.institution}</td>
                  <td className="px-4 py-3 font-semibold">{st.completedProjectsCount}</td>
                  <td className="px-4 py-3 font-bold text-phoenix-700">{st.overallProgress}%</td>
                  <td className="px-4 py-3">
                    {st.isAdultEligibleForRecruitment ? (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                        {st.consentToRecruiterDiscovery ? "Adult Opted-In" : "Adult Opted-Out"}
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        Blocked (Minor)
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </HoverLiftCard>

      <ModalShell open={openAdd} onClose={() => setOpenAdd(false)} title="Enroll New Student">
        <form onSubmit={handleAdd} className="space-y-3 text-xs">
          <div>
            <label className="block font-bold text-navy mb-1">Full Name</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
          </div>
          <div>
            <label className="block font-bold text-navy mb-1">Email</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-navy mb-1">Class / Year</label>
              <input required value={classOrYear} onChange={(e) => setClassOrYear(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Age</label>
              <input type="number" required value={age} onChange={(e) => setAge(Number(e.target.value))} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="block font-bold text-navy mb-1">Stage</label>
            <select value={stageId} onChange={(e) => setStageId(e.target.value as AcademicStageId)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2">
              <option value="stage_1_6_8">Stage 1 (Class 6–8)</option>
              <option value="stage_2_9_10">Stage 2 (Class 9–10)</option>
              <option value="stage_3_11_12">Stage 3 (Class 11–12)</option>
              <option value="stage_4_graduation">Stage 4 (Graduation)</option>
            </select>
          </div>
          <button type="submit" className="w-full rounded-xl bg-phoenix-gradient py-2.5 font-bold text-white">
            Create Student Record
          </button>
        </form>
      </ModalShell>
    </PortalShell>
  );
}
