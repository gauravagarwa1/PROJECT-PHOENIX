"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, Calendar, Compass, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { MetricCard, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, StaggerGrid, StaggerItem } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveCounsellor } from "@/lib/studentHelpers";

export default function CounsellorOverviewPage() {
  const { db, session } = usePhoenix();
  const counsellor = getActiveCounsellor(db, session);
  const needsGuidance = db.students.filter((s) => s.needsGuidance);
  const scheduledMeetings = db.guidanceMeetings.filter((m) => m.status === "scheduled");

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge={`${counsellor?.specialization ?? "Career & Academic Guidance"}`}
        title={`Counsellor Workspace · ${counsellor?.name ?? session?.name ?? "Counsellor"}`}
        description="Support students with evidence-based stream and career guidance—using verified project and skill data without ever auto-deciding their future."
        actions={
          <Link
            href="/counsellor/meetings"
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            + Schedule Guidance Meeting
          </Link>
        }
      />

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StaggerItem>
          <MetricCard
            label="Need Guidance"
            value={needsGuidance.length}
            sublabel="Transition & stream check-ins"
            icon={<AlertCircle className="h-5 w-5" />}
            accent="amber"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Upcoming Meetings"
            value={scheduledMeetings.length}
            sublabel="Scheduled 1-on-1 sessions"
            icon={<Calendar className="h-5 w-5" />}
            accent="purple"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Student Caseload"
            value={db.students.length}
            sublabel="Class 6 through Graduation"
            icon={<Users className="h-5 w-5" />}
            accent="indigo"
          />
        </StaggerItem>
        <StaggerItem>
          <MetricCard
            label="Career Pathways"
            value={db.careers.length}
            sublabel="Mapped across 11 categories"
            icon={<Compass className="h-5 w-5" />}
            accent="emerald"
          />
        </StaggerItem>
      </StaggerGrid>

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">Students Flagged for Guidance</h2>
            <Link href="/counsellor/students" className="text-xs font-bold text-phoenix-700 hover:underline">
              Open Profiles →
            </Link>
          </div>
          <div className="space-y-3">
            {needsGuidance.length === 0 ? (
              <p className="text-xs text-navy-500 py-4 text-center">
                No students currently assigned or flagged for guidance.
              </p>
            ) : (
              needsGuidance.map((st) => (
                <div key={st.id} className="rounded-xl border border-phoenix-100 bg-lavender-50 p-4 space-y-1">
                  <div className="flex justify-between text-sm font-bold text-navy">
                    <span>{st.name}</span>
                    <span className="text-xs text-phoenix-700">{st.classOrYear}</span>
                  </div>
                  <p className="text-xs text-navy-600">{st.guidanceReason}</p>
                </div>
              ))
            )}
          </div>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy">Upcoming Guidance Meetings</h2>
            <Link href="/counsellor/meetings" className="text-xs font-bold text-phoenix-700 hover:underline">
              Manage All →
            </Link>
          </div>
          <div className="space-y-3">
            {db.guidanceMeetings.length === 0 ? (
              <p className="text-xs text-navy-500 py-4 text-center">
                No guidance meetings scheduled yet.
              </p>
            ) : (
              db.guidanceMeetings.map((gm) => {
                const st = db.students.find((s) => s.id === gm.studentId);
                return (
                  <div key={gm.id} className="rounded-xl border border-phoenix-100 bg-white p-4 space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-bold text-navy">{gm.title}</p>
                      <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[10px] font-bold text-phoenix-800 uppercase">
                        {gm.status}
                      </span>
                    </div>
                    <p className="text-xs text-navy-600">
                      {st?.name} · {gm.scheduledDate.slice(0, 10)}
                    </p>
                    <p className="text-xs text-navy-500">{gm.focusArea}</p>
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
