"use client";

import React from "react";
import { Calendar, CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function RecruiterInterviewsPage() {
  const { db, updateInterviewStatus } = usePhoenix();

  return (
    <PortalShell role="recruiter">
      <PageHeader
        badge="Structured Portfolio Walkthroughs"
        title="Interview Management"
        description="Manage scheduled candidate interviews and record human evaluation outcomes."
      />

      <div className="space-y-4">
        {db.interviews.map((iv) => {
          const isWithdrawn = iv.status === "Consent Withdrawn";
          const cand = isWithdrawn
            ? undefined
            : db.students.find((s) => s.id === iv.candidateId);
          return (
            <HoverLiftCard key={iv.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-phoenix-600" />
                  <h3 className="text-base font-bold text-navy">
                    {isWithdrawn ? "Candidate Redacted" : cand?.name ?? "Candidate Redacted"} — {iv.jobTitle}
                  </h3>
                  <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800 uppercase">
                    {iv.status}
                  </span>
                </div>
                <p className="text-xs text-navy-600">
                  {isWithdrawn
                    ? "Interview metadata redacted — Consent Withdrawn"
                    : `${iv.mode} · ${iv.scheduledFor.slice(0, 10)} · Interviewer: ${iv.interviewer}`}
                </p>
                {iv.notes && <p className="text-xs text-navy-500 italic">{iv.notes}</p>}
              </div>

              <div className="flex items-center gap-2">
                {!isWithdrawn && iv.status !== "completed" && (
                  <button
                    type="button"
                    onClick={() => updateInterviewStatus(iv.id, "completed", "Completed portfolio walkthrough; strong technical communication.")}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Completed
                  </button>
                )}
              </div>
            </HoverLiftCard>
          );
        })}
      </div>
    </PortalShell>
  );
}
