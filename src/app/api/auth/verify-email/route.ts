import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hashEmailVerificationToken } from "@/lib/emailVerification";
import { appendAuditLog } from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  mutateServerDbWithConcurrency,
  RevisionConflictError,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  token: z.string().trim().min(32).max(256),
});

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ ok: false, error: "Malformed request body." }, { status: 400 });
    }
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Invalid or expired verification link." }, { status: 400 });
    }

    const tokenHash = hashEmailVerificationToken(parsed.data.token);
    const now = new Date();
    const nowIso = now.toISOString();

    const result = await mutateServerDbWithConcurrency((db) => {
      const record = (db.emailVerifications ?? []).find(
        (entry) =>
          entry.tokenHash === tokenHash &&
          !entry.usedAt &&
          new Date(entry.expiresAt).getTime() > now.getTime()
      );
      if (!record) {
        return { nextDb: db, result: { ok: false as const }, skipWrite: true };
      }
      const account = db.accounts.find(
        (entry) => entry.id === record.accountId && entry.email.toLowerCase() === record.email
      );
      if (!account) {
        return { nextDb: db, result: { ok: false as const }, skipWrite: true };
      }
      const accounts = db.accounts.map((entry) =>
        entry.id === account.id
          ? { ...entry, emailVerified: true, isActive: true }
          : entry
      );
      const emailVerifications = (db.emailVerifications ?? []).map((entry) =>
        entry.id === record.id ? { ...entry, usedAt: nowIso } : entry
      );
      const nextDb = appendAuditLog(
        { ...db, accounts, emailVerifications },
        {
          actorUserId: account.id,
          actorRole: account.role,
          action: "AUTH_EMAIL_VERIFIED",
          targetType: "account",
          targetId: account.id,
        }
      );
      return { nextDb, result: { ok: true as const } };
    }, { maxRetries: 5, strictAudit: true });

    if (!result.result.ok) {
      return NextResponse.json(
        { ok: false, error: "This verification link is invalid, expired, or has already been used. Request a new link." },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      message: "Your email address has been verified. You can now sign in.",
    });
  } catch (error) {
    if (error instanceof RevisionConflictError) {
      return NextResponse.json({ ok: false, error: "Verification is busy. Please try again." }, { status: 409 });
    }
    if (error instanceof DatabaseConfigurationError || error instanceof DatabasePersistenceError) {
      return NextResponse.json({ ok: false, error: "Email verification is temporarily unavailable." }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "Unable to verify this email address." }, { status: 500 });
  }
}
