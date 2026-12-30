import crypto from "crypto";
import { NextRequest } from "next/server";
import { validateStagingSupabaseRuntime } from "./emailSafety";
import { getSupabaseAdminClient, isSupabaseConfigured } from "./supabaseAdmin";

export class RateLimitUnavailableError extends Error {
  constructor(message = "Rate limiting is temporarily unavailable.") {
    super(message);
    this.name = "RateLimitUnavailableError";
  }
}

export const RATE_LIMIT_SCOPES = [
  "login",
  "forgot_password",
  "reset_password",
  "guardian_invite",
  "verification",
  "api",
] as const;

export type RateLimitScope = (typeof RATE_LIMIT_SCOPES)[number];

const VALID_RATE_LIMIT_SCOPE_SET = new Set<string>(RATE_LIMIT_SCOPES);

export function isValidRateLimitScope(scope: string): scope is RateLimitScope {
  return VALID_RATE_LIMIT_SCOPE_SET.has(scope);
}

interface RateLimitBucket {
  failures: number[];
  blockedUntil?: number;
}

const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS = 5;
const MAX_ACCOUNT_ATTEMPTS = 10;
const BLOCK_DURATION_MS = 15 * 60 * 1000;
const BLOCK_DURATION_SECONDS = 15 * 60;

const globalLimiter = globalThis as unknown as {
  __phoenixLoginRateLimiter?: Map<string, RateLimitBucket>;
};

function getStore(): Map<string, RateLimitBucket> {
  if (!globalLimiter.__phoenixLoginRateLimiter) {
    globalLimiter.__phoenixLoginRateLimiter = new Map();
  }
  return globalLimiter.__phoenixLoginRateLimiter;
}

function hashRateLimitKey(scope: string, rawKey: string): string {
  return crypto
    .createHash("sha256")
    .update(`phoenix-rl:${scope}:${rawKey.trim().toLowerCase()}`)
    .digest("hex");
}

function isRpcMissingError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const msg = error.message ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    /could not find the function|does not exist|not found/i.test(msg)
  );
}

/**
 * Extracts client IP without trusting raw client-supplied x-forwarded-for in untrusted
 * production environments where edge proxy headers were not stripped by an edge gateway.
 */
export function extractClientIp(req: NextRequest): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) {
    return vercelIp.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 64) || "local";
  }

  const trustProxyHeaders =
    process.env.PHOENIX_TRUST_PROXY_HEADERS === "true" ||
    (process.env.NODE_ENV !== "production" && process.env.PHOENIX_TRUST_PROXY_HEADERS !== "false");

  if (!trustProxyHeaders) {
    return "untrusted-proxy";
  }

  const candidate =
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";
  return candidate.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 64) || "local";
}

export function checkLoginRateLimit(
  key: string,
  maxAttempts = MAX_ATTEMPTS
): {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
} {
  const store = getStore();
  const now = Date.now();
  const bucket = store.get(key);
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: maxAttempts };
  }

  if (bucket.blockedUntil && bucket.blockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000),
      remainingAttempts: 0,
    };
  }

  const recent = bucket.failures.filter((ts) => now - ts < WINDOW_MS);
  bucket.failures = recent;
  bucket.blockedUntil = undefined;

  return {
    allowed: recent.length < maxAttempts,
    retryAfterSeconds: 0,
    remainingAttempts: Math.max(0, maxAttempts - recent.length),
  };
}

export function recordFailedLogin(key: string, maxAttempts = MAX_ATTEMPTS): void {
  const store = getStore();
  const now = Date.now();
  const bucket = store.get(key) ?? { failures: [] };
  const recent = bucket.failures.filter((ts) => now - ts < WINDOW_MS);
  recent.push(now);
  bucket.failures = recent;
  if (recent.length >= maxAttempts) {
    bucket.blockedUntil = now + BLOCK_DURATION_MS;
  }
  store.set(key, bucket);
}

export function clearFailedLogins(key: string): void {
  getStore().delete(key);
}

export function clearLoginRateKeys(ip: string, email: string): void {
  const normEmail = email.trim().toLowerCase();
  clearFailedLogins(`${ip}:${normEmail}`);
  clearFailedLogins(`acct:${normEmail}`);
  clearFailedLogins(`email:${normEmail}`);
}

export async function checkAndRecordDistributedRateLimit(
  scope: RateLimitScope,
  rawKey: string,
  options?: { maxAttempts?: number; windowSeconds?: number; blockSeconds?: number; consume?: boolean }
): Promise<{
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  backend: "postgres-rpc" | "memory";
}> {
  if (!isValidRateLimitScope(scope)) {
    throw new RateLimitUnavailableError(`Unsupported distributed rate-limit scope '${String(scope)}'.`);
  }

  const isoCheck = validateStagingSupabaseRuntime();
  if (!isoCheck.valid) {
    throw new RateLimitUnavailableError(isoCheck.error);
  }

  const maxAttempts = options?.maxAttempts ?? MAX_ATTEMPTS;
  const windowSeconds = options?.windowSeconds ?? WINDOW_SECONDS;
  const blockSeconds = options?.blockSeconds ?? BLOCK_DURATION_SECONDS;
  const consume = options?.consume !== false;
  const memKey = `${scope}:${rawKey.trim().toLowerCase()}`;
  const bucketKey = hashRateLimitKey(scope, rawKey);

  // Process-local state is suitable only for local development and automated tests.
  // It is not a distributed security boundary and must never authorize production traffic.
  if (process.env.NODE_ENV !== "production") {
    const memCheck = checkLoginRateLimit(memKey, maxAttempts);
    if (!memCheck.allowed) {
      return { allowed: false, remaining: 0, retryAfterSeconds: memCheck.retryAfterSeconds, backend: "memory" };
    }
    if (consume) recordFailedLogin(memKey, maxAttempts);
    return {
      allowed: true,
      remaining: consume ? Math.max(0, memCheck.remainingAttempts - 1) : memCheck.remainingAttempts,
      retryAfterSeconds: 0,
      backend: "memory",
    };
  }

  if (!isSupabaseConfigured()) {
    throw new RateLimitUnavailableError("The distributed rate-limit service is not configured.");
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    throw new RateLimitUnavailableError("The distributed rate-limit service is unavailable.");
  }

  if (consume) {
    let rpcRes;
    try {
      rpcRes = await supabase.rpc("check_and_record_rate_limit", {
        p_bucket_key: bucketKey,
        p_scope: scope,
        p_max_attempts: maxAttempts,
        p_window_seconds: windowSeconds,
        p_block_seconds: blockSeconds,
      });
    } catch {
      throw new RateLimitUnavailableError();
    }
    if (rpcRes.error || !Array.isArray(rpcRes.data) || rpcRes.data.length === 0 ||
        typeof (rpcRes.data[0] as { allowed?: unknown }).allowed !== "boolean") {
      throw new RateLimitUnavailableError("The atomic PostgreSQL rate-limit operation failed.");
    }
    const row = rpcRes.data[0] as { allowed: boolean; remaining?: number; retry_after_seconds?: number };
    return {
      allowed: row.allowed,
      remaining: Number(row.remaining ?? 0),
      retryAfterSeconds: Number(row.retry_after_seconds ?? (row.allowed ? 0 : blockSeconds)),
      backend: "postgres-rpc",
    };
  }

  let rowRes;
  try {
    rowRes = await supabase.from("login_rate_limits")
      .select("attempt_count, window_started_at, blocked_until")
      .eq("bucket_key", bucketKey)
      .maybeSingle();
  } catch {
    throw new RateLimitUnavailableError();
  }
  if (rowRes.error) throw new RateLimitUnavailableError("The PostgreSQL rate-limit status could not be checked.");
  if (!rowRes.data) {
    return { allowed: true, remaining: maxAttempts, retryAfterSeconds: 0, backend: "postgres-rpc" };
  }
  const now = Date.now();
  const blockedUntilMs = rowRes.data.blocked_until ? new Date(String(rowRes.data.blocked_until)).getTime() : 0;
  if (blockedUntilMs > now) {
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((blockedUntilMs - now) / 1000)), backend: "postgres-rpc" };
  }
  const windowStartMs = new Date(String(rowRes.data.window_started_at)).getTime();
  if (!Number.isFinite(windowStartMs)) throw new RateLimitUnavailableError("The PostgreSQL rate-limit record is invalid.");
  const count = now - windowStartMs < windowSeconds * 1000 ? Number(rowRes.data.attempt_count ?? 0) : 0;
  return {
    allowed: count < maxAttempts,
    remaining: Math.max(0, maxAttempts - count),
    retryAfterSeconds: count < maxAttempts ? 0 : blockSeconds,
    backend: "postgres-rpc",
  };
}
export async function clearDistributedRateLimitBuckets(
  scope: RateLimitScope,
  rawKeys: string[]
): Promise<void> {
  if (!isValidRateLimitScope(scope)) {
    throw new RateLimitUnavailableError(`Unsupported distributed rate-limit scope '${String(scope)}'.`);
  }

  const isoCheck = validateStagingSupabaseRuntime();
  if (!isoCheck.valid) {
    throw new RateLimitUnavailableError(isoCheck.error);
  }
  for (const key of rawKeys) {
    clearFailedLogins(`${scope}:${key.trim().toLowerCase()}`);
  }
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseAdminClient();
  if (!supabase) return;

  for (const rawKey of rawKeys) {
    const bucketKey = hashRateLimitKey(scope, rawKey);
    try {
      const rpcRes = await supabase.rpc("reset_rate_limit_bucket", {
        p_bucket_key: bucketKey,
      });
      if (rpcRes.error && isRpcMissingError(rpcRes.error)) {
        await supabase.from("audit_logs").insert({
          id: `rlc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          actor_user_id: "system",
          actor_role: "anonymous",
          action: `RATE_LIMIT_CLEAR_${scope.toUpperCase()}`,
          target_type: "rate_limit",
          target_id: bucketKey,
          metadata: { scope },
          created_at: new Date().toISOString(),
        });
      }
    } catch {
      // Non-fatal clear
    }
  }
}

export async function checkDistributedLoginRateLimit(
  ip: string,
  email: string
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const normEmail = email.trim().toLowerCase();
  const ipKey = `${ip}:${normEmail}`;
  const acctKey = `acct:${normEmail}`;
  const [ipDist, acctDist] = await Promise.all([
    checkAndRecordDistributedRateLimit("login", ipKey, { maxAttempts: MAX_ATTEMPTS, consume: false }),
    checkAndRecordDistributedRateLimit("login", acctKey, { maxAttempts: MAX_ACCOUNT_ATTEMPTS, consume: false }),
  ]);
  if (!ipDist.allowed || !acctDist.allowed) {
    return { allowed: false, retryAfterSeconds: Math.max(ipDist.retryAfterSeconds, acctDist.retryAfterSeconds) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}
export function resetAllRateLimitsForTests(): void {
  getStore().clear();
}
