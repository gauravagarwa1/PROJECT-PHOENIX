import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/authorization";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) {
    return NextResponse.json({ authenticated: false, session: null });
  }
  const { actor } = auth.ctx;
  return NextResponse.json({
    authenticated: true,
    session: {
      accountId: actor.accountId,
      role: actor.role,
      email: actor.email,
      name: actor.name,
      linkedProfileId: actor.linkedProfileId,
      isDemo: Boolean(actor.isDemo),
      loggedInAt: new Date(actor.iat * 1000).toISOString(),
    },
  });
}
