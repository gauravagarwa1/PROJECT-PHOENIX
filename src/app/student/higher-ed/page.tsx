"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, GraduationCap } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

const TRACK_CATS = ["All", "Technical", "Business", "Science", "Humanities", "Professional"] as const;

export default function StudentHigherEdPage() {
  const { db } = usePhoenix();
  const [cat, setCat] = useState<string>("All");

  const specs = db.specializations.filter((s) => cat === "All" || s.category === cat);

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Stage 4 Higher Education & Specialization"
        title="Degree Tracks & Specialization Explorer"
        description="Explore technical, business, science, humanities, and professional degree specializations mapped to real industry capstones."
      />

      <div className="flex flex-wrap gap-2">
        {TRACK_CATS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCat(c)}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
              cat === c
                ? "bg-phoenix-gradient text-white"
                : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
            }`}
          >
            {c}
          </button>
        ))}
      </div>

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
                  <span key={sk} className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700">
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
                  const pr = db.projects.find((p) => p.id === pid);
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
    </PortalShell>
  );
}
