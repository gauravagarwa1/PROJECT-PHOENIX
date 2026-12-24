"use client";

import React, { useMemo, useState } from "react";
import { Filter, GraduationCap, Layers, TrendingUp, Users, X } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, MetricCard, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

const STAGE_ORDER: Record<string, number> = {
  stage_1_6_8: 1,
  stage_2_9_10: 2,
  stage_3_11_12: 3,
  stage_4_graduation: 4,
  stage_5_career_prep: 5,
  stage_6_employment: 6,
};

export default function TeacherAnalyticsPage() {
  const { db } = usePhoenix();
  const [classFilter, setClassFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");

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

  const availableSections = useMemo(() => {
    const set = new Set<string>();
    db.students.forEach((s) => {
      if (classFilter !== "all" && s.classOrYear !== classFilter) return;
      if (s.section?.trim()) set.add(s.section.trim());
    });
    return Array.from(set).sort();
  }, [db.students, classFilter]);

  const filteredStudents = useMemo(() => {
    return db.students.filter((s) => {
      if (stageFilter !== "all" && s.stageId !== stageFilter) return false;
      if (classFilter !== "all" && s.classOrYear !== classFilter) return false;
      if (sectionFilter !== "all" && (s.section?.trim() ?? "") !== sectionFilter) return false;
      return true;
    });
  }, [db.students, stageFilter, classFilter, sectionFilter]);

  const filteredStudentIds = useMemo(
    () => new Set(filteredStudents.map((s) => s.id)),
    [filteredStudents]
  );

  const filteredSubmissions = useMemo(
    () => db.studentProjects.filter((sp) => filteredStudentIds.has(sp.studentId)),
    [db.studentProjects, filteredStudentIds]
  );

  const studentProgressData = filteredStudents.map((s) => ({
    name: s.name.split(" ")[0],
    fullName: s.name,
    classOrYear: s.classOrYear,
    progress: s.overallProgress,
    completed: s.completedProjectsCount,
  }));

  const domainCounts = new Map<string, number>();
  filteredSubmissions.forEach((sp) => {
    const pr = db.projects.find((p) => p.id === sp.projectId);
    if (pr) {
      domainCounts.set(pr.domain, (domainCounts.get(pr.domain) ?? 0) + 1);
    }
  });
  const domainData = Array.from(domainCounts.entries()).map(([domain, count]) => ({
    domain,
    projects: count,
  }));

  const classWiseSummary = useMemo(() => {
    const groups = new Map<
      string,
      { classOrYear: string; count: number; progressSum: number; completedSum: number; order: number }
    >();
    db.students.forEach((s) => {
      if (stageFilter !== "all" && s.stageId !== stageFilter) return;
      const prev = groups.get(s.classOrYear) ?? {
        classOrYear: s.classOrYear,
        count: 0,
        progressSum: 0,
        completedSum: 0,
        order: STAGE_ORDER[s.stageId] ?? 99,
      };
      prev.count += 1;
      prev.progressSum += s.overallProgress;
      prev.completedSum += s.completedProjectsCount;
      groups.set(s.classOrYear, prev);
    });
    return Array.from(groups.values())
      .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.classOrYear.localeCompare(b.classOrYear)))
      .map((g) => ({
        classOrYear: g.classOrYear,
        studentsCount: g.count,
        avgProgress: Math.round(g.progressSum / Math.max(1, g.count)),
        totalCompleted: g.completedSum,
      }));
  }, [db.students, stageFilter]);

  const avgProgress =
    filteredStudents.length > 0
      ? Math.round(
          filteredStudents.reduce((sum, s) => sum + s.overallProgress, 0) /
            filteredStudents.length
        )
      : 0;
  const totalCompleted = filteredStudents.reduce(
    (sum, s) => sum + s.completedProjectsCount,
    0
  );
  const approvedSubmissions = filteredSubmissions.filter(
    (sp) => sp.status === "approved"
  ).length;
  const hasFilters = classFilter !== "all" || sectionFilter !== "all" || stageFilter !== "all";

  const resetFilters = () => {
    setClassFilter("all");
    setSectionFilter("all");
    setStageFilter("all");
  };

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge="Class & Domain Telemetry"
        title="Class Analytics & Student Progress"
        description="Select any class, section, or academic stage to inspect cohort progression, domain balance, and per-student growth."
      />

      {/* Class-Wise Filter Bar */}
      <div className="rounded-2xl border border-phoenix-100 bg-white p-4 shadow-card space-y-3">
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label
              htmlFor="teacher-analytics-class-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Class / Year
            </label>
            <select
              id="teacher-analytics-class-filter"
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setSectionFilter("all");
              }}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            >
              <option value="all">All Classes ({db.students.length} students)</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="teacher-analytics-section-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Section
            </label>
            <select
              id="teacher-analytics-section-filter"
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              disabled={availableSections.length === 0}
              className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500 disabled:bg-lavender-50 disabled:text-navy-400"
            >
              <option value="all">
                {availableSections.length === 0 ? "All Sections (N/A)" : "All Sections"}
              </option>
              {availableSections.map((sec) => (
                <option key={sec} value={sec}>
                  Section {sec}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="teacher-analytics-stage-filter"
              className="block text-[11px] font-bold text-navy-500 uppercase mb-1"
            >
              Academic Stage
            </label>
            <select
              id="teacher-analytics-stage-filter"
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

          <div className="sm:col-span-1 flex justify-end">
            {hasFilters && (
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

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-navy-500 pt-1 border-t border-phoenix-50">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Filter className="h-3 w-3 text-phoenix-600" />
            Showing {filteredStudents.length} of {db.students.length} students
            {classFilter !== "all" ? ` · ${classFilter}` : ""}
            {sectionFilter !== "all" ? ` · Sec ${sectionFilter}` : ""}
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-bold text-phoenix-700 hover:underline"
            >
              View All Classes
            </button>
          )}
        </div>
      </div>

      {/* Cohort Telemetry KPIs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Cohort Students"
          value={filteredStudents.length}
          sublabel={classFilter === "all" ? "Across all classes" : `Filtered to ${classFilter}`}
          icon={<Users className="h-5 w-5" />}
        />
        <MetricCard
          label="Average Progress"
          value={avgProgress}
          suffix="%"
          sublabel="Mean cohort milestone mastery"
          accent="emerald"
          icon={<TrendingUp className="h-5 w-5" />}
        />
        <MetricCard
          label="Completed Projects"
          value={totalCompleted}
          sublabel="Cumulative teacher-approved builds"
          accent="indigo"
          icon={<GraduationCap className="h-5 w-5" />}
        />
        <MetricCard
          label="Approved Submissions"
          value={approvedSubmissions}
          sublabel={`${approvedSubmissions} of ${filteredSubmissions.length} active submission(s)`}
          accent="amber"
          icon={<Layers className="h-5 w-5" />}
        />
      </div>

      {filteredStudents.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No students match the selected class filter"
          description="Try resetting filters or picking another Class / Academic Stage."
          action={
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
            >
              Show All Classes
            </button>
          }
        />
      ) : (
        <>
          <div className="grid lg:grid-cols-2 gap-6">
            <HoverLiftCard className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-navy">
                  Overall Development Progress by Student
                </h2>
                <span className="text-[11px] font-semibold text-phoenix-700">
                  {classFilter === "all" ? "All Classes" : classFilter}
                </span>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={studentProgressData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="progress" name="Progress %" fill="#6D28D9" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </HoverLiftCard>

            <HoverLiftCard className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-navy">
                  Active &amp; Completed Projects by Domain
                </h2>
                <span className="text-[11px] font-semibold text-phoenix-700">
                  {filteredSubmissions.length} submission(s)
                </span>
              </div>
              {domainData.length === 0 ? (
                <div className="h-72 flex items-center justify-center text-xs text-navy-500">
                  No project submissions recorded for this class filter yet.
                </div>
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={domainData} margin={{ bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                      <XAxis
                        dataKey="domain"
                        tick={{ fontSize: 10 }}
                        interval={0}
                        angle={-20}
                        textAnchor="end"
                        height={55}
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="projects" name="Submissions" fill="#4338CA" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </HoverLiftCard>
          </div>

          {/* Class-Wise Progression Summary + Student Breakdown */}
          <div className="grid lg:grid-cols-12 gap-6">
            <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-navy">Class-Wise Progression</h2>
                <span className="text-[11px] text-navy-500">Click a class to filter</span>
              </div>
              <div className="space-y-3">
                {classWiseSummary.map((row) => {
                  const selected = classFilter === row.classOrYear;
                  return (
                    <button
                      key={row.classOrYear}
                      type="button"
                      onClick={() => {
                        setClassFilter(selected ? "all" : row.classOrYear);
                        setSectionFilter("all");
                      }}
                      className={`w-full text-left rounded-xl border p-3 transition ${
                        selected
                          ? "border-phoenix-500 bg-phoenix-50/70"
                          : "border-phoenix-100 bg-lavender-50/40 hover:bg-lavender-50"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-navy mb-1.5">
                        <span>{row.classOrYear}</span>
                        <span className="text-phoenix-700">{row.avgProgress}% avg</span>
                      </div>
                      <AnimatedProgressBar value={row.avgProgress} heightClass="h-2" />
                      <p className="text-[11px] text-navy-500 mt-1.5">
                        {row.studentsCount} student(s) · {row.totalCompleted} completed project(s)
                      </p>
                    </button>
                  );
                })}
              </div>
            </HoverLiftCard>

            <HoverLiftCard className="lg:col-span-7 overflow-hidden">
              <div className="px-6 py-4 border-b border-phoenix-100 flex items-center justify-between">
                <h2 className="text-base font-bold text-navy">
                  Cohort Learner Progression ({filteredStudents.length})
                </h2>
                <span className="text-xs text-navy-500">
                  {classFilter === "all" ? "All Classes" : classFilter}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-lavender-50 border-b border-phoenix-100 text-navy-600 uppercase">
                    <tr>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Class &amp; Sec</th>
                      <th className="px-4 py-3">ID / Roll No</th>
                      <th className="px-4 py-3">Completed</th>
                      <th className="px-4 py-3">Progression</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-phoenix-100">
                    {filteredStudents.map((st) => (
                      <tr key={st.id} className="hover:bg-lavender-50/40">
                        <td className="px-4 py-3 font-bold text-navy">
                          {st.name}
                          <div className="text-[11px] font-normal text-navy-500">{st.institution}</div>
                        </td>
                        <td className="px-4 py-3">
                          {st.classOrYear}
                          {st.section ? (
                            <span className="ml-1.5 rounded bg-lavender-100 px-1.5 py-0.5 text-[10px] font-semibold text-phoenix-800">
                              Sec {st.section}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-navy-700">
                          {st.rollNumber || "—"}
                        </td>
                        <td className="px-4 py-3 font-semibold">{st.completedProjectsCount}</td>
                        <td className="px-4 py-3 min-w-[130px]">
                          <div className="flex items-center gap-2">
                            <div className="flex-1">
                              <AnimatedProgressBar value={st.overallProgress} heightClass="h-2" />
                            </div>
                            <span className="font-bold text-phoenix-700 w-9 text-right">
                              {st.overallProgress}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </HoverLiftCard>
          </div>
        </>
      )}
    </PortalShell>
  );
}
