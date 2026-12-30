import { NextRequest } from "next/server";
import {
  generatePasswordResetToken,
  PASSWORD_RESET_TTL_MS,
} from "./auth";
import { DemoAccount, PasswordResetRecord, PhoenixDatabase } from "@/types/phoenix";
import { isEmailRecipientAllowed } from "./emailSafety";

export function resolveRequestOrigin(req: NextRequest): string {
  if (process.env.NEXT_PUBLIC_APP_URL?.trim()) {
    return process.env.NEXT_PUBLIC_APP_URL.trim().replace(/\/+$/, "");
  }
  return req.nextUrl.origin;
}

export function issuePasswordResetForAccount(
  db: PhoenixDatabase,
  account: DemoAccount,
  deliveryMethod: PasswordResetRecord["deliveryMethod"]
): {
  nextDb: PhoenixDatabase;
  record: PasswordResetRecord;
  rawToken: string;
} {
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();
  const { rawToken, tokenHash } = generatePasswordResetToken();

  const existing = (db.passwordResets ?? []).map((entry) =>
    entry.accountId === account.id && !entry.usedAt
      ? { ...entry, usedAt: nowIso }
      : entry
  );

  const record: PasswordResetRecord = {
    id: `rst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    accountId: account.id,
    email: account.email.toLowerCase(),
    tokenHash,
    expiresAt,
    createdAt: nowIso,
    deliveryMethod,
  };

  return {
    nextDb: {
      ...db,
      passwordResets: [record, ...existing].slice(0, 100),
    },
    record,
    rawToken,
  };
}

export async function sendPasswordResetEmail(
  toEmail: string,
  recipientName: string,
  resetUrl: string
): Promise<{ sent: boolean; configured: boolean; error?: string }> {
  if (!isEmailRecipientAllowed(toEmail)) {
    return { sent: false, configured: true, error: "Email recipient is not allowed in this environment." };
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, configured: false };
  }

  const from =
    process.env.EMAIL_FROM?.trim() || "Project Phoenix <onboarding@resend.dev>";

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject: "Reset your Project Phoenix password",
        text: [
          `Hi ${recipientName},`,
          "",
          "We received a request to reset your Project Phoenix password.",
          `Use this one-time link within 15 minutes: ${resetUrl}`,
          "",
          "If you did not request this change, you can safely ignore this email.",
        ].join("\n"),
      }),
    });

    if (!res.ok) {
      return {
        sent: false,
        configured: true,
        error: `Email provider returned HTTP ${res.status}`,
      };
    }

    return { sent: true, configured: true };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      error: err instanceof Error ? err.message : "Email dispatch failed",
    };
  }
}
