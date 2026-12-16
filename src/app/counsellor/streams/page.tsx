"use client";

import React, { useState } from "react";
import { ShieldCheck, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeStreamEvidence } from "@/services/recommendationService";
import { STREAM_EXPLORATION_GUIDES } from "@/data/seedCatalog";

export default function CounsellorStreamsPage() {
  const { db } = usePhoenix();
  const [studentId, setStudentId] = useState(db.students[0]?.id ?? "stu-aarav");
  const student = db.students.find((s) => s.id === studentId) ?? db.students[0];

  if (!student) {
    return (
      <PortalShell role="counsellor">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No assigned students yet"
          description="Stream exploration evidence will appear once learners are assigned to your caseload."
        />
      </PortalShell>
    );
  }

  const evidence = computeStreamEvidence(student, db.studentProjects);

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Non-Coercive Advisory"
        title="Stream Exploration Workbench"
        description="Present project and skill evidence across Science, Commerce, Humanities, and Vocational tracks without forcing an automated choice."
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

      <div className="rounded-2xl border border-phoenix-200 bg-phoenix-50 p-4 flex items-center gap-3 text-xs text-phoenix-900">
        <ShieldCheck className="h-5 w-5 text-phoenix-700 shrink-0" />
        <span>
          <strong>Human Agency Policy:</strong> Project Phoenix surfaces affinity evidence to spark reflection—it never locks or auto-assigns a student&apos;s academic stream.
        </span>
      </div>

      <div className="grid md:grid-cols-2 gap-5">
        {evidence.map((ev) => {
          const guide = STREAM_EXPLORATION_GUIDES.find((g) => g.stream === ev.stream)!;
          return (
            <HoverLiftCard key={ev.stream} className="p-6 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-bold text-navy">{ev.stream}</h3>
                <span className="rounded-full bg-phoenix-100 px-3 py-1 text-xs font-extrabold text-phoenix-800">
                  {ev.affinityScore}% signal
                </span>
              </div>
              <AnimatedProgressBar value={ev.affinityScore} heightClass="h-2" />
              <p className="text-xs text-navy-600">{guide.overview}</p>
              <ul className="space-y-1 text-xs text-navy-700 list-disc pl-4">
                {ev.evidencePoints.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
              <p className="text-[11px] text-navy-500 italic">{ev.cautionNote}</p>
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
