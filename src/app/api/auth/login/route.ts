import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, signSessionToken, verifyPassword } from "@/lib/auth";
import { readServerDb, sanitizeDatabaseForClient } from "@/lib/serverDb";
import { UserRole } from "@/types/phoenix";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
      quickDemoRole?: UserRole;
    };

    const db = await readServerDb();

    if (body.quickDemoRole) {
      const demoAcc = db.accounts.find(
        (a) => a.role === body.quickDemoRole && (a.isDemo || a.email.endsWith("@phoenix.demo"))
      );
      if (!demoAcc) {
        return NextResponse.json({ ok: false, error: "Demo account not found" }, { status: 404 });
      }
      const now = new Date().toISOString();
      const sessionPayload = {
        accountId: demoAcc.id,
        role: demoAcc.role,
        email: demoAcc.email,
        name: demoAcc.name,
        linkedProfileId: demoAcc.linkedProfileId,
        isDemo: true,
      };
      const token = signSessionToken(sessionPayload);
      const res = NextResponse.json({
        ok: true,
        session: { ...sessionPayload, loggedInAt: now },
        db: sanitizeDatabaseForClient(db),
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

    const email = body.email?.trim().toLowerCase() ?? "";
    const password = body.password ?? "";
    const account = db.accounts.find((a) => a.email.toLowerCase() === email);

    if (!account) {
      return NextResponse.json(
        { ok: false, error: "No account found for that email address." },
        { status: 401 }
      );
    }

    const valid = account.passwordHash
      ? verifyPassword(password, account.passwordHash)
      : Boolean(account.password && account.password === password);

    if (!valid) {
      return NextResponse.json(
        { ok: false, error: "Incorrect password. Please try again." },
        { status: 401 }
      );
    }

    const now = new Date().toISOString();
    const sessionPayload = {
      accountId: account.id,
      role: account.role,
      email: account.email,
      name: account.name,
      linkedProfileId: account.linkedProfileId,
      isDemo: Boolean(account.isDemo),
    };

    const token = signSessionToken(sessionPayload);
    const res = NextResponse.json({
      ok: true,
      session: { ...sessionPayload, loggedInAt: now },
      db: sanitizeDatabaseForClient(db),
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
  } catch {
    return NextResponse.json(
      { ok: false, error: "Unable to sign in right now." },
      { status: 500 }
    );
  }
}
