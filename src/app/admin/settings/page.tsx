"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, Database, KeyRound, ShieldAlert } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { DataManagementPanel, PageHeader } from "@/components/ui/PhoenixUI";
import { HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

export default function AdminSettingsPage() {
  const { db, addToast, refreshFromServer } = usePhoenix();
  const [healthInfo, setHealthInfo] = useState<{
    persistenceBackend: string;
    supabaseConnected: boolean;
    aiEngineMode: string;
    aiProvider: string;
  } | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [issuingReset, setIssuingReset] = useState(false);
  const [issuedResetUrl, setIssuedResetUrl] = useState<string | null>(null);
  const [copiedReset, setCopiedReset] = useState(false);

  const nonDemoAccounts = db.accounts.filter((a) => !a.isDemo && a.isActive !== false);
  const openResetRequests = (db.passwordResets ?? []).filter(
    (r) => !r.usedAt && new Date(r.expiresAt).getTime() > Date.now()
  );

  const handleIssueResetLink = async (accountId: string) => {
    if (!accountId) return;
    setIssuingReset(true);
    setIssuedResetUrl(null);
    setCopiedReset(false);
    try {
      const res = await fetch("/api/auth/admin-reset-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        resetPath?: string;
        accountEmail?: string;
      };
      if (!res.ok || !data.ok || !data.resetPath) {
        addToast({
          title: "Could not issue reset link",
          description: data.error ?? "Request failed.",
          variant: "error",
        });
        return;
      }
      const fullUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${data.resetPath}`
          : data.resetPath;
      setIssuedResetUrl(fullUrl);
      await refreshFromServer();
      addToast({
        title: "One-time reset link generated",
        description: `Valid for 15 minutes for ${data.accountEmail ?? "selected account"}.`,
        variant: "success",
      });
    } catch {
      addToast({
        title: "Network error",
        description: "Unable to generate reset link.",
        variant: "error",
      });
    } finally {
      setIssuingReset(false);
    }
  };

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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-navy flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-phoenix-600" />
              Password Reset Assistance (Registered Accounts)
            </h3>
            <p className="text-xs text-navy-500 mt-0.5">
              Issue a single-use 15-minute reset link when automated email delivery is not configured.
            </p>
          </div>
          {openResetRequests.length > 0 && (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-800">
              {openResetRequests.length} pending request(s)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select registered account for password reset"
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            className="flex-1 min-w-[240px] rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
          >
            <option value="">Select a registered user account...</option>
            {nonDemoAccounts.map((acc) => {
              const hasPending = openResetRequests.some((r) => r.accountId === acc.id);
              return (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.email}) · {acc.role}
                  {hasPending ? " — Pending Reset Request" : ""}
                </option>
              );
            })}
          </select>
          <button
            type="button"
            disabled={!selectedAccountId || issuingReset}
            onClick={() => handleIssueResetLink(selectedAccountId)}
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {issuingReset ? "Generating..." : "Generate 15-Min Reset Link"}
          </button>
        </div>

        {issuedResetUrl && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-2 text-xs">
            <p className="font-bold text-emerald-900">
              One-Time Reset Link (share securely with the account owner; expires in 15 minutes):
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-[220px] break-all rounded-lg bg-white px-2.5 py-1.5 text-[11px] text-navy border border-emerald-200">
                {issuedResetUrl}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(issuedResetUrl);
                  setCopiedReset(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800"
              >
                {copiedReset ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedReset ? "Copied" : "Copy Link"}
              </button>
            </div>
          </div>
        )}
      </HoverLiftCard>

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
