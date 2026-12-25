"use client";

import React from "react";
import Link from "next/link";
import { BookOpen, CheckCircle2, Clock, UserCheck, Users } from "lucide-react";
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
import { MetricCard, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, StaggerGrid, StaggerItem } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function AdminOverviewPage() {
  const { db, session } = usePhoenix();

  const totalCompleted = db.students.reduce((sum, s) => sum + s.completedProjectsCount, 0);
  const pendingSubs = db.studentProjects.filter(
    (sp) => sp.status === "ai_evaluated" || sp.status === "submitted"
  ).length;
  const avgEngagement =
    db.students.length > 0
      ? Math.round(
          db.students.reduce((sum, s) => sum + s.overallProgress, 0) / db.students.length
        )
      : 0;

  const classPerformance = db.students.map((s) => ({
    label: `${s.classOrYear}`,
    progress: s.overallProgress,
    completed: s.completedProjectsCount,
  }));

  const skillBuckets = new Map<string, number>();
  db.students.forEach((st) => {
    st.skills.forEach((sk) => {
      skillBuckets.set(sk.category, (skillBuckets.get(sk.category) ?? 0) + 1);
    });
  });
  const skillDistData = Array.from(skillBuckets.entries()).map(([category, count]) => ({
    category,
    count,
  }));

  return (
    <PortalShell role="admin">
      <PageHeader
        badge={
          session?.isDemo
            ? "Phoenix International School & Higher-Ed Network"
            : session?.name ?? "Institution Administration"
        }
        title="Institution Administrator Dashboard"
        description="Monitor school-to-graduation completion rates, faculty engagement, skill distribution, and pending submission queues."
        actions={
          <Link
            href="/admin/analytics"
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            Open Full Analytics
          </Link>
        }
      />

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StaggerItem>
          <MetricCard label="Total Students" value={db.students.length} icon={<Users className="h-5 w-5" />} accent="purple" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Faculty Mentors" value={db.teachers.length} icon={<UserCheck className="h-5 w-5" />} accent="indigo" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Library Projects" value={db.projects.length} icon={<BookOpen className="h-5 w-5" />} accent="purple" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Avg Completion" value={avgEngagement} suffix="%" sublabel={`${totalCompleted} total builds`} icon={<CheckCircle2 className="h-5 w-5" />} accent="emerald" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Pending Reviews" value={pendingSubs} icon={<Clock className="h-5 w-5" />} accent="amber" />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Class-Wise Progress & Engagement</h2>
          {classPerformance.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-navy-500">
              No students enrolled in this institution yet.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={classPerformance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="progress" name="Avg Progress %" fill="#6D28D9" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Institution Skill Category Distribution</h2>
          {skillDistData.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-xs text-navy-500">
              No verified skills recorded yet.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={skillDistData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                  <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Verified Skill Entries" fill="#4338CA" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
