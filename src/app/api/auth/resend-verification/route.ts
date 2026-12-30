import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { issueEmailVerification, sendEmailVerificationEmail } from "@/lib/emailVerification";
import { isEmailRecipientAllowed } from "@/lib/emailSafety";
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

    if (process.env.RESEND_API_KEY?.trim() && !isEmailRecipientAllowed(email)) {
      return NextResponse.json({ ok: true, message: "If the account requires verification, a new link will be sent." });
    }

    if (!process.env.RESEND_API_KEY?.trim() && process.env.NODE_ENV === "production") {
      return NextResponse.json({ ok: false, error: "Email verification delivery is temporarily unavailable." }, { status: 503 });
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

    const origin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin).replace(/\/+$/, "");
    const verificationUrl = `${origin}/verify-email?token=${issued.result.rawToken}`;
    if (process.env.RESEND_API_KEY?.trim()) {
      const delivery = await sendEmailVerificationEmail(email, issued.result.accountName, verificationUrl);
      if (!delivery.sent) {
        return NextResponse.json({ ok: false, error: "Unable to send the verification email right now." }, { status: 502 });
      }
    }
    return NextResponse.json({
      ok: true,
      message: "If the account requires verification, a new link will be sent.",
      ...(process.env.NODE_ENV !== "production" && !process.env.RESEND_API_KEY?.trim()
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
