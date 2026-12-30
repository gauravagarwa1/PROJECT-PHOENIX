/**
 * =============================================================================
 * PROJECT PHOENIX — PostgreSQL 17 Backup & Restore Verification Core Library
 * File: docs/phase2-review-sql/scripts/pg17-backup-lib.ts
 *
 * Security & Safety Design:
 *   1. Enforces PostgreSQL 17.x client tools (`pg_dump`, `pg_restore`, `psql`)
 *      AND PostgreSQL 17.x target/scratch server major versions.
 *   2. Fail-closed database target validation reusing `staging-env-guard.ts`.
 *      Never permits production (`fiqfszrqwyjngkolcdoy`) in backup or restore.
 *   3. Passes credentials strictly via isolated child-process `PGPASSWORD` env
 *      (never on `argv`), scrubbing any secrets/URIs from errors and logs.
 *   4. Generates compressed custom-format dumps (`--format=custom --compress=6`),
 *      SHA-256 digests, integrity manifests (`pg_restore --list`), and isolated
 *      disposable scratch-restore verification reports.
 * =============================================================================
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  assertDisposablePostgresUrl,
  assertStagingProjectIdentity,
  extractSupabaseProjectRef,
  parseAllowedStagingRefs,
  parseForbiddenRefs,
  redactSensitiveForLog,
  StagingEnvironmentSafetyError,
} from './staging-env-guard';

export const POSTGRES_REQUIRED_MAJOR = 17;

export const SCRATCH_RESTORE_CONFIRMATION_TOKEN =
  'I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY';

export const DEFAULT_BACKUP_DIR = '.phoenix-backups';

export const DEFAULT_BACKUP_SCHEMAS = ['public'] as const;

export const PROTECTED_SCRATCH_DB_NAMES = new Set<string>([
  'postgres',
  'template0',
  'template1',
  'production',
  'prod',
  'staging',
  'supabase',
  'main',
]);

export const PHOENIX_CRITICAL_TABLES: readonly string[] = [
  'public.phoenix_state',
  'public.phoenix_state_archive',
  'public.audit_logs',
  'public.audit_logs_v1_backup',
  'public.revoked_sessions',
  'public.consent_records',
  'public.student_profiles',
  'public.login_rate_limits',
  'public.institutions',
  'public.companies',
  'public.accounts',
  'public.account_credentials',
  'public.students',
  'public.teachers',
  'public.parents',
  'public.counsellors',
  'public.recruiters',
  'public.guardian_links',
  'public.guardian_invites',
  'public.teacher_assignments',
  'public.projects',
  'public.project_assignments',
  'public.project_submissions',
  'public.evaluations',
  'public.certificates',
  'public.jobs',
  'public.applications',
  'public.interviews',
  'public.notifications',
  'public.migration_runs',
  'public.migration_sync_outbox',
  'public.migration_sync_checkpoints',
];

const SAFE_PG_IDENTIFIER_REGEX = /^[a-z_][a-z0-9_]{0,62}$/;
const SAFE_SCRATCH_DB_REGEX = /^[a-z][a-z0-9_]{2,62}$/;
const SAFE_PROJECT_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,62}$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export type BackupType = 'full' | 'schema-only';

export type Pg17ErrorCode =
  | 'PG17_BINARY_MISSING'
  | 'PG17_VERSION_MISMATCH'
  | 'INVALID_TARGET_CONFIG'
  | 'PRODUCTION_TARGET_BLOCKED'
  | 'DISPOSABLE_SOURCE_NOT_ALLOWED'
  | 'SCRATCH_TARGET_UNSAFE'
  | 'CONFIRMATION_REQUIRED'
  | 'INVALID_BACKUP_OPTIONS'
  | 'BACKUP_EXECUTION_FAILED'
  | 'ARCHIVE_INTEGRITY_FAILED'
  | 'CHECKSUM_MISMATCH'
  | 'MANIFEST_INVALID'
  | 'RESTORE_EXECUTION_FAILED'
  | 'RESTORE_VERIFICATION_FAILED';

export class Pg17BackupError extends Error {
  readonly code: Pg17ErrorCode;

  constructor(code: Pg17ErrorCode, message: string) {
    super(message);
    this.name = 'Pg17BackupError';
    this.code = code;
  }
}

export interface ParsedPostgresTarget {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  sslmode: string;
  isLocalDisposable: boolean;
  rawRedactedHint: string;
}

export interface Pg17ResolvedTools {
  binDir: string | null;
  pgDumpBin: string;
  pgRestoreBin: string;
  psqlBin: string;
  versions: {
    pgDump: string;
    pgRestore: string;
    psql: string;
    majorVersion: 17;
  };
}

export interface BackupManifest {
  manifestVersion: 1;
  backupTimestampUtc: string;
  postgresClientVersions: {
    pgDump: string;
    pgRestore: string;
    psql: string;
    majorVersion: 17;
  };
  postgresServerVersion: string;
  backupType: BackupType;
  format: 'custom';
  compressionLevel: number;
  schemas: string[];
  fileName: string;
  fileSizeBytes: number;
  checksumAlgorithm: 'sha256';
  checksumSha256: string;
  projectIdentifier: string;
  environment: 'staging' | 'disposable-test';
  archiveIntegrity: {
    pgRestoreListPassed: boolean;
    tocEntryCount: number;
  };
  schemaTables: string[];
  selectedTableRowCounts: Record<string, number | null>;
  phoenixStateIntegrity: {
    present: boolean;
    revision: number | null;
    payloadSha256: string | null;
  };
}

export interface BackupRunResult {
  ok: true;
  backupType: BackupType;
  environment: 'staging' | 'disposable-test';
  projectIdentifier: string;
  backupFilePath: string;
  checksumFilePath: string;
  manifestFilePath: string;
  checksumSha256: string;
  fileSizeBytes: number;
  tocEntryCount: number;
  manifest: BackupManifest;
}

export interface TableCountComparison {
  expected: number | null;
  restored: number;
  matched: boolean;
}

export interface RestoreVerifyReport {
  ok: boolean;
  verifiedAtUtc: string;
  backupFileName: string;
  checksumSha256: string;
  backupType: BackupType;
  projectIdentifier: string;
  postgresClientVersions: {
    pgDump: string;
    pgRestore: string;
    psql: string;
    majorVersion: 17;
  };
  scratchServerVersion: string;
  scratchTarget: {
    host: string;
    port: number;
    database: string;
    droppedAfter: boolean;
  };
  checksumVerified: boolean;
  archiveTocVerified: boolean;
  tocEntryCount: number;
  schemaCheck: {
    passed: boolean;
    expectedTableCount: number;
    restoredTableCount: number;
    missingTables: string[];
  };
  rowCountCheck: {
    passed: boolean;
    tables: Record<string, TableCountComparison>;
  };
  integrityChecks: {
    passed: boolean;
    invalidIndexCount: number;
    unvalidatedConstraintCount: number;
    phoenixStateChecked: boolean;
    phoenixStateRevisionMatched: boolean | null;
    phoenixStateSha256Matched: boolean | null;
  };
  reportFilePath: string;
  durationMs: number;
  errors: string[];
}

export interface CommandInvocationResult {
  status: number | null;
  stdout: string;
  stderr: string;
  errorCode?: string;
}

export interface PgProcessAdapter {
  execTool(
    executable: string,
    args: string[],
    options?: {
      envOverrides?: Record<string, string | undefined>;
      stdinInput?: string;
      timeoutMs?: number;
    }
  ): CommandInvocationResult;
  pathExists?(targetPath: string): boolean;
}

export interface BackupCliOptions {
  targetMode?: 'staging' | 'disposable-test';
  allowDisposable?: boolean;
  backupType?: BackupType;
  schemas?: string[];
  outputDir?: string;
  pgBinDir?: string;
  projectId?: string;
  skipSourceCounts?: boolean;
  now?: Date;
}

export interface RestoreVerifyOptions {
  backupFilePath: string;
  manifestFilePath?: string;
  checksumFilePath?: string;
  reportOutPath?: string;
  pgBinDir?: string;
  confirmScratchRestore?: boolean;
  dropScratchAfter?: boolean;
  applySupabaseShim?: boolean;
  supabaseShimSqlPath?: string;
  now?: Date;
}

export function sanitizeSecretString(
  rawText: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): string {
  let out = rawText ?? '';
  out = out.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[REDACTED_PG_URI]');
  out = out.replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, '[REDACTED_SUPABASE_KEY]');
  out = out.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');

  for (const secret of extraSecrets) {
    if (!secret || secret.length < 3) continue;
    const candidates = new Set<string>([secret]);
    try {
      candidates.add(encodeURIComponent(secret));
      candidates.add(decodeURIComponent(secret));
    } catch {
      // Ignore partial URL-escape inputs cleanly
    }
    for (const candidate of candidates) {
      if (candidate.length >= 3 && out.includes(candidate)) {
        out = out.split(candidate).join('[REDACTED_SECRET]');
      }
    }
  }
  return String(redactSensitiveForLog(out));
}

function assertObjectContainsNoSecrets(
  value: unknown,
  contextLabel: string,
  extraSecrets: ReadonlyArray<string | undefined> = []
): void {
  const serialized = JSON.stringify(value);
  if (/postgres(?:ql)?:\/\//i.test(serialized) || /sb_(?:secret|publishable)_/i.test(serialized)) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `[${contextLabel}] Refused output because secret or connection string pattern was detected.`
    );
  }
  for (const secret of extraSecrets) {
    if (!secret || secret.length < 4) continue;
    if (serialized.includes(secret)) {
      throw new Pg17BackupError(
        'INVALID_TARGET_CONFIG',
        `[${contextLabel}] Refused output because runtime credential material appeared in artifact.`
      );
    }
    try {
      const encoded = encodeURIComponent(secret);
      if (encoded.length >= 4 && serialized.includes(encoded)) {
        throw new Pg17BackupError(
          'INVALID_TARGET_CONFIG',
          `[${contextLabel}] Refused output because URL-encoded credential appeared in artifact.`
        );
      }
    } catch (err) {
      if (err instanceof Pg17BackupError) throw err;
    }
  }
}

export function parsePostgresMajorVersion(
  versionOutput: string,
  toolName: string
): { rawVersion: string; major: number } {
  const firstLine = (versionOutput ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) {
    throw new Pg17BackupError(
      'PG17_VERSION_MISMATCH',
      `Could not read PostgreSQL version output from ${toolName}.`
    );
  }
  const match = firstLine.match(/\b(\d+)(?:\.\d+)*(?:\b|rc|beta)/i);
  if (!match) {
    throw new Pg17BackupError(
      'PG17_VERSION_MISMATCH',
      `Unrecognized ${toolName} version string: '${sanitizeSecretString(firstLine)}'. PostgreSQL ${POSTGRES_REQUIRED_MAJOR}.x is required.`
    );
  }
  const major = Number.parseInt(match[1], 10);
  if (!Number.isFinite(major) || major !== POSTGRES_REQUIRED_MAJOR) {
    throw new Pg17BackupError(
      'PG17_VERSION_MISMATCH',
      `Incompatible ${toolName} version '${sanitizeSecretString(firstLine)}': major version ${major} detected, but PostgreSQL ${POSTGRES_REQUIRED_MAJOR}.x is required.`
    );
  }
  return { rawVersion: firstLine, major };
}

export function parsePostgresServerMajorVersion(versionResult: string): number {
  const match = versionResult.trim().match(/^PostgreSQL\s+(\d+)\./i);
  if (!match) {
    throw new Pg17BackupError(
      'PG17_VERSION_MISMATCH',
      `Unrecognized PostgreSQL server version string: '${sanitizeSecretString(versionResult)}'.`
    );
  }
  const major = Number.parseInt(match[1], 10);
  if (major !== POSTGRES_REQUIRED_MAJOR) {
    throw new Pg17BackupError(
      'PG17_VERSION_MISMATCH',
      `Target PostgreSQL server major version is ${major}, but PostgreSQL ${POSTGRES_REQUIRED_MAJOR}.x is required.`
    );
  }
  return major;
}

function formatExeName(base: 'pg_dump' | 'pg_restore' | 'psql', binDir: string | null): string {
  if (!binDir) return base;
  const isWindows = process.platform === 'win32' || /^[A-Za-z]:\\/.test(binDir);
  const exe = isWindows ? `${base}.exe` : base;
  return path.join(binDir, exe);
}

export function resolvePg17Tools(
  adapter: PgProcessAdapter,
  options: { pgBinDir?: string; env?: Record<string, string | undefined> } = {}
): Pg17ResolvedTools {
  const env = options.env ?? {};
  const explicitDir = options.pgBinDir?.trim() || env.PHOENIX_PG17_BIN_DIR?.trim() || '';

  const inspectCandidateDir = (binDir: string | null): Pg17ResolvedTools => {
    const pgDumpBin = formatExeName('pg_dump', binDir);
    const pgRestoreBin = formatExeName('pg_restore', binDir);
    const psqlBin = formatExeName('psql', binDir);

    const checkOne = (toolLabel: 'pg_dump' | 'pg_restore' | 'psql', exePath: string) => {
      const res = adapter.execTool(exePath, ['--version'], { timeoutMs: 10000 });
      if (res.errorCode === 'ENOENT') {
        throw new Pg17BackupError(
          'PG17_BINARY_MISSING',
          `Missing PostgreSQL 17 binary '${toolLabel}' (tried '${exePath}'). Install PostgreSQL 17 client tools (Windows: winget PostgreSQL.PostgreSQL.17 side-by-side in C:\\Program Files\\PostgreSQL\\17\\bin; Linux: apt-get install postgresql-client-17) or specify --pg-bin-dir / PHOENIX_PG17_BIN_DIR.`
        );
      }
      if (res.status !== 0) {
        throw new Pg17BackupError(
          'PG17_BINARY_MISSING',
          `Failed executing '${toolLabel} --version' (${sanitizeSecretString(res.stderr || 'unknown error')}).`
        );
      }
      return parsePostgresMajorVersion(res.stdout, toolLabel);
    };

    const dumpV = checkOne('pg_dump', pgDumpBin);
    const restoreV = checkOne('pg_restore', pgRestoreBin);
    const psqlV = checkOne('psql', psqlBin);

    return {
      binDir,
      pgDumpBin,
      pgRestoreBin,
      psqlBin,
      versions: {
        pgDump: dumpV.rawVersion,
        pgRestore: restoreV.rawVersion,
        psql: psqlV.rawVersion,
        majorVersion: 17,
      },
    };
  };

  if (explicitDir) {
    return inspectCandidateDir(explicitDir);
  }

  try {
    return inspectCandidateDir(null);
  } catch (pathErr) {
    const pathExists = adapter.pathExists ?? ((p: string) => fs.existsSync(p));
    const fallbackDirs =
      process.platform === 'win32'
        ? ['C:\\Program Files\\PostgreSQL\\17\\bin']
        : ['/usr/lib/postgresql/17/bin', '/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin'];

    for (const dir of fallbackDirs) {
      if (pathExists(formatExeName('pg_dump', dir))) {
        return inspectCandidateDir(dir);
      }
    }
    throw pathErr;
  }
}

export function parsePostgresUri(
  rawUri: string,
  options: {
    envVarName: string;
    forbiddenRefs: Set<string>;
    requireTls: boolean;
    extraSecrets?: string[];
  }
): ParsedPostgresTarget {
  const trimmed = rawUri?.trim() ?? '';
  if (!trimmed) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `Missing required PostgreSQL connection URI in ${options.envVarName}.`
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `Malformed PostgreSQL URI in ${options.envVarName}.`
    );
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} must use postgres:// or postgresql:// protocol.`
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} is missing a database hostname.`
    );
  }

  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} specifies an invalid port.`
    );
  }

  let username: string;
  let password: string;
  try {
    username = decodeURIComponent(parsed.username || '');
    password = decodeURIComponent(parsed.password || '');
  } catch {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} contains invalid percent-encoding in credentials.`
    );
  }

  if (!username) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} must specify a non-empty database username.`
    );
  }

  const rawDb = parsed.pathname.replace(/^\/+/, '');
  const database = decodeURIComponent(rawDb);
  if (!database || database.includes('/')) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `${options.envVarName} must specify an explicit target database name.`
    );
  }

  const lowerUser = username.toLowerCase();
  const lowerDb = database.toLowerCase();
  const lowerQuery = parsed.search.toLowerCase();

  for (const forbidden of options.forbiddenRefs) {
    if (
      host.includes(forbidden) ||
      lowerUser.includes(forbidden) ||
      lowerDb.includes(forbidden) ||
      lowerQuery.includes(forbidden)
    ) {
      throw new Pg17BackupError(
        'PRODUCTION_TARGET_BLOCKED',
        `Refused: ${options.envVarName} references blocked/production project '${forbidden}'.`
      );
    }
  }

  const sslmode = (parsed.searchParams.get('sslmode') ?? (options.requireTls ? 'require' : 'prefer')).toLowerCase();
  if (options.requireTls && !new Set(['require', 'verify-ca', 'verify-full']).has(sslmode)) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `Refused: ${options.envVarName} must enforce SSL (sslmode=require, verify-ca, or verify-full), received '${sslmode}'.`
    );
  }

  const localHosts = new Set([
    '127.0.0.1',
    'localhost',
    '::1',
    'postgres',
    'postgres17',
    'host.docker.internal',
  ]);
  const isLocalDisposable = localHosts.has(host);

  return {
    host,
    port,
    username,
    password,
    database,
    sslmode,
    isLocalDisposable,
    rawRedactedHint: `${host}:${port}/${database}`,
  };
}

export function resolveBackupSourceConfig(
  env: Record<string, string | undefined>,
  options: Pick<BackupCliOptions, 'targetMode' | 'allowDisposable' | 'projectId'> = {}
): {
  environment: 'staging' | 'disposable-test';
  projectIdentifier: string;
  target: ParsedPostgresTarget;
  secretsToScrub: string[];
} {
  const mode = options.targetMode ?? 'staging';
  const forbiddenRefs = parseForbiddenRefs(env);
  const secretsToScrub = [
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.SUPABASE_SECRET_KEY,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    env.PHOENIX_AUTH_SECRET,
    env.STAGING_BACKUP_DATABASE_URL,
    env.PG_STAGING_URL,
    env.PHOENIX_PG_DISPOSABLE_SOURCE_URL,
    env.PHOENIX_PG_TEST_URL,
    env.DATABASE_URL,
  ].filter((v): v is string => Boolean(v && v.trim()));

  if (mode === 'disposable-test') {
    if (!options.allowDisposable) {
      throw new Pg17BackupError(
        'DISPOSABLE_SOURCE_NOT_ALLOWED',
        'Refused: --disposable-test backup mode requires explicit --allow-disposable confirmation.'
      );
    }
    const rawUrl =
      env.PHOENIX_PG_DISPOSABLE_SOURCE_URL?.trim() ||
      env.PHOENIX_PG_TEST_URL?.trim() ||
      '';
    if (!rawUrl) {
      throw new Pg17BackupError(
        'INVALID_TARGET_CONFIG',
        'Missing PHOENIX_PG_DISPOSABLE_SOURCE_URL or PHOENIX_PG_TEST_URL for disposable backup test.'
      );
    }
    try {
      assertDisposablePostgresUrl(rawUrl);
    } catch (err) {
      throw new Pg17BackupError(
        'DISPOSABLE_SOURCE_NOT_ALLOWED',
        err instanceof Error ? err.message : 'Disposable backup source URL rejected.'
      );
    }
    const parsed = parsePostgresUri(rawUrl, {
      envVarName: env.PHOENIX_PG_DISPOSABLE_SOURCE_URL ? 'PHOENIX_PG_DISPOSABLE_SOURCE_URL' : 'PHOENIX_PG_TEST_URL',
      forbiddenRefs,
      requireTls: false,
      extraSecrets: secretsToScrub,
    });
    const projectId = (options.projectId?.trim() || 'local-disposable-pg17').toLowerCase();
    if (!SAFE_PROJECT_ID_REGEX.test(projectId) || forbiddenRefs.has(projectId)) {
      throw new Pg17BackupError(
        'INVALID_TARGET_CONFIG',
        `Invalid non-secret project identifier '${projectId}'.`
      );
    }
    secretsToScrub.push(parsed.password);
    return {
      environment: 'disposable-test',
      projectIdentifier: projectId,
      target: parsed,
      secretsToScrub,
    };
  }

  let projectRef: string;
  try {
    const identity = assertStagingProjectIdentity(env, {
      operation: 'pg17-backup',
      requireSupabaseUrl: false,
    });
    projectRef = identity.projectRef;
  } catch (err) {
    if (err instanceof StagingEnvironmentSafetyError) {
      const code: Pg17ErrorCode =
        err.code === 'PRODUCTION_TARGET_BLOCKED'
          ? 'PRODUCTION_TARGET_BLOCKED'
          : 'INVALID_TARGET_CONFIG';
      throw new Pg17BackupError(code, err.message);
    }
    throw new Pg17BackupError('INVALID_TARGET_CONFIG', 'Failed staging identity validation.');
  }

  const rawBackupUrl =
    env.STAGING_BACKUP_DATABASE_URL?.trim() || env.PG_STAGING_URL?.trim() || '';
  const usedEnvName = env.STAGING_BACKUP_DATABASE_URL?.trim()
    ? 'STAGING_BACKUP_DATABASE_URL'
    : 'PG_STAGING_URL';

  if (!rawBackupUrl) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `[pg17-backup] Refused: set approved staging connection variable STAGING_BACKUP_DATABASE_URL or PG_STAGING_URL (database identity cannot be established).`
    );
  }

  const parsed = parsePostgresUri(rawBackupUrl, {
    envVarName: usedEnvName,
    forbiddenRefs,
    requireTls: true,
    extraSecrets: secretsToScrub,
  });

  const lowerUser = parsed.username.toLowerCase();
  const isDirectSupabaseHost = parsed.host === `db.${projectRef}.supabase.co`;
  const isPoolerMatch =
    parsed.host.endsWith('.pooler.supabase.com') &&
    lowerUser.endsWith(`.${projectRef}`);

  if (!isDirectSupabaseHost && !isPoolerMatch) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `[pg17-backup] Refused: ${usedEnvName} (${parsed.rawRedactedHint}) does not match verified staging project ref '${projectRef}'. Fail-closed to prevent targeting an unknown database.`
    );
  }

  secretsToScrub.push(parsed.password);
  return {
    environment: 'staging',
    projectIdentifier: projectRef,
    target: parsed,
    secretsToScrub,
  };
}

export function resolveScratchRestoreConfig(
  env: Record<string, string | undefined>,
  options: { confirmScratchRestore?: boolean } = {}
): {
  target: ParsedPostgresTarget;
  secretsToScrub: string[];
} {
  const rawUrl = env.PHOENIX_PG_SCRATCH_URL?.trim() ?? '';
  if (!rawUrl) {
    throw new Pg17BackupError(
      'SCRATCH_TARGET_UNSAFE',
      '[pg17-restore-verify] Refused: PHOENIX_PG_SCRATCH_URL must point to an explicitly designated disposable local scratch database.'
    );
  }

  const forbiddenRefs = parseForbiddenRefs(env);
  for (const stagingRef of parseAllowedStagingRefs(env)) {
    forbiddenRefs.add(stagingRef);
  }
  const supaRef = env.SUPABASE_URL ? extractSupabaseProjectRef(env.SUPABASE_URL) : null;
  if (supaRef) forbiddenRefs.add(supaRef);
  const pubSupaRef = env.NEXT_PUBLIC_SUPABASE_URL
    ? extractSupabaseProjectRef(env.NEXT_PUBLIC_SUPABASE_URL)
    : null;
  if (pubSupaRef) forbiddenRefs.add(pubSupaRef);

  const parsed = parsePostgresUri(rawUrl, {
    envVarName: 'PHOENIX_PG_SCRATCH_URL',
    forbiddenRefs,
    requireTls: false,
  });

  try {
    assertDisposablePostgresUrl(rawUrl);
  } catch (err) {
    throw new Pg17BackupError(
      'SCRATCH_TARGET_UNSAFE',
      err instanceof Error ? err.message : 'Scratch URL failed disposable host check.'
    );
  }

  const dbLower = parsed.database.toLowerCase();
  if (!SAFE_SCRATCH_DB_REGEX.test(dbLower) || PROTECTED_SCRATCH_DB_NAMES.has(dbLower)) {
    throw new Pg17BackupError(
      'SCRATCH_TARGET_UNSAFE',
      `[pg17-restore-verify] Refused: scratch database name '${parsed.database}' is protected or invalid. Use an isolated scratch database name (e.g. 'phoenix_restore_scratch').`
    );
  }

  const envConfirm = env.PHOENIX_CONFIRM_SCRATCH_RESTORE?.trim() ?? '';
  if (
    envConfirm !== SCRATCH_RESTORE_CONFIRMATION_TOKEN ||
    options.confirmScratchRestore !== true
  ) {
    throw new Pg17BackupError(
      'CONFIRMATION_REQUIRED',
      `[pg17-restore-verify] Refused destructive scratch recreate/restore: require BOTH PHOENIX_CONFIRM_SCRATCH_RESTORE=${SCRATCH_RESTORE_CONFIRMATION_TOKEN} AND --confirm-scratch-restore.`
    );
  }

  return {
    target: parsed,
    secretsToScrub: [parsed.password, rawUrl, env.SUPABASE_SERVICE_ROLE_KEY ?? ''].filter(Boolean),
  };
}

export function buildLibpqArgsAndEnv(
  target: ParsedPostgresTarget,
  databaseOverride?: string
): {
  args: string[];
  envOverrides: Record<string, string | undefined>;
} {
  return {
    args: [
      '--host',
      target.host,
      '--port',
      String(target.port),
      '--username',
      target.username,
      '--dbname',
      databaseOverride ?? target.database,
    ],
    envOverrides: {
      PGPASSWORD: target.password,
      PGSSLMODE: target.sslmode,
      PGAPPNAME: 'phoenix_pg17_backup_tool',
    },
  };
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

export function formatSha256File(hashHex: string, baseFileName: string): string {
  return `${hashHex.toLowerCase()}  ${baseFileName}\n`;
}

export function parseSha256File(content: string): string {
  const line = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) {
    throw new Pg17BackupError('CHECKSUM_MISMATCH', 'Empty SHA-256 checksum file.');
  }
  const match = line.match(/^([0-9a-f]{64})(?:\s+\*?(.+))?$/i);
  if (!match) {
    throw new Pg17BackupError('CHECKSUM_MISMATCH', 'Invalid SHA-256 checksum file format.');
  }
  return match[1].toLowerCase();
}

export function timingSafeSha256Equal(a: string, b: string): boolean {
  if (!SHA256_HEX_REGEX.test(a) || !SHA256_HEX_REGEX.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function validateSchemas(schemas?: string[]): string[] {
  const list = (schemas && schemas.length > 0 ? schemas : [...DEFAULT_BACKUP_SCHEMAS]).map((s) =>
    s.trim()
  );
  const blockedInternal = new Set([
    'pg_catalog',
    'information_schema',
    'pg_toast',
    'auth',
    'storage',
    'realtime',
    'supabase_functions',
    'vault',
  ]);
  const deduped: string[] = [];
  for (const s of list) {
    if (!SAFE_PG_IDENTIFIER_REGEX.test(s)) {
      throw new Pg17BackupError(
        'INVALID_BACKUP_OPTIONS',
        `Invalid PostgreSQL schema name '${s}'.`
      );
    }
    if (blockedInternal.has(s.toLowerCase())) {
      throw new Pg17BackupError(
        'INVALID_BACKUP_OPTIONS',
        `Schema '${s}' is managed internally and excluded from portable application dumps.`
      );
    }
    if (!deduped.includes(s)) deduped.push(s);
  }
  return deduped;
}

export function verifyArchiveWithPgRestoreList(
  adapter: PgProcessAdapter,
  pgRestoreBin: string,
  dumpFilePath: string,
  secretsToScrub: string[] = []
): { tocEntryCount: number } {
  const res = adapter.execTool(pgRestoreBin, ['--list', dumpFilePath], { timeoutMs: 60000 });
  if (res.errorCode === 'ENOENT') {
    throw new Pg17BackupError(
      'PG17_BINARY_MISSING',
      `pg_restore binary not found at '${pgRestoreBin}'.`
    );
  }
  if (res.status !== 0) {
    throw new Pg17BackupError(
      'ARCHIVE_INTEGRITY_FAILED',
      `pg_restore --list failed for '${path.basename(dumpFilePath)}': ${sanitizeSecretString(
        res.stderr || res.stdout || 'unknown archive error',
        secretsToScrub
      )}`
    );
  }
  const tocLines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith(';'));

  if (tocLines.length === 0) {
    throw new Pg17BackupError(
      'ARCHIVE_INTEGRITY_FAILED',
      `Archive '${path.basename(dumpFilePath)}' contains zero TOC entries in pg_restore --list output.`
    );
  }
  return { tocEntryCount: tocLines.length };
}

export function createDefaultProcessAdapter(): PgProcessAdapter {
  return {
    execTool(executable, args, options = {}) {
      const res = spawnSync(executable, args, {
        encoding: 'utf-8',
        input: options.stdinInput,
        timeout: options.timeoutMs ?? 120000,
        env: {
          ...process.env,
          ...(options.envOverrides ?? {}),
        },
      });
      const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
      return {
        status: res.status,
        stdout: res.stdout ?? '',
        stderr: res.stderr ?? (res.error ? res.error.message : ''),
        errorCode: errCode,
      };
    },
    pathExists(targetPath) {
      return fs.existsSync(targetPath);
    },
  };
}

function buildSourceInspectionSql(schemas: string[]): string {
  const schemaLiterals = schemas.map((s) => `'${s}'`).join(', ');
  return [
    'BEGIN TRANSACTION READ ONLY;',
    "SELECT '__META_VERSION__|' || version() || '|' || current_database();",
    `SELECT '__TABLE__|' || schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN (${schemaLiterals}) ORDER BY 1;`,
    'COMMIT;',
  ].join('\n');
}

function buildRowCountsAndIntegritySql(
  tables: string[],
  checkPhoenixState: boolean
): string {
  const lines = ['BEGIN TRANSACTION READ ONLY;'];
  for (const qualified of tables) {
    const [schema, table] = qualified.split('.');
    if (
      !schema ||
      !table ||
      !SAFE_PG_IDENTIFIER_REGEX.test(schema) ||
      !SAFE_PG_IDENTIFIER_REGEX.test(table)
    ) {
      continue;
    }
    lines.push(
      `SELECT '__COUNT__|${schema}.${table}|' || count(*)::text FROM "${schema}"."${table}";`
    );
  }
  if (checkPhoenixState) {
    lines.push(
      "SELECT '__PHOENIX_STATE__|' || revision::text || '|' || encode(pg_catalog.sha256(convert_to(payload::text, 'UTF8')), 'hex') FROM public.phoenix_state WHERE id = 'main';"
    );
  }
  lines.push('COMMIT;');
  return lines.join('\n');
}

function selectTablesForRowCountVerification(schemaTables: string[]): string[] {
  const criticalSet = new Set(PHOENIX_CRITICAL_TABLES);
  const criticalPresent = schemaTables.filter((t) => criticalSet.has(t));
  const remaining = schemaTables.filter((t) => !criticalSet.has(t));
  const maxTotal = 80;
  return [...criticalPresent, ...remaining].slice(0, maxTotal);
}

export function validateBackupManifestObject(
  raw: unknown,
  forbiddenRefs: Set<string>
): BackupManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Backup manifest is not a JSON object.');
  }
  const m = raw as Record<string, unknown>;
  if (m.manifestVersion !== 1) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Unsupported backup manifestVersion.');
  }
  if (m.backupType !== 'full' && m.backupType !== 'schema-only') {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Invalid backupType in manifest.');
  }
  if (m.format !== 'custom') {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Manifest format must be custom.');
  }
  if (typeof m.backupTimestampUtc !== 'string' || Number.isNaN(Date.parse(m.backupTimestampUtc))) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Invalid backupTimestampUtc in manifest.');
  }
  if (
    typeof m.projectIdentifier !== 'string' ||
    !SAFE_PROJECT_ID_REGEX.test(m.projectIdentifier) ||
    forbiddenRefs.has(m.projectIdentifier.toLowerCase())
  ) {
    throw new Pg17BackupError(
      'PRODUCTION_TARGET_BLOCKED',
      'Manifest projectIdentifier is invalid or references a blocked production project.'
    );
  }
  if (typeof m.fileSizeBytes !== 'number' || m.fileSizeBytes <= 0) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Invalid fileSizeBytes in manifest.');
  }
  if (m.checksumAlgorithm !== 'sha256' || typeof m.checksumSha256 !== 'string' || !SHA256_HEX_REGEX.test(m.checksumSha256)) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Invalid SHA-256 checksum field in manifest.');
  }
  if (!Array.isArray(m.schemas) || m.schemas.length === 0) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Manifest schemas array is empty.');
  }
  if (!Array.isArray(m.schemaTables)) {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Manifest schemaTables must be an array.');
  }
  if (!m.selectedTableRowCounts || typeof m.selectedTableRowCounts !== 'object') {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Manifest selectedTableRowCounts missing.');
  }
  const clientVer = m.postgresClientVersions as Record<string, unknown> | undefined;
  if (!clientVer || clientVer.majorVersion !== 17) {
    throw new Pg17BackupError('PG17_VERSION_MISMATCH', 'Manifest requires PostgreSQL 17 client tools.');
  }
  assertObjectContainsNoSecrets(m, 'manifest-validation');
  return raw as BackupManifest;
}

export async function runPg17Backup(
  env: Record<string, string | undefined>,
  options: BackupCliOptions = {},
  adapter: PgProcessAdapter = createDefaultProcessAdapter()
): Promise<BackupRunResult> {
  const backupType: BackupType = options.backupType ?? 'full';
  if (backupType !== 'full' && backupType !== 'schema-only') {
    throw new Pg17BackupError(
      'INVALID_BACKUP_OPTIONS',
      `Unsupported backupType '${String(backupType)}'; expected 'full' or 'schema-only'.`
    );
  }
  const schemas = validateSchemas(options.schemas);
  const resolvedSource = resolveBackupSourceConfig(env, options);
  const { target, projectIdentifier, environment, secretsToScrub } = resolvedSource;

  const tools = resolvePg17Tools(adapter, { pgBinDir: options.pgBinDir, env });

  const { args: libpqArgs, envOverrides } = buildLibpqArgsAndEnv(target);

  // Step 1: Read-only PostgreSQL server version check + schema table inventory
  const inspectRes = adapter.execTool(
    tools.psqlBin,
    ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...libpqArgs],
    { envOverrides, stdinInput: buildSourceInspectionSql(schemas), timeoutMs: 30000 }
  );
  if (inspectRes.status !== 0) {
    throw new Pg17BackupError(
      'BACKUP_EXECUTION_FAILED',
      `Failed read-only inspection on ${target.rawRedactedHint}: ${sanitizeSecretString(
        inspectRes.stderr || 'connection failed',
        secretsToScrub
      )}`
    );
  }

  let serverVersion = '';
  const schemaTables: string[] = [];
  for (const line of inspectRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('__META_VERSION__|')) {
      const parts = line.split('|');
      serverVersion = parts[1] ?? '';
    } else if (line.startsWith('__TABLE__|')) {
      const qualified = line.slice('__TABLE__|'.length).trim();
      if (qualified) schemaTables.push(qualified);
    }
  }
  parsePostgresServerMajorVersion(serverVersion);

  const selectedTables = selectTablesForRowCountVerification(schemaTables);
  const selectedTableRowCounts: Record<string, number | null> = {};
  let phoenixStateIntegrity: BackupManifest['phoenixStateIntegrity'] = {
    present: schemaTables.includes('public.phoenix_state'),
    revision: null,
    payloadSha256: null,
  };

  if (backupType === 'full' && !options.skipSourceCounts && selectedTables.length > 0) {
    const countSql = buildRowCountsAndIntegritySql(
      selectedTables,
      phoenixStateIntegrity.present
    );
    const countRes = adapter.execTool(
      tools.psqlBin,
      ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...libpqArgs],
      { envOverrides, stdinInput: countSql, timeoutMs: 60000 }
    );
    if (countRes.status !== 0) {
      throw new Pg17BackupError(
        'BACKUP_EXECUTION_FAILED',
        `Failed read-only row count snapshot: ${sanitizeSecretString(
          countRes.stderr || 'query failed',
          secretsToScrub
        )}`
      );
    }
    for (const line of countRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      if (line.startsWith('__COUNT__|')) {
        const [, tbl, rawCnt] = line.split('|');
        const cnt = Number.parseInt(rawCnt ?? '', 10);
        if (tbl && Number.isFinite(cnt)) {
          selectedTableRowCounts[tbl] = cnt;
        }
      } else if (line.startsWith('__PHOENIX_STATE__|')) {
        const [, rawRev, digest] = line.split('|');
        const rev = Number.parseInt(rawRev ?? '', 10);
        phoenixStateIntegrity = {
          present: true,
          revision: Number.isFinite(rev) ? rev : null,
          payloadSha256: digest && SHA256_HEX_REGEX.test(digest) ? digest : null,
        };
      }
    }
  } else {
    for (const tbl of selectedTables) {
      selectedTableRowCounts[tbl] = backupType === 'schema-only' ? 0 : null;
    }
  }

  // Step 2: Execute compressed custom-format pg_dump to temp file then atomic rename
  const now = options.now ?? new Date();
  const timestampUtc = now.toISOString();
  const safeStamp = timestampUtc.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const outDir = path.resolve(process.cwd(), options.outputDir?.trim() || DEFAULT_BACKUP_DIR);
  fs.mkdirSync(outDir, { recursive: true });

  const baseName = `phoenix-${projectIdentifier}-${backupType}-${safeStamp}`;
  const backupFilePath = path.join(outDir, `${baseName}.dump`);
  const tmpDumpPath = path.join(outDir, `.${baseName}.${process.pid}.tmp.dump`);
  const checksumFilePath = `${backupFilePath}.sha256`;
  const manifestFilePath = `${backupFilePath}.manifest.json`;

  const dumpArgs = [
    '--format=custom',
    '--compress=6',
    '--no-owner',
    '--no-privileges',
    ...schemas.flatMap((s) => ['--schema', s]),
    ...(backupType === 'schema-only' ? ['--schema-only'] : []),
    '--file',
    tmpDumpPath,
    ...libpqArgs,
  ];

  const dumpRes = adapter.execTool(tools.pgDumpBin, dumpArgs, {
    envOverrides,
    timeoutMs: 300000,
  });

  if (dumpRes.status !== 0 || !fs.existsSync(tmpDumpPath)) {
    try {
      if (fs.existsSync(tmpDumpPath)) fs.unlinkSync(tmpDumpPath);
    } catch {
      // Best-effort temp file cleanup
    }
    throw new Pg17BackupError(
      'BACKUP_EXECUTION_FAILED',
      `pg_dump failed for '${projectIdentifier}': ${sanitizeSecretString(
        dumpRes.stderr || 'non-zero exit status',
        secretsToScrub
      )}`
    );
  }

  const tmpStat = fs.statSync(tmpDumpPath);
  if (tmpStat.size <= 0) {
    fs.unlinkSync(tmpDumpPath);
    throw new Pg17BackupError(
      'BACKUP_EXECUTION_FAILED',
      'pg_dump produced an empty 0-byte archive file.'
    );
  }

  fs.renameSync(tmpDumpPath, backupFilePath);

  // Step 3: Verify archive TOC with pg_restore --list
  const { tocEntryCount } = verifyArchiveWithPgRestoreList(
    adapter,
    tools.pgRestoreBin,
    backupFilePath,
    secretsToScrub
  );

  // Step 4: Generate SHA-256 checksum and manifest JSON (strictly non-secret)
  const fileStat = fs.statSync(backupFilePath);
  const checksumSha256 = computeFileSha256(backupFilePath);
  const shaLine = formatSha256File(checksumSha256, path.basename(backupFilePath));
  fs.writeFileSync(checksumFilePath, shaLine, 'utf-8');

  const manifest: BackupManifest = {
    manifestVersion: 1,
    backupTimestampUtc: timestampUtc,
    postgresClientVersions: tools.versions,
    postgresServerVersion: sanitizeSecretString(serverVersion, secretsToScrub),
    backupType,
    format: 'custom',
    compressionLevel: 6,
    schemas,
    fileName: path.basename(backupFilePath),
    fileSizeBytes: fileStat.size,
    checksumAlgorithm: 'sha256',
    checksumSha256,
    projectIdentifier,
    environment,
    archiveIntegrity: {
      pgRestoreListPassed: true,
      tocEntryCount,
    },
    schemaTables,
    selectedTableRowCounts,
    phoenixStateIntegrity,
  };

  assertObjectContainsNoSecrets(manifest, 'backup-manifest', secretsToScrub);
  fs.writeFileSync(manifestFilePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');

  const result: BackupRunResult = {
    ok: true,
    backupType,
    environment,
    projectIdentifier,
    backupFilePath,
    checksumFilePath,
    manifestFilePath,
    checksumSha256,
    fileSizeBytes: fileStat.size,
    tocEntryCount,
    manifest,
  };
  assertObjectContainsNoSecrets(result, 'backup-result', secretsToScrub);
  return result;
}

const DEFAULT_SCRATCH_SHIM_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;
`;

export async function runPg17RestoreVerify(
  env: Record<string, string | undefined>,
  options: RestoreVerifyOptions,
  adapter: PgProcessAdapter = createDefaultProcessAdapter()
): Promise<RestoreVerifyReport> {
  const startedAt = Date.now();
  const forbiddenRefs = parseForbiddenRefs(env);

  // Step 1: Fail-closed scratch target & destructive confirmation validation
  const { target: scratchTarget, secretsToScrub } = resolveScratchRestoreConfig(env, {
    confirmScratchRestore: options.confirmScratchRestore,
  });

  // Step 2: Verify PostgreSQL 17.x client tools
  const tools = resolvePg17Tools(adapter, { pgBinDir: options.pgBinDir, env });

  // Step 3: Validate backup file, manifest & SHA-256 digests BEFORE restore
  const backupFilePath = path.resolve(process.cwd(), options.backupFilePath);
  if (!fs.existsSync(backupFilePath)) {
    throw new Pg17BackupError(
      'ARCHIVE_INTEGRITY_FAILED',
      `Backup file not found: '${path.basename(backupFilePath)}'.`
    );
  }
  const dumpStat = fs.statSync(backupFilePath);
  if (!dumpStat.isFile() || dumpStat.size <= 0) {
    throw new Pg17BackupError(
      'ARCHIVE_INTEGRITY_FAILED',
      `Backup file '${path.basename(backupFilePath)}' is empty or invalid.`
    );
  }

  const manifestPath = path.resolve(
    process.cwd(),
    options.manifestFilePath ?? `${backupFilePath}.manifest.json`
  );
  if (!fs.existsSync(manifestPath)) {
    throw new Pg17BackupError(
      'MANIFEST_INVALID',
      `Backup manifest not found: '${path.basename(manifestPath)}'.`
    );
  }

  let parsedManifestRaw: unknown;
  try {
    parsedManifestRaw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  } catch {
    throw new Pg17BackupError('MANIFEST_INVALID', 'Backup manifest contains invalid JSON.');
  }
  const manifest = validateBackupManifestObject(parsedManifestRaw, forbiddenRefs);

  if (dumpStat.size !== manifest.fileSizeBytes) {
    throw new Pg17BackupError(
      'CHECKSUM_MISMATCH',
      `Archive file size mismatch: expected ${manifest.fileSizeBytes} bytes, found ${dumpStat.size} bytes.`
    );
  }

  const actualSha256 = computeFileSha256(backupFilePath);
  if (!timingSafeSha256Equal(actualSha256, manifest.checksumSha256)) {
    throw new Pg17BackupError(
      'CHECKSUM_MISMATCH',
      `Archive SHA-256 mismatch against manifest for '${path.basename(backupFilePath)}'.`
    );
  }

  const checksumPath = path.resolve(
    process.cwd(),
    options.checksumFilePath ?? `${backupFilePath}.sha256`
  );
  if (!fs.existsSync(checksumPath)) {
    throw new Pg17BackupError(
      'CHECKSUM_MISMATCH',
      `SHA-256 checksum file not found: '${path.basename(checksumPath)}'.`
    );
  }
  const expectedFileSha = parseSha256File(fs.readFileSync(checksumPath, 'utf-8'));
  if (!timingSafeSha256Equal(actualSha256, expectedFileSha)) {
    throw new Pg17BackupError(
      'CHECKSUM_MISMATCH',
      `Archive SHA-256 mismatch against '${path.basename(checksumPath)}'.`
    );
  }

  // Step 4: Verify archive TOC via pg_restore --list
  const { tocEntryCount } = verifyArchiveWithPgRestoreList(
    adapter,
    tools.pgRestoreBin,
    backupFilePath,
    secretsToScrub
  );

  // Step 5: Verify scratch PostgreSQL server is 17.x and cleanly recreate scratch DB
  const maintConn = buildLibpqArgsAndEnv(scratchTarget, 'postgres');
  const maintVersionRes = adapter.execTool(
    tools.psqlBin,
    ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...maintConn.args],
    { envOverrides: maintConn.envOverrides, stdinInput: 'SELECT version();', timeoutMs: 15000 }
  );
  if (maintVersionRes.status !== 0) {
    throw new Pg17BackupError(
      'RESTORE_EXECUTION_FAILED',
      `Failed connecting to disposable scratch PostgreSQL maintenance DB: ${sanitizeSecretString(
        maintVersionRes.stderr || 'connection failed',
        secretsToScrub
      )}`
    );
  }
  const scratchServerVersion = maintVersionRes.stdout.split(/\r?\n/).find((l) => l.trim()) ?? '';
  parsePostgresServerMajorVersion(scratchServerVersion);

  const recreateSql = [
    `DROP DATABASE IF EXISTS "${scratchTarget.database}" WITH (FORCE);`,
    `CREATE DATABASE "${scratchTarget.database}";`,
  ].join('\n');
  const recreateRes = adapter.execTool(
    tools.psqlBin,
    ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...maintConn.args],
    { envOverrides: maintConn.envOverrides, stdinInput: recreateSql, timeoutMs: 30000 }
  );
  if (recreateRes.status !== 0) {
    throw new Pg17BackupError(
      'RESTORE_EXECUTION_FAILED',
      `Failed recreating scratch database '${scratchTarget.database}': ${sanitizeSecretString(
        recreateRes.stderr || 'drop/create failed',
        secretsToScrub
      )}`
    );
  }

  const scratchConn = buildLibpqArgsAndEnv(scratchTarget);
  let droppedAfter = false;

  try {
    // Step 6: Apply minimal Supabase role/auth compatibility shim if enabled
    if (options.applySupabaseShim !== false) {
      let shimSql = DEFAULT_SCRATCH_SHIM_SQL;
      if (options.supabaseShimSqlPath && fs.existsSync(options.supabaseShimSqlPath)) {
        shimSql = fs.readFileSync(options.supabaseShimSqlPath, 'utf-8');
      }
      const shimRes = adapter.execTool(
        tools.psqlBin,
        ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...scratchConn.args],
        { envOverrides: scratchConn.envOverrides, stdinInput: shimSql, timeoutMs: 30000 }
      );
      if (shimRes.status !== 0) {
        throw new Pg17BackupError(
          'RESTORE_EXECUTION_FAILED',
          `Failed applying scratch Supabase compatibility shim: ${sanitizeSecretString(
            shimRes.stderr || 'shim SQL error',
            secretsToScrub
          )}`
        );
      }
    }

    // Step 7: Run pg_restore against disposable scratch database
    const restoreArgs = [
      '--exit-on-error',
      '--no-owner',
      '--no-privileges',
      ...(manifest.backupType === 'schema-only' ? ['--schema-only'] : []),
      ...scratchConn.args,
      backupFilePath,
    ];
    const restoreRes = adapter.execTool(tools.pgRestoreBin, restoreArgs, {
      envOverrides: scratchConn.envOverrides,
      timeoutMs: 300000,
    });
    if (restoreRes.status !== 0) {
      throw new Pg17BackupError(
        'RESTORE_EXECUTION_FAILED',
        `pg_restore failed into scratch database '${scratchTarget.database}': ${sanitizeSecretString(
          restoreRes.stderr || 'non-zero exit',
          secretsToScrub
        )}`
      );
    }

    // Step 8: Verify restored schemas, row counts, and DB integrity checks
    const validSchemas = validateSchemas(manifest.schemas);
    const schemaLiterals = validSchemas.map((s) => `'${s}'`).join(', ');
    const checkErrors: string[] = [];

    const schemaVerifySql = [
      `SELECT '__RESTORED_TABLE__|' || schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN (${schemaLiterals}) ORDER BY 1;`,
      "SELECT '__INVALID_INDEXES__|' || count(*)::text FROM pg_index WHERE NOT indisvalid;",
      "SELECT '__UNVALIDATED_CONSTRAINTS__|' || count(*)::text FROM pg_constraint WHERE NOT convalidated;",
    ].join('\n');

    const schemaVerifyRes = adapter.execTool(
      tools.psqlBin,
      ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...scratchConn.args],
      { envOverrides: scratchConn.envOverrides, stdinInput: schemaVerifySql, timeoutMs: 30000 }
    );
    if (schemaVerifyRes.status !== 0) {
      throw new Pg17BackupError(
        'RESTORE_VERIFICATION_FAILED',
        `Post-restore schema verification query failed: ${sanitizeSecretString(
          schemaVerifyRes.stderr || 'query error',
          secretsToScrub
        )}`
      );
    }

    const restoredTables = new Set<string>();
    let invalidIndexCount = -1;
    let unvalidatedConstraintCount = -1;

    for (const line of schemaVerifyRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      if (line.startsWith('__RESTORED_TABLE__|')) {
        const tbl = line.slice('__RESTORED_TABLE__|'.length).trim();
        if (tbl) restoredTables.add(tbl);
      } else if (line.startsWith('__INVALID_INDEXES__|')) {
        invalidIndexCount = Number.parseInt(line.split('|')[1] ?? '-1', 10);
      } else if (line.startsWith('__UNVALIDATED_CONSTRAINTS__|')) {
        unvalidatedConstraintCount = Number.parseInt(line.split('|')[1] ?? '-1', 10);
      }
    }

    const missingTables = manifest.schemaTables.filter((t) => !restoredTables.has(t));
    if (missingTables.length > 0) {
      checkErrors.push(`Missing ${missingTables.length} expected table(s): ${missingTables.join(', ')}`);
    }
    if (invalidIndexCount !== 0) {
      checkErrors.push(`Expected 0 invalid indexes after restore, found ${invalidIndexCount}.`);
    }
    if (unvalidatedConstraintCount !== 0) {
      checkErrors.push(
        `Expected 0 unvalidated constraints after restore, found ${unvalidatedConstraintCount}.`
      );
    }

    const tablesToCount = Object.keys(manifest.selectedTableRowCounts).filter((t) =>
      restoredTables.has(t)
    );
    const shouldCheckPhoenixState =
      manifest.backupType === 'full' &&
      manifest.phoenixStateIntegrity.present &&
      restoredTables.has('public.phoenix_state');

    const tableComparison: Record<string, TableCountComparison> = {};
    let phoenixStateRevisionMatched: boolean | null = null;
    let phoenixStateSha256Matched: boolean | null = null;

    if (tablesToCount.length > 0 || shouldCheckPhoenixState) {
      const verifyDataSql = buildRowCountsAndIntegritySql(tablesToCount, shouldCheckPhoenixState);
      const dataVerifyRes = adapter.execTool(
        tools.psqlBin,
        ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...scratchConn.args],
        { envOverrides: scratchConn.envOverrides, stdinInput: verifyDataSql, timeoutMs: 60000 }
      );
      if (dataVerifyRes.status !== 0) {
        throw new Pg17BackupError(
          'RESTORE_VERIFICATION_FAILED',
          `Post-restore row count query failed: ${sanitizeSecretString(
            dataVerifyRes.stderr || 'query error',
            secretsToScrub
          )}`
        );
      }

      const restoredCountMap = new Map<string, number>();
      let restoredRev: number | null = null;
      let restoredSha: string | null = null;

      for (const line of dataVerifyRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
        if (line.startsWith('__COUNT__|')) {
          const [, tbl, rawCnt] = line.split('|');
          const cnt = Number.parseInt(rawCnt ?? '', 10);
          if (tbl && Number.isFinite(cnt)) {
            restoredCountMap.set(tbl, cnt);
          }
        } else if (line.startsWith('__PHOENIX_STATE__|')) {
          const [, rawRev, digest] = line.split('|');
          restoredRev = Number.parseInt(rawRev ?? '', 10);
          restoredSha = digest ?? null;
        }
      }

      for (const tbl of Object.keys(manifest.selectedTableRowCounts)) {
        const expected =
          manifest.backupType === 'schema-only' ? 0 : manifest.selectedTableRowCounts[tbl];
        if (!restoredTables.has(tbl)) {
          tableComparison[tbl] = { expected, restored: -1, matched: false };
          continue;
        }
        const restored = restoredCountMap.get(tbl) ?? -1;
        const matched =
          expected === null ? restored >= 0 : restored === expected;
        tableComparison[tbl] = { expected, restored, matched };
        if (!matched) {
          checkErrors.push(
            `Row count mismatch for ${tbl}: expected ${expected}, restored ${restored}.`
          );
        }
      }

      if (shouldCheckPhoenixState) {
        if (manifest.phoenixStateIntegrity.revision !== null) {
          phoenixStateRevisionMatched =
            restoredRev === manifest.phoenixStateIntegrity.revision;
          if (!phoenixStateRevisionMatched) {
            checkErrors.push(
              `phoenix_state.revision mismatch: expected ${manifest.phoenixStateIntegrity.revision}, got ${restoredRev}.`
            );
          }
        }
        if (manifest.phoenixStateIntegrity.payloadSha256) {
          phoenixStateSha256Matched = Boolean(
            restoredSha &&
              timingSafeSha256Equal(restoredSha, manifest.phoenixStateIntegrity.payloadSha256)
          );
          if (!phoenixStateSha256Matched) {
            checkErrors.push('phoenix_state.payload SHA-256 checksum mismatch after restore.');
          }
        }
      }
    }

    if (options.dropScratchAfter) {
      const dropRes = adapter.execTool(
        tools.psqlBin,
        ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...maintConn.args],
        {
          envOverrides: maintConn.envOverrides,
          stdinInput: `DROP DATABASE IF EXISTS "${scratchTarget.database}" WITH (FORCE);`,
          timeoutMs: 30000,
        }
      );
      if (dropRes.status === 0) {
        droppedAfter = true;
      }
    }

    const rowCountsPassed = Object.values(tableComparison).every((entry) => entry.matched);
    const schemaPassed = missingTables.length === 0 && restoredTables.size > 0;
    const integrityPassed =
      invalidIndexCount === 0 &&
      unvalidatedConstraintCount === 0 &&
      phoenixStateRevisionMatched !== false &&
      phoenixStateSha256Matched !== false;

    const ok = schemaPassed && rowCountsPassed && integrityPassed && checkErrors.length === 0;
    const reportFilePath = path.resolve(
      process.cwd(),
      options.reportOutPath ?? `${backupFilePath}.restore-verify.json`
    );
    fs.mkdirSync(path.dirname(reportFilePath), { recursive: true });

    const report: RestoreVerifyReport = {
      ok,
      verifiedAtUtc: (options.now ?? new Date()).toISOString(),
      backupFileName: path.basename(backupFilePath),
      checksumSha256: actualSha256,
      backupType: manifest.backupType,
      projectIdentifier: manifest.projectIdentifier,
      postgresClientVersions: tools.versions,
      scratchServerVersion: sanitizeSecretString(scratchServerVersion, secretsToScrub),
      scratchTarget: {
        host: scratchTarget.host,
        port: scratchTarget.port,
        database: scratchTarget.database,
        droppedAfter,
      },
      checksumVerified: true,
      archiveTocVerified: true,
      tocEntryCount,
      schemaCheck: {
        passed: schemaPassed,
        expectedTableCount: manifest.schemaTables.length,
        restoredTableCount: restoredTables.size,
        missingTables,
      },
      rowCountCheck: {
        passed: rowCountsPassed,
        tables: tableComparison,
      },
      integrityChecks: {
        passed: integrityPassed,
        invalidIndexCount,
        unvalidatedConstraintCount,
        phoenixStateChecked: shouldCheckPhoenixState,
        phoenixStateRevisionMatched,
        phoenixStateSha256Matched,
      },
      reportFilePath,
      durationMs: Date.now() - startedAt,
      errors: checkErrors,
    };

    assertObjectContainsNoSecrets(report, 'restore-verify-report', secretsToScrub);
    fs.writeFileSync(reportFilePath, `${JSON.stringify(report, null, 2)}\n`, 'utf-8');

    if (!report.ok) {
      throw new Pg17BackupError(
        'RESTORE_VERIFICATION_FAILED',
        `Restore verification failed (${checkErrors.join('; ')})`
      );
    }

    return report;
  } finally {
    if (options.dropScratchAfter && !droppedAfter) {
      try {
        adapter.execTool(
          tools.psqlBin,
          ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...maintConn.args],
          {
            envOverrides: maintConn.envOverrides,
            stdinInput: `DROP DATABASE IF EXISTS "${scratchTarget.database}" WITH (FORCE);`,
            timeoutMs: 15000,
          }
        );
      } catch {
        // Best-effort cleanup of disposable scratch DB
      }
    }
  }
}
