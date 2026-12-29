import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  appendAuditLog,
  isSameTenantInstitution,
  isSeedDemoProfileId,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import { issueGuardianInviteForStudent } from "@/lib/guardianInvite";
import {
  checkAndRecordDistributedRateLimit,
  extractClientIp,
  RateLimitUnavailableError,
} from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const inviteSchema = z.object({
  studentId: z.string().trim().min(1).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  const roleErr = requireRole(actor, ["student", "admin"]);
  if (roleErr) return roleErr;

  const ip = extractClientIp(req);
  let rateLimit;
  try {
    rateLimit = await checkAndRecordDistributedRateLimit(
      "guardian_invite",
      `actor:${actor.accountId}:ip:${ip}`,
      { maxAttempts: 10, consume: true }
    );
  } catch (err) {
    if (err instanceof RateLimitUnavailableError) {
      return NextResponse.json(
        { ok: false, error: "Guardian invitation protection is temporarily unavailable. Please try again shortly." },
        { status: 503 }
      );
    }
    throw err;
  }
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Too many guardian invitations issued. Please try again in ${Math.ceil(rateLimit.retryAfterSeconds / 60)} minute(s).`,
      },
      { status: 429 }
    );
  }

  let raw: unknown = {};
  try {
    const text = await req.text();
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400 }
    );
  }

  const parsed = inviteSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400 }
    );
  }

  const targetStudentId =
    actor.role === "student"
      ? actor.linkedProfileId
      : parsed.data.studentId?.trim() || "";

  if (
    actor.role === "student" &&
    parsed.data.studentId &&
    parsed.data.studentId !== actor.linkedProfileId
  ) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: students can only issue guardian invites for their own account." },
      { status: 403 }
    );
  }

  const student = db.students.find((s) => s.id === targetStudentId);
  if (!student) {
    return NextResponse.json(
      { ok: false, error: "Student profile not found." },
      { status: 404 }
    );
  }

  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const actorIsDemo = Boolean(
    actor.isDemo ||
      actor.email.toLowerCase().endsWith("@phoenix.demo") ||
      actorAccount?.isDemo
  );
  const studentIsDemo = Boolean(
    student.isDemo ||
      isSeedDemoProfileId(student.id) ||
      db.accounts.some(
        (a) =>
          a.linkedProfileId === student.id &&
          (a.isDemo || a.email.toLowerCase().endsWith("@phoenix.demo"))
      )
  );
  if (actorIsDemo !== studentIsDemo) {
    return NextResponse.json(
      {
        ok: false,
        error: "Forbidden: demo and customer accounts cannot cross tenant invitation boundaries.",
      },
      { status: 403 }
    );
  }

  if (actor.role === "admin") {
    if (
      !actorIsDemo &&
      !isSameTenantInstitution(actorAccount, student)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: "Forbidden: administrators can only invite guardians within their own institution.",
        },
        { status: 403 }
      );
    }
  }

  const issued = issueGuardianInviteForStudent(db, student, {
    accountId: actor.accountId,
    role: actor.role,
  });

  const audited = appendAuditLog(issued.nextDb, {
    actorUserId: actor.accountId,
    actorRole: actor.role,
    action: "GUARDIAN_INVITE_ISSUED",
    targetType: "student",
    targetId: student.id,
    metadata: { studentId: student.id },
  });

  try {
    await writeServerDb(audited, { expectedRevision: db.revision, strictAudit: true });
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Concurrent guardian invite conflict. Please try again.",
          code: "REVISION_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Unable to persist guardian invite." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    inviteCode: issued.rawCode,
    expiresAt: issued.record.expiresAt,
    studentId: student.id,
    studentEmail: student.email,
    studentName: student.name,
  });
}
