import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import { appendAuditLog, isSessionRevoked } from "@/lib/authorization";
import { readServerDb, writeServerDb } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const payload = verifySessionToken(token);
    if (payload) {
      const db = await readServerDb();
      if (!isSessionRevoked(db, payload.jti)) {
        const now = new Date().toISOString();
        const nextDb = appendAuditLog(
          {
            ...db,
            revokedSessions: [
              {
                jti: payload.jti,
                userId: payload.accountId,
                revokedAt: now,
                expiresAt: new Date(payload.exp * 1000).toISOString(),
              },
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
        await writeServerDb(nextDb);
      }
    }
  } catch {
    // Still clear cookie even if server store unavailable
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
