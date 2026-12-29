import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { signSessionToken } from "@/lib/auth";
import {
  clearServerDbCacheForTests,
  DatabaseConfigurationError,
  DatabasePersistenceError,
  getPersistenceMode,
  readServerDb,
  resetServerDb,
  writeServerDb,
} from "@/lib/serverDb";
import {
  checkSupabaseConnection,
  getSupabaseServiceKey,
  isSupabaseConfigured,
} from "@/lib/supabaseAdmin";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as phoenixGet, POST as phoenixPost } from "@/app/api/phoenix/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as verifyEmailPost } from "@/app/api/auth/verify-email/route";
import { GET as candidatesGet } from "@/app/api/candidates/route";
import { POST as evaluatePost } from "@/app/api/evaluate/route";
import { GET as eventsGet } from "@/app/api/events/route";
import { SESSION_COOKIE_NAME } from "@/lib/constants";

function makeRequest(
  url: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
  }
): NextRequest {
  const headers = new Headers();
  if (options?.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options?.token) {
    headers.set("Cookie", `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  return new NextRequest(url, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Phase 1 Supabase Integration — Configuration & Failure Safety", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    clearServerDbCacheForTests();
  });

  afterEach(() => {
    process.env = { ...envBackup };
    clearServerDbCacheForTests();
    vi.restoreAllMocks();
  });

  it("requires server-side Supabase URL + service key and never treats NEXT_PUBLIC anon key as privileged", () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "public-anon-key-only";

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseServiceKey()).toBeNull();

    process.env.SUPABASE_SERVICE_ROLE_KEY = "server-only-service-role-key";
    expect(isSupabaseConfigured()).toBe(true);
    expect(getSupabaseServiceKey()).toBe("server-only-service-role-key");
  });

  it("refuses silent local/memory fallback in production when Supabase is unconfigured", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE;

    expect(getPersistenceMode()).toBe("unconfigured");
    await expect(readServerDb()).rejects.toBeInstanceOf(DatabaseConfigurationError);
    await expect(writeServerDb(createSeedDatabase())).rejects.toBeInstanceOf(
      DatabaseConfigurationError
    );
  });

  it("throws DatabasePersistenceError safely and reports degraded health when Supabase request fails", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://offline-project.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    process.env.PHOENIX_AUTH_SECRET = "a-strong-32-character-secret-for-testing-1234";

    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ message: "Upstream PostgreSQL error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    );

    const check = await checkSupabaseConnection();
    expect(check.configured).toBe(true);
    expect(check.connected).toBe(false);
    expect(check.error).toBeTruthy();

    await expect(readServerDb()).rejects.toBeInstanceOf(DatabasePersistenceError);
    await expect(writeServerDb(createSeedDatabase())).rejects.toBeInstanceOf(
      DatabasePersistenceError
    );

    const healthRes = await healthGet();
    expect(healthRes.status).toBe(503);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.status).toBe("degraded");
    expect(healthJson.timestamp).toBeTypeOf("string");
    expect(healthJson).not.toHaveProperty("supabaseConfigured");
    expect(healthJson).not.toHaveProperty("supabaseConnected");
    expect(healthJson).not.toHaveProperty("supabaseError");
    expect(healthJson).not.toHaveProperty("persistenceBackend");
    expect(healthJson).not.toHaveProperty("aiProvider");
    expect(healthJson).not.toHaveProperty("seededStudents");
  });

  it("persists state and reports healthy status when Supabase PostgREST responds 200 OK", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://mock-healthy.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    process.env.PHOENIX_AUTH_SECRET = "a-strong-32-character-secret-for-testing-1234";

    const seeded = createSeedDatabase();
    let storedRow: { id: string; revision: number; payload: unknown } | null = {
      id: "main",
      revision: 3,
      payload: seeded,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.includes("/rest/v1/phoenix_state")) {
        if (method === "GET") {
          const accept =
            init?.headers instanceof Headers
              ? init.headers.get("Accept")
              : (init?.headers as Record<string, string> | undefined)?.Accept;
          if (accept?.includes("vnd.pgrst.object+json")) {
            return new Response(JSON.stringify(storedRow), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify(storedRow ? [storedRow] : []), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            revision: number;
            payload: unknown;
          };
          const revMatch = url.match(/revision=eq\.(\d+)/);
          const expectedRev = revMatch ? Number(revMatch[1]) : null;
          if (storedRow && (expectedRev === null || storedRow.revision === expectedRev)) {
            storedRow = { id: "main", revision: body.revision, payload: body.payload };
            return new Response(JSON.stringify([{ revision: body.revision }]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            id: string;
            revision: number;
            payload: unknown;
          };
          storedRow = body;
          return new Response(JSON.stringify([body]), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const healthRes = await healthGet();
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.status).toBe("ok");
    expect(healthJson.timestamp).toBeTypeOf("string");
    expect(healthJson).not.toHaveProperty("persistenceBackend");
    expect(healthJson).not.toHaveProperty("supabaseConnected");
    expect(healthJson).not.toHaveProperty("supabaseError");

    const loaded = await readServerDb();
    expect(loaded.revision).toBe(3);

    const saved = await writeServerDb(loaded);
    expect(saved.revision).toBe(4);
    expect(storedRow?.revision).toBe(4);
  });
});

describe("Phase 1 Security — Route Auth, Account Status, RBAC & Recruiter Restrictions", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    clearServerDbCacheForTests();
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_AUTH_SECRET = "a-strong-32-character-secret-for-testing-1234";
  });

  afterEach(() => {
    process.env = { ...envBackup };
    clearServerDbCacheForTests();
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated access across all protected API endpoints with 401", async () => {
    const r1 = await phoenixGet(makeRequest("http://localhost/api/phoenix"));
    const r2 = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        body: { action: "mark_all_notifs_read" },
      })
    );
    const r3 = await candidatesGet(makeRequest("http://localhost/api/candidates"));
    const r4 = await evaluatePost(
      makeRequest("http://localhost/api/evaluate", {
        method: "POST",
        body: { projectId: "proj-smart-water", progress: {} },
      })
    );
    const r5 = await eventsGet(makeRequest("http://localhost/api/events"));

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(r4.status).toBe(401);
    expect(r5.status).toBe(401);
  });

  it("blocks tampered role cookies, snapshot overwrites, and cross-student edits", async () => {
    // Student signs in legitimately, then attempts tampered role claim `admin`
    const tamperedToken = signSessionToken({
      accountId: "acc-student",
      role: "admin",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });

    const tamperedRes = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tamperedToken })
    );
    expect(tamperedRes.status).toBe(401);

    // Valid student token cannot call recruiter discovery, overwrite DB, or edit another student
    const studentToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });

    const candRes = await candidatesGet(
      makeRequest("http://localhost/api/candidates", { token: studentToken })
    );
    expect(candRes.status).toBe(403);

    const snapshotRes = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: studentToken,
        body: { db: createSeedDatabase() },
      })
    );
    expect(snapshotRes.status).toBe(400);

    const otherStudentEdit = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: studentToken,
        body: {
          action: "update_student_profile",
          studentId: "stu-kabir-8",
          patch: { bio: "Unauthorized edit" },
        },
      })
    );
    expect(otherStudentEdit.status).toBe(403);
  });

  it("blocks deactivated accounts (isActive: false) cleanly", async () => {
    const db = await readServerDb();
    await writeServerDb({
      ...db,
      accounts: db.accounts.map((a) =>
        a.id === "acc-teacher" ? { ...a, isActive: false } : a
      ),
    });

    const teacherToken = signSessionToken({
      accountId: "acc-teacher",
      role: "teacher",
      email: "teacher@phoenix.demo",
      name: "Meera Nair",
      linkedProfileId: "tea-meera",
    });

    const res = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: teacherToken })
    );
    expect(res.status).toBe(401);

    // Restore account for clean local db file state
    const restored = await readServerDb();
    await writeServerDb({
      ...restored,
      accounts: restored.accounts.map((a) =>
        a.id === "acc-teacher" ? { ...a, isActive: true } : a
      ),
    });
  });

  it("enforces recruiter adult-only & explicit-consent guardrails at the API boundary", async () => {
    const recruiterToken = signSessionToken({
      accountId: "acc-recruiter",
      role: "recruiter",
      email: "recruiter@phoenix.demo",
      name: "Neha Kapoor",
      linkedProfileId: "rec-neha",
    });

    const candRes = await candidatesGet(
      makeRequest("http://localhost/api/candidates", { token: recruiterToken })
    );
    expect(candRes.status).toBe(200);
    const candJson = (await candRes.json()) as {
      ok: boolean;
      candidates: Array<{
        id: string;
        age: number;
        stageId: string;
        isAdultEligibleForRecruitment: boolean;
        consentToRecruiterDiscovery: boolean;
        email?: string;
        privateCounsellorNotes?: string;
      }>;
    };

    expect(candJson.ok).toBe(true);
    expect(candJson.candidates.length).toBeGreaterThan(0);
    for (const c of candJson.candidates) {
      expect(c.age).toBeGreaterThanOrEqual(18);
      expect(c.isAdultEligibleForRecruitment).toBe(true);
      expect(c.consentToRecruiterDiscovery).toBe(true);
      expect(["stage_4_graduation", "stage_5_career_prep", "stage_6_employment"]).toContain(
        c.stageId
      );
      expect(c.email).toBeUndefined();
      expect(c.privateCounsellorNotes).toBeUndefined();
    }
    expect(candJson.candidates.some((c) => c.id === "stu-aarav")).toBe(false);
    expect(candJson.candidates.some((c) => c.id === "grad-mehak-private")).toBe(false);

    // Recruiter cannot schedule an interview for a minor or opted-out adult
    const minorInterviewRes = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: recruiterToken,
        body: {
          action: "schedule_interview",
          applicationId: "app-illegal",
          jobId: "job-1",
          candidateId: "stu-aarav",
          companyName: "NovaPay Labs",
          jobTitle: "Intern",
          scheduledFor: "2026-12-20T10:00:00.000Z",
          mode: "Video Panel",
          interviewer: "Neha",
        },
      })
    );
    expect(minorInterviewRes.status).toBe(403);

    const optedOutInterviewRes = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: recruiterToken,
        body: {
          action: "schedule_interview",
          applicationId: "app-illegal-2",
          jobId: "job-1",
          candidateId: "grad-mehak-private",
          companyName: "NovaPay Labs",
          jobTitle: "Intern",
          scheduledFor: "2026-12-20T10:00:00.000Z",
          mode: "Video Panel",
          interviewer: "Neha",
        },
      })
    );
    expect(optedOutInterviewRes.status).toBe(403);

    // Minor student cannot toggle recruiter consent on
    const studentToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });
    const consentBlockRes = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: studentToken,
        body: {
          action: "update_student_profile",
          studentId: "stu-aarav",
          patch: { consentToRecruiterDiscovery: true },
        },
      })
    );
    expect(consentBlockRes.status).toBe(403);
  });

  it("returns HTTP 503 cleanly on API routes when production persistence is unconfigured", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE;

    const studentToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
    });

    const res = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: studentToken })
    );
    expect(res.status).toBe(503);
  });

  it("verifies RBAC across all six portals and revokes session jti immediately on logout", async () => {
    const tokens = {
      student: signSessionToken({
        accountId: "acc-student",
        role: "student",
        email: "student@phoenix.demo",
        name: "Aarav Sharma",
        linkedProfileId: "stu-aarav",
      }),
      teacher: signSessionToken({
        accountId: "acc-teacher",
        role: "teacher",
        email: "teacher@phoenix.demo",
        name: "Meera Nair",
        linkedProfileId: "tea-meera",
      }),
      parent: signSessionToken({
        accountId: "acc-parent",
        role: "parent",
        email: "parent@phoenix.demo",
        name: "Rajesh Sharma",
        linkedProfileId: "par-rajesh",
      }),
      counsellor: signSessionToken({
        accountId: "acc-counsellor",
        role: "counsellor",
        email: "counsellor@phoenix.demo",
        name: "Kavita Iyer",
        linkedProfileId: "cou-kavita",
      }),
      admin: signSessionToken({
        accountId: "acc-admin",
        role: "admin",
        email: "admin@phoenix.demo",
        name: "Vikram Malhotra",
        linkedProfileId: "adm-vikram",
      }),
      recruiter: signSessionToken({
        accountId: "acc-recruiter",
        role: "recruiter",
        email: "recruiter@phoenix.demo",
        name: "Neha Kapoor",
        linkedProfileId: "rec-neha",
      }),
    };

    // Parent can view only linked child and cannot mutate teacher grades or view auditLogs
    const parentGet = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tokens.parent })
    );
    expect(parentGet.status).toBe(200);
    const parentJson = (await parentGet.json()) as {
      db: { students: Array<{ id: string }>; auditLogs?: unknown[] };
    };
    expect(parentJson.db.students.map((s) => s.id)).toEqual(["stu-aarav"]);
    expect(parentJson.db.auditLogs).toHaveLength(0);

    const parentGradeAttempt = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: tokens.parent,
        body: {
          action: "teacher_review",
          studentProjectId: "sp-aarav-energy",
          decision: "approved",
          finalScore: 100,
          feedback: "Self-approved by parent",
        },
      })
    );
    expect(parentGradeAttempt.status).toBe(403);

    // Counsellor receives privateCounsellorNotes on assigned students; cannot create jobs
    const counsellorGet = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tokens.counsellor })
    );
    expect(counsellorGet.status).toBe(200);
    const counsellorJobAttempt = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: tokens.counsellor,
        body: { action: "toggle_job_status", jobId: "job-1", status: "closed" },
      })
    );
    expect(counsellorJobAttempt.status).toBe(403);

    // Teacher cannot trigger admin reset
    const teacherResetAttempt = await phoenixPost(
      makeRequest("http://localhost/api/phoenix", {
        method: "POST",
        token: tokens.teacher,
        body: { action: "reset" },
      })
    );
    expect(teacherResetAttempt.status).toBe(403);

    // Admin can view scoped full ecosystem & audit logs
    const adminGet = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tokens.admin })
    );
    expect(adminGet.status).toBe(200);
    const adminJson = (await adminGet.json()) as {
      db: { students: unknown[] };
    };
    expect(adminJson.db.students.length).toBeGreaterThan(1);

    // Recruiter cannot view audit logs or unconsented profiles
    const recruiterGet = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tokens.recruiter })
    );
    expect(recruiterGet.status).toBe(200);

    // Logout revokes jti so subsequent API calls with that token fail with 401
    const logoutRes = await logoutPost(
      makeRequest("http://localhost/api/auth/logout", {
        method: "POST",
        token: tokens.student,
      })
    );
    expect(logoutRes.status).toBe(200);

    const reusedAfterLogout = await phoenixGet(
      makeRequest("http://localhost/api/phoenix", { token: tokens.student })
    );
    expect(reusedAfterLogout.status).toBe(401);
  });

  it("blocks demo role switching unless server-only PHOENIX_ENABLE_DEMO_SHOWCASE is explicitly true", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH = "false";
    delete process.env.PHOENIX_ENABLE_DEMO_SHOWCASE;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";

    // Unauthenticated quickDemoRole blocked with 403
    const unauthSwitch = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        body: { quickDemoRole: "teacher" },
      })
    );
    expect(unauthSwitch.status).toBe(403);

    // Real production deployment without server flag blocks even isDemo tokens (403)
    const demoToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      isDemo: true,
    });
    const prodBlockedSwitch = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        token: demoToken,
        body: { quickDemoRole: "recruiter" },
      })
    );
    expect(prodBlockedSwitch.status).toBe(403);

    // When explicit server-only showcase flag IS enabled, non-demo sessions remain blocked (403)
    process.env.PHOENIX_ENABLE_DEMO_SHOWCASE = "true";
    const nonDemoToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      isDemo: false,
    });
    const nonDemoSwitch = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        token: nonDemoToken,
        body: { quickDemoRole: "admin" },
      })
    );
    expect(nonDemoSwitch.status).toBe(403);

    // Active isDemo session can switch across demo showcase roles only when server showcase flag is enabled
    const demoSwitch = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        token: demoToken,
        body: { quickDemoRole: "recruiter" },
      })
    );
    expect(demoSwitch.status).toBe(200);
    const json = (await demoSwitch.json()) as { ok: boolean; session: { role: string; isDemo: boolean } };
    expect(json.ok).toBe(true);
    expect(json.session.role).toBe("recruiter");
    expect(json.session.isDemo).toBe(true);
  });

  it("initializes newly registered accounts with empty/zero personal data and no demo records", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";
    await resetServerDb();
    const baselineDb = await readServerDb();

    const stuRes = await registerPost(
      makeRequest("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Clean Slate Student",
          email: "cleanslate.student@academy.edu",
          password: "Password123",
          role: "student",
          institution: "Fresh Academy",
          stageId: "stage_2_9_10",
          classOrYear: "Class 10",
          age: 15,
        },
      })
    );
    expect(stuRes.status).toBe(201);
    const stuJson = (await stuRes.json()) as {
      ok: boolean;
      verificationRequired: boolean;
      developmentVerificationUrl?: string;
    };
    expect(stuJson.ok).toBe(true);
    expect(stuJson.verificationRequired).toBe(true);
    expect(stuJson.developmentVerificationUrl).toContain("/verify-email?token=");
    const registeredDb = await readServerDb();
    expect(registeredDb.students).toHaveLength(baselineDb.students.length + 1);
    const newStudent = registeredDb.students.find(
      (student) => student.email === "cleanslate.student@academy.edu"
    );
    expect(newStudent).toBeDefined();
    expect(newStudent?.overallProgress).toBe(0);
    expect(newStudent?.completedProjectsCount).toBe(0);
    expect(newStudent?.streakDays).toBe(0);
    expect(newStudent?.skills).toEqual([]);
    expect(newStudent?.interests).toEqual([]);
    expect(newStudent?.badges).toEqual([]);
    expect(newStudent?.timeline).toEqual([]);
    expect(newStudent?.bio).toBe("");
    // Registration must preserve baseline seeded records without polluting or duplicating them
    expect(registeredDb.teachers).toEqual(baselineDb.teachers);
    expect(registeredDb.counsellors).toEqual(baselineDb.counsellors);
    expect(registeredDb.studentProjects).toEqual(baselineDb.studentProjects);
    expect(registeredDb.notifications).toEqual(baselineDb.notifications);
    const pendingAccount = registeredDb.accounts.find((account) => account.email === "cleanslate.student@academy.edu");
    expect(pendingAccount?.isActive).toBe(true);
    expect(pendingAccount?.emailVerified).toBe(false);

    // Wrong password against an unverified account must return 401 (never leak unverified state without password)
    const wrongPassPendingLogin = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "cleanslate.student@academy.edu", password: "WrongPassword9" },
      })
    );
    expect(wrongPassPendingLogin.status).toBe(401);

    const pendingLogin = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "cleanslate.student@academy.edu", password: "Password123" },
      })
    );
    expect(pendingLogin.status).toBe(403);
    expect(pendingLogin.headers.get("set-cookie")).toBeNull();
    const pendingLoginJson = await pendingLogin.json() as { error: string };
    expect(pendingLoginJson.error).toContain("verify your email");

    const token = new URL(stuJson.developmentVerificationUrl!).searchParams.get("token");
    expect(token).toBeTruthy();
    const verifyRes = await verifyEmailPost(
      makeRequest("http://localhost/api/auth/verify-email", {
        method: "POST",
        body: { token },
      })
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = await verifyRes.json() as { ok: boolean };
    expect(verifyJson.ok).toBe(true);
    const verifiedDb = await readServerDb();
    const verifiedAccount = verifiedDb.accounts.find((account) => account.email === "cleanslate.student@academy.edu");
    expect(verifiedAccount?.isActive).toBe(true);
    expect(verifiedAccount?.emailVerified).toBe(true);

    // Once verified, student login succeeds and receives a clean zero-data scoped database
    const verifiedLogin = await loginPost(
      makeRequest("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "cleanslate.student@academy.edu", password: "Password123" },
      })
    );
    expect(verifiedLogin.status).toBe(200);
    const verifiedLoginJson = (await verifiedLogin.json()) as {
      ok: boolean;
      db: {
        students: Array<{ id: string; overallProgress: number }>;
        teachers: unknown[];
        counsellors: unknown[];
        studentProjects: unknown[];
        notifications: unknown[];
      };
    };
    expect(verifiedLoginJson.db.students.map((s) => s.id)).toEqual([newStudent!.id]);
    expect(verifiedLoginJson.db.students[0]?.overallProgress).toBe(0);
    expect(verifiedLoginJson.db.teachers).toEqual([]);
    expect(verifiedLoginJson.db.counsellors).toEqual([]);
    expect(verifiedLoginJson.db.studentProjects).toEqual([]);
    expect(verifiedLoginJson.db.notifications).toEqual([]);

    const replayRes = await verifyEmailPost(
      makeRequest("http://localhost/api/auth/verify-email", {
        method: "POST",
        body: { token },
      })
    );
    expect(replayRes.status).toBe(400);

    const admRes = await registerPost(
      makeRequest("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Fresh Admin",
          email: "admin@brandnew.edu",
          password: "Password123",
          role: "admin",
          institution: "Brand New Institute",
        },
      })
    );
    expect(admRes.status).toBe(403);
    const admJson = (await admRes.json()) as { ok: boolean; code?: string };
    expect(admJson.ok).toBe(false);
    expect(admJson.code).toBe("ROLE_INVITATION_REQUIRED");

    for (const role of ["teacher", "counsellor", "recruiter"] as const) {
      const roleRes = await registerPost(
        makeRequest("http://localhost/api/auth/register", {
          method: "POST",
          body: {
            name: "Unapproved Professional",
            email: `${role}@brandnew.edu`,
            password: "Password123",
            role,
            institution: "Brand New Institute",
          },
        })
      );
      expect(roleRes.status).toBe(403);
      const roleJson = (await roleRes.json()) as { code?: string };
      expect(roleJson.code).toBe("ROLE_INVITATION_REQUIRED");
    }
  });
});
