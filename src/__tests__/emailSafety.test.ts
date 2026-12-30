import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as resendVerificationPost } from "@/app/api/auth/resend-verification/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as adminResetLinkPost } from "@/app/api/auth/admin-reset-link/route";
import {
  isEmailRecipientAllowed,
  redactEmailLogSecrets,
  validateOutboundEmailDispatch,
  validateSenderConfiguration,
  validateStagingEnvironmentIsolation,
} from "@/lib/emailSafety";
import { sendEmailVerificationEmail } from "@/lib/emailVerification";
import { sendPasswordResetEmail } from "@/lib/passwordReset";
import { hashPassword, signSessionToken } from "@/lib/auth";
import {
  clearServerDbCacheForTests,
  DatabaseConfigurationError,
  getPersistenceMode,
  readServerDb,
  writeServerDb,
} from "@/lib/serverDb";
import {
  checkSupabaseConnection,
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from "@/lib/supabaseAdmin";

function makeReq(url: string, body: unknown, cookieToken?: string): NextRequest {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookieToken) {
    headers.set("cookie", `phoenix_session=${cookieToken}`);
  }
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("Staging Resend email safety & Vercel Preview environment isolation", () => {
  let tempDataDir: string;

  beforeEach(async () => {
    tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "phoenix-email-safety-"));
    vi.stubEnv("PHOENIX_DATA_DIR", tempDataDir);
    vi.stubEnv("PHOENIX_AUTH_SECRET", "staging-email-safety-test-secret-0123456789abcdef");
    const db = await readServerDb();
    await writeServerDb(db, { expectedRevision: db.revision });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  });

  it("handles missing Resend API key cleanly without issuing provider requests", async () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("EMAIL_FROM", "Project Phoenix Staging <staging-noreply@qa-phoenix.org>");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@qa-phoenix.org");
    vi.stubEnv("RESEND_API_KEY", "");

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const verif = await sendEmailVerificationEmail(
      "qa@qa-phoenix.org",
      "QA Tester",
      "https://staging.example.org/verify-email?token=tok123"
    );
    const reset = await sendPasswordResetEmail(
      "qa@qa-phoenix.org",
      "QA Tester",
      "https://staging.example.org/reset-password?token=tok123"
    );

    expect(verif).toEqual({ sent: false, configured: false });
    expect(reset).toEqual({ sent: false, configured: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects invalid sender configurations, header injection, sandbox resend.dev, and production domains in staging", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("PHOENIX_PRODUCTION_EMAIL_DOMAIN", "phoenix-prod.org");

    expect(validateSenderConfiguration("").valid).toBe(false);
    expect(validateSenderConfiguration("Project Phoenix <onboarding@resend.dev>").valid).toBe(false);
    expect(validateSenderConfiguration("test@sub.resend.dev").valid).toBe(false);
    expect(validateSenderConfiguration("not-an-email").valid).toBe(false);
    expect(validateSenderConfiguration("bad\r\nBcc: evil@attacker.org <qa@qa-phoenix.org>").valid).toBe(false);
    expect(validateSenderConfiguration("noreply@your-verified-domain.com").valid).toBe(false);
    expect(validateSenderConfiguration("noreply@phoenix-prod.org").valid).toBe(false);
    expect(validateSenderConfiguration("noreply@phoenix-origin.vercel.app").valid).toBe(false);

    const ok = validateSenderConfiguration('"Project Phoenix Staging" <staging@qa-phoenix.org>');
    expect(ok).toEqual({
      valid: true,
      normalizedFrom: "Project Phoenix Staging <staging@qa-phoenix.org>",
      email: "staging@qa-phoenix.org",
      domain: "qa-phoenix.org",
    });
  });

  it("fails closed on missing, empty, or malformed recipient allowlists", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "   ");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST", "");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com,*");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com,");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com\r\nother@example.com");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST", "*.example.com");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);
  });

  it("rejects non-allowlisted destinations, subdomains, and multi-recipient payloads while accepting allowed QA targets", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "QA.User@Example.org");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST", "qa-team.example");

    expect(isEmailRecipientAllowed("qa.user@example.org")).toBe(true);
    expect(isEmailRecipientAllowed("tester@qa-team.example")).toBe(true);
    expect(isEmailRecipientAllowed("outside@example.org")).toBe(false);
    expect(isEmailRecipientAllowed("sub@mail.qa-team.example")).toBe(false);
    expect(isEmailRecipientAllowed("qa.user@example.org,outside@example.org")).toBe(false);
    expect(isEmailRecipientAllowed("qa.user@example.org\r\nBcc: evil@attacker.org")).toBe(false);
    expect(isEmailRecipientAllowed("qa.user@example.org;other@example.org")).toBe(false);
  });

  it("dispatches verification & password reset emails to allowlisted staging recipients and surfaces HTTP & network failures safely with redacted tokens/secrets", async () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("RESEND_API_KEY", "re_staging_secret_abc123");
    vi.stubEnv("EMAIL_FROM", "Project Phoenix Staging <staging-noreply@qa-phoenix.org>");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "verified.qa@qa-phoenix.org");

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const verifOk = await sendEmailVerificationEmail(
      "Verified.QA@qa-phoenix.org",
      "QA User",
      "https://preview.staging.example/verify-email?token=verify_secret_999"
    );
    const resetOk = await sendPasswordResetEmail(
      "verified.qa@qa-phoenix.org",
      "QA User",
      "https://preview.staging.example/reset-password?token=reset_secret_888"
    );

    expect(verifOk).toEqual({ sent: true, configured: true });
    expect(resetOk).toEqual({ sent: true, configured: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(capturedBodies[0]).toMatchObject({
      from: "Project Phoenix Staging <staging-noreply@qa-phoenix.org>",
      to: ["verified.qa@qa-phoenix.org"],
    });

    // HTTP error from Resend
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 }))
    );
    const httpErr = await sendEmailVerificationEmail(
      "verified.qa@qa-phoenix.org",
      "QA User",
      "https://preview.staging.example/verify-email?token=verify_secret_999"
    );
    expect(httpErr).toEqual({
      sent: false,
      configured: true,
      error: "Email provider returned HTTP 403",
    });

    // Network failure containing secret key, bearer token, and reset URL token must be redacted
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(
          "request failed with re_staging_secret_abc123 Bearer abc.def.ghi https://preview.staging.example/reset-password?token=reset_secret_888\r\ninjection"
        );
      })
    );
    const netErr = await sendPasswordResetEmail(
      "verified.qa@qa-phoenix.org",
      "QA User",
      "https://preview.staging.example/reset-password?token=reset_secret_888"
    );
    expect(netErr.sent).toBe(false);
    expect(netErr.configured).toBe(true);
    expect(netErr.error).toBeDefined();
    expect(netErr.error).not.toContain("re_staging_secret_abc123");
    expect(netErr.error).not.toContain("reset_secret_888");
    expect(netErr.error).not.toContain("abc.def.ghi");
    expect(netErr.error).not.toMatch(/[\r\n]/);

    const scrubbed = redactEmailLogSecrets(
      "Failed re_extra_secret ?token=tok123&next=/home https://staging/verify-email?token=vtok"
    );
    expect(scrubbed).not.toContain("re_extra_secret");
    expect(scrubbed).not.toContain("tok123");
    expect(scrubbed).not.toContain("vtok");
  });

  it("rejects production Supabase, production app origin, production Resend key digest, and Preview/production env conflicts", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("PHOENIX_ENV", "production");
    expect(validateStagingEnvironmentIsolation().valid).toBe(false);

    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://preview.example.com");
    expect(validateStagingEnvironmentIsolation().valid).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://phoenix-origin.vercel.app");
    expect(validateStagingEnvironmentIsolation().valid).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://project-phoenix-git-phoenix-improvement-preview.vercel.app");
    vi.stubEnv("SUPABASE_URL", "https://fiqfszrqwyjngkolcdoy.supabase.co");
    expect(validateStagingEnvironmentIsolation().valid).toBe(false);

    vi.stubEnv("SUPABASE_URL", "https://efuunjsqzjmkhpvtjjhh.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://efuunjsqzjmkhpvtjjhh.supabase.co");
    vi.stubEnv("RESEND_API_KEY", "re_reused_prod_key");
    vi.stubEnv(
      "PHOENIX_PRODUCTION_RESEND_API_KEY_SHA256",
      crypto.createHash("sha256").update("re_reused_prod_key").digest("hex")
    );
    vi.stubEnv("EMAIL_FROM", "Project Phoenix Staging <staging@qa-phoenix.org>");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@qa-phoenix.org");

    const blockedProdKey = validateOutboundEmailDispatch("qa@qa-phoenix.org");
    expect(blockedProdKey.allowed).toBe(false);
    expect(blockedProdKey).toMatchObject({ code: "INVALID_API_KEY" });
  });

  it("keeps production outside staging/Preview unchanged when allowlist variables are absent", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PHOENIX_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "re_prod_mock");
    vi.stubEnv("EMAIL_FROM", "Project Phoenix <noreply@phoenix-prod.org>");

    expect(isEmailRecipientAllowed("student@any-school.edu")).toBe(true);
    expect(validateOutboundEmailDispatch("student@any-school.edu").allowed).toBe(true);
  });

  it("blocks disallowed staging recipients across register, resend-verification, forgot-password, and admin-reset-link before persisting accounts or tokens", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("RESEND_API_KEY", "re_staging_test_key");
    vi.stubEnv("EMAIL_FROM", "Project Phoenix Staging <staging@qa-phoenix.org>");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "allowed.qa@qa-phoenix.org");
    vi.stubEnv(
      "NEXT_PUBLIC_APP_URL",
      "https://project-phoenix-git-phoenix-improvement-preview.vercel.app"
    );

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const dbBefore = await readServerDb();
    const adminId = "acc-staging-adm-1";
    const outsideStudentId = "acc-outside-stu-1";
    dbBefore.accounts.push(
      {
        id: adminId,
        email: "admin@qa-phoenix.org",
        passwordHash: hashPassword("AdminPass123!"),
        isDemo: false,
        isActive: true,
        emailVerified: true,
        role: "admin",
        name: "Staging Admin",
        title: "Institution Admin",
        avatarInitials: "SA",
        linkedProfileId: "adm-staging-1",
        institution: "Staging Academy",
        sessionGeneration: 0,
      },
      {
        id: outsideStudentId,
        email: "outside.student@school.org",
        passwordHash: hashPassword("StudentPass123!"),
        isDemo: false,
        isActive: true,
        emailVerified: false,
        role: "student",
        name: "Outside Student",
        title: "Class 10 Learner",
        avatarInitials: "OS",
        linkedProfileId: "stu-outside-1",
        institution: "Staging Academy",
        sessionGeneration: 0,
      }
    );
    await writeServerDb(dbBefore, { expectedRevision: dbBefore.revision });

    // 1. Register with disallowed email returns 503 and does NOT persist an orphan account
    const regBlocked = await registerPost(
      makeReq("https://preview.example/api/auth/register", {
        name: "New Outside",
        email: "blocked.new@school.org",
        password: "StrongPassword1!",
        role: "student",
      })
    );
    expect(regBlocked.status).toBe(503);
    const dbAfterReg = await readServerDb();
    expect(dbAfterReg.accounts.some((a) => a.email === "blocked.new@school.org")).toBe(false);

    // 2. Resend verification returns generic non-enumerating 200 without creating verification token
    const resendBlocked = await resendVerificationPost(
      makeReq("https://preview.example/api/auth/resend-verification", {
        email: "outside.student@school.org",
      })
    );
    expect(resendBlocked.status).toBe(200);
    const dbAfterResend = await readServerDb();
    expect(
      (dbAfterResend.emailVerifications ?? []).some((e) => e.email === "outside.student@school.org")
    ).toBe(false);

    // 3. Forgot password returns identical generic 200 without persisting reset token or audit note
    const forgotBlocked = await forgotPasswordPost(
      makeReq("https://preview.example/api/auth/forgot-password", {
        email: "outside.student@school.org",
      })
    );
    const forgotMissing = await forgotPasswordPost(
      makeReq("https://preview.example/api/auth/forgot-password", {
        email: "nonexistent@school.org",
      })
    );
    expect(forgotBlocked.status).toBe(200);
    expect(forgotMissing.status).toBe(200);
    expect(await forgotBlocked.json()).toEqual(await forgotMissing.json());
    const dbAfterForgot = await readServerDb();
    expect(
      (dbAfterForgot.passwordResets ?? []).some((r) => r.email === "outside.student@school.org")
    ).toBe(false);

    // 4. Admin reset link rejects non-allowlisted target with 403 cleanly
    const adminToken = signSessionToken({
      accountId: adminId,
      email: "admin@qa-phoenix.org",
      role: "admin",
      name: "Staging Admin",
      linkedProfileId: "adm-staging-1",
      isDemo: false,
      gen: 0,
    });
    const adminBlocked = await adminResetLinkPost(
      makeReq(
        "https://preview.example/api/auth/admin-reset-link",
        { accountId: outsideStudentId },
        adminToken
      )
    );
    expect(adminBlocked.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 5. Allowlisted recipient succeeds cleanly across register & forgot-password with staging origin
    const sentUrls: Array<{ to: string[]; text: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { to: string[]; text: string };
        sentUrls.push(body);
        return new Response(JSON.stringify({ id: "email_allowlisted" }), { status: 200 });
      })
    );

    const regAllowed = await registerPost(
      makeReq("https://preview.example/api/auth/register", {
        name: "Allowed QA",
        email: "allowed.qa@qa-phoenix.org",
        password: "StrongPassword1!",
        role: "student",
      })
    );
    expect(regAllowed.status).toBe(201);
    expect(sentUrls.length).toBe(1);
    expect(sentUrls[0].to).toEqual(["allowed.qa@qa-phoenix.org"]);
    expect(sentUrls[0].text).toContain(
      "https://project-phoenix-git-phoenix-improvement-preview.vercel.app/verify-email?token="
    );
  });

  it("blocks Supabase client, serverDb, login, register, health, and direct email links when Preview targets production or lacks staging Supabase config", async () => {
    clearServerDbCacheForTests();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    // 1. Preview pointing to production Supabase fails closed across serverDb, supabaseAdmin, login, register & /api/health
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("SUPABASE_URL", "https://fiqfszrqwyjngkolcdoy.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fiqfszrqwyjngkolcdoy.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_fake_prod_key_123456");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_fake_prod_key_123456");
    vi.stubEnv("RESEND_API_KEY", "re_staging_mock");
    vi.stubEnv("EMAIL_FROM", "Project Phoenix Staging <staging@qa-phoenix.org>");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@qa-phoenix.org");

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseAdminClient()).toBeNull();
    expect(getPersistenceMode()).toBe("unconfigured");
    await expect(readServerDb()).rejects.toThrowError(DatabaseConfigurationError);

    const connStatus = await checkSupabaseConnection();
    expect(connStatus.connected).toBe(false);

    const healthRes = await healthGet();
    expect(healthRes.status).toBe(503);

    const loginBlocked = await loginPost(
      makeReq("https://preview.example/api/auth/login", {
        email: "qa@qa-phoenix.org",
        password: "Password123!",
      })
    );
    expect(loginBlocked.status).toBe(503);

    const regBlockedProdSupa = await registerPost(
      makeReq("https://preview.example/api/auth/register", {
        name: "QA Tester",
        email: "qa@qa-phoenix.org",
        password: "StrongPassword1!",
        role: "student",
      })
    );
    expect(regBlockedProdSupa.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Preview missing required staging Supabase config fails closed even if ephemeral storage flag is set
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("PHOENIX_ALLOW_EPHEMERAL_STORAGE", "true");
    expect(getPersistenceMode()).toBe("unconfigured");
    await expect(readServerDb()).rejects.toThrowError(DatabaseConfigurationError);

    // 3. Preview with PHOENIX_ENV=production fails closed at DB layer too
    vi.stubEnv("PHOENIX_ENV", "production");
    vi.stubEnv("SUPABASE_URL", "https://efuunjsqzjmkhpvtjjhh.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://efuunjsqzjmkhpvtjjhh.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_staging_only_123456");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_staging_only_123456");
    expect(getPersistenceMode()).toBe("unconfigured");
    expect(getSupabaseAdminClient()).toBeNull();

    // 4. Direct transport call rejects production action URLs in Preview/staging
    vi.stubEnv("PHOENIX_ENV", "staging");
    const prodLinkVerif = await sendEmailVerificationEmail(
      "qa@qa-phoenix.org",
      "QA User",
      "https://phoenix-origin.vercel.app/verify-email?token=tok123"
    );
    const prodLinkReset = await sendPasswordResetEmail(
      "qa@qa-phoenix.org",
      "QA User",
      "https://phoenix-origin.vercel.app/reset-password?token=tok123"
    );
    expect(prodLinkVerif.sent).toBe(false);
    expect(prodLinkReset.sent).toBe(false);
    expect(prodLinkVerif.error).toContain("production domain");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
