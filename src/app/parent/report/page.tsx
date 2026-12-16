"use client";

import React from "react";
import { CheckCircle2, Printer, Sparkles } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";
import { computeCareerRecommendations } from "@/services/recommendationService";

export default function ParentAnnualReportPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="No linked learner profile"
          description="Annual development reports will appear once your child profile is active."
        />
      </PortalShell>
    );
  }

  const approved = db.studentProjects.filter(
    (sp) => sp.studentId === child.id && sp.status === "approved"
  );
  const topCareers = computeCareerRecommendations(child, db.careers).slice(0, 3);

  const areasForImprovement = [
    "Factor seasonal/utilization assumptions into quantitative engineering models (noted on Solar Audit).",
    "Deepen SQL & statistical analysis practice to pair with strong hands-on IoT prototyping.",
  ];

  const suggestedActivities = [
    "Complete 'Neighborhood Kirana Digital Inventory Prototype' to explore Commerce + Technology synergy.",
    "Join Dr. Kavita Rao's Dec 6 Stream Evidence Review with family.",
    "Explore Saturday mentorship Q&A with VerdantGrid Energy sustainability architects.",
  ];

  return (
    <PortalShell role="parent">
      <PageHeader
        badge="Comprehensive Student Development Report"
        title={`Annual Development Report · ${child.name}`}
        description={`${child.classOrYear} (${child.section ?? ""}) · ${child.institution} · Academic Year 2026`}
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white no-print"
          >
            <Printer className="h-3.5 w-3.5" /> Print / Save PDF
          </button>
        }
      />

      <div className="grid md:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">
            1. Projects Completed ({child.completedProjectsCount})
          </h2>
          <div className="space-y-2">
            {approved.map((sp) => {
              const pr = db.projects.find((p) => p.id === sp.projectId);
              return (
                <div key={sp.id} className="rounded-xl bg-lavender-50 p-3 flex justify-between text-xs">
                  <span className="font-bold text-navy">{pr?.title}</span>
                  <span className="font-bold text-emerald-700">
                    {sp.teacherReview?.finalScore ?? 88}/100
                  </span>
                </div>
              );
            })}
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">2. Skills Demonstrated</h2>
          <div className="flex flex-wrap gap-2">
            {child.skills.map((sk) => (
              <span key={sk.name} className="inline-flex items-center gap-1 rounded-xl bg-phoenix-50 border border-phoenix-200 px-3 py-1.5 text-xs font-semibold text-navy">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                {sk.name} ({sk.level}%)
              </span>
            ))}
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">3. Emerging Interests & Career Domains Explored</h2>
          <ul className="space-y-2 text-xs text-navy-700">
            {child.interests.map((i) => (
              <li key={i.domain} className="flex justify-between rounded-lg bg-lavender-50 px-3 py-2">
                <span className="font-bold text-navy">{i.domain}</span>
                <span>{i.score}% affinity · {i.projectsCompleted} projects ({i.trend})</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-phoenix-800 font-semibold pt-1">
            Explored Career Alignments: {topCareers.map((c) => c.career.title).join(", ")}
          </p>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-navy mb-2">4. Areas for Improvement</h2>
            <ul className="space-y-1.5 text-xs text-navy-700 list-disc pl-4">
              {areasForImprovement.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
          <div className="border-t border-phoenix-100 pt-3">
            <h2 className="text-base font-bold text-navy mb-2 flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-phoenix-600" />
              5. Suggested Future Activities
            </h2>
            <ul className="space-y-1.5 text-xs text-navy-700 list-disc pl-4">
              {suggestedActivities.map((act) => (
                <li key={act}>{act}</li>
              ))}
            </ul>
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
