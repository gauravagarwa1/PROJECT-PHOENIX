import { NextResponse } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { isLiveAIConfigured } from "@/services/aiEvaluationService";
import { isSupabaseConfigured } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  const seed = createSeedDatabase();
  const supabaseConnected = isSupabaseConfigured();
  return NextResponse.json({
    status: "ok",
    runtime: "dynamic-nextjs-server",
    persistenceBackend: supabaseConnected ? "supabase-postgres" : "server-json",
    supabaseConnected,
    aiEngineMode: isLiveAIConfigured() ? "api_connected" : "deterministic_demo",
    timestamp: new Date().toISOString(),
    seededProjects: seed.projects.length,
    seededStudents: seed.students.length,
    seededCareers: seed.careers.length,
  });
}
