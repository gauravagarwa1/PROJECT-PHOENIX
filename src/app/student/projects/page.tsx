"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Bookmark, Clock, Search, Sparkles } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { ProjectsSectionTabs } from "@/components/student/SectionTabs";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { ACADEMIC_STAGES } from "@/data/seedCatalog";

export default function StudentProjectLibraryPage() {
  const { db, toggleBookmark, startProject } = usePhoenix();
  const student = getActiveStudent(db);

  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [difficultyFilter, setDifficultyFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"featured" | "hours_asc" | "title">("featured");
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);

  const domains = useMemo(
    () => Array.from(new Set(db.projects.map((p) => p.domain))).sort(),
    [db.projects]
  );

  const filtered = useMemo(() => {
    return db.projects
      .filter((p) => {
        const sp = student
          ? db.studentProjects.find(
              (item) => item.studentId === student.id && item.projectId === p.id
            )
          : undefined;
        if (onlyBookmarked && !sp?.bookmarked) return false;
        if (stageFilter !== "all" && p.stageId !== stageFilter) return false;
        if (domainFilter !== "all" && p.domain !== domainFilter) return false;
        if (difficultyFilter !== "all" && p.difficulty !== difficultyFilter) return false;
        if (query.trim()) {
          const q = query.toLowerCase();
          const hay = `${p.title} ${p.shortDescription} ${p.domain} ${p.skills.join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "hours_asc") return a.estimatedHours - b.estimatedHours;
        if (sortBy === "title") return a.title.localeCompare(b.title);
        return (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
      });
  }, [
    db.projects,
    db.studentProjects,
    student,
    onlyBookmarked,
    stageFilter,
    domainFilter,
    difficultyFilter,
    query,
    sortBy,
  ]);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="Student profile loading"
          description="The project library will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  return (
    <PortalShell role="student">
      <PageHeader
        badge={`${db.projects.length} Practical Projects Across Class 6–Graduation`}
        title="Explore Project Library"
        description="Explore interdisciplinary challenges across Science, Technology, Business, Healthcare, Design, Policy, and Industry."
      />

      <ProjectsSectionTabs />

      {/* Search & Filters */}
      <div className="rounded-2xl border border-phoenix-100 bg-white p-4 shadow-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-navy-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, skills, domains..."
            className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 pl-9 pr-3 py-2 text-xs font-medium text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
          />
        </div>

        <select
          aria-label="Filter by academic stage"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
        >
          <option value="all">All Academic Stages</option>
          {ACADEMIC_STAGES.filter((s) => s.id !== "stage_6_employment").map((st) => (
            <option key={st.id} value={st.id}>
              {st.shortLabel}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by domain"
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
        >
          <option value="all">All Domains</option>
          {domains.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by difficulty"
          value={difficultyFilter}
          onChange={(e) => setDifficultyFilter(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
        >
          <option value="all">All Difficulties</option>
          <option value="Beginner">Beginner</option>
          <option value="Intermediate">Intermediate</option>
          <option value="Advanced">Advanced</option>
          <option value="Industry">Industry</option>
        </select>

        <div className="flex items-center gap-2">
          <select
            aria-label="Sort projects"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="flex-1 rounded-xl border border-phoenix-200 bg-white px-2.5 py-2 text-xs font-semibold text-navy"
          >
            <option value="featured">Sort: Featured</option>
            <option value="hours_asc">Sort: Shortest</option>
            <option value="title">Sort: A–Z</option>
          </select>
          <button
            type="button"
            onClick={() => setOnlyBookmarked((v) => !v)}
            title="Bookmarked only"
            className={`rounded-xl border p-2 transition ${
              onlyBookmarked
                ? "border-phoenix-500 bg-phoenix-100 text-phoenix-700"
                : "border-phoenix-200 bg-white text-navy-500 hover:text-navy"
            }`}
          >
            <Bookmark className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Results Grid */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="No projects match these filters"
          description="Try clearing your search query or switching to All Academic Stages."
          action={
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setStageFilter("all");
                setDomainFilter("all");
                setDifficultyFilter("all");
                setOnlyBookmarked(false);
              }}
              className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white"
            >
              Reset Filters
            </button>
          }
        />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((project) => {
            const sp = db.studentProjects.find(
              (item) => item.studentId === student.id && item.projectId === project.id
            );
            const status = sp?.status ?? "not_started";
            const isBookmarked = Boolean(sp?.bookmarked);

            return (
              <HoverLiftCard key={project.id} className="p-5 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                        {project.academicLevel}
                      </span>
                      {project.featured && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          <Sparkles className="h-2.5 w-2.5" /> Featured
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBookmark(student.id, project.id)}
                      aria-label="Bookmark project"
                      className={`p-1.5 rounded-lg transition ${
                        isBookmarked
                          ? "bg-phoenix-100 text-phoenix-700"
                          : "text-navy-400 hover:bg-lavender-50 hover:text-navy"
                      }`}
                    >
                      <Bookmark className="h-4 w-4" fill={isBookmarked ? "currentColor" : "none"} />
                    </button>
                  </div>

                  <Link
                    href={`/student/projects/${project.id}`}
                    className="text-base font-bold text-navy hover:text-phoenix-700 transition"
                  >
                    {project.title}
                  </Link>
                  <p className="text-xs text-navy-600 mt-1.5 leading-relaxed">
                    {project.shortDescription}
                  </p>

                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {project.skills.slice(0, 3).map((sk) => (
                      <span
                        key={sk}
                        className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-phoenix-100 space-y-3">
                  <div className="flex items-center justify-between text-xs text-navy-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {project.estimatedHours}h · {project.difficulty}
                    </span>
                    <ProjectStatusBadge status={status} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/student/projects/${project.id}`}
                      className="flex-1 text-center rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-bold text-navy-700 hover:bg-phoenix-50"
                    >
                      View Brief
                    </Link>
                    {status === "not_started" ? (
                      <button
                        type="button"
                        onClick={() => startProject(student.id, project.id)}
                        className="flex-1 rounded-xl bg-phoenix-gradient px-3 py-2 text-xs font-bold text-white hover:opacity-95"
                      >
                        Start Project
                      </button>
                    ) : (
                      <Link
                        href={`/student/submit/${project.id}`}
                        className="flex-1 text-center rounded-xl bg-phoenix-600 px-3 py-2 text-xs font-bold text-white hover:bg-phoenix-700"
                      >
                        {status === "approved" ? "View Work" : "Continue"}
                      </Link>
                    )}
                  </div>
                </div>
              </HoverLiftCard>
            );
          })}
        </div>
      )}
    </PortalShell>
  );
}
