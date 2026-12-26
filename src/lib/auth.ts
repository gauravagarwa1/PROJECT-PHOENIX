import crypto from "crypto";
import { UserRole } from "@/types/phoenix";
import { SESSION_COOKIE_NAME } from "./constants";

export { SESSION_COOKIE_NAME };

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

const globalAuthStore = globalThis as unknown as {
  __phoenixDevSecret?: string;
};

/**
 * Resolves the HMAC signing secret strictly from environment variables in production.
 * Never falls back to a hardcoded string in production.
 */
export function getAuthSecret(): string {
  const configured =
    process.env.PHOENIX_AUTH_SECRET || process.env.NEXTAUTH_SECRET;

  if (configured && configured.trim().length >= 32) {
    return configured.trim();
  }

  if (process.env.NODE_ENV === "production") {
    throw new AuthConfigurationError(
      "PHOENIX_AUTH_SECRET environment variable must be set to at least 32 characters in production."
    );
  }

  // Non-production local development/test only: generate a per-process ephemeral secret
  if (!globalAuthStore.__phoenixDevSecret) {
    globalAuthStore.__phoenixDevSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalAuthStore.__phoenixDevSecret;
}

export function isDemoShowcaseServerEnabled(): boolean {
  const serverFlag = process.env.PHOENIX_ENABLE_DEMO_SHOWCASE?.trim().toLowerCase();
  if (serverFlag === "true") return true;
  if (serverFlag === "false") return false;
  // In production deployments without an explicit server-only opt-in, demo access is ALWAYS off.
  if (process.env.NODE_ENV === "production") return false;
  return process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH !== "false";
}

export function isDemoAuthEnabled(): boolean {
  if (!isDemoShowcaseServerEnabled()) return false;
  if (process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true") return true;
  if (process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "false") return false;
  return process.env.NODE_ENV !== "production";
}

export function isDemoRoleSwitchingAllowed(callerIsDemoSession: boolean): boolean {
  if (!isDemoShowcaseServerEnabled()) return false;
  return isDemoAuthEnabled() || callerIsDemoSession;
}

export function validatePasswordStrength(password: string): {
  valid: boolean;
  message?: string;
} {
  if (password.length < 8) {
    return { valid: false, message: "Password must be at least 8 characters long." };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: "Password must include at least one uppercase letter." };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: "Password must include at least one lowercase letter." };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: "Password must include at least one number." };
  }
  return { valid: true };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SignedSessionPayload {
  jti: string;
  accountId: string;
  role: UserRole;
  email: string;
  name: string;
  linkedProfileId: string;
  isDemo?: boolean;
  gen?: number;
  iat: number;
  exp: number;
}

export function signSessionToken(
  payload: Omit<SignedSessionPayload, "jti" | "iat" | "exp">,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: SignedSessionPayload = {
    ...payload,
    gen: payload.gen ?? 0,
    jti: crypto.randomUUID(),
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SignedSessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    ) as SignedSessionPayload;
    if (!parsed.exp || !parsed.jti || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

export function hashPasswordResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function generatePasswordResetToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  return { rawToken, tokenHash: hashPasswordResetToken(rawToken) };
}

/**
 * Allows strictly `http:` or `https:` URLs to prevent `javascript:` / `data:` URI XSS.
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
