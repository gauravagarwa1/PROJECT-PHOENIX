"use client";

import React from "react";
import Link from "next/link";
import { Mail, MessageSquareHeart } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";

export default function ParentFeedbackPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<MessageSquareHeart className="h-6 w-6" />}
          title="No linked learner profile"
          description="Verified teacher feedback will appear once your child profile is active."
        />
      </PortalShell>
    );
  }
  const reviewed = db.studentProjects.filter(
    (sp) => sp.studentId === child.id && sp.teacherReview
  );

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`Verified Teacher Remarks · ${child.name}`}
        title="Teacher Feedback"
        description="Direct feedback from faculty mentors on your child's practical submissions."
        actions={
          <Link
            href="/parent/messages"
            className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 transition"
          >
            <Mail className="h-3.5 w-3.5" />
            Message Teacher
          </Link>
        }
      />

      <div className="space-y-4">
        {reviewed.map((sp) => {
          const pr = db.projects.find((p) => p.id === sp.projectId);
          return (
            <HoverLiftCard key={sp.id} className="p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquareHeart className="h-4 w-4 text-phoenix-600" />
                  <h3 className="text-sm font-bold text-navy">{pr?.title}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-extrabold text-phoenix-700">
                    {sp.teacherReview?.finalScore}/100
                  </span>
                  <ProjectStatusBadge status={sp.status} />
                </div>
              </div>
              <p className="text-xs text-navy-700 leading-relaxed">
                &ldquo;{sp.teacherReview?.feedback}&rdquo;
              </p>
              <p className="text-[11px] text-navy-500">
                {sp.teacherReview?.teacherName} · {sp.teacherReview?.reviewedAt.slice(0, 10)}
              </p>
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
