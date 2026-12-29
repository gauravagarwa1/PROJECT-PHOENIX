import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  hashPassword,
  hashPasswordResetToken,
  validatePasswordStrength,
} from "@/lib/auth";
import { appendAuditLog } from "@/lib/authorization";
import {
  checkAndRecordDistributedRateLimit,
  clearDistributedRateLimitBuckets,
  clearFailedLogins,
  clearLoginRateKeys,
  extractClientIp,
  recordFailedLogin,
  RateLimitUnavailableError,
} from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  readServerDb,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const resetSchema = z.object({
  token: z.string().trim().min(32, "Invalid or missing reset token."),
  password: z.string().min(8, "Password must be at least 8 characters."),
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

    const parsed = resetSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid reset payload." },
        { status: 400 }
      );
    }

    const ip = extractClientIp(req);
    const rateKey =
      ip === "untrusted-proxy"
        ? `reset:token:${parsed.data.token.slice(0, 12)}`
        : `reset:ip:${ip}`;
    const limit = await checkAndRecordDistributedRateLimit("reset_password", rateKey, {
      maxAttempts: 5,
      consume: false,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `Too many reset attempts. Please try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s).`,
        },
        { status: 429 }
      );
    }

    const strength = validatePasswordStrength(parsed.data.password);
    if (!strength.valid) {
      return NextResponse.json({ ok: false, error: strength.message }, { status: 400 });
    }

    const tokenHash = hashPasswordResetToken(parsed.data.token);
    const db = await readServerDb();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const record = (db.passwordResets ?? []).find(
      (r) =>
        r.tokenHash === tokenHash &&
        !r.usedAt &&
        new Date(r.expiresAt).getTime() > nowMs
    );

    if (!record) {
      recordFailedLogin(rateKey);
      await checkAndRecordDistributedRateLimit("reset_password", rateKey, {
        maxAttempts: 5,
        consume: true,
      });
      return NextResponse.json(
        {
          ok: false,
          error: "This reset link is invalid or has expired. Please request a new password reset.",
        },
        { status: 400 }
      );
    }

    const account = db.accounts.find(
      (a) => a.id === record.accountId && a.isActive !== false && !a.isDemo
    );
    if (!account) {
      recordFailedLogin(rateKey);
      await checkAndRecordDistributedRateLimit("reset_password", rateKey, {
        maxAttempts: 5,
        consume: true,
      });
      return NextResponse.json(
        { ok: false, error: "Account is unavailable for password reset." },
        { status: 400 }
      );
    }

    const nextHash = hashPassword(parsed.data.password);
    const nextAccounts = db.accounts.map((a) => {
      if (a.id !== account.id) return a;
      const { password: _legacy, ...rest } = a;
      void _legacy;
      return {
        ...rest,
        passwordHash: nextHash,
        sessionGeneration: (a.sessionGeneration ?? 0) + 1,
        passwordUpdatedAt: nowIso,
      };
    });

    const nextResets = (db.passwordResets ?? []).map((r) =>
      r.accountId === account.id && !r.usedAt ? { ...r, usedAt: nowIso } : r
    );

    let nextDb = appendAuditLog(
      {
        ...db,
        accounts: nextAccounts,
        passwordResets: nextResets,
      },
      {
        actorUserId: account.id,
        actorRole: account.role,
        action: "AUTH_PASSWORD_RESET_COMPLETED",
        targetType: "account",
        targetId: account.email.toLowerCase(),
      }
    );

    nextDb = {
      ...nextDb,
      notifications: [
        {
          id: `not-rst-ok-${nowMs}`,
          recipientRole: account.role,
          recipientProfileId: account.linkedProfileId,
          title: "Password Updated",
          message: "Your Project Phoenix password was successfully reset.",
          category: "security" as const,
          createdAt: nowIso,
          read: false,
        },
        ...nextDb.notifications,
      ].slice(0, 100),
    };

    await writeServerDb(nextDb, { expectedRevision: db.revision, strictAudit: true });
    clearFailedLogins(rateKey);
    clearLoginRateKeys(ip, account.email);
    await Promise.all([
      clearDistributedRateLimitBuckets("reset_password", [rateKey]),
      clearDistributedRateLimitBuckets("login", [
        `${ip}:${account.email.toLowerCase()}`,
        `acct:${account.email.toLowerCase()}`,
      ]),
    ]);

    return NextResponse.json({
      ok: true,
      message: "Your password has been updated. You can now sign in with your new password.",
    });
  } catch (err) {
    if (err instanceof RateLimitUnavailableError) {
      return NextResponse.json({ ok: false, error: "Password reset protection is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }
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
      { ok: false, error: "Unable to complete password reset." },
      { status: 500 }
    );
  }
}
