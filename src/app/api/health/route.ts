import { NextResponse } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { getConfiguredAIProvider } from "@/services/aiEvaluationService";
import { getPersistenceMode } from "@/lib/serverDb";
import { checkSupabaseConnection } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  const seed = createSeedDatabase();
  const persistenceMode = getPersistenceMode();
  const aiConfig = getConfiguredAIProvider();
  const supabaseCheck = await checkSupabaseConnection();

  const degraded =
    persistenceMode === "unconfigured" ||
    (supabaseCheck.configured && !supabaseCheck.connected);

  return NextResponse.json(
    {
      status: degraded ? "degraded" : "ok",
      runtime: "dynamic-nextjs-server",
      persistenceBackend: persistenceMode,
      supabaseConfigured: supabaseCheck.configured,
      supabaseConnected: supabaseCheck.connected,
      ...(supabaseCheck.error ? { supabaseError: supabaseCheck.error } : {}),
      aiEngineMode: aiConfig.provider === "fallback" ? "deterministic_fallback" : "live_ai",
      aiProvider: aiConfig.provider,
      timestamp: new Date().toISOString(),
      seededProjects: seed.projects.length,
      seededStudents: seed.students.length,
      seededCareers: seed.careers.length,
    },
    { status: degraded ? 503 : 200 }
  );
}
