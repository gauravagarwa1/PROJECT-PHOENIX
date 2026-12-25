"use client";

import React from "react";
import { Compass, TrendingUp } from "lucide-react";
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
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

export default function StudentInterestsPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  const chartData = student.interests.map((i) => ({
    domain: i.domain,
    score: i.score,
  }));

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Curiosity & Engagement Signals"
        title="My Interests Profile"
        description="Tracks which professional domains naturally energize you across completed projects and explorations."
      />

      {student.interests.length === 0 ? (
        <EmptyState
          icon={<Compass className="h-6 w-6" />}
          title="No interests tracked yet"
          description="Start and complete projects across domains to build your real interest affinity profile."
        />
      ) : (
      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-7 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Compass className="h-4 w-4 text-phoenix-600" />
            Domain Affinity Distribution
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 5, right: 20, left: 25, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="domain" tick={{ fontSize: 11, fill: "#0F172A" }} width={110} />
                <Tooltip />
                <Bar dataKey="score" fill="#4338CA" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>

        <div className="lg:col-span-5 space-y-3">
          {student.interests.map((interest) => (
            <HoverLiftCard key={interest.domain} className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-navy">{interest.domain}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800 capitalize">
                  <TrendingUp className="h-3 w-3" />
                  {interest.trend}
                </span>
              </div>
              <AnimatedProgressBar value={interest.score} heightClass="h-2" />
              <div className="flex justify-between text-xs text-navy-600">
                <span>{interest.projectsCompleted} project(s) completed</span>
                <span className="font-bold text-navy">{interest.score}% affinity</span>
              </div>
            </HoverLiftCard>
          ))}
        </div>
      </div>
      )}
    </PortalShell>
  );
}
