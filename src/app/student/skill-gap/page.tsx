"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, CheckCircle2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { CareerGuidanceTabs } from "@/components/student/SectionTabs";
import { AnimatedCounter, AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { computeSkillGapReport } from "@/services/recommendationService";

export default function StudentSkillGapPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  const defaultCareerId =
    db.careers.find((c) => c.id === "career-data-analyst")?.id ??
    student?.targetCareerId ??
    db.careers[0]?.id ??
    "";

  const [selectedCareerId, setSelectedCareerId] = useState<string>(defaultCareerId);

  const career =
    db.careers.find((c) => c.id === selectedCareerId) ?? db.careers[0];
  if (!student || !career) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<AlertCircle className="h-6 w-6" />}
          title={!student ? "Student profile loading" : "Career benchmarks loading"}
          description="Skill gap comparisons will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }
  const report = computeSkillGapReport(student, career);

  const chartData = report.items.map((item) => ({
    skill: item.skillName,
    Current: item.currentLevel,
    Target: item.targetLevel,
  }));

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Current Skills vs. Target Role Benchmark"
        title="Skill Gap Analysis"
        description="Compare your verified skill levels against any target profession to uncover exact gaps and next projects."
        actions={
          <select
            aria-label="Select target career"
            value={career.id}
            onChange={(e) => setSelectedCareerId(e.target.value)}
            className="rounded-xl border border-phoenix-300 bg-white px-4 py-2 text-xs font-bold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
          >
            {db.careers.map((c) => (
              <option key={c.id} value={c.id}>
                Target: {c.title}
              </option>
            ))}
          </select>
        }
      />

      <CareerGuidanceTabs />

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-4 p-6 flex flex-col justify-between bg-phoenix-gradient text-white border-0">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-phoenix-200">
              Target Readiness · {career.title}
            </p>
            <p className="text-5xl font-extrabold font-display mt-2">
              <AnimatedCounter value={report.readinessScore} suffix="%" />
            </p>
            <p className="text-xs text-phoenix-100 mt-3 leading-relaxed">
              Comparing {student.name}&apos;s current verified skills against industry entry benchmarks for {career.title}.
            </p>
          </div>
          <div className="mt-6 space-y-2 text-xs">
            <div className="flex justify-between">
              <span>Existing / Developing Skills</span>
              <strong>{report.existingSkills.length}</strong>
            </div>
            <div className="flex justify-between">
              <span>Priority Skill Gaps</span>
              <strong>{report.missingSkills.length}</strong>
            </div>
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="lg:col-span-8 p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">
            Visual Skill Comparison: Current vs. Target Requirement
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: -14, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="skill" tick={{ fontSize: 11, fill: "#334155" }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar dataKey="Current" fill="#7C3AED" radius={[6, 6, 0, 0]} />
                <Bar dataKey="Target" fill="#C4B5FD" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>
      </div>

      {/* Breakdown Cards */}
      <div className="grid md:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-4">
          <h3 className="text-base font-bold text-navy flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            Existing & Developing Skills
          </h3>
          <div className="space-y-3">
            {report.items.map((item) => (
              <div key={item.skillName} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-navy">{item.skillName}</span>
                  <span className={item.gap === 0 ? "text-emerald-700" : "text-phoenix-700"}>
                    {item.currentLevel}% / {item.targetLevel}% target
                    {item.gap > 0 ? ` (−${item.gap}% gap)` : " ✓ Met"}
                  </span>
                </div>
                <AnimatedProgressBar
                  value={Math.min(100, Math.round((item.currentLevel / item.targetLevel) * 100))}
                  colorClass={item.gap === 0 ? "bg-emerald-500" : "bg-phoenix-gradient"}
                  heightClass="h-2"
                />
              </div>
            ))}
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-4">
          <h3 className="text-base font-bold text-navy flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            Recommended Projects & Learning Activities
          </h3>
          <div className="space-y-2.5">
            {career.developmentRecommendations.map((act) => (
              <div
                key={act}
                className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3 text-xs text-navy-700"
              >
                {act}
              </div>
            ))}
          </div>
          <div className="pt-2 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-navy-500">
              Projects Closing These Gaps
            </p>
            {career.relatedProjectIds.map((pid) => {
              const p = db.projects.find((proj) => proj.id === pid);
              if (!p) return null;
              return (
                <Link
                  key={p.id}
                  href={`/student/projects/${p.id}`}
                  className="flex items-center justify-between rounded-xl border border-phoenix-200 bg-white p-3 hover:bg-phoenix-50 transition"
                >
                  <div>
                    <p className="text-xs font-bold text-navy">{p.title}</p>
                    <p className="text-[11px] text-navy-500">{p.academicLevel} · {p.domain}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-phoenix-600" />
                </Link>
              );
            })}
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
