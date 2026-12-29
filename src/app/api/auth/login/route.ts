import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthConfigurationError,
  isDemoAuthEnabled,
  isDemoRoleSwitchingAllowed,
  isDemoShowcaseServerEnabled,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyPassword,
} from "@/lib/auth";
import {
  appendAuditLog,
  requireAuthenticatedActor,
  scopeDatabaseForActor,
} from "@/lib/authorization";
import {
  checkAndRecordDistributedRateLimit,
  checkDistributedLoginRateLimit,
  clearDistributedRateLimitBuckets,
  clearLoginRateKeys,
  extractClientIp,
  recordFailedLogin,
  RateLimitUnavailableError,
} from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  getPersistenceMode,
  mutateServerDbWithConcurrency,
  readServerDb,
  recordAuditLogDirect,
  RevisionConflictError,
} from "@/lib/serverDb";
import { UserRole } from "@/types/phoenix";

export const dynamic = "force-dynamic";

const loginSchema = z.union([
  z.object({
    quickDemoRole: z.enum([
      "student",
      "teacher",
      "parent",
      "counsellor",
      "admin",
      "recruiter",
    ]),
  }),
  z.object({
    email: z.string().trim().email("Enter a valid email address"),
    password: z.string().min(1, "Password is required"),
  }),
]);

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
    const parsed = loginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid login request." },
        { status: 400 }
      );
    }

    const db = await readServerDb();
    const ip = extractClientIp(req);

    if ("quickDemoRole" in parsed.data) {
      const targetRole = parsed.data.quickDemoRole;
      let callerIsDemoSession = false;
      if (!isDemoAuthEnabled()) {
        const callerAuth = await requireAuthenticatedActor(req);
        callerIsDemoSession = Boolean(callerAuth.ok && callerAuth.ctx.actor.isDemo);
      }
      if (!isDemoRoleSwitchingAllowed(callerIsDemoSession)) {
        return NextResponse.json(
          {
            ok: false,
            error: "Quick demo role switching is disabled in this environment.",
          },
          { status: 403 }
        );
      }

      const demoAcc = db.accounts.find(
        (a) =>
          a.role === targetRole &&
          a.isActive !== false &&
          (a.isDemo || a.email.endsWith("@phoenix.demo"))
      );
      if (!demoAcc) {
        return NextResponse.json({ ok: false, error: "Demo account not found" }, { status: 404 });
      }
      const now = new Date().toISOString();
      const sessionBase = {
        accountId: demoAcc.id,
        role: demoAcc.role,
        email: demoAcc.email,
        name: demoAcc.name,
        linkedProfileId: demoAcc.linkedProfileId,
        isDemo: true,
        gen: demoAcc.sessionGeneration ?? 0,
      };
      const token = signSessionToken(sessionBase);
      const actorPayload = {
        ...sessionBase,
        jti: "demo",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 604800,
      };

      const audited = appendAuditLog(db, {
        actorUserId: demoAcc.id,
        actorRole: demoAcc.role,
        action: "AUTH_DEMO_LOGIN",
        targetType: "account",
        targetId: demoAcc.id,
      });

      let saved = audited;
      const latestAudit = audited.auditLogs?.[0];
      if (getPersistenceMode() === "supabase-postgres" && latestAudit) {
        const auditRes = await recordAuditLogDirect({
          ...latestAudit,
          actorRole: latestAudit.actorRole,
        });
        if (!auditRes.ok) {
          throw new DatabasePersistenceError(
            auditRes.error ?? "Failed to record demo authentication audit log."
          );
        }
      } else if (getPersistenceMode() !== "supabase-postgres") {
        const tx = await mutateServerDbWithConcurrency((freshDb) => ({
          nextDb: appendAuditLog(freshDb, {
            actorUserId: demoAcc.id,
            actorRole: demoAcc.role,
            action: "AUTH_DEMO_LOGIN",
            targetType: "account",
            targetId: demoAcc.id,
          }),
          result: true,
        }));
        saved = tx.db;
      }

      const res = NextResponse.json({
        ok: true,
        session: { ...sessionBase, loggedInAt: now },
        db: scopeDatabaseForActor(saved, actorPayload),
      });
      const isHttps =
        req.nextUrl.protocol === "https:" ||
        req.headers.get("x-forwarded-proto") === "https";
      res.cookies.set(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttps,
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      });
      return res;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const password = parsed.data.password;
    const account = db.accounts.find((a) => a.email.toLowerCase() === email);
    const demoMode = isDemoAuthEnabled();
    const isDemoAccountRecord = Boolean(
      account &&
        (account.isDemo || account.email.toLowerCase().endsWith("@phoenix.demo"))
    );

    // Reject disabled demo accounts before consulting distributed rate-limit storage.
    // This is a deterministic deployment policy decision and must not become a 503
    // merely because the rate-limit backend is unavailable.
    if (isDemoAccountRecord && !isDemoShowcaseServerEnabled()) {
      return NextResponse.json(
        { ok: false, error: "Demo accounts are disabled in this deployment." },
        { status: 403 }
      );
    }

    const ipRateKey = `${ip}:${email}`;
    const acctRateKey = `acct:${email}`;
    const limit = await checkDistributedLoginRateLimit(ip, email);

    if (!limit.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `Too many failed login attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s).`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    // Demo accounts only sign in with demo passwords when demo auth is enabled
    const valid =
      account &&
      (account.passwordHash
        ? verifyPassword(password, account.passwordHash)
        : Boolean(
            demoMode && isDemoAccountRecord && account.password && account.password === password
          ));

    if (!account || !valid) {
      recordFailedLogin(ipRateKey, 5);
      recordFailedLogin(acctRateKey, 10);
      await Promise.all([
        checkAndRecordDistributedRateLimit("login", ipRateKey, {
          maxAttempts: 5,
          consume: true,
        }),
        checkAndRecordDistributedRateLimit("login", acctRateKey, {
          maxAttempts: 10,
          consume: true,
        }),
      ]);
      const audited = appendAuditLog(db, {
        actorUserId: account?.id ?? "unknown",
        actorRole: (account?.role ?? "anonymous") as UserRole | "anonymous",
        action: "AUTH_LOGIN_FAILED",
        targetType: "account",
        targetId: email,
      });
      const latestAudit = audited.auditLogs?.[0];
      if (getPersistenceMode() === "supabase-postgres" && latestAudit) {
        const auditRes = await recordAuditLogDirect(latestAudit);
        if (!auditRes.ok) {
          throw new DatabasePersistenceError(
            auditRes.error ?? "Failed to persist failed-login audit log."
          );
        }
      } else {
        await mutateServerDbWithConcurrency((freshDb) => ({
          nextDb: appendAuditLog(freshDb, {
            actorUserId: account?.id ?? "unknown",
            actorRole: (account?.role ?? "anonymous") as UserRole | "anonymous",
            action: "AUTH_LOGIN_FAILED",
            targetType: "account",
            targetId: email,
          }),
          result: true,
        }));
      }

      return NextResponse.json(
        { ok: false, error: "Invalid email or password." },
        { status: 401 }
      );
    }

    if (account.isActive === false) {
      return NextResponse.json(
        { ok: false, error: "This account has been deactivated." },
        { status: 403 }
      );
    }

    if (!account.isDemo && account.emailVerified === false) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Please verify your email address before signing in. Check your inbox for the verification link.",
        },
        { status: 403 }
      );
    }

    clearLoginRateKeys(ip, email);
    await clearDistributedRateLimitBuckets("login", [
      ipRateKey,
      acctRateKey,
      `email:${email}`,
    ]);
    const now = new Date().toISOString();
    const sessionBase = {
      accountId: account.id,
      role: account.role,
      email: account.email,
      name: account.name,
      linkedProfileId: account.linkedProfileId,
      isDemo: Boolean(account.isDemo),
      gen: account.sessionGeneration ?? 0,
    };

    const token = signSessionToken(sessionBase);
    const actorPayload = {
      ...sessionBase,
      jti: "login",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 604800,
    };

    const audited = appendAuditLog(db, {
      actorUserId: account.id,
      actorRole: account.role,
      action: "AUTH_LOGIN_SUCCESS",
      targetType: "account",
      targetId: account.email.toLowerCase(),
    });
    const latestSuccessAudit = audited.auditLogs?.[0];
    let saved = audited;
    if (getPersistenceMode() === "supabase-postgres" && latestSuccessAudit) {
      const auditRes = await recordAuditLogDirect(latestSuccessAudit);
      if (!auditRes.ok) {
        throw new DatabasePersistenceError(
          auditRes.error ?? "Failed to record successful authentication audit log."
        );
      }
    } else {
      const tx = await mutateServerDbWithConcurrency((freshDb) => ({
        nextDb: appendAuditLog(freshDb, {
          actorUserId: account.id,
          actorRole: account.role,
          action: "AUTH_LOGIN_SUCCESS",
          targetType: "account",
          targetId: account.email.toLowerCase(),
        }),
        result: true,
      }));
      saved = tx.db;
    }

    const res = NextResponse.json({
      ok: true,
      session: { ...sessionBase, loggedInAt: now },
      db: scopeDatabaseForActor(saved, actorPayload),
    });
    const isHttps =
      req.nextUrl.protocol === "https:" ||
      req.headers.get("x-forwarded-proto") === "https";
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (err) {
    if (err instanceof RateLimitUnavailableError) {
      return NextResponse.json({ ok: false, error: "Sign-in protection is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }
    if (err instanceof RevisionConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Concurrent login state conflict. Please retry.",
          code: "REVISION_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (
      err instanceof AuthConfigurationError ||
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Unable to sign in right now." },
      { status: 500 }
    );
  }
}
