"use client";

import React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { FolderPlus } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader, ProjectStatusBadge } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveTeacher } from "@/lib/studentHelpers";

const assignSchema = z.object({
  studentId: z.string().min(1, "Select a student"),
  projectId: z.string().min(1, "Select a project"),
  deadline: z.string().min(4, "Select a target deadline"),
  note: z.string().min(5, "Provide assignment guidance note"),
});

type AssignValues = z.infer<typeof assignSchema>;

export default function TeacherAssignmentsPage() {
  const { db, session, assignProject } = usePhoenix();
  const teacher = getActiveTeacher(db, session);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AssignValues>({
    resolver: zodResolver(assignSchema),
    defaultValues: {
      studentId: "stu-aarav",
      projectId: "proj-cs-pathfinder",
      deadline: "2026-12-22",
      note: "Focus on comparing peak-hour congestion weights and document algorithm trade-offs.",
    },
  });

  if (!teacher) {
    return (
      <PortalShell role="teacher">
        <EmptyState
          icon={<FolderPlus className="h-6 w-6" />}
          title="Teacher profile loading"
          description="Project assignment controls will appear once your faculty profile finishes loading."
        />
      </PortalShell>
    );
  }

  const onSubmit = (vals: AssignValues) => {
    assignProject({
      ...vals,
      teacherId: teacher.id,
    });
    reset({ ...vals, note: "" });
  };

  const assignedList = db.studentProjects.filter((sp) => sp.assignedByTeacherId);

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge="Project Assignment Workflow"
        title="Assign Practical Projects"
        description="Assign stage-appropriate or stretch interdisciplinary projects to students with deadlines and guidance notes."
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <FolderPlus className="h-4 w-4 text-phoenix-600" />
            New Project Assignment
          </h2>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Student</label>
              <select
                {...register("studentId")}
                className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-semibold text-navy"
              >
                {db.students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.classOrYear})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-navy mb-1">Project from Library</label>
              <select
                {...register("projectId")}
                className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs font-semibold text-navy"
              >
                {db.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.academicLevel})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-navy mb-1">Target Deadline</label>
              <input
                type="date"
                {...register("deadline")}
                className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs text-navy"
              />
              {errors.deadline && <p className="text-xs text-rose-600 mt-1">{errors.deadline.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-bold text-navy mb-1">Mentor Instructions</label>
              <textarea
                rows={3}
                {...register("note")}
                className="w-full rounded-xl border border-phoenix-200 p-3 text-xs text-navy"
              />
              {errors.note && <p className="text-xs text-rose-600 mt-1">{errors.note.message}</p>}
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-phoenix-gradient py-2.5 text-xs font-bold text-white"
            >
              Assign Project & Notify Student
            </button>
          </form>
        </HoverLiftCard>

        <HoverLiftCard className="lg:col-span-7 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy">Active Teacher Assignments ({assignedList.length})</h2>
          <div className="space-y-3">
            {assignedList.map((sp) => {
              const st = db.students.find((s) => s.id === sp.studentId);
              const pr = db.projects.find((p) => p.id === sp.projectId);
              return (
                <div key={sp.id} className="rounded-xl border border-phoenix-100 bg-lavender-50/70 p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold text-navy">{pr?.title}</p>
                    <ProjectStatusBadge status={sp.status} />
                  </div>
                  <p className="text-xs text-navy-600">
                    Assigned to <strong>{st?.name}</strong> ({st?.classOrYear}) · Due {sp.deadline}
                  </p>
                  {sp.assignedNote && (
                    <p className="text-xs text-navy-700 italic">&ldquo;{sp.assignedNote}&rdquo;</p>
                  )}
                </div>
              );
            })}
          </div>
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
