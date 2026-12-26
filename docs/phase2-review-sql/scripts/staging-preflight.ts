/**
 * REVIEW-ONLY PREFLIGHT SCRIPT: Offline Staging Identity & Credential Separation Verifier
 * File: docs/phase2-review-sql/scripts/staging-preflight.ts
 * Purpose: Validates staging environment identity before any remote connection or script runs.
 * Safety Guarantees:
 *   - NEVER connects to any database or performs network calls.
 *   - NEVER mutates `.env.local`, database records, or Vercel config.
 *   - NEVER prints credential values, API keys, tokens, or passwords.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertStagingMigrationEnv,
  KNOWN_PRODUCTION_PROJECT_REFS,
  StagingEnvironmentSafetyError,
} from './staging-env-guard';

export interface StagingPreflightReport {
  ok: boolean;
  environmentName: string;
  projectRef: string | null;
  supabaseHostname: string | null;
  publicUrlHostname: string | null;
  credentialsConfigured: {
    serviceRoleKey: boolean;
    anonKey: boolean;
    authSecret: boolean;
  };
  credentialSeparationPassed: boolean;
  productionUrlsDiffer: boolean;
  databaseConnected: false;
  errors: string[];
}

export function parseEnvFileContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

export function runStagingPreflight(
  env: Record<string, string | undefined>
): StagingPreflightReport {
  const errors: string[] = [];
  const environmentName = env.PHOENIX_ENV?.trim() || 'unset';

  let projectRef: string | null = null;
  let supabaseHostname: string | null = null;
  let publicUrlHostname: string | null = null;
  let credentialSeparationPassed = false;
  let productionUrlsDiffer = false;

  try {
    const validated = assertStagingMigrationEnv(env, {
      operation: 'staging-preflight',
      requiresWriteConfirmation: false,
    });
    projectRef = validated.projectRef;
    supabaseHostname = new URL(validated.supabaseUrl).hostname;
    const pubUrl = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    if (!pubUrl) {
      errors.push('[staging-preflight] Missing required NEXT_PUBLIC_SUPABASE_URL.');
    } else {
      publicUrlHostname = new URL(pubUrl).hostname;
    }

    credentialSeparationPassed = errors.length === 0;

    // Verify staging ref & hostname strictly differ from known/configured production references
    const prodRefs = new Set<string>(KNOWN_PRODUCTION_PROJECT_REFS);
    if (env.PHOENIX_PRODUCTION_SUPABASE_URL?.trim()) {
      try {
        prodRefs.add(
          new URL(env.PHOENIX_PRODUCTION_SUPABASE_URL.trim()).hostname.split('.')[0].toLowerCase()
        );
      } catch {
        // Ignore malformed optional comparison override; KNOWN_PRODUCTION_PROJECT_REFS still enforced
      }
    }
    productionUrlsDiffer = !prodRefs.has(validated.projectRef.toLowerCase());
    if (!productionUrlsDiffer) {
      errors.push(
        `[staging-preflight] Refused: staging project ref '${validated.projectRef}' matches production.`
      );
    }
  } catch (err) {
    if (err instanceof StagingEnvironmentSafetyError) {
      errors.push(err.message);
    } else {
      errors.push('Staging environment preflight failed validation.');
    }
  }

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  const authSecret = env.PHOENIX_AUTH_SECRET?.trim() ?? '';

  const credentialsConfigured = {
    serviceRoleKey:
      Boolean(serviceKey) && !serviceKey.startsWith('<') && !serviceKey.startsWith('your-'),
    anonKey: Boolean(anonKey) && !anonKey.startsWith('<') && !anonKey.startsWith('your-'),
    authSecret:
      Boolean(authSecret) &&
      !authSecret.startsWith('<') &&
      !authSecret.startsWith('replace-with-') &&
      authSecret.length >= 32,
  };

  return {
    ok: errors.length === 0,
    environmentName,
    projectRef,
    supabaseHostname,
    publicUrlHostname,
    credentialsConfigured,
    credentialSeparationPassed: errors.length === 0 && credentialSeparationPassed,
    productionUrlsDiffer,
    databaseConnected: false,
    errors,
  };
}

function resolveCliEnv(argv: string[]): Record<string, string | undefined> {
  const idx = argv.indexOf('--env-file');
  if (idx >= 0 && argv[idx + 1]) {
    const filePath = path.resolve(process.cwd(), argv[idx + 1]);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Env file not found: ${argv[idx + 1]}`);
    }
    const parsed = parseEnvFileContent(fs.readFileSync(filePath, 'utf-8'));
    return parsed;
  }
  return process.env;
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('staging-preflight.ts');

if (isCli) {
  try {
    const targetEnv = resolveCliEnv(process.argv);
    const report = runStagingPreflight(targetEnv);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exit(1);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Preflight failed');
    process.exit(1);
  }
}
