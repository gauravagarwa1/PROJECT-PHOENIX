"use client";

import React, { useState } from "react";
import { Lock, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function CounsellorStudentsPage() {
  const { db, updateStudentProfile } = usePhoenix();
  const [selectedId, setSelectedId] = useState(db.students[0]?.id ?? "");
  const student = db.students.find((s) => s.id === selectedId) ?? db.students[0];
  const [noteDraft, setNoteDraft] = useState(student?.privateCounsellorNotes ?? "");

  if (!student) {
    return (
      <PortalShell role="counsellor">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No assigned students yet"
          description="Learners assigned to your counselling profile will appear here."
        />
      </PortalShell>
    );
  }

  const handleSelect = (id: string) => {
    setSelectedId(id);
    const st = db.students.find((s) => s.id === id);
    setNoteDraft(st?.privateCounsellorNotes ?? "");
  };

  return (
    <PortalShell role="counsellor">
      <PageHeader
        badge="Confidential Counsellor View"
        title="Student Evidence Profiles"
        description="Review longitudinal project skills, interest patterns, and maintain private counselling notes (never exposed to parents or recruiters)."
      />

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-2.5">
          {db.students.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => handleSelect(st.id)}
              className={`w-full text-left rounded-2xl border p-4 transition ${
                st.id === student.id
                  ? "border-phoenix-500 bg-phoenix-50 shadow-card"
                  : "border-phoenix-100 bg-white hover:bg-lavender-50"
              }`}
            >
              <div className="flex justify-between items-center">
                <p className="text-sm font-bold text-navy">{st.name}</p>
                {st.needsGuidance && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    Needs Guidance
                  </span>
                )}
              </div>
              <p className="text-xs text-navy-500 mt-0.5">
                {st.classOrYear} · {st.completedProjectsCount} projects
              </p>
            </button>
          ))}
        </div>

        <div className="lg:col-span-8 space-y-5">
          <HoverLiftCard className="p-6 space-y-4">
            <div>
              <h2 className="text-xl font-bold text-navy">{student.name}</h2>
              <p className="text-xs font-semibold text-phoenix-700">
                {student.classOrYear} · {student.institution}
              </p>
              <p className="text-xs text-navy-600 mt-2">{student.bio}</p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="rounded-xl bg-lavender-50 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase text-phoenix-700">Top Skills</h3>
                {student.skills.slice(0, 5).map((sk) => (
                  <div key={sk.name} className="flex justify-between text-xs font-semibold text-navy">
                    <span>{sk.name}</span>
                    <span>{sk.level}%</span>
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-lavender-50 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase text-phoenix-700">Interest Signals</h3>
                {student.interests.map((i) => (
                  <div key={i.domain} className="flex justify-between text-xs font-semibold text-navy">
                    <span>{i.domain}</span>
                    <span>{i.score}% ({i.trend})</span>
                  </div>
                ))}
              </div>
            </div>
          </HoverLiftCard>

          <HoverLiftCard className="p-6 space-y-3 border-phoenix-300">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy flex items-center gap-1.5">
                <Lock className="h-4 w-4 text-phoenix-600" />
                Private Counsellor Notes (Protected · Hidden from Parent & Recruiter Portals)
              </h3>
            </div>
            <textarea
              rows={4}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Record confidential session reflections and student preferences..."
              className="w-full rounded-xl border border-phoenix-200 p-3 text-xs text-navy"
            />
            <button
              type="button"
              onClick={() =>
                updateStudentProfile(student.id, { privateCounsellorNotes: noteDraft })
              }
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
            >
              Save Private Notes
            </button>
          </HoverLiftCard>
        </div>
      </div>
    </PortalShell>
  );
}
