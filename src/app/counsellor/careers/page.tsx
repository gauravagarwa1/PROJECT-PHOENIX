"use client";

import React, { useState } from "react";
import { Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeCareerRecommendations } from "@/services/recommendationService";

export default function CounsellorCareersPage() {
  const { db } = usePhoenix();
  const [studentId, setStudentId] = useState(db.students[0]?.id ?? "stu-aarav");
  const student = db.students.find((s) => s.id === studentId) ?? db.students[0];

  if (!student) {
    return (
      <PortalShell role="counsellor">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No assigned students yet"
          description="Career pathway mapping will appear once learners are assigned to your counselling caseload."
        />
      </PortalShell>
    );
  }

  const recs = computeCareerRecommendations(student, db.careers);

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Evidence-to-Career Mapping"
        title="Career Pathways Explorer"
        description="Inspect ranked career recommendations and required skill gaps for any counselee."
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

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {recs.map((r) => (
          <HoverLiftCard key={r.career.id} className="p-5 space-y-2.5">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-phoenix-700">{r.career.category}</span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                {r.matchPercentage}%
              </span>
            </div>
            <h3 className="text-base font-bold text-navy">{r.career.title}</h3>
            <p className="text-xs text-navy-600">{r.explanation}</p>
            <p className="text-[11px] text-navy-500">
              Gaps to build: {r.missingOrLowSkills.join(", ") || "Well aligned"}
            </p>
          </HoverLiftCard>
        ))}
      </div>
    </PortalShell>
  );
}
