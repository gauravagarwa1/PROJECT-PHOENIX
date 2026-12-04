"use client";

import React, { useEffect, useState } from "react";
import { Database, ShieldAlert } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function AdminSettingsPage() {
  const { db } = usePhoenix();
  const [healthInfo, setHealthInfo] = useState<{
    persistenceBackend: string;
    supabaseConnected: boolean;
    aiEngineMode: string;
    aiProvider: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setHealthInfo(d))
      .catch(() => setHealthInfo(null));
  }, []);

  const logs = db.auditLogs ?? [];

  return (
    <PortalShell role="admin">
      <PageHeader
        badge="System Configuration & Security Audit"
        title="Institution Settings, Persistence & Audit Logs"
        description="Inspect database persistence mode, AI provider status, data export controls, and immutable security audit events."
      />

      {healthInfo?.persistenceBackend === "unconfigured" && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-xs text-rose-900">
          <ShieldAlert className="h-5 w-5 text-rose-700 shrink-0 mt-0.5" />
          <div>
            <strong>Production Persistence Warning:</strong> Supabase secret credentials are not configured in this environment. Set{" "}
            <code className="bg-white px-1 rounded">SUPABASE_URL</code> and{" "}
            <code className="bg-white px-1 rounded">SUPABASE_SECRET_KEY</code> (or{" "}
            <code className="bg-white px-1 rounded">SUPABASE_SERVICE_ROLE_KEY</code>) to enable persistent PostgreSQL storage.
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <HoverLiftCard className="p-6 space-y-2">
          <h3 className="text-sm font-bold text-navy flex items-center gap-2">
            <Database className="h-4 w-4 text-phoenix-600" />
            Database Persistence Backend
          </h3>
          <p className="text-xs text-navy-600 leading-relaxed">
            Active Backend:{" "}
            <strong>
              {healthInfo?.supabaseConnected
                ? "Supabase PostgreSQL (Live)"
                : healthInfo?.persistenceBackend ?? "Checking..."}
            </strong>
          </p>
          <p className="text-xs text-navy-500">
            Relational schema: <code className="bg-phoenix-50 px-1 rounded">supabase/migrations/20261204010000_phoenix_relational_schema.sql</code>
          </p>
        </HoverLiftCard>

        <HoverLiftCard className="p-6 space-y-2">
          <h3 className="text-sm font-bold text-navy">AI Evaluation Provider Status</h3>
          <p className="text-xs text-navy-600 leading-relaxed">
            Mode:{" "}
            <strong>
              {healthInfo?.aiEngineMode === "live_ai"
                ? `Live AI (${healthInfo.aiProvider})`
                : "Deterministic Rubric Fallback (No AI API key configured)"}
            </strong>
          </p>
          <p className="text-xs text-navy-500">
            All AI scores remain provisional until approved by a human teacher.
          </p>
        </HoverLiftCard>
      </div>

      <DataManagementPanel />

      <HoverLiftCard className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-navy">Security & Privacy Audit Logs ({logs.length})</h3>
          <span className="text-xs text-navy-500">Most recent server-recorded events</span>
        </div>
        {logs.length === 0 ? (
          <p className="text-xs text-navy-500">No audit events recorded yet in this session.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-lavender-50 border-b border-phoenix-100 text-navy-600 uppercase">
                <tr>
                  <th className="px-3 py-2">Timestamp</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-phoenix-100">
                {logs.slice(0, 25).map((log) => (
                  <tr key={log.id} className="hover:bg-lavender-50/40">
                    <td className="px-3 py-2 font-mono text-[11px] text-navy-500">
                      {log.createdAt.slice(0, 19).replace("T", " ")}
                    </td>
                    <td className="px-3 py-2 font-bold text-phoenix-800">{log.action}</td>
                    <td className="px-3 py-2 capitalize">{log.actorRole}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{log.actorUserId}</td>
                    <td className="px-3 py-2 text-navy-600">{log.targetId ?? log.targetType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HoverLiftCard>
    </PortalShell>
  );
}
