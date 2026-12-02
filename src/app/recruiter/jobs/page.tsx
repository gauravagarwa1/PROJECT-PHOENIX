"use client";

import React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Briefcase } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

const jobSchema = z.object({
  title: z.string().min(4, "Role title required"),
  location: z.string().min(2, "Location required"),
  workMode: z.enum(["Hybrid", "Remote", "On-site"]),
  employmentType: z.enum(["Full-time", "Graduate Trainee", "Internship-to-Hire"]),
  salaryBand: z.string().min(3, "Salary band required"),
  description: z.string().min(15, "Role description required"),
  skillsCsv: z.string().min(3, "Specify required skills"),
  degreesCsv: z.string().min(3, "Specify eligible degrees"),
});

type JobFormVals = z.infer<typeof jobSchema>;

export default function RecruiterJobsPage() {
  const { db, createJob, toggleJobStatus } = usePhoenix();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<JobFormVals>({
    resolver: zodResolver(jobSchema),
    defaultValues: {
      title: "Graduate Product & Data Associate",
      location: "Bengaluru",
      workMode: "Hybrid",
      employmentType: "Full-time",
      salaryBand: "₹8.0 – 10.0 LPA",
      description: "Collaborate with risk and design teams to analyze merchant onboarding funnels and validate new payment workflows.",
      skillsCsv: "SQL, Python, Data Visualization, Critical Thinking",
      degreesCsv: "B.Tech Computer Science, B.Tech IT, BBA",
    },
  });

  const onSubmit = (vals: JobFormVals) => {
    const requiredSkills = vals.skillsCsv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, minLevel: 75 }));
    const eligibleDegrees = vals.degreesCsv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    createJob({
      companyId: "comp-novapay",
      companyName: "NovaPay Labs",
      title: vals.title,
      location: vals.location,
      workMode: vals.workMode,
      employmentType: vals.employmentType,
      salaryBand: vals.salaryBand,
      description: vals.description,
      requiredSkills,
      eligibleDegrees,
    });
    reset();
  };

  return (
    <PortalShell role="recruiter">
      <PageHeader
        badge="Hiring Requisitions"
        title="Job Management"
        description="Create skill-based job postings and match consenting graduate portfolios transparently."
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-phoenix-600" />
            Create New Job Posting
          </h2>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-3 text-xs">
            <div>
              <label className="block font-bold text-navy mb-1">Role Title</label>
              <input {...register("title")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
              {errors.title && <p className="text-rose-600 mt-0.5">{errors.title.message}</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-navy mb-1">Location</label>
                <input {...register("location")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-bold text-navy mb-1">Work Mode</label>
                <select {...register("workMode")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2">
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-navy mb-1">Type</label>
                <select {...register("employmentType")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2">
                  <option value="Full-time">Full-time</option>
                  <option value="Graduate Trainee">Graduate Trainee</option>
                  <option value="Internship-to-Hire">Internship-to-Hire</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-navy mb-1">Compensation</label>
                <input {...register("salaryBand")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
              </div>
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Required Skills (comma separated)</label>
              <input {...register("skillsCsv")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Eligible Degrees</label>
              <input {...register("degreesCsv")} className="w-full rounded-xl border border-phoenix-200 px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-navy mb-1">Description</label>
              <textarea rows={3} {...register("description")} className="w-full rounded-xl border border-phoenix-200 p-2.5" />
            </div>
            <button type="submit" className="w-full rounded-xl bg-phoenix-gradient py-2.5 font-bold text-white">
              Publish Role
            </button>
          </form>
        </HoverLiftCard>

        <div className="lg:col-span-7 space-y-4">
          {db.jobs.map((job) => (
            <HoverLiftCard key={job.id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-phoenix-700">{job.companyName}</span>
                  <h3 className="text-base font-bold text-navy">{job.title}</h3>
                  <p className="text-xs text-navy-500">
                    {job.location} · {job.workMode} · {job.employmentType} · {job.salaryBand}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    toggleJobStatus(job.id, job.status === "open" ? "paused" : "open")
                  }
                  className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase ${
                    job.status === "open"
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {job.status}
                </button>
              </div>
              <p className="text-xs text-navy-600">{job.description}</p>
              <div className="flex flex-wrap gap-1.5">
                {job.requiredSkills.map((sk) => (
                  <span key={sk.name} className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                    {sk.name} ({sk.minLevel}%+)
                  </span>
                ))}
              </div>
            </HoverLiftCard>
          ))}
        </div>
      </div>
    </PortalShell>
  );
}
