interface RateLimitBucket {
  failures: number[];
  blockedUntil?: number;
}

const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_ATTEMPTS = 5;
const BLOCK_DURATION_MS = 15 * 60 * 1000;

const globalLimiter = globalThis as unknown as {
  __phoenixLoginRateLimiter?: Map<string, RateLimitBucket>;
};

function getStore(): Map<string, RateLimitBucket> {
  if (!globalLimiter.__phoenixLoginRateLimiter) {
    globalLimiter.__phoenixLoginRateLimiter = new Map();
  }
  return globalLimiter.__phoenixLoginRateLimiter;
}

export function checkLoginRateLimit(key: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
} {
  const store = getStore();
  const now = Date.now();
  const bucket = store.get(key);
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_ATTEMPTS };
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
    allowed: recent.length < MAX_ATTEMPTS,
    retryAfterSeconds: 0,
    remainingAttempts: Math.max(0, MAX_ATTEMPTS - recent.length),
  };
}

export function recordFailedLogin(key: string): void {
  const store = getStore();
  const now = Date.now();
  const bucket = store.get(key) ?? { failures: [] };
  const recent = bucket.failures.filter((ts) => now - ts < WINDOW_MS);
  recent.push(now);
  bucket.failures = recent;
  if (recent.length >= MAX_ATTEMPTS) {
    bucket.blockedUntil = now + BLOCK_DURATION_MS;
  }
  store.set(key, bucket);
}

export function clearFailedLogins(key: string): void {
  getStore().delete(key);
}

export function resetAllRateLimitsForTests(): void {
  getStore().clear();
}
