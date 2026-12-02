"use client";

import React from "react";
import { UserCheck } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function AdminTeachersPage() {
  const { db } = usePhoenix();

  return (
    <PortalShell role="admin">
      <PageHeader
        badge="Faculty Roster"
        title="Teacher Management"
        description="View faculty mentors, departments, and assigned class sections."
      />

      <div className="grid md:grid-cols-3 gap-5">
        {db.teachers.map((t) => (
          <HoverLiftCard key={t.id} className="p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-10 w-10 rounded-xl bg-phoenix-100 text-phoenix-700 flex items-center justify-center">
                <UserCheck className="h-5 w-5" />
              </div>
              <span className="text-xs font-semibold text-navy-500">{t.institution}</span>
            </div>
            <h3 className="text-base font-bold text-navy">{t.name}</h3>
            <p className="text-xs font-semibold text-phoenix-700">{t.department}</p>
            <p className="text-xs text-navy-600">{t.bio}</p>
            <div className="flex flex-wrap gap-1.5 pt-2">
              {t.classesHandled.map((c) => (
                <span key={c} className="rounded-md bg-lavender-50 border border-phoenix-100 px-2 py-0.5 text-[11px] font-semibold text-navy-700">
                  {c}
                </span>
              ))}
            </div>
          </HoverLiftCard>
        ))}
      </div>
    </PortalShell>
  );
}
