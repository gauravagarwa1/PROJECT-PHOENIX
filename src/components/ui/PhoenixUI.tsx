"use client";

import React, { useRef, useState } from "react";
import { ApplicationStatus, ProjectWorkflowStatus } from "@/types/phoenix";
import { AnimatedCounter, ModalShell } from "./MotionPrimitives";
import { Download, RotateCcw, Upload, Sparkles, ShieldAlert, ShieldCheck } from "lucide-react";
import { usePhoenix } from "@/context/PhoenixContext";

export function PageHeader({
  title,
  description,
  badge,
  actions,
}: {
  title: string;
  description?: string;
  badge?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-phoenix-100">
      <div>
        {badge && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-phoenix-100 px-3 py-0.5 text-xs font-semibold text-phoenix-700 mb-2">
            <Sparkles className="h-3 w-3" />
            {badge}
          </span>
        )}
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-navy font-display">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-navy-600 mt-1 max-w-2xl leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  suffix = "",
  sublabel,
  icon,
  accent = "purple",
}: {
  label: string;
  value: number;
  suffix?: string;
  sublabel?: string;
  icon: React.ReactNode;
  accent?: "purple" | "indigo" | "emerald" | "amber";
}) {
  const accentMap = {
    purple: "bg-phoenix-100 text-phoenix-700",
    indigo: "bg-indigo-100 text-indigo-700",
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
  };

  return (
    <div className="rounded-2xl border border-phoenix-100 bg-white p-5 shadow-card hover:shadow-card-hover transition-all">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-navy-500">{label}</p>
          <p className="text-2xl sm:text-3xl font-bold text-navy mt-1.5 font-display">
            <AnimatedCounter value={value} suffix={suffix} />
          </p>
          {sublabel && <p className="text-xs text-navy-600 mt-1">{sublabel}</p>}
        </div>
        <div className={`p-2.5 rounded-xl ${accentMap[accent]}`}>{icon}</div>
      </div>
    </div>
  );
}

export function ProjectStatusBadge({ status }: { status: ProjectWorkflowStatus }) {
  const styles: Record<ProjectWorkflowStatus, { label: string; cls: string }> = {
    not_started: { label: "Not Started", cls: "bg-slate-100 text-slate-700 border-slate-200" },
    in_progress: { label: "In Progress", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
    draft: { label: "Saved Draft", cls: "bg-amber-50 text-amber-700 border-amber-200" },
    submitted: { label: "Submitted", cls: "bg-purple-50 text-purple-700 border-purple-200" },
    ai_evaluated: { label: "AI Evaluated (Provisional)", cls: "bg-violet-100 text-violet-800 border-violet-300" },
    returned: { label: "Returned for Revision", cls: "bg-rose-50 text-rose-700 border-rose-200" },
    approved: { label: "Teacher Approved", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  };
  const item = styles[status];
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${item.cls}`}>
      {item.label}
    </span>
  );
}

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  const map: Record<ApplicationStatus, { label: string; cls: string }> = {
    applied: { label: "Applied", cls: "bg-slate-100 text-slate-700" },
    under_review: { label: "Under Review", cls: "bg-indigo-100 text-indigo-700" },
    shortlisted: { label: "Shortlisted", cls: "bg-purple-100 text-purple-800" },
    interview_scheduled: { label: "Interview Scheduled", cls: "bg-amber-100 text-amber-800" },
    offer_extended: { label: "Offer Extended", cls: "bg-emerald-100 text-emerald-800" },
    declined: { label: "Declined", cls: "bg-rose-100 text-rose-700" },
    "Consent Withdrawn": { label: "Consent Withdrawn", cls: "bg-slate-200 text-slate-700" },
  };
  const info = map[status] ?? { label: status, cls: "bg-slate-100 text-slate-700" };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${info.cls}`}>
      {info.label}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-phoenix-200 bg-lavender-50/70 p-10 text-center flex flex-col items-center">
      <div className="h-12 w-12 rounded-2xl bg-phoenix-100 text-phoenix-700 flex items-center justify-center mb-3">
        {icon}
      </div>
      <h3 className="text-base font-bold text-navy">{title}</h3>
      <p className="text-sm text-navy-600 mt-1 max-w-md">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  danger = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
}) {
  return (
    <ModalShell open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-sm text-navy-600 leading-relaxed">{description}</p>
      <div className="mt-6 flex justify-end gap-2.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-phoenix-200 px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-phoenix-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            onConfirm();
            onClose();
          }}
          className={`rounded-xl px-4 py-2 text-sm font-semibold text-white ${
            danger
              ? "bg-rose-600 hover:bg-rose-700"
              : "bg-phoenix-600 hover:bg-phoenix-700"
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}

export function DataManagementPanel() {
  const {
    exportJsonData,
    importJsonData,
    resetDemoData,
    persistenceBackend,
    session,
  } = usePhoenix();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const isSupabaseLive = persistenceBackend === "supabase-postgres";
  const canRestoreOrReset = session?.role === "admin" || !isSupabaseLive;

  const handleDownload = () => {
    const json = exportJsonData();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `project-phoenix-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        importJsonData(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <div className="rounded-2xl border border-phoenix-200 bg-white p-6 shadow-card space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-navy">
            {isSupabaseLive ? "Data Export & Backup Controls" : "Local Storage & Backup Controls"}
          </h3>
          <p className="text-xs text-navy-600 mt-1 leading-relaxed">
            {isSupabaseLive
              ? "Your profile, project submissions, teacher evaluations, verified skills, and consent logs are persisted live in Supabase PostgreSQL. Export a portable JSON snapshot anytime."
              : "Running in local fallback mode without a live database connection. Export a JSON snapshot to back up your workspace data."}
          </p>
        </div>
        {isSupabaseLive ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" />
            Supabase Live
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-800 shrink-0">
            <ShieldAlert className="h-3.5 w-3.5" />
            Local Mode
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-2 rounded-xl border border-phoenix-200 bg-phoenix-50 px-4 py-2 text-sm font-semibold text-phoenix-800 hover:bg-phoenix-100 transition"
        >
          <Download className="h-4 w-4" />
          Export JSON Snapshot
        </button>

        {canRestoreOrReset && (
          <>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-lavender-50 transition"
            >
              <Upload className="h-4 w-4" />
              Import JSON Snapshot
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 transition"
            >
              <RotateCcw className="h-4 w-4" />
              Reset Demo Data
            </button>
          </>
        )}
      </div>

      {canRestoreOrReset && (
        <ConfirmDialog
          open={confirmReset}
          onClose={() => setConfirmReset(false)}
          onConfirm={resetDemoData}
          title="Reset All Demo Data?"
          description="This restores Aarav Sharma, Class 6–Graduation profiles, Smart Water Conservation System, and all seeded projects to their initial baseline state."
          confirmLabel="Reset Data"
          danger
        />
      )}
    </div>
  );
}
