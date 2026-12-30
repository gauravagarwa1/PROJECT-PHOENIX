import crypto from "crypto";

/**
 * Server-side outbound email safety & Preview isolation guard.
 *
 * Strictly enforces:
 *   1. Restricted-environment recipient allowlisting (`PHOENIX_ENV=staging` or `VERCEL_ENV=preview`)
 *      using canonical variables `PHOENIX_STAGING_EMAIL_ALLOWLIST` and `PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST`.
 *   2. Explicit non-sandbox, non-production `EMAIL_FROM` sender validation in staging/Preview.
 *   3. Production Supabase/App/Resend isolation checks in staging/Preview (fail-closed).
 *   4. Verification/reset token & API key redaction in returned error diagnostics.
 *
 * Production behavior (`!isRestrictedEmailEnvironment()`) remains unchanged.
 */

export const KNOWN_PRODUCTION_SUPABASE_REF = "fiqfszrqwyjngkolcdoy";
export const KNOWN_PRODUCTION_APP_HOST = "phoenix-origin.vercel.app";
export const DEFAULT_FALLBACK_EMAIL_FROM = "Project Phoenix <onboarding@resend.dev>";

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DISPLAY_NAME_ANGLE_PATTERN =
  /^"?([^<>;"'\r\n]+?)"?\s*<([^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+)>$/;

const PLACEHOLDER_SENDERS = new Set([
  "yourdomain.com",
  "your-verified-domain.com",
  "example.invalid",
]);

function extractHttpsHost(rawUrl: string | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function extractSupabaseRefFromEnvUrl(rawUrl: string | undefined): string | null {
  const host = extractHttpsHost(rawUrl);
  if (!host) return null;
  const match = host.match(/^([a-z0-9-]+)\.supabase\.(co|in|net)$/);
  return match ? match[1] : null;
}

export function isRestrictedEmailEnvironment(): boolean {
  const phoenixEnv = process.env.PHOENIX_ENV?.trim().toLowerCase() ?? "";
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase() ?? "";
  return phoenixEnv === "staging" || vercelEnv === "preview";
}

function parseAllowlist(raw: string | undefined, pattern: RegExp): string[] | null {
  if (raw === undefined || raw.trim() === "" || /[\r\n]/.test(raw)) return null;
  const values = raw.split(",").map((value) => value.trim().toLowerCase());
  if (values.some((value) => !value || value === "*" || !pattern.test(value))) return null;
  return [...new Set(values)];
}

export function redactEmailLogSecrets(rawText: string, extraSecret?: string): string {
  let cleaned = (rawText ?? "").replace(/[\r\n]+/g, " ").trim();
  cleaned = cleaned.replace(/re_[A-Za-z0-9_-]{4,}/g, "[REDACTED_RESEND_KEY]");
  cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]");
  cleaned = cleaned.replace(
    /([?&](?:token|code|secret)=)[^&\s"'<>]+/gi,
    "$1[REDACTED_TOKEN]"
  );
  cleaned = cleaned.replace(
    /https?:\/\/[^\s"'<>]+\/(?:verify-email|reset-password)\?[^\s"'<>]+/gi,
    "[REDACTED_AUTH_LINK]"
  );
  if (extraSecret && extraSecret.trim().length >= 4) {
    cleaned = cleaned.split(extraSecret.trim()).join("[REDACTED_SECRET]");
  }
  return cleaned;
}

export function isProductionOriginConflict(origin: string): boolean {
  const host = extractHttpsHost(origin);
  if (!host) return false;
  const forbiddenHosts = new Set([KNOWN_PRODUCTION_APP_HOST]);
  const prodAppHost = extractHttpsHost(process.env.PHOENIX_PRODUCTION_APP_URL);
  if (prodAppHost) forbiddenHosts.add(prodAppHost);
  return forbiddenHosts.has(host);
}

export function validateStagingSupabaseRuntime():
  | { valid: true }
  | { valid: false; error: string } {
  const phoenixEnv = process.env.PHOENIX_ENV?.trim().toLowerCase() ?? "";
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase() ?? "";

  if (vercelEnv === "preview" && phoenixEnv === "production") {
    return {
      valid: false,
      error: "Preview environment isolation violation: VERCEL_ENV=preview cannot run with PHOENIX_ENV=production.",
    };
  }

  if (!isRestrictedEmailEnvironment()) {
    return { valid: true };
  }

  const forbiddenRefs = new Set([KNOWN_PRODUCTION_SUPABASE_REF]);
  const configuredProdRef = extractSupabaseRefFromEnvUrl(
    process.env.PHOENIX_PRODUCTION_SUPABASE_URL
  );
  if (configuredProdRef) forbiddenRefs.add(configuredProdRef);

  const stagingRefSetting = process.env.PHOENIX_STAGING_PROJECT_REF?.trim().toLowerCase();
  if (stagingRefSetting && forbiddenRefs.has(stagingRefSetting)) {
    return {
      valid: false,
      error: "Staging isolation violation: production Supabase project ref cannot be configured in staging/Preview.",
    };
  }

  const rawServerUrl = process.env.SUPABASE_URL?.trim();
  const rawPublicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serverRef = extractSupabaseRefFromEnvUrl(rawServerUrl);
  const publicRef = extractSupabaseRefFromEnvUrl(rawPublicUrl);

  if (rawServerUrl && !serverRef) {
    return {
      valid: false,
      error: "Staging isolation violation: SUPABASE_URL must be a valid HTTPS Supabase URL.",
    };
  }
  if (rawPublicUrl && !publicRef) {
    return {
      valid: false,
      error: "Staging isolation violation: NEXT_PUBLIC_SUPABASE_URL must be a valid HTTPS Supabase URL.",
    };
  }
  if (
    (serverRef && forbiddenRefs.has(serverRef)) ||
    (publicRef && forbiddenRefs.has(publicRef))
  ) {
    return {
      valid: false,
      error: "Staging isolation violation: staging/Preview cannot point Supabase URLs at production.",
    };
  }
  if (serverRef && publicRef && serverRef !== publicRef) {
    return {
      valid: false,
      error: "Staging isolation violation: SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL point to different projects.",
    };
  }

  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ""
  ).trim();
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ""
  ).trim();

  if (serviceKey && anonKey && serviceKey === anonKey) {
    return {
      valid: false,
      error: "Staging isolation violation: SUPABASE_SERVICE_ROLE_KEY must differ from NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    };
  }

  if (process.env.NODE_ENV === "production") {
    const isPlaceholder = (val: string) =>
      !val || val.startsWith("<") || val.startsWith("your-") || val.includes("replace-with");
    if (!serverRef || !publicRef || isPlaceholder(serviceKey) || isPlaceholder(anonKey)) {
      return {
        valid: false,
        error: "Staging isolation violation: staging/Preview requires non-production Supabase URLs and keys.",
      };
    }
  }

  return { valid: true };
}

export function validateStagingEnvironmentIsolation(): {
  valid: true;
} | {
  valid: false;
  error: string;
} {
  const supabaseCheck = validateStagingSupabaseRuntime();
  if (!supabaseCheck.valid) {
    return supabaseCheck;
  }

  if (!isRestrictedEmailEnvironment()) {
    return { valid: true };
  }

  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase() ?? "";
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrl) {
    let parsedAppUrl: URL;
    try {
      parsedAppUrl = new URL(appUrl);
    } catch {
      return {
        valid: false,
        error: "Invalid NEXT_PUBLIC_APP_URL configured for staging/Preview.",
      };
    }
    const appHost = parsedAppUrl.hostname.toLowerCase();
    if (vercelEnv === "preview" && parsedAppUrl.protocol !== "https:") {
      return {
        valid: false,
        error: "Preview deployment NEXT_PUBLIC_APP_URL must use HTTPS.",
      };
    }
    if (isProductionOriginConflict(appUrl) || appHost.startsWith("<")) {
      return {
        valid: false,
        error: "Staging isolation violation: NEXT_PUBLIC_APP_URL cannot point to the production domain.",
      };
    }
  }

  return { valid: true };
}

export function validateSenderConfiguration(rawFrom = process.env.EMAIL_FROM):
  | { valid: true; normalizedFrom: string; email: string; domain: string }
  | { valid: false; error: string } {
  const restricted = isRestrictedEmailEnvironment();
  const trimmed = rawFrom?.trim() ?? "";

  if (!trimmed) {
    if (restricted) {
      return {
        valid: false,
        error: "Staging sender EMAIL_FROM must be explicitly configured with a verified domain.",
      };
    }
    return {
      valid: true,
      normalizedFrom: DEFAULT_FALLBACK_EMAIL_FROM,
      email: "onboarding@resend.dev",
      domain: "resend.dev",
    };
  }

  if (/[\r\n\0]/.test(trimmed) || trimmed.includes("<your-") || trimmed.includes("replace-with")) {
    return { valid: false, error: "Invalid EMAIL_FROM sender format." };
  }

  let normalizedEmail = "";
  let normalizedFrom = "";

  const angleMatch = trimmed.match(DISPLAY_NAME_ANGLE_PATTERN);
  if (angleMatch) {
    normalizedEmail = angleMatch[2].trim().toLowerCase();
    const displayName = angleMatch[1].trim().replace(/^["']|["']$/g, "").trim();
    normalizedFrom = displayName ? `${displayName} <${normalizedEmail}>` : normalizedEmail;
  } else if (EMAIL_PATTERN.test(trimmed.toLowerCase())) {
    normalizedEmail = trimmed.toLowerCase();
    normalizedFrom = normalizedEmail;
  } else {
    return { valid: false, error: "Invalid EMAIL_FROM sender address." };
  }

  const domain = normalizedEmail.slice(normalizedEmail.lastIndexOf("@") + 1);
  if (!DOMAIN_PATTERN.test(domain)) {
    return { valid: false, error: "Invalid EMAIL_FROM sender domain." };
  }

  if (restricted) {
    if (domain === "resend.dev" || domain.endsWith(".resend.dev")) {
      return {
        valid: false,
        error: "Staging/Preview EMAIL_FROM cannot use Resend sandbox domain resend.dev.",
      };
    }
    if (PLACEHOLDER_SENDERS.has(domain) || domain === KNOWN_PRODUCTION_APP_HOST) {
      return {
        valid: false,
        error: "Staging/Preview EMAIL_FROM cannot use placeholder or production domains.",
      };
    }
    const prodDomain = process.env.PHOENIX_PRODUCTION_EMAIL_DOMAIN?.trim().toLowerCase();
    if (prodDomain && domain === prodDomain) {
      return {
        valid: false,
        error: "Staging/Preview EMAIL_FROM cannot reuse the production sender domain.",
      };
    }
  }

  return { valid: true, normalizedFrom, email: normalizedEmail, domain };
}

export function validateResendApiKey(rawKey = process.env.RESEND_API_KEY):
  | { valid: true; apiKey: string }
  | { valid: false; configured: boolean; error: string } {
  const apiKey = rawKey?.trim() ?? "";
  if (!apiKey) {
    return { valid: false, configured: false, error: "RESEND_API_KEY is not configured." };
  }
  if (
    /\s/.test(apiKey) ||
    apiKey.startsWith("<") ||
    apiKey.includes("replace-with") ||
    apiKey.length < 4
  ) {
    return { valid: false, configured: false, error: "Invalid RESEND_API_KEY configuration." };
  }

  if (isRestrictedEmailEnvironment()) {
    const prodKeyDigest = process.env.PHOENIX_PRODUCTION_RESEND_API_KEY_SHA256?.trim().toLowerCase();
    if (prodKeyDigest) {
      const actualDigest = crypto.createHash("sha256").update(apiKey).digest("hex");
      if (actualDigest === prodKeyDigest) {
        return {
          valid: false,
          configured: false,
          error: "Staging isolation violation: production RESEND_API_KEY cannot be reused in staging/Preview.",
        };
      }
    }
  }

  return { valid: true, apiKey };
}

/**
 * Returns true outside staging/Preview. In restricted environments it fails
 * closed unless at least one valid exact email or exact domain is configured
 * via PHOENIX_STAGING_EMAIL_ALLOWLIST or PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST.
 * Domain entries match only that exact domain, not its subdomains.
 */
export function isEmailRecipientAllowed(toEmail: string): boolean {
  if (typeof toEmail !== "string" || /[\r\n,;<>\s]/.test(toEmail)) return false;

  const recipient = toEmail.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(recipient)) return false;
  const domain = recipient.slice(recipient.lastIndexOf("@") + 1);
  if (!DOMAIN_PATTERN.test(domain)) return false;

  if (!isRestrictedEmailEnvironment()) return true;

  const rawEmails = process.env.PHOENIX_STAGING_EMAIL_ALLOWLIST;
  const rawDomains = process.env.PHOENIX_STAGING_EMAIL_DOMAIN_ALLOWLIST;
  const emails = rawEmails?.trim() ? parseAllowlist(rawEmails, EMAIL_PATTERN) : [];
  const domains = rawDomains?.trim() ? parseAllowlist(rawDomains, DOMAIN_PATTERN) : [];

  // Any non-empty but malformed allowlist invalidates the entire configuration (fail closed).
  if (
    (Boolean(rawEmails?.trim()) && emails === null) ||
    (Boolean(rawDomains?.trim()) && domains === null)
  ) {
    return false;
  }

  const exactEmails = emails ?? [];
  const exactDomains = domains ?? [];
  if (exactEmails.length === 0 && exactDomains.length === 0) return false;

  return exactEmails.includes(recipient) || exactDomains.includes(domain);
}

export type OutboundEmailValidationResult =
  | {
      allowed: true;
      apiKey: string;
      from: string;
      recipient: string;
    }
  | {
      allowed: false;
      configured: boolean;
      code:
        | "MISSING_API_KEY"
        | "INVALID_API_KEY"
        | "INVALID_SENDER"
        | "UNSAFE_ENVIRONMENT"
        | "RECIPIENT_NOT_ALLOWED";
      error: string;
    };

export function validateOutboundEmailDispatch(
  toEmail: string,
  actionUrl?: string
): OutboundEmailValidationResult {
  const isoCheck = validateStagingEnvironmentIsolation();
  if (!isoCheck.valid) {
    return {
      allowed: false,
      configured: true,
      code: "UNSAFE_ENVIRONMENT",
      error: isoCheck.error,
    };
  }

  if (actionUrl && isRestrictedEmailEnvironment()) {
    let parsedActionUrl: URL;
    try {
      parsedActionUrl = new URL(actionUrl);
    } catch {
      return {
        allowed: false,
        configured: true,
        code: "UNSAFE_ENVIRONMENT",
        error: "Staging isolation violation: outbound email action link is malformed.",
      };
    }
    const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase() ?? "";
    if (vercelEnv === "preview" && parsedActionUrl.protocol !== "https:") {
      return {
        allowed: false,
        configured: true,
        code: "UNSAFE_ENVIRONMENT",
        error: "Staging isolation violation: Preview email links must use HTTPS.",
      };
    }
    if (isProductionOriginConflict(actionUrl)) {
      return {
        allowed: false,
        configured: true,
        code: "UNSAFE_ENVIRONMENT",
        error: "Staging isolation violation: outbound email link cannot target the production domain.",
      };
    }
  }

  const keyCheck = validateResendApiKey();
  if (!keyCheck.valid) {
    return {
      allowed: false,
      configured: keyCheck.configured,
      code: keyCheck.error.includes("not configured") ? "MISSING_API_KEY" : "INVALID_API_KEY",
      error: keyCheck.error,
    };
  }

  const senderCheck = validateSenderConfiguration();
  if (!senderCheck.valid) {
    return {
      allowed: false,
      configured: true,
      code: "INVALID_SENDER",
      error: senderCheck.error,
    };
  }

  if (!isEmailRecipientAllowed(toEmail)) {
    return {
      allowed: false,
      configured: true,
      code: "RECIPIENT_NOT_ALLOWED",
      error: "Email recipient is not allowed in this environment.",
    };
  }

  return {
    allowed: true,
    apiKey: keyCheck.apiKey,
    from: senderCheck.normalizedFrom,
    recipient: toEmail.trim().toLowerCase(),
  };
}
