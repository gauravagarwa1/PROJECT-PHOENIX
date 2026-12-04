"use client";

import React, { useEffect, useState } from "react";
import { Database } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";

export default function AdminSettingsPage() {
  const [backendMode, setBackendMode] = useState<string>("Checking server backend...");

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { supabaseConnected?: boolean }) => {
        setBackendMode(
          d.supabaseConnected
            ? "Supabase PostgreSQL (@supabase/supabase-js Active)"
            : "Server JSON + Browser Sync (Ready for Supabase env vars)"
        );
      })
      .catch(() => setBackendMode("LocalStorage Fallback"));
  }, []);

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
          Supabase / PostgreSQL Persistence Adapter
        </h3>
        <p className="text-xs text-navy-600 leading-relaxed">
          Active Backend: <strong>{backendMode}</strong>. Server persistence automatically uses <code className="bg-phoenix-50 px-1 rounded">@supabase/supabase-js</code> via <code className="bg-phoenix-50 px-1 rounded">src/lib/supabaseAdmin.ts</code> and <code className="bg-phoenix-50 px-1 rounded">supabase/migrations/20261204000000_phoenix_schema.sql</code> whenever <code className="bg-phoenix-50 px-1 rounded">SUPABASE_URL</code> and <code className="bg-phoenix-50 px-1 rounded">SUPABASE_SECRET_KEY</code> are set.
        </p>
      </HoverLiftCard>
    </PortalShell>
  );
}
