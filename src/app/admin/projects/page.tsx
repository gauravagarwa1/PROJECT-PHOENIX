"use client";

import React, { useState } from "react";
import { Plus } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { AcademicStageId, DomainName, ProjectDifficulty } from "@/types/phoenix";

export default function AdminProjectsPage() {
  const { db, createCustomProject } = usePhoenix();
  const [openModal, setOpenModal] = useState(false);

  const [title, setTitle] = useState("");
  const [shortDescription, setShortDescription] = useState("");
  const [stageId, setStageId] = useState<AcademicStageId>("stage_2_9_10");
  const [domain, setDomain] = useState<DomainName>("Technology");
  const [difficulty, setDifficulty] = useState<ProjectDifficulty>("Intermediate");
  const [skillsText, setSkillsText] = useState("Python, Problem Solving, Data Analysis");

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const levelMap: Record<AcademicStageId, string> = {
      stage_1_6_8: "Class 6-8",
      stage_2_9_10: "Class 9-10",
      stage_3_11_12: "Class 11-12",
      stage_4_graduation: "Graduation",
      stage_5_career_prep: "Career Prep",
      stage_6_employment: "Employment",
    };
    createCustomProject({
      title,
      shortDescription,
      description: shortDescription,
      stageId,
      academicLevel: levelMap[stageId],
      domain,
      difficulty,
      estimatedHours: 12,
      realWorldProblem: shortDescription,
      learningObjectives: ["Apply domain principles to a practical deliverable"],
      skills: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
      instructions: ["Define baseline", "Build solution prototype", "Document findings"],
      milestones: [
        { id: "m1", title: "Research & Plan", description: "Outline approach." },
        { id: "m2", title: "Build & Validate", description: "Test deliverable." },
      ],
      submissionRequirements: ["Summary report", "Artifact link"],
      rubric: db.projects[0]?.rubric ?? [],
      defaultDeadlineDays: 14,
    });
    setTitle("");
    setShortDescription("");
    setOpenModal(false);
  };

  return (
    <PortalShell role="admin">
      <PageHeader
        badge={`${db.projects.length} Active Projects`}
        title="Institution Project Management"
        description="Manage the cross-stage project library and publish new custom interdisciplinary briefs."
        actions={
          <button
            type="button"
            onClick={() => setOpenModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Create Project Brief
          </button>
        }
      />

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {db.projects.map((p) => (
          <HoverLiftCard key={p.id} className="p-4 space-y-2">
            <div className="flex justify-between text-[11px] font-bold">
              <span className="text-phoenix-700">{p.academicLevel}</span>
              <span className="text-navy-500">{p.domain}</span>
            </div>
            <h3 className="text-sm font-bold text-navy">{p.title}</h3>
            <p className="text-xs text-navy-600 line-clamp-2">{p.shortDescription}</p>
          </HoverLiftCard>
        ))}
      </div>

      <ModalShell open={openModal} onClose={() => setOpenModal(false)} title="Publish New Project Brief">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div>
            <label className="block font-bold text-navy mb-1">Project Title</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
          </div>
          <div>
            <label className="block font-bold text-navy mb-1">Summary & Problem</label>
            <textarea rows={3} required value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} className="w-full rounded-xl border border-phoenix-200 p-2.5" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <select value={stageId} onChange={(e) => setStageId(e.target.value as AcademicStageId)} className="rounded-xl border border-phoenix-200 px-2 py-2">
              <option value="stage_1_6_8">Class 6–8</option>
              <option value="stage_2_9_10">Class 9–10</option>
              <option value="stage_3_11_12">Class 11–12</option>
              <option value="stage_4_graduation">Graduation</option>
            </select>
            <select value={domain} onChange={(e) => setDomain(e.target.value as DomainName)} className="rounded-xl border border-phoenix-200 px-2 py-2">
              <option value="Technology">Technology</option>
              <option value="Science">Science</option>
              <option value="Business">Business</option>
              <option value="Environment">Environment</option>
              <option value="Design">Design</option>
              <option value="Finance">Finance</option>
            </select>
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as ProjectDifficulty)} className="rounded-xl border border-phoenix-200 px-2 py-2">
              <option value="Beginner">Beginner</option>
              <option value="Intermediate">Intermediate</option>
              <option value="Advanced">Advanced</option>
              <option value="Industry">Industry</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-navy mb-1">Skills (comma separated)</label>
            <input value={skillsText} onChange={(e) => setSkillsText(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-phoenix-gradient py-2.5 font-bold text-white">
            Add Project to Library
          </button>
        </form>
      </ModalShell>
    </PortalShell>
  );
}
