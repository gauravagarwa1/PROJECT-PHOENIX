import { NextResponse } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { isLiveAIConfigured } from "@/services/aiEvaluationService";

export const dynamic = "force-dynamic";

export async function GET() {
  const seed = createSeedDatabase();
  return NextResponse.json({
    status: "ok",
    runtime: "dynamic-nextjs-server",
    aiEngineMode: isLiveAIConfigured() ? "api_connected" : "deterministic_demo",
    timestamp: new Date().toISOString(),
    seededProjects: seed.projects.length,
    seededStudents: seed.students.length,
    seededCareers: seed.careers.length,
  });
}
