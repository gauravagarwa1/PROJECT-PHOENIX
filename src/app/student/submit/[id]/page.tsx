"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Save,
  Send,
  Sparkles,
  AlertCircle,
} from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { AI_EVALUATION_STAGES } from "@/services/aiEvaluationService";

const submissionSchema = z.object({
  title: z.string().min(5, "Give your submission a descriptive title (min 5 chars)"),
  summary: z.string().min(20, "Provide a clear executive summary (min 20 chars)"),
  approach: z.string().min(25, "Describe your practical approach & methodology (min 25 chars)"),
  deliverableUrl: z.string().min(4, "Provide a prototype, repository, or artifact link/reference"),
  artifactNotes: z.string().min(10, "List what artifacts or measurements are included"),
  reflection: z.string().min(15, "Share what you learned or what edge cases you discovered"),
});

type SubmissionFormValues = z.infer<typeof submissionSchema>;

export default function SubmitProjectPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { db, saveOrSubmitProject } = usePhoenix();
  const student = getActiveStudent(db);

  const project = db.projects.find((p) => p.id === params.id);
  const existingProgress = student
    ? db.studentProjects.find(
        (sp) => sp.studentId === student.id && sp.projectId === params.id
      )
    : undefined;

  const [evaluatingModal, setEvaluatingModal] = useState(false);
  const [evalStageIdx, setEvalStageIdx] = useState(0);
  const [evalDone, setEvalDone] = useState(false);

  const {
    register,
    handleSubmit,
    getValues,
    reset,
    formState: { errors },
  } = useForm<SubmissionFormValues>({
    resolver: zodResolver(submissionSchema),
    defaultValues: {
      title: existingProgress?.submission?.title ?? (project ? `${project.title} — Solution` : ""),
      summary: existingProgress?.submission?.summary ?? "",
      approach: existingProgress?.submission?.approach ?? "",
      deliverableUrl: existingProgress?.submission?.deliverableUrl ?? "https://phoenix-demo.local/artifacts/prototype-v1",
      artifactNotes: existingProgress?.submission?.artifactNotes ?? "",
      reflection: existingProgress?.submission?.reflection ?? "",
    },
  });

  useEffect(() => {
    if (existingProgress?.submission) {
      reset({
        title: existingProgress.submission.title,
        summary: existingProgress.submission.summary,
        approach: existingProgress.submission.approach,
        deliverableUrl: existingProgress.submission.deliverableUrl,
        artifactNotes: existingProgress.submission.artifactNotes,
        reflection: existingProgress.submission.reflection,
      });
    }
  }, [existingProgress, reset]);

  if (!student || !project) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<AlertCircle className="h-6 w-6" />}
          title={!student ? "Student profile loading" : "Project not found"}
          description={!student ? "Submission workspace will appear once your profile finishes loading." : "Unable to locate this project."}
          action={
            <Link href="/student/projects" className="rounded-xl bg-phoenix-600 px-4 py-2 text-xs font-bold text-white">
              Browse Projects
            </Link>
          }
        />
      </PortalShell>
    );
  }

  const handleSaveDraft = () => {
    const vals = getValues();
    saveOrSubmitProject({
      studentId: student.id,
      projectId: project.id,
      mode: "draft",
      payload: {
        title: vals.title || `${project.title} Draft`,
        summary: vals.summary || "Work in progress draft.",
        approach: vals.approach || "",
        deliverableUrl: vals.deliverableUrl || "",
        artifactNotes: vals.artifactNotes || "",
        reflection: vals.reflection || "",
      },
    });
  };

  const onSubmitFinal = (values: SubmissionFormValues) => {
    setEvaluatingModal(true);
    setEvalDone(false);
    setEvalStageIdx(0);

    // Animate 5 deterministic AI evaluation stages smoothly
    let step = 0;
    const interval = setInterval(() => {
      step += 1;
      if (step < AI_EVALUATION_STAGES.length) {
        setEvalStageIdx(step);
      } else {
        clearInterval(interval);
        saveOrSubmitProject({
          studentId: student.id,
          projectId: project.id,
          mode: "submit",
          payload: values,
        });
        setEvalDone(true);
      }
    }, 520);
  };

  return (
    <PortalShell role="student">
      <div className="flex items-center justify-between">
        <Link
          href={`/student/projects/${project.id}`}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-600 hover:text-phoenix-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Project Brief
        </Link>
        <ProjectStatusBadge status={existingProgress?.status ?? "in_progress"} />
      </div>

      <PageHeader
        badge={`Submission Workspace · ${project.academicLevel}`}
        title={`Submit: ${project.title}`}
        description="Save drafts locally anytime or submit for instant 6-criterion AI provisional evaluation and teacher review."
      />

      {existingProgress?.teacherReview?.decision === "returned" && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-bold">Teacher Requested Revision ({existingProgress.teacherReview.teacherName}):</p>
          <p className="mt-1 text-xs">{existingProgress.teacherReview.feedback}</p>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSubmit(onSubmitFinal)}
          className="lg:col-span-8 rounded-2xl border border-phoenix-200 bg-white p-6 shadow-card space-y-5"
        >
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
              Submission Title
            </label>
            <input
              type="text"
              {...register("title")}
              className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            />
            {errors.title && <p className="text-xs text-rose-600 mt-1">{errors.title.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
              Executive Summary & Problem Solved
            </label>
            <textarea
              rows={3}
              {...register("summary")}
              placeholder="Summarize what you built, measured, or researched and the core problem addressed..."
              className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            />
            {errors.summary && <p className="text-xs text-rose-600 mt-1">{errors.summary.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
              Practical Approach, Data & Edge Cases
            </label>
            <textarea
              rows={4}
              {...register("approach")}
              placeholder="Describe methodology, metrics/numbers collected, tools used, and constraints or failure modes handled..."
              className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            />
            {errors.approach && <p className="text-xs text-rose-600 mt-1">{errors.approach.message}</p>}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
                Deliverable / Prototype URL
              </label>
              <input
                type="text"
                {...register("deliverableUrl")}
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
              {errors.deliverableUrl && (
                <p className="text-xs text-rose-600 mt-1">{errors.deliverableUrl.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
                Included Artifacts & Files Note
              </label>
              <input
                type="text"
                {...register("artifactNotes")}
                placeholder="e.g., Circuit diagram, 5-day CSV log, BOM sheet"
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
              {errors.artifactNotes && (
                <p className="text-xs text-rose-600 mt-1">{errors.artifactNotes.message}</p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-1.5">
              Personal Reflection & Next Iteration
            </label>
            <textarea
              rows={3}
              {...register("reflection")}
              placeholder="What surprised you during testing and what would you improve in version 2?"
              className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
            />
            {errors.reflection && <p className="text-xs text-rose-600 mt-1">{errors.reflection.message}</p>}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-phoenix-100">
            <button
              type="button"
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-2 rounded-xl border border-phoenix-200 bg-white px-4 py-2.5 text-xs font-bold text-navy-700 hover:bg-lavender-50"
            >
              <Save className="h-4 w-4" />
              Save Draft
            </button>

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-phoenix-gradient px-6 py-2.5 text-xs font-bold text-white shadow-card hover:opacity-95"
            >
              <Send className="h-4 w-4" />
              {existingProgress?.submission ? "Resubmit & Run AI Evaluation" : "Submit & Run AI Evaluation"}
            </button>
          </div>
        </form>

        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-phoenix-100 bg-white p-5 shadow-card space-y-3">
            <h3 className="text-sm font-bold text-navy">Required Checklist</h3>
            <ul className="space-y-2 text-xs text-navy-700 list-disc pl-4">
              {project.submissionRequirements.map((req) => (
                <li key={req}>{req}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-phoenix-200 bg-phoenix-50 p-5 space-y-2">
            <p className="text-xs font-bold text-phoenix-800 flex items-center gap-1.5">
              <Sparkles className="h-4 w-4" />
              Transparent AI Evaluation Policy
            </p>
            <p className="text-xs text-navy-700 leading-relaxed">
              Submitting runs our deterministic rubric engine to give immediate feedback across 6 criteria. All AI scores remain <strong>Provisional</strong> until a human teacher verifies and approves them.
            </p>
          </div>
        </div>
      </div>

      {/* Animated 5-Stage AI Evaluation Modal */}
      <ModalShell
        open={evaluatingModal}
        onClose={() => {
          if (evalDone) setEvaluatingModal(false);
        }}
        title="Phoenix AI Evaluation Engine (Demo Simulation)"
        subtitle="Provisional rubric analysis · Human teacher verification required for final marks"
      >
        <div className="space-y-4">
          {AI_EVALUATION_STAGES.map((label, idx) => {
            const completed = evalDone || idx < evalStageIdx;
            const active = !evalDone && idx === evalStageIdx;
            return (
              <motion.div
                key={label}
                initial={{ opacity: 0.4 }}
                animate={{ opacity: completed || active ? 1 : 0.45 }}
                className={`rounded-xl border p-3.5 flex items-center justify-between ${
                  completed
                    ? "border-emerald-200 bg-emerald-50"
                    : active
                      ? "border-phoenix-400 bg-phoenix-50"
                      : "border-phoenix-100 bg-white"
                }`}
              >
                <span className="text-sm font-semibold text-navy">{label}</span>
                {completed ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : active ? (
                  <Loader2 className="h-5 w-5 text-phoenix-600 animate-spin" />
                ) : (
                  <span className="text-xs text-navy-400">Queued</span>
                )}
              </motion.div>
            );
          })}

          {evalDone && (
            <div className="pt-3 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setEvaluatingModal(false)}
                className="rounded-xl border border-phoenix-200 px-4 py-2 text-xs font-bold text-navy-700"
              >
                Stay Here
              </button>
              <button
                type="button"
                onClick={() => {
                  setEvaluatingModal(false);
                  router.push("/student/ai-feedback");
                }}
                className="rounded-xl bg-phoenix-gradient px-5 py-2 text-xs font-bold text-white"
              >
                Reveal Full AI Feedback Report →
              </button>
            </div>
          )}
        </div>
      </ModalShell>
    </PortalShell>
  );
}
