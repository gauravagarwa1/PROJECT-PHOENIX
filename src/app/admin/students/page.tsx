"use client";

import React, { useMemo, useState } from "react";
import { Filter, Search, UserPlus, X } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { AcademicStageId } from "@/types/phoenix";

export default function AdminStudentsPage() {
  const { db, addStudentRecord } = usePhoenix();
  const [openAdd, setOpenAdd] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [visibilityFilter, setVisibilityFilter] = useState<string>("all");

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.students.filter((st) => {
      if (stageFilter !== "all" && st.stageId !== stageFilter) return false;
      if (visibilityFilter === "minor" && st.isAdultEligibleForRecruitment) return false;
      if (
        visibilityFilter === "opted_in" &&
        !(st.isAdultEligibleForRecruitment && st.consentToRecruiterDiscovery)
      ) {
        return false;
      }
      if (
        visibilityFilter === "opted_out" &&
        !(st.isAdultEligibleForRecruitment && !st.consentToRecruiterDiscovery)
      ) {
        return false;
      }
      if (q) {
        const hay = `${st.name} ${st.email} ${st.rollNumber ?? ""} ${st.classOrYear} ${st.section ?? ""} ${st.institution}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [db.students, searchQuery, stageFilter, visibilityFilter]);

  const hasActiveFilters =
    searchQuery.trim() !== "" || stageFilter !== "all" || visibilityFilter !== "all";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [classOrYear, setClassOrYear] = useState("Class 9");
  const [section, setSection] = useState("");
  const [stageId, setStageId] = useState<AcademicStageId>("stage_2_9_10");
  const [age, setAge] = useState(14);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const isAdult = stageId === "stage_4_graduation" || stageId === "stage_5_career_prep" || stageId === "stage_6_employment";
    addStudentRecord({
      name,
      email,
      ...(rollNumber.trim() ? { rollNumber: rollNumber.trim() } : {}),
      classOrYear,
      ...(section.trim() ? { section: section.trim() } : {}),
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
    setRollNumber("");
    setSection("");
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

      <div className="rounded-2xl border border-phoenix-100 bg-white p-4 shadow-card space-y-3">
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-5">
            <label
              htmlFor="admin-student-search"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Search Students
            </label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-navy-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="admin-student-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, email, roll no, class, section, or institution..."
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 pl-8 pr-3 py-2 text-xs text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
            </div>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="admin-stage-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Academic Stage
            </label>
            <select
              id="admin-stage-filter"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Stages</option>
              <option value="stage_1_6_8">Stage 1 (Class 6–8)</option>
              <option value="stage_2_9_10">Stage 2 (Class 9–10)</option>
              <option value="stage_3_11_12">Stage 3 (Class 11–12)</option>
              <option value="stage_4_graduation">Stage 4 (Graduation)</option>
              <option value="stage_5_career_prep">Stage 5 (Career Prep)</option>
              <option value="stage_6_employment">Stage 6 (Employment)</option>
            </select>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="admin-visibility-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Recruiter Visibility
            </label>
            <select
              id="admin-visibility-filter"
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value)}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Visibility States</option>
              <option value="minor">Blocked (Minor)</option>
              <option value="opted_in">Adult Opted-In</option>
              <option value="opted_out">Adult Opted-Out</option>
            </select>
          </div>

          <div className="sm:col-span-1 flex justify-end">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStageFilter("all");
                  setVisibilityFilter("all");
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-phoenix-200 bg-phoenix-50 px-3 py-2 text-xs font-bold text-phoenix-700 hover:bg-phoenix-100 transition"
                title="Clear all filters"
              >
                <X className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-navy-500 pt-1 border-t border-phoenix-50">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Filter className="h-3 w-3 text-phoenix-600" />
            Showing {filteredStudents.length} of {db.students.length} enrolled students
          </span>
          {hasActiveFilters && <span>Filters active</span>}
        </div>
      </div>

      {filteredStudents.length === 0 ? (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="No matching students found"
          description="Try clearing your search query or selecting a different Academic Stage or Visibility filter."
          action={
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStageFilter("all");
                setVisibilityFilter("all");
              }}
              className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
            >
              Reset Student Filters
            </button>
          }
        />
      ) : (
      <HoverLiftCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-lavender-50 border-b border-phoenix-100 text-navy-600 uppercase">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">ID / Roll No</th>
                <th className="px-4 py-3">Class &amp; Section</th>
                <th className="px-4 py-3">Institution</th>
                <th className="px-4 py-3">Completed</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Recruiter Visibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-phoenix-100">
              {filteredStudents.map((st) => (
                <tr key={st.id} className="hover:bg-lavender-50/40">
                  <td className="px-4 py-3 font-bold text-navy">
                    {st.name}
                    <div className="text-[11px] font-normal text-navy-500">{st.email}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-navy-700">
                    {st.rollNumber || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {st.classOrYear}
                    {st.section ? (
                      <span className="ml-1.5 rounded bg-lavender-100 px-1.5 py-0.5 text-[10px] font-semibold text-phoenix-800">
                        Sec {st.section}
                      </span>
                    ) : null}
                  </td>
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
      )}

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
              <label className="block font-bold text-navy mb-1">Student ID / Roll No</label>
              <input value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} placeholder="e.g., PHX-104" className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Section</label>
              <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="e.g., A" className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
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
