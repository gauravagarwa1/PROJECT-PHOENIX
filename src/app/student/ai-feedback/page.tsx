"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  ShieldAlert,
  Sparkles,
  UserCheck,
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
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { CareerGuidanceTabs } from "@/components/student/SectionTabs";
import { AnimatedCounter, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

export default function StudentAIFeedbackPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  const evaluatedItems = student
    ? db.studentProjects.filter((sp) => sp.studentId === student.id && sp.aiReport)
    : [];

  const [selectedId, setSelectedId] = useState<string>(evaluatedItems[0]?.id ?? "");

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="Student profile loading"
          description="Your AI evaluation reports will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }
  const activeItem =
    evaluatedItems.find((i) => i.id === selectedId) ?? evaluatedItems[0];

  const activeProject = activeItem
    ? db.projects.find((p) => p.id === activeItem.projectId)
    : undefined;

  const chartData = activeItem?.aiReport
    ? [
        { name: "Creativity", score: activeItem.aiReport.criterionScores.creativity },
        { name: "Problem Solving", score: activeItem.aiReport.criterionScores.problemSolving },
        { name: "Implementation", score: activeItem.aiReport.criterionScores.practicalImplementation },
        { name: "Research", score: activeItem.aiReport.criterionScores.researchQuality },
        { name: "Communication", score: activeItem.aiReport.criterionScores.communication },
        { name: "Knowledge", score: activeItem.aiReport.criterionScores.subjectKnowledge },
      ]
    : [];

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Rubric Coaching & Human Verification"
        title="AI Feedback"
        description="Inspect criterion-wise scores, strengths, identified mistakes, and next recommended projects. AI scores remain provisional until reviewed by your teacher."
      />

      <CareerGuidanceTabs />

      {evaluatedItems.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="No AI evaluations yet"
          description="Submit any project from your workspace to trigger an instant 6-criterion evaluation report."
          action={
            <Link href="/student/my-projects" className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white">
              Go to My Projects
            </Link>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Selector Tabs */}
          <div className="flex flex-wrap gap-2">
            {evaluatedItems.map((sp) => {
              const p = db.projects.find((pr) => pr.id === sp.projectId);
              const selected = sp.id === activeItem?.id;
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setSelectedId(sp.id)}
                  className={`rounded-xl px-4 py-2.5 text-xs font-bold border transition ${
                    selected
                      ? "bg-phoenix-gradient text-white border-transparent shadow-sm"
                      : "bg-white border-phoenix-200 text-navy hover:bg-phoenix-50"
                  }`}
                >
                  {p?.title ?? "Project"} ({sp.aiReport?.overallScore}/100)
                </button>
              );
            })}
          </div>

          {activeItem && activeItem.aiReport && activeProject && (
            <div className="space-y-6">
              {/* Provisional vs Finalized Banner */}
              <div
                className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                  activeItem.aiReport.isProvisional
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
                }`}
              >
                <div className="flex items-center gap-2.5 text-xs font-semibold">
                  {activeItem.aiReport.isProvisional ? (
                    <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0" />
                  ) : (
                    <UserCheck className="h-5 w-5 text-emerald-700 shrink-0" />
                  )}
                  <span>
                    {activeItem.aiReport.isProvisional
                      ? "PROVISIONAL AI SCORE — Simulated deterministic evaluation awaiting teacher review and finalization."
                      : `TEACHER FINALIZED — Verified by ${activeItem.teacherReview?.teacherName} (${activeItem.teacherReview?.finalScore}/100).`}
                  </span>
                </div>
                <ProjectStatusBadge status={activeItem.status} />
              </div>

              {/* Overall Score & Criterion Bar Chart */}
              <div className="grid lg:grid-cols-12 gap-6">
                <HoverLiftCard className="lg:col-span-4 p-6 flex flex-col justify-between bg-phoenix-gradient text-white border-0">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-phoenix-200">
                      Overall Evaluation Score
                    </p>
                    <p className="text-5xl font-extrabold font-display mt-2">
                      <AnimatedCounter value={activeItem.aiReport.overallScore} suffix="/100" />
                    </p>
                    <p className="text-xs text-phoenix-100 mt-3 leading-relaxed">
                      {activeItem.aiReport.summary}
                    </p>
                  </div>
                  <div className="mt-6 pt-4 border-t border-white/20 text-xs text-phoenix-100 space-y-1">
                    <p>
                      Engine:{" "}
                      <strong>
                        {activeItem.aiReport.engineMode === "live_ai"
                          ? `Live AI (${activeItem.aiReport.provider} · ${activeItem.aiReport.modelName})`
                          : "Deterministic Rubric Fallback (No live AI key configured)"}
                      </strong>
                    </p>
                    {activeItem.aiReport.evaluationVersion && (
                      <p>Evaluation Version: v{activeItem.aiReport.evaluationVersion}</p>
                    )}
                    {activeItem.aiReport.rationale && (
                      <p className="text-[11px] opacity-90">{activeItem.aiReport.rationale}</p>
                    )}
                  </div>
                </HoverLiftCard>

                <HoverLiftCard className="lg:col-span-8 p-6 space-y-3">
                  <h3 className="text-base font-bold text-navy">Criterion-Wise Score Breakdown</h3>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#334155" }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#334155" }} />
                        <Tooltip />
                        <Bar dataKey="score" fill="#7C3AED" radius={[8, 8, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </HoverLiftCard>
              </div>

              {/* Qualitative Analysis Grid */}
              <div className="grid md:grid-cols-2 gap-5">
                <HoverLiftCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Demonstrated Strengths
                  </h3>
                  <ul className="space-y-2 text-xs text-navy-700 list-disc pl-4">
                    {activeItem.aiReport.strengths.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </HoverLiftCard>

                <HoverLiftCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Weaknesses & Identified Mistakes
                  </h3>
                  <ul className="space-y-2 text-xs text-navy-700 list-disc pl-4">
                    {activeItem.aiReport.weaknesses.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                    {activeItem.aiReport.identifiedMistakes.map((m) => (
                      <li key={m} className="font-semibold text-rose-700">
                        Mistake flagged: {m}
                      </li>
                    ))}
                  </ul>
                </HoverLiftCard>

                <HoverLiftCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-phoenix-800 flex items-center gap-2">
                    <Lightbulb className="h-4 w-4 text-phoenix-600" />
                    Actionable Improvement Suggestions
                  </h3>
                  <ul className="space-y-2 text-xs text-navy-700 list-disc pl-4">
                    {activeItem.aiReport.improvementSuggestions.map((imp) => (
                      <li key={imp}>{imp}</li>
                    ))}
                  </ul>
                </HoverLiftCard>

                <HoverLiftCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-navy">Next Recommended Projects</h3>
                  <div className="space-y-2">
                    {activeItem.aiReport.recommendedProjectIds.map((pid) => {
                      const recP = db.projects.find((p) => p.id === pid);
                      if (!recP) return null;
                      return (
                        <Link
                          key={recP.id}
                          href={`/student/projects/${recP.id}`}
                          className="block rounded-xl border border-phoenix-100 bg-lavender-50 p-3 hover:bg-phoenix-50 transition"
                        >
                          <p className="text-xs font-bold text-navy">{recP.title}</p>
                          <p className="text-[11px] text-navy-600 mt-0.5">
                            {recP.domain} · {recP.academicLevel}
                          </p>
                        </Link>
                      );
                    })}
                  </div>
                </HoverLiftCard>
              </div>

              {activeItem.teacherReview && (
                <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-card">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Human Teacher Remarks · {activeItem.teacherReview.teacherName}
                  </p>
                  <p className="text-sm text-navy mt-2 leading-relaxed">
                    &ldquo;{activeItem.teacherReview.feedback}&rdquo;
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </PortalShell>
  );
}
