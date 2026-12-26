"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, Building2, CheckCircle2, MessageSquarePlus, ShieldCheck, Users } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { MentorProfile } from "@/types/phoenix";

export default function StudentIndustryPage() {
  const { db, requestMentorship } = usePhoenix();
  const student = getActiveStudent(db);

  const [mentorModal, setMentorModal] = useState<MentorProfile | null>(null);
  const [topic, setTopic] = useState("");
  const [message, setMessage] = useState("");

  const industryChallenges = db.projects.filter((p) => p.isIndustryChallenge);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="Student profile loading"
          description="Industry challenges and mentorship requests will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const myRequests = db.mentorshipRequests.filter((r) => r.studentId === student.id);

  const handleSendMentorship = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mentorModal || topic.trim().length < 4 || message.trim().length < 10) return;
    requestMentorship({
      studentId: student.id,
      mentorId: mentorModal.id,
      topic: topic.trim(),
      message: message.trim(),
    });
    setTopic("");
    setMessage("");
    setMentorModal(null);
  };

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Industry Challenges & Practitioner Mentorship"
        title="Industry & Mentors"
        description="Explore verified partner companies, solve real industry briefs for certificates, and request mentorship from practitioners."
      />

      {/* Partner Companies */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-navy flex items-center gap-2">
          <Building2 className="h-4 w-4 text-phoenix-600" />
          Partner Companies (Fictional Competition Profiles)
        </h2>
        <div className="grid md:grid-cols-3 gap-4">
          {db.companies.map((c) => (
            <HoverLiftCard key={c.id} className="p-5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-navy">{c.name}</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                  <ShieldCheck className="h-3 w-3" /> Partner
                </span>
              </div>
              <p className="text-xs font-semibold text-phoenix-700">
                {c.industry} · {c.location}
              </p>
              <p className="text-xs text-navy-600 leading-relaxed">{c.description}</p>
            </HoverLiftCard>
          ))}
        </div>
      </section>

      {/* Industry Challenges */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-navy">Live Real-World Industry Challenges</h2>
        <div className="grid md:grid-cols-3 gap-4">
          {industryChallenges.map((ch) => (
            <HoverLiftCard key={ch.id} className="p-5 flex flex-col justify-between space-y-4">
              <div>
                <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[11px] font-bold text-phoenix-800">
                  Sponsored by {ch.companyName}
                </span>
                <h3 className="text-base font-bold text-navy mt-2">{ch.title}</h3>
                <p className="text-xs text-navy-600 mt-1.5 leading-relaxed">{ch.shortDescription}</p>
              </div>
              <Link
                href={`/student/projects/${ch.id}`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
              >
                Participate in Challenge <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </HoverLiftCard>
          ))}
        </div>
      </section>

      {/* Mentors */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-navy flex items-center gap-2">
          <Users className="h-4 w-4 text-phoenix-600" />
          Industry Mentors
        </h2>
        <div className="grid md:grid-cols-3 gap-4">
          {db.mentors.map((m) => (
            <HoverLiftCard key={m.id} className="p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <h3 className="text-base font-bold text-navy">{m.name}</h3>
                <p className="text-xs font-semibold text-phoenix-700">
                  {m.role} · {m.companyName}
                </p>
                <p className="text-xs text-navy-600 leading-relaxed">{m.bio}</p>
                <div className="flex flex-wrap gap-1">
                  {m.expertise.map((ex) => (
                    <span key={ex} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                      {ex}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMentorModal(m)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-phoenix-200 bg-phoenix-50 px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Request Mentorship
              </button>
            </HoverLiftCard>
          ))}
        </div>
      </section>

      {myRequests.length > 0 && (
        <HoverLiftCard className="p-5 space-y-3">
          <h3 className="text-sm font-bold text-navy">Your Mentorship Requests</h3>
          <div className="space-y-2">
            {myRequests.map((r) => {
              const mentor = db.mentors.find((m) => m.id === r.mentorId);
              return (
                <div key={r.id} className="rounded-xl bg-lavender-50 border border-phoenix-100 p-3 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-navy">
                      {mentor?.name} ({mentor?.companyName}) — {r.topic}
                    </p>
                    <p className="text-navy-600 mt-0.5">{r.message}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-bold text-emerald-800 capitalize shrink-0">
                    <CheckCircle2 className="h-3 w-3" /> {r.status}
                  </span>
                </div>
              );
            })}
          </div>
        </HoverLiftCard>
      )}

      <ModalShell
        open={Boolean(mentorModal)}
        onClose={() => setMentorModal(null)}
        title={`Request Mentorship · ${mentorModal?.name ?? ""}`}
        subtitle={`${mentorModal?.role} (${mentorModal?.availability})`}
      >
        <form onSubmit={handleSendMentorship} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-navy mb-1">Discussion Topic</label>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Optimizing sensor logic or SQL anomaly rules"
              className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-navy mb-1">What guidance do you need?</label>
            <textarea
              rows={3}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Briefly describe your project context and specific question..."
              className="w-full rounded-xl border border-phoenix-200 px-3.5 py-2 text-sm text-navy"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-phoenix-gradient py-2.5 text-xs font-bold text-white"
          >
            Send Mentorship Request
          </button>
        </form>
      </ModalShell>
    </PortalShell>
  );
}
