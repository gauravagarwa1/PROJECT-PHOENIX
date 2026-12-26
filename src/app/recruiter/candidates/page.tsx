"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Lock, Search, UserCheck } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeCandidateJobMatch, getEligibleRecruiterCandidates } from "@/services/recommendationService";

export default function RecruiterCandidatesPage() {
  const { db, updateApplicationStatus } = usePhoenix();
  const eligible = getEligibleRecruiterCandidates(db.students);

  const [selectedJobId, setSelectedJobId] = useState(db.jobs[0]?.id ?? "");
  const [skillFilter, setSkillFilter] = useState("");
  const [minMatch, setMinMatch] = useState(0);

  const activeJob = db.jobs.find((j) => j.id === selectedJobId) ?? db.jobs[0];

  const matched = eligible
    .map((cand) => computeCandidateJobMatch(cand, activeJob, db.studentProjects))
    .filter((m) => {
      if (m.matchScore < minMatch) return false;
      if (skillFilter.trim()) {
        const q = skillFilter.toLowerCase();
        const hay = `${m.candidate.name} ${m.candidate.degree ?? ""} ${m.candidate.skills.map((s) => s.name).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.matchScore - a.matchScore);

  return (
    <PortalShell role="recruiter">
      <PageHeader
        badge="Consent-Verified Adult Talent Pool"
        title="Candidate Discovery & Skill Matching"
        description="Match consenting graduation candidates by verified project skill evidence. School-age profiles and opted-out adults are excluded at the data layer."
      />

      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 flex items-center gap-2.5 text-xs text-emerald-900">
        <Lock className="h-4 w-4 text-emerald-700 shrink-0" />
        <span>
          <strong>Guardrail Active:</strong> Displaying {eligible.length} of {db.students.length} total ecosystem profiles (strictly excluding Class 6–12 minors and non-consenting adults like Mehak Joshi).
        </span>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-phoenix-100 bg-white p-4 shadow-card grid sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-navy-500 uppercase mb-1">
            Match Against Role
          </label>
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-semibold text-navy"
          >
            {db.jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title} ({j.companyName})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-navy-500 uppercase mb-1">
            Filter by Skill / Degree / Name
          </label>
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-navy-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              placeholder="e.g., SQL, Design Systems, Biostats..."
              className="w-full rounded-xl border border-phoenix-200 pl-8 pr-3 py-2 text-xs text-navy"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-navy-500 uppercase mb-1">
            Minimum Match Score: {minMatch}%
          </label>
          <input
            type="range"
            min={0}
            max={90}
            step={5}
            value={minMatch}
            onChange={(e) => setMinMatch(Number(e.target.value))}
            className="w-full accent-phoenix-600 mt-2"
          />
        </div>
      </div>

      {matched.length === 0 ? (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title="No consented candidates match these filters"
          description="Try lowering the minimum match threshold or clearing your skill filter."
        />
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {matched.map((item) => {
            const existingApp = activeJob
              ? db.applications.find(
                  (a) => a.jobId === activeJob.id && a.candidateId === item.candidate.id
                )
              : undefined;
            return (
              <HoverLiftCard key={item.candidate.id} className="p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-navy">{item.candidate.name}</h3>
                      <p className="text-xs font-semibold text-phoenix-700">
                        {item.candidate.degree ?? item.candidate.classOrYear}
                      </p>
                      <p className="text-[11px] text-navy-500">{item.candidate.location}</p>
                    </div>
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-emerald-700">
                      {item.matchScore}% Match
                    </span>
                  </div>

                  <AnimatedProgressBar value={item.matchScore} heightClass="h-2" />

                  <p className="text-xs text-navy-600 leading-relaxed">
                    {item.candidate.resumeHeadline ?? item.candidate.bio}
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {item.candidate.skills.slice(0, 4).map((sk) => (
                      <span
                        key={sk.name}
                        className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                      >
                        {sk.name} ({sk.level}%)
                      </span>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-phoenix-100 flex items-center gap-2">
                  <Link
                    href={`/recruiter/candidates/${item.candidate.id}${activeJob ? `?job=${activeJob.id}` : ""}`}
                    className="flex-1 text-center rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-bold text-navy hover:bg-lavender-50"
                  >
                    Portfolio & Match
                  </Link>
                  {existingApp ? (
                    <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {existingApp.status.replace("_", " ")}
                    </span>
                  ) : activeJob ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateApplicationStatus({
                          jobId: activeJob.id,
                          candidateId: item.candidate.id,
                          matchScore: item.matchScore,
                          status: "shortlisted",
                          coverNote: `Recruiter shortlisted from verified skill match (${item.matchScore}%).`,
                          recruiterNotes: "Shortlisted for human portfolio review.",
                        })
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-phoenix-gradient px-3 py-2 text-xs font-bold text-white"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      Shortlist
                    </button>
                  ) : (
                    <Link
                      href="/recruiter/jobs"
                      className="flex-1 text-center rounded-xl border border-phoenix-200 bg-lavender-50 px-3 py-2 text-xs font-bold text-phoenix-700 hover:bg-phoenix-50"
                    >
                      Post a Role First
                    </Link>
                  )}
                </div>
              </HoverLiftCard>
            );
          })}
        </div>
      )}
    </PortalShell>
  );
}
