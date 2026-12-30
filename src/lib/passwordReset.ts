import { NextRequest } from "next/server";
import {
  generatePasswordResetToken,
  PASSWORD_RESET_TTL_MS,
} from "./auth";
import { DemoAccount, PasswordResetRecord, PhoenixDatabase } from "@/types/phoenix";
import {
  isProductionOriginConflict,
  isRestrictedEmailEnvironment,
  redactEmailLogSecrets,
  validateOutboundEmailDispatch,
} from "./emailSafety";

export function resolveRequestOrigin(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    if (isRestrictedEmailEnvironment() && isProductionOriginConflict(configured)) {
      throw new Error(
        "Staging isolation violation: NEXT_PUBLIC_APP_URL cannot point to the production domain."
      );
    }
    return configured.replace(/\/+$/, "");
  }
  const reqOrigin = req.nextUrl.origin;
  if (isRestrictedEmailEnvironment() && isProductionOriginConflict(reqOrigin)) {
    throw new Error(
      "Staging isolation violation: request origin cannot target the production domain in staging/Preview."
    );
  }
  return reqOrigin;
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
  const check = validateOutboundEmailDispatch(toEmail, resetUrl);
  if (!check.allowed) {
    return {
      sent: false,
      configured: check.configured,
      ...(check.configured ? { error: check.error } : {}),
    };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${check.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: check.from,
        to: [check.recipient],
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
    const rawMsg = err instanceof Error ? err.message : "Email dispatch failed";
    return {
      sent: false,
      configured: true,
      error: redactEmailLogSecrets(rawMsg, check.apiKey),
    };
  }
}
