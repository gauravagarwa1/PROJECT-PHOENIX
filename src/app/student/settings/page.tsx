"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Award,
  BookOpen,
  Briefcase,
  Check,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Pencil,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  X,
} from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import {
  canAccessJobDiscovery,
  getActiveStudent,
  setActivePreviewStudentId,
} from "@/lib/studentHelpers";
import { AcademicStageId, StreamType, StudentProfile } from "@/types/phoenix";

const STAGE_LABELS: Record<AcademicStageId, string> = {
  stage_1_6_8: "Stage 1 · Class 6–8",
  stage_2_9_10: "Stage 2 · Class 9–10",
  stage_3_11_12: "Stage 3 · Class 11–12",
  stage_4_graduation: "Stage 4 · Graduation",
  stage_5_career_prep: "Stage 5 · Career Prep",
  stage_6_employment: "Stage 6 · Employment",
};

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="rounded-xl bg-lavender-50/70 border border-phoenix-100 px-3.5 py-2.5">
      <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500">{label}</p>
      <p className="text-xs sm:text-sm font-semibold text-navy mt-0.5 break-words">
        {value !== undefined && value !== null && String(value).trim() !== ""
          ? String(value)
          : "Not set"}
      </p>
    </div>
  );
}

export default function StudentSettingsPage() {
  const { db, session, persistenceBackend, updateStudentProfile, addToast } = usePhoenix();
  const student = getActiveStudent(db, session);

  const [isEditing, setIsEditing] = useState(false);

  // Editable Profile Form State
  const [name, setName] = useState(student?.name ?? "");
  const [institution, setInstitution] = useState(student?.institution ?? "");
  const [classOrYear, setClassOrYear] = useState(student?.classOrYear ?? "");
  const [rollNumber, setRollNumber] = useState(student?.rollNumber ?? "");
  const [section, setSection] = useState(student?.section ?? "");
  const [stream, setStream] = useState<StreamType>(student?.stream ?? "Undecided");
  const [degree, setDegree] = useState(student?.degree ?? "");
  const [specialization, setSpecialization] = useState(student?.specialization ?? "");
  const [location, setLocation] = useState(student?.location ?? "");
  const [resumeHeadline, setResumeHeadline] = useState(student?.resumeHeadline ?? "");
  const [targetCareerId, setTargetCareerId] = useState(student?.targetCareerId ?? "");
  const [bio, setBio] = useState(student?.bio ?? "");

  // Change Password State (for personal non-demo accounts)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordStatus, setPasswordStatus] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  // Guardian Invite State
  const [guardianInviteCode, setGuardianInviteCode] = useState<string | null>(null);
  const [issuingGuardianInvite, setIssuingGuardianInvite] = useState(false);

  const handleIssueGuardianInvite = async () => {
    if (!student) return;
    setIssuingGuardianInvite(true);
    try {
      const res = await fetch("/api/auth/guardian-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: student.id }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        inviteCode?: string;
      };
      if (!res.ok || !data.ok || !data.inviteCode) {
        addToast({
          title: "Could not issue guardian code",
          description: data.error ?? "Unable to generate guardian invitation code.",
          variant: "error",
        });
        return;
      }
      setGuardianInviteCode(data.inviteCode);
      addToast({
        title: "Guardian invitation code generated",
        description: "Share this single-use code directly with your parent or guardian.",
        variant: "success",
      });
    } catch {
      addToast({
        title: "Network error",
        description: "Unable to create guardian invitation.",
        variant: "error",
      });
    } finally {
      setIssuingGuardianInvite(false);
    }
  };

  const syncFormFromStudent = (st: StudentProfile) => {
    setName(st.name);
    setInstitution(st.institution);
    setClassOrYear(st.classOrYear);
    setRollNumber(st.rollNumber ?? "");
    setSection(st.section ?? "");
    setStream(st.stream ?? "Undecided");
    setDegree(st.degree ?? "");
    setSpecialization(st.specialization ?? "");
    setLocation(st.location);
    setResumeHeadline(st.resumeHeadline ?? "");
    setTargetCareerId(st.targetCareerId ?? "");
    setBio(st.bio);
  };

  useEffect(() => {
    if (!isEditing && student) {
      syncFormFromStudent(student);
    }
  }, [student, isEditing]);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<User className="h-6 w-6" />}
          title="Student profile loading"
          description="Your profile and privacy settings will appear once your session finishes loading."
        />
      </PortalShell>
    );
  }

  const handleSaveDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2 || institution.trim().length < 2 || classOrYear.trim().length < 2) {
      addToast({
        title: "Check required fields",
        description: "Full Name, Institution, and Class / Year must be at least 2 characters.",
        variant: "error",
      });
      return;
    }

    updateStudentProfile(student.id, {
      name: name.trim(),
      institution: institution.trim(),
      classOrYear: classOrYear.trim(),
      rollNumber: rollNumber.trim(),
      section: section.trim(),
      stream,
      degree: degree.trim(),
      specialization: specialization.trim(),
      location: location.trim(),
      resumeHeadline: resumeHeadline.trim(),
      targetCareerId: targetCareerId.trim(),
      bio: bio.trim(),
    });
    setIsEditing(false);
  };

  const handleCancelEdit = () => {
    syncFormFromStudent(student);
    setIsEditing(false);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordStatus(null);
    if (newPassword !== confirmNewPassword) {
      setPasswordStatus({ type: "error", message: "New passwords do not match." });
      return;
    }
    setSavingPassword(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok || !data.ok) {
        setPasswordStatus({
          type: "error",
          message: data.error ?? "Unable to update password.",
        });
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPasswordStatus({
        type: "success",
        message: data.message ?? "Password updated successfully.",
      });
    } catch {
      setPasswordStatus({ type: "error", message: "Network error while updating password." });
    } finally {
      setSavingPassword(false);
    }
  };

  const assignedTeachers = db.teachers.filter((t) => student.teacherIds.includes(t.id));
  const assignedCounsellor = db.counsellors.find((c) => c.id === student.counsellorId);
  const linkedParent = db.parents.find((p) => p.id === student.parentId || p.childStudentId === student.id);
  const targetCareer = db.careers.find((c) => c.id === student.targetCareerId);
  const isClass12Plus = canAccessJobDiscovery(student);
  const initials = student.name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Account, Academic Profile & Privacy"
        title="Profile & Settings"
        description="View and edit your personal, academic, and career details, manage privacy consent, and update account security."
        actions={
          !isEditing ? (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95 transition"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit Profile Details
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancelEdit}
              className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-xs font-bold text-navy-700 hover:bg-lavender-50 transition"
            >
              <X className="h-3.5 w-3.5" />
              Cancel Editing
            </button>
          )
        }
      />

      {/* Profile Summary Banner */}
      <HoverLiftCard className="p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-phoenix-gradient text-white flex items-center justify-center text-lg font-extrabold shrink-0 shadow-card">
              {initials || "PX"}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-navy">{student.name}</h2>
                <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                  {STAGE_LABELS[student.stageId]}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    student.isAdultEligibleForRecruitment
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {student.isAdultEligibleForRecruitment ? "Adult Graduate (18+)" : "School-Protected Learner"}
                </span>
              </div>
              <p className="text-xs text-navy-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5 text-phoenix-600" />
                  {student.email}
                </span>
                <span className="inline-flex items-center gap-1">
                  <GraduationCap className="h-3.5 w-3.5 text-phoenix-600" />
                  {student.classOrYear}
                  {student.section ? ` · Sec ${student.section}` : ""}
                  {student.rollNumber ? ` · ID: ${student.rollNumber}` : ""}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-phoenix-600" />
                  {student.location}
                </span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="rounded-xl bg-lavender-50 border border-phoenix-100 px-3 py-2 text-center">
              <p className="text-base font-extrabold text-phoenix-700">{student.overallProgress}%</p>
              <p className="text-[10px] font-semibold text-navy-500 uppercase">Progress</p>
            </div>
            <div className="rounded-xl bg-lavender-50 border border-phoenix-100 px-3 py-2 text-center">
              <p className="text-base font-extrabold text-navy">{student.completedProjectsCount}</p>
              <p className="text-[10px] font-semibold text-navy-500 uppercase">Completed</p>
            </div>
            <div className="rounded-xl bg-lavender-50 border border-phoenix-100 px-3 py-2 text-center">
              <p className="text-base font-extrabold text-teal-700">{student.streakDays}d</p>
              <p className="text-[10px] font-semibold text-navy-500 uppercase">Streak</p>
            </div>
          </div>
        </div>
      </HoverLiftCard>

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Main Personal & Academic Details Card */}
        <HoverLiftCard className="lg:col-span-7 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-phoenix-100 pb-3">
            <h3 className="text-base font-bold text-navy flex items-center gap-2">
              <User className="h-4 w-4 text-phoenix-600" />
              Personal &amp; Academic Details
            </h3>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-phoenix-200 bg-phoenix-50 px-3 py-1.5 text-xs font-bold text-phoenix-700 hover:bg-phoenix-100 transition"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Details
              </button>
            )}
          </div>

          {!isEditing ? (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <DetailRow label="Full Name" value={student.name} />
                <DetailRow label="Registered Email" value={student.email} />
                <DetailRow label="School / College / Institution" value={student.institution} />
                <DetailRow label="Academic Stage" value={STAGE_LABELS[student.stageId]} />
                <DetailRow label="Class / Year" value={student.classOrYear} />
                <DetailRow label="Section" value={student.section} />
                <DetailRow label="Student ID / Roll No" value={student.rollNumber} />
                <DetailRow label="Age" value={`${student.age} years`} />
                <DetailRow label="Academic Stream / Track" value={student.stream ?? "Undecided"} />
                <DetailRow label="Location" value={student.location} />
                {(student.degree || student.stageId.startsWith("stage_4") || student.stageId.startsWith("stage_5") || student.stageId.startsWith("stage_6")) && (
                  <>
                    <DetailRow label="Degree / Program" value={student.degree} />
                    <DetailRow label="Specialization" value={student.specialization} />
                  </>
                )}
                <DetailRow label="Target Career Pathway" value={targetCareer?.title} />
                <DetailRow label="Portfolio Headline" value={student.resumeHeadline} />
              </div>
              <div className="rounded-xl bg-lavender-50/70 border border-phoenix-100 px-3.5 py-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-navy-500">
                  Bio / Learning Focus
                </p>
                <p className="text-xs sm:text-sm text-navy-700 mt-1 leading-relaxed">
                  {student.bio}
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveDetails} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Registered Email (Locked)
                  </label>
                  <input
                    type="email"
                    disabled
                    value={student.email}
                    className="w-full rounded-xl border border-phoenix-100 bg-lavender-50 px-3.5 py-2 text-sm text-navy-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-navy mb-1">
                    School / University / Institution
                  </label>
                  <input
                    type="text"
                    required
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Class / Year</label>
                  <input
                    type="text"
                    required
                    value={classOrYear}
                    onChange={(e) => setClassOrYear(e.target.value)}
                    placeholder="e.g., Class 10, Class 12, B.Tech Year 4"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Section</label>
                  <input
                    type="text"
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    placeholder="e.g., A, B, CS-1"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Student ID / Roll No
                  </label>
                  <input
                    type="text"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    placeholder="e.g., PHX-2026-042"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Academic Stream / Track
                  </label>
                  <select
                    value={stream}
                    onChange={(e) => setStream(e.target.value as StreamType)}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  >
                    <option value="Undecided">Undecided / Exploring</option>
                    <option value="Science">Science</option>
                    <option value="Commerce">Commerce</option>
                    <option value="Humanities">Humanities</option>
                    <option value="Vocational">Vocational / Technical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Degree / Program (Optional)
                  </label>
                  <input
                    type="text"
                    value={degree}
                    onChange={(e) => setDegree(e.target.value)}
                    placeholder="e.g., B.Tech CSE, High School"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Specialization (Optional)
                  </label>
                  <input
                    type="text"
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value)}
                    placeholder="e.g., IoT & Embedded Systems"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Location</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, Country"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Target Career Pathway
                  </label>
                  <select
                    value={targetCareerId}
                    onChange={(e) => setTargetCareerId(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  >
                    <option value="">Exploring pathways</option>
                    {db.careers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title} ({c.category})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-navy mb-1">
                    Portfolio / Resume Headline
                  </label>
                  <input
                    type="text"
                    value={resumeHeadline}
                    onChange={(e) => setResumeHeadline(e.target.value)}
                    placeholder="e.g., Aspiring Robotics & Sustainability Builder"
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-navy mb-1">
                    Bio / Learning Focus
                  </label>
                  <textarea
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:opacity-95 transition"
                >
                  <Check className="h-3.5 w-3.5" />
                  Save Profile Changes
                </button>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="rounded-xl border border-phoenix-200 bg-white px-4 py-2.5 text-xs font-bold text-navy-700 hover:bg-lavender-50 transition"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </HoverLiftCard>

        {/* Right Column: Mentors, Privacy Safeguards, Security & Password */}
        <div className="lg:col-span-5 space-y-6">
          {/* Privacy & Portal Controls */}
          <HoverLiftCard className="p-6 space-y-4">
            <h3 className="text-base font-bold text-navy flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-phoenix-600" />
              Privacy Safeguards &amp; Discovery
            </h3>

            {db.students.length > 1 && (
              <div>
                <label className="block text-xs font-bold text-navy mb-1.5">
                  Switch Active Student Preview
                </label>
                <select
                  value={student.id}
                  onChange={(e) => {
                    setActivePreviewStudentId(e.target.value);
                    const nextSt = db.students.find((s) => s.id === e.target.value);
                    if (nextSt) syncFormFromStudent(nextSt);
                  }}
                  className="w-full rounded-xl border border-phoenix-200 bg-white px-3.5 py-2 text-xs font-semibold text-navy"
                >
                  {db.students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {s.classOrYear} (
                      {s.isAdultEligibleForRecruitment ? "Adult Eligible" : "School Protected"})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-4 space-y-2 text-xs">
              <p className="font-bold text-navy flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-phoenix-600" />
                Recruiter Visibility Status
              </p>
              {student.isAdultEligibleForRecruitment ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-navy-700">
                    Consented to recruiter discovery:{" "}
                    <strong>{student.consentToRecruiterDiscovery ? "Yes (Opted In)" : "No (Private)"}</strong>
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
                    {student.consentToRecruiterDiscovery ? "Withdraw Consent" : "Opt In"}
                  </button>
                </div>
              ) : (
                <p className="text-navy-600 leading-relaxed">
                  Disabled automatically for school-age profiles (Class 6–12). Recruiters can never search or view {student.name}.
                </p>
              )}
            </div>

            <div className="rounded-xl bg-white border border-phoenix-100 p-3.5 text-xs flex items-start gap-2.5">
              <Briefcase className="h-4 w-4 text-phoenix-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-navy">Job Discovery Eligibility</p>
                <p className="text-navy-600 mt-0.5">
                  {isClass12Plus
                    ? student.isAdultEligibleForRecruitment
                      ? "Unlocked: Full Job Discovery and applications enabled."
                      : "Class 12 Preview enabled for career exploration. Applications unlock at Graduation (18+)."
                    : `Hidden below Class 12 (${student.classOrYear}). Focus on projects, skills, and career exploration.`}
                </p>
              </div>
            </div>
          </HoverLiftCard>

          {/* Academic Mentors & Earned Recognition */}
          <HoverLiftCard className="p-6 space-y-4">
            <h3 className="text-base font-bold text-navy flex items-center gap-2">
              <Users className="h-4 w-4 text-phoenix-600" />
              Mentors, Guardian &amp; Achievements
            </h3>
            <div className="space-y-2.5 text-xs">
              <div className="rounded-xl bg-lavender-50/70 border border-phoenix-100 p-3">
                <p className="font-bold text-navy flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-phoenix-600" />
                  Assigned Teachers
                </p>
                <p className="text-navy-700 mt-1">
                  {assignedTeachers.length > 0
                    ? assignedTeachers.map((t) => `${t.name} (${t.department})`).join(", ")
                    : "Assigned by institution admin"}
                </p>
              </div>

              <div className="rounded-xl bg-lavender-50/70 border border-phoenix-100 p-3 space-y-2.5">
                <p className="font-bold text-navy flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-phoenix-600" />
                  Career Counsellor &amp; Linked Guardian
                </p>
                <p className="text-navy-700">
                  Counsellor: <strong>{assignedCounsellor?.name ?? "Unassigned"}</strong>
                </p>
                <p className="text-navy-600">
                  Parent / Guardian:{" "}
                  <strong>
                    {linkedParent ? `${linkedParent.name} (${linkedParent.relation})` : "Not linked yet"}
                  </strong>
                </p>
                {session?.role === "student" && session.linkedProfileId === student.id && (
                  <div className="pt-1 border-t border-phoenix-100 space-y-2">
                    <button
                      type="button"
                      disabled={issuingGuardianInvite}
                      onClick={handleIssueGuardianInvite}
                      className="rounded-lg border border-phoenix-200 bg-white px-3 py-1.5 text-[11px] font-bold text-phoenix-700 hover:bg-phoenix-50 disabled:opacity-60"
                    >
                      {issuingGuardianInvite
                        ? "Generating Invite Code..."
                        : "Generate Parent / Guardian Invite Code"}
                    </button>
                    {guardianInviteCode && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 space-y-1">
                        <p className="text-[11px] font-bold text-emerald-900">
                          One-Time Code (expires in 48 hours):
                        </p>
                        <code className="block font-mono text-xs font-bold text-navy">
                          {guardianInviteCode}
                        </code>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {student.badges.length > 0 && (
                <div className="rounded-xl bg-lavender-50/70 border border-phoenix-100 p-3">
                  <p className="font-bold text-navy flex items-center gap-1.5 mb-2">
                    <Award className="h-3.5 w-3.5 text-phoenix-600" />
                    Earned Badges ({student.badges.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {student.badges.map((badge) => (
                      <span
                        key={badge}
                        className="rounded-full bg-white border border-phoenix-200 px-2.5 py-0.5 text-[11px] font-semibold text-phoenix-800"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </HoverLiftCard>

          {/* Account Security & Password */}
          <HoverLiftCard className="p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-navy flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-phoenix-600" />
                Account Security
              </h3>
              <span className="rounded-full bg-lavender-100 px-2.5 py-0.5 text-[11px] font-semibold text-navy-700">
                {persistenceBackend === "supabase-postgres" ? "Supabase Live" : "Local"}
              </span>
            </div>

            {session?.isDemo ? (
              <div className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3.5 text-xs text-navy-700 space-y-2">
                <p>
                  Signed in with fixed demo account <strong>{session.email}</strong>. Shared sandbox passwords remain fixed.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link href="/register" className="font-bold text-phoenix-700 hover:underline">
                    Create Personal Account →
                  </Link>
                  <Link href="/forgot-password" className="font-bold text-navy-600 hover:underline">
                    Password Reset Page →
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-navy mb-1">Current Password</label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-sm text-navy"
                  />
                </div>
                <div>
                  <label className="block font-bold text-navy mb-1">
                    New Password (8+ chars, upper, lower &amp; number)
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-sm text-navy"
                  />
                </div>
                <div>
                  <label className="block font-bold text-navy mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-phoenix-200 px-3 py-2 text-sm text-navy"
                  />
                </div>
                {passwordStatus && (
                  <div
                    className={`rounded-xl border p-2.5 font-medium ${
                      passwordStatus.type === "error"
                        ? "border-rose-200 bg-rose-50 text-rose-700"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800"
                    }`}
                  >
                    {passwordStatus.message}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="rounded-xl bg-phoenix-gradient px-4 py-2 font-bold text-white disabled:opacity-60"
                >
                  {savingPassword ? "Updating..." : "Update Password"}
                </button>
              </form>
            )}
          </HoverLiftCard>
        </div>
      </div>

      <DataManagementPanel />
    </PortalShell>
  );
}
