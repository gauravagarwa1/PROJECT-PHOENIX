"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, RotateCcw, ShieldAlert, Sparkles } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveTeacher } from "@/lib/studentHelpers";
import { CriterionScores } from "@/types/phoenix";

export default function TeacherSubmissionsPage() {
  const { db, session, reviewSubmission } = usePhoenix();
  const teacher = getActiveTeacher(db, session);

  const submissions = db.studentProjects.filter(
    (sp) =>
      sp.submission ||
      sp.status === "ai_evaluated" ||
      sp.status === "submitted" ||
      sp.status === "approved" ||
      sp.status === "returned"
  );

  const [selectedId, setSelectedId] = useState<string>(
    submissions.find((s) => s.status === "ai_evaluated")?.id ?? submissions[0]?.id ?? ""
  );

  const active = submissions.find((s) => s.id === selectedId) ?? submissions[0];
  const student = active ? db.students.find((s) => s.id === active.studentId) : undefined;
  const project = active ? db.projects.find((p) => p.id === active.projectId) : undefined;

  const [finalScore, setFinalScore] = useState<number>(88);
  const [feedback, setFeedback] = useState<string>("");
  const [scores, setScores] = useState<CriterionScores>({
    creativity: 85,
    problemSolving: 88,
    practicalImplementation: 87,
    researchQuality: 85,
    communication: 86,
    subjectKnowledge: 87,
  });

  useEffect(() => {
    if (active) {
      const baseScores = active.teacherReview?.adjustedScores ??
        active.aiReport?.criterionScores ?? {
          creativity: 85,
          problemSolving: 88,
          practicalImplementation: 87,
          researchQuality: 85,
          communication: 86,
          subjectKnowledge: 87,
        };
      setScores(baseScores);
      setFinalScore(
        active.teacherReview?.finalScore ?? active.aiReport?.overallScore ?? 86
      );
      setFeedback(
        active.teacherReview?.feedback ??
          "Strong practical execution and quantitative measurements. Approved for your verified portfolio!"
      );
    }
  }, [active]);

  if (!teacher) {
    return (
      <PortalShell role="teacher">
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="Teacher profile loading"
          description="Submissions awaiting review will appear once your faculty profile finishes loading."
        />
      </PortalShell>
    );
  }

  const handleDecision = (decision: "approved" | "returned") => {
    if (!active || !feedback.trim()) return;
    reviewSubmission({
      studentProjectId: active.id,
      teacherId: teacher.id,
      teacherName: teacher.name,
      decision,
      finalScore: Number(finalScore),
      adjustedScores: scores,
      feedback: feedback.trim(),
    });
  };

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge="AI Evaluation Review & Final Grading"
        title="Submission Management & Grading"
        description="Inspect student artifacts alongside provisional AI rubric analysis, adjust scores, and approve or return submissions."
      />

      {submissions.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="No submissions available"
          description="Submissions from students will appear here for review."
        />
      ) : (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Submission Queue List */}
          <div className="lg:col-span-4 space-y-2.5">
            {submissions.map((sp) => {
              const st = db.students.find((s) => s.id === sp.studentId);
              const pr = db.projects.find((p) => p.id === sp.projectId);
              const isSelected = sp.id === active?.id;
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setSelectedId(sp.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition ${
                    isSelected
                      ? "border-phoenix-500 bg-phoenix-50 shadow-card"
                      : "border-phoenix-100 bg-white hover:bg-lavender-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-phoenix-700">{st?.name}</span>
                    <ProjectStatusBadge status={sp.status} />
                  </div>
                  <p className="text-sm font-bold text-navy">{pr?.title}</p>
                  <p className="text-[11px] text-navy-500 mt-1">
                    AI Score: {sp.aiReport?.overallScore ?? "—"}/100
                    {sp.teacherReview ? ` · Final: ${sp.teacherReview.finalScore}/100` : ""}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Grading Detail Panel */}
          {active && student && project && (
            <div className="lg:col-span-8 space-y-5">
              <HoverLiftCard className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-phoenix-700">
                      {student.name} ({student.classOrYear}) · {project.academicLevel}
                    </span>
                    <h2 className="text-xl font-bold text-navy mt-0.5">{project.title}</h2>
                  </div>
                  <ProjectStatusBadge status={active.status} />
                </div>

                {active.submission ? (
                  <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-4 space-y-2 text-xs text-navy-700">
                    <p className="font-bold text-navy text-sm">{active.submission.title}</p>
                    <p><strong>Summary:</strong> {active.submission.summary}</p>
                    <p><strong>Approach:</strong> {active.submission.approach}</p>
                    <p><strong>Artifacts:</strong> {active.submission.artifactNotes} ({active.submission.deliverableUrl})</p>
                    <p><strong>Reflection:</strong> {active.submission.reflection}</p>
                  </div>
                ) : (
                  <p className="text-xs text-navy-500 italic">Pre-seeded approved record.</p>
                )}

                {active.aiReport && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-900 flex items-center gap-1.5">
                        <ShieldAlert className="h-4 w-4" />
                        AI Evaluation Report ({active.aiReport.isProvisional ? "Provisional" : "Finalized"})
                      </span>
                      <span className="font-extrabold text-amber-900">
                        AI Overall: {active.aiReport.overallScore}/100
                      </span>
                    </div>
                    <p className="text-amber-900">{active.aiReport.summary}</p>
                    <div className="grid sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <p className="font-bold text-emerald-800">AI Strengths:</p>
                        <ul className="list-disc pl-4 text-navy-700">
                          {active.aiReport.strengths.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="font-bold text-rose-800">AI Mistakes / Gaps:</p>
                        <ul className="list-disc pl-4 text-navy-700">
                          {active.aiReport.weaknesses.concat(active.aiReport.identifiedMistakes).map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </HoverLiftCard>

              {/* Teacher Final Marks & Feedback Form */}
              <HoverLiftCard className="p-6 space-y-4">
                <h3 className="text-base font-bold text-navy">Teacher Final Grading & Feedback</h3>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {(
                    [
                      ["creativity", "Creativity"],
                      ["problemSolving", "Problem Solving"],
                      ["practicalImplementation", "Implementation"],
                      ["researchQuality", "Research"],
                      ["communication", "Communication"],
                      ["subjectKnowledge", "Knowledge"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <label className="block text-[11px] font-bold text-navy-600 mb-1">
                        {label}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={scores[key]}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(100, Number(e.target.value)));
                          const next = { ...scores, [key]: val };
                          setScores(next);
                          const avg = Math.round(
                            (next.creativity * 15 +
                              next.problemSolving * 20 +
                              next.practicalImplementation * 25 +
                              next.researchQuality * 15 +
                              next.communication * 15 +
                              next.subjectKnowledge * 10) /
                              100
                          );
                          setFinalScore(avg);
                        }}
                        className="w-full rounded-xl border border-phoenix-200 px-3 py-1.5 text-xs font-bold text-navy"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid sm:grid-cols-3 gap-4 items-center">
                  <div>
                    <label className="block text-xs font-bold text-navy mb-1">
                      Final Verified Score (/100)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={finalScore}
                      onChange={(e) => setFinalScore(Number(e.target.value))}
                      className="w-full rounded-xl border border-phoenix-300 bg-phoenix-50 px-3.5 py-2 text-base font-extrabold text-phoenix-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-navy mb-1">
                      Teacher Feedback (Visible to Student & Parent)
                    </label>
                    <textarea
                      rows={2}
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      className="w-full rounded-xl border border-phoenix-200 p-2.5 text-xs text-navy"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-3 pt-2 border-t border-phoenix-100">
                  <button
                    type="button"
                    onClick={() => handleDecision("returned")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Return for Improvement
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecision("approved")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve & Update Student Skills
                  </button>
                </div>
              </HoverLiftCard>
            </div>
          )}
        </div>
      )}
    </PortalShell>
  );
}
