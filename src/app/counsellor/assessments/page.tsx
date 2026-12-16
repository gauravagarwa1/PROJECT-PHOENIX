"use client";

import React, { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function CounsellorAssessmentsPage() {
  const { db } = usePhoenix();
  const [studentId, setStudentId] = useState(db.students[0]?.id ?? "");
  const student = db.students.find((s) => s.id === studentId) ?? db.students[0];

  if (!student) {
    return (
      <PortalShell role="counsellor">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No assigned students yet"
          description="Student interest and skill assessments will appear once learners are assigned to your caseload."
        />
      </PortalShell>
    );
  }

  const skillData = student.skills.slice(0, 6).map((s) => ({ name: s.name, score: s.level }));
  const interestData = student.interests.map((i) => ({ name: i.domain, score: i.score }));

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Diagnostic Alignment"
        title="Interest & Skill Assessment"
        description="Compare what a student enjoys against where they have demonstrated verified execution."
        actions={
          <select
            value={student.id}
            onChange={(e) => setStudentId(e.target.value)}
            className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-bold text-navy"
          >
            {db.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.classOrYear})
              </option>
            ))}
          </select>
        }
      />

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Verified Skill Evidence ({student.name})</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={skillData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="score" fill="#6D28D9" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">Tracked Domain Interests</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={interestData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="score" fill="#4338CA" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
