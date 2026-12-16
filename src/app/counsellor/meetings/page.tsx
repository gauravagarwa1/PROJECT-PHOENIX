"use client";

import React, { useState } from "react";
import { Calendar, CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveCounsellor } from "@/lib/studentHelpers";

export default function CounsellorMeetingsPage() {
  const { db, session, scheduleGuidanceMeeting, completeGuidanceMeeting } = usePhoenix();
  const counsellor = getActiveCounsellor(db, session);

  const [studentId, setStudentId] = useState("stu-aarav");
  const [title, setTitle] = useState("Career & Project Reflection Check-in");
  const [scheduledDate, setScheduledDate] = useState("2026-12-12");
  const [focusArea, setFocusArea] = useState("Discuss balancing Science depth with Business/Product electives.");

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    scheduleGuidanceMeeting({
      studentId,
      counsellorId: counsellor?.id ?? session?.linkedProfileId ?? "cou-kavita",
      title,
      scheduledDate: `${scheduledDate}T11:00:00.000Z`,
      focusArea,
    });
  };

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="1-on-1 Guidance Calendar"
        title="Guidance Meetings"
        description="Schedule counselling sessions, notify students, and log meeting summaries."
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Calendar className="h-4 w-4 text-phoenix-600" />
            Schedule New Session
          </h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Student</label>
              <select
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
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
              <label className="block text-xs font-bold text-navy mb-1">Session Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs text-navy"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Date</label>
              <input
                type="date"
                required
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-xs text-navy"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Focus Area</label>
              <textarea
                rows={3}
                required
                value={focusArea}
                onChange={(e) => setFocusArea(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 p-2.5 text-xs text-navy"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-phoenix-gradient py-2.5 text-xs font-bold text-white"
            >
              Schedule & Notify Student
            </button>
          </form>
        </HoverLiftCard>

        <div className="lg:col-span-7 space-y-3">
          {db.guidanceMeetings.map((m) => {
            const st = db.students.find((s) => s.id === m.studentId);
            return (
              <HoverLiftCard key={m.id} className="p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-navy">{m.title}</h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                      m.status === "completed"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-phoenix-100 text-phoenix-800"
                    }`}
                  >
                    {m.status}
                  </span>
                </div>
                <p className="text-xs text-navy-600">
                  {st?.name} ({st?.classOrYear}) · {m.scheduledDate.slice(0, 10)}
                </p>
                <p className="text-xs text-navy-700">{m.focusArea}</p>
                {m.summaryNotes && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 rounded-xl p-2.5">
                    Summary: {m.summaryNotes}
                  </p>
                )}
                {m.status === "scheduled" && (
                  <button
                    type="button"
                    onClick={() =>
                      completeGuidanceMeeting(
                        m.id,
                        "Reviewed verified project portfolio; student articulated clear interest priorities."
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Session Completed
                  </button>
                )}
              </HoverLiftCard>
            );
          })}
        </div>
      </div>
    </PortalShell>
  );
}
