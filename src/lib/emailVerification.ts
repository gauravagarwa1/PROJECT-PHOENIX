import crypto from "crypto";
import { DemoAccount, PhoenixDatabase } from "@/types/phoenix";
import {
  redactEmailLogSecrets,
  validateOutboundEmailDispatch,
} from "./emailSafety";

export const EMAIL_VERIFICATION_TTL_MS = 30 * 60 * 1000;

export function hashEmailVerificationToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function generateEmailVerificationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("hex");
  return { rawToken, tokenHash: hashEmailVerificationToken(rawToken) };
}

export function issueEmailVerification(
  db: PhoenixDatabase,
  account: DemoAccount
): { nextDb: PhoenixDatabase; rawToken: string } {
  const now = new Date();
  const { rawToken, tokenHash } = generateEmailVerificationToken();
  const record = {
    id: `emv-${now.getTime()}-${crypto.randomBytes(4).toString("hex")}`,
    accountId: account.id,
    email: account.email.toLowerCase(),
    tokenHash,
    expiresAt: new Date(now.getTime() + EMAIL_VERIFICATION_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
  };
  const existing = (db.emailVerifications ?? []).map((entry) =>
    entry.accountId === account.id && !entry.usedAt
      ? { ...entry, usedAt: now.toISOString() }
      : entry
  );
  return {
    nextDb: { ...db, emailVerifications: [record, ...existing].slice(0, 500) },
    rawToken,
  };
}

export async function sendEmailVerificationEmail(
  toEmail: string,
  recipientName: string,
  verificationUrl: string
): Promise<{ sent: boolean; configured: boolean; error?: string }> {
  const check = validateOutboundEmailDispatch(toEmail, verificationUrl);
  if (!check.allowed) {
    return {
      sent: false,
      configured: check.configured,
      ...(check.configured ? { error: check.error } : {}),
    };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${check.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: check.from,
        to: [check.recipient],
        subject: "Verify your Project Phoenix email address",
        text: [
          `Hi ${recipientName},`,
          "",
          "Thanks for creating a Project Phoenix account.",
          `Verify your email address within 30 minutes: ${verificationUrl}`,
          "",
          "If you did not create this account, you can ignore this email.",
        ].join("\n"),
      }),
    });
    if (!response.ok) {
      return {
        sent: false,
        configured: true,
        error: `Email provider returned HTTP ${response.status}`,
      };
    }
    return { sent: true, configured: true };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "Email dispatch failed";
    return {
      sent: false,
      configured: true,
      error: redactEmailLogSecrets(rawMsg, check.apiKey),
    };
  }
}
