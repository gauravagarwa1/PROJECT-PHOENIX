"use client";

import React from "react";
import Link from "next/link";
import { Award, CheckCircle2, FileCheck2, MapPin, Printer } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

export default function StudentPortfolioPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="Student profile loading"
          description="Your verified portfolio showcase will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const approvedProjects = db.studentProjects.filter(
    (sp) => sp.studentId === student.id && sp.status === "approved"
  );
  const myCerts = db.certificates.filter((c) => c.studentId === student.id);

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Verified Digital Portfolio"
        title={`${student.name}'s Showcase Portfolio`}
        description={`${student.classOrYear} · ${student.institution}`}
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-phoenix-50 no-print"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save PDF
          </button>
        }
      />

      {/* Profile Banner */}
      <div className="rounded-3xl bg-phoenix-gradient p-6 sm:p-8 text-white shadow-card grid md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-8 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-phoenix-100">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" /> {student.location}
            </span>
            <span>·</span>
            <span>{student.degree ?? student.classOrYear}</span>
            {student.specialization && (
              <>
                <span>·</span>
                <span>{student.specialization}</span>
              </>
            )}
          </div>
          <h2 className="text-2xl font-extrabold font-display">{student.name}</h2>
          <p className="text-sm text-phoenix-100 leading-relaxed">
            {student.resumeHeadline || student.bio || "No portfolio summary added yet."}
          </p>
        </div>
        <div className="md:col-span-4 grid grid-cols-2 gap-3 text-center">
          <div className="rounded-2xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{student.completedProjectsCount}</p>
            <p className="text-[11px] text-phoenix-100">Verified Builds</p>
          </div>
          <div className="rounded-2xl bg-white/15 p-3">
            <p className="text-2xl font-extrabold">{student.skills.length}</p>
            <p className="text-[11px] text-phoenix-100">Tracked Skills</p>
          </div>
        </div>
      </div>

      {/* Verified Projects */}
      <section className="space-y-4">
        <h3 className="text-base font-bold text-navy flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-phoenix-600" />
          Teacher-Verified Project Evidence ({approvedProjects.length})
        </h3>
        {approvedProjects.length === 0 ? (
          <HoverLiftCard className="p-6 text-center text-xs text-navy-600">
            No teacher-verified projects in your portfolio yet.
          </HoverLiftCard>
        ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {approvedProjects.map((sp) => {
            const p = db.projects.find((proj) => proj.id === sp.projectId);
            if (!p) return null;
            return (
              <HoverLiftCard key={sp.id} className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold text-phoenix-700">
                      {p.domain} · {p.academicLevel}
                    </span>
                    <h4 className="text-base font-bold text-navy mt-0.5">{p.title}</h4>
                  </div>
                  {sp.teacherReview && (
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-extrabold text-emerald-700">
                      {sp.teacherReview.finalScore}/100
                    </span>
                  )}
                </div>
                <p className="text-xs text-navy-600 leading-relaxed">
                  {sp.submission?.summary ?? p.shortDescription}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {p.skills.map((sk) => (
                    <span key={sk} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                      {sk}
                    </span>
                  ))}
                </div>
                {sp.teacherReview && (
                  <p className="text-[11px] text-emerald-800 bg-emerald-50/70 rounded-xl p-2.5">
                    <CheckCircle2 className="h-3 w-3 inline mr-1" />
                    Verified by {sp.teacherReview.teacherName}: &ldquo;{sp.teacherReview.feedback}&rdquo;
                  </p>
                )}
                <Link
                  href={`/student/projects/${p.id}`}
                  className="inline-block text-xs font-bold text-phoenix-700 hover:underline no-print"
                >
                  Inspect Full Project Brief →
                </Link>
              </HoverLiftCard>
            );
          })}
        </div>
        )}
      </section>

      {/* Certificates */}
      <section className="space-y-4">
        <h3 className="text-base font-bold text-navy flex items-center gap-2">
          <Award className="h-4 w-4 text-phoenix-600" />
          Credentials & Badges ({myCerts.length})
        </h3>
        {myCerts.length === 0 ? (
          <HoverLiftCard className="p-6 text-center text-xs text-navy-600">
            No credentials or badges earned yet.
          </HoverLiftCard>
        ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {myCerts.map((c) => (
            <HoverLiftCard key={c.id} className="p-4 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-phoenix-600">
                {c.stageLabel} · {c.credentialCode}
              </span>
              <h4 className="text-sm font-bold text-navy">{c.title}</h4>
              <p className="text-xs text-navy-500">
                {c.issuer} · {c.issueDate}
              </p>
            </HoverLiftCard>
          ))}
        </div>
        )}
      </section>
    </PortalShell>
  );
}
