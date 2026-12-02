"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, Layers, Sparkles } from "lucide-react";
import { ACADEMIC_STAGES, STREAM_EXPLORATION_GUIDES } from "@/data/seedCatalog";
import { usePhoenix } from "@/context/PhoenixContext";
import { AcademicStageId } from "@/types/phoenix";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";

export default function ExplorePage() {
  const { db } = usePhoenix();
  const [selectedStage, setSelectedStage] = useState<AcademicStageId | "all">("all");

  const filteredProjects =
    selectedStage === "all"
      ? db.projects
      : db.projects.filter((p) => p.stageId === selectedStage);

  return (
    <div className="min-h-screen bg-lavender-50">
      <header className="bg-white border-b border-phoenix-100 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-phoenix-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Project Phoenix
          </Link>
          <Link
            href="/login"
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-sm font-bold text-white shadow-sm hover:opacity-95"
          >
            Enter Demo Portal
          </Link>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        <div className="space-y-3 max-w-3xl">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-phoenix-100 px-3 py-1 text-xs font-bold text-phoenix-700">
            <Sparkles className="h-3.5 w-3.5" />
            Class 6 to Employment Curriculum Map
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-navy font-display">
            Explore Every Stage, Stream & Practical Project
          </h1>
          <p className="text-sm sm:text-base text-navy-600">
            Filter all {db.projects.length} seeded real-world projects across Stage 1 (Class 6–8) through Graduation, Industry Challenges, and Career Readiness.
          </p>
        </div>

        {/* Stage Filter Pills */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedStage("all")}
            className={`rounded-full px-4 py-2 text-xs font-bold transition ${
              selectedStage === "all"
                ? "bg-phoenix-gradient text-white"
                : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
            }`}
          >
            All Stages ({db.projects.length})
          </button>
          {ACADEMIC_STAGES.filter((s) => s.id !== "stage_6_employment").map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setSelectedStage(st.id)}
              className={`rounded-full px-4 py-2 text-xs font-bold transition ${
                selectedStage === st.id
                  ? "bg-phoenix-gradient text-white"
                  : "bg-white border border-phoenix-200 text-navy-700 hover:bg-phoenix-50"
              }`}
            >
              {st.shortLabel}
            </button>
          ))}
        </div>

        {/* Projects Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredProjects.map((p) => (
            <HoverLiftCard key={p.id} className="p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                    {p.academicLevel}
                  </span>
                  <span className="text-[11px] font-semibold text-navy-500">{p.domain}</span>
                </div>
                <h3 className="text-base font-bold text-navy">{p.title}</h3>
                <p className="text-xs text-navy-600 mt-2 leading-relaxed">{p.shortDescription}</p>
                <div className="flex flex-wrap gap-1.5 mt-4">
                  {p.skills.slice(0, 3).map((sk) => (
                    <span
                      key={sk}
                      className="rounded-lg bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                    >
                      {sk}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-5 pt-4 border-t border-phoenix-100 flex items-center justify-between">
                <span className="text-xs font-semibold text-navy-500">
                  {p.difficulty} · {p.estimatedHours}h
                </span>
                <Link
                  href="/login"
                  className="text-xs font-bold text-phoenix-700 hover:text-phoenix-900 inline-flex items-center gap-1"
                >
                  Open in Demo <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </HoverLiftCard>
          ))}
        </div>

        {/* Class 9-10 Stream Explorer Preview */}
        <section className="space-y-6 pt-6 border-t border-phoenix-200">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-phoenix-600" />
            <h2 className="text-2xl font-bold text-navy font-display">
              Stage 2 Stream Exploration (Class 9–10 Non-Coercive Guide)
            </h2>
          </div>
          <div className="grid sm:grid-cols-2 gap-5">
            {STREAM_EXPLORATION_GUIDES.map((g) => (
              <div key={g.stream} className="rounded-2xl border border-phoenix-100 bg-white p-6 shadow-card space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold text-navy">{g.stream}</h3>
                  <BookOpen className="h-4 w-4 text-phoenix-600" />
                </div>
                <p className="text-xs font-semibold text-phoenix-700">{g.headline}</p>
                <p className="text-xs text-navy-600 leading-relaxed">{g.overview}</p>
                <div className="flex flex-wrap gap-1.5">
                  {g.coreSubjects.map((sub) => (
                    <span key={sub} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                      {sub}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
