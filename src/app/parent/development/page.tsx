"use client";

import React from "react";
import { TrendingUp } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveParent } from "@/lib/studentHelpers";
import { ACADEMIC_STAGES } from "@/data/seedCatalog";

export default function ParentDevelopmentPage() {
  const { db, session } = usePhoenix();
  const parent = getActiveParent(db, session);
  const child = parent
    ? db.students.find((s) => s.id === parent.childStudentId) ?? db.students[0]
    : db.students[0];
  if (!parent || !child) {
    return (
      <PortalShell role="parent">
        <EmptyState
          icon={<TrendingUp className="h-6 w-6" />}
          title="No linked learner profile"
          description="Child development milestones will appear once your child profile is active."
        />
      </PortalShell>
    );
  }

  return (
    <PortalShell role="parent">
      <PageHeader
        badge={`Holistic Timeline · ${child.name}`}
        title="Child Development Journey"
        description="Follow how your child's practical curiosity has evolved from Class 6 foundations through current interdisciplinary projects."
      />

      <div className="grid md:grid-cols-3 gap-4">
        {ACADEMIC_STAGES.slice(0, 3).map((st) => (
          <HoverLiftCard
            key={st.id}
            className={`p-5 space-y-2 ${st.id === child.stageId ? "ring-2 ring-phoenix-500 bg-phoenix-50/40" : ""}`}
          >
            <span className="text-xs font-bold text-phoenix-700">{st.shortLabel}</span>
            <h3 className="text-base font-bold text-navy">{st.label}</h3>
            <p className="text-xs text-navy-600">{st.description}</p>
          </HoverLiftCard>
        ))}
      </div>

      <HoverLiftCard className="p-6 space-y-4">
        <h2 className="text-base font-bold text-navy">Milestone History</h2>
        <div className="relative pl-5 border-l-2 border-phoenix-200 space-y-5">
          {child.timeline.map((ev) => (
            <div key={ev.id} className="relative">
              <span className="absolute -left-[25px] top-1 h-3 w-3 rounded-full bg-phoenix-600 ring-4 ring-white" />
              <p className="text-[11px] font-bold text-phoenix-600">{ev.date}</p>
              <p className="text-sm font-bold text-navy mt-0.5">{ev.title}</p>
              <p className="text-xs text-navy-600 mt-0.5">{ev.description}</p>
            </div>
          ))}
        </div>
      </HoverLiftCard>
    </PortalShell>
  );
}
