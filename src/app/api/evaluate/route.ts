import { NextRequest, NextResponse } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { evaluateSubmissionDeterministic } from "@/services/aiEvaluationService";
import { StudentProjectProgress } from "@/types/phoenix";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      projectId: string;
      progress: StudentProjectProgress;
    };
    const seed = createSeedDatabase();
    const project = seed.projects.find((p) => p.id === body.projectId);
    if (!project || !body.progress) {
      return NextResponse.json(
        { ok: false, error: "Missing projectId or progress payload" },
        { status: 400 }
      );
    }
    const report = evaluateSubmissionDeterministic(
      project,
      body.progress,
      seed.projects
    );
    return NextResponse.json({ ok: true, report });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Failed to evaluate submission" },
      { status: 400 }
    );
  }
}
