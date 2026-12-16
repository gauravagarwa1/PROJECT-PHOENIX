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
import { Target } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";

export default function ParentSkillsPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<Target className="h-6 w-6" />}
          title="No linked learner profile"
          description="Skills and emerging interests will appear once your child profile is active."
        />
      </PortalShell>
    );
  }

  const interestData = child.interests.map((i) => ({ domain: i.domain, score: i.score }));

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={child.name}
        title="Skills & Emerging Interests"
        description="Evidence-backed capabilities verified through hands-on projects alongside natural interest patterns."
      />

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy">Demonstrated Skills</h2>
          <div className="space-y-3">
            {child.skills.map((sk) => (
              <div key={sk.name} className="space-y-1">
                <div className="flex justify-between text-xs font-semibold text-navy">
                  <span>{sk.name}</span>
                  <span className="text-phoenix-700">{sk.level}% ({sk.verifiedCount} verified)</span>
                </div>
                <AnimatedProgressBar value={sk.level} heightClass="h-2" />
              </div>
            ))}
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy">Emerging Domain Interests</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={interestData} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="domain" tick={{ fontSize: 11 }} width={100} />
                <Tooltip />
                <Bar dataKey="score" fill="#6D28D9" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
