"use client";

import React, { useState } from "react";
import { Check, Mail, Reply, Send } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveTeacher } from "@/lib/studentHelpers";

export default function TeacherMessagesPage() {
  const {
    db,
    session,
    sendParentTeacherMessage,
    markParentTeacherMessageRead,
  } = usePhoenix();
  const teacher = getActiveTeacher(db, session);

  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const messages = (db.parentTeacherMessages ?? []).filter(
    (m) => !teacher || m.teacherId === teacher.id
  );
  const unreadCount = messages.filter((m) => m.senderRole === "parent" && !m.readByTeacher).length;

  const handleReply = async (e: React.FormEvent, originalId: string) => {
    e.preventDefault();
    const orig = messages.find((m) => m.id === originalId);
    if (!orig || replyText.trim().length < 3 || !teacher) return;
    setSending(true);
    try {
      const ok = await sendParentTeacherMessage({
        studentId: orig.studentId,
        teacherId: teacher.id,
        parentId: orig.parentId,
        subject: orig.subject.startsWith("Re:") ? orig.subject : `Re: ${orig.subject}`,
        message: replyText.trim(),
      });
      if (ok) {
        if (!orig.readByTeacher) {
          markParentTeacherMessageRead(orig.id);
        }
        setReplyText("");
        setReplyTargetId(null);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <PortalShell role="teacher">
      <PageHeader
        badge={`Parent Communication · ${unreadCount} Unread`}
        title="Parent Messages"
        description="Read inquiries from linked parents and respond directly with guidance on student projects."
      />

      {messages.length === 0 ? (
        <EmptyState
          icon={<Mail className="h-6 w-6" />}
          title="No parent messages yet"
          description="When a parent sends a message from the Parent Portal, it will appear here for review and reply."
        />
      ) : (
        <div className="space-y-4">
          {messages.map((msg) => {
            const isFromParent = msg.senderRole === "parent";
            const isReplying = replyTargetId === msg.id;
            return (
              <HoverLiftCard key={msg.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-navy">{msg.subject}</span>
                      {isFromParent && !msg.readByTeacher && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          Unread
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-phoenix-700 font-semibold mt-0.5">
                      Student: {msg.studentName} · Parent: {msg.parentName}
                    </p>
                  </div>
                  <span className="text-[11px] text-navy-500">
                    {msg.createdAt.slice(0, 16).replace("T", " ")}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-navy-700 leading-relaxed">
                  {msg.message}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {isFromParent && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTargetId(isReplying ? null : msg.id);
                        setReplyText("");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-phoenix-50 border border-phoenix-200 px-3 py-1.5 text-xs font-bold text-phoenix-700 hover:bg-phoenix-100"
                    >
                      <Reply className="h-3.5 w-3.5" />
                      {isReplying ? "Cancel Reply" : "Reply to Parent"}
                    </button>
                  )}

                  {isFromParent && !msg.readByTeacher && (
                    <button
                      type="button"
                      onClick={() => markParentTeacherMessageRead(msg.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-phoenix-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-lavender-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark Read
                    </button>
                  )}
                </div>

                {isReplying && (
                  <form
                    onSubmit={(e) => handleReply(e, msg.id)}
                    className="pt-3 border-t border-phoenix-100 space-y-2.5"
                  >
                    <textarea
                      required
                      minLength={3}
                      maxLength={1000}
                      rows={3}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={`Write your reply to ${msg.parentName}...`}
                      className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-xs text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                    />
                    <button
                      type="submit"
                      disabled={sending}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {sending ? "Sending Reply..." : "Send Reply"}
                    </button>
                  </form>
                )}
              </HoverLiftCard>
            );
          })}
        </div>
      )}
    </PortalShell>
  );
}
