"use client";

import React from "react";
import { Layers } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { ACADEMIC_STAGES, STREAM_EXPLORATION_GUIDES } from "@/data/seedCatalog";

export default function AdminStructurePage() {
  return (
    <PortalShell role="admin">
      <PageHeader
        badge="Classes, Sections & Streams"
        title="Academic Structure (Class 6 → Graduation)"
        description="Unified multi-stage architecture connecting middle school exploration, high school streams, and undergraduate specializations."
      />

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {ACADEMIC_STAGES.map((st) => (
          <HoverLiftCard key={st.id} className="p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-phoenix-700">Stage {st.stageNumber}</span>
              <Layers className="h-4 w-4 text-phoenix-600" />
            </div>
            <h3 className="text-base font-bold text-navy">{st.label}</h3>
            <p className="text-xs text-navy-600">{st.description}</p>
            <div className="flex flex-wrap gap-1 pt-1">
              {st.keyFocus.map((f) => (
                <span key={f} className="rounded-md bg-lavender-50 px-2 py-0.5 text-[10px] font-semibold text-navy-700">
                  {f}
                </span>
              ))}
            </div>
          </HoverLiftCard>
        ))}
      </div>

      <HoverLiftCard className="p-6 space-y-4">
        <h2 className="text-base font-bold text-navy">Class 11–12 Stream Catalog</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {STREAM_EXPLORATION_GUIDES.map((g) => (
            <div key={g.stream} className="rounded-xl bg-lavender-50 border border-phoenix-100 p-4 space-y-1.5">
              <p className="text-sm font-bold text-navy">{g.stream}</p>
              <p className="text-[11px] text-phoenix-700 font-semibold">{g.headline}</p>
              <p className="text-[11px] text-navy-600">{g.coreSubjects.join(", ")}</p>
            </div>
          ))}
        </div>
      </HoverLiftCard>
    </PortalShell>
  );
}
