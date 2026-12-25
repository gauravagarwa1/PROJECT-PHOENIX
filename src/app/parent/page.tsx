"use client";

import React from "react";
import Link from "next/link";
import { Award, CheckCircle2, Compass, Lock, MessageSquareHeart, Target, TrendingUp, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, MetricCard, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, StaggerGrid, StaggerItem } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";

export default function ParentOverviewPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No linked learner profile"
          description="Your linked child profile will appear here once active."
        />
      </PortalShell>
    );
  }
  const childProjects = db.studentProjects.filter((sp) => sp.studentId === child.id);
  const approved = childProjects.filter((sp) => sp.status === "approved");

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`Parent View · ${child.name} (${child.classOrYear})`}
        title={`Welcome, ${parent.name}`}
        description={`Track ${child.name}'s verified practical builds, emerging strengths, and holistic development at ${child.institution}.`}
        actions={
          <Link
            href="/parent/report"
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm"
          >
            View Annual Development Report
          </Link>
        }
      />

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StaggerItem>
          <MetricCard
            label="Holistic Progress"
            value={child.overallProgress}
            suffix="%"
            sublabel={child.classOrYear}
            icon={<TrendingUp className="h-5 w-5" />}
            accent="purple"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Projects Completed"
            value={child.completedProjectsCount}
            sublabel="Teacher verified"
            icon={<CheckCircle2 className="h-5 w-5" />}
            accent="emerald"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Demonstrated Skills"
            value={child.skills.length}
            sublabel="Updated on project approval"
            icon={<Target className="h-5 w-5" />}
            accent="indigo"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Top Interest"
            value={child.interests[0]?.score ?? 0}
            suffix="%"
            sublabel={child.interests[0]?.domain ?? "No interests recorded yet"}
            icon={<Compass className="h-5 w-5" />}
            accent="amber"
          />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-7 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">Recent Verified Milestones</h2>
            <Link href="/parent/projects" className="text-xs font-bold text-phoenix-700 hover:underline">
              All Projects →
            </Link>
          </div>
          <div className="space-y-3">
            {approved.length === 0 ? (
              <p className="text-xs text-navy-500 py-4 text-center">
                No verified project milestones yet.
              </p>
            ) : (
              approved.slice(0, 4).map((sp) => {
                const pr = db.projects.find((p) => p.id === sp.projectId);
                return (
                  <div key={sp.id} className="rounded-xl border border-phoenix-100 bg-lavender-50 p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-navy">{pr?.title}</p>
                      <ProjectStatusBadge status={sp.status} />
                    </div>
                    <p className="text-xs text-navy-600">
                      {pr?.domain} · Verified Score:{" "}
                      <strong>{sp.teacherReview?.finalScore ?? "—"}/100</strong>
                    </p>
                    {sp.teacherReview && (
                      <p className="text-xs text-navy-700 italic">
                        <MessageSquareHeart className="h-3.5 w-3.5 inline mr-1 text-phoenix-600" />
                        &ldquo;{sp.teacherReview.feedback}&rdquo;
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </HoverLiftCard>

        <div className="lg:col-span-5 space-y-5">
          <HoverLiftCard className="p-6 space-y-3">
            <h2 className="text-base font-bold text-navy flex items-center gap-2">
              <Award className="h-4 w-4 text-phoenix-600" />
              Earned Badges
            </h2>
            {child.badges.length === 0 ? (
              <p className="text-xs text-navy-500">No badges earned yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {child.badges.map((b) => (
                  <span key={b} className="rounded-full bg-phoenix-100 px-3 py-1 text-xs font-bold text-phoenix-800">
                    ★ {b}
                  </span>
                ))}
              </div>
            )}
          </HoverLiftCard>

          <div className="rounded-2xl border border-phoenix-200 bg-white p-5 shadow-card flex items-start gap-3">
            <Lock className="h-5 w-5 text-phoenix-600 shrink-0 mt-0.5" />
            <div className="text-xs text-navy-600 leading-relaxed">
              <strong className="text-navy">Student Trust & Privacy Boundary:</strong> Parent dashboards display verified project progress, skills, teacher remarks, and annual reports. Private 1-on-1 counsellor notes remain confidential to support student openness.
            </div>
          </div>
        </div>
      </div>
    </PortalShell>
  );
}
