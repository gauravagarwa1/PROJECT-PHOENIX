"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Circle,
  Clock,
  ListChecks,
  Target,
} from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const { db, toggleBookmark, startProject, toggleMilestone } = usePhoenix();
  const student = getActiveStudent(db);

  const project = db.projects.find((p) => p.id === params.id);
  if (!student || !project) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Target className="h-6 w-6" />}
          title={!student ? "Student profile loading" : "Project not found"}
          description={
            !student
              ? "Project workspace will appear once your profile finishes loading."
              : "The requested project ID does not exist in the current Phoenix library."
          }
          action={
            <Link href="/student/projects" className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white">
              Back to Library
            </Link>
          }
        />
      </PortalShell>
    );
  }

  const sp = db.studentProjects.find(
    (item) => item.studentId === student.id && item.projectId === project.id
  );
  const status = sp?.status ?? "not_started";
  const completedIds = sp?.completedMilestones ?? [];
  const milestonePct =
    project.milestones.length > 0
      ? Math.round((completedIds.length / project.milestones.length) * 100)
      : 0;

  return (
    <PortalShell role="student">
      <div className="flex items-center justify-between gap-4">
        <Link
          href="/student/projects"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-600 hover:text-phoenix-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Project Library
        </Link>
        <ProjectStatusBadge status={status} />
      </div>

      <PageHeader
        badge={`${project.academicLevel} · ${project.domain}`}
        title={project.title}
        description={project.description}
        actions={
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => toggleBookmark(student.id, project.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                sp?.bookmarked
                  ? "border-phoenix-500 bg-phoenix-100 text-phoenix-800"
                  : "border-phoenix-200 bg-white text-navy-700 hover:bg-lavender-50"
              }`}
            >
              <Bookmark className="h-4 w-4" fill={sp?.bookmarked ? "currentColor" : "none"} />
              {sp?.bookmarked ? "Bookmarked" : "Bookmark"}
            </button>
            {status === "not_started" && (
              <button
                type="button"
                onClick={() => startProject(student.id, project.id)}
                className="rounded-xl border border-phoenix-300 bg-phoenix-50 px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
              >
                Start Project
              </button>
            )}
            <Link
              href={`/student/submit/${project.id}`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95"
            >
              {sp?.submission ? "Open Submission / Review" : "Submit Work"}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        }
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          {/* Real-world Problem */}
          <HoverLiftCard className="p-6 space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-phoenix-700">
              Real-World Problem Context
            </h2>
            <p className="text-sm text-navy-700 leading-relaxed">{project.realWorldProblem}</p>
          </HoverLiftCard>

          {/* Learning Objectives & Instructions */}
          <HoverLiftCard className="p-6 space-y-5">
            <div>
              <h2 className="text-base font-bold text-navy mb-2.5">Learning Objectives</h2>
              <ul className="space-y-2">
                {project.learningObjectives.map((obj) => (
                  <li key={obj} className="flex items-start gap-2 text-sm text-navy-700">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>{obj}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-phoenix-100 pt-5">
              <h2 className="text-base font-bold text-navy mb-2.5">Step-by-Step Instructions</h2>
              <ol className="space-y-2.5">
                {project.instructions.map((step, idx) => (
                  <li key={step} className="flex items-start gap-3 text-sm text-navy-700">
                    <span className="h-6 w-6 rounded-full bg-phoenix-100 text-phoenix-800 text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          </HoverLiftCard>

          {/* Interactive Milestones */}
          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-phoenix-600" />
                Interactive Milestones ({completedIds.length}/{project.milestones.length})
              </h2>
              <span className="text-xs font-bold text-phoenix-700">{milestonePct}% complete</span>
            </div>
            <AnimatedProgressBar value={milestonePct} heightClass="h-2" />
            <div className="space-y-2.5 pt-1">
              {project.milestones.map((m) => {
                const done = completedIds.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggleMilestone(student.id, project.id, m.id)}
                    className={`w-full text-left rounded-xl border p-3.5 flex items-start gap-3 transition ${
                      done
                        ? "border-emerald-200 bg-emerald-50/60"
                        : "border-phoenix-100 bg-lavender-50/50 hover:bg-phoenix-50"
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
                    ) : (
                      <Circle className="h-5 w-5 text-navy-400 mt-0.5 shrink-0" />
                    )}
                    <div>
                      <p className={`text-sm font-bold ${done ? "text-emerald-900 line-through" : "text-navy"}`}>
                        {m.title}
                      </p>
                      <p className="text-xs text-navy-600 mt-0.5">{m.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </HoverLiftCard>
        </div>

        {/* Right Sidebar: Skills, Deliverables, Rubric */}
        <div className="lg:col-span-4 space-y-6">
          <HoverLiftCard className="p-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-navy-600">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Clock className="h-3.5 w-3.5 text-phoenix-600" />
                Est. {project.estimatedHours} hours
              </span>
              <span className="font-bold text-navy">{project.difficulty}</span>
            </div>
            {sp?.deadline && (
              <div className="rounded-xl bg-phoenix-50 border border-phoenix-100 px-3 py-2 text-xs font-semibold text-phoenix-800">
                Target Deadline: {sp.deadline}
              </div>
            )}
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-navy-500 mb-2">
                Skills Verified on Approval
              </p>
              <div className="flex flex-wrap gap-1.5">
                {project.skills.map((sk) => (
                  <span
                    key={sk}
                    className="rounded-lg bg-phoenix-50 border border-phoenix-200 px-2.5 py-1 text-xs font-semibold text-phoenix-800"
                  >
                    {sk}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-navy-500 mb-2">
                Submission Requirements
              </p>
              <ul className="space-y-1.5 text-xs text-navy-700 list-disc pl-4">
                {project.submissionRequirements.map((req) => (
                  <li key={req}>{req}</li>
                ))}
              </ul>
            </div>
          </HoverLiftCard>

          <HoverLiftCard className="p-5 space-y-3">
            <h3 className="text-sm font-bold text-navy">Evaluation Rubric</h3>
            <div className="space-y-2.5">
              {project.rubric.map((r) => (
                <div key={r.key} className="rounded-xl bg-lavender-50 p-3">
                  <div className="flex items-center justify-between text-xs font-bold text-navy">
                    <span>{r.label}</span>
                    <span className="text-phoenix-700">{r.weight}%</span>
                  </div>
                  <p className="text-[11px] text-navy-600 mt-0.5">{r.description}</p>
                </div>
              ))}
            </div>
          </HoverLiftCard>
        </div>
      </div>
    </PortalShell>
  );
}
