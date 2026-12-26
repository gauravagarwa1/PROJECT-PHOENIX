"use client";

import React from "react";
import Link from "next/link";
import { PortalShell } from "@/components/layout/PortalShell";
import { ApplicationStatusBadge, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { ApplicationStatus } from "@/types/phoenix";

const STATUS_OPTIONS: ApplicationStatus[] = [
  "applied",
  "under_review",
  "shortlisted",
  "interview_scheduled",
  "offer_extended",
  "declined",
];

export default function RecruiterApplicationsPage() {
  const { db, updateApplicationStatus } = usePhoenix();

  return (
    <PortalShell role="recruiter">
      <PageHeader
        badge="Human-Reviewed Pipeline"
        title="Candidate Applications"
        description="Advance, shortlist, or update application stages with persistent status tracking."
      />

      <div className="space-y-4">
        {db.applications.map((app) => {
          const job = db.jobs.find((j) => j.id === app.jobId);
          if (app.status === "Consent Withdrawn") {
            return (
              <HoverLiftCard key={app.id} className="p-5 flex flex-wrap items-center justify-between gap-4 bg-slate-50">
                <div className="space-y-1 max-w-xl">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-slate-600">
                      Candidate (Privacy Redacted)
                    </span>
                    <ApplicationStatusBadge status={app.status} />
                  </div>
                  <p className="text-xs font-semibold text-navy-600">{job?.title}</p>
                  <p className="text-xs text-slate-500">{app.coverNote}</p>
                </div>
              </HoverLiftCard>
            );
          }
          const cand = db.students.find((s) => s.id === app.candidateId);
          if (!cand || !cand.isAdultEligibleForRecruitment || !cand.consentToRecruiterDiscovery) {
            return null;
          }
          return (
            <HoverLiftCard key={app.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <div className="flex items-center gap-2">
                  <Link href={`/recruiter/candidates/${cand.id}`} className="text-base font-bold text-navy hover:text-phoenix-700">
                    {cand.name}
                  </Link>
                  <ApplicationStatusBadge status={app.status} />
                  <span className="text-xs font-extrabold text-emerald-700">{app.matchScore}% Match</span>
                </div>
                <p className="text-xs font-semibold text-phoenix-700">
                  {job?.title} · {cand.degree}
                </p>
                <p className="text-xs text-navy-600">{app.coverNote}</p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Update application status"
                  value={app.status}
                  onChange={(e) =>
                    updateApplicationStatus({
                      jobId: app.jobId,
                      candidateId: app.candidateId,
                      matchScore: app.matchScore,
                      status: e.target.value as ApplicationStatus,
                      coverNote: app.coverNote,
                    })
                  }
                  className="rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
                >
                  {STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st.replace("_", " ")}
                    </option>
                  ))}
                </select>
                <Link
                  href={`/recruiter/candidates/${cand.id}`}
                  className="rounded-xl bg-phoenix-50 border border-phoenix-200 px-3 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
                >
                  Portfolio
                </Link>
              </div>
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
