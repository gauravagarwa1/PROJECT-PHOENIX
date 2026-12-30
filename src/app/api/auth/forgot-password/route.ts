import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { appendAuditLog } from "@/lib/authorization";
import {
  isEmailRecipientAllowed,
  validateOutboundEmailDispatch,
  validateResendApiKey,
} from "@/lib/emailSafety";
import {
  issuePasswordResetForAccount,
  resolveRequestOrigin,
  sendPasswordResetEmail,
} from "@/lib/passwordReset";
import {
  checkAndRecordDistributedRateLimit,
  extractClientIp,
  RateLimitUnavailableError,
} from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  getPersistenceMode,
  readServerDb,
  recordAuditLogDirect,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const forgotSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

export async function POST(req: NextRequest) {
  try {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Malformed JSON request body." },
        { status: 400 }
      );
    }

    const parsed = forgotSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid email address." },
        { status: 400 }
      );
    }

    const emailNorm = parsed.data.email.toLowerCase();
    const ip = extractClientIp(req);

    const ipKey =
      ip === "untrusted-proxy"
        ? `forgot:proxy:${emailNorm}`
        : `forgot:ip:${ip}`;
    const emailKey = `forgot:email:${emailNorm}`;
    const [ipLimit, emailLimit] = await Promise.all([
      checkAndRecordDistributedRateLimit("forgot_password", ipKey, {
        maxAttempts: 5,
        consume: true,
      }),
      checkAndRecordDistributedRateLimit("forgot_password", emailKey, {
        maxAttempts: 5,
        consume: true,
      }),
    ]);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      const retry = Math.max(ipLimit.retryAfterSeconds, emailLimit.retryAfterSeconds);
      return NextResponse.json(
        {
          ok: false,
          error: `Too many password reset requests. Please try again in ${Math.ceil(retry / 60)} minute(s).`,
        },
        { status: 429 }
      );
    }

    const emailProviderConfigured = validateResendApiKey().valid;
    const isProd = process.env.NODE_ENV === "production";

    if (emailProviderConfigured) {
      const preCheck = validateOutboundEmailDispatch(emailNorm);
      if (!preCheck.allowed && preCheck.code !== "RECIPIENT_NOT_ALLOWED") {
        return NextResponse.json({ ok: false, error: preCheck.error }, { status: 503 });
      }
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

    const db = await readServerDb();
    const account = db.accounts.find(
      (a) => a.email.toLowerCase() === emailNorm && a.isActive !== false
    );

    if (!account) {
      // Prevent account enumeration: return identical generic response
      return NextResponse.json({
        ok: true,
        deliveryMode: emailProviderConfigured ? "email" : "admin_assisted",
        message: emailProviderConfigured
          ? "If an account exists for that email, a password reset link has been sent."
          : "If an account exists for that email, a reset request has been logged. Ask your Institution Administrator to issue a one-time reset link from Admin Settings.",
      });
    }

    if (account.isDemo) {
      const audited = appendAuditLog(db, {
        actorUserId: account.id,
        actorRole: account.role,
        action: "AUTH_DEMO_RESET_IGNORED",
        targetType: "account",
        targetId: account.id,
      });
      const latestAudit = audited.auditLogs?.[0];
      if (getPersistenceMode() === "supabase-postgres" && latestAudit) {
        const auditRes = await recordAuditLogDirect(latestAudit);
        if (!auditRes.ok) {
          throw new DatabasePersistenceError(
            auditRes.error ?? "Failed to persist demo reset audit event."
          );
        }
      } else {
        await writeServerDb(audited, { expectedRevision: db.revision });
      }
      return NextResponse.json({
        ok: true,
        deliveryMode: "admin_assisted",
        message:
          "Shared demo sandbox credentials are fixed. Registered users can receive password reset links via email.",
      });
    }

    if (emailProviderConfigured && !isEmailRecipientAllowed(account.email)) {
      // Preserve identical non-enumerating response and avoid creating/persisting a reset token.
      return NextResponse.json({
        ok: true,
        deliveryMode: "email",
        message: "If an account exists for that email, a password reset link has been sent.",
      });
    }

    const deliveryMethod = emailProviderConfigured
      ? "email"
      : isProd
        ? "admin_assisted"
        : "dev_local";

    const issued = issuePasswordResetForAccount(db, account, deliveryMethod);
    const resetPath = `/reset-password?token=${issued.rawToken}`;
    const resetUrl = `${origin}${resetPath}`;

    let nextDb = appendAuditLog(issued.nextDb, {
      actorUserId: account.id,
      actorRole: account.role,
      action: "AUTH_PASSWORD_RESET_REQUESTED",
      targetType: "account",
      targetId: account.id,
      metadata: { deliveryMethod },
    });

    if (deliveryMethod === "admin_assisted") {
      nextDb = {
        ...nextDb,
        notifications: [
          {
            id: `not-rst-${Date.now()}`,
            recipientRole: "admin" as const,
            title: "Password Reset Request",
            message: `${account.name} (${account.email}) requested a password reset. Issue a one-time reset link in Admin Settings.`,
            category: "security" as const,
            createdAt: new Date().toISOString(),
            read: false,
            actionHref: "/admin/settings",
          },
          ...nextDb.notifications,
        ].slice(0, 100),
      };
    }

    await writeServerDb(nextDb, { expectedRevision: db.revision });

    if (emailProviderConfigured) {
      const emailRes = await sendPasswordResetEmail(account.email, account.name, resetUrl);
      if (!emailRes.sent) {
        return NextResponse.json(
          {
            ok: false,
            error: emailRes.error ?? "Failed to dispatch password reset email.",
          },
          { status: 502 }
        );
      }
      return NextResponse.json({
        ok: true,
        deliveryMode: "email",
        message: "If an account exists for that email, a password reset link has been sent.",
      });
    }

    return NextResponse.json({
      ok: true,
      deliveryMode: "admin_assisted",
      message:
        "Password reset request recorded. Automated email delivery (RESEND_API_KEY) is not configured yet; ask your Institution Administrator to enable email dispatch.",
    });
  } catch (err) {
    if (err instanceof RateLimitUnavailableError) {
      return NextResponse.json({ ok: false, error: "Password reset protection is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Concurrent password reset conflict. Please try again.",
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
      { ok: false, error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
