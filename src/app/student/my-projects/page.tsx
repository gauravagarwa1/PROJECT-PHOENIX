"use client";

import React, { useState } from "react";
import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { ProjectsSectionTabs } from "@/components/student/SectionTabs";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

const TABS = [
  { key: "all", label: "All Projects" },
  { key: "active", label: "My Active Projects" },
  { key: "approved", label: "Completed Projects" },
  { key: "review", label: "Submissions & Reviews" },
] as const;

export default function StudentMyProjectsPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("all");

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title="Student profile loading"
          description="Your project workspace will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const items = db.studentProjects.filter((sp) => {
    if (sp.studentId !== student.id) return false;
    if (tab === "active") return sp.status === "in_progress" || sp.status === "draft" || sp.status === "not_started";
    if (tab === "review") return sp.status === "ai_evaluated" || sp.status === "submitted" || sp.status === "returned";
    if (tab === "approved") return sp.status === "approved";
    return true;
  });

  return (
    <PortalShell role="student">
      <PageHeader
        badge={student.name}
        title="My Projects Workspace"
        description="Track milestones, drafts, provisional AI evaluations, revision requests, and teacher-approved builds."
        actions={
          <Link
            href="/student/projects"
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            + Explore Project Library
          </Link>
        }
      />

      <ProjectsSectionTabs />

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-4 py-2 text-xs font-bold transition ${
              tab === t.key
                ? "bg-phoenix-gradient text-white shadow-sm"
                : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title="No projects in this filter yet"
          description="Pick any project from the library to start building your verified portfolio."
          action={
            <Link
              href="/student/projects"
              className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
            >
              Open Project Library
            </Link>
          }
        />
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {items.map((sp) => {
            const project = db.projects.find((p) => p.id === sp.projectId);
            if (!project) return null;
            const pct =
              project.milestones.length > 0
                ? Math.round((sp.completedMilestones.length / project.milestones.length) * 100)
                : 0;
            return (
              <HoverLiftCard key={sp.id} className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold text-phoenix-600">
                      {project.academicLevel} · {project.domain}
                    </span>
                    <h3 className="text-base font-bold text-navy mt-0.5">{project.title}</h3>
                  </div>
                  <ProjectStatusBadge status={sp.status} />
                </div>

                {sp.assignedNote && (
                  <p className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3 text-xs text-navy-700">
                    <strong>Teacher Note:</strong> {sp.assignedNote}
                  </p>
                )}

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold text-navy-600">
                    <span>
                      Milestones ({sp.completedMilestones.length}/{project.milestones.length})
                    </span>
                    <span>Deadline: {sp.deadline}</span>
                  </div>
                  <AnimatedProgressBar value={pct} heightClass="h-2" />
                </div>

                {(sp.teacherReview || sp.aiReport) && (
                  <div className="rounded-xl bg-phoenix-50/70 border border-phoenix-100 p-3 flex items-center justify-between text-xs">
                    <span className="font-semibold text-navy">
                      {sp.teacherReview
                        ? `Final Teacher Score: ${sp.teacherReview.finalScore}/100`
                        : `Provisional AI Score: ${sp.aiReport?.overallScore}/100`}
                    </span>
                    <Link href="/student/ai-feedback" className="font-bold text-phoenix-700 hover:underline">
                      View Feedback
                    </Link>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <Link
                    href={`/student/projects/${project.id}`}
                    className="flex-1 text-center rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-bold text-navy-700 hover:bg-lavender-50"
                  >
                    Open Brief & Milestones
                  </Link>
                  <Link
                    href={`/student/submit/${project.id}`}
                    className="flex-1 text-center rounded-xl bg-phoenix-gradient px-3 py-2 text-xs font-bold text-white"
                  >
                    {sp.status === "approved"
                      ? "Inspect Submission"
                      : sp.status === "returned"
                        ? "Revise & Resubmit"
                        : "Submit Project"}
                  </Link>
                </div>
              </HoverLiftCard>
            );
          })}
        </div>
      )}
    </PortalShell>
  );
}
