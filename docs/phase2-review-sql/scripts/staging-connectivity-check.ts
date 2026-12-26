/**
 * =============================================================================
 * REVIEW-ONLY READ-ONLY CHECK: Isolated Staging Connectivity Verification
 * File: docs/phase2-review-sql/scripts/staging-connectivity-check.ts
 *
 * CRITICAL SAFETY BOUNDARIES:
 *   1. Executes ONLY AFTER `runStagingPreflight(env)` confirms `PHOENIX_ENV=staging`,
 *      an allowlisted staging project ref, and zero overlap with production
 *      (`fiqfszrqwyjngkolcdoy`).
 *   2. Queries ONLY PostgreSQL version (`version()`) and database identity
 *      (`current_database()`) inside `BEGIN READ ONLY; ... COMMIT;` when a
 *      dedicated read-only staging Postgres URI is supplied (`STAGING_READONLY_DATABASE_URL`).
 *   3. NEVER executes DDL, DML, migrations, RPCs, or mutations.
 *   4. NEVER uses `SUPABASE_SERVICE_ROLE_KEY` for ordinary connectivity verification.
 *   5. NEVER logs credentials, connection strings, tokens, or user records.
 * =============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { KNOWN_PRODUCTION_PROJECT_REFS } from './staging-env-guard';
import { parseEnvFileContent, runStagingPreflight } from './staging-preflight';

export interface StagingConnectivityReport {
  ok: boolean;
  mode: 'postgres-readonly' | 'rest-anon-ping' | 'blocked';
  projectRef: string | null;
  serverVersion?: string;
  currentDatabase?: string;
  limitation?: string;
  errors: string[];
}

export interface ReadOnlyConnectivityAdapter {
  queryPostgresVersionAndDb(readonlyPgUrl: string): Promise<{
    serverVersion: string;
    currentDatabase: string;
  }>;
  probeAnonRestRoot?(
    supabaseUrl: string,
    anonKey: string
  ): Promise<{ reachable: boolean; status: number }>;
}

export function validateReadOnlyPostgresTarget(
  rawPgUrl: string,
  expectedStagingRef: string
): void {
  let parsed: URL;
  try {
    parsed = new URL(rawPgUrl.trim());
  } catch {
    throw new Error('Invalid STAGING_READONLY_DATABASE_URL URI.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('STAGING_READONLY_DATABASE_URL must use postgresql:// or postgres://.');
  }
  const host = parsed.hostname.toLowerCase();
  const user = decodeURIComponent(parsed.username || '').toLowerCase();
  for (const prodRef of KNOWN_PRODUCTION_PROJECT_REFS) {
    if (host.includes(prodRef) || user.includes(prodRef)) {
      throw new Error(
        `Refused: STAGING_READONLY_DATABASE_URL targets blocked production reference '${prodRef}'.`
      );
    }
  }
  const matchesStagingHost =
    host === `db.${expectedStagingRef}.supabase.co` ||
    (host.includes('supabase.com') && user.endsWith(`.${expectedStagingRef}`));
  if (!matchesStagingHost) {
    throw new Error(
      `Refused: STAGING_READONLY_DATABASE_URL does not target allowlisted staging project '${expectedStagingRef}'.`
    );
  }
}

export function createDefaultReadOnlyAdapter(): ReadOnlyConnectivityAdapter {
  return {
    async queryPostgresVersionAndDb(readonlyPgUrl: string) {
      const check = spawnSync('psql', ['--version'], { encoding: 'utf-8' });
      if (check.error || check.status !== 0) {
        throw new Error(
          'PSQL_UNAVAILABLE: Local psql binary is not installed to execute READ ONLY PostgreSQL query.'
        );
      }
      const run = spawnSync(
        'psql',
        [
          readonlyPgUrl,
          '-X',
          '-v',
          'ON_ERROR_STOP=1',
          '-At',
          '-q',
          '-c',
          'BEGIN TRANSACTION READ ONLY;',
          '-c',
          "SELECT version() || '|' || current_database();",
          '-c',
          'COMMIT;',
        ],
        { encoding: 'utf-8', timeout: 15000 }
      );
      if (run.error || run.status !== 0) {
        throw new Error('PostgreSQL read-only query failed cleanly (details redacted).');
      }
      const lastLine = (run.stdout ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();
      if (!lastLine || !lastLine.includes('|')) {
        throw new Error('Unexpected response format from PostgreSQL READ ONLY check.');
      }
      const [serverVersion, currentDatabase] = lastLine.split('|');
      return { serverVersion, currentDatabase };
    },
    async probeAnonRestRoot(supabaseUrl: string, anonKey: string) {
      const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/`, {
        method: 'GET',
        headers: {
          apikey: anonKey,
          Accept: 'application/openapi+json',
        },
      });
      return { reachable: res.ok, status: res.status };
    },
  };
}

export async function runReadOnlyStagingCheck(
  env: Record<string, string | undefined>,
  adapter: ReadOnlyConnectivityAdapter = createDefaultReadOnlyAdapter()
): Promise<StagingConnectivityReport> {
  const preflight = runStagingPreflight(env);
  if (!preflight.ok || !preflight.projectRef) {
    return {
      ok: false,
      mode: 'blocked',
      projectRef: preflight.projectRef,
      errors: preflight.errors,
    };
  }

  const projectRef = preflight.projectRef;
  const readonlyPgUrl = env.STAGING_READONLY_DATABASE_URL?.trim();

  if (readonlyPgUrl) {
    try {
      validateReadOnlyPostgresTarget(readonlyPgUrl, projectRef);
      const res = await adapter.queryPostgresVersionAndDb(readonlyPgUrl);
      return {
        ok: true,
        mode: 'postgres-readonly',
        projectRef,
        serverVersion: res.serverVersion,
        currentDatabase: res.currentDatabase,
        errors: [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Read-only PostgreSQL check failed.';
      if (!msg.startsWith('PSQL_UNAVAILABLE:')) {
        return {
          ok: false,
          mode: 'blocked',
          projectRef,
          errors: [msg],
        };
      }
      // If psql binary is unavailable locally, document limitation cleanly without substituting writes
      return {
        ok: false,
        mode: 'blocked',
        projectRef,
        limitation: msg,
        errors: [msg],
      };
    }
  }

  // Without a dedicated Postgres READ ONLY URL, fall back strictly to zero-table REST OpenAPI ping with anon key (NEVER service_role).
  if (adapter.probeAnonRestRoot) {
    const supabaseUrl = env.SUPABASE_URL!.trim();
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim();
    const ping = await adapter.probeAnonRestRoot(supabaseUrl, anonKey);
    if (!ping.reachable) {
      return {
        ok: false,
        mode: 'rest-anon-ping',
        projectRef,
        limitation:
          'STAGING_READONLY_DATABASE_URL not configured; REST OpenAPI ping returned non-2xx status.',
        errors: [`Anon REST ping returned HTTP ${ping.status}`],
      };
    }
    return {
      ok: true,
      mode: 'rest-anon-ping',
      projectRef,
      limitation:
        'Verified REST endpoint reachability using public anon key without touching user tables or service_role. Provide STAGING_READONLY_DATABASE_URL with psql installed to query SQL version() and current_database().',
      errors: [],
    };
  }

  return {
    ok: false,
    mode: 'blocked',
    projectRef,
    limitation:
      'Environment cannot execute genuine read-only PostgreSQL check without STAGING_READONLY_DATABASE_URL and psql.',
    errors: ['No read-only database transport available.'],
  };
}

function resolveCliEnv(argv: string[]): Record<string, string | undefined> {
  const idx = argv.indexOf('--env-file');
  if (idx >= 0 && argv[idx + 1]) {
    const filePath = path.resolve(process.cwd(), argv[idx + 1]);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Env file not found: ${argv[idx + 1]}`);
    }
    return parseEnvFileContent(fs.readFileSync(filePath, 'utf-8'));
  }
  return process.env;
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('staging-connectivity-check.ts');

if (isCli) {
  (async () => {
    const env = resolveCliEnv(process.argv);
    const report = await runReadOnlyStagingCheck(env);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exit(1);
    }
  })().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Connectivity check failed');
    process.exit(1);
  });
}
