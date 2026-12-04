import { z } from "zod";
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

export const aiProviderOutputSchema = z.object({
  criterionScores: z.object({
    creativity: z.number().min(0).max(100),
    problemSolving: z.number().min(0).max(100),
    practicalImplementation: z.number().min(0).max(100),
    researchQuality: z.number().min(0).max(100),
    communication: z.number().min(0).max(100),
    subjectKnowledge: z.number().min(0).max(100),
  }),
  strengths: z.array(z.string().min(3)).min(1).max(6),
  weaknesses: z.array(z.string().min(3)).min(1).max(6),
  identifiedMistakes: z.array(z.string()).max(6),
  improvementSuggestions: z.array(z.string().min(3)).min(1).max(6),
  rationale: z.string().min(10),
  summary: z.string().min(10),
});

export type AIProviderOutput = z.infer<typeof aiProviderOutputSchema>;

export function getConfiguredAIProvider(): {
  provider: "openai" | "gemini" | "fallback";
  apiKey?: string;
  model: string;
} {
  const preferred = (process.env.AI_PROVIDER || "").toLowerCase();
  const genericKey = process.env.AI_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY || (preferred === "openai" ? genericKey : undefined);
  const geminiKey = process.env.GEMINI_API_KEY || (preferred === "gemini" ? genericKey : undefined);

  if (preferred === "gemini" && geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    };
  }
  if (preferred === "openai" && openAiKey) {
    return {
      provider: "openai",
      apiKey: openAiKey,
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    };
  }
  if (geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    };
  }
  if (openAiKey) {
    return {
      provider: "openai",
      apiKey: openAiKey,
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    };
  }
  return { provider: "fallback", model: "deterministic-rubric-v1" };
}

export function isLiveAIConfigured(): boolean {
  return getConfiguredAIProvider().provider !== "fallback";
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

export function computeWeightedScore(scores: CriterionScores): number {
  return Math.round(
    (scores.creativity * 15 +
      scores.problemSolving * 20 +
      scores.practicalImplementation * 25 +
      scores.researchQuality * 15 +
      scores.communication * 15 +
      scores.subjectKnowledge * 10) /
      100
  );
}

/**
 * Generates a deterministic, rubric-aligned provisional evaluation report.
 * Used as a clearly labelled development/demo fallback when no live AI API key
 * is configured or if the external AI service is unavailable.
 * Always sets `isProvisional: true` until a human teacher approves/finalizes.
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

  const overallScore = computeWeightedScore(criterionScores);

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
    strengths.push(`Clear alignment with the core problem statement in ${project.domain}.`);
  }
  if (mentionsEdgeCase) {
    strengths.push("Addressed failure modes, constraints, or real-world edge cases in the approach.");
  }
  if (hasUrl) {
    strengths.push("Attached an explicit artifact reference for teacher verification.");
  }

  const weaknesses: string[] = [];
  if (wordCount < 65) {
    weaknesses.push(
      "Approach and reflection explanations are concise; expanding methodology steps will strengthen clarity."
    );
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
      "Minor gap: sensitivity assumptions (seasonal or load variations) should be explicitly stated."
    );
  }

  const improvementSuggestions: string[] = [
    `Add a brief before-and-after comparison table tied directly to "${project.learningObjectives[0]}".`,
    `Verify all ${project.skills.slice(0, 2).join(" & ")} artifacts with labeled screenshots or test logs before final teacher sign-off.`,
    "Include one peer or stakeholder test observation to validate real-world usability.",
  ];

  const recommendedProjectIds = allProjects
    .filter((p) => p.id !== project.id)
    .sort((a, b) => {
      const aScore = (a.domain === project.domain ? 2 : 0) + (a.stageId === project.stageId ? 1 : 0);
      const bScore = (b.domain === project.domain ? 2 : 0) + (b.stageId === project.stageId ? 1 : 0);
      return bScore - aScore;
    })
    .slice(0, 2)
    .map((p) => p.id);

  const prevVersion = progress.aiReport?.evaluationVersion ?? 0;
  const evaluationVersion = prevVersion + 1;
  const evaluatedAt = new Date().toISOString();
  const rationale = `Deterministic rubric fallback evaluated ${wordCount} submission words, ${progress.completedMilestones.length}/${project.milestones.length} milestones, quantitative indicators (${hasNumbers}), and edge-case coverage (${mentionsEdgeCase}).`;
  const prevHistory = progress.aiReport?.history ?? [];

  return {
    id: `ai-${Date.now()}`,
    submissionId: sub?.id ?? `sub-${Date.now()}`,
    evaluatedAt,
    overallScore,
    criterionScores,
    strengths,
    weaknesses,
    identifiedMistakes,
    improvementSuggestions,
    recommendedProjectIds,
    isProvisional: true,
    engineMode: "deterministic_fallback",
    provider: "deterministic-fallback",
    modelName: "rubric-heuristic-v1",
    evaluationVersion,
    rationale,
    history: [
      {
        version: evaluationVersion,
        evaluatedAt,
        overallScore,
        provider: "deterministic-fallback",
        modelName: "rubric-heuristic-v1",
        rationale,
      },
      ...prevHistory,
    ].slice(0, 10),
    summary: `Provisional fallback evaluation complete (${overallScore}/100). Strong progress on ${project.domain}; awaiting human teacher verification before finalizing skills and grades.`,
  };
}

/**
 * Builds a PII-minimized evaluation prompt containing only educational project criteria
 * and submission artifacts—never sending student name, email, age, or location.
 */
function buildSanitizedEvaluationPrompt(
  project: ProjectDefinition,
  progress: StudentProjectProgress
): string {
  const sub = progress.submission;
  return JSON.stringify({
    instruction:
      "Evaluate the anonymized student project submission strictly against the provided rubric. Return ONLY valid JSON matching the schema: { criterionScores: { creativity, problemSolving, practicalImplementation, researchQuality, communication, subjectKnowledge }, strengths: string[], weaknesses: string[], identifiedMistakes: string[], improvementSuggestions: string[], rationale: string, summary: string }.",
    project: {
      title: project.title,
      domain: project.domain,
      academicLevel: project.academicLevel,
      learningObjectives: project.learningObjectives,
      rubric: project.rubric,
      milestonesCompleted: `${progress.completedMilestones.length}/${project.milestones.length}`,
    },
    submission: {
      title: sub?.title ?? "",
      summary: sub?.summary ?? "",
      approach: sub?.approach ?? "",
      artifactNotes: sub?.artifactNotes ?? "",
      reflection: sub?.reflection ?? "",
    },
  });
}

async function callLiveAIProvider(
  prompt: string,
  config: { provider: "openai" | "gemini"; apiKey: string; model: string }
): Promise<AIProviderOutput | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    if (config.provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          response_format: { type: "json_object" },
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content:
                "You are an educational rubric evaluator. Never expose PII. Return strict JSON only.",
            },
            { role: "user", content: prompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) return null;
      const parsed = aiProviderOutputSchema.safeParse(JSON.parse(content));
      return parsed.success ? parsed.data : null;
    }

    if (config.provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          config.model
        )}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            generationConfig: {
              temperature: 0.2,
              responseMimeType: "application/json",
            },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
          }),
          signal: controller.signal,
        }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) return null;
      const parsed = aiProviderOutputSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Server-side provider-independent AI evaluation entry point.
 * Calls configured live AI provider (OpenAI / Gemini) with PII-stripped prompt & Zod validation;
 * falls back gracefully to deterministic rubric evaluation if no key is set or service fails.
 */
export async function runAIEvaluationServer(
  project: ProjectDefinition,
  progress: StudentProjectProgress,
  allProjects: ProjectDefinition[]
): Promise<AIEvaluationReport> {
  const fallback = evaluateSubmissionDeterministic(project, progress, allProjects);
  const config = getConfiguredAIProvider();

  if (config.provider === "fallback" || !config.apiKey) {
    return fallback;
  }

  const prompt = buildSanitizedEvaluationPrompt(project, progress);
  const liveOutput = await callLiveAIProvider(prompt, {
    provider: config.provider,
    apiKey: config.apiKey,
    model: config.model,
  });

  if (!liveOutput) {
    return {
      ...fallback,
      rationale: `${fallback.rationale} (Live ${config.provider} provider unavailable or failed validation; fell back safely.)`,
    };
  }

  const overallScore = computeWeightedScore(liveOutput.criterionScores);
  const evaluationVersion = (progress.aiReport?.evaluationVersion ?? 0) + 1;
  const evaluatedAt = new Date().toISOString();
  const prevHistory = progress.aiReport?.history ?? [];

  return {
    id: `ai-${Date.now()}`,
    submissionId: progress.submission?.id ?? `sub-${Date.now()}`,
    evaluatedAt,
    overallScore,
    criterionScores: liveOutput.criterionScores,
    strengths: liveOutput.strengths,
    weaknesses: liveOutput.weaknesses,
    identifiedMistakes: liveOutput.identifiedMistakes,
    improvementSuggestions: liveOutput.improvementSuggestions,
    recommendedProjectIds: fallback.recommendedProjectIds,
    isProvisional: true, // Teacher always has final authority
    engineMode: "live_ai",
    provider: config.provider,
    modelName: config.model,
    evaluationVersion,
    rationale: liveOutput.rationale,
    history: [
      {
        version: evaluationVersion,
        evaluatedAt,
        overallScore,
        provider: config.provider,
        modelName: config.model,
        rationale: liveOutput.rationale,
      },
      ...prevHistory,
    ].slice(0, 10),
    summary: liveOutput.summary,
  };
}
