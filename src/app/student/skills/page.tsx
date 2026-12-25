"use client";

import React from "react";
import { Award, CheckCircle2, Target } from "lucide-react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

export default function StudentSkillsPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  const radarData = student.skills.slice(0, 6).map((s) => ({
    subject: s.name.length > 16 ? `${s.name.slice(0, 14)}…` : s.name,
    level: s.level,
    fullMark: 100,
  }));

  return (
    <PortalShell role="student">
      <PageHeader
        badge={`${student.skills.length} Verified & Developing Skills`}
        title="My Skills Matrix"
        description="Skills grow automatically whenever a teacher approves your practical project submissions."
      />

      {student.skills.length === 0 ? (
        <EmptyState
          icon={<Target className="h-6 w-6" />}
          title="No skills recorded yet"
          description="Complete project submissions and receive teacher approvals to unlock verified skill scores."
        />
      ) : (
      <>
      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-3">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Target className="h-4 w-4 text-phoenix-600" />
            Competency Radar
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke="#DDD6FE" />
                <PolarAngleAxis dataKey="subject" tick={{ fontSize: 10, fill: "#334155" }} />
                <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                <Radar
                  name={student.name}
                  dataKey="level"
                  stroke="#6D28D9"
                  fill="#7C3AED"
                  fillOpacity={0.35}
                />
                <Tooltip />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>

        <div className="lg:col-span-7 grid sm:grid-cols-2 gap-4">
          {student.skills.map((skill) => (
            <HoverLiftCard key={skill.name} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-phoenix-600">
                    {skill.category}
                  </span>
                  <h3 className="text-sm font-bold text-navy">{skill.name}</h3>
                </div>
                <span className="text-sm font-extrabold text-phoenix-700">{skill.level}%</span>
              </div>
              <AnimatedProgressBar value={skill.level} heightClass="h-2" />
              <div className="flex items-center justify-between text-[11px] text-navy-500">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  {skill.verifiedCount} verified project(s)
                </span>
                <span>Updated {skill.lastUpdated}</span>
              </div>
            </HoverLiftCard>
          ))}
        </div>
      </div>

      <HoverLiftCard className="p-6 space-y-3">
        <h3 className="text-sm font-bold text-navy flex items-center gap-2">
          <Award className="h-4 w-4 text-phoenix-600" />
          Earned Skill Badges
        </h3>
        {student.badges.length === 0 ? (
          <p className="text-xs text-navy-500">No badges earned yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {student.badges.map((b) => (
              <span
                key={b}
                className="rounded-full bg-phoenix-100 border border-phoenix-200 px-3.5 py-1.5 text-xs font-bold text-phoenix-800"
              >
                ★ {b}
              </span>
            ))}
          </div>
        )}
      </HoverLiftCard>
      </>
      )}
    </PortalShell>
  );
}
