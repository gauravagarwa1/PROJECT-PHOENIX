"use client";

import React from "react";
import { Compass } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";
import { computeCareerRecommendations, computeStreamEvidence } from "@/services/recommendationService";

export default function ParentCareersPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<Compass className="h-6 w-6" />}
          title="No linked learner profile"
          description="Career exploration insights will appear once your child profile is active."
        />
      </PortalShell>
    );
  }
  const careers = computeCareerRecommendations(child, db.careers).slice(0, 4);
  const streams = computeStreamEvidence(child, db.studentProjects);

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`Exploratory Insights · ${child.name}`}
        title="Career & Stream Exploration"
        description="Understand which academic streams and career domains align with your child's demonstrated curiosity—designed to inform supportive family conversations."
      />

      <HoverLiftCard className="p-6 space-y-4">
        <h2 className="text-base font-bold text-navy">Class 11–12 Stream Affinity Signals (Advisory)</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          {streams.map((s) => (
            <div key={s.stream} className="rounded-xl bg-lavender-50 border border-phoenix-100 p-4 space-y-2">
              <div className="flex justify-between text-sm font-bold text-navy">
                <span>{s.stream}</span>
                <span className="text-phoenix-700">{s.affinityScore}%</span>
              </div>
              <AnimatedProgressBar value={s.affinityScore} heightClass="h-2" />
              <p className="text-xs text-navy-600">{s.evidencePoints[0]}</p>
            </div>
          ))}
        </div>
      </HoverLiftCard>

      <div className="grid md:grid-cols-2 gap-5">
        {careers.map((rec) => (
          <HoverLiftCard key={rec.career.id} className="p-5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-phoenix-700 flex items-center gap-1">
                <Compass className="h-3.5 w-3.5" /> {rec.career.category}
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                {rec.matchPercentage}% signal
              </span>
            </div>
            <h3 className="text-base font-bold text-navy">{rec.career.title}</h3>
            <p className="text-xs text-navy-600">{rec.explanation}</p>
          </HoverLiftCard>
        ))}
      </div>
    </PortalShell>
  );
}
