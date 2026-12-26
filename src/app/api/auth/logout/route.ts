import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import { appendAuditLog, isSessionRevoked } from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  mirrorRevokedSessionDirect,
  mutateServerDbWithConcurrency,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let revocationError: string | null = null;

  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const payload = verifySessionToken(token);
    if (payload) {
      const now = new Date().toISOString();
      const revRecord = {
        jti: payload.jti,
        userId: payload.accountId,
        revokedAt: now,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
      };
      const [, mirrorRes] = await Promise.all([
        mutateServerDbWithConcurrency((db) => {
          if (isSessionRevoked(db, payload.jti)) {
            return { nextDb: db, result: false, skipWrite: true };
          }
          const nextDb = appendAuditLog(
            {
              ...db,
              revokedSessions: [
                revRecord,
                ...(db.revokedSessions ?? []).filter(
                  (r) => new Date(r.expiresAt).getTime() > Date.now()
                ),
              ],
            },
            {
              actorUserId: payload.accountId,
              actorRole: payload.role,
              action: "AUTH_LOGOUT_REVOKED",
              targetType: "session",
              targetId: payload.jti,
            }
          );
          return { nextDb, result: true };
        }),
        mirrorRevokedSessionDirect(revRecord),
      ]);
      if (!mirrorRes.ok) {
        revocationError = mirrorRes.error ?? "Failed to persist session revocation.";
      }
    }
  } catch (err) {
    revocationError =
      err instanceof DatabaseConfigurationError || err instanceof DatabasePersistenceError
        ? err.message
        : "Unable to verify or persist session revocation.";
  }

  const res = revocationError
    ? NextResponse.json(
        {
          ok: false,
          error: `Browser session cleared, but server revocation failed: ${revocationError}`,
        },
        { status: 503 }
      )
    : NextResponse.json({ ok: true });

  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
