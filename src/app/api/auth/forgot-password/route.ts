import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { appendAuditLog } from "@/lib/authorization";
import {
  issuePasswordResetForAccount,
  resolveRequestOrigin,
  sendPasswordResetEmail,
} from "@/lib/passwordReset";
import { checkLoginRateLimit, recordFailedLogin } from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  readServerDb,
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
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";

    const ipKey = `forgot:ip:${ip}`;
    const emailKey = `forgot:email:${emailNorm}`;
    const ipLimit = checkLoginRateLimit(ipKey);
    const emailLimit = checkLoginRateLimit(emailKey);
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

    recordFailedLogin(ipKey);
    recordFailedLogin(emailKey);

    const db = await readServerDb();
    const account = db.accounts.find(
      (a) => a.email.toLowerCase() === emailNorm && a.isActive !== false
    );

    const emailProviderConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    const isProd = process.env.NODE_ENV === "production";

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
      await writeServerDb(audited);
      return NextResponse.json({
        ok: true,
        deliveryMode: "admin_assisted",
        message:
          "Shared demo sandbox credentials are fixed. Registered users can receive password reset links via email or Institution Administrator.",
      });
    }

    const deliveryMethod = emailProviderConfigured
      ? "email"
      : isProd
        ? "admin_assisted"
        : "dev_local";

    const issued = issuePasswordResetForAccount(db, account, deliveryMethod);
    const origin = resolveRequestOrigin(req);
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

    await writeServerDb(nextDb);

    if (emailProviderConfigured) {
      const emailRes = await sendPasswordResetEmail(
        account.email,
        account.name,
        resetUrl
      );
      if (!emailRes.sent && !isProd) {
        return NextResponse.json({
          ok: true,
          deliveryMode: "dev_local",
          devResetPath: resetPath,
          message: "Email dispatch failed in local mode; use the local reset link below.",
        });
      }
      return NextResponse.json({
        ok: true,
        deliveryMode: "email",
        message: "If an account exists for that email, a password reset link has been sent.",
      });
    }

    if (!isProd) {
      return NextResponse.json({
        ok: true,
        deliveryMode: "dev_local",
        devResetPath: resetPath,
        message: "Local development reset link generated (valid for 15 minutes).",
      });
    }

    return NextResponse.json({
      ok: true,
      deliveryMode: "admin_assisted",
      message:
        "Password reset request recorded. Ask your Institution Administrator to generate your 15-minute reset link in Admin Settings (automated email delivery is not configured yet).",
    });
  } catch (err) {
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
