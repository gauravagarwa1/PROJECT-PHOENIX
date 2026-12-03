import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const payload = verifySessionToken(token);
  if (!payload) {
    return NextResponse.json({ authenticated: false, session: null });
  }
  return NextResponse.json({
    authenticated: true,
    session: {
      accountId: payload.accountId,
      role: payload.role,
      email: payload.email,
      name: payload.name,
      linkedProfileId: payload.linkedProfileId,
      isDemo: Boolean(payload.isDemo),
      loggedInAt: new Date(payload.exp * 1000 - 604800000).toISOString(),
    },
  });
}
