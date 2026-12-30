import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  appendAuditLog,
  isSameTenantInstitution,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import { validateOutboundEmailDispatch, validateResendApiKey } from "@/lib/emailSafety";
import {
  issuePasswordResetForAccount,
  resolveRequestOrigin,
  sendPasswordResetEmail,
} from "@/lib/passwordReset";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const adminResetSchema = z.object({
  accountId: z.string().trim().min(1, "Account ID is required."),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  const roleErr = requireRole(actor, ["admin"]);
  if (roleErr) return roleErr;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400 }
    );
  }

  const parsed = adminResetSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid account selection." },
      { status: 400 }
    );
  }

  const targetAccount = db.accounts.find((a) => a.id === parsed.data.accountId);
  if (!targetAccount || targetAccount.isActive === false) {
    return NextResponse.json(
      { ok: false, error: "Active account not found." },
      { status: 404 }
    );
  }

  if (targetAccount.isDemo || targetAccount.email.toLowerCase().endsWith("@phoenix.demo")) {
    return NextResponse.json(
      { ok: false, error: "Fixed demo sandbox accounts cannot have their password reset." },
      { status: 403 }
    );
  }

  const actorAccount = db.accounts.find((a) => a.id === actor.accountId);
  const actorIsDemo = Boolean(
    actor.isDemo ||
      actor.email.toLowerCase().endsWith("@phoenix.demo") ||
      actorAccount?.isDemo
  );
  if (actorIsDemo) {
    return NextResponse.json(
      { ok: false, error: "Forbidden: demo sandbox administrators cannot reset customer accounts." },
      { status: 403 }
    );
  }

  if (!isSameTenantInstitution(actorAccount, targetAccount)) {
    const blockedDb = appendAuditLog(db, {
      actorUserId: actor.accountId,
      actorRole: actor.role,
      action: "ADMIN_CROSS_TENANT_RESET_BLOCKED",
      targetType: "account",
      targetId: targetAccount.id,
      metadata: {
        actorInstitution: actorAccount?.institution ?? "",
        targetInstitution: targetAccount.institution ?? "",
      },
    });
    try {
      await writeServerDb(blockedDb, {
        expectedRevision: db.revision,
        strictAudit: true,
      });
    } catch (auditErr) {
      if (auditErr instanceof RevisionConflictError) {
        return NextResponse.json(
          {
            ok: false,
            error: "Concurrent state update during security check. Please retry.",
            code: "REVISION_CONFLICT",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          error:
            auditErr instanceof Error
              ? auditErr.message
              : "Failed to persist security audit event; blocking request.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: "Forbidden: cannot initiate password resets across different institutions.",
      },
      { status: 403 }
    );
  }

  if (!validateResendApiKey().valid) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Email delivery (RESEND_API_KEY) is required to send reset links securely without exposing tokens in API responses.",
      },
      { status: 503 }
    );
  }

  const dispatchCheck = validateOutboundEmailDispatch(targetAccount.email);
  if (!dispatchCheck.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error:
          dispatchCheck.code === "RECIPIENT_NOT_ALLOWED"
            ? "Email delivery is not allowed for this recipient in the staging environment."
            : dispatchCheck.error,
      },
      { status: dispatchCheck.code === "RECIPIENT_NOT_ALLOWED" ? 403 : 503 }
    );
  }

  let origin: string;
  try {
    origin = resolveRequestOrigin(req);
  } catch (originErr) {
    return NextResponse.json(
      { ok: false, error: originErr instanceof Error ? originErr.message : "Invalid staging application origin." },
      { status: 503 }
    );
  }

  const issued = issuePasswordResetForAccount(db, targetAccount, "email");
  const resetUrl = `${origin}/reset-password?token=${issued.rawToken}`;

  const emailRes = await sendPasswordResetEmail(
    targetAccount.email,
    targetAccount.name,
    resetUrl
  );
  if (!emailRes.sent) {
    return NextResponse.json(
      {
        ok: false,
        error: emailRes.error ?? "Failed to dispatch password reset email.",
      },
      { status: 502 }
    );
  }

  const nextDb = appendAuditLog(issued.nextDb, {
    actorUserId: actor.accountId,
    actorRole: actor.role,
    action: "ADMIN_DISPATCHED_PASSWORD_RESET_EMAIL",
    targetType: "account",
    targetId: targetAccount.id,
    metadata: { targetAccountId: targetAccount.id },
  });

  try {
    await writeServerDb(nextDb, { expectedRevision: db.revision, strictAudit: true });
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Concurrent password reset conflict. Please retry.",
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
      { ok: false, error: "Unable to store password reset token." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    deliveredVia: "email",
    expiresAt: issued.record.expiresAt,
    accountEmail: targetAccount.email,
    message: `Password reset email dispatched securely to ${targetAccount.email}.`,
  });
}
