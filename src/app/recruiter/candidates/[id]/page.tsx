"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Award, Calendar, CheckCircle2, Lock, UserCheck } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { AnimatedProgressBar, HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { computeCandidateJobMatch, getEligibleRecruiterCandidates } from "@/services/recommendationService";
import { InterviewRecord } from "@/types/phoenix";

export default function RecruiterCandidatePortfolioPage() {
  const params = useParams<{ id: string }>();
  const { db, updateApplicationStatus, scheduleInterview } = usePhoenix();

  const eligible = getEligibleRecruiterCandidates(db.students);
  const candidate = eligible.find((c) => c.id === params.id);

  const [selectedJobId, setSelectedJobId] = useState(db.jobs[0]?.id ?? "");
  const [interviewModal, setInterviewModal] = useState(false);
  const [scheduledFor, setScheduledFor] = useState("2026-12-10");
  const [mode, setMode] = useState<InterviewRecord["mode"]>("Portfolio Walkthrough");
  const [interviewer, setInterviewer] = useState("Rohan Deshmukh (Staff Risk Data Scientist)");

  if (!candidate) {
    return (
      <PortalShell role="recruiter">
        <EmptyState
          icon={<Lock className="h-6 w-6" />}
          title="Candidate Profile Protected or Unavailable"
          description="Only adult Graduation/Career-Prep candidates who explicitly opted in to recruiter discovery can be viewed."
          action={
            <Link href="/recruiter/candidates" className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white">
              Back to Consented Pool
            </Link>
          }
        />
      </PortalShell>
    );
  }

  const job = db.jobs.find((j) => j.id === selectedJobId) ?? db.jobs[0];
  const match = computeCandidateJobMatch(candidate, job, db.studentProjects);
  const approvedProjects = db.studentProjects.filter(
    (sp) => sp.studentId === candidate.id && sp.status === "approved"
  );
  const existingApp = job
    ? db.applications.find((a) => a.candidateId === candidate.id && a.jobId === job.id)
    : undefined;

  const handleScheduleInterview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!job) return;
    let appId = existingApp?.id;
    if (!appId) {
      updateApplicationStatus({
        jobId: job.id,
        candidateId: candidate.id,
        matchScore: match.matchScore,
        status: "interview_scheduled",
        coverNote: "Shortlisted for interview.",
      });
      appId = `app-${Date.now()}`;
    }
    scheduleInterview({
      applicationId: appId,
      jobId: job.id,
      candidateId: candidate.id,
      companyName: job.companyName,
      jobTitle: job.title,
      scheduledFor: `${scheduledFor}T15:00:00.000Z`,
      mode,
      interviewer,
      notes: "Human panel review of verified Phoenix projects.",
    });
    setInterviewModal(false);
  };

  return (
    <PortalShell role="recruiter">
      <div className="flex items-center justify-between">
        <Link href="/recruiter/candidates" className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-600 hover:text-phoenix-700">
          <ArrowLeft className="h-4 w-4" /> Back to Candidates
        </Link>
        <select
          value={selectedJobId}
          onChange={(e) => setSelectedJobId(e.target.value)}
          className="rounded-xl border border-phoenix-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy"
        >
          {db.jobs.map((j) => (
            <option key={j.id} value={j.id}>
              Evaluate for: {j.title}
            </option>
          ))}
        </select>
      </div>

      <PageHeader
        badge={`Verified Portfolio · ${candidate.degree ?? candidate.classOrYear}`}
        title={candidate.name}
        description={candidate.resumeHeadline ?? candidate.bio}
        actions={
          job ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  updateApplicationStatus({
                    jobId: job.id,
                    candidateId: candidate.id,
                    matchScore: match.matchScore,
                    status: "shortlisted",
                    coverNote: `Shortlisted with ${match.matchScore}% verified skill match.`,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-50"
              >
                <UserCheck className="h-4 w-4" /> Shortlist
              </button>
              <button
                type="button"
                onClick={() => setInterviewModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
              >
                <Calendar className="h-4 w-4" /> Schedule Interview
              </button>
            </div>
          ) : (
            <Link
              href="/recruiter/jobs"
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
            >
              + Post Role to Shortlist
            </Link>
          )
        }
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">
              Match Report · {job ? job.title : "No Job Posted"}
            </h2>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-extrabold text-emerald-800">
              {match.matchScore}%
            </span>
          </div>
          <AnimatedProgressBar value={match.matchScore} heightClass="h-2.5" />
          <div className="space-y-2.5 pt-2">
            {job ? (
              job.requiredSkills.map((req) => {
                const sk = candidate.skills.find(
                  (s) => s.name.toLowerCase() === req.name.toLowerCase()
                );
                const lvl = sk?.level ?? 0;
                return (
                  <div key={req.name} className="space-y-1 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>{req.name}</span>
                      <span className={lvl >= req.minLevel ? "text-emerald-700" : "text-amber-700"}>
                        {lvl}% (min {req.minLevel}%)
                      </span>
                    </div>
                    <AnimatedProgressBar value={lvl} heightClass="h-1.5" />
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-navy-600">
                Create a job posting first to compare required role skills against this candidate&apos;s verified skills.
              </p>
            )}
          </div>
          <p className="text-[11px] text-navy-500 pt-2 border-t border-phoenix-100">
            Note: Match reports assist human evaluation only—hiring decisions are always made by your team.
          </p>
        </HoverLiftCard>

        <div className="lg:col-span-7 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Award className="h-4 w-4 text-phoenix-600" />
            Verified Project Evidence ({approvedProjects.length})
          </h2>
          {approvedProjects.map((sp) => {
            const p = db.projects.find((proj) => proj.id === sp.projectId);
            if (!p) return null;
            return (
              <HoverLiftCard key={sp.id} className="p-5 space-y-2">
                <div className="flex justify-between">
                  <h3 className="text-sm font-bold text-navy">{p.title}</h3>
                  <span className="text-xs font-extrabold text-emerald-700">
                    {sp.teacherReview?.finalScore ?? 90}/100 Verified
                  </span>
                </div>
                <p className="text-xs text-navy-600">{sp.submission?.summary ?? p.shortDescription}</p>
                {sp.teacherReview && (
                  <p className="text-[11px] text-emerald-800 bg-emerald-50 rounded-xl p-2.5">
                    <CheckCircle2 className="h-3 w-3 inline mr-1" />
                    {sp.teacherReview.teacherName}: &ldquo;{sp.teacherReview.feedback}&rdquo;
                  </p>
                )}
              </HoverLiftCard>
            );
          })}
        </div>
      </div>

      {job && (
        <ModalShell
          open={interviewModal}
          onClose={() => setInterviewModal(false)}
          title={`Schedule Interview · ${candidate.name}`}
          subtitle={`${job.title} at ${job.companyName}`}
        >
          <form onSubmit={handleScheduleInterview} className="space-y-3 text-xs">
            <div>
              <label className="block font-bold text-navy mb-1">Interview Date</label>
              <input type="date" required value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Format</label>
              <select value={mode} onChange={(e) => setMode(e.target.value as InterviewRecord["mode"])} className="w-full rounded-xl border border-phoenix-200 px-3 py-2">
                <option value="Portfolio Walkthrough">Portfolio Walkthrough</option>
                <option value="Technical Assessment">Technical Assessment</option>
                <option value="Video Panel">Video Panel</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Interviewer</label>
              <input required value={interviewer} onChange={(e) => setInterviewer(e.target.value)} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <button type="submit" className="w-full rounded-xl bg-phoenix-gradient py-2.5 font-bold text-white">
              Confirm Interview
            </button>
          </form>
        </ModalShell>
      )}
    </PortalShell>
  );
}
