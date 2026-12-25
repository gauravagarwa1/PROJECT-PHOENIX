"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, FileCheck2, FolderKanban, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { MetricCard, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, StaggerGrid, StaggerItem } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveTeacher } from "@/lib/studentHelpers";

export default function TeacherOverviewPage() {
  const { db, session } = usePhoenix();
  const teacher = getActiveTeacher(db, session);

  const pendingReviews = db.studentProjects.filter(
    (sp) => sp.status === "ai_evaluated" || sp.status === "submitted"
  );
  const approvedList = db.studentProjects.filter((sp) => sp.status === "approved");
  const avgScore =
    approvedList.length > 0
      ? Math.round(
          approvedList.reduce((acc, item) => acc + (item.teacherReview?.finalScore ?? 0), 0) /
            approvedList.length
        )
      : 0;

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge={`${teacher?.department ?? "Faculty"} · ${teacher?.institution ?? "Project Phoenix"}`}
        title={`Teacher Hub · ${teacher?.name ?? session?.name ?? "Faculty Mentor"}`}
        description="Review AI-assisted evaluations, finalize marks, assign real-world projects, and track student growth."
        actions={
          <div className="flex gap-2">
            <Link
              href="/teacher/assignments"
              className="rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-phoenix-50"
            >
              + Assign Project
            </Link>
            <Link
              href="/teacher/submissions"
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm"
            >
              Review Queue ({pendingReviews.length})
            </Link>
          </div>
        }
      />

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StaggerItem>
          <MetricCard
            label="Pending AI Reviews"
            value={pendingReviews.length}
            sublabel="Awaiting human finalization"
            icon={<Clock className="h-5 w-5" />}
            accent="amber"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Approved Submissions"
            value={approvedList.length}
            sublabel="Skills & certificates issued"
            icon={<CheckCircle2 className="h-5 w-5" />}
            accent="emerald"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Active Students"
            value={db.students.length}
            sublabel="Across Class 6 to Graduation"
            icon={<Users className="h-5 w-5" />}
            accent="purple"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Avg Finalized Score"
            value={avgScore}
            suffix="/100"
            sublabel="Teacher-verified rubric average"
            icon={<FileCheck2 className="h-5 w-5" />}
            accent="indigo"
          />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-7 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">Submissions Waiting for Teacher Verification</h2>
            <Link href="/teacher/submissions" className="text-xs font-bold text-phoenix-700 hover:underline">
              Open Grading Workspace →
            </Link>
          </div>

          {pendingReviews.length === 0 ? (
            <p className="text-xs text-navy-600 py-6 text-center">
              All submitted projects have been reviewed! Assign a new project or preview Student Portal to submit another.
            </p>
          ) : (
            <div className="space-y-3">
              {pendingReviews.map((sp) => {
                const st = db.students.find((s) => s.id === sp.studentId);
                const pr = db.projects.find((p) => p.id === sp.projectId);
                return (
                  <div
                    key={sp.id}
                    className="rounded-xl border border-phoenix-100 bg-lavender-50 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-navy">{pr?.title}</p>
                      <p className="text-xs text-navy-600">
                        Student: <strong>{st?.name}</strong> ({st?.classOrYear}) · Provisional AI:{" "}
                        <strong>{sp.aiReport?.overallScore ?? "Pending"}/100</strong>
                      </p>
                    </div>
                    <Link
                      href={`/teacher/submissions?focus=${sp.id}`}
                      className="inline-flex items-center gap-1 rounded-xl bg-phoenix-gradient px-3.5 py-2 text-xs font-bold text-white"
                    >
                      Review & Grade <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </HoverLiftCard>

        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-phoenix-600" />
            Recent Verified Approvals
          </h2>
          <div className="space-y-3">
            {approvedList.length === 0 ? (
              <p className="text-xs text-navy-500 py-4 text-center">
                No verified approvals yet.
              </p>
            ) : (
              approvedList.slice(0, 4).map((sp) => {
                const st = db.students.find((s) => s.id === sp.studentId);
                const pr = db.projects.find((p) => p.id === sp.projectId);
                return (
                  <div key={sp.id} className="rounded-xl border border-phoenix-100 bg-white p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-navy truncate">{pr?.title}</p>
                      <ProjectStatusBadge status={sp.status} />
                    </div>
                    <p className="text-[11px] text-navy-600">
                      {st?.name} · Final Score: <strong>{sp.teacherReview?.finalScore}/100</strong>
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
