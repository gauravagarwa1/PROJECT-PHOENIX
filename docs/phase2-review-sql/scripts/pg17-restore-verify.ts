/**
 * =============================================================================
 * CLI: PostgreSQL 17 Safe Scratch Restore Verification Tool
 * File: docs/phase2-review-sql/scripts/pg17-restore-verify.ts
 * Usage:
 *   ./node_modules/.bin/sucrase-node docs/phase2-review-sql/scripts/pg17-restore-verify.ts \
 *     --backup-file .phoenix-backups/phoenix-...full.dump \
 *     --confirm-scratch-restore
 * =============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  Pg17BackupError,
  runPg17RestoreVerify,
  sanitizeSecretString,
  type RestoreVerifyOptions,
} from './pg17-backup-lib';
import { parseEnvFileContent } from './staging-preflight';

export interface ParsedRestoreCliArgs {
  help: boolean;
  envFile?: string;
  options: RestoreVerifyOptions;
}

export function parseRestoreVerifyCliArgs(argv: string[]): ParsedRestoreCliArgs {
  let help = false;
  let envFile: string | undefined;
  let backupFilePath = '';
  let manifestFilePath: string | undefined;
  let checksumFilePath: string | undefined;
  let reportOutPath: string | undefined;
  let pgBinDir: string | undefined;
  let confirmScratchRestore = false;
  let dropScratchAfter = false;
  let applySupabaseShim = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[++i];
    } else if (arg === '--backup-file' && argv[i + 1]) {
      backupFilePath = argv[++i];
    } else if (arg === '--manifest' && argv[i + 1]) {
      manifestFilePath = argv[++i];
    } else if (arg === '--checksum-file' && argv[i + 1]) {
      checksumFilePath = argv[++i];
    } else if (arg === '--report-out' && argv[i + 1]) {
      reportOutPath = argv[++i];
    } else if (arg === '--pg-bin-dir' && argv[i + 1]) {
      pgBinDir = argv[++i];
    } else if (arg === '--confirm-scratch-restore') {
      confirmScratchRestore = true;
    } else if (arg === '--drop-scratch-after') {
      dropScratchAfter = true;
    } else if (arg === '--no-supabase-shim') {
      applySupabaseShim = false;
    } else {
      throw new Pg17BackupError(
        'INVALID_BACKUP_OPTIONS',
        `Unknown or incomplete CLI flag '${arg}'. Run with --help for usage.`
      );
    }
  }

  if (!help && !backupFilePath.trim()) {
    throw new Pg17BackupError(
      'INVALID_BACKUP_OPTIONS',
      'Missing required --backup-file <path> argument.'
    );
  }

  return {
    help,
    envFile,
    options: {
      backupFilePath,
      manifestFilePath,
      checksumFilePath,
      reportOutPath,
      pgBinDir,
      confirmScratchRestore,
      dropScratchAfter,
      applySupabaseShim,
      supabaseShimSqlPath: path.resolve(
        process.cwd(),
        'docs/phase2-review-sql/postgres-integration/00_roles_auth_only_shim.sql'
      ),
    },
  };
}

function loadEnv(envFile?: string): Record<string, string | undefined> {
  if (!envFile) return process.env;
  const resolved = path.resolve(process.cwd(), envFile);
  if (!fs.existsSync(resolved)) {
    throw new Pg17BackupError(
      'SCRATCH_TARGET_UNSAFE',
      `Environment file not found: '${envFile}'.`
    );
  }
  const fileEnv = parseEnvFileContent(fs.readFileSync(resolved, 'utf-8'));
  return {
    ...fileEnv,
    ...(process.env.PHOENIX_PG17_BIN_DIR
      ? { PHOENIX_PG17_BIN_DIR: process.env.PHOENIX_PG17_BIN_DIR }
      : {}),
    ...(process.env.PHOENIX_CONFIRM_SCRATCH_RESTORE
      ? { PHOENIX_CONFIRM_SCRATCH_RESTORE: process.env.PHOENIX_CONFIRM_SCRATCH_RESTORE }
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
  console.log(`Project Phoenix PostgreSQL 17 Scratch Restore Verifier
Usage: pg17-restore-verify.ts --backup-file <path> --confirm-scratch-restore [options]
  --backup-file <path>         Path to compressed custom-format .dump archive
  --manifest <path>            Path to .manifest.json (default: <backup-file>.manifest.json)
  --checksum-file <path>       Path to .sha256 file (default: <backup-file>.sha256)
  --report-out <path>          Verification report path (default: <backup-file>.restore-verify.json)
  --env-file <path>            Optional env file supplying PHOENIX_PG_SCRATCH_URL
  --pg-bin-dir <dir>           Explicit PostgreSQL 17 bin directory (or PHOENIX_PG17_BIN_DIR)
  --confirm-scratch-restore    Required confirmation flag alongside PHOENIX_CONFIRM_SCRATCH_RESTORE
  --drop-scratch-after         Drop scratch DB cleanly after verification completes
  --no-supabase-shim           Skip bootstrapping 00_roles_auth_only_shim.sql on scratch DB
  --help, -h                   Show usage`);
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('pg17-restore-verify.ts');

if (isCli) {
  (async () => {
    const { help, envFile, options } = parseRestoreVerifyCliArgs(process.argv.slice(2));
    if (help) {
      printHelp();
      process.exit(0);
    }
    const env = loadEnv(envFile);
    const report = await runPg17RestoreVerify(env, options);
    console.log(JSON.stringify(report, null, 2));
  })().catch((err) => {
    const msg =
      err instanceof Error
        ? sanitizeSecretString(err.message)
        : 'PostgreSQL 17 restore verification failed.';
    const code = err instanceof Pg17BackupError ? err.code : 'RESTORE_VERIFICATION_FAILED';
    console.error(JSON.stringify({ ok: false, errorCode: code, error: msg }, null, 2));
    process.exit(1);
  });
}
