"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { StudentProfile } from "@/types/phoenix";

export default function TeacherStudentsPage() {
  const { db } = usePhoenix();
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [inspectStudent, setInspectStudent] = useState<StudentProfile | null>(null);

  const availableClasses = useMemo(
    () => Array.from(new Set(db.students.map((s) => s.classOrYear))),
    [db.students]
  );

  const filtered = db.students.filter((s) => {
    if (classFilter !== "all" && s.classOrYear !== classFilter) return false;
    if (stageFilter !== "all" && s.stageId !== stageFilter) return false;
    return `${s.name} ${s.email} ${s.rollNumber ?? ""} ${s.classOrYear} ${s.section ?? ""} ${s.institution}`
      .toLowerCase()
      .includes(search.toLowerCase());
  });

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge="Student Progress Roster"
        title="Student Management"
        description="Inspect project completion, emerging interests, and skill verification across your students."
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="h-4 w-4 text-navy-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search students by name, email, or class..."
            className="w-full rounded-xl border border-phoenix-200 bg-white pl-10 pr-4 py-2.5 text-xs font-medium text-navy"
          />
        </div>
        <select
          aria-label="Filter students by class or year"
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-2.5 text-xs font-semibold text-navy"
        >
          <option value="all">All Classes</option>
          {availableClasses.map((cls) => (
            <option key={cls} value={cls}>
              {cls}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter students by academic stage"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-2.5 text-xs font-semibold text-navy"
        >
          <option value="all">All Stages</option>
          <option value="stage_1_6_8">Stage 1 (Class 6–8)</option>
          <option value="stage_2_9_10">Stage 2 (Class 9–10)</option>
          <option value="stage_3_11_12">Stage 3 (Class 11–12)</option>
          <option value="stage_4_graduation">Stage 4 (Graduation)</option>
          <option value="stage_5_career_prep">Stage 5 (Career Prep)</option>
          <option value="stage_6_employment">Stage 6 (Employment)</option>
        </select>
        {(search !== "" || classFilter !== "all" || stageFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setClassFilter("all");
              setStageFilter("all");
            }}
            className="rounded-xl border border-phoenix-200 bg-phoenix-50 px-3 py-2 text-xs font-bold text-phoenix-700 hover:bg-phoenix-100"
          >
            Reset ({filtered.length}/{db.students.length})
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="No matching students"
          description="Try clearing the search query or selecting another Academic Stage."
        />
      ) : (
      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((st) => (
          <HoverLiftCard key={st.id} className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-navy">{st.name}</h3>
                <p className="text-xs font-semibold text-phoenix-700">
                  {st.classOrYear}
                  {st.section ? ` · Sec ${st.section}` : ""}
                  {st.rollNumber ? ` · Roll ${st.rollNumber}` : ""} · {st.institution}
                </p>
              </div>
              <Users className="h-4 w-4 text-phoenix-600" />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-navy-600">
                <span>Overall Progress</span>
                <span>{st.overallProgress}%</span>
              </div>
              <AnimatedProgressBar value={st.overallProgress} heightClass="h-2" />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {st.skills.slice(0, 3).map((sk) => (
                <span key={sk.name} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                  {sk.name} ({sk.level}%)
                </span>
              ))}
            </div>

            <div className="pt-2 border-t border-phoenix-100 flex items-center justify-between">
              <span className="text-xs text-navy-500">{st.completedProjectsCount} completed</span>
              <button
                type="button"
                onClick={() => setInspectStudent(st)}
                className="text-xs font-bold text-phoenix-700 hover:underline"
              >
                Inspect Progress →
              </button>
            </div>
          </HoverLiftCard>
        ))}
      </div>
      )}

      <ModalShell
        open={Boolean(inspectStudent)}
        onClose={() => setInspectStudent(null)}
        title={inspectStudent?.name ?? ""}
        subtitle={`${inspectStudent?.classOrYear ?? ""}${inspectStudent?.section ? ` · Sec ${inspectStudent.section}` : ""}${inspectStudent?.rollNumber ? ` · ID: ${inspectStudent.rollNumber}` : ""} · ${inspectStudent?.institution ?? ""}`}
        maxWidth="max-w-2xl"
      >
        {inspectStudent && (
          <div className="space-y-5 text-xs">
            <p className="text-sm text-navy-700">{inspectStudent.bio}</p>
            <div>
              <h4 className="font-bold uppercase tracking-wider text-phoenix-700 mb-2">
                Demonstrated Skills
              </h4>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {inspectStudent.skills.map((sk) => (
                  <div key={sk.name} className="rounded-xl bg-lavender-50 p-2.5 flex justify-between font-semibold text-navy">
                    <span>{sk.name}</span>
                    <span className="text-phoenix-700">{sk.level}%</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Link
                href="/teacher/assignments"
                className="rounded-xl bg-phoenix-gradient px-4 py-2 font-bold text-white"
              >
                Assign Project to {inspectStudent.name}
              </Link>
            </div>
          </div>
        )}
      </ModalShell>
    </PortalShell>
  );
}
