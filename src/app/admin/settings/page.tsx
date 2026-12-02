"use client";

import React from "react";
import { Database } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { SupabasePersistenceAdapter } from "@/services/supabaseAdapter";

export default function AdminSettingsPage() {
  const supabaseReady = SupabasePersistenceAdapter.isConfigured();

  return (
    <PortalShell role="admin">
      <PageHeader
        badge="System Configuration"
        title="Institution Settings & Data Persistence"
        description="Manage demonstration local storage backups, reset state, and inspect modular database adapter status."
      />

      <DataManagementPanel />

      <HoverLiftCard className="p-6 space-y-2">
        <h3 className="text-sm font-bold text-navy flex items-center gap-2">
          <Database className="h-4 w-4 text-phoenix-600" />
          Optional Cloud Persistence Adapter
        </h3>
        <p className="text-xs text-navy-600 leading-relaxed">
          Status: <strong>{supabaseReady ? "Supabase Environment Detected" : "LocalStorage Competition Mode (Active)"}</strong>. The repository layer isolates storage behind a clean interface so PostgreSQL/Supabase can be enabled later without modifying any UI components.
        </p>
      </HoverLiftCard>
    </PortalShell>
  );
}
