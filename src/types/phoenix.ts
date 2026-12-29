export type UserRole =
  | "student"
  | "teacher"
  | "parent"
  | "counsellor"
  | "admin"
  | "recruiter";

export type AcademicStageId =
  | "stage_1_6_8"
  | "stage_2_9_10"
  | "stage_3_11_12"
  | "stage_4_graduation"
  | "stage_5_career_prep"
  | "stage_6_employment";

export type StreamType = "Science" | "Commerce" | "Humanities" | "Vocational" | "Undecided";

export type DomainName =
  | "Science"
  | "Mathematics"
  | "Technology"
  | "Business"
  | "Healthcare awareness"
  | "Environment"
  | "Engineering"
  | "Design"
  | "Research"
  | "Communication"
  | "Creativity"
  | "Social innovation"
  | "Finance"
  | "Public policy";

export type ProjectDifficulty = "Beginner" | "Intermediate" | "Advanced" | "Industry";

export type ProjectWorkflowStatus =
  | "not_started"
  | "in_progress"
  | "draft"
  | "submitted"
  | "ai_evaluated"
  | "returned"
  | "approved";

export interface DemoAccount {
  id: string;
  email: string;
  password?: string; // Seeded demo convenience only; real accounts use passwordHash
  passwordHash?: string; // scrypt salted hash (`salt:hash`)
  isDemo?: boolean;
  isActive?: boolean;
  emailVerified?: boolean;
  role: UserRole;
  name: string;
  title: string;
  avatarInitials: string;
  linkedProfileId: string;
  institution?: string;
  institutionId?: string;
  companyId?: string;
  createdAt?: string;
  sessionGeneration?: number;
  passwordUpdatedAt?: string;
}

export interface RubricCriterion {
  key:
    | "creativity"
    | "problemSolving"
    | "practicalImplementation"
    | "researchQuality"
    | "communication"
    | "subjectKnowledge";
  label: string;
  weight: number;
  description: string;
}

export interface ProjectMilestone {
  id: string;
  title: string;
  description: string;
}

export interface ProjectDefinition {
  id: string;
  title: string;
  shortDescription: string;
  description: string;
  stageId: AcademicStageId;
  academicLevel: string; // e.g., "Class 6-8", "Class 9-10", "Class 11-12 (Science)", "Graduation (CS)"
  stream?: StreamType;
  degreeTrack?: string;
  domain: DomainName;
  difficulty: ProjectDifficulty;
  estimatedHours: number;
  realWorldProblem: string;
  learningObjectives: string[];
  skills: string[];
  instructions: string[];
  milestones: ProjectMilestone[];
  submissionRequirements: string[];
  rubric: RubricCriterion[];
  defaultDeadlineDays: number;
  isIndustryChallenge?: boolean;
  companyName?: string;
  featured?: boolean;
  institution?: string;
  institutionId?: string;
  isGlobalCatalog?: boolean;
}

export interface CriterionScores {
  creativity: number;
  problemSolving: number;
  practicalImplementation: number;
  researchQuality: number;
  communication: number;
  subjectKnowledge: number;
}

export interface AIEvaluationHistoryEntry {
  version: number;
  evaluatedAt: string;
  overallScore: number;
  provider: string;
  modelName?: string;
  rationale: string;
}

export interface AIEvaluationReport {
  id: string;
  submissionId: string;
  evaluatedAt: string;
  overallScore: number; // 0 - 100
  criterionScores: CriterionScores;
  strengths: string[];
  weaknesses: string[];
  identifiedMistakes: string[];
  improvementSuggestions: string[];
  recommendedProjectIds: string[];
  isProvisional: boolean; // True until teacher finalizes
  engineMode: "deterministic_fallback" | "deterministic_demo" | "live_ai";
  provider?: string;
  modelName?: string;
  evaluationVersion?: number;
  rationale?: string;
  history?: AIEvaluationHistoryEntry[];
  summary: string;
}

export interface StudentProjectProgress {
  id: string;
  studentId: string;
  projectId: string;
  status: ProjectWorkflowStatus;
  bookmarked: boolean;
  assignedByTeacherId?: string;
  assignedNote?: string;
  deadline: string;
  startedAt?: string;
  updatedAt: string;
  completedMilestones: string[];
  submission?: {
    id: string;
    title: string;
    summary: string;
    approach: string;
    deliverableUrl: string;
    artifactNotes: string;
    reflection: string;
    submittedAt: string;
    version: number;
  };
  aiReport?: AIEvaluationReport;
  teacherReview?: {
    teacherId: string;
    teacherName: string;
    reviewedAt: string;
    finalScore: number;
    adjustedScores?: CriterionScores;
    feedback: string;
    decision: "approved" | "returned";
  };
}

export interface SkillRecord {
  name: string;
  category: "Technical" | "Analytical" | "Creative" | "Business" | "Communication" | "Domain";
  level: number; // 0 - 100
  verifiedCount: number; // number of approved projects verifying this skill
  lastUpdated: string;
}

export interface InterestRecord {
  domain: DomainName;
  score: number; // 0 - 100
  projectsCompleted: number;
  trend: "rising" | "steady" | "emerging";
}

export interface StudentTimelineEvent {
  id: string;
  date: string;
  stageId: AcademicStageId;
  title: string;
  description: string;
  type: "project" | "skill" | "assessment" | "certificate" | "counselling" | "career";
}

export interface CertificateRecord {
  id: string;
  studentId: string;
  title: string;
  issuer: string;
  issueDate: string;
  stageLabel: string;
  projectTitle?: string;
  skillsVerified: string[];
  credentialCode: string;
  type: "academic" | "industry" | "excellence";
}

export interface StudentProfile {
  id: string;
  name: string;
  email: string;
  rollNumber?: string;
  classOrYear: string; // e.g. "Class 10", "Class 6", "B.Tech Year 4"
  section?: string;
  stageId: AcademicStageId;
  age: number;
  isAdultEligibleForRecruitment: boolean; // Strictly false for Class 6-12!
  consentToRecruiterDiscovery: boolean; // Explicit opt-in for Stage 4/5/6 adults
  dateOfBirth?: string; // ISO YYYY-MM-DD when provided for live server-side age verification
  dobVerified?: boolean; // Explicit false blocks adult eligibility even if age/DOB exists
  isDemo?: boolean;
  institution: string;
  institutionId?: string;
  stream?: StreamType;
  degree?: string;
  specialization?: string;
  bio: string;
  location: string;
  parentId?: string;
  teacherIds: string[];
  counsellorId?: string;
  interests: InterestRecord[];
  skills: SkillRecord[];
  completedProjectsCount: number;
  overallProgress: number; // 0 - 100
  streakDays: number;
  badges: string[];
  timeline: StudentTimelineEvent[];
  needsGuidance?: boolean;
  guidanceReason?: string;
  privateCounsellorNotes?: string; // NEVER shown in Parent or Recruiter portals
  resumeHeadline?: string;
  targetCareerId?: string;
}

export interface TeacherProfile {
  id: string;
  name: string;
  email: string;
  department: string;
  classesHandled: string[];
  institution: string;
  institutionId?: string;
  bio: string;
}

export interface ParentProfile {
  id: string;
  name: string;
  email: string;
  relation: string;
  childStudentId: string;
}

export interface CounsellorProfile {
  id: string;
  name: string;
  email: string;
  specialization: string;
  institution: string;
  institutionId?: string;
}

export interface CareerPathway {
  id: string;
  title: string;
  category:
    | "Technology"
    | "Healthcare"
    | "Engineering"
    | "Business"
    | "Finance"
    | "Research"
    | "Design"
    | "Environment"
    | "Education"
    | "Social sciences"
    | "Public service";
  overview: string;
  averageGrowthOutlook: string;
  requiredSkills: { name: string; targetLevel: number }[];
  educationPathways: string[];
  relatedDomains: DomainName[];
  relatedProjectIds: string[];
  developmentRecommendations: string[];
  sampleRoles: string[];
}

export interface HigherEdSpecialization {
  id: string;
  degree: string;
  category: "Technical" | "Business" | "Science" | "Humanities" | "Professional";
  specialization: string;
  overview: string;
  relatedDomains: DomainName[];
  relevantProjectIds: string[];
  requiredSkills: string[];
  learningRecommendations: string[];
  careerOutcomes: string[];
}

export interface IndustryCompany {
  id: string;
  name: string;
  industry: string;
  location: string;
  tagline: string;
  description: string;
  verifiedPartner: boolean;
}

export interface MentorProfile {
  id: string;
  name: string;
  role: string;
  companyId: string;
  companyName: string;
  expertise: string[];
  bio: string;
  availability: string;
}

export interface MentorshipRequest {
  id: string;
  studentId: string;
  mentorId: string;
  topic: string;
  message: string;
  status: "pending" | "accepted" | "completed";
  createdAt: string;
}

export interface JobPosting {
  id: string;
  companyId: string;
  companyName: string;
  recruiterProfileId?: string;
  createdByAccountId?: string;
  title: string;
  location: string;
  workMode: "Hybrid" | "Remote" | "On-site";
  employmentType: "Full-time" | "Graduate Trainee" | "Internship-to-Hire";
  salaryBand: string;
  description: string;
  requiredSkills: { name: string; minLevel: number }[];
  eligibleDegrees: string[];
  status: "open" | "paused" | "closed";
  createdAt: string;
}

export type ApplicationStatus =
  | "applied"
  | "under_review"
  | "shortlisted"
  | "interview_scheduled"
  | "offer_extended"
  | "declined"
  | "Consent Withdrawn";

export interface JobApplication {
  id: string;
  jobId: string;
  candidateId: string;
  status: ApplicationStatus;
  matchScore: number;
  appliedAt: string;
  updatedAt: string;
  coverNote: string;
  recruiterNotes?: string;
}

export interface InterviewRecord {
  id: string;
  applicationId: string;
  jobId: string;
  candidateId: string;
  companyName: string;
  jobTitle: string;
  scheduledFor: string;
  mode: "Video Panel" | "Technical Assessment" | "Portfolio Walkthrough";
  interviewer: string;
  status: "scheduled" | "completed" | "rescheduled" | "Consent Withdrawn";
  notes?: string;
}

export interface GuidanceMeeting {
  id: string;
  studentId: string;
  counsellorId: string;
  title: string;
  scheduledDate: string;
  focusArea: string;
  status: "scheduled" | "completed";
  summaryNotes?: string;
}

export interface CareerPrepProgress {
  studentId: string;
  completedAssessments: string[];
  completedMockInterviews: number;
  aptitudeScore: number;
  communicationScore: number;
  resumeUpdatedAt?: string;
  resumeSummary?: string;
  completedCourseIds: string[];
}

export interface NotificationItem {
  id: string;
  recipientRole: UserRole | "all";
  recipientProfileId?: string;
  title: string;
  message: string;
  category:
    | "assignment"
    | "submission"
    | "evaluation"
    | "feedback"
    | "counselling"
    | "career"
    | "recruitment"
    | "interview"
    | "security";
  createdAt: string;
  read: boolean;
  actionHref?: string;
}

export interface RevokedSessionRecord {
  jti: string;
  userId: string;
  revokedAt: string;
  expiresAt: string;
}

export interface ConsentRecord {
  id: string;
  studentId: string;
  consentType: "recruiter_discovery" | "portfolio_share";
  granted: boolean;
  actorUserId: string;
  recordedAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string;
  actorRole: UserRole | "system" | "anonymous";
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface PasswordResetRecord {
  id: string;
  accountId: string;
  email: string;
  tokenHash?: string;
  expiresAt: string;
  usedAt?: string;
  createdAt: string;
  deliveryMethod: "email" | "admin_assisted" | "dev_local";
}

export interface EmailVerificationRecord {
  id: string;
  accountId: string;
  email: string;
  tokenHash: string;
  expiresAt: string;
  usedAt?: string;
  createdAt: string;
}

export interface GuardianInviteRecord {
  id: string;
  studentId: string;
  studentEmail: string;
  studentName: string;
  institution: string;
  institutionId?: string;
  codeHash?: string;
  expiresAt: string;
  usedAt?: string;
  usedByParentId?: string;
  createdByUserId: string;
  createdByRole: UserRole;
  createdAt: string;
}

export interface ParentTeacherMessage {
  id: string;
  studentId: string;
  studentName: string;
  parentId: string;
  parentName: string;
  teacherId: string;
  teacherName: string;
  senderRole: "parent" | "teacher";
  subject: string;
  message: string;
  createdAt: string;
  readByTeacher: boolean;
  readByParent: boolean;
}

export interface PhoenixDatabase {
  version: number;
  revision?: number;
  updatedAt?: string;
  seededAt: string;
  accounts: DemoAccount[];
  students: StudentProfile[];
  teachers: TeacherProfile[];
  parents: ParentProfile[];
  counsellors: CounsellorProfile[];
  projects: ProjectDefinition[];
  studentProjects: StudentProjectProgress[];
  certificates: CertificateRecord[];
  careers: CareerPathway[];
  specializations: HigherEdSpecialization[];
  companies: IndustryCompany[];
  mentors: MentorProfile[];
  mentorshipRequests: MentorshipRequest[];
  jobs: JobPosting[];
  applications: JobApplication[];
  interviews: InterviewRecord[];
  guidanceMeetings: GuidanceMeeting[];
  careerPrep: CareerPrepProgress[];
  notifications: NotificationItem[];
  revokedSessions?: RevokedSessionRecord[];
  passwordResets?: PasswordResetRecord[];
  emailVerifications?: EmailVerificationRecord[];
  guardianInvites?: GuardianInviteRecord[];
  parentTeacherMessages?: ParentTeacherMessage[];
  consentRecords?: ConsentRecord[];
  auditLogs?: AuditLogRecord[];
}
