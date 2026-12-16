"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Compass, GraduationCap, Layers } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { STREAM_EXPLORATION_GUIDES } from "@/data/seedCatalog";
import { getActiveStudent } from "@/lib/studentHelpers";
import { computeStreamEvidence } from "@/services/recommendationService";

const TRACK_CATS = ["All", "Technical", "Business", "Science", "Humanities", "Professional"] as const;

export default function StudentHigherEdPage() {
  const { db, session } = usePhoenix();
  const [sectionView, setSectionView] = useState<"all" | "streams" | "degrees">("all");
  const [cat, setCat] = useState<string>("All");

  const student = getActiveStudent(db, session);
  const streamEvidence = student
    ? computeStreamEvidence(student, db.studentProjects ?? [])
    : [];

  const specs = (db.specializations ?? []).filter(
    (s) => cat === "All" || s.category === cat
  );

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Stage 3 & 4 · Academic Streams & Higher Education"
        title="Higher Ed & Streams Explorer"
        description="Compare Class 11–12 academic streams backed by your project evidence, and explore university degree tracks mapped to industry capstones."
      />

      {/* Section Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: "all", label: "All Streams & Degrees" },
          { id: "streams", label: "Class 11–12 Streams (4)" },
          { id: "degrees", label: `Degree Specializations (${db.specializations?.length ?? 0})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionView(tab.id as "all" | "streams" | "degrees")}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
              sectionView === tab.id
                ? "bg-phoenix-gradient text-white shadow-sm"
                : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* School Streams Section */}
      {(sectionView === "all" || sectionView === "streams") && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <Layers className="h-4 w-4 text-phoenix-600" />
                Stream Exploration & Personal Evidence Fit
              </h2>
              <p className="text-xs text-navy-600 mt-0.5">
                {student
                  ? `Ranked for ${student.name} (${student.classOrYear}) using demonstrated interests and approved builds.`
                  : "Overview of Science, Commerce, Humanities, and Vocational pathways."}
              </p>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            {(streamEvidence.length > 0
              ? streamEvidence.map((ev) => ({
                  ev,
                  guide: STREAM_EXPLORATION_GUIDES.find((g) => g.stream === ev.stream),
                }))
              : STREAM_EXPLORATION_GUIDES.map((guide) => ({
                  ev: null,
                  guide,
                }))
            ).map(({ ev, guide }) => {
              if (!guide) return null;
              return (
                <HoverLiftCard key={guide.stream} className="p-6 space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                        {guide.stream} Stream
                      </span>
                      <h3 className="text-base font-bold text-navy mt-1.5">{guide.headline}</h3>
                    </div>
                    {ev && (
                      <span className="rounded-xl bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-bold text-emerald-800 shrink-0">
                        {ev.affinityScore}% Fit
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-navy-600 leading-relaxed">{guide.overview}</p>

                  {ev && ev.evidencePoints.length > 0 && (
                    <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3 space-y-1">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-phoenix-700">
                        Your Demonstrated Signals
                      </p>
                      {ev.evidencePoints.map((pt) => (
                        <p key={pt} className="text-xs text-navy-700 flex items-start gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500 mb-1.5">
                      Core Subjects
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {guide.coreSubjects.map((sub) => (
                        <span
                          key={sub}
                          className="rounded-md bg-white border border-phoenix-200 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                        >
                          {sub}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500 mb-1">
                      Emerging Careers
                    </p>
                    <p className="text-xs font-semibold text-phoenix-800">
                      {guide.emergingCareers.join(" · ")}
                    </p>
                  </div>
                </HoverLiftCard>
              );
            })}
          </div>
        </section>
      )}

      {/* Higher Education Degree Tracks Section */}
      {(sectionView === "all" || sectionView === "degrees") && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <GraduationCap className="h-4 w-4 text-phoenix-600" />
                Stage 4 Higher Education Degree Tracks & Specializations
              </h2>
              <p className="text-xs text-navy-600 mt-0.5">
                Filter university specializations and jump directly into matching Phoenix projects.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TRACK_CATS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCat(c)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    cat === c
                      ? "bg-phoenix-gradient text-white"
                      : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {specs.length === 0 ? (
            <EmptyState
              icon={<Compass className="h-6 w-6" />}
              title="No specializations match this category"
              description="Try selecting All or another degree discipline filter above."
              action={
                <button
                  type="button"
                  onClick={() => setCat("All")}
                  className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
                >
                  Show All Specializations
                </button>
              }
            />
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {specs.map((spec) => (
                <HoverLiftCard key={spec.id} className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                        {spec.category} · {spec.degree}
                      </span>
                      <h3 className="text-lg font-bold text-navy mt-1.5">{spec.specialization}</h3>
                    </div>
                    <GraduationCap className="h-5 w-5 text-phoenix-600 shrink-0" />
                  </div>

                  <p className="text-xs text-navy-600 leading-relaxed">{spec.overview}</p>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500 mb-1.5">
                      Core Skills Built
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {spec.requiredSkills.map((sk) => (
                        <span
                          key={sk}
                          className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500 mb-1.5">
                      Career Outcomes
                    </p>
                    <p className="text-xs font-semibold text-phoenix-800">
                      {spec.careerOutcomes.join(" · ")}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-phoenix-100 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500">
                      Relevant Phoenix Projects
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {spec.relevantProjectIds.map((pid) => {
                        const pr = (db.projects ?? []).find((p) => p.id === pid);
                        if (!pr) return null;
                        return (
                          <Link
                            key={pr.id}
                            href={`/student/projects/${pr.id}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-phoenix-50 px-2.5 py-1 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
                          >
                            {pr.title} <ArrowRight className="h-3 w-3" />
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </HoverLiftCard>
              ))}
            </div>
          )}
        </section>
      )}
    </PortalShell>
  );
}
