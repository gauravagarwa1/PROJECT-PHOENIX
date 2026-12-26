import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSafeHttpUrl } from "@/lib/auth";
import {
  appendAuditLog,
  canAccessStudentRecord,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  mutateServerDbWithConcurrency,
} from "@/lib/serverDb";
import { runAIEvaluationServer } from "@/services/aiEvaluationService";
import { StudentProjectProgress } from "@/types/phoenix";

export const dynamic = "force-dynamic";

const evaluateSchema = z.object({
  projectId: z.string().min(1),
  progress: z.object({
    id: z.string().min(1),
    studentId: z.string().min(1),
    projectId: z.string().min(1),
    status: z.string(),
    bookmarked: z.boolean().default(false),
    deadline: z.string().default("2026-12-31"),
    updatedAt: z.string().default(() => new Date().toISOString()),
    completedMilestones: z.array(z.string()).default([]),
    submission: z
      .object({
        id: z.string(),
        title: z.string().min(1),
        summary: z.string().min(1),
        approach: z.string().min(1),
        deliverableUrl: z.string().default(""),
        artifactNotes: z.string().default(""),
        reflection: z.string().default(""),
        submittedAt: z.string().default(() => new Date().toISOString()),
        version: z.number().default(1),
      })
      .optional(),
  }),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  const roleErr = requireRole(actor, ["student", "teacher", "admin"]);
  if (roleErr) return roleErr;

  try {
    const raw = await req.json();
    const parsed = evaluateSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Malformed submission payload" },
        { status: 400 }
      );
    }

    const { projectId, progress } = parsed.data;
    const rawDeliverableUrl = progress.submission?.deliverableUrl?.trim() ?? "";
    if (rawDeliverableUrl && !isSafeHttpUrl(rawDeliverableUrl)) {
      return NextResponse.json(
        { ok: false, error: "Deliverable URL must use http:// or https://." },
        { status: 400 }
      );
    }
    const student = db.students.find((s) => s.id === progress.studentId);
    if (!student || !canAccessStudentRecord(actor, student, db)) {
      return NextResponse.json(
        { ok: false, error: "Forbidden: cannot evaluate submission for another student." },
        { status: 403 }
      );
    }

    const project = db.projects.find((p) => p.id === projectId);
    if (!project) {
      return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
    }

    const report = await runAIEvaluationServer(
      project,
      progress as StudentProjectProgress,
      db.projects
    );

    await mutateServerDbWithConcurrency((freshDb) => ({
      nextDb: appendAuditLog(freshDb, {
        actorUserId: actor.accountId,
        actorRole: actor.role,
        action: "AI_EVALUATION_GENERATED",
        targetType: "submission",
        targetId: report.submissionId,
        metadata: {
          engineMode: report.engineMode,
          provider: report.provider ?? "deterministic-fallback",
          version: report.evaluationVersion ?? 1,
        },
      }),
      result: true,
    }));

    return NextResponse.json({ ok: true, report });
  } catch (err) {
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Failed to evaluate submission" },
      { status: 400 }
    );
  }
}
