"use client";

import React, { useEffect, useState } from "react";
import { Award, CheckCircle2, Compass, Target, TrendingUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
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

export function SkillsAndInterestsView({
  defaultTab = "skills",
}: {
  defaultTab?: "skills" | "interests";
}) {
  const { db, session } = usePhoenix();
  const student = getActiveStudent(db, session);
  const [activeTab, setActiveTab] = useState<"skills" | "interests">(defaultTab);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const qp = new URLSearchParams(window.location.search).get("tab");
    if (qp === "skills" || qp === "interests") {
      setActiveTab(qp);
    }
  }, []);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="Student profile loading"
          description="Your verified skills and emerging interests will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const radarData = student.skills.slice(0, 6).map((s) => ({
    subject: s.name.length > 16 ? `${s.name.slice(0, 14)}…` : s.name,
    level: s.level,
    fullMark: 100,
  }));

  const interestChartData = student.interests.map((i) => ({
    domain: i.domain,
    score: i.score,
  }));

  return (
    <PortalShell role="student">
      <PageHeader
        badge={`${student.skills.length} Skills · ${student.interests.length} Interests`}
        title="My Skills & Interests"
        description="Track verified competencies alongside your domain curiosity signals across completed projects."
      />

      {/* Separate Tabs inside Merged Skills & Interests Section */}
      <div
        role="tablist"
        aria-label="Skills and Interests sections"
        className="inline-flex flex-wrap gap-2 rounded-2xl border border-phoenix-100 bg-white p-1.5 shadow-sm"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "skills"}
          onClick={() => setActiveTab("skills")}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            activeTab === "skills"
              ? "bg-phoenix-gradient text-white shadow-sm"
              : "text-navy-700 hover:bg-lavender-50"
          }`}
        >
          <Target className="h-3.5 w-3.5" />
          Skills ({student.skills.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "interests"}
          onClick={() => setActiveTab("interests")}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            activeTab === "interests"
              ? "bg-phoenix-gradient text-white shadow-sm"
              : "text-navy-700 hover:bg-lavender-50"
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          Interests ({student.interests.length})
        </button>
      </div>

      {activeTab === "skills" ? (
        student.skills.length === 0 ? (
          <EmptyState
            icon={<Target className="h-6 w-6" />}
            title="No skills recorded yet"
            description="Complete project submissions and receive teacher approvals to unlock verified skill scores."
          />
        ) : (
          <div className="space-y-6">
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
          </div>
        )
      ) : student.interests.length === 0 ? (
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
                <BarChart
                  data={interestChartData}
                  layout="vertical"
                  margin={{ top: 5, right: 20, left: 25, bottom: 5 }}
                >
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
