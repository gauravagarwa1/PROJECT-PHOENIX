import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateOutboundEmailDispatch, validateResendApiKey } from "@/lib/emailSafety";
import { issueEmailVerification, sendEmailVerificationEmail } from "@/lib/emailVerification";
import { resolveRequestOrigin } from "@/lib/passwordReset";
import { checkAndRecordDistributedRateLimit, extractClientIp, RateLimitUnavailableError } from "@/lib/rateLimit";
import { DatabaseConfigurationError, DatabasePersistenceError, mutateServerDbWithConcurrency, RevisionConflictError } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const schema = z.object({ email: z.string().trim().email() });

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try { body = await req.json(); } catch {
      return NextResponse.json({ ok: false, error: "Malformed request body." }, { status: 400 });
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
    }
    const email = parsed.data.email.toLowerCase();
    const ip = extractClientIp(req);
    const ipKey = ip === "untrusted-proxy" ? `verify:proxy:${email}` : `verify:ip:${ip}`;
    const [ipLimit, emailLimit] = await Promise.all([
      checkAndRecordDistributedRateLimit("verification", ipKey, { maxAttempts: 5, consume: true }),
      checkAndRecordDistributedRateLimit("verification", `verify:email:${email}`, { maxAttempts: 3, consume: true }),
    ]);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      const retry = Math.max(ipLimit.retryAfterSeconds, emailLimit.retryAfterSeconds);
      return NextResponse.json({ ok: false, error: `Too many verification requests. Try again in ${Math.ceil(retry / 60)} minute(s).` }, { status: 429 });
    }

    const emailProviderConfigured = validateResendApiKey().valid;
    if (!emailProviderConfigured && process.env.NODE_ENV === "production") {
      return NextResponse.json({ ok: false, error: "Email verification delivery is temporarily unavailable." }, { status: 503 });
    }
    if (emailProviderConfigured) {
      const dispatchCheck = validateOutboundEmailDispatch(email);
      if (!dispatchCheck.allowed) {
        if (dispatchCheck.code === "RECIPIENT_NOT_ALLOWED") {
          return NextResponse.json({ ok: true, message: "If the account requires verification, a new link will be sent." });
        }
        return NextResponse.json({ ok: false, error: dispatchCheck.error }, { status: 503 });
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

    const issued = await mutateServerDbWithConcurrency((db) => {
      const account = db.accounts.find((entry) => entry.email.toLowerCase() === email);
      if (!account || account.isDemo || account.emailVerified === true) {
        return { nextDb: db, result: null, skipWrite: true };
      }
      const next = issueEmailVerification(db, account);
      return { nextDb: next.nextDb, result: { accountName: account.name, rawToken: next.rawToken } };
    }, { maxRetries: 5 });

    if (!issued.result) {
      return NextResponse.json({ ok: true, message: "If the account requires verification, a new link will be sent." });
    }

    const verificationUrl = `${origin}/verify-email?token=${issued.result.rawToken}`;
    if (emailProviderConfigured) {
      const delivery = await sendEmailVerificationEmail(email, issued.result.accountName, verificationUrl);
      if (!delivery.sent) {
        return NextResponse.json({ ok: false, error: "Unable to send the verification email right now." }, { status: 502 });
      }
    }
    return NextResponse.json({
      ok: true,
      message: "If the account requires verification, a new link will be sent.",
      ...(process.env.NODE_ENV !== "production" && !emailProviderConfigured
        ? { developmentVerificationUrl: verificationUrl }
        : {}),
    });
  } catch (error) {
    if (error instanceof RateLimitUnavailableError) {
      return NextResponse.json({ ok: false, error: "Verification protection is temporarily unavailable." }, { status: 503 });
    }
    if (error instanceof RevisionConflictError) {
      return NextResponse.json({ ok: false, error: "Could not refresh the verification link. Please retry." }, { status: 409 });
    }
    if (error instanceof DatabaseConfigurationError || error instanceof DatabasePersistenceError) {
      return NextResponse.json({ ok: false, error: "Email verification is temporarily unavailable." }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "Unable to process the verification request." }, { status: 500 });
  }
}
