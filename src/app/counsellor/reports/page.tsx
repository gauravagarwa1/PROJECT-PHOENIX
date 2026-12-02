"use client";

import React from "react";
import { Printer } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeCareerRecommendations } from "@/services/recommendationService";

export default function CounsellorReportsPage() {
  const { db } = usePhoenix();

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Guidance Summaries"
        title="Student Development Reports"
        description="Consolidated evidence summaries prepared for student-counsellor-family alignment."
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-navy no-print"
          >
            <Printer className="h-3.5 w-3.5" /> Print Reports
          </button>
        }
      />

      <div className="grid md:grid-cols-2 gap-5">
        {db.students.map((st) => {
          const topCareer = computeCareerRecommendations(st, db.careers)[0];
          return (
            <HoverLiftCard key={st.id} className="p-5 space-y-2.5">
              <div className="flex justify-between">
                <h3 className="text-base font-bold text-navy">{st.name}</h3>
                <span className="text-xs font-bold text-phoenix-700">{st.classOrYear}</span>
              </div>
              <p className="text-xs text-navy-600">
                Completed Projects: <strong>{st.completedProjectsCount}</strong> · Overall Progress:{" "}
                <strong>{st.overallProgress}%</strong>
              </p>
              <p className="text-xs text-navy-700">
                Top Exploratory Career Fit: <strong>{topCareer?.career.title}</strong> ({topCareer?.matchPercentage}%)
              </p>
              <p className="text-xs text-navy-500">
                Strongest Domains: {st.interests.slice(0, 2).map((i) => `${i.domain} (${i.score}%)`).join(", ")}
              </p>
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
