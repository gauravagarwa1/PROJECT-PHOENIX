"use client";

import React, { useState } from "react";
import { Briefcase, Calendar, CheckCircle2, Lock, Send, ShieldCheck } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { ApplicationStatusBadge, EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import {
  canAccessJobDiscovery,
  getActiveStudent,
  setActivePreviewStudentId,
} from "@/lib/studentHelpers";
import { computeCandidateJobMatch } from "@/services/recommendationService";
import { JobPosting } from "@/types/phoenix";

export default function StudentJobsPage() {
  const { db, updateStudentProfile, updateApplicationStatus, addToast } = usePhoenix();
  const student = getActiveStudent(db);

  const [applyModalJob, setApplyModalJob] = useState<JobPosting | null>(null);
  const [coverNote, setCoverNote] = useState("");
  const [, setForceRefresh] = useState(0);

  const class12PreviewStudent = db.students.find(
    (s) => s.stageId === "stage_3_11_12" && /\b12\b/i.test(s.classOrYear)
  );
  const graduatePreviewStudent = db.students.find((s) => s.id === "grad-rohan");

  const switchToGraduatePreview = () => {
    if (!graduatePreviewStudent) return;
    setActivePreviewStudentId(graduatePreviewStudent.id);
    setForceRefresh((v) => v + 1);
    addToast({
      title: `Previewing Graduate Candidate: ${graduatePreviewStudent.name}`,
      description: "Adult Graduation stage unlocked for Stage 6 employment testing.",
      variant: "info",
    });
  };

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Briefcase className="h-6 w-6" />}
          title="Student profile loading"
          description="Job discovery and consent controls will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const isJobDiscoveryAllowed = canAccessJobDiscovery(student);
  const myApps = db.applications.filter((a) => a.candidateId === student.id);
  const myInterviews = db.interviews.filter((i) => i.candidateId === student.id);

  const switchToClass12Preview = () => {
    if (!class12PreviewStudent) return;
    setActivePreviewStudentId(class12PreviewStudent.id);
    setForceRefresh((v) => v + 1);
    addToast({
      title: `Previewing Class 12: ${class12PreviewStudent.name}`,
      description: "Class 12 Job Discovery preview unlocked.",
      variant: "info",
    });
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyModalJob) return;
    const match = computeCandidateJobMatch(student, applyModalJob, db.studentProjects);
    updateApplicationStatus({
      jobId: applyModalJob.id,
      candidateId: student.id,
      matchScore: match.matchScore,
      status: "applied",
      coverNote:
        coverNote.trim() ||
        `Verified ${student.degree ?? "Phoenix"} candidate with ${match.verifiedProjectCount} approved projects.`,
    });
    setCoverNote("");
    setApplyModalJob(null);
  };

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Stage 6 · Consent-Based Employment"
        title="Job Discovery & Applications"
        description="Eligible adult graduates can discover skill-matched opportunities and manage explicit recruiter visibility consent."
      />

      {!isJobDiscoveryAllowed ? (
        <HoverLiftCard className="p-8 space-y-4 border-phoenix-300 bg-phoenix-50/40">
          <div className="flex items-start gap-4">
            <div className="h-12 w-12 rounded-2xl bg-phoenix-100 text-phoenix-700 flex items-center justify-center shrink-0">
              <Lock className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h2 className="text-lg font-bold text-navy">
                Job Discovery Unlocks From Class 12 ({student.classOrYear})
              </h2>
              <p className="text-sm text-navy-700 leading-relaxed max-w-2xl">
                Because <strong>{student.name}</strong> is in {student.classOrYear} (below Class 12), Job Discovery is hidden and disabled. Focus on building projects, developing verified skills, and exploring career pathways first.
              </p>
              {(class12PreviewStudent || graduatePreviewStudent) && (
                <div className="pt-2 flex flex-wrap gap-3">
                  {class12PreviewStudent && (
                    <button
                      type="button"
                      onClick={switchToClass12Preview}
                      className="rounded-xl border border-phoenix-300 bg-white px-4 py-2 text-xs font-bold text-phoenix-700 hover:bg-phoenix-50"
                    >
                      Preview Class 12 Job Discovery
                    </button>
                  )}
                  {graduatePreviewStudent && (
                    <button
                      type="button"
                      onClick={switchToGraduatePreview}
                      className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm"
                    >
                      Preview Stage 6 as Graduate ({graduatePreviewStudent.name})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </HoverLiftCard>
      ) : (
        <div className="space-y-6">
          {/* Consent or Class 12 Preview Banner */}
          {!student.isAdultEligibleForRecruitment ? (
            <div className="rounded-2xl border border-phoenix-200 bg-phoenix-50/60 p-5 shadow-card flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-phoenix-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-bold text-navy">
                    Class 12 Job Discovery Preview ({student.classOrYear})
                  </p>
                  <p className="text-xs text-navy-600">
                    Explore skill-matched roles and required competencies for future planning. Recruiter profile visibility and direct job applications unlock after entering Graduation (18+) with explicit consent.
                  </p>
                </div>
              </div>
              {graduatePreviewStudent && (
                <button
                  type="button"
                  onClick={switchToGraduatePreview}
                  className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shrink-0"
                >
                  Preview Stage 6 as Graduate
                </button>
              )}
            </div>
          ) : (
          <div className="rounded-2xl border border-phoenix-200 bg-white p-5 shadow-card flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-bold text-navy">
                  Recruiter Discovery Consent:{" "}
                  <span className={student.consentToRecruiterDiscovery ? "text-emerald-700" : "text-amber-700"}>
                    {student.consentToRecruiterDiscovery ? "Enabled (Opted In)" : "Paused (Private)"}
                  </span>
                </p>
                <p className="text-xs text-navy-600">
                  Only when opted in can verified recruiters view your graduation portfolio and verified skills.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                updateStudentProfile(student.id, {
                  consentToRecruiterDiscovery: !student.consentToRecruiterDiscovery,
                })
              }
              className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                student.consentToRecruiterDiscovery
                  ? "border border-phoenix-200 bg-lavender-50 text-navy-700 hover:bg-rose-50"
                  : "bg-phoenix-gradient text-white"
              }`}
            >
              {student.consentToRecruiterDiscovery ? "Pause Recruiter Visibility" : "Opt In to Recruiter Visibility"}
            </button>
          </div>
          )}

          {/* Open Jobs */}
          <div className="grid md:grid-cols-2 gap-5">
            {db.jobs
              .filter((j) => j.status === "open")
              .map((job) => {
                const match = computeCandidateJobMatch(student, job, db.studentProjects);
                const existingApp = myApps.find((a) => a.jobId === job.id);
                return (
                  <HoverLiftCard key={job.id} className="p-6 flex flex-col justify-between space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-phoenix-700">{job.companyName}</p>
                          <h3 className="text-base font-bold text-navy">{job.title}</h3>
                          <p className="text-xs text-navy-500">
                            {job.location} · {job.workMode} · {job.salaryBand}
                          </p>
                        </div>
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-emerald-700">
                          {match.matchScore}% Match
                        </span>
                      </div>
                      <p className="text-xs text-navy-600 leading-relaxed">{job.description}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {job.requiredSkills.map((sk) => (
                          <span
                            key={sk.name}
                            className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700"
                          >
                            {sk.name} ({sk.minLevel}%+)
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-phoenix-100 flex items-center justify-between">
                      {!student.isAdultEligibleForRecruitment ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-500">
                          <Lock className="h-3.5 w-3.5 text-phoenix-600" />
                          Applications unlock at Graduation (18+)
                        </span>
                      ) : existingApp ? (
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          <ApplicationStatusBadge status={existingApp.status} />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setApplyModalJob(job)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Apply with Verified Portfolio
                        </button>
                      )}
                    </div>
                  </HoverLiftCard>
                );
              })}
          </div>

          {myInterviews.length > 0 && (
            <HoverLiftCard className="p-6 space-y-3">
              <h3 className="text-base font-bold text-navy flex items-center gap-2">
                <Calendar className="h-4 w-4 text-phoenix-600" />
                Upcoming Demo Interviews
              </h3>
              <div className="space-y-2">
                {myInterviews.map((iv) => (
                  <div key={iv.id} className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3.5 flex flex-wrap justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-navy">
                        {iv.jobTitle} · {iv.companyName}
                      </p>
                      <p className="text-navy-600">
                        {iv.mode} with {iv.interviewer} · {iv.scheduledFor.slice(0, 10)}
                      </p>
                    </div>
                    <span className="rounded-full bg-phoenix-100 px-3 py-1 font-bold text-phoenix-800 capitalize h-fit">
                      {iv.status}
                    </span>
                  </div>
                ))}
              </div>
            </HoverLiftCard>
          )}
        </div>
      )}

      <ModalShell
        open={Boolean(applyModalJob)}
        onClose={() => setApplyModalJob(null)}
        title={`Apply: ${applyModalJob?.title ?? ""}`}
        subtitle={applyModalJob?.companyName}
      >
        <form onSubmit={handleApply} className="space-y-4">
          <div className="rounded-xl bg-lavender-50 p-3 text-xs text-navy-700">
            Your verified Phoenix skills and approved project portfolio will be attached automatically.
          </div>
          <div>
            <label className="block text-xs font-bold text-navy mb-1">Cover Note</label>
            <textarea
              rows={3}
              value={coverNote}
              onChange={(e) => setCoverNote(e.target.value)}
              placeholder="Highlight the Phoenix projects most relevant to this role..."
              className="w-full rounded-xl border border-phoenix-200 p-3 text-xs text-navy"
            />
          </div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient py-2.5 text-xs font-bold text-white"
          >
            <Briefcase className="h-4 w-4" />
            Submit Application
          </button>
        </form>
      </ModalShell>
    </PortalShell>
  );
}
