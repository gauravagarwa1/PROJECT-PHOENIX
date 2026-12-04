import { describe, it, expect, beforeEach } from "vitest";
import { createSeedDatabase } from "@/data/seedDatabase";
import { evaluateSubmissionDeterministic } from "@/services/aiEvaluationService";
import { PhoenixRepository } from "@/services/phoenixRepository";
import {
  computeCandidateJobMatch,
  computeCareerRecommendations,
  computeSkillGapReport,
  computeStreamEvidence,
  getEligibleRecruiterCandidates,
} from "@/services/recommendationService";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth";
import { sanitizeDatabaseForClient } from "@/lib/serverDb";

describe("PROJECT PHOENIX — Seed Integrity & Core Workflows", () => {
  it("seeds all 6 demo roles, Aarav Sharma (Class 10), and >= 25 realistic projects", () => {
    const db = createSeedDatabase();

    expect(db.accounts).toHaveLength(6);
    const roles = db.accounts.map((a) => a.role).sort();
    expect(roles).toEqual([
      "admin",
      "counsellor",
      "parent",
      "recruiter",
      "student",
      "teacher",
    ]);
    expect(db.accounts.every((a) => a.password === "Phoenix123")).toBe(true);

    expect(db.projects.length).toBeGreaterThanOrEqual(25);

    const aarav = db.students.find((s) => s.id === "stu-aarav");
    expect(aarav).toBeDefined();
    expect(aarav?.name).toBe("Aarav Sharma");
    expect(aarav?.classOrYear).toBe("Class 10");
    expect(aarav?.completedProjectsCount).toBe(8);
    expect(aarav?.isAdultEligibleForRecruitment).toBe(false);
    expect(aarav?.consentToRecruiterDiscovery).toBe(false);

    const smartWater = db.projects.find((p) => p.id === "proj-smart-water");
    expect(smartWater?.title).toBe("Smart Water Conservation System");
  });

  it("evaluates submissions deterministically with provisional flag and all 6 rubric criteria", () => {
    const db = createSeedDatabase();
    const project = db.projects.find((p) => p.id === "proj-local-commerce")!;

    const report = evaluateSubmissionDeterministic(
      project,
      {
        id: "sp-test",
        studentId: "stu-aarav",
        projectId: project.id,
        status: "submitted",
        bookmarked: false,
        deadline: "2026-12-20",
        updatedAt: new Date().toISOString(),
        completedMilestones: ["m1", "m2", "m3"],
        submission: {
          id: "sub-test",
          title: "Kirana Stock & Expiry Alert Tracker",
          summary:
            "Interviewed 2 local merchants and built a 25-SKU expiry and reorder dashboard reducing wastage by 18%.",
          approach:
            "Measured weekly dairy stockouts, applied threshold formulas, and ran edge-case error tests with shopkeepers.",
          deliverableUrl: "https://phoenix-demo.local/artifacts/kirana-v1",
          artifactNotes: "Survey log + SKU sheet",
          reflection: "Simple color-coded expiry alerts outperformed dense tables.",
          submittedAt: new Date().toISOString(),
          version: 1,
        },
      },
      db.projects
    );

    expect(report.isProvisional).toBe(true);
    expect(report.engineMode).toBe("deterministic_fallback");
    expect(report.overallScore).toBeGreaterThanOrEqual(52);
    expect(report.overallScore).toBeLessThanOrEqual(97);
    expect(Object.keys(report.criterionScores)).toHaveLength(6);
    expect(report.strengths.length).toBeGreaterThan(0);
    expect(report.improvementSuggestions.length).toBeGreaterThan(0);
    expect(report.recommendedProjectIds.length).toBe(2);
  });

  it("completes Student Submit -> AI Evaluation -> Teacher Approval -> Skill/Certificate/Parent Notification", () => {
    let db = createSeedDatabase();
    const beforeCompleted = db.students.find((s) => s.id === "stu-aarav")!.completedProjectsCount;
    const beforeCertCount = db.certificates.filter((c) => c.studentId === "stu-aarav").length;

    const submitted = PhoenixRepository.saveProjectDraftOrSubmit(db, {
      studentId: "stu-aarav",
      projectId: "proj-local-commerce",
      mode: "submit",
      payload: {
        title: "Kirana Inventory & Expiry Digital Tracker",
        summary: "Built a 25-SKU inventory workflow saving 9% monthly wastage.",
        approach: "Surveyed local kirana store, modeled reorder thresholds and expiry alerts with edge-case tests.",
        deliverableUrl: "https://phoenix-demo.local/artifacts/kirana",
        artifactNotes: "Survey summary + SKU table",
        reflection: "Merchant usability testing revealed mobile font-size needs.",
      },
    });
    db = submitted.db;
    expect(submitted.updatedProgress.status).toBe("ai_evaluated");
    expect(submitted.updatedProgress.aiReport?.isProvisional).toBe(true);

    // Teacher approves submission
    db = PhoenixRepository.reviewSubmissionAsTeacher(db, {
      studentProjectId: submitted.updatedProgress.id,
      teacherId: "tea-arjun",
      teacherName: "Arjun Kulkarni",
      decision: "approved",
      finalScore: 91,
      feedback: "Excellent real-world merchant discovery and practical model.",
    });

    const aaravAfter = db.students.find((s) => s.id === "stu-aarav")!;
    expect(aaravAfter.completedProjectsCount).toBe(beforeCompleted + 1);
    expect(aaravAfter.skills.some((sk) => sk.name === "Inventory Modeling")).toBe(true);

    const afterCertCount = db.certificates.filter((c) => c.studentId === "stu-aarav").length;
    expect(afterCertCount).toBe(beforeCertCount + 1);

    const parentNotifs = db.notifications.filter(
      (n) => n.recipientRole === "parent" && n.message.includes("Neighborhood Kirana")
    );
    expect(parentNotifs.length).toBeGreaterThan(0);

    const reviewedSp = db.studentProjects.find((sp) => sp.id === submitted.updatedProgress.id)!;
    expect(reviewedSp.status).toBe("approved");
    expect(reviewedSp.aiReport?.isProvisional).toBe(false);
  });

  it("handles Teacher Return for Revision without awarding certificate or incrementing completed count", () => {
    let db = createSeedDatabase();
    const aaravEnergy = db.studentProjects.find((sp) => sp.id === "sp-aarav-energy")!;
    const beforeCompleted = db.students.find((s) => s.id === "stu-aarav")!.completedProjectsCount;

    db = PhoenixRepository.reviewSubmissionAsTeacher(db, {
      studentProjectId: aaravEnergy.id,
      teacherId: "tea-meera",
      teacherName: "Meera Nair",
      decision: "returned",
      finalScore: 76,
      feedback: "Please apply monsoon solar derating and measured PC wattage before final approval.",
    });

    const after = db.studentProjects.find((sp) => sp.id === aaravEnergy.id)!;
    expect(after.status).toBe("returned");
    expect(db.students.find((s) => s.id === "stu-aarav")!.completedProjectsCount).toBe(beforeCompleted);
  });
});

describe("PROJECT PHOENIX — Privacy, Child-Safety & Career Engines", () => {
  it("strictly blocks all school-age minors (Class 6-12) and opted-out adults from recruiter discovery", () => {
    let db = createSeedDatabase();

    // Even if someone attempts to toggle recruiter consent on a minor, repository must block it
    db = PhoenixRepository.updateStudentProfile(db, "stu-aarav", {
      consentToRecruiterDiscovery: true,
    });
    expect(db.students.find((s) => s.id === "stu-aarav")?.consentToRecruiterDiscovery).toBe(false);

    const eligible = getEligibleRecruiterCandidates(db.students);
    expect(eligible.length).toBe(3);
    expect(eligible.every((s) => s.isAdultEligibleForRecruitment && s.consentToRecruiterDiscovery)).toBe(true);
    // Mehak Joshi opted out -> must NOT appear
    expect(eligible.some((s) => s.id === "grad-mehak-private")).toBe(false);
    // School-age students -> must NOT appear
    expect(eligible.some((s) => s.id === "stu-aarav")).toBe(false);
    expect(eligible.some((s) => s.id === "stu-ananya-6")).toBe(false);
    expect(eligible.some((s) => s.id === "stu-diya-12")).toBe(false);
  });

  it("computes Data Analyst skill gaps, career recommendations, stream evidence, and candidate match scores", () => {
    const db = createSeedDatabase();
    const aarav = db.students.find((s) => s.id === "stu-aarav")!;
    const dataAnalyst = db.careers.find((c) => c.id === "career-data-analyst")!;

    const gap = computeSkillGapReport(aarav, dataAnalyst);
    expect(gap.items.map((i) => i.skillName)).toEqual([
      "SQL",
      "Python",
      "Statistics",
      "Excel",
      "Data Visualization",
      "Critical Thinking",
    ]);
    expect(gap.readinessScore).toBeGreaterThan(0);

    const recs = computeCareerRecommendations(aarav, db.careers);
    expect(recs[0].matchPercentage).toBeGreaterThanOrEqual(recs[recs.length - 1].matchPercentage);

    const streams = computeStreamEvidence(aarav, db.studentProjects);
    expect(streams).toHaveLength(4);

    const rohan = db.students.find((s) => s.id === "grad-rohan")!;
    const job = db.jobs.find((j) => j.id === "job-novapay-da")!;
    const jobMatch = computeCandidateJobMatch(rohan, job, db.studentProjects);
    expect(jobMatch.matchScore).toBeGreaterThanOrEqual(80);
  });

  it("validates JSON import/export and safely rejects malformed JSON", () => {
    const db = createSeedDatabase();
    const json = PhoenixRepository.exportDatabaseJson(db);
    const okRes = PhoenixRepository.importDatabaseJson(json);
    expect(okRes.ok).toBe(true);

    const badJson = PhoenixRepository.importDatabaseJson("{not valid json");
    expect(badJson.ok).toBe(false);

    const badSchema = PhoenixRepository.importDatabaseJson(JSON.stringify({ hello: "world" }));
    expect(badSchema.ok).toBe(false);
  });
});

describe("PROJECT PHOENIX — LocalStorage Recovery & Anti-Duplicate Seeding", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };
  });

  it("seeds once without duplicates and recovers safely from corrupted storage", () => {
    const first = PhoenixRepository.loadDatabase();
    const count = first.projects.length;
    const second = PhoenixRepository.loadDatabase();
    expect(second.projects.length).toBe(count);

    // Corrupt localStorage intentionally
    window.localStorage.setItem("phoenix_ecosystem_db_v1", "CORRUPTED{{{JSON");
    const recovered = PhoenixRepository.loadDatabase();
    expect(recovered.projects.length).toBe(count);
    expect(recovered.students.some((s) => s.id === "stu-aarav")).toBe(true);
  });
});

describe("PROJECT PHOENIX — Real-World Auth, Signed Cookies & Sanitization", () => {
  it("hashes passwords with scrypt salts and verifies/rejects accurately", () => {
    const hash = hashPassword("StrongPass2026!");
    expect(hash.includes(":")).toBe(true);
    expect(verifyPassword("StrongPass2026!", hash)).toBe(true);
    expect(verifyPassword("WrongPass!", hash)).toBe(false);
  });

  it("signs and verifies HMAC session tokens and rejects tampered tokens", () => {
    const token = signSessionToken({
      accountId: "acc-real-1",
      role: "student",
      email: "riya@school.edu",
      name: "Riya",
      linkedProfileId: "stu-real-1",
      isDemo: false,
    });
    const decoded = verifySessionToken(token);
    expect(decoded?.email).toBe("riya@school.edu");
    expect(decoded?.role).toBe("student");

    const tampered = `${token.slice(0, -3)}xyz`;
    expect(verifySessionToken(tampered)).toBeNull();
  });

  it("strips password and passwordHash before sending DB to browser clients", () => {
    const db = createSeedDatabase();
    db.accounts[0].passwordHash = hashPassword("Secret123");
    const safe = sanitizeDatabaseForClient(db);
    expect(safe.accounts.every((a) => a.passwordHash === undefined && a.password === undefined)).toBe(
      true
    );
  });
});
