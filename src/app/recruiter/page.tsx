"use client";

import React from "react";
import Link from "next/link";
import { Briefcase, Calendar, FileCheck2, Lock, ShieldCheck, Users } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PortalShell } from "@/components/layout/PortalShell";
import { ApplicationStatusBadge, MetricCard, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, StaggerGrid, StaggerItem } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeCandidateJobMatch, getEligibleRecruiterCandidates } from "@/services/recommendationService";

export default function RecruiterOverviewPage() {
  const { db, session } = usePhoenix();
  const eligibleCandidates = getEligibleRecruiterCandidates(db.students);
  const openJobs = db.jobs.filter((j) => j.status === "open");
  const primaryJob = openJobs[0] ?? db.jobs[0];
  const companyLabel = db.companies[0]?.name ?? session?.name ?? "Consent-First Talent Network";

  const matchChartData = eligibleCandidates.map((cand) => {
    const match = primaryJob
      ? computeCandidateJobMatch(cand, primaryJob, db.studentProjects)
      : { matchScore: 0 };
    return {
      name: cand.name.split(" ")[0],
      matchScore: match.matchScore,
    };
  });

  return (
    <PortalShell role="recruiter">
      <PageHeader
        badge={`${companyLabel} · Consent-First Talent Network`}
        title="Company & Recruiter Overview"
        description="Discover consenting adult graduation candidates backed by verified project evidence—never unverified resume claims or school-age profiles."
        actions={
          <div className="flex gap-2">
            <Link
              href="/recruiter/jobs"
              className="rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-phoenix-50"
            >
              + Post Role
            </Link>
            <Link
              href="/recruiter/candidates"
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
            >
              Discover Candidates ({eligibleCandidates.length})
            </Link>
          </div>
        }
      />

      {/* Explicit Child-Safety & Human Decision Safeguard Banner */}
      <div className="rounded-2xl border border-phoenix-200 bg-phoenix-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-phoenix-900">
        <div className="flex items-center gap-2.5">
          <Lock className="h-4 w-4 text-phoenix-700 shrink-0" />
          <span>
            <strong>Privacy & Safety Enforcement:</strong> All Class 6–12 student profiles and non-consenting graduates are strictly invisible here. Match scores support human review and never automate final hiring decisions.
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-bold text-emerald-800">
          <ShieldCheck className="h-3.5 w-3.5" /> {eligibleCandidates.length} Opted-In Adults
        </span>
      </div>

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StaggerItem>
          <MetricCard label="Open Job Roles" value={openJobs.length} icon={<Briefcase className="h-5 w-5" />} accent="purple" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Consented Pool" value={eligibleCandidates.length} sublabel="Adult graduates only" icon={<Users className="h-5 w-5" />} accent="emerald" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Applications" value={db.applications.length} icon={<FileCheck2 className="h-5 w-5" />} accent="indigo" />
        </StaggerItem>
        <StaggerItem>
          <MetricCard label="Scheduled Interviews" value={db.interviews.length} icon={<Calendar className="h-5 w-5" />} accent="amber" />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-6 p-6 space-y-3">
          <h2 className="text-base font-bold text-navy">
            Skill Match Distribution ({primaryJob?.title ?? "No Open Roles"})
          </h2>
          {matchChartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-navy-500">
              No consenting adult candidates or open roles available yet.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={matchChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EDE9FE" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="matchScore" name="Skill Match %" fill="#6D28D9" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </HoverLiftCard>

        <HoverLiftCard className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">Active Candidate Pipeline</h2>
            <Link href="/recruiter/applications" className="text-xs font-bold text-phoenix-700 hover:underline">
              Manage All →
            </Link>
          </div>
          <div className="space-y-3">
            {db.applications.length === 0 ? (
              <p className="text-xs text-navy-500 py-6 text-center">
                No job applications received yet.
              </p>
            ) : (
              db.applications.map((app) => {
                const job = db.jobs.find((j) => j.id === app.jobId);
                if (app.status === "Consent Withdrawn") {
                  return (
                    <div key={app.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-bold text-slate-600">Candidate Redacted</span>
                        <p className="text-xs text-slate-500">{job?.title}</p>
                      </div>
                      <ApplicationStatusBadge status={app.status} />
                    </div>
                  );
                }
                const cand = eligibleCandidates.find((c) => c.id === app.candidateId);
                if (!cand) return null;
                return (
                  <div key={app.id} className="rounded-xl border border-phoenix-100 bg-lavender-50 p-3.5 flex items-center justify-between gap-2">
                    <div>
                      <Link href={`/recruiter/candidates/${cand.id}`} className="text-sm font-bold text-navy hover:text-phoenix-700">
                        {cand.name}
                      </Link>
                      <p className="text-xs text-navy-600">
                        {job?.title} · <strong>{app.matchScore}% match</strong>
                      </p>
                    </div>
                    <ApplicationStatusBadge status={app.status} />
                  </div>
                );
              })
            )}
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
