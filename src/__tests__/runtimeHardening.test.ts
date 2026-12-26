import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { hashPassword, signSessionToken } from "@/lib/auth";
import { canAccessStudentRecord, scopeDatabaseForActor } from "@/lib/authorization";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import {
  checkAndRecordDistributedRateLimit,
  clearDistributedRateLimitBuckets,
  extractClientIp,
  resetAllRateLimitsForTests,
} from "@/lib/rateLimit";
import {
  clearServerDbCacheForTests,
  DatabasePersistenceError,
  mutateServerDbWithConcurrency,
  readServerDb,
  resetServerDb,
  RevisionConflictError,
  writeServerDb,
} from "@/lib/serverDb";
import { computeCandidateJobMatch, getEligibleRecruiterCandidates } from "@/services/recommendationService";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as resetPasswordPost } from "@/app/api/auth/reset-password/route";
import { POST as guardianInvitePost } from "@/app/api/auth/guardian-invite/route";
import { POST as adminResetLinkPost } from "@/app/api/auth/admin-reset-link/route";
import { GET as candidatesGet } from "@/app/api/candidates/route";
import { GET as phoenixGet, POST as phoenixPost } from "@/app/api/phoenix/route";

function makeReq(
  url: string,
  options?: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): NextRequest {
  const headers = new Headers(options?.headers);
  if (options?.token) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new NextRequest(url, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Runtime Security, Concurrency, Distributed Rate-Limit & Privacy Hardening", () => {
  const envBackup = { ...process.env };

  beforeEach(async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";
    process.env.PHOENIX_AUTH_SECRET = "runtime-hardening-test-secret-32-chars-min";
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    await resetServerDb();
  });

  afterEach(() => {
    process.env = { ...envBackup };
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("A1: detects concurrent revision conflicts via local storage and Supabase CAS/RPC", async () => {
    const firstRead = await readServerDb();
    const secondRead = await readServerDb();
    expect(firstRead.revision).toBe(secondRead.revision);

    // First writer commits cleanly
    const committed = await writeServerDb({
      ...firstRead,
      students: firstRead.students.map((s) =>
        s.id === "stu-aarav" ? { ...s, bio: "Updated first" } : s
      ),
    });
    expect(committed.revision).toBe((firstRead.revision ?? 0) + 1);

    // Second writer with stale revision must be rejected with RevisionConflictError
    await expect(
      writeServerDb({
        ...secondRead,
        students: secondRead.students.map((s) =>
          s.id === "stu-aarav" ? { ...s, bio: "Stale overwrite attempt" } : s
        ),
      })
    ).rejects.toBeInstanceOf(RevisionConflictError);

    // Verify Supabase RPC conflict path also raises RevisionConflictError
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://cas-test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    clearServerDbCacheForTests();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/rest/v1/rpc/write_phoenix_state_if_revision")) {
          return new Response(
            JSON.stringify([{ applied: false, current_revision: 99 }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    await expect(
      writeServerDb({ ...secondRead, revision: 3 }, { expectedRevision: 3 })
    ).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it("A2: mutateServerDbWithConcurrency retries cleanly once on conflict without duplicating audits, and /api/phoenix returns 409 when exhausted", async () => {
    const db = await readServerDb();
    let forcedFirstConflict = true;

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://retry-test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    clearServerDbCacheForTests();

    let stored = { ...db, revision: 5 };
    const auditIdsWritten: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(
            JSON.stringify({ payload: stored, revision: stored.revision }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/rpc/write_phoenix_state_if_revision")) {
          if (forcedFirstConflict) {
            forcedFirstConflict = false;
            stored = { ...stored, revision: 6 };
            return new Response(
              JSON.stringify([{ applied: false, current_revision: 6 }]),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            p_expected_revision: number;
            p_next_revision: number;
            p_payload: typeof stored;
          };
          if (body.p_expected_revision !== stored.revision) {
            return new Response(
              JSON.stringify([{ applied: false, current_revision: stored.revision }]),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          stored = body.p_payload;
          return new Response(
            JSON.stringify([{ applied: true, current_revision: stored.revision }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/audit_logs") && (method === "POST" || method === "PATCH")) {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as { id?: string };
          if (parsed.id) auditIdsWritten.push(parsed.id);
          return new Response(JSON.stringify([parsed]), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const tx = await mutateServerDbWithConcurrency((fresh) => {
      const uniqueAuditId = `aud-retry-${fresh.revision}`;
      return {
        result: fresh.revision,
        nextDb: {
          ...fresh,
          auditLogs: [
            {
              id: uniqueAuditId,
              actorUserId: "acc-student",
              actorRole: "student",
              action: "CONCURRENCY_TEST",
              targetType: "student",
              targetId: "stu-aarav",
              createdAt: new Date().toISOString(),
            },
            ...(fresh.auditLogs ?? []),
          ],
        },
      };
    });

    expect(tx.result).toBe(6);
    expect(tx.db.revision).toBe(7);
    // Conflicted first attempt must never emit a duplicate audit record
    expect(auditIdsWritten).toEqual(["aud-retry-6"]);

    // Exhausted conflict on /api/phoenix returns HTTP 409 Conflict
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(
            JSON.stringify({ payload: stored, revision: stored.revision }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/rpc/write_phoenix_state_if_revision")) {
          return new Response(
            JSON.stringify([{ applied: false, current_revision: 999 }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );
    clearServerDbCacheForTests();

    const adminToken = signSessionToken({
      accountId: "acc-admin",
      role: "admin",
      email: "admin@phoenix.demo",
      name: "Vikram Sen",
      linkedProfileId: "adm-vikram",
      isDemo: true,
    });
    const conflictRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: adminToken,
        body: {
          action: "update_student_profile",
          studentId: "stu-aarav",
          patch: { bio: "Concurrent edit" },
        },
      })
    );
    expect(conflictRes.status).toBe(409);
  });

  it("B: prevents x-forwarded-for spoofing in production, enforces PostgreSQL distributed rate limits across forgot/reset/guardian-invite, and hashes rate keys", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.PHOENIX_TRUST_PROXY_HEADERS;

    const spoofedReq = makeReq("http://localhost/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    expect(extractClientIp(spoofedReq)).toBe("untrusted-proxy");

    const vercelReq = makeReq("http://localhost/api/auth/login", {
      headers: {
        "x-vercel-forwarded-for": "203.0.113.55",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    expect(extractClientIp(vercelReq)).toBe("203.0.113.55");

    // Distributed RPC limiter blocks when RPC returns allowed: false and resets on clear
    process.env.SUPABASE_URL = "https://rl-test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    let rpcHits = 0;
    const seenBucketKeys: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/rest/v1/rpc/check_and_record_rate_limit")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            p_bucket_key: string;
            p_max_attempts: number;
          };
          seenBucketKeys.push(body.p_bucket_key);
          rpcHits += 1;
          const allowed = rpcHits <= body.p_max_attempts;
          return new Response(
            JSON.stringify([
              {
                allowed,
                remaining: Math.max(0, body.p_max_attempts - rpcHits),
                retry_after_seconds: allowed ? 0 : 900,
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/rpc/reset_rate_limit_bucket")) {
          rpcHits = 0;
          return new Response(JSON.stringify(null), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const first = await checkAndRecordDistributedRateLimit("forgot_password", "user@school.org", {
      maxAttempts: 2,
      consume: true,
    });
    const second = await checkAndRecordDistributedRateLimit("forgot_password", "user@school.org", {
      maxAttempts: 2,
      consume: true,
    });
    const third = await checkAndRecordDistributedRateLimit("forgot_password", "user@school.org", {
      maxAttempts: 2,
      consume: true,
    });
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    // Bucket keys are SHA-256 hex digests, never raw user email addresses
    expect(seenBucketKeys.every((k) => /^[a-f0-9]{64}$/.test(k) && !k.includes("user@school.org"))).toBe(
      true
    );

    await clearDistributedRateLimitBuckets("forgot_password", ["user@school.org"]);
    const afterClear = await checkAndRecordDistributedRateLimit(
      "forgot_password",
      "user@school.org",
      { maxAttempts: 2, consume: true }
    );
    expect(afterClear.allowed).toBe(true);

    // Endpoint-level 429 enforcement on guardian-invite, forgot-password & reset-password
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    resetAllRateLimitsForTests();
    await resetServerDb();

    const db = await readServerDb();
    const stuToken = signSessionToken({
      accountId: db.accounts.find((a) => a.linkedProfileId === "stu-aarav")!.id,
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });

    for (let i = 0; i < 10; i++) {
      const res = await guardianInvitePost(
        makeReq("http://localhost/api/auth/guardian-invite", {
          method: "POST",
          token: stuToken,
          headers: { "x-forwarded-for": "198.51.100.200" },
          body: {},
        })
      );
      expect(res.status).toBe(200);
    }
    const blockedInvite = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: stuToken,
        headers: { "x-forwarded-for": "198.51.100.200" },
        body: {},
      })
    );
    expect(blockedInvite.status).toBe(429);

    for (let i = 0; i < 5; i++) {
      await forgotPasswordPost(
        makeReq("http://localhost/api/auth/forgot-password", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.201" },
          body: { email: `nobody${i}@school.org` },
        })
      );
      await resetPasswordPost(
        makeReq("http://localhost/api/auth/reset-password", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.202" },
          body: { token: "a".repeat(48), password: "StrongPassword1" },
        })
      );
    }
    const blockedForgot = await forgotPasswordPost(
      makeReq("http://localhost/api/auth/forgot-password", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.201" },
        body: { email: "nobody99@school.org" },
      })
    );
    const blockedReset = await resetPasswordPost(
      makeReq("http://localhost/api/auth/reset-password", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.202" },
        body: { token: "a".repeat(48), password: "StrongPassword1" },
      })
    );
    expect(blockedForgot.status).toBe(429);
    expect(blockedReset.status).toBe(429);
  });

  it("C: fails closed (503 / DatabasePersistenceError) on demo login, cross-tenant admin reset, and writeServerDb audit failures", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://audit-fail.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    process.env.PHOENIX_ENABLE_DEMO_SHOWCASE = "true";
    clearServerDbCacheForTests();

    const seed = createSeedDatabase();
    const multiTenantDb = {
      ...seed,
      accounts: [
        ...seed.accounts,
        {
          id: "acc-adm-a",
          name: "Admin Alpha",
          email: "adm.a@alpha.edu",
          avatarInitials: "AA",
          role: "admin" as const,
          linkedProfileId: "adm-a",
          title: "Principal",
          institution: "Alpha Academy",
          isDemo: false,
          isActive: true,
        },
        {
          id: "acc-stu-b",
          name: "Student Beta",
          email: "stu.b@beta.edu",
          avatarInitials: "SB",
          role: "student" as const,
          linkedProfileId: "stu-b",
          title: "Student",
          institution: "Beta School",
          isDemo: false,
          isActive: true,
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(
            JSON.stringify({ payload: multiTenantDb, revision: 12 }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/rpc/write_phoenix_state_if_revision")) {
          return new Response(
            JSON.stringify([{ applied: true, current_revision: 13 }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/audit_logs") && (method === "POST" || method === "PATCH")) {
          return new Response(
            JSON.stringify({ message: "audit_logs unavailable" }),
            { status: 500, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    // 1. writeServerDb fails closed when audit_logs upsert errors
    await expect(
      writeServerDb({
        ...multiTenantDb,
        revision: 12,
        auditLogs: [
          {
            id: "aud-fail-test",
            actorUserId: "acc-adm-a",
            actorRole: "admin",
            action: "TEST_AUDIT",
            targetType: "account",
            createdAt: new Date().toISOString(),
          },
          ...(multiTenantDb.auditLogs ?? []),
        ],
      })
    ).rejects.toBeInstanceOf(DatabasePersistenceError);

    // 2. Demo login fails closed with 503 if audit_logs persistence fails
    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH = "true";
    const demoLoginRes = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { quickDemoRole: "student" },
      })
    );
    expect(demoLoginRes.status).toBe(503);

    // 3. Cross-tenant admin-reset-link fails closed with 503 if security audit log fails to persist
    const admAToken = signSessionToken({
      accountId: "acc-adm-a",
      role: "admin",
      email: "adm.a@alpha.edu",
      name: "Admin Alpha",
      linkedProfileId: "adm-a",
      isDemo: false,
    });
    const crossAuditFailRes = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: admAToken,
        body: { accountId: "acc-stu-b" },
      })
    );
    expect(crossAuditFailRes.status).toBe(503);
  });

  it("D & E: enforces admin cross-institution isolation, recruiter company isolation, live DOB eligibility, and Consent Withdrawn redaction", async () => {
    const baseDb = await readServerDb();
    const today = new Date();
    const adultTurning18Today = `${today.getUTCFullYear() - 18}-${String(
      today.getUTCMonth() + 1
    ).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const minor17y364d = `${tomorrow.getUTCFullYear() - 18}-${String(
      tomorrow.getUTCMonth() + 1
    ).padStart(2, "0")}-${String(tomorrow.getUTCDate()).padStart(2, "0")}`;

    const seededPasswordHash = hashPassword("StrongPass123!");
    await writeServerDb(
      {
        ...baseDb,
        accounts: [
          ...baseDb.accounts,
          {
            id: "acc-admin-inst-b",
            name: "Admin Beta",
            email: "admin@beta.edu",
            avatarInitials: "AB",
            passwordHash: seededPasswordHash,
            role: "admin",
            linkedProfileId: "adm-beta",
            title: "Principal",
            institution: "Beta Academy",
            isDemo: false,
            isActive: true,
          },
          {
            id: "acc-rec-a",
            name: "Recruiter Alpha",
            email: "rec@alpha-corp.com",
            avatarInitials: "RA",
            passwordHash: seededPasswordHash,
            role: "recruiter",
            linkedProfileId: "rec-alpha",
            title: "Talent Lead",
            institution: "Alpha Corp",
            isDemo: false,
            isActive: true,
          },
          {
            id: "acc-rec-b",
            name: "Recruiter Beta",
            email: "rec@beta-corp.com",
            avatarInitials: "RB",
            passwordHash: seededPasswordHash,
            role: "recruiter",
            linkedProfileId: "rec-beta",
            title: "Talent Lead",
            institution: "Beta Corp",
            isDemo: false,
            isActive: true,
          },
          {
            id: "acc-stu-adult-consent",
            name: "Aditi Verified",
            email: "aditi@alpha.edu",
            avatarInitials: "AV",
            passwordHash: seededPasswordHash,
            role: "student",
            linkedProfileId: "stu-aditi-18",
            title: "B.Tech Graduate",
            institution: "Alpha Institute",
            isDemo: false,
            isActive: true,
          },
        ],
        students: [
          ...baseDb.students,
          {
            id: "stu-alpha-school",
            name: "Alpha Student",
            email: "alpha.stu@alpha.edu",
            classOrYear: "Class 10",
            stageId: "stage_2_9_10",
            age: 15,
            isAdultEligibleForRecruitment: false,
            consentToRecruiterDiscovery: false,
            institution: "Alpha Institute",
            bio: "School learner",
            location: "Assam",
            teacherIds: [],
            interests: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 20,
            streakDays: 1,
            badges: [],
            timeline: [],
          },
          {
            id: "stu-aditi-18",
            name: "Aditi Verified",
            email: "aditi@alpha.edu",
            classOrYear: "B.Tech Year 4",
            stageId: "stage_5_career_prep",
            age: 18,
            dateOfBirth: adultTurning18Today,
            dobVerified: true,
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
            institution: "Alpha Institute",
            degree: "B.Tech CSE",
            bio: "Turned 18 today",
            location: "Guwahati",
            teacherIds: [],
            interests: [
              { domain: "Technology", score: 85, projectsCompleted: 2, trend: "rising" },
            ],
            skills: [
              {
                name: "TypeScript",
                category: "Technical",
                level: 88,
                verifiedCount: 2,
                lastUpdated: "2026-12-01",
              },
            ],
            completedProjectsCount: 2,
            overallProgress: 80,
            streakDays: 5,
            badges: [],
            timeline: [],
          },
          {
            id: "stu-almost-18",
            name: "Stale Age Minor",
            email: "almost18@alpha.edu",
            classOrYear: "B.Tech Year 1",
            stageId: "stage_4_graduation",
            age: 18, // Stale static flag says 18, but live DOB is 17y 364d
            dateOfBirth: minor17y364d,
            dobVerified: true,
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
            institution: "Alpha Institute",
            bio: "Minor by DOB",
            location: "Assam",
            teacherIds: [],
            interests: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 10,
            streakDays: 0,
            badges: [],
            timeline: [],
          },
          {
            id: "stu-unverified-dob",
            name: "Unverified Adult",
            email: "unverified@alpha.edu",
            classOrYear: "B.Tech Year 4",
            stageId: "stage_5_career_prep",
            age: 22,
            dateOfBirth: "2004-01-01",
            dobVerified: false,
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
            institution: "Alpha Institute",
            bio: "Unverified DOB",
            location: "Assam",
            teacherIds: [],
            interests: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 10,
            streakDays: 0,
            badges: [],
            timeline: [],
          },
          {
            id: "stu-demo-adult",
            name: "Demo Candidate",
            email: "demo.cand@alpha.edu",
            classOrYear: "Graduate",
            stageId: "stage_6_employment",
            age: 24,
            dateOfBirth: "2002-01-01",
            dobVerified: true,
            isDemo: true,
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
            institution: "Demo Institute",
            bio: "Demo only",
            location: "India",
            teacherIds: [],
            interests: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 50,
            streakDays: 0,
            badges: [],
            timeline: [],
          },
        ],
        jobs: [
          ...baseDb.jobs,
          {
            id: "job-alpha-1",
            companyId: "comp-alpha",
            companyName: "Alpha Corp",
            recruiterProfileId: "rec-alpha",
            createdByAccountId: "acc-rec-a",
            title: "Junior Backend Engineer",
            location: "Guwahati",
            workMode: "Hybrid",
            employmentType: "Full-time",
            salaryBand: "6 LPA",
            requiredSkills: [{ name: "TypeScript", minLevel: 70 }],
            eligibleDegrees: ["B.Tech CSE"],
            description: "Build APIs",
            status: "open",
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        applications: [
          ...baseDb.applications,
          {
            id: "app-aditi-1",
            jobId: "job-alpha-1",
            candidateId: "stu-aditi-18",
            status: "shortlisted",
            matchScore: 88,
            appliedAt: "2026-12-10T00:00:00.000Z",
            updatedAt: "2026-12-10T00:00:00.000Z",
            coverNote: "Sensitive cover note about portfolio",
            recruiterNotes: "Internal recruiter note",
          },
        ],
        interviews: [
          ...baseDb.interviews,
          {
            id: "int-aditi-1",
            applicationId: "app-aditi-1",
            jobId: "job-alpha-1",
            candidateId: "stu-aditi-18",
            companyName: "Alpha Corp",
            jobTitle: "Junior Backend Engineer",
            scheduledFor: "2026-12-29T10:00:00.000Z",
            mode: "Portfolio Walkthrough",
            interviewer: "Priya Sen",
            status: "scheduled",
            notes: "Discuss API design",
          },
        ],
      },
      { forceOverwrite: true, strictAudit: false }
    );

    // 1. Institution B admin CANNOT edit Institution A student
    const betaAdminToken = signSessionToken({
      accountId: "acc-admin-inst-b",
      role: "admin",
      email: "admin@beta.edu",
      name: "Admin Beta",
      linkedProfileId: "adm-beta",
      isDemo: false,
    });
    const crossTenantEdit = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: betaAdminToken,
        body: {
          action: "update_student_profile",
          studentId: "stu-alpha-school",
          patch: { bio: "Tampered across institutions" },
        },
      })
    );
    expect(crossTenantEdit.status).toBe(403);

    // 2. Recruiter B CANNOT modify Recruiter A's job application (cross-company IDOR check)
    const recBToken = signSessionToken({
      accountId: "acc-rec-b",
      role: "recruiter",
      email: "rec@beta-corp.com",
      name: "Recruiter Beta",
      linkedProfileId: "rec-beta",
      isDemo: false,
    });
    const crossCompanyApp = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recBToken,
        body: {
          action: "update_application",
          jobId: "job-alpha-1",
          candidateId: "stu-aditi-18",
          matchScore: 88,
          status: "declined",
          coverNote: "Cross-company sabotage",
        },
      })
    );
    expect(crossCompanyApp.status).toBe(403);

    // 3. Real recruiter discovers Aditi (18 today, verified, consented), NEVER discovers minor DOB, unverified DOB, or demo candidate
    const recAToken = signSessionToken({
      accountId: "acc-rec-a",
      role: "recruiter",
      email: "rec@alpha-corp.com",
      name: "Recruiter Alpha",
      linkedProfileId: "rec-alpha",
      isDemo: false,
    });
    const directCandidates = getEligibleRecruiterCandidates((await readServerDb()).students, {
      includeDemo: false,
      now: today,
    });
    expect(directCandidates.some((c) => c.id === "stu-aditi-18")).toBe(true);
    expect(directCandidates.some((c) => c.id === "stu-almost-18")).toBe(false);
    expect(directCandidates.some((c) => c.id === "stu-unverified-dob")).toBe(false);
    expect(directCandidates.some((c) => c.id === "stu-demo-adult")).toBe(false);

    const candRes = await candidatesGet(
      makeReq("http://localhost/api/candidates", { token: recAToken })
    );
    expect(candRes.status).toBe(200);
    const candPayload = (await candRes.json()) as {
      candidates: Array<Record<string, unknown>>;
    };
    const aditiDto = candPayload.candidates.find((c) => c.id === "stu-aditi-18");
    expect(aditiDto).toBeTruthy();
    expect(aditiDto?.dateOfBirth).toBeUndefined();
    expect(aditiDto?.dobVerified).toBeUndefined();
    expect(aditiDto?.email).toBeUndefined();

    // 4. Consent withdrawal immediately removes discovery, redacts recruiter applications/interviews to "Consent Withdrawn",
    // preserves internal DB row, and blocks subsequent recruiter shortlisting/interview actions
    const aditiToken = signSessionToken({
      accountId: "acc-stu-adult-consent",
      role: "student",
      email: "aditi@alpha.edu",
      name: "Aditi Verified",
      linkedProfileId: "stu-aditi-18",
      isDemo: false,
    });
    const withdrawRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: aditiToken,
        body: {
          action: "update_student_profile",
          studentId: "stu-aditi-18",
          patch: { consentToRecruiterDiscovery: false },
        },
      })
    );
    expect(withdrawRes.status).toBe(200);

    // Recruiter discovery now excludes Aditi
    const candAfterWithdraw = await candidatesGet(
      makeReq("http://localhost/api/candidates", { token: recAToken })
    );
    const candAfterJson = (await candAfterWithdraw.json()) as {
      candidates: Array<{ id: string }>;
    };
    expect(candAfterJson.candidates.some((c) => c.id === "stu-aditi-18")).toBe(false);

    // Recruiter scoped DB retains company job app/interview ONLY in redacted "Consent Withdrawn" form
    const recruiterDbRes = await phoenixGet(
      makeReq("http://localhost/api/phoenix", { token: recAToken })
    );
    expect(recruiterDbRes.status).toBe(200);
    const recruiterDbJson = (await recruiterDbRes.json()) as {
      db: {
        applications: Array<{
          id: string;
          candidateId: string;
          appliedAt: string;
          status: string;
          coverNote: string;
          recruiterNotes?: string;
        }>;
        interviews: Array<{
          id: string;
          candidateId: string;
          scheduledFor: string;
          status: string;
          interviewer: string;
        }>;
      };
    };
    const redactedApp = recruiterDbJson.db.applications.find((a) => a.id === "app-aditi-1");
    expect(redactedApp).toBeTruthy();
    expect(redactedApp?.status).toBe("Consent Withdrawn");
    expect(redactedApp?.candidateId).not.toBe("stu-aditi-18");
    expect(redactedApp?.appliedAt).toBe("");
    expect(redactedApp?.recruiterNotes).toBeUndefined();

    const redactedInterview = recruiterDbJson.db.interviews.find((i) => i.id === "int-aditi-1");
    expect(redactedInterview?.status).toBe("Consent Withdrawn");
    expect(redactedInterview?.candidateId).not.toBe("stu-aditi-18");
    expect(redactedInterview?.scheduledFor).toBe("");

    // Internal DB preserves original historical record for audit/retention
    const storedAfter = await readServerDb();
    const internalApp = storedAfter.applications.find((a) => a.id === "app-aditi-1");
    expect(internalApp?.candidateId).toBe("stu-aditi-18");
    expect(internalApp?.status).toBe("shortlisted");

    // Recruiter cannot shortlist or schedule/update interview after consent withdrawal
    const blockedShortlist = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recAToken,
        body: {
          action: "update_application",
          jobId: "job-alpha-1",
          candidateId: "stu-aditi-18",
          matchScore: 88,
          status: "interview_scheduled",
          coverNote: "Should be blocked",
        },
      })
    );
    expect(blockedShortlist.status).toBe(403);

    const blockedInterviewUpdate = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recAToken,
        body: {
          action: "update_interview",
          interviewId: "int-aditi-1",
          status: "completed",
          notes: "Should be blocked after consent withdrawal",
        },
      })
    );
    expect(blockedInterviewUpdate.status).toBe(403);
  });

  it("F: fails closed for null-institution admins, locks unverified admin-enrolled adults, and handles zero-job matching safely", async () => {
    const db = await readServerDb();
    const nullInstAdmin = {
      id: "acc-null-inst-admin",
      email: "null.admin@external.edu",
      passwordHash: hashPassword("AdminPass123!"),
      isDemo: false,
      isActive: true,
      role: "admin" as const,
      name: "Null Inst Admin",
      title: "Institution Admin",
      avatarInitials: "NA",
      linkedProfileId: "adm-null-inst",
      institution: "",
      createdAt: new Date().toISOString(),
      sessionGeneration: 0,
    };
    const instStudent = {
      ...db.students[0],
      id: "stu-isolated-org",
      isDemo: false,
      institution: "Isolated Academy",
    };
    const nextDb = await writeServerDb({
      ...db,
      accounts: [nullInstAdmin, ...db.accounts],
      students: [instStudent, ...db.students],
    });

    const nullAdminActor = {
      jti: "jti-null-admin",
      accountId: nullInstAdmin.id,
      role: "admin" as const,
      email: nullInstAdmin.email,
      name: nullInstAdmin.name,
      linkedProfileId: nullInstAdmin.linkedProfileId,
      isDemo: false,
      gen: 0,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    expect(canAccessStudentRecord(nullAdminActor, instStudent, nextDb)).toBe(false);
    const scopedNullAdmin = scopeDatabaseForActor(nextDb, nullAdminActor);
    expect(scopedNullAdmin.students).toHaveLength(0);
    expect(scopedNullAdmin.accounts).toHaveLength(0);
    expect(scopedNullAdmin.teachers).toHaveLength(0);
    expect(scopedNullAdmin.counsellors).toHaveLength(0);

    // Non-demo admin enrolling a graduate via add_student_record must keep dobVerified=false and recruiter consent locked
    const validAdminAcc = {
      ...nullInstAdmin,
      id: "acc-valid-inst-admin",
      email: "valid.admin@isolated.edu",
      linkedProfileId: "adm-valid-inst",
      institution: "Isolated Academy",
    };
    await writeServerDb({
      ...nextDb,
      accounts: [validAdminAcc, ...nextDb.accounts],
    });
    const validAdminToken = signSessionToken({
      accountId: validAdminAcc.id,
      role: "admin",
      email: validAdminAcc.email,
      name: validAdminAcc.name,
      linkedProfileId: validAdminAcc.linkedProfileId,
      isDemo: false,
    });
    const enrollRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: validAdminToken,
        body: {
          action: "add_student_record",
          student: {
            name: "Graduate Without Verified DOB",
            email: "unverified.grad@isolated.edu",
            classOrYear: "Graduate Candidate",
            stageId: "stage_6_employment",
            age: 22,
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
            institution: "Isolated Academy",
            bio: "",
            location: "Guwahati",
            teacherIds: [],
            interests: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 0,
            streakDays: 0,
            badges: [],
            timeline: [],
          },
        },
      })
    );
    expect(enrollRes.status).toBe(200);
    const postEnroll = await readServerDb();
    const enrolled = postEnroll.students.find((s) => s.email === "unverified.grad@isolated.edu")!;
    expect(enrolled.dobVerified).toBe(false);
    expect(enrolled.isAdultEligibleForRecruitment).toBe(false);
    expect(enrolled.consentToRecruiterDiscovery).toBe(false);

    // Zero-job match helper must never throw when recruiter has no jobs posted yet
    const safeZeroJobMatch = computeCandidateJobMatch(instStudent, undefined, []);
    expect(safeZeroJobMatch.matchScore).toBe(0);
    expect(safeZeroJobMatch.matchedSkills).toEqual([]);
  });

  it("Static SQL Check: validates unexecuted runtime concurrency and rate-limit migration hardening", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf-8");

    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.write_phoenix_state_if_revision");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.login_rate_limits");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.check_and_record_rate_limit");
    expect(sql).toContain("ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("ALTER TABLE public.login_rate_limits FORCE ROW LEVEL SECURITY;");
    expect(sql).toContain("REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("SET search_path = ''");
    expect(sql).not.toContain("SECURITY DEFINER");
    expect(sql).not.toContain("DROP TABLE");

    // Balanced parentheses check
    let depth = 0;
    for (const ch of sql) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });
});
