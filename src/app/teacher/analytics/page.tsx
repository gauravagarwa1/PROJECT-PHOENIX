"use client";

import React from "react";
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
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function TeacherAnalyticsPage() {
  const { db } = usePhoenix();

  const studentProgressData = db.students.map((s) => ({
    name: s.name.split(" ")[0],
    progress: s.overallProgress,
    completed: s.completedProjectsCount * 6,
  }));

  const domainCounts = new Map<string, number>();
  db.studentProjects.forEach((sp) => {
    const pr = db.projects.find((p) => p.id === sp.projectId);
    if (pr) {
      domainCounts.set(pr.domain, (domainCounts.get(pr.domain) ?? 0) + 1);
    }
  });
  const domainData = Array.from(domainCounts.entries()).map(([domain, count]) => ({
    domain,
    projects: count,
  }));

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge="Class & Domain Telemetry"
        title="Class Analytics & Student Progress"
        description="Monitor engagement, completion rates, and domain exploration across your mentored cohorts."
      />

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Overall Development Progress by Student</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={studentProgressData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="progress" name="Progress %" fill="#6D28D9" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Active & Completed Projects by Domain</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={domainData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="domain" tick={{ fontSize: 10 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="projects" name="Submissions" fill="#4338CA" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
