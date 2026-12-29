import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkAndRecordDistributedRateLimit,
  RateLimitUnavailableError,
  resetAllRateLimitsForTests,
} from "@/lib/rateLimit";

describe("production distributed rate-limit failure safety", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    resetAllRateLimitsForTests();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...envBackup };
    resetAllRateLimitsForTests();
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
});
