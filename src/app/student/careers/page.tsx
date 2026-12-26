"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Briefcase, CheckCircle2, Search, Target } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { CareerGuidanceTabs } from "@/components/student/SectionTabs";
import { AnimatedProgressBar, HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { computeCareerRecommendations } from "@/services/recommendationService";
import { CareerPathway } from "@/types/phoenix";

const CATEGORIES = [
  "All",
  "Technology",
  "Healthcare",
  "Engineering",
  "Business",
  "Finance",
  "Research",
  "Design",
  "Environment",
  "Education",
  "Social sciences",
  "Public service",
] as const;

export default function StudentCareersPage() {
  const { db, updateStudentProfile } = usePhoenix();
  const student = getActiveStudent(db);

  const [category, setCategory] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [selectedCareer, setSelectedCareer] = useState<CareerPathway | null>(null);

  const recommendations = useMemo(
    () => (student ? computeCareerRecommendations(student, db.careers) : []),
    [student, db.careers]
  );

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Briefcase className="h-6 w-6" />}
          title="Student profile loading"
          description="Career recommendations will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const filtered = recommendations.filter((r) => {
    if (category !== "All" && r.career.category !== category) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        r.career.title.toLowerCase().includes(q) ||
        r.career.overview.toLowerCase().includes(q) ||
        r.career.requiredSkills.some((s) => s.name.toLowerCase().includes(q))
      );
    }
    return true;
  });

  return (
    <PortalShell role="student">
      <PageHeader
        badge="11 Professional Categories · Evidence-Ranked"
        title="Career Discovery Engine"
        description="Explore careers ranked by your demonstrated project skills and interests—or explore any category independently."
      />

      <CareerGuidanceTabs />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-navy-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search careers, roles, or required skills..."
            className="w-full rounded-xl border border-phoenix-200 bg-white pl-10 pr-4 py-2.5 text-xs font-medium text-navy"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
              category === cat
                ? "bg-phoenix-gradient text-white shadow-sm"
                : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((rec) => {
          const isTarget = student.targetCareerId === rec.career.id;
          return (
            <HoverLiftCard key={rec.career.id} className="p-6 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                    {rec.career.category}
                  </span>
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-extrabold text-emerald-700">
                    {rec.matchPercentage}% Fit
                  </span>
                </div>
                <h3 className="text-lg font-bold text-navy">{rec.career.title}</h3>
                <AnimatedProgressBar value={rec.matchPercentage} heightClass="h-1.5" />
                <p className="text-xs text-navy-600 leading-relaxed">{rec.career.overview}</p>

                <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3 text-xs text-navy-700">
                  <strong className="text-phoenix-800">Why recommended:</strong> {rec.explanation}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {rec.career.requiredSkills.slice(0, 4).map((sk) => (
                    <span
                      key={sk.name}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        rec.matchedSkills.includes(sk.name)
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {sk.name}
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-phoenix-100 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCareer(rec.career)}
                  className="flex-1 rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-bold text-navy-700 hover:bg-lavender-50"
                >
                  Pathway Details
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateStudentProfile(student.id, { targetCareerId: rec.career.id })
                  }
                  className={`flex-1 rounded-xl px-3 py-2 text-xs font-bold transition ${
                    isTarget
                      ? "bg-emerald-600 text-white"
                      : "bg-phoenix-gradient text-white hover:opacity-95"
                  }`}
                >
                  {isTarget ? "✓ Target Career" : "Set as Target"}
                </button>
              </div>
            </HoverLiftCard>
          );
        })}
      </div>

      <ModalShell
        open={Boolean(selectedCareer)}
        onClose={() => setSelectedCareer(null)}
        title={selectedCareer?.title ?? ""}
        subtitle={
          selectedCareer
            ? `${selectedCareer.category} · ${selectedCareer.averageGrowthOutlook}`
            : ""
        }
        maxWidth="max-w-2xl"
      >
        {selectedCareer && (
          <div className="space-y-5 text-sm">
            <p className="text-navy-700 leading-relaxed">{selectedCareer.overview}</p>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-phoenix-700 mb-2">
                Education Pathways (Class 11–12 → Higher Ed)
              </h4>
              <ul className="space-y-1.5 text-xs text-navy-700 list-disc pl-4">
                {selectedCareer.educationPathways.map((ep) => (
                  <li key={ep}>{ep}</li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-phoenix-700 mb-2">
                Development Recommendations
              </h4>
              <ul className="space-y-1.5 text-xs text-navy-700">
                {selectedCareer.developmentRecommendations.map((dr) => (
                  <li key={dr} className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>{dr}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-phoenix-700 mb-2">
                Related Phoenix Projects
              </h4>
              <div className="flex flex-wrap gap-2">
                {selectedCareer.relatedProjectIds.map((pid) => {
                  const pr = db.projects.find((p) => p.id === pid);
                  if (!pr) return null;
                  return (
                    <Link
                      key={pr.id}
                      href={`/student/projects/${pr.id}`}
                      onClick={() => setSelectedCareer(null)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-lavender-50 px-3 py-1.5 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
                    >
                      <Briefcase className="h-3.5 w-3.5" />
                      {pr.title}
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <Link
                href={`/student/skill-gap?career=${selectedCareer.id}`}
                onClick={() => setSelectedCareer(null)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
              >
                <Target className="h-3.5 w-3.5" />
                View Skill Gap Analysis
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        )}
      </ModalShell>
    </PortalShell>
  );
}
