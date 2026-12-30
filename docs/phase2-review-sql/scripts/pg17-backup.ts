/**
 * =============================================================================
 * CLI: PostgreSQL 17 Backup Tool (Staging & Isolated Disposable Sources)
 * File: docs/phase2-review-sql/scripts/pg17-backup.ts
 * Usage:
 *   ./node_modules/.bin/sucrase-node docs/phase2-review-sql/scripts/pg17-backup.ts --env-file .env.staging
 *   ./node_modules/.bin/sucrase-node docs/phase2-review-sql/scripts/pg17-backup.ts --env-file .env.staging --backup-type schema-only
 * =============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_BACKUP_DIR,
  Pg17BackupError,
  runPg17Backup,
  sanitizeSecretString,
  type BackupCliOptions,
  type BackupType,
} from './pg17-backup-lib';
import { parseEnvFileContent } from './staging-preflight';

export interface ParsedBackupCliArgs {
  help: boolean;
  envFile?: string;
  options: BackupCliOptions;
}

export function parseBackupCliArgs(argv: string[]): ParsedBackupCliArgs {
  const options: BackupCliOptions = {};
  let envFile: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[++i];
    } else if (arg === '--backup-type' && argv[i + 1]) {
      const val = argv[++i].trim().toLowerCase();
      if (val !== 'full' && val !== 'schema-only') {
        throw new Pg17BackupError(
          'INVALID_BACKUP_OPTIONS',
          `Invalid --backup-type '${val}'; expected 'full' or 'schema-only'.`
        );
      }
      options.backupType = val as BackupType;
    } else if (arg === '--schemas' && argv[i + 1]) {
      options.schemas = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--output-dir' && argv[i + 1]) {
      options.outputDir = argv[++i];
    } else if (arg === '--pg-bin-dir' && argv[i + 1]) {
      options.pgBinDir = argv[++i];
    } else if (arg === '--project-id' && argv[i + 1]) {
      options.projectId = argv[++i];
    } else if (arg === '--disposable-test') {
      options.targetMode = 'disposable-test';
    } else if (arg === '--allow-disposable') {
      options.allowDisposable = true;
    } else if (arg === '--skip-source-counts') {
      options.skipSourceCounts = true;
    } else {
      throw new Pg17BackupError(
        'INVALID_BACKUP_OPTIONS',
        `Unknown or incomplete CLI flag '${arg}'. Run with --help for usage.`
      );
    }
  }

  return { help, envFile, options };
}

function loadEnv(envFile?: string): Record<string, string | undefined> {
  if (!envFile) return process.env;
  const resolved = path.resolve(process.cwd(), envFile);
  if (!fs.existsSync(resolved)) {
    throw new Pg17BackupError(
      'INVALID_TARGET_CONFIG',
      `Environment file not found: '${envFile}'.`
    );
  }
  const fileEnv = parseEnvFileContent(fs.readFileSync(resolved, 'utf-8'));
  return {
    ...fileEnv,
    ...(process.env.PHOENIX_PG17_BIN_DIR
      ? { PHOENIX_PG17_BIN_DIR: process.env.PHOENIX_PG17_BIN_DIR }
      : {}),
    ...(process.env.PHOENIX_FORBIDDEN_PROJECT_REFS
      ? { PHOENIX_FORBIDDEN_PROJECT_REFS: process.env.PHOENIX_FORBIDDEN_PROJECT_REFS }
      : {}),
    ...(process.env.PHOENIX_PRODUCTION_SUPABASE_URL
      ? { PHOENIX_PRODUCTION_SUPABASE_URL: process.env.PHOENIX_PRODUCTION_SUPABASE_URL }
      : {}),
  };
}

function printHelp(): void {
  console.log(`Project Phoenix PostgreSQL 17 Backup Utility
Usage: pg17-backup.ts [options]
  --env-file <path>         Load target config from an explicit env file (never .env.local automatically)
  --backup-type <type>      full | schema-only (default: full)
  --schemas <csv>           Comma-separated schemas to dump (default: public)
  --output-dir <dir>        Backup output directory (default: ${DEFAULT_BACKUP_DIR})
  --pg-bin-dir <dir>        Explicit PostgreSQL 17 bin directory (or PHOENIX_PG17_BIN_DIR)
  --disposable-test         Use isolated local/container source (PHOENIX_PG_DISPOSABLE_SOURCE_URL / PHOENIX_PG_TEST_URL)
  --allow-disposable        Required explicit flag alongside --disposable-test
  --project-id <id>         Non-secret identifier for --disposable-test manifests
  --skip-source-counts      Skip read-only source table count capture
  --help, -h                Show usage`);
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('pg17-backup.ts');

if (isCli) {
  (async () => {
    const { help, envFile, options } = parseBackupCliArgs(process.argv.slice(2));
    if (help) {
      printHelp();
      process.exit(0);
    }
    const env = loadEnv(envFile);
    const result = await runPg17Backup(env, options);
    console.log(JSON.stringify(result, null, 2));
  })().catch((err) => {
    const msg =
      err instanceof Error ? sanitizeSecretString(err.message) : 'PostgreSQL 17 backup failed.';
    const code = err instanceof Pg17BackupError ? err.code : 'BACKUP_EXECUTION_FAILED';
    console.error(JSON.stringify({ ok: false, errorCode: code, error: msg }, null, 2));
    process.exit(1);
  });
}
