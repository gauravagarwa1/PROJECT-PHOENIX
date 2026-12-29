import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSeedDatabase } from "@/data/seedDatabase";
import { createClientInitialDatabase } from "@/lib/emptyDatabase";
import { hashPassword, signSessionToken } from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import { verifySessionTokenEdge } from "@/lib/edgeAuth";
import { hashGuardianInviteCode } from "@/lib/guardianInvite";
import { issuePasswordResetForAccount } from "@/lib/passwordReset";
import {
  checkDistributedLoginRateLimit,
  resetAllRateLimitsForTests,
} from "@/lib/rateLimit";
import {
  clearServerDbCacheForTests,
  readServerDb,
  resetServerDb,
  writeServerDb,
} from "@/lib/serverDb";
import { middleware } from "@/middleware";
import { GET as phoenixGet, POST as phoenixPost } from "@/app/api/phoenix/route";
import { POST as evaluatePost } from "@/app/api/evaluate/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as verifyEmailPost } from "@/app/api/auth/verify-email/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { GET as authMetaGet } from "@/app/api/auth/meta/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as resetPasswordPost } from "@/app/api/auth/reset-password/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { POST as adminResetLinkPost } from "@/app/api/auth/admin-reset-link/route";
import { POST as guardianInvitePost } from "@/app/api/auth/guardian-invite/route";
import { PhoenixDatabase } from "@/types/phoenix";

function makeReq(
  url: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): NextRequest {
  const headers = new Headers(options?.headers);
  if (options?.body !== undefined && !headers.has("Content-Type")) {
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

function extractSessionCookie(setCookieHeader: string | null): string | null {
  if (!setCookieHeader) return null;
  const match = setCookieHeader.match(/phoenix_session=([^;]+)/);
  return match?.[1] ?? null;
}

async function registerPendingVerifyAndSignIn(
  payload: Record<string, unknown> & { email: string; password: string }
): Promise<{ token: string; verificationToken: string }> {
  const regRes = await registerPost(
    makeReq("http://localhost/api/auth/register", {
      method: "POST",
      body: payload,
    })
  );
  expect(regRes.status).toBe(201);
  expect(extractSessionCookie(regRes.headers.get("set-cookie"))).toBeNull();
  const regJson = (await regRes.json()) as {
    ok: boolean;
    verificationRequired?: boolean;
    developmentVerificationUrl?: string;
  };
  expect(regJson.ok).toBe(true);
  expect(regJson.verificationRequired).toBe(true);
  expect(regJson.developmentVerificationUrl).toContain("/verify-email?token=");

  // Pending unverified account cannot sign in
  const pendingLogin = await loginPost(
    makeReq("http://localhost/api/auth/login", {
      method: "POST",
      body: { email: payload.email, password: payload.password },
    })
  );
  expect(pendingLogin.status).toBe(403);
  expect(extractSessionCookie(pendingLogin.headers.get("set-cookie"))).toBeNull();

  const verificationToken = new URL(regJson.developmentVerificationUrl!).searchParams.get("token");
  expect(verificationToken).toBeTruthy();

  const verifyRes = await verifyEmailPost(
    makeReq("http://localhost/api/auth/verify-email", {
      method: "POST",
      body: { token: verificationToken },
    })
  );
  expect(verifyRes.status).toBe(200);

  const loginRes = await loginPost(
    makeReq("http://localhost/api/auth/login", {
      method: "POST",
      body: { email: payload.email, password: payload.password },
    })
  );
  expect(loginRes.status).toBe(200);
  const token = extractSessionCookie(loginRes.headers.get("set-cookie"));
  expect(token).toBeTruthy();
  return { token: token!, verificationToken: verificationToken! };
}

async function provisionVerifiedPrivilegedUser(params: {
  idSuffix: string;
  role: "admin" | "teacher" | "counsellor" | "recruiter";
  name: string;
  email: string;
  password: string;
  institution: string;
  companyName?: string;
}): Promise<{ token: string; accountId: string; linkedProfileId: string }> {
  // Confirm public self-registration for privileged role is always rejected (403 ROLE_INVITATION_REQUIRED)
  const blockedPublicSignup = await registerPost(
    makeReq("http://localhost/api/auth/register", {
      method: "POST",
      body: {
        name: params.name,
        email: params.email,
        password: params.password,
        role: params.role,
        institution: params.institution,
        ...(params.companyName ? { companyName: params.companyName } : {}),
      },
    })
  );
  expect(blockedPublicSignup.status).toBe(403);
  const blockedJson = (await blockedPublicSignup.json()) as { code?: string };
  expect(blockedJson.code).toBe("ROLE_INVITATION_REQUIRED");

  const db = await readServerDb();
  const accountId = `acc-${params.idSuffix}`;
  const linkedProfileId = `${params.role.slice(0, 3)}-${params.idSuffix}`;
  const institution = params.companyName?.trim() || params.institution;
  const title =
    params.role === "recruiter"
      ? `Talent Lead · ${institution}`
      : params.role === "teacher"
        ? `Faculty Mentor · ${institution}`
        : params.role === "counsellor"
          ? "Career & Academic Counsellor"
          : `Institution Administrator · ${institution}`;

  const nextDb: PhoenixDatabase = {
    ...db,
    accounts: [
      {
        id: accountId,
        email: params.email.toLowerCase(),
        passwordHash: hashPassword(params.password),
        isDemo: false,
        isActive: true,
        emailVerified: true,
        role: params.role,
        name: params.name,
        title,
        avatarInitials: params.name.slice(0, 2).toUpperCase(),
        linkedProfileId,
        institution,
        createdAt: new Date().toISOString(),
        sessionGeneration: 0,
      },
      ...db.accounts,
    ],
  };

  if (params.role === "teacher") {
    nextDb.teachers = [
      {
        id: linkedProfileId,
        name: params.name,
        email: params.email.toLowerCase(),
        department: "Interdisciplinary Projects",
        classesHandled: [],
        institution,
        bio: "",
      },
      ...db.teachers,
    ];
  } else if (params.role === "counsellor") {
    nextDb.counsellors = [
      {
        id: linkedProfileId,
        name: params.name,
        email: params.email.toLowerCase(),
        specialization: "Evidence-Based Stream & Career Guidance",
        institution,
      },
      ...db.counsellors,
    ];
  } else if (params.role === "recruiter") {
    const compName = params.companyName?.trim() || institution;
    if (!db.companies.some((c) => c.name.toLowerCase() === compName.toLowerCase())) {
      nextDb.companies = [
        {
          id: `comp-${params.idSuffix}`,
          name: compName,
          industry: "Technology & Services",
          location: "India",
          tagline: "Hiring verified graduates on Project Phoenix.",
          description: `${compName} discovers consenting graduation candidates.`,
          verifiedPartner: true,
        },
        ...db.companies,
      ];
    }
  }

  await writeServerDb(nextDb);

  const loginRes = await loginPost(
    makeReq("http://localhost/api/auth/login", {
      method: "POST",
      body: { email: params.email, password: params.password },
    })
  );
  expect(loginRes.status).toBe(200);
  const token = extractSessionCookie(loginRes.headers.get("set-cookie"));
  expect(token).toBeTruthy();
  return { token: token!, accountId, linkedProfileId };
}

describe("Phase 1 Security & Auth Hardening Suite (SEC-01 through SEC-12)", () => {
  const envBackup = { ...process.env };

  beforeEach(async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";
    process.env.PHOENIX_AUTH_SECRET = "phase1-test-signing-secret-at-least-32-chars";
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

  // ── SEC-01: Zero client-bundled secrets / seed PII ───────────────────────────────────────────
  it("SEC-01: exposes zero credentials or seed student PII in createClientInitialDatabase & /api/auth/meta", async () => {
    const clean = createClientInitialDatabase();
    expect(clean.accounts).toEqual([]);
    expect(clean.students).toEqual([]);
    expect(clean.teachers).toEqual([]);
    expect(clean.parents).toEqual([]);
    expect(clean.counsellors).toEqual([]);
    expect(clean.guardianInvites).toEqual([]);
    expect(clean.revokedSessions).toEqual([]);
    expect(clean.projects.length).toBeGreaterThan(0);
    expect(clean.careers.length).toBeGreaterThan(0);
    expect(JSON.stringify(clean)).not.toContain("Phoenix123");
    expect(JSON.stringify(clean)).not.toContain("CONFIDENTIAL COUNSELLOR NOTE");

    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH = "true";
    const metaOnRes = await authMetaGet();
    expect(metaOnRes.status).toBe(200);
    const metaOnJson = (await metaOnRes.json()) as {
      ok: boolean;
      demoAuthEnabled: boolean;
      demoCards: Array<Record<string, unknown>>;
    };
    expect(metaOnJson.ok).toBe(true);
    expect(metaOnJson.demoAuthEnabled).toBe(true);
    expect(metaOnJson.demoCards.length).toBeGreaterThan(0);
    for (const card of metaOnJson.demoCards) {
      expect(card.password).toBeUndefined();
      expect(card.passwordHash).toBeUndefined();
    }

    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH = "false";
    const metaOffRes = await authMetaGet();
    const metaOffJson = (await metaOffRes.json()) as {
      demoAuthEnabled: boolean;
      demoCards: unknown[];
    };
    expect(metaOffJson.demoAuthEnabled).toBe(false);
    expect(metaOffJson.demoCards).toEqual([]);
  });

  // ── SEC-11: Edge Web Crypto HMAC verification & Next middleware ───────────────────────────────
  it("SEC-11: verifies Web Crypto HMAC signatures & expiry in Edge middleware", async () => {
    const secret = process.env.PHOENIX_AUTH_SECRET!;
    const validToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      gen: 0,
    });

    const verified = await verifySessionTokenEdge(validToken, secret, true);
    expect(verified).not.toBeNull();
    expect(verified?.accountId).toBe("acc-student");
    expect(verified?.role).toBe("student");

    // Forged signature rejected
    const [hdr, pay] = validToken.split(".");
    const forgedToken = `${hdr}.${pay}.forged-signature-bytes`;
    expect(await verifySessionTokenEdge(forgedToken, secret, true)).toBeNull();

    // Tampered payload rejected
    const tamperedPayload = Buffer.from(
      JSON.stringify({ accountId: "acc-admin", role: "admin", exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString("base64url");
    expect(await verifySessionTokenEdge(`${hdr}.${tamperedPayload}.${validToken.split(".")[2]}`, secret, true)).toBeNull();

    // Wrong secret rejected
    expect(await verifySessionTokenEdge(validToken, "wrong-secret-completely", true)).toBeNull();

    // Expired token rejected
    const expiredToken = signSessionToken(
      {
        accountId: "acc-student",
        role: "student",
        email: "student@phoenix.demo",
        name: "Aarav Sharma",
        linkedProfileId: "stu-aarav",
      },
      -10
    );
    expect(await verifySessionTokenEdge(expiredToken, secret, true)).toBeNull();

    // Middleware clears invalid cookie & redirects to /login
    const forgedReq = makeReq("http://localhost:3000/student/projects", { token: forgedToken });
    const forgedRes = await middleware(forgedReq);
    expect(forgedRes.status).toBe(307);
    expect(forgedRes.headers.get("location")).toContain("/login?next=%2Fstudent%2Fprojects");
    expect(forgedRes.headers.get("set-cookie")).toContain("Max-Age=0");

    // Valid token passes middleware cleanly
    const okReq = makeReq("http://localhost:3000/student/projects", { token: validToken });
    const okRes = await middleware(okReq);
    expect(okRes.status).toBe(200);
  });

  // ── SEC-02: Guardian Invitation Verification & Parent Isolation ───────────────────────────────
  it("SEC-02: enforces guardian invite verification, single-use expiry, cross-institution checks & parent scoping", async () => {
    // Register Student A at Northridge High (pending verification -> verify -> authenticated login)
    const { token: stuToken } = await registerPendingVerifyAndSignIn({
      name: "Riya Nair",
      email: "riya@northridge.edu",
      password: "Password123",
      role: "student",
      institution: "Northridge High",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });

    // Public admin self-registration is blocked; provision an authorized external Phoenix admin fixture
    const { token: phoenixAdminToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "ext-phx-adm",
      role: "admin",
      name: "External Phoenix Admin",
      email: "extadmin@phoenixschool.org",
      password: "Password123",
      institution: "Phoenix International School",
    });
    const dbAfterStu = await readServerDb();
    const riyaStudent = dbAfterStu.students.find((s) => s.email === "riya@northridge.edu")!;
    const crossAdminInviteRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: phoenixAdminToken,
        body: { studentId: riyaStudent.id },
      })
    );
    expect(crossAdminInviteRes.status).toBe(403);

    // Parent signup WITHOUT guardianInviteCode fails (400)
    const missingCodeParentRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Suresh Nair",
          email: "suresh@family.org",
          password: "Password123",
          role: "parent",
          childEmail: "riya@northridge.edu",
        },
      })
    );
    expect(missingCodeParentRes.status).toBe(400);

    // Student generates guardian invite code
    const inviteRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: stuToken,
        body: {},
      })
    );
    expect(inviteRes.status).toBe(200);
    const inviteJson = (await inviteRes.json()) as {
      ok: boolean;
      inviteCode: string;
      expiresAt: string;
    };
    expect(inviteJson.ok).toBe(true);
    expect(inviteJson.inviteCode).toMatch(/^PHX-GDN-/);

    // GET /api/phoenix strips codeHash from student view
    const stuViewRes = await phoenixGet(makeReq("http://localhost/api/phoenix", { token: stuToken }));
    const stuViewJson = (await stuViewRes.json()) as { db: PhoenixDatabase };
    expect(stuViewJson.db.guardianInvites?.length).toBe(1);
    expect(stuViewJson.db.guardianInvites?.[0].codeHash).toBeUndefined();

    // Wrong guardian invite code rejected (403)
    const wrongCodeRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Suresh Nair",
          email: "suresh@family.org",
          password: "Password123",
          role: "parent",
          childEmail: "riya@northridge.edu",
          guardianInviteCode: "PHX-GDN-000000-000000",
        },
      })
    );
    expect(wrongCodeRes.status).toBe(403);

    // Valid invite code succeeds with pending email verification, then verify & login
    const { token: parentToken } = await registerPendingVerifyAndSignIn({
      name: "Suresh Nair",
      email: "suresh@family.org",
      password: "Password123",
      role: "parent",
      childEmail: "riya@northridge.edu",
      guardianInviteCode: inviteJson.inviteCode,
      relation: "Father",
    });

    // Reusing the same invite code fails (403)
    const reuseRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Fake Parent",
          email: "intruder@family.org",
          password: "Password123",
          role: "parent",
          childEmail: "riya@northridge.edu",
          guardianInviteCode: inviteJson.inviteCode,
        },
      })
    );
    expect(reuseRes.status).toBe(403);

    // Parent /api/phoenix view returns ONLY Riya Nair, zero unrelated seed students
    const parentDbRes = await phoenixGet(makeReq("http://localhost/api/phoenix", { token: parentToken }));
    expect(parentDbRes.status).toBe(200);
    const parentDbJson = (await parentDbRes.json()) as { db: PhoenixDatabase };
    expect(parentDbJson.db.students).toHaveLength(1);
    expect(parentDbJson.db.students[0].email).toBe("riya@northridge.edu");
    expect(parentDbJson.db.parents[0].childStudentId).toBe(riyaStudent.id);
    const dbWithParentAcct = await readServerDb();
    expect(
      dbWithParentAcct.accounts.find((a) => a.email === "suresh@family.org")?.institution
    ).toBe("Northridge High");
  });

  // ── SEC-03: Public Admin Registration Rejection & Cross-Tenant Admin Boundaries ─────────────
  it("SEC-03: rejects public admin signup even with invite codes & isolates authorized institution admins across tenants", async () => {
    // Public admin self-registration must ALWAYS be rejected even in production with PHOENIX_ADMIN_INVITE_CODE set
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.PHOENIX_ADMIN_INVITE_CODE = "INST-ADMIN-SECRET-2026";

    for (const extraBody of [
      {},
      { adminInviteCode: "WRONG-CODE" },
      { adminInviteCode: "INST-ADMIN-SECRET-2026" },
    ]) {
      const publicAdminRes = await registerPost(
        makeReq("http://localhost/api/auth/register", {
          method: "POST",
          body: {
            name: "Rogue Admin",
            email: "rogue@northridge.edu",
            password: "Password123",
            role: "admin",
            institution: "Northridge High",
            ...extraBody,
          },
        })
      );
      expect(publicAdminRes.status).toBe(403);
      const errJson = (await publicAdminRes.json()) as { code?: string };
      expect(errJson.code).toBe("ROLE_INVITATION_REQUIRED");
    }

    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    const { token: northridgeAdminToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "northridge-adm",
      role: "admin",
      name: "Northridge Admin",
      email: "admin@northridge.edu",
      password: "Password123",
      institution: "Northridge High",
    });

    // Register and verify a non-demo student at Phoenix International School
    await registerPendingVerifyAndSignIn({
      name: "Kiran Patel",
      email: "kiran@phoenix.org",
      password: "Password123",
      role: "student",
      institution: "Phoenix International School",
      stageId: "stage_2_9_10",
      classOrYear: "Class 9",
      age: 14,
    });
    const db = await readServerDb();
    const kiranAccount = db.accounts.find((a) => a.email === "kiran@phoenix.org")!;

    // Northridge Admin cannot reset Kiran's Phoenix International account (403 + audit logged)
    process.env.RESEND_API_KEY = "re_test_mock_key";
    const crossResetRes = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: northridgeAdminToken,
        body: { accountId: kiranAccount.id },
      })
    );
    expect(crossResetRes.status).toBe(403);

    const dbAfterCross = await readServerDb();
    expect(
      dbAfterCross.auditLogs?.some(
        (log) =>
          log.action === "ADMIN_CROSS_TENANT_RESET_BLOCKED" &&
          log.targetId === kiranAccount.id
      )
    ).toBe(true);

    // Admin add_student_record enforces actor's institution instead of trusting client spoofing
    const addStudentRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: northridgeAdminToken,
        body: {
          action: "add_student_record",
          student: {
            name: "Aditi Joshi",
            email: "aditi@northridge.edu",
            institution: "Harvard University",
            stageId: "stage_1_6_8",
            classOrYear: "Class 7",
            age: 12,
            location: "Pune",
            bio: "",
            interests: [],
            teacherIds: [],
            skills: [],
            completedProjectsCount: 0,
            overallProgress: 0,
            streakDays: 0,
            badges: [],
            timeline: [],
            isAdultEligibleForRecruitment: true,
            consentToRecruiterDiscovery: true,
          },
        },
      })
    );
    expect(addStudentRes.status).toBe(200);
    const dbAfterAdd = await readServerDb();
    const createdAditi = dbAfterAdd.students.find((s) => s.email === "aditi@northridge.edu")!;
    expect(createdAditi.institution).toBe("Northridge High");
    expect(createdAditi.isAdultEligibleForRecruitment).toBe(false);
    expect(createdAditi.consentToRecruiterDiscovery).toBe(false);
  });

  // ── SEC-07 & SEC-09: Password Reset / Change Token Redaction & Session Invalidation ─────────
  it("SEC-07 & SEC-09: never leaks reset tokens & revokes old sessions on reset/change password", async () => {
    const { token: initialToken } = await registerPendingVerifyAndSignIn({
      name: "Vikram Sethi",
      email: "vikram@learner.org",
      password: "InitialPassword1",
      role: "student",
      institution: "Sunrise School",
      stageId: "stage_3_11_12",
      classOrYear: "Class 12",
      age: 17,
    });

    // forgot-password never exposes devResetPath/token even outside production
    const forgotRes = await forgotPasswordPost(
      makeReq("http://localhost/api/auth/forgot-password", {
        method: "POST",
        body: { email: "vikram@learner.org" },
      })
    );
    expect(forgotRes.status).toBe(200);
    const forgotJson = (await forgotRes.json()) as Record<string, unknown>;
    expect(forgotJson.ok).toBe(true);
    expect(forgotJson.devResetPath).toBeUndefined();
    expect(forgotJson.resetPath).toBeUndefined();
    expect(forgotJson.token).toBeUndefined();

    // admin-reset-link returns 503 when RESEND_API_KEY missing & never leaks raw link
    const { token: sunriseAdminToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "sunrise-adm",
      role: "admin",
      name: "Sunrise Admin",
      email: "admin@sunrise.org",
      password: "AdminPassword1",
      institution: "Sunrise School",
    });
    const dbNow = await readServerDb();
    const vikramAcct = dbNow.accounts.find((a) => a.email === "vikram@learner.org")!;

    delete process.env.RESEND_API_KEY;
    const unconfiguredAdminReset = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: sunriseAdminToken,
        body: { accountId: vikramAcct.id },
      })
    );
    expect(unconfiguredAdminReset.status).toBe(503);
    const uncfgJson = (await unconfiguredAdminReset.json()) as Record<string, unknown>;
    expect(uncfgJson.resetPath).toBeUndefined();

    // When RESEND_API_KEY IS configured, dispatches email cleanly and returns redacted JSON
    process.env.RESEND_API_KEY = "re_test_valid";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ id: "email_1" }), { status: 200 }))
    );
    const emailedAdminReset = await adminResetLinkPost(
      makeReq("http://localhost/api/auth/admin-reset-link", {
        method: "POST",
        token: sunriseAdminToken,
        body: { accountId: vikramAcct.id },
      })
    );
    expect(emailedAdminReset.status).toBe(200);
    const emailedJson = (await emailedAdminReset.json()) as Record<string, unknown>;
    expect(emailedJson.deliveredVia).toBe("email");
    expect(emailedJson.resetPath).toBeUndefined();
    expect(emailedJson.token).toBeUndefined();
    vi.unstubAllGlobals();

    // Change password with wrong current password fails (401)
    const wrongCurrentRes = await changePasswordPost(
      makeReq("http://localhost/api/auth/change-password", {
        method: "POST",
        token: initialToken,
        body: { currentPassword: "WrongPassword9", newPassword: "UpdatedPassword2" },
      })
    );
    expect(wrongCurrentRes.status).toBe(401);

    // Change password succeeds, invalidates initialToken, and issues new valid cookie
    const changeOkRes = await changePasswordPost(
      makeReq("http://localhost/api/auth/change-password", {
        method: "POST",
        token: initialToken,
        body: { currentPassword: "InitialPassword1", newPassword: "UpdatedPassword2" },
      })
    );
    expect(changeOkRes.status).toBe(200);
    const rotatedToken = extractSessionCookie(changeOkRes.headers.get("set-cookie"))!;
    expect(rotatedToken).toBeTruthy();
    expect(rotatedToken).not.toBe(initialToken);

    // Old token immediately rejected on both /api/phoenix & /api/auth/me
    const oldPhoenix = await phoenixGet(makeReq("http://localhost/api/phoenix", { token: initialToken }));
    expect(oldPhoenix.status).toBe(401);
    const oldMe = await meGet(makeReq("http://localhost/api/auth/me", { token: initialToken }));
    expect(((await oldMe.json()) as { authenticated: boolean }).authenticated).toBe(false);

    // New rotated token works
    const newMe = await meGet(makeReq("http://localhost/api/auth/me", { token: rotatedToken }));
    expect(((await newMe.json()) as { authenticated: boolean }).authenticated).toBe(true);

    // Reset-password via token increments sessionGeneration again and invalidates rotatedToken too
    const dbLatest = await readServerDb();
    const updatedVikram = dbLatest.accounts.find((a) => a.id === vikramAcct.id)!;
    const issued = issuePasswordResetForAccount(dbLatest, updatedVikram, "email");
    await writeServerDb(issued.nextDb);

    const resetDoneRes = await resetPasswordPost(
      makeReq("http://localhost/api/auth/reset-password", {
        method: "POST",
        body: { token: issued.rawToken, password: "ResetFinalPassword3" },
      })
    );
    expect(resetDoneRes.status).toBe(200);

    const postResetCheck = await phoenixGet(
      makeReq("http://localhost/api/phoenix", { token: rotatedToken })
    );
    expect(postResetCheck.status).toBe(401);
  });

  // ── SEC-05: Dual IP+Account Login Rate Limiting & Direct Supabase Audit Logging ───────────
  it("SEC-05: rate-limits repeated failed logins across IPs and checks distributed Supabase rate limits & audit_logs", async () => {
    const regRateRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Rate Limited Student",
          email: "ratetest@learner.org",
          password: "StrongPassword1",
          role: "student",
          institution: "Sunrise School",
          stageId: "stage_2_9_10",
          classOrYear: "Class 10",
          age: 15,
        },
      })
    );
    expect(regRateRes.status).toBe(201);
    const regRateJson = (await regRateRes.json()) as { developmentVerificationUrl?: string };

    // Wrong passwords against an unverified account must return 401 and trigger IP rate-limiting (never leak 403 or bypass limiter)
    for (let i = 1; i <= 5; i++) {
      const sameIpFail = await loginPost(
        makeReq("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.1" },
          body: { email: "ratetest@learner.org", password: "WrongPassword" },
        })
      );
      expect(sameIpFail.status).toBe(401);
    }

    const sameIpBlocked = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.1" },
        body: { email: "ratetest@learner.org", password: "StrongPassword1" },
      })
    );
    expect(sameIpBlocked.status).toBe(429);
    expect(sameIpBlocked.headers.get("Retry-After")).toBeTruthy();

    // Verify email before testing post-reset login recovery
    const verifyTok = new URL(regRateJson.developmentVerificationUrl!).searchParams.get("token")!;
    const verifyRateRes = await verifyEmailPost(
      makeReq("http://localhost/api/auth/verify-email", {
        method: "POST",
        body: { token: verifyTok },
      })
    );
    expect(verifyRateRes.status).toBe(200);

    // 10 failed logins across 10 rotating IPs trigger account-wide lockout (429 on 11th)
    resetAllRateLimitsForTests();
    for (let i = 1; i <= 10; i++) {
      const failRes = await loginPost(
        makeReq("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": `198.51.100.${i}` },
          body: { email: "ratetest@learner.org", password: "WrongPassword" },
        })
      );
      expect(failRes.status).toBe(401);
    }

    const blockedRes = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.99" },
        body: { email: "ratetest@learner.org", password: "StrongPassword1" },
      })
    );
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get("Retry-After")).toBeTruthy();

    // Completing password reset clears lockout immediately
    const dbCur = await readServerDb();
    const acct = dbCur.accounts.find((a) => a.email === "ratetest@learner.org")!;
    const resetIssued = issuePasswordResetForAccount(dbCur, acct, "email");
    await writeServerDb(resetIssued.nextDb);

    const resetRes = await resetPasswordPost(
      makeReq("http://localhost/api/auth/reset-password", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.99" },
        body: { token: resetIssued.rawToken, password: "RecoveredPassword2" },
      })
    );
    expect(resetRes.status).toBe(200);

    const postResetLogin = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.99" },
        body: { email: "ratetest@learner.org", password: "RecoveredPassword2" },
      })
    );
    expect(postResetLogin.status).toBe(200);

    // Production Supabase mode: checkDistributedLoginRateLimit enforces login_rate_limits table/RPC directly
    // and failed logins record both distributed RPC attempt and direct /rest/v1/audit_logs POST without phoenix_state upsert.
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://mocked.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

    const dbWithKnownUser = createSeedDatabase();
    dbWithKnownUser.accounts.push({
      ...acct,
      emailVerified: true,
      passwordHash: hashPassword("RecoveredPassword2"),
    });

    const supabaseCalls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        supabaseCalls.push({ url, method });

        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: dbWithKnownUser, revision: 5 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/login_rate_limits") && method === "GET") {
          return new Response(
            JSON.stringify({
              attempt_count: 10,
              window_started_at: new Date().toISOString(),
              blocked_until: null,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
        return new Response(JSON.stringify([]), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      })
    );

    const distCheck = await checkDistributedLoginRateLimit("203.0.113.10", "ratetest@learner.org");
    expect(distCheck.allowed).toBe(false);
    expect(distCheck.retryAfterSeconds).toBe(900);

    // Trigger one failed login via direct production RPC + audit_logs mode
    resetAllRateLimitsForTests();
    supabaseCalls.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        supabaseCalls.push({ url, method });
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: dbWithKnownUser, revision: 5 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/login_rate_limits") && method === "GET") {
          return new Response(JSON.stringify(null), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/rpc/check_and_record_rate_limit")) {
          return new Response(
            JSON.stringify([{ allowed: true, remaining: 4, retry_after_seconds: 0 }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );

    const failedSupaLogin = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "ratetest@learner.org", password: "WrongPassword" },
      })
    );
    expect(failedSupaLogin.status).toBe(401);
    expect(
      supabaseCalls.some((c) => c.url.includes("/rest/v1/audit_logs") && c.method === "POST")
    ).toBe(true);
    expect(
      supabaseCalls.some((c) => c.url.includes("/rest/v1/rpc/check_and_record_rate_limit"))
    ).toBe(true);
    expect(
      supabaseCalls.some(
        (c) => c.url.includes("/rest/v1/phoenix_state") && c.method !== "GET"
      )
    ).toBe(false);
  });

  // ── SEC-04, SEC-06, SEC-08, SEC-12: Ownership, Notifications, URLs & Six Roles ────────────
  it("SEC-04/06/08/12: enforces notification, job, interview, counsellor, teacher & student ownership + URL safety", async () => {
    // Register & verify Student A & Student B (non-demo users)
    const { token: stuAToken } = await registerPendingVerifyAndSignIn({
      name: "Student A",
      email: "stua@school.edu",
      password: "Password123",
      role: "student",
      institution: "Alpha Academy",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });
    await registerPendingVerifyAndSignIn({
      name: "Student B",
      email: "stub@school.edu",
      password: "Password123",
      role: "student",
      institution: "Alpha Academy",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });
    const dbBase = await readServerDb();
    const stuA = dbBase.students.find((s) => s.email === "stua@school.edu")!;
    const stuB = dbBase.students.find((s) => s.email === "stub@school.edu")!;

    // Seed owned notifications for Student A and Student B
    await writeServerDb({
      ...dbBase,
      notifications: [
        {
          id: "notif-stuA",
          recipientRole: "student",
          recipientProfileId: stuA.id,
          title: "Notif A",
          message: "Owned by A",
          category: "security",
          createdAt: "2026-12-10T10:00:00.000Z",
          read: false,
        },
        {
          id: "notif-stuB",
          recipientRole: "student",
          recipientProfileId: stuB.id,
          title: "Notif B",
          message: "Owned by B",
          category: "security",
          createdAt: "2026-12-10T10:00:00.000Z",
          read: false,
        },
        ...dbBase.notifications,
      ],
    });

    // Notification ownership: Student A blocked from Student B's notification (403)
    const crossRead = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuAToken,
        body: { action: "mark_notif_read", notifId: "notif-stuB" },
      })
    );
    expect(crossRead.status).toBe(403);

    const crossDismiss = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuAToken,
        body: { action: "dismiss_notif", notifId: "notif-stuB" },
      })
    );
    expect(crossDismiss.status).toBe(403);

    // mark_all_notifs_read marks ONLY Student A's notifications, leaving Student B unread
    const markAllA = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuAToken,
        body: { action: "mark_all_notifs_read", role: "student" },
      })
    );
    expect(markAllA.status).toBe(200);
    const dbPostNotifs = await readServerDb();
    expect(dbPostNotifs.notifications.find((n) => n.id === "notif-stuA")?.read).toBe(true);
    expect(dbPostNotifs.notifications.find((n) => n.id === "notif-stuB")?.read).toBe(false);

    // URL validation: reject javascript: & data: links in save_or_submit and /api/evaluate
    const projectId = dbPostNotifs.projects[0].id;
    const xssSaveRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: stuAToken,
        body: {
          action: "save_or_submit",
          studentId: stuA.id,
          projectId,
          mode: "submit",
          payload: {
            title: "Solar Test",
            summary: "Detailed summary text",
            approach: "Modular step approach",
            deliverableUrl: "javascript:alert(document.cookie)",
            artifactNotes: "",
            reflection: "",
            completedMilestones: [],
          },
        },
      })
    );
    expect(xssSaveRes.status).toBe(400);

    const xssEvalRes = await evaluatePost(
      makeReq("http://localhost/api/evaluate", {
        method: "POST",
        token: stuAToken,
        body: {
          projectId,
          progress: {
            id: "sp-xss",
            studentId: stuA.id,
            projectId,
            status: "submitted",
            submission: {
              id: "sub-xss",
              title: "Solar Test",
              summary: "Detailed summary text",
              approach: "Modular step approach",
              deliverableUrl: "data:text/html,<script>alert(1)</script>",
            },
          },
        },
      })
    );
    expect(xssEvalRes.status).toBe(400);

    // Teacher cross-institution isolation (authorized fixture after verifying public teacher signup rejection)
    const { token: alphaTeacherToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "alpha-tea",
      role: "teacher",
      name: "Alpha Teacher",
      email: "teacher@alpha.edu",
      password: "Password123",
      institution: "Alpha Academy",
    });

    const crossAssignRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: alphaTeacherToken,
        body: {
          action: "teacher_assign",
          studentId: "stu-aarav", // Phoenix International School
          projectId,
          deadline: "2026-12-30",
          note: "Attempted cross-school assignment",
        },
      })
    );
    expect(crossAssignRes.status).toBe(403);

    // Unassigned student is blocked (403) until teacher is linked to that student
    const unassignedRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: alphaTeacherToken,
        body: {
          action: "teacher_assign",
          studentId: stuA.id,
          projectId,
          deadline: "2026-12-30",
          note: "Before roster assignment",
        },
      })
    );
    expect(unassignedRes.status).toBe(403);

    // Assign alphaTeacher to stuA in roster -> now allowed (200), external stu-aarav still 403
    const dbPreRoster = await readServerDb();
    const alphaTeacherProfile = dbPreRoster.teachers.find(
      (t) => t.email === "teacher@alpha.edu"
    )!;
    await writeServerDb({
      ...dbPreRoster,
      students: dbPreRoster.students.map((st) =>
        st.id === stuA.id ? { ...st, teacherIds: [alphaTeacherProfile.id] } : st
      ),
    });

    const sameAssignRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: alphaTeacherToken,
        body: {
          action: "teacher_assign",
          studentId: stuA.id, // Alpha Academy assigned roster student
          projectId,
          deadline: "2026-12-30",
          note: "Complete Milestone 1 by Friday.",
        },
      })
    );
    expect(sameAssignRes.status).toBe(200);

    // Counsellor ownership: external counsellor blocked from completing Dr. Kavita's meeting
    const { token: extCounsellorToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "alpha-cou",
      role: "counsellor",
      name: "External Counsellor",
      email: "counsellor@alpha.edu",
      password: "Password123",
      institution: "Alpha Academy",
    });
    const crossMeetingRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: extCounsellorToken,
        body: {
          action: "complete_meeting",
          meetingId: "gm-1", // Owned by cou-kavita for stu-aarav
          summaryNotes: "Unauthorized note overwrite",
        },
      })
    );
    expect(crossMeetingRes.status).toBe(403);

    // Recruiter ownership: server-authoritative company + cross-company toggle/interview block
    const { token: recAToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "acme-rec",
      role: "recruiter",
      name: "Recruiter One",
      email: "hr@acme.io",
      password: "Password123",
      institution: "Acme Corp",
      companyName: "Acme Corp",
    });
    const { token: recBToken } = await provisionVerifiedPrivilegedUser({
      idSuffix: "beta-rec",
      role: "recruiter",
      name: "Recruiter Two",
      email: "hr@beta.io",
      password: "Password123",
      institution: "Beta Corp",
      companyName: "Beta Corp",
    });

    const createJobRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recAToken,
        body: {
          action: "create_job",
          job: {
            companyId: "comp-novapay",
            companyName: "Spoofed Competitor Name",
            title: "Graduate Data Engineer",
            location: "Bengaluru",
            workMode: "Hybrid",
            employmentType: "Full-time",
            salaryBand: "₹9 LPA",
            description: "Build analytics pipelines with SQL and Python.",
            requiredSkills: [{ name: "SQL", minLevel: 70 }],
            eligibleDegrees: ["B.Tech Computer Science"],
          },
        },
      })
    );
    expect(createJobRes.status).toBe(200);
    const dbAfterJob = await readServerDb();
    const createdJob = dbAfterJob.jobs.find((j) => j.title === "Graduate Data Engineer")!;
    expect(createdJob.companyName).toBe("Acme Corp");

    // Recruiter B cannot toggle Recruiter A's job
    const crossToggleRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recBToken,
        body: { action: "toggle_job_status", jobId: createdJob.id, status: "closed" },
      })
    );
    expect(crossToggleRes.status).toBe(403);

    // Recruiter B cannot schedule interview on Recruiter A's job (even for consenting adult grad-rohan)
    const crossScheduleRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recBToken,
        body: {
          action: "schedule_interview",
          applicationId: "app-cross",
          jobId: createdJob.id,
          candidateId: "grad-rohan",
          companyName: "Acme Corp",
          jobTitle: "Graduate Data Engineer",
          scheduledFor: "2026-12-28T10:00:00.000Z",
          mode: "Video Panel",
          interviewer: "Beta HR",
        },
      })
    );
    expect(crossScheduleRes.status).toBe(403);

    // Recruiter A schedules interview on own job -> succeeds, Recruiter B cannot update it (403)
    const ownScheduleRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recAToken,
        body: {
          action: "schedule_interview",
          applicationId: "app-own",
          jobId: createdJob.id,
          candidateId: "grad-rohan",
          companyName: "Acme Corp",
          jobTitle: "Graduate Data Engineer",
          scheduledFor: "2026-12-28T10:00:00.000Z",
          mode: "Video Panel",
          interviewer: "Acme Engineering",
        },
      })
    );
    expect(ownScheduleRes.status).toBe(200);
    const dbAfterInterview = await readServerDb();
    const createdInterview = dbAfterInterview.interviews.find((i) => i.jobId === createdJob.id)!;
    expect(createdInterview.companyName).toBe("Acme Corp");

    const crossUpdateInterviewRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: recBToken,
        body: {
          action: "update_interview",
          interviewId: createdInterview.id,
          status: "rescheduled",
          notes: "Sabotage",
        },
      })
    );
    expect(crossUpdateInterviewRes.status).toBe(403);

    // Silence unused import check for hashGuardianInviteCode if referenced directly
    expect(hashGuardianInviteCode("phx-gdn-test")).toHaveLength(64);
  });

  // ── SEC-10: Server-Only Demo Flag Enforcement ───────────────────────────────────────────────
  it("SEC-10: ignores NEXT_PUBLIC_ENABLE_DEMO_AUTH in production without server-only PHOENIX_ENABLE_DEMO_SHOWCASE", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH = "true";
    delete process.env.PHOENIX_ENABLE_DEMO_SHOWCASE;

    // Login metadata suppresses demo cards in customer production
    const metaRes = await authMetaGet();
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as {
      demoAuthEnabled: boolean;
      demoCards: unknown[];
    };
    expect(metaJson.demoAuthEnabled).toBe(false);
    expect(metaJson.demoCards).toEqual([]);

    // Password demo login blocked with 403
    const demoPassRes = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "student@phoenix.demo", password: "Phoenix123" },
      })
    );
    expect(demoPassRes.status).toBe(403);

    // quickDemoRole blocked with 403 even with an active isDemo token
    const demoToken = signSessionToken({
      accountId: "acc-student",
      role: "student",
      email: "student@phoenix.demo",
      name: "Aarav Sharma",
      linkedProfileId: "stu-aarav",
      isDemo: true,
    });
    const quickRes = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        token: demoToken,
        body: { quickDemoRole: "admin" },
      })
    );
    expect(quickRes.status).toBe(403);
  });

  // ── SEC-12: Demo Reset Disabled in Production & Isolated to Demo Records ────────────────────
  it("SEC-12: permanently disables reset in production & preserves registered customer data on dev demo reset", async () => {
    // Register & verify a customer student
    await registerPendingVerifyAndSignIn({
      name: "Customer Learner",
      email: "customer@school.org",
      password: "Password123",
      role: "student",
      institution: "Customer School",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });

    const devAdminToken = signSessionToken({
      accountId: "acc-admin",
      role: "admin",
      email: "admin@phoenix.demo",
      name: "Admin",
      linkedProfileId: "adm-vikram",
      isDemo: true,
    });

    // Mutate a demo student record so we can verify demo state resets cleanly
    const dbMutated = await readServerDb();
    await writeServerDb({
      ...dbMutated,
      students: dbMutated.students.map((st) =>
        st.id === "stu-aarav" ? { ...st, bio: "Temporary demo mutation" } : st
      ),
    });

    // Production reset is ALWAYS 403 even if ALLOW_DEMO_RESET="true"
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.ALLOW_DEMO_RESET = "true";
    const prodResetRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: devAdminToken,
        body: { action: "reset" },
      })
    );
    expect(prodResetRes.status).toBe(403);

    // Non-production reset restores demo bio while keeping customer@school.org intact
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    const devResetRes = await phoenixPost(
      makeReq("http://localhost/api/phoenix", {
        method: "POST",
        token: devAdminToken,
        body: { action: "reset" },
      })
    );
    expect(devResetRes.status).toBe(200);

    const dbAfterReset = await readServerDb();
    expect(dbAfterReset.students.find((s) => s.id === "stu-aarav")?.bio).not.toBe(
      "Temporary demo mutation"
    );
    expect(
      dbAfterReset.accounts.some((a) => a.email === "customer@school.org")
    ).toBe(true);
    expect(
      dbAfterReset.students.some((s) => s.email === "customer@school.org")
    ).toBe(true);
  });

  // ── SEC-09: Database Revocation & No Silent Auth Failures ───────────────────────────────────
  it("SEC-09: enforces revoked_sessions DB check & surfaces persistence/email failures instead of succeeding silently", async () => {
    const db = await readServerDb();
    const { token: userToken } = await registerPendingVerifyAndSignIn({
      name: "Audit Checked User",
      email: "audituser@school.org",
      password: "Password123",
      role: "student",
      institution: "Audit School",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });
    const dbWithUser = await readServerDb();
    void db;

    // 1) Mock Supabase where revoked_sessions returns a matching jti even though phoenix_state.revokedSessions is empty
    clearServerDbCacheForTests();
    process.env.SUPABASE_URL = "https://mocked.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(
            JSON.stringify({ payload: { ...dbWithUser, revokedSessions: [] }, revision: 9 }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/rest/v1/revoked_sessions") && method === "GET") {
          return new Response(JSON.stringify({ jti: "revoked-in-db" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );

    const revokedByDb = await phoenixGet(
      makeReq("http://localhost/api/phoenix", { token: userToken })
    );
    expect(revokedByDb.status).toBe(401);

    // 2) If revoked_sessions lookup fails (HTTP 500), requireAuthenticatedActor fails CLOSED (503)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: dbWithUser, revision: 9 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/phoenix_state") && method === "PATCH") {
          return new Response(JSON.stringify([{ revision: 10 }]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/revoked_sessions")) {
          return new Response(JSON.stringify({ message: "db error" }), { status: 500 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );
    const dbErrAuthRes = await phoenixGet(
      makeReq("http://localhost/api/phoenix", { token: userToken })
    );
    expect(dbErrAuthRes.status).toBe(503);

    // 3) Logout clears browser cookie cleanly AND reports 503 if revoked_sessions mirror fails
    const failedLogoutRes = await logoutPost(
      makeReq("http://localhost/api/auth/logout", {
        method: "POST",
        token: userToken,
      })
    );
    expect(failedLogoutRes.status).toBe(503);
    expect(failedLogoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

    // 4) Login surfaces 503 when direct audit_logs write returns HTTP 500
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: dbWithUser, revision: 9 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/phoenix_state") && method === "PATCH") {
          return new Response(JSON.stringify([{ revision: 10 }]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/audit_logs") && method === "POST") {
          return new Response(JSON.stringify({ message: "audit down" }), { status: 500 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );
    const failedAuditLoginRes = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "audituser@school.org", password: "Password123" },
      })
    );
    expect(failedAuditLoginRes.status).toBe(503);

    // 5) Forgot password surfaces 502 if configured email provider returns HTTP 500
    process.env.RESEND_API_KEY = "re_mock_live";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: dbWithUser, revision: 9 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/phoenix_state") && method === "PATCH") {
          return new Response(JSON.stringify([{ revision: 10 }]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("api.resend.com")) {
          return new Response(JSON.stringify({ message: "Resend error" }), { status: 500 });
        }
        return new Response(JSON.stringify([]), { status: 201 });
      })
    );
    const failedEmailForgotRes = await forgotPasswordPost(
      makeReq("http://localhost/api/auth/forgot-password", {
        method: "POST",
        body: { email: "audituser@school.org" },
      })
    );
    expect(failedEmailForgotRes.status).toBe(502);
  });

  // ── Guardian Invite Expiry & Anti-Transfer Check ───────────────────────────────────────────
  it("SEC-02 Regression: rejects expired guardian invite codes & prevents transferring codes to another child", async () => {
    const { token: stuAToken } = await registerPendingVerifyAndSignIn({
      name: "Child Alpha",
      email: "alpha@school.org",
      password: "Password123",
      role: "student",
      institution: "Twin School",
      stageId: "stage_1_6_8",
      classOrYear: "Class 7",
      age: 12,
    });
    await registerPendingVerifyAndSignIn({
      name: "Child Beta",
      email: "beta@school.org",
      password: "Password123",
      role: "student",
      institution: "Twin School",
      stageId: "stage_1_6_8",
      classOrYear: "Class 7",
      age: 12,
    });

    const invRes = await guardianInvitePost(
      makeReq("http://localhost/api/auth/guardian-invite", {
        method: "POST",
        token: stuAToken,
        body: {},
      })
    );
    const invJson = (await invRes.json()) as { inviteCode: string };

    // Transferring Child Alpha's invite code to Child Beta fails (403) & does NOT mark invite used
    const transferRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Intruder Parent",
          email: "intruder.beta@family.org",
          password: "Password123",
          role: "parent",
          childEmail: "beta@school.org",
          guardianInviteCode: invJson.inviteCode,
        },
      })
    );
    expect(transferRes.status).toBe(403);

    // Expire Child Alpha's invite and confirm expired invite returns 403
    const dbCur = await readServerDb();
    await writeServerDb({
      ...dbCur,
      guardianInvites: (dbCur.guardianInvites ?? []).map((inv) =>
        inv.studentEmail === "alpha@school.org"
          ? { ...inv, expiresAt: new Date(Date.now() - 60_000).toISOString() }
          : inv
      ),
    });

    const expiredRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Late Parent",
          email: "late.alpha@family.org",
          password: "Password123",
          role: "parent",
          childEmail: "alpha@school.org",
          guardianInviteCode: invJson.inviteCode,
        },
      })
    );
    expect(expiredRes.status).toBe(403);
  });

  // ── Email Verification Token Expiry, Deactivation Preservation & Pre-Verify API Block ──────
  it("Email Verification Regression: rejects expired tokens, preserves deactivation state, and blocks unverified tokens at API boundary", async () => {
    const regRes = await registerPost(
      makeReq("http://localhost/api/auth/register", {
        method: "POST",
        body: {
          name: "Verification Guard User",
          email: "verifyguard@school.org",
          password: "Password123",
          role: "student",
          institution: "Guard School",
          stageId: "stage_2_9_10",
          classOrYear: "Class 10",
          age: 15,
        },
      })
    );
    expect(regRes.status).toBe(201);
    const regJson = (await regRes.json()) as { developmentVerificationUrl?: string };
    const token = new URL(regJson.developmentVerificationUrl!).searchParams.get("token")!;

    const dbPending = await readServerDb();
    const pendingAcct = dbPending.accounts.find((a) => a.email === "verifyguard@school.org")!;
    expect(pendingAcct.emailVerified).toBe(false);

    // Even if an attacker held a signed cookie while unverified, requireAuthenticatedActor rejects it (403)
    const preVerifySession = signSessionToken({
      accountId: pendingAcct.id,
      role: pendingAcct.role,
      email: pendingAcct.email,
      name: pendingAcct.name,
      linkedProfileId: pendingAcct.linkedProfileId,
      isDemo: false,
      gen: pendingAcct.sessionGeneration ?? 0,
    });
    const apiAttempt = await phoenixGet(
      makeReq("http://localhost/api/phoenix", { token: preVerifySession })
    );
    expect(apiAttempt.status).toBe(403);

    // Expired verification token is rejected cleanly (400) and keeps emailVerified=false
    await writeServerDb({
      ...dbPending,
      emailVerifications: (dbPending.emailVerifications ?? []).map((entry) =>
        entry.accountId === pendingAcct.id
          ? { ...entry, expiresAt: new Date(Date.now() - 60_000).toISOString() }
          : entry
      ),
    });
    const expiredVerifyRes = await verifyEmailPost(
      makeReq("http://localhost/api/auth/verify-email", {
        method: "POST",
        body: { token },
      })
    );
    expect(expiredVerifyRes.status).toBe(400);
    const dbAfterExpired = await readServerDb();
    expect(
      dbAfterExpired.accounts.find((a) => a.id === pendingAcct.id)?.emailVerified
    ).toBe(false);

    // Admin deactivation must remain intact even if email verification completes
    const { token: freshToken } = await registerPendingVerifyAndSignIn({
      name: "Deactivated Pending User",
      email: "deactivated.verify@school.org",
      password: "Password123",
      role: "student",
      institution: "Guard School",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      age: 15,
    });
    expect(freshToken).toBeTruthy();
    const dbCur = await readServerDb();
    const deactAcct = dbCur.accounts.find((a) => a.email === "deactivated.verify@school.org")!;
    await writeServerDb({
      ...dbCur,
      accounts: dbCur.accounts.map((a) =>
        a.id === deactAcct.id ? { ...a, isActive: false } : a
      ),
    });
    const deactLogin = await loginPost(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { email: "deactivated.verify@school.org", password: "Password123" },
      })
    );
    expect(deactLogin.status).toBe(403);
  });
});
