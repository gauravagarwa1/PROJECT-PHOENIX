"use client";

import React from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Compass, Layers, Sparkles } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { ACADEMIC_STAGES, STREAM_EXPLORATION_GUIDES } from "@/data/seedCatalog";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { computeStreamEvidence } from "@/services/recommendationService";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";

export default function StudentJourneyPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Compass className="h-6 w-6" />}
          title="Student profile loading"
          description="Your learning journey roadmap will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const currentIdx = ACADEMIC_STAGES.findIndex((s) => s.id === student.stageId);
  const streamEvidence = computeStreamEvidence(student, db.studentProjects);

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Continuous Growth Roadmap"
        title="My Learning Journey (Class 6 → Employment)"
        description={`Tracking ${student.name}'s progression from foundational curiosity to specialization and verified readiness.`}
      />

      {/* 6-Stage Interactive Timeline */}
      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {ACADEMIC_STAGES.map((stage, idx) => {
          const isCompleted = idx < currentIdx;
          const isCurrent = idx === currentIdx;
          return (
            <HoverLiftCard
              key={stage.id}
              className={`p-5 space-y-3 ${
                isCurrent ? "ring-2 ring-phoenix-500 bg-phoenix-50/40" : ""
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-phoenix-700">
                  Stage {stage.stageNumber} · {stage.shortLabel}
                </span>
                {isCompleted ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Completed
                  </span>
                ) : isCurrent ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-phoenix-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                    <Sparkles className="h-3 w-3" /> Current Stage
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-navy-400">
                    <Circle className="h-3.5 w-3.5" /> Upcoming
                  </span>
                )}
              </div>
              <h3 className="text-base font-bold text-navy">{stage.label}</h3>
              <p className="text-xs text-navy-600 leading-relaxed">{stage.description}</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {stage.keyFocus.map((f) => (
                  <span
                    key={f}
                    className="rounded-lg bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                  >
                    {f}
                  </span>
                ))}
              </div>
            </HoverLiftCard>
          );
        })}
      </div>

      {/* Stage 2 Stream Exploration Module (Non-Coercive) */}
      <section className="rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-phoenix-600">
              <Layers className="h-4 w-4" />
              Stage 2 Stream Exploration Module
            </span>
            <h2 className="text-xl font-bold text-navy font-display mt-1">
              Evidence-Based Class 11–12 Stream Signals (Advisory Only)
            </h2>
            <p className="text-xs text-navy-600 mt-1">
              Signals are computed from your completed projects and interests—never forcing you into a single stream.
            </p>
          </div>
          <Link
            href="/student/projects"
            className="rounded-xl border border-phoenix-200 bg-phoenix-50 px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100 shrink-0"
          >
            Try Projects Across Streams
          </Link>
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          {streamEvidence.map((ev) => {
            const guide = STREAM_EXPLORATION_GUIDES.find((g) => g.stream === ev.stream)!;
            return (
              <div
                key={ev.stream}
                className="rounded-2xl border border-phoenix-100 bg-lavender-50/70 p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-navy">{ev.stream}</h3>
                    <p className="text-xs font-medium text-phoenix-700">{guide.headline}</p>
                  </div>
                  <span className="rounded-full bg-white border border-phoenix-200 px-3 py-1 text-xs font-extrabold text-phoenix-800">
                    {ev.affinityScore}% affinity
                  </span>
                </div>
                <AnimatedProgressBar value={ev.affinityScore} heightClass="h-2" />
                <ul className="space-y-1.5 text-xs text-navy-700">
                  {ev.evidencePoints.map((pt) => (
                    <li key={pt} className="flex items-start gap-1.5">
                      <Compass className="h-3.5 w-3.5 text-phoenix-600 mt-0.5 shrink-0" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-navy-500 italic border-t border-phoenix-100 pt-2">
                  {ev.cautionNote}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </PortalShell>
  );
}
