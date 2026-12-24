import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthConfigurationError,
  isDemoAuthEnabled,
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
  checkLoginRateLimit,
  clearFailedLogins,
  recordFailedLogin,
} from "@/lib/rateLimit";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  getPersistenceMode,
  readServerDb,
  writeServerDb,
} from "@/lib/serverDb";
import { getSupabaseAdminClient } from "@/lib/supabaseAdmin";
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
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";

    if ("quickDemoRole" in parsed.data) {
      const targetRole = parsed.data.quickDemoRole;
      let callerIsDemoSession = false;
      if (!isDemoAuthEnabled()) {
        const callerAuth = await requireAuthenticatedActor(req);
        callerIsDemoSession = Boolean(callerAuth.ok && callerAuth.ctx.actor.isDemo);
      }
      if (!isDemoAuthEnabled() && !callerIsDemoSession) {
        return NextResponse.json(
          {
            ok: false,
            error: "Quick demo login is disabled in this production environment.",
          },
          { status: 403 }
        );
      }

      const demoAcc = db.accounts.find(
        (a) =>
          a.role === targetRole &&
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

      // Avoid rewriting the full 200KB phoenix_state blob during read-only demo role switches
      let saved = audited;
      if (getPersistenceMode() === "supabase-postgres") {
        const supabase = getSupabaseAdminClient();
        const latestAudit = audited.auditLogs?.[0];
        if (supabase && latestAudit) {
          void supabase.from("audit_logs").upsert({
            id: latestAudit.id,
            actor_user_id: latestAudit.actorUserId,
            actor_role: latestAudit.actorRole,
            action: latestAudit.action,
            target_type: latestAudit.targetType,
            target_id: latestAudit.targetId ?? null,
            metadata: latestAudit.metadata ?? {},
            created_at: latestAudit.createdAt,
          });
        }
      } else {
        saved = await writeServerDb(audited);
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
    const rateKey = `${ip}:${email}`;
    const limit = checkLoginRateLimit(rateKey);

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

    const account = db.accounts.find((a) => a.email.toLowerCase() === email);
    const demoMode = isDemoAuthEnabled();

    // Demo accounts only sign in with demo passwords when demo auth is enabled
    const valid =
      account &&
      (account.passwordHash
        ? verifyPassword(password, account.passwordHash)
        : Boolean(
            demoMode && account.isDemo && account.password && account.password === password
          ));

    if (!account || account.isActive === false || !valid) {
      if (account && account.isActive === false) {
        return NextResponse.json(
          { ok: false, error: "This account has been deactivated." },
          { status: 403 }
        );
      }
      recordFailedLogin(rateKey);
      const audited = appendAuditLog(db, {
        actorUserId: account?.id ?? "unknown",
        actorRole: (account?.role ?? "anonymous") as UserRole | "anonymous",
        action: "AUTH_LOGIN_FAILED",
        targetType: "account",
        targetId: email,
      });
      await writeServerDb(audited);

      return NextResponse.json(
        { ok: false, error: "Invalid email or password." },
        { status: 401 }
      );
    }

    clearFailedLogins(rateKey);
    const now = new Date().toISOString();
    const sessionBase = {
      accountId: account.id,
      role: account.role,
      email: account.email,
      name: account.name,
      linkedProfileId: account.linkedProfileId,
      isDemo: Boolean(account.isDemo),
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
      targetId: account.id,
    });
    const saved = await writeServerDb(audited);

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
