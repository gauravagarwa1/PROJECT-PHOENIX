"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Filter, Lock, Search, Users, X } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

const STAGE_ORDER: Record<string, number> = {
  stage_1_6_8: 1,
  stage_2_9_10: 2,
  stage_3_11_12: 3,
  stage_4_graduation: 4,
  stage_5_career_prep: 5,
  stage_6_employment: 6,
};

export default function CounsellorStudentsPage() {
  const { db, updateStudentProfile } = usePhoenix();
  const [searchQuery, setSearchQuery] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [guidanceFilter, setGuidanceFilter] = useState("all");

  const [selectedId, setSelectedId] = useState(db.students[0]?.id ?? "");

  const availableClasses = useMemo(() => {
    const map = new Map<string, number>();
    db.students.forEach((s) => {
      const order = STAGE_ORDER[s.stageId] ?? 99;
      const existing = map.get(s.classOrYear);
      if (existing === undefined || order < existing) {
        map.set(s.classOrYear, order);
      }
    });
    return Array.from(map.entries())
      .sort((a, b) => (a[1] !== b[1] ? a[1] - b[1] : a[0].localeCompare(b[0])))
      .map(([cls]) => cls);
  }, [db.students]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.students.filter((st) => {
      if (classFilter !== "all" && st.classOrYear !== classFilter) return false;
      if (stageFilter !== "all" && st.stageId !== stageFilter) return false;
      if (guidanceFilter === "needs_guidance" && !st.needsGuidance) return false;
      if (guidanceFilter === "on_track" && st.needsGuidance) return false;
      if (q) {
        const hay = `${st.name} ${st.email} ${st.rollNumber ?? ""} ${st.classOrYear} ${st.section ?? ""} ${st.institution}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [db.students, searchQuery, classFilter, stageFilter, guidanceFilter]);

  const student =
    filteredStudents.find((s) => s.id === selectedId) ?? filteredStudents[0] ?? null;

  const [noteDraft, setNoteDraft] = useState(student?.privateCounsellorNotes ?? "");

  useEffect(() => {
    setNoteDraft(student?.privateCounsellorNotes ?? "");
  }, [student?.id, student?.privateCounsellorNotes]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    classFilter !== "all" ||
    stageFilter !== "all" ||
    guidanceFilter !== "all";

  const resetFilters = () => {
    setSearchQuery("");
    setClassFilter("all");
    setStageFilter("all");
    setGuidanceFilter("all");
    if (db.students[0]) {
      setSelectedId(db.students[0].id);
      setNoteDraft(db.students[0].privateCounsellorNotes ?? "");
    }
  };

  if (db.students.length === 0) {
    return (
      <PortalShell role="counsellor">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No assigned students yet"
          description="Learners assigned to your counselling profile will appear here."
        />
      </PortalShell>
    );
  }

  const handleSelect = (id: string) => {
    setSelectedId(id);
    const st = db.students.find((s) => s.id === id);
    setNoteDraft(st?.privateCounsellorNotes ?? "");
  };

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Confidential Counsellor View"
        title="Student Evidence Profiles"
        description="Review longitudinal project skills, interest patterns, and maintain private counselling notes (never exposed to parents or recruiters)."
      />

      {/* Search & Multi-Criteria Filter Bar */}
      <div className="rounded-2xl border border-phoenix-100 bg-white p-4 shadow-card space-y-3">
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label
              htmlFor="counsellor-student-search"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Search Students
            </label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-navy-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="counsellor-student-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, email, roll no, class, or school..."
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 pl-8 pr-3 py-2 text-xs text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
            </div>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="counsellor-class-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Class / Year
            </label>
            <select
              id="counsellor-class-filter"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Classes</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="counsellor-stage-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Stage
            </label>
            <select
              id="counsellor-stage-filter"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Stages</option>
              <option value="stage_1_6_8">Stage 1 (6–8)</option>
              <option value="stage_2_9_10">Stage 2 (9–10)</option>
              <option value="stage_3_11_12">Stage 3 (11–12)</option>
              <option value="stage_4_graduation">Stage 4 (Grad)</option>
              <option value="stage_5_career_prep">Stage 5 (Prep)</option>
              <option value="stage_6_employment">Stage 6 (Jobs)</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="counsellor-guidance-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Guidance Status
            </label>
            <select
              id="counsellor-guidance-filter"
              value={guidanceFilter}
              onChange={(e) => setGuidanceFilter(e.target.value)}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Students</option>
              <option value="needs_guidance">Needs Guidance</option>
              <option value="on_track">On Track</option>
            </select>
          </div>

          <div className="sm:col-span-1 flex justify-end">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-xl border border-phoenix-200 bg-phoenix-50 px-3 py-2 text-xs font-bold text-phoenix-700 hover:bg-phoenix-100 transition"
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
            Showing {filteredStudents.length} of {db.students.length} assigned students
          </span>
          {hasActiveFilters && <span>Filters active</span>}
        </div>
      </div>

      {!student ? (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="No matching students"
          description="Try clearing your search query or selecting another Class, Stage, or Guidance Status."
          action={
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
            >
              Reset Student Filters
            </button>
          }
        />
      ) : (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-2.5">
            {filteredStudents.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => handleSelect(st.id)}
                className={`w-full text-left rounded-2xl border p-4 transition ${
                  st.id === student.id
                    ? "border-phoenix-500 bg-phoenix-50 shadow-card"
                    : "border-phoenix-100 bg-white hover:bg-lavender-50"
                }`}
              >
                <div className="flex justify-between items-center gap-2">
                  <p className="text-sm font-bold text-navy">{st.name}</p>
                  {st.needsGuidance && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 shrink-0">
                      Needs Guidance
                    </span>
                  )}
                </div>
                <p className="text-xs text-navy-500 mt-0.5">
                  {st.classOrYear}
                  {st.section ? ` · Sec ${st.section}` : ""}
                  {st.rollNumber ? ` · ID: ${st.rollNumber}` : ""} ·{" "}
                  {st.completedProjectsCount} projects
                </p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 space-y-5">
            <HoverLiftCard className="p-6 space-y-4">
              <div>
                <h2 className="text-xl font-bold text-navy">{student.name}</h2>
                <p className="text-xs font-semibold text-phoenix-700">
                  {student.classOrYear}
                  {student.section ? ` · Sec ${student.section}` : ""}
                  {student.rollNumber ? ` · ID: ${student.rollNumber}` : ""} ·{" "}
                  {student.institution}
                </p>
                <p className="text-xs text-navy-600 mt-2">{student.bio}</p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="rounded-xl bg-lavender-50 p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase text-phoenix-700">Top Skills</h3>
                  {student.skills.slice(0, 5).map((sk) => (
                    <div key={sk.name} className="flex justify-between text-xs font-semibold text-navy">
                      <span>{sk.name}</span>
                      <span>{sk.level}%</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-xl bg-lavender-50 p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase text-phoenix-700">Interest Signals</h3>
                  {student.interests.map((i) => (
                    <div key={i.domain} className="flex justify-between text-xs font-semibold text-navy">
                      <span>{i.domain}</span>
                      <span>{i.score}% ({i.trend})</span>
                    </div>
                  ))}
                </div>
              </div>
            </HoverLiftCard>

            <HoverLiftCard className="p-6 space-y-3 border-phoenix-300">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-navy flex items-center gap-1.5">
                  <Lock className="h-4 w-4 text-phoenix-600" />
                  Private Counsellor Notes (Protected · Hidden from Parent &amp; Recruiter Portals)
                </h3>
              </div>
              <textarea
                rows={4}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Record confidential session reflections and student preferences..."
                className="w-full rounded-xl border border-phoenix-200 p-3 text-xs text-navy"
              />
              <button
                type="button"
                onClick={() =>
                  updateStudentProfile(student.id, { privateCounsellorNotes: noteDraft })
                }
                className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
              >
                Save Private Notes
              </button>
            </HoverLiftCard>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
