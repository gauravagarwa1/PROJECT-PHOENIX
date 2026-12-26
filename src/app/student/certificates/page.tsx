"use client";

import React, { useState } from "react";
import { Award, CheckCircle2, Printer } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard, ModalShell } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";
import { CertificateRecord } from "@/types/phoenix";

export default function StudentCertificatesPage() {
  const { db } = usePhoenix();
  const student = getActiveStudent(db);
  const [previewCert, setPreviewCert] = useState<CertificateRecord | null>(null);

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="Student profile loading"
          description="Your verified certificates will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const myCerts = db.certificates.filter((c) => c.studentId === student.id);

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Verified Academic & Industry Credentials"
        title="My Certificates"
        description="Earned automatically when teachers approve your submissions or when you complete partner industry challenges."
      />

      {myCerts.length === 0 ? (
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="No certificates issued yet"
          description="Complete and obtain teacher approval on a project to earn your first verified Phoenix certificate."
        />
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {myCerts.map((cert) => (
            <HoverLiftCard key={cert.id} className="p-6 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-phoenix-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-phoenix-800">
                    {cert.type}
                  </span>
                  <Award className="h-5 w-5 text-phoenix-600" />
                </div>
                <h3 className="text-base font-bold text-navy">{cert.title}</h3>
                <p className="text-xs text-navy-600">Issued by {cert.issuer}</p>
                <p className="text-xs font-mono text-phoenix-700">{cert.credentialCode}</p>
                <div className="flex flex-wrap gap-1 pt-1">
                  {cert.skillsVerified.map((s) => (
                    <span key={s} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[10px] font-semibold text-navy-700">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCert(cert)}
                className="rounded-xl border border-phoenix-200 bg-phoenix-50 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
              >
                Inspect Certificate
              </button>
            </HoverLiftCard>
          ))}
        </div>
      )}

      <ModalShell
        open={Boolean(previewCert)}
        onClose={() => setPreviewCert(null)}
        title="Verified Certificate Preview"
        maxWidth="max-w-2xl"
      >
        {previewCert && (
          <div className="space-y-5">
            <div className="rounded-2xl border-4 border-double border-phoenix-300 bg-phoenix-soft p-8 text-center space-y-4">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-phoenix-700">
                Project Phoenix Verified Credential
              </p>
              <h2 className="text-2xl font-extrabold text-navy font-display">{previewCert.title}</h2>
              <p className="text-sm text-navy-600">Awarded to</p>
              <p className="text-2xl font-bold text-phoenix-800">{student.name}</p>
              <p className="text-xs text-navy-600 max-w-md mx-auto">
                Issued on {previewCert.issueDate} by {previewCert.issuer} ({previewCert.stageLabel}).
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {previewCert.skillsVerified.map((sk) => (
                  <span key={sk} className="inline-flex items-center gap-1 rounded-full bg-white border border-phoenix-200 px-3 py-1 text-xs font-semibold text-navy">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {sk}
                  </span>
                ))}
              </div>
              <p className="text-[11px] font-mono text-navy-500 pt-2">
                Credential ID: {previewCert.credentialCode}
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
              >
                <Printer className="h-4 w-4" /> Print Certificate
              </button>
            </div>
          </div>
        )}
      </ModalShell>
    </PortalShell>
  );
}
