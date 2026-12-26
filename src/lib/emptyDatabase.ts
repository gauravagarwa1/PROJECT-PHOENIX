import {
  SEED_CAREERS,
  SEED_COMPANIES,
  SEED_MENTORS,
  SEED_SPECIALIZATIONS,
} from "@/data/seedCatalog";
import { SEED_PROJECTS } from "@/data/seedProjects";
import { PhoenixDatabase } from "@/types/phoenix";

/**
 * Clean client-initial skeleton containing ONLY public curriculum/reference catalogs.
 * Never imports `seedDatabase.ts` so demo passwords, seed student records, and
 * confidential counsellor notes are never bundled into browser JS chunks.
 */
export function createClientInitialDatabase(): PhoenixDatabase {
  return {
    version: 1,
    revision: 0,
    seededAt: "2026-12-01T10:30:00.000Z",
    accounts: [],
    students: [],
    teachers: [],
    parents: [],
    counsellors: [],
    projects: SEED_PROJECTS,
    studentProjects: [],
    certificates: [],
    careers: SEED_CAREERS,
    specializations: SEED_SPECIALIZATIONS,
    companies: SEED_COMPANIES,
    mentors: SEED_MENTORS,
    mentorshipRequests: [],
    jobs: [],
    applications: [],
    interviews: [],
    guidanceMeetings: [],
    careerPrep: [],
    notifications: [],
    revokedSessions: [],
    passwordResets: [],
    guardianInvites: [],
    parentTeacherMessages: [],
    consentRecords: [],
    auditLogs: [],
  };
}
