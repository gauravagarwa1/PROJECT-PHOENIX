"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  Compass,
  FolderKanban,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";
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
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent, setActivePreviewStudentId } from "@/lib/studentHelpers";
import {
  AnimatedProgressBar,
  HoverLiftCard,
  StaggerGrid,
  StaggerItem,
} from "@/components/ui/MotionPrimitives";
import { MetricCard, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { computeCareerRecommendations } from "@/services/recommendationService";

export default function StudentOverviewPage() {
  const { db, session } = usePhoenix();
  const [selectedStudentId, setSelectedStudentId] = useState<string>(() =>
    getActiveStudent(db, session)?.id ?? ""
  );

  useEffect(() => {
    const active = getActiveStudent(db, session);
    if (active) setSelectedStudentId(active.id);
  }, [db, session]);

  const student =
    db.students.find((s) => s.id === selectedStudentId) ?? db.students[0];

  if (!student) {
    return (
      <PortalShell role="student">
        <div className="rounded-2xl border border-phoenix-100 bg-white p-8 text-center text-sm text-navy-600">
          No learner profile is currently active.
        </div>
      </PortalShell>
    );
  }

  const myProgress = db.studentProjects.filter((sp) => sp.studentId === student.id);
  const completedCount = Math.max(
    student.completedProjectsCount,
    myProgress.filter((sp) => sp.status === "approved").length
  );
  const activeItems = myProgress.filter(
    (sp) =>
      sp.status === "in_progress" ||
      sp.status === "draft" ||
      sp.status === "ai_evaluated" ||
      sp.status === "returned" ||
      sp.status === "not_started"
  );

  const careerRecs = computeCareerRecommendations(student, db.careers).slice(0, 3);
  const skillChartData = student.skills.slice(0, 6).map((s) => ({
    name: s.name.length > 14 ? `${s.name.slice(0, 12)}…` : s.name,
    level: s.level,
  }));

  const handlePersonaChange = (id: string) => {
    setSelectedStudentId(id);
    setActivePreviewStudentId(id);
  };

  return (
    <PortalShell role="student">
      <PageHeader
        badge={`${student.classOrYear}${student.section ? ` · Sec ${student.section}` : ""}${student.rollNumber ? ` · ID: ${student.rollNumber}` : ""} · ${student.institution}`}
        title={`Welcome back, ${student.name}`}
        description={
          student.bio ||
          "Start a project from the Project Library to build verified skills and track your progress."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {db.students.length > 1 && (
              <select
                aria-label="Preview Student Persona"
                value={student.id}
                onChange={(e) => handlePersonaChange(e.target.value)}
                className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              >
                {db.students.map((s) => (
                  <option key={s.id} value={s.id}>
                    Preview: {s.name} ({s.classOrYear})
                  </option>
                ))}
              </select>
            )}
            <Link
              href="/student/projects"
              className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95"
            >
              Explore Projects
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        }
      />

      {/* Metrics */}
      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StaggerItem>
          <MetricCard
            label="Development Progress"
            value={student.overallProgress}
            suffix="%"
            sublabel={`${student.streakDays}-day active streak`}
            icon={<TrendingUp className="h-5 w-5" />}
            accent="purple"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Completed Projects"
            value={completedCount}
            sublabel="Teacher verified builds"
            icon={<CheckCircle2 className="h-5 w-5" />}
            accent="emerald"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Active & Queued"
            value={activeItems.length}
            sublabel="In progress or under review"
            icon={<FolderKanban className="h-5 w-5" />}
            accent="indigo"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Skills & Interests"
            value={student.skills.length}
            sublabel={`${student.interests.length} domains explored`}
            icon={<Target className="h-5 w-5" />}
            accent="amber"
          />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Left: Active Projects & Deadlines */}
        <div className="lg:col-span-7 space-y-6">
          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <Calendar className="h-4 w-4 text-phoenix-600" />
                Active Projects & Upcoming Deadlines
              </h2>
              <Link
                href="/student/my-projects"
                className="text-xs font-semibold text-phoenix-700 hover:underline"
              >
                View all
              </Link>
            </div>

            <div className="space-y-3">
              {myProgress.length === 0 ? (
                <div className="rounded-xl border border-phoenix-100 bg-lavender-50/60 p-6 text-center text-xs text-navy-600 space-y-2">
                  <p>No active or completed projects yet.</p>
                  <Link
                    href="/student/projects"
                    className="inline-block font-bold text-phoenix-700 hover:underline"
                  >
                    Browse Project Library →
                  </Link>
                </div>
              ) : (
                myProgress.slice(0, 4).map((sp) => {
                  const project = db.projects.find((p) => p.id === sp.projectId);
                  if (!project) return null;
                  const milestonePct =
                    project.milestones.length > 0
                      ? Math.round(
                          (sp.completedMilestones.length / project.milestones.length) * 100
                        )
                      : 0;
                  return (
                    <div
                      key={sp.id}
                      className="rounded-xl border border-phoenix-100 bg-lavender-50/70 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link
                          href={`/student/projects/${project.id}`}
                          className="text-sm font-bold text-navy hover:text-phoenix-700"
                        >
                          {project.title}
                        </Link>
                        <ProjectStatusBadge status={sp.status} />
                      </div>
                      <div className="flex items-center justify-between text-xs text-navy-600">
                        <span>
                          {project.domain} · Due {sp.deadline}
                        </span>
                        <span className="font-semibold">
                          {sp.completedMilestones.length}/{project.milestones.length} milestones
                        </span>
                      </div>
                      <AnimatedProgressBar value={milestonePct} heightClass="h-1.5" />
                      <div className="flex items-center justify-end gap-3 pt-1">
                        <Link
                          href={`/student/projects/${project.id}`}
                          className="text-xs font-semibold text-navy-700 hover:text-phoenix-700"
                        >
                          Details
                        </Link>
                        {sp.status !== "approved" && (
                          <Link
                            href={`/student/submit/${project.id}`}
                            className="text-xs font-bold text-phoenix-700 hover:underline"
                          >
                            {sp.submission ? "View / Resubmit" : "Work & Submit →"}
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </HoverLiftCard>

          {/* Skill Snapshot Chart */}
          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-navy">Demonstrated Skill Levels</h2>
              <Link
                href="/student/skills"
                className="text-xs font-semibold text-phoenix-700 hover:underline"
              >
                Full Skill Graph
              </Link>
            </div>
            {skillChartData.length === 0 ? (
              <div className="h-44 flex items-center justify-center text-center text-xs text-navy-500">
                No skills recorded yet. Complete a project and earn teacher approval to grow your skill graph.
              </div>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={skillChartData} margin={{ top: 8, right: 12, left: -18, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#475569" }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#475569" }} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: "12px",
                        borderColor: "#DDD6FE",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="level" fill="#6D28D9" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </HoverLiftCard>
        </div>

        {/* Right: Timeline & Career Recommendations */}
        <div className="lg:col-span-5 space-y-6">
          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <Compass className="h-4 w-4 text-phoenix-600" />
                Top Career Matches (Evidence-Based)
              </h2>
              <Link
                href="/student/careers"
                className="text-xs font-semibold text-phoenix-700 hover:underline"
              >
                Explore all
              </Link>
            </div>
            {student.skills.length === 0 && student.interests.length === 0 ? (
              <div className="rounded-xl border border-phoenix-100 bg-lavender-50/60 p-4 text-xs text-navy-600">
                No match scores calculated yet. Start and complete your first project to unlock evidence-ranked career matches.
              </div>
            ) : (
              <div className="space-y-3">
                {careerRecs.map((rec) => (
                  <div
                    key={rec.career.id}
                    className="rounded-xl border border-phoenix-100 bg-lavender-50/70 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-bold text-navy">{rec.career.title}</p>
                      <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-xs font-bold text-phoenix-800">
                        {rec.matchPercentage}% match
                      </span>
                    </div>
                    <p className="text-xs text-navy-600 leading-relaxed">{rec.explanation}</p>
                  </div>
                ))}
              </div>
            )}
          </HoverLiftCard>

          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <Award className="h-4 w-4 text-phoenix-600" />
                Academic Development Timeline
              </h2>
              <Link
                href="/student/journey"
                className="text-xs font-semibold text-phoenix-700 hover:underline"
              >
                Full Journey
              </Link>
            </div>
            {student.timeline.length === 0 ? (
              <div className="rounded-xl border border-phoenix-100 bg-lavender-50/60 p-4 text-xs text-navy-600">
                No timeline events recorded yet. Your milestones will appear here as you submit and complete projects.
              </div>
            ) : (
              <div className="relative pl-5 border-l-2 border-phoenix-200 space-y-5">
                {student.timeline.slice(0, 4).map((ev) => (
                  <div key={ev.id} className="relative">
                    <span className="absolute -left-[25px] top-1 h-3 w-3 rounded-full bg-phoenix-600 ring-4 ring-white" />
                    <p className="text-[11px] font-bold text-phoenix-600">{ev.date}</p>
                    <p className="text-xs font-bold text-navy mt-0.5">{ev.title}</p>
                    <p className="text-xs text-navy-600 mt-0.5 leading-relaxed">{ev.description}</p>
                  </div>
                ))}
              </div>
            )}
          </HoverLiftCard>

          <div className="rounded-2xl bg-phoenix-gradient p-5 text-white flex items-center justify-between gap-4 shadow-card">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-phoenix-200 flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5" />
                AI Learning Coach &amp; Skills to Improve
              </p>
              <p className="text-sm font-bold mt-1">
                Compare your skills against Data Analyst or IoT Engineer targets
              </p>
            </div>
            <Link
              href="/student/skill-gap"
              className="shrink-0 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-50"
            >
              Skills to Improve
            </Link>
          </div>
        </div>
      </div>
    </PortalShell>
  );
}
