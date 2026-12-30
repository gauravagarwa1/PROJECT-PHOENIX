/**
 * REVIEW-ONLY SAFETY GUARD: Fail-Closed Staging Environment & Secret-Redaction Validation
 * File: docs/phase2-review-sql/scripts/staging-env-guard.ts
 * Purpose: Prevents Phase 2 staging migration scripts or PG17 test runners from ever targeting
 *          the production Supabase project (`fiqfszrqwyjngkolcdoy`) or mutating databases without
 *          explicit `PHOENIX_ENV=staging`, staging project allowlist, and confirmation flags.
 */

export const KNOWN_PRODUCTION_PROJECT_REFS = new Set<string>([
  'fiqfszrqwyjngkolcdoy',
]);

export const STAGING_MUTATION_CONFIRMATION_TOKEN =
  'I_UNDERSTAND_THIS_MUTATES_STAGING_ONLY';

const PLACEHOLDER_REFS = new Set<string>([
  'your-project-ref',
  'your-staging-ref',
  'staging-ref',
  'replace-me',
  'example',
]);

const SENSITIVE_KEY_PATTERN =
  /(password|secret|service_role|service_key|anon_key|apikey|token|hash|authorization|cookie|dob|date_of_birth|dateofbirth|phone|email|private_?counsellor|note_?body|roll_?number)/i;

export class StagingEnvironmentSafetyError extends Error {
  readonly code:
    | 'INVALID_PHOENIX_ENV'
    | 'PRODUCTION_TARGET_BLOCKED'
    | 'MISSING_STAGING_ALLOWLIST'
    | 'MISSING_SUPABASE_URL'
    | 'UNLISTED_STAGING_PROJECT'
    | 'PUBLIC_SERVER_URL_MISMATCH'
    | 'MISSING_SERVICE_ROLE_KEY'
    | 'CREDENTIAL_SEPARATION_VIOLATION'
    | 'MISSING_MUTATION_CONFIRMATION'
    | 'UNSAFE_DISPOSABLE_PG_URL';

  constructor(code: StagingEnvironmentSafetyError['code'], message: string) {
    super(message);
    this.name = 'StagingEnvironmentSafetyError';
    this.code = code;
  }
}

export interface ValidatedStagingEnv {
  phoenixEnv: 'staging';
  projectRef: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  requiresWriteConfirmation: boolean;
}

export function extractSupabaseProjectRef(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const match = host.match(/^([a-z0-9-]+)\.supabase\.(co|in|net)$/);
  return match ? match[1] : null;
}

export function parseForbiddenRefs(env: Record<string, string | undefined>): Set<string> {
  const out = new Set<string>(KNOWN_PRODUCTION_PROJECT_REFS);
  const prodUrlRef = env.PHOENIX_PRODUCTION_SUPABASE_URL
    ? extractSupabaseProjectRef(env.PHOENIX_PRODUCTION_SUPABASE_URL)
    : null;
  if (prodUrlRef) out.add(prodUrlRef);
  const extra = env.PHOENIX_FORBIDDEN_PROJECT_REFS ?? '';
  for (const part of extra.split(',')) {
    const clean = part.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

export function parseAllowedStagingRefs(env: Record<string, string | undefined>): string[] {
  const raw = env.PHOENIX_STAGING_PROJECT_REF ?? '';
  return raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0 && !p.startsWith('<') && !PLACEHOLDER_REFS.has(p));
}

export interface ValidatedStagingIdentity {
  phoenixEnv: 'staging';
  projectRef: string;
  supabaseUrl?: string;
}

export function assertStagingProjectIdentity(
  env: Record<string, string | undefined>,
  options: { operation: string; requireSupabaseUrl: boolean }
): ValidatedStagingIdentity {
  const phoenixEnv = env.PHOENIX_ENV?.trim().toLowerCase() ?? '';
  if (phoenixEnv !== 'staging') {
    throw new StagingEnvironmentSafetyError(
      'INVALID_PHOENIX_ENV',
      `[${options.operation}] Refused: PHOENIX_ENV must equal 'staging' (received '${phoenixEnv || 'unset'}').`
    );
  }

  const forbiddenRefs = parseForbiddenRefs(env);
  const allowedRefs = parseAllowedStagingRefs(env);
  if (allowedRefs.length === 0) {
    throw new StagingEnvironmentSafetyError(
      'MISSING_STAGING_ALLOWLIST',
      `[${options.operation}] Refused: PHOENIX_STAGING_PROJECT_REF allowlist must be set to a provisioned staging project ref.`
    );
  }

  for (const ref of allowedRefs) {
    if (forbiddenRefs.has(ref)) {
      throw new StagingEnvironmentSafetyError(
        'PRODUCTION_TARGET_BLOCKED',
        `[${options.operation}] Refused: forbidden/production project ref '${ref}' cannot appear in PHOENIX_STAGING_PROJECT_REF.`
      );
    }
  }

  const supabaseUrl = env.SUPABASE_URL?.trim() ?? '';
  let resolvedRef: string;

  if (supabaseUrl) {
    const urlRef = extractSupabaseProjectRef(supabaseUrl);
    if (!urlRef) {
      throw new StagingEnvironmentSafetyError(
        'MISSING_SUPABASE_URL',
        `[${options.operation}] Refused: SUPABASE_URL must be an HTTPS Supabase project URL.`
      );
    }
    if (forbiddenRefs.has(urlRef)) {
      throw new StagingEnvironmentSafetyError(
        'PRODUCTION_TARGET_BLOCKED',
        `[${options.operation}] Refused: SUPABASE_URL points to blocked/production project ref '${urlRef}'.`
      );
    }
    if (!allowedRefs.includes(urlRef)) {
      throw new StagingEnvironmentSafetyError(
        'UNLISTED_STAGING_PROJECT',
        `[${options.operation}] Refused: project ref '${urlRef}' is not in PHOENIX_STAGING_PROJECT_REF allowlist.`
      );
    }
    resolvedRef = urlRef;
  } else {
    if (options.requireSupabaseUrl) {
      throw new StagingEnvironmentSafetyError(
        'MISSING_SUPABASE_URL',
        `[${options.operation}] Refused: server-only SUPABASE_URL must be explicitly set (never fallback blindly).`
      );
    }
    if (allowedRefs.length !== 1) {
      throw new StagingEnvironmentSafetyError(
        'UNLISTED_STAGING_PROJECT',
        `[${options.operation}] Refused: unambiguous single PHOENIX_STAGING_PROJECT_REF is required when SUPABASE_URL is unset.`
      );
    }
    resolvedRef = allowedRefs[0];
  }

  const publicUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (publicUrl) {
    const publicRef = extractSupabaseProjectRef(publicUrl);
    if (!publicRef || forbiddenRefs.has(publicRef) || publicRef !== resolvedRef) {
      throw new StagingEnvironmentSafetyError(
        'PUBLIC_SERVER_URL_MISMATCH',
        `[${options.operation}] Refused: NEXT_PUBLIC_SUPABASE_URL ref does not match ${
          supabaseUrl ? 'SUPABASE_URL' : 'verified'
        } staging ref '${resolvedRef}'.`
      );
    }
  }

  return {
    phoenixEnv: 'staging',
    projectRef: resolvedRef,
    ...(supabaseUrl ? { supabaseUrl } : {}),
  };
}

export function assertStagingMigrationEnv(
  env: Record<string, string | undefined>,
  options: {
    operation: string;
    requiresWriteConfirmation: boolean;
    explicitConfirmFlag?: boolean;
  }
): ValidatedStagingEnv {
  const identity = assertStagingProjectIdentity(env, {
    operation: options.operation,
    requireSupabaseUrl: true,
  });
  const urlRef = identity.projectRef;
  const supabaseUrl = identity.supabaseUrl!;

  const isPlaceholder = (val: string) =>
    !val || val.startsWith('<') || val.startsWith('your-') || val.includes('replace-with-');

  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  if (isPlaceholder(serviceRoleKey) || serviceRoleKey.length < 20) {
    throw new StagingEnvironmentSafetyError(
      'MISSING_SERVICE_ROLE_KEY',
      `[${options.operation}] Refused: valid server-only SUPABASE_SERVICE_ROLE_KEY is required.`
    );
  }

  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  if (isPlaceholder(anonKey) || anonKey.length < 20) {
    throw new StagingEnvironmentSafetyError(
      'CREDENTIAL_SEPARATION_VIOLATION',
      `[${options.operation}] Refused: valid public NEXT_PUBLIC_SUPABASE_ANON_KEY is required.`
    );
  }
  if (serviceRoleKey === anonKey) {
    throw new StagingEnvironmentSafetyError(
      'CREDENTIAL_SEPARATION_VIOLATION',
      `[${options.operation}] Refused: SUPABASE_SERVICE_ROLE_KEY must be distinct from NEXT_PUBLIC_SUPABASE_ANON_KEY.`
    );
  }

  const publicExposedSecret = env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (publicExposedSecret) {
    throw new StagingEnvironmentSafetyError(
      'CREDENTIAL_SEPARATION_VIOLATION',
      `[${options.operation}] Refused: NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY must never be defined.`
    );
  }

  if (options.requiresWriteConfirmation) {
    const envConfirm = env.PHOENIX_CONFIRM_STAGING_MUTATION?.trim() ?? '';
    if (
      envConfirm !== STAGING_MUTATION_CONFIRMATION_TOKEN ||
      options.explicitConfirmFlag !== true
    ) {
      throw new StagingEnvironmentSafetyError(
        'MISSING_MUTATION_CONFIRMATION',
        `[${options.operation}] Refused write/apply operation: require BOTH PHOENIX_CONFIRM_STAGING_MUTATION=${STAGING_MUTATION_CONFIRMATION_TOKEN} AND --confirm-staging CLI flag.`
      );
    }
  }

  return {
    phoenixEnv: 'staging',
    projectRef: urlRef,
    supabaseUrl,
    serviceRoleKey,
    requiresWriteConfirmation: options.requiresWriteConfirmation,
  };
}

export function assertDisposablePostgresUrl(rawPgUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawPgUrl.trim());
  } catch {
    throw new StagingEnvironmentSafetyError(
      'UNSAFE_DISPOSABLE_PG_URL',
      'Refused: PHOENIX_PG_TEST_URL is not a valid postgres:// or postgresql:// URI.'
    );
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new StagingEnvironmentSafetyError(
      'UNSAFE_DISPOSABLE_PG_URL',
      `Refused: unsupported protocol '${parsed.protocol}' for disposable PostgreSQL runner.`
    );
  }
  const host = parsed.hostname.toLowerCase();
  const allowedLocalHosts = new Set([
    '127.0.0.1',
    'localhost',
    '::1',
    'postgres',
    'postgres17',
    'host.docker.internal',
  ]);
  if (
    host.includes('supabase.co') ||
    host.includes('supabase.com') ||
    host.includes('pooler') ||
    !allowedLocalHosts.has(host)
  ) {
    throw new StagingEnvironmentSafetyError(
      'UNSAFE_DISPOSABLE_PG_URL',
      `Refused: PHOENIX_PG_TEST_URL host '${host}' is not an isolated disposable local/container database.`
    );
  }
  return parsed;
}

/**
 * Redacts credentials, tokens, hashes, DOBs, emails, phones, and private notes before logging.
 */
export function redactSensitiveForLog<T>(input: T): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (
      /sb_(secret|publishable)_|eyJ[A-Za-z0-9_-]+\.|scrypt\$|postgresql:\/\/|postgres:\/\//i.test(
        input
      )
    ) {
      return '[REDACTED_SECRET]';
    }
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveForLog(item));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : redactSensitiveForLog(v);
    }
    return out;
  }
  return input;
}
