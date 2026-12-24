"use client";

import React, { useMemo, useState } from "react";
import { Check, Mail, Send, UserCheck } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";

export default function ParentMessagesPage() {
  const {
    db,
    session,
    sendParentTeacherMessage,
    markParentTeacherMessageRead,
  } = usePhoenix();

  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];

  const availableTeachers = useMemo(() => {
    if (!child) return db.teachers;
    const assigned = db.teachers.filter((t) => child.teacherIds.includes(t.id));
    return assigned.length > 0 ? assigned : db.teachers;
  }, [child, db.teachers]);

  const [teacherId, setTeacherId] = useState(() => availableTeachers[0]?.id ?? "");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<Mail className="h-6 w-6" />}
          title="No linked child profile"
          description="Parent-to-teacher messaging unlocks once a student profile is linked to your account."
        />
      </PortalShell>
    );
  }

  const resolvedTeacherId = teacherId || availableTeachers[0]?.id || "";
  const threadMessages = (db.parentTeacherMessages ?? []).filter(
    (m) => m.studentId === child.id && m.parentId === parent.id
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedTeacherId || subject.trim().length < 2 || message.trim().length < 3) {
      return;
    }
    setSending(true);
    try {
      const ok = await sendParentTeacherMessage({
        studentId: child.id,
        teacherId: resolvedTeacherId,
        parentId: parent.id,
        subject: subject.trim(),
        message: message.trim(),
      });
      if (ok) {
        setSubject("");
        setMessage("");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`Direct Faculty Communication · ${child.name}`}
        title="Message a Teacher"
        description={`Reach out directly to ${child.name}'s assigned teachers about project milestones, assessments, or learning support.`}
      />

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Compose Card */}
        <HoverLiftCard className="lg:col-span-5 p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Send className="h-4 w-4 text-phoenix-600" />
            New Message to Teacher
          </h2>

          <form onSubmit={handleSend} className="space-y-4 text-xs">
            <div>
              <label
                htmlFor="parent-msg-teacher"
                className="block font-bold text-navy mb-1"
              >
                Select Teacher
              </label>
              <select
                id="parent-msg-teacher"
                required
                value={resolvedTeacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                className="w-full rounded-xl border border-phoenix-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              >
                {availableTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.department} ({t.institution})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="parent-msg-subject"
                className="block font-bold text-navy mb-1"
              >
                Subject
              </label>
              <input
                id="parent-msg-subject"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Upcoming project deadline or feedback check-in"
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
            </div>

            <div>
              <label
                htmlFor="parent-msg-body"
                className="block font-bold text-navy mb-1"
              >
                Message
              </label>
              <textarea
                id="parent-msg-body"
                required
                minLength={3}
                maxLength={1000}
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={`Write your message regarding ${child.name}...`}
                className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
              />
            </div>

            <button
              type="submit"
              disabled={sending || !resolvedTeacherId}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-xs font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? "Sending Message..." : "Send Message to Teacher"}
            </button>
          </form>
        </HoverLiftCard>

        {/* Message History */}
        <HoverLiftCard className="lg:col-span-7 p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-phoenix-100 pb-3">
            <h2 className="text-base font-bold text-navy flex items-center gap-2">
              <Mail className="h-4 w-4 text-phoenix-600" />
              Message History ({threadMessages.length})
            </h2>
            <span className="text-xs text-navy-500">Child: {child.name}</span>
          </div>

          {threadMessages.length === 0 ? (
            <div className="rounded-xl bg-lavender-50/60 border border-phoenix-100 p-6 text-center text-xs text-navy-600">
              No messages exchanged yet. Use the form to start a conversation with {child.name}&apos;s teacher.
            </div>
          ) : (
            <div className="space-y-3">
              {threadMessages.map((msg) => {
                const isFromTeacher = msg.senderRole === "teacher";
                return (
                  <div
                    key={msg.id}
                    className={`rounded-2xl border p-4 space-y-2 text-xs ${
                      isFromTeacher
                        ? "border-phoenix-200 bg-phoenix-50/50"
                        : "border-phoenix-100 bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <UserCheck className="h-3.5 w-3.5 text-phoenix-600" />
                        <span className="font-bold text-navy">{msg.subject}</span>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          isFromTeacher
                            ? "bg-phoenix-100 text-phoenix-800"
                            : "bg-lavender-100 text-navy-700"
                        }`}
                      >
                        {isFromTeacher ? `Reply from ${msg.teacherName}` : `Sent to ${msg.teacherName}`}
                      </span>
                    </div>

                    <p className="text-navy-700 leading-relaxed">{msg.message}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-navy-500">
                      <span>{msg.createdAt.slice(0, 16).replace("T", " ")}</span>
                      {isFromTeacher && !msg.readByParent ? (
                        <button
                          type="button"
                          onClick={() => markParentTeacherMessageRead(msg.id)}
                          className="inline-flex items-center gap-1 font-bold text-phoenix-700 hover:underline"
                        >
                          <Check className="h-3 w-3" />
                          Mark Read
                        </button>
                      ) : (
                        <span>
                          {isFromTeacher
                            ? "Read"
                            : msg.readByTeacher
                              ? "Seen by teacher"
                              : "Delivered"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </HoverLiftCard>
      </div>
    </PortalShell>
  );
}
