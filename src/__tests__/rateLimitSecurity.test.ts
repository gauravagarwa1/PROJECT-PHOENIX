import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedDatabase } from "@/data/seedDatabase";
import { hashPassword } from "@/lib/auth";
import {
  checkAndRecordDistributedRateLimit,
  isValidRateLimitScope,
  RATE_LIMIT_SCOPES,
  RateLimitScope,
  RateLimitUnavailableError,
  resetAllRateLimitsForTests,
} from "@/lib/rateLimit";
import { clearServerDbCacheForTests, resetServerDb } from "@/lib/serverDb";
import { POST as resendVerificationPost } from "@/app/api/auth/resend-verification/route";

function parseSqlCheckScopes(relativeFilePath: string): string[] {
  const sql = fs.readFileSync(path.resolve(process.cwd(), relativeFilePath), "utf-8");
  const match = sql.match(/login_rate_limits[\s\S]*?CHECK\s*\(\s*scope\s+IN\s*\(([^)]+)\)\s*\)/i);
  if (!match) {
    throw new Error(`Could not find login_rate_limits scope CHECK constraint in ${relativeFilePath}`);
  }
  return Array.from(match[1].matchAll(/'([^']+)'/g), (m) => m[1]).sort();
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("production distributed rate-limit failure safety", () => {
  const envBackup = { ...process.env };

  beforeEach(async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.RESEND_API_KEY;
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE = "true";
    await resetServerDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    process.env = { ...envBackup };
    clearServerDbCacheForTests();
    resetAllRateLimitsForTests();
    vi.restoreAllMocks();
  });

  it("fails closed when the distributed backend is not configured in production", async () => {
    await expect(
      checkAndRecordDistributedRateLimit("login", "ip:account@example.com", {
        maxAttempts: 5,
        consume: false,
      })
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });

  it("uses the in-memory limiter only outside production", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const result = await checkAndRecordDistributedRateLimit(
      "forgot_password",
      "forgot:ip:127.0.0.1",
      { maxAttempts: 5, consume: true }
    );

    expect(result.backend).toBe("memory");
    expect(result.allowed).toBe(true);
  });

  it("keeps RATE_LIMIT_SCOPES and all API callers strictly aligned with SQL login_rate_limits CHECK constraints", () => {
    const tsScopes = [...RATE_LIMIT_SCOPES].sort();
    const sqlFiles = [
      "supabase/migrations/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql",
      "docs/phase2-review-sql/migrations/20261226010000_m2_uuid_schema.sql",
      "docs/phase2-review-sql/postgres-integration/00_supabase_test_shim.sql",
    ];

    for (const file of sqlFiles) {
      expect(parseSqlCheckScopes(file), `Scope constraint drift in ${file}`).toEqual(tsScopes);
    }

    const runtimeFiles = collectSourceFiles(path.resolve(process.cwd(), "src"));
    const callerPattern = /(?:checkAndRecordDistributedRateLimit|clearDistributedRateLimitBuckets)\(\s*["'`]([^"'`]+)["'`]/g;
    const discoveredScopes: string[] = [];

    for (const file of runtimeFiles) {
      const content = fs.readFileSync(file, "utf-8");
      for (const m of content.matchAll(callerPattern)) {
        discoveredScopes.push(m[1]);
        expect(
          isValidRateLimitScope(m[1]),
          `Unsupported scope '${m[1]}' used in ${path.relative(process.cwd(), file)}`
        ).toBe(true);
      }
      expect(content).not.toContain('"email_verification"');
      expect(content).not.toContain("'email_verification'");
    }

    expect(discoveredScopes.length).toBeGreaterThanOrEqual(5);
  });

  it("rejects out-of-contract rate-limit scopes before contacting Supabase in production", async () => {
    process.env.SUPABASE_URL = "https://rl-guard.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(
      checkAndRecordDistributedRateLimit(
        "email_verification" as unknown as RateLimitScope,
        "verify:email:pending@school.org",
        { maxAttempts: 3, consume: true }
      )
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("verifies /api/auth/resend-verification succeeds with SQL-valid 'verification' scope, enforces 429, and distinguishes 503 failure modes", async () => {
    const db = createSeedDatabase();
    db.revision = 4;
    db.accounts.push({
      id: "acc-pending-verif",
      email: "pending.learner@school.org",
      passwordHash: hashPassword("Password123"),
      isDemo: false,
      isActive: true,
      emailVerified: false,
      role: "student",
      name: "Pending Learner",
      title: "Class 10 Learner",
      avatarInitials: "PL",
      linkedProfileId: "stu-pending-verif",
      institution: "Phoenix International School",
      sessionGeneration: 0,
    });

    process.env.SUPABASE_URL = "https://rl-resend.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.PHOENIX_TRUST_PROXY_HEADERS = "true";

    const sqlAllowedScopes = new Set(
      parseSqlCheckScopes(
        "supabase/migrations/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"
      )
    );
    const seenScopes: string[] = [];
    const counts = new Map<string, number>();
    let emailDispatches = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (url.includes("/rest/v1/rpc/check_and_record_rate_limit")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            p_bucket_key: string;
            p_scope: string;
            p_max_attempts: number;
          };
          seenScopes.push(body.p_scope);
          if (!sqlAllowedScopes.has(body.p_scope)) {
            return new Response(
              JSON.stringify({
                code: "23514",
                message: 'new row for relation "login_rate_limits" violates check constraint "login_rate_limits_scope_check"',
              }),
              { status: 400, headers: { "Content-Type": "application/json" } }
            );
          }
          const next = (counts.get(body.p_bucket_key) ?? 0) + 1;
          counts.set(body.p_bucket_key, next);
          const allowed = next <= body.p_max_attempts;
          return new Response(
            JSON.stringify([
              {
                allowed,
                remaining: Math.max(0, body.p_max_attempts - next),
                retry_after_seconds: allowed ? 0 : 900,
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (url.includes("/rest/v1/phoenix_state") && method === "GET") {
          return new Response(JSON.stringify({ payload: db, revision: db.revision }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (url.includes("/rest/v1/rpc/write_phoenix_state_if_revision")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            p_next_revision: number;
            p_payload: typeof db;
          };
          db.revision = body.p_next_revision;
          db.emailVerifications = body.p_payload.emailVerifications;
          return new Response(
            JSON.stringify([{ applied: true, current_revision: db.revision }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (url.includes("api.resend.com/emails")) {
          emailDispatches += 1;
          return new Response(JSON.stringify({ id: `email_${emailDispatches}` }), {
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

    const makeResendReq = (email = "pending.learner@school.org") =>
      new NextRequest("http://localhost/api/auth/resend-verification", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vercel-forwarded-for": "203.0.113.77",
        },
        body: JSON.stringify({ email }),
      });

    // Attempts 1-3 succeed (email limit=3, IP limit=5) using SQL-valid "verification" scope
    for (let i = 0; i < 3; i++) {
      const res = await resendVerificationPost(makeResendReq());
      expect(res.status).toBe(200);
    }
    expect(seenScopes.every((s) => s === "verification")).toBe(true);
    expect(emailDispatches).toBe(3);

    // Attempt 4 exceeds email bucket (max 3) and fails with 429 without sending email
    const blocked = await resendVerificationPost(makeResendReq());
    expect(blocked.status).toBe(429);
    expect(emailDispatches).toBe(3);

    // If RESEND_API_KEY is unset in production while rate limiting succeeds, returns 503 for delivery unavailability
    counts.clear();
    delete process.env.RESEND_API_KEY;
    const missingEmailProviderRes = await resendVerificationPost(makeResendReq());
    expect(missingEmailProviderRes.status).toBe(503);
    const missingEmailJson = (await missingEmailProviderRes.json()) as { error: string };
    expect(missingEmailJson.error).toBe("Email verification delivery is temporarily unavailable.");

    // If Postgres rate-limit RPC fails (e.g., 23514 check violation or missing RPC PGRST202), fails closed 503 for protection
    process.env.RESEND_API_KEY = "re_test_key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            code: "PGRST202",
            message: "Could not find the function public.check_and_record_rate_limit",
          }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    const missingRpcRes = await resendVerificationPost(makeResendReq("other@school.org"));
    expect(missingRpcRes.status).toBe(503);
    const missingRpcJson = (await missingRpcRes.json()) as { error: string };
    expect(missingRpcJson.error).toBe("Verification protection is temporarily unavailable.");
  });
});
