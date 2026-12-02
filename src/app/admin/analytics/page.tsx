"use client";

import React, { useState } from "react";
import {
  Area,
  AreaChart,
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

export default function AdminAnalyticsPage() {
  const { db } = usePhoenix();
  const [stageFilter, setStageFilter] = useState("all");

  const filteredStudents =
    stageFilter === "all"
      ? db.students
      : db.students.filter((s) => s.stageId === stageFilter);

  const trendData = [
    { month: "Jul", completions: 9, engagement: 64 },
    { month: "Aug", completions: 14, engagement: 71 },
    { month: "Sep", completions: 19, engagement: 76 },
    { month: "Oct", completions: 24, engagement: 81 },
    { month: "Nov", completions: 31, engagement: 87 },
    { month: "Dec", completions: 36, engagement: 91 },
  ];

  const domainInterestTotals = new Map<string, number>();
  filteredStudents.forEach((st) => {
    st.interests.forEach((i) => {
      domainInterestTotals.set(i.domain, (domainInterestTotals.get(i.domain) ?? 0) + i.score);
    });
  });
  const careerInterestData = Array.from(domainInterestTotals.entries()).map(([domain, total]) => ({
    domain,
    avgAffinity: Math.round(total / Math.max(1, filteredStudents.length)),
  }));

  return (
    <PortalShell role="admin">
      <PageHeader
        badge="Recharts Telemetry"
        title="Performance Analytics & Reports"
        description="Interactive trends across project completions, student engagement, domain exploration, and career interests."
        actions={
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-bold text-navy"
          >
            <option value="all">All Stages</option>
            <option value="stage_1_6_8">Stage 1 (Class 6–8)</option>
            <option value="stage_2_9_10">Stage 2 (Class 9–10)</option>
            <option value="stage_3_11_12">Stage 3 (Class 11–12)</option>
            <option value="stage_4_graduation">Stage 4–5 (Graduation)</option>
          </select>
        }
      />

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Project Completion & Engagement Trends</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="engagement" stroke="#6D28D9" fill="#DDD6FE" />
                <Area type="monotone" dataKey="completions" stroke="#4338CA" fill="#C7D2FE" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Career & Domain Interest Distribution</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={careerInterestData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="domain" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="avgAffinity" name="Avg Affinity" fill="#7C3AED" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
