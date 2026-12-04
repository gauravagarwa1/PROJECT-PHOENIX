import { NextResponse } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { getConfiguredAIProvider } from "@/services/aiEvaluationService";
import { getPersistenceMode } from "@/lib/serverDb";
import { isSupabaseConfigured } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  const seed = createSeedDatabase();
  const persistenceMode = getPersistenceMode();
  const aiConfig = getConfiguredAIProvider();

  return NextResponse.json({
    status: persistenceMode === "unconfigured" ? "degraded" : "ok",
    runtime: "dynamic-nextjs-server",
    persistenceBackend: persistenceMode,
    supabaseConnected: isSupabaseConfigured(),
    aiEngineMode: aiConfig.provider === "fallback" ? "deterministic_fallback" : "live_ai",
    aiProvider: aiConfig.provider,
    timestamp: new Date().toISOString(),
    seededProjects: seed.projects.length,
    seededStudents: seed.students.length,
    seededCareers: seed.careers.length,
  });
}
