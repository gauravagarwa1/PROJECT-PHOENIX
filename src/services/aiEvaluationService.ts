import {
  AIEvaluationReport,
  CriterionScores,
  ProjectDefinition,
  StudentProjectProgress,
} from "@/types/phoenix";

export const AI_EVALUATION_STAGES = [
  "Understanding submission",
  "Reviewing project requirements",
  "Evaluating rubric criteria",
  "Preparing feedback",
  "Generating the report",
] as const;

export function isLiveAIConfigured(): boolean {
  // For the competition demo, we explicitly operate in transparent deterministic simulation mode
  // unless an optional NEXT_PUBLIC_PHOENIX_AI_MODE === 'live' environment flag is configured.
  return process.env.NEXT_PUBLIC_PHOENIX_AI_MODE === "live";
}

function clampScore(value: number): number {
  return Math.max(52, Math.min(97, Math.round(value)));
}

function deterministicHash(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) % 100000;
  }
  return hash;
}

/**
 * Generates a realistic, rubric-aligned provisional AI evaluation report
 * using deterministic analysis of the student's actual submission inputs and milestones.
 * Always marks `isProvisional: true` until a human teacher reviews and finalizes it.
 */
export function evaluateSubmissionDeterministic(
  project: ProjectDefinition,
  progress: StudentProjectProgress,
  allProjects: ProjectDefinition[]
): AIEvaluationReport {
  const sub = progress.submission;
  const textPool = `${sub?.title ?? ""} ${sub?.summary ?? ""} ${sub?.approach ?? ""} ${sub?.artifactNotes ?? ""} ${sub?.reflection ?? ""}`;
  const wordCount = textPool.trim().split(/\s+/).filter(Boolean).length;
  const milestoneRatio =
    project.milestones.length > 0
      ? progress.completedMilestones.length / project.milestones.length
      : 1;

  const hasNumbers = /\d+/.test(textPool);
  const hasUrl = Boolean(sub?.deliverableUrl && sub.deliverableUrl.trim().length > 8);
  const mentionsEdgeCase = /(edge|fail|error|limit|bias|cost|backup|risk|test|margin|control)/i.test(textPool);
  const mentionsEvidence = /(survey|data|log|measure|chart|table|audit|experiment|sql|python|sensor)/i.test(
    textPool
  );

  const seedOffset = (deterministicHash(sub?.id ?? project.id) % 7) - 3;
  const depthBonus = Math.min(14, Math.floor(wordCount / 14));
  const milestoneBonus = Math.round(milestoneRatio * 10);

  const base = 64 + depthBonus + milestoneBonus + seedOffset;

  const criterionScores: CriterionScores = {
    creativity: clampScore(base + (wordCount > 75 ? 4 : 0)),
    problemSolving: clampScore(base + (mentionsEdgeCase ? 6 : -2)),
    practicalImplementation: clampScore(base + (hasUrl ? 5 : -3) + (milestoneRatio >= 0.8 ? 3 : -2)),
    researchQuality: clampScore(base + (mentionsEvidence ? 6 : -3) + (hasNumbers ? 3 : -2)),
    communication: clampScore(base + (wordCount > 60 ? 4 : -4)),
    subjectKnowledge: clampScore(base + (hasNumbers ? 3 : 0)),
  };

  const overallScore = Math.round(
    (criterionScores.creativity * 15 +
      criterionScores.problemSolving * 20 +
      criterionScores.practicalImplementation * 25 +
      criterionScores.researchQuality * 15 +
      criterionScores.communication * 15 +
      criterionScores.subjectKnowledge * 10) /
      100
  );

  const strengths: string[] = [];
  if (milestoneRatio >= 0.75) {
    strengths.push(
      `Completed ${progress.completedMilestones.length} of ${project.milestones.length} project milestones systematically.`
    );
  }
  if (hasNumbers && mentionsEvidence) {
    strengths.push(
      `Grounded "${sub?.title}" in measurable evidence and concrete quantitative parameters.`
    );
  } else {
    strengths.push(
      `Clear alignment with the core problem statement in ${project.domain}.`
    );
  }
  if (mentionsEdgeCase) {
    strengths.push("Addressed failure modes, constraints, or real-world edge cases in the approach.");
  }
  if (hasUrl) {
    strengths.push("Attached an explicit artifact reference for teacher verification.");
  }

  const weaknesses: string[] = [];
  if (wordCount < 65) {
    weaknesses.push("Approach and reflection explanations are concise; expanding methodology steps will strengthen clarity.");
  }
  if (!hasNumbers) {
    weaknesses.push("Missing baseline vs. post-solution quantitative metrics or cost/impact figures.");
  }
  if (!mentionsEdgeCase) {
    weaknesses.push("Limited discussion of real-world constraints, edge cases, or limitations.");
  }
  if (weaknesses.length === 0) {
    weaknesses.push("Could expand long-term scalability or multi-user validation scenarios.");
  }

  const identifiedMistakes: string[] = [];
  if (milestoneRatio < 1) {
    identifiedMistakes.push(
      `${project.milestones.length - progress.completedMilestones.length} milestone(s) were left unchecked prior to submission.`
    );
  }
  if (!hasUrl) {
    identifiedMistakes.push("No deliverable prototype link or repository reference was attached.");
  }
  if (identifiedMistakes.length === 0) {
    identifiedMistakes.push(
      "Minor gap: sensitivity assumptions (seasonal or load variations) should be explicitly stated in the appendix."
    );
  }

  const improvementSuggestions: string[] = [
    `Add a brief before-and-after comparison table tied directly to "${project.learningObjectives[0]}".`,
    `Verify all ${project.skills.slice(0, 2).join(" & ")} artifacts with labeled screenshots or test logs before final teacher sign-off.`,
    "Include one peer or stakeholder test observation to validate real-world usability.",
  ];

  // Pick 2 relevant next projects from the library (same stage or next stage, excluding current)
  const recommendedProjectIds = allProjects
    .filter((p) => p.id !== project.id)
    .sort((a, b) => {
      const aScore = (a.domain === project.domain ? 2 : 0) + (a.stageId === project.stageId ? 1 : 0);
      const bScore = (b.domain === project.domain ? 2 : 0) + (b.stageId === project.stageId ? 1 : 0);
      return bScore - aScore;
    })
    .slice(0, 2)
    .map((p) => p.id);

  return {
    id: `ai-${Date.now()}`,
    submissionId: sub?.id ?? `sub-${Date.now()}`,
    evaluatedAt: new Date().toISOString(),
    overallScore,
    criterionScores,
    strengths,
    weaknesses,
    identifiedMistakes,
    improvementSuggestions,
    recommendedProjectIds,
    isProvisional: true,
    engineMode: isLiveAIConfigured() ? "api_connected" : "deterministic_demo",
    summary: `Provisional evaluation complete (${overallScore}/100). Strong progress on ${project.domain}; awaiting human teacher verification before finalizing skills and grades.`,
  };
}
