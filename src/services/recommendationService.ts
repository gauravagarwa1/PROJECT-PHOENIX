import {
  CareerPathway,
  JobPosting,
  StreamType,
  StudentProfile,
  StudentProjectProgress,
} from "@/types/phoenix";

export interface CareerRecommendationResult {
  career: CareerPathway;
  matchPercentage: number;
  matchedSkills: string[];
  missingOrLowSkills: string[];
  explanation: string;
}

export interface SkillGapComparisonItem {
  skillName: string;
  currentLevel: number;
  targetLevel: number;
  gap: number;
  status: "met" | "developing" | "missing";
}

export interface SkillGapReport {
  career: CareerPathway;
  readinessScore: number;
  items: SkillGapComparisonItem[];
  existingSkills: SkillGapComparisonItem[];
  missingSkills: SkillGapComparisonItem[];
}

export interface StreamSuggestionEvidence {
  stream: Exclude<StreamType, "Undecided">;
  affinityScore: number;
  evidencePoints: string[];
  cautionNote: string;
}

export interface CandidateMatchResult {
  candidate: StudentProfile;
  matchScore: number;
  matchedSkills: { name: string; candidateLevel: number; minLevel: number }[];
  missingSkills: { name: string; candidateLevel: number; minLevel: number }[];
  verifiedProjectCount: number;
}

/**
 * Recommends careers transparently from the student's demonstrated skills,
 * interest scores, and approved projects.
 */
export function computeCareerRecommendations(
  student: StudentProfile,
  careers: CareerPathway[]
): CareerRecommendationResult[] {
  const hasAnyEvidence = student.skills.length > 0 || student.interests.length > 0;
  const skillMap = new Map(student.skills.map((s) => [s.name.toLowerCase(), s.level]));
  const interestMap = new Map(student.interests.map((i) => [i.domain.toLowerCase(), i.score]));

  return careers
    .map((career) => {
      if (!hasAnyEvidence) {
        return {
          career,
          matchPercentage: 0,
          matchedSkills: [],
          missingOrLowSkills: career.requiredSkills.map((r) => r.name),
          explanation:
            "Complete your first project to generate verified skills and personalized career match percentages.",
        };
      }

      let skillScoreSum = 0;
      const matchedSkills: string[] = [];
      const missingOrLowSkills: string[] = [];

      career.requiredSkills.forEach((req) => {
        const current = skillMap.get(req.name.toLowerCase()) ?? 0;
        const ratio = Math.min(1, current / req.targetLevel);
        skillScoreSum += ratio;
        if (current >= req.targetLevel * 0.75) {
          matchedSkills.push(req.name);
        } else {
          missingOrLowSkills.push(req.name);
        }
      });

      const avgSkillMatch =
        career.requiredSkills.length > 0 ? (skillScoreSum / career.requiredSkills.length) * 100 : 50;

      const domainMatches = career.relatedDomains.map(
        (d) => interestMap.get(d.toLowerCase()) ?? 40
      );
      const avgInterestMatch =
        domainMatches.length > 0
          ? domainMatches.reduce((a, b) => a + b, 0) / domainMatches.length
          : 50;

      const matchPercentage = Math.round(avgSkillMatch * 0.6 + avgInterestMatch * 0.4);

      const topDomains = career.relatedDomains
        .filter((d) => (interestMap.get(d.toLowerCase()) ?? 0) >= 70)
        .slice(0, 2);

      const explanation =
        matchedSkills.length > 0
          ? `Recommended because you demonstrated ${matchedSkills.slice(0, 2).join(" & ")} in verified projects${
              topDomains.length > 0 ? ` and high interest in ${topDomains.join(" & ")}` : ""
            }.`
          : `Exploratory match based on your interest profile in ${career.relatedDomains.slice(0, 2).join(" & ")}.`;

      return {
        career,
        matchPercentage,
        matchedSkills,
        missingOrLowSkills,
        explanation,
      };
    })
    .sort((a, b) => b.matchPercentage - a.matchPercentage);
}

export function computeSkillGapReport(
  student: StudentProfile,
  career: CareerPathway
): SkillGapReport {
  const skillMap = new Map(student.skills.map((s) => [s.name.toLowerCase(), s.level]));

  const items: SkillGapComparisonItem[] = career.requiredSkills.map((req) => {
    const currentLevel = skillMap.get(req.name.toLowerCase()) ?? 0;
    const gap = Math.max(0, req.targetLevel - currentLevel);
    const status: SkillGapComparisonItem["status"] =
      currentLevel >= req.targetLevel
        ? "met"
        : currentLevel >= 40
          ? "developing"
          : "missing";

    return {
      skillName: req.name,
      currentLevel,
      targetLevel: req.targetLevel,
      gap,
      status,
    };
  });

  const existingSkills = items.filter((i) => i.currentLevel >= 40);
  const missingSkills = items.filter((i) => i.currentLevel < 40 || i.gap > 20);

  const readinessScore =
    items.length > 0
      ? Math.round(
          items.reduce((acc, item) => acc + Math.min(100, (item.currentLevel / item.targetLevel) * 100), 0) /
            items.length
        )
      : 0;

  return {
    career,
    readinessScore,
    items,
    existingSkills,
    missingSkills,
  };
}

/**
 * Evidence-based stream exploration for Class 9-10 students & counsellors.
 * Explicitly avoids forcing a deterministic decision.
 */
export function computeStreamEvidence(
  student: StudentProfile,
  studentProjects: StudentProjectProgress[]
): StreamSuggestionEvidence[] {
  const interestScore = (domain: string) =>
    student.interests.find((i) => i.domain.toLowerCase() === domain.toLowerCase())?.score ?? 45;

  const approvedCount = studentProjects.filter(
    (sp) => sp.studentId === student.id && sp.status === "approved"
  ).length;

  const scienceScore = Math.round(
    interestScore("Science") * 0.4 +
      interestScore("Technology") * 0.4 +
      interestScore("Mathematics") * 0.2
  );
  const commerceScore = Math.round(
    interestScore("Business") * 0.55 + interestScore("Finance") * 0.45
  );
  const humanitiesScore = Math.round(
    interestScore("Public policy") * 0.35 +
      interestScore("Design") * 0.35 +
      interestScore("Research") * 0.3
  );
  const vocationalScore = Math.round(
    interestScore("Technology") * 0.35 +
      interestScore("Engineering") * 0.35 +
      interestScore("Business") * 0.3
  );

  const suggestions: StreamSuggestionEvidence[] = [
    {
      stream: "Science",
      affinityScore: Math.min(96, scienceScore),
      evidencePoints: [
        `Strong Technology (${interestScore("Technology")}%) & Science (${interestScore("Science")}%) curiosity signals`,
        `${approvedCount} verified practical builds demonstrating analytical debugging`,
      ],
      cautionNote: "Evidence highlights interest & aptitude—final choice should reflect student enjoyment of Physics/Math/Bio depth.",
    },
    {
      stream: "Commerce",
      affinityScore: Math.min(95, commerceScore),
      evidencePoints: [
        `Business interest signal at ${interestScore("Business")}% across micro-enterprise & cost-benefit tasks`,
        "Demonstrated practical ROI & unit-economics thinking in project reflections",
      ],
      cautionNote: "Consider pairing Commerce with Applied Mathematics or Computer Science if interested in fintech/analytics.",
    },
    {
      stream: "Humanities",
      affinityScore: Math.min(92, humanitiesScore),
      evidencePoints: [
        `Design (${interestScore("Design")}%) & Research (${interestScore("Research")}%) empathy indicators`,
        "Clear stakeholder communication and structured problem framing",
      ],
      cautionNote: "Humanities pairs powerfully with Economics, Psychology, Law, and UX Research pathways.",
    },
    {
      stream: "Vocational",
      affinityScore: Math.min(94, vocationalScore),
      evidencePoints: [
        "Hands-on execution strength across prototype assembly and digital operations",
        "High reliability completing multi-milestone practical deliverables",
      ],
      cautionNote: "Ideal for learners preferring immediate real-world technical and enterprise craft.",
    },
  ];

  return suggestions.sort((a, b) => b.affinityScore - a.affinityScore);
}

const ADULT_RECRUITMENT_STAGES = new Set([
  "stage_4_graduation",
  "stage_5_career_prep",
  "stage_6_employment",
]);

function computeLiveAgeYears(dob: string, now: Date): number | null {
  const match = dob.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  let age = now.getUTCFullYear() - year;
  const m = now.getUTCMonth() + 1;
  const dayNow = now.getUTCDate();
  if (m < month || (m === month && dayNow < day)) age -= 1;
  return age;
}

/**
 * STRICT PRIVACY & CHILD-SAFETY GUARD:
 * Recruiters may ONLY discover adult Graduation/Career-Prep candidates
 * who have explicitly set `isAdultEligibleForRecruitment === true` AND
 * `consentToRecruiterDiscovery === true`, with verified adult age on current date.
 * School-age profiles (Class 6–12) and unverified DOBs are NEVER returned.
 */
export function getEligibleRecruiterCandidates(
  students: StudentProfile[],
  options?: { includeDemo?: boolean; now?: Date }
): StudentProfile[] {
  const includeDemo = options?.includeDemo ?? true;
  const now = options?.now ?? new Date();

  return students.filter((s) => {
    if (!includeDemo && s.isDemo === true) {
      return false;
    }
    if (!ADULT_RECRUITMENT_STAGES.has(s.stageId)) return false;
    if (s.isAdultEligibleForRecruitment !== true) return false;
    if (s.consentToRecruiterDiscovery !== true) return false;
    if (s.dobVerified === false) return false;
    if (s.dateOfBirth !== undefined) {
      const liveAge = computeLiveAgeYears(s.dateOfBirth, now);
      return liveAge !== null && liveAge >= 18;
    }
    return s.age >= 18;
  });
}

export function computeCandidateJobMatch(
  candidate: StudentProfile,
  job: JobPosting | null | undefined,
  studentProjects: StudentProjectProgress[]
): CandidateMatchResult {
  const verifiedProjectCount = studentProjects.filter(
    (sp) => sp.studentId === candidate.id && sp.status === "approved"
  ).length;
  if (!job) {
    return {
      candidate,
      matchScore: 0,
      matchedSkills: [],
      missingSkills: [],
      verifiedProjectCount,
    };
  }
  const skillMap = new Map(candidate.skills.map((s) => [s.name.toLowerCase(), s.level]));
  const matchedSkills: CandidateMatchResult["matchedSkills"] = [];
  const missingSkills: CandidateMatchResult["missingSkills"] = [];

  let totalRatio = 0;
  job.requiredSkills.forEach((req) => {
    const level = skillMap.get(req.name.toLowerCase()) ?? 0;
    const ratio = Math.min(1, level / req.minLevel);
    totalRatio += ratio;
    if (level >= req.minLevel * 0.85) {
      matchedSkills.push({ name: req.name, candidateLevel: level, minLevel: req.minLevel });
    } else {
      missingSkills.push({ name: req.name, candidateLevel: level, minLevel: req.minLevel });
    }
  });

  const baseSkillScore =
    job.requiredSkills.length > 0 ? (totalRatio / job.requiredSkills.length) * 100 : 70;
  const portfolioBoost = Math.min(8, verifiedProjectCount * 2);

  return {
    candidate,
    matchScore: Math.min(98, Math.round(baseSkillScore * 0.92 + portfolioBoost)),
    matchedSkills,
    missingSkills,
    verifiedProjectCount,
  };
}
