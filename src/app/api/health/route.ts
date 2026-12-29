import { NextResponse } from "next/server";
import { getPersistenceMode } from "@/lib/serverDb";
import { checkSupabaseConnection } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * Public liveness/readiness response.
 * Detailed persistence, provider, seed and upstream error information must not
 * be exposed to unauthenticated callers; operational diagnostics belong in
 * protected monitoring/logging.
 */
export async function GET() {
  const persistenceMode = getPersistenceMode();
  const supabaseCheck = await checkSupabaseConnection();
  const degraded =
    persistenceMode === "unconfigured" ||
    (supabaseCheck.configured && !supabaseCheck.connected);

  return NextResponse.json(
    {
      status: degraded ? "degraded" : "ok",
      timestamp: new Date().toISOString(),
    },
    {
      status: degraded ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
