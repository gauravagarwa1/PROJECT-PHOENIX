"use client";

import React from "react";
import { FolderKanban } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";

export default function ParentProjectsPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title="No linked learner profile"
          description="Project progress will appear once your child profile is active."
        />
      </PortalShell>
    );
  }
  const items = db.studentProjects.filter((sp) => sp.studentId === child.id);

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`${child.name} · ${child.classOrYear}`}
        title="Project Progress"
        description="View active, pending, and teacher-approved projects without interfering with student self-reflection."
      />

      <div className="grid md:grid-cols-2 gap-5">
        {items.map((sp) => {
          const pr = db.projects.find((p) => p.id === sp.projectId);
          if (!pr) return null;
          const pct =
            pr.milestones.length > 0
              ? Math.round((sp.completedMilestones.length / pr.milestones.length) * 100)
              : 0;
          return (
            <HoverLiftCard key={sp.id} className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold text-phoenix-700">
                    {pr.domain} · {pr.academicLevel}
                  </span>
                  <h3 className="text-base font-bold text-navy mt-0.5">{pr.title}</h3>
                </div>
                <ProjectStatusBadge status={sp.status} />
              </div>
              <p className="text-xs text-navy-600">{pr.shortDescription}</p>
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-navy-500">
                  <span>Milestones: {sp.completedMilestones.length}/{pr.milestones.length}</span>
                  <span>Due {sp.deadline}</span>
                </div>
                <AnimatedProgressBar value={pct} heightClass="h-1.5" />
              </div>
              {sp.teacherReview && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900">
                  <strong>Score: {sp.teacherReview.finalScore}/100</strong> — {sp.teacherReview.feedback}
                </div>
              )}
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
