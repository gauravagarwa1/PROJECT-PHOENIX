import { afterEach, describe, expect, it, vi } from "vitest";
import { isEmailRecipientAllowed } from "@/lib/emailSafety";
import { sendEmailVerificationEmail } from "@/lib/emailVerification";
import { sendPasswordResetEmail } from "@/lib/passwordReset";

describe("staging outbound email recipient safety", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("allows an exact normalized QA email in staging", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "QA@Example.com, second@example.org");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST", "");

    expect(isEmailRecipientAllowed("qa@example.com")).toBe(true);
    expect(isEmailRecipientAllowed("second@example.org")).toBe(true);
    expect(isEmailRecipientAllowed("outside@example.com")).toBe(false);
  });

  it("allows an exact domain only, not a subdomain", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST", "qa.example.com");

    expect(isEmailRecipientAllowed("tester@qa.example.com")).toBe(true);
    expect(isEmailRecipientAllowed("tester@example.com")).toBe(false);
    expect(isEmailRecipientAllowed("tester@sub.qa.example.com")).toBe(false);
  });

  it("fails closed when allowlists are missing, empty, or malformed", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "  ");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com,*");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);

    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com\r\nother@example.com");
    expect(isEmailRecipientAllowed("qa@example.com")).toBe(false);
  });

  it("rejects malformed or multi-recipient destination strings", () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com");

    expect(isEmailRecipientAllowed("qa@example.com,other@example.com")).toBe(false);
    expect(isEmailRecipientAllowed("qa@example.com\r\nBcc: other@example.com")).toBe(false);
    expect(isEmailRecipientAllowed("qa@example.com;other@example.com")).toBe(false);
  });

  it("keeps production and ordinary local behavior unchanged", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PHOENIX_ENV", "production");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "*");

    expect(isEmailRecipientAllowed("customer@any-domain.example")).toBe(true);
  });

  it("blocks both email transports before making a provider request", async () => {
    vi.stubEnv("PHOENIX_ENV", "staging");
    vi.stubEnv("PHOENIX_STAGING_EMAIL_ALLOWLIST", "qa@example.com");
    vi.stubEnv("RESEND_API_KEY", "re_test_only");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const verification = await sendEmailVerificationEmail(
      "outside@example.com",
      "Outside QA",
      "https://staging.example.com/verify-email?token=not-real"
    );
    const reset = await sendPasswordResetEmail(
      "outside@example.com",
      "Outside QA",
      "https://staging.example.com/reset-password?token=not-real"
    );

    expect(verification.sent).toBe(false);
    expect(verification.configured).toBe(true);
    expect(reset.sent).toBe(false);
    expect(reset.configured).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
