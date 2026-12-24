"use client";

import React, { useState } from "react";
import { ShieldCheck, User } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent, setActivePreviewStudentId } from "@/lib/studentHelpers";

export default function StudentSettingsPage() {
  const { db, updateStudentProfile } = usePhoenix();
  const student = getActiveStudent(db);

  const [rollNumber, setRollNumber] = useState(student.rollNumber ?? "");
  const [section, setSection] = useState(student.section ?? "");
  const [bio, setBio] = useState(student.bio);
  const [location, setLocation] = useState(student.location);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateStudentProfile(student.id, {
      rollNumber: rollNumber.trim(),
      section: section.trim(),
      bio,
      location,
    });
  };

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Account & Privacy Controls"
        title="Profile & Settings"
        description="Manage student bio, preview different grade levels (Class 6 through Graduation), and control local demo persistence."
      />

      <div className="grid lg:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <User className="h-4 w-4 text-phoenix-600" />
            Student Profile ({student.name})
          </h2>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Academic Stage / Class</label>
              <input
                type="text"
                disabled
                value={`${student.classOrYear} · ${student.institution}`}
                className="w-full rounded-xl border border-phoenix-100 bg-lavender-50 px-3.5 py-2 text-xs text-navy-600"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-navy mb-1">Student ID / Roll No</label>
                <input
                  type="text"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value)}
                  placeholder="e.g., PHX-2026-042"
                  className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-navy mb-1">Section</label>
                <input
                  type="text"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="e.g., A"
                  className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-navy mb-1">Bio / Learning Focus</label>
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-phoenix-gradient px-5 py-2 text-xs font-bold text-white"
            >
              Save Profile Changes
            </button>
          </form>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-phoenix-600" />
            Demo Persona & Privacy Safeguards
          </h2>
          <div>
            <label className="block text-xs font-bold text-navy mb-1.5">
              Switch Active Student Preview
            </label>
            <select
              value={student.id}
              onChange={(e) => {
                setActivePreviewStudentId(e.target.value);
                const nextSt = db.students.find((s) => s.id === e.target.value);
                if (nextSt) {
                  setRollNumber(nextSt.rollNumber ?? "");
                  setSection(nextSt.section ?? "");
                  setBio(nextSt.bio);
                  setLocation(nextSt.location);
                }
              }}
              className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-xs font-semibold text-navy"
            >
              {db.students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.classOrYear} ({s.isAdultEligibleForRecruitment ? "Adult Eligible" : "School Protected"})
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-4 space-y-2 text-xs">
            <p className="font-bold text-navy">Recruiter Visibility Status</p>
            {student.isAdultEligibleForRecruitment ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-navy-700">
                  Explicitly consented to recruiter search: <strong>{student.consentToRecruiterDiscovery ? "Yes" : "No"}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateStudentProfile(student.id, {
                      consentToRecruiterDiscovery: !student.consentToRecruiterDiscovery,
                    })
                  }
                  className="rounded-lg bg-phoenix-600 px-3 py-1.5 font-bold text-white shrink-0"
                >
                  Toggle Consent
                </button>
              </div>
            ) : (
              <p className="text-navy-600">
                Disabled automatically for school-age profiles (Class 6–12). Recruiters can never search or view {student.name}.
              </p>
            )}
          </div>
        </HoverLiftCard>
      </div>

      <DataManagementPanel />
    </PortalShell>
  );
}
