import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createSeedDatabase } from '@/data/seedDatabase';
import {
  assertDisposablePostgresUrl,
  assertStagingMigrationEnv,
  KNOWN_PRODUCTION_PROJECT_REFS,
  redactSensitiveForLog,
  STAGING_MUTATION_CONFIRMATION_TOKEN,
  StagingEnvironmentSafetyError,
} from '../../docs/phase2-review-sql/scripts/staging-env-guard';
import {
  runCompleteBackfill,
  type BackfillStoreAdapter,
} from '../../docs/phase2-review-sql/scripts/backfill-phase2-relational';
import {
  runConsistentReverseExportWithAdapter,
  type RelationalSnapshotJson,
  type ReverseExportAdapter,
} from '../../docs/phase2-review-sql/scripts/export-relational-to-phoenix-state';
import {
  parseEnvFileContent,
  runStagingPreflight,
} from '../../docs/phase2-review-sql/scripts/staging-preflight';
import {
  createDefaultReadOnlyAdapter,
  runReadOnlyStagingCheck,
  validateReadOnlyPostgresTarget,
  type ReadOnlyConnectivityAdapter,
} from '../../docs/phase2-review-sql/scripts/staging-connectivity-check';

const VALID_STAGING_ENV: Record<string, string | undefined> = {
  PHOENIX_ENV: 'staging',
  PHOENIX_STAGING_PROJECT_REF: 'stgphoenixdemo01',
  SUPABASE_URL: 'https://stgphoenixdemo01.supabase.co',
  NEXT_PUBLIC_SUPABASE_URL: 'https://stgphoenixdemo01.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_staging_anon_key_123456',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_staging_service_role_key_9876543210',
  PHOENIX_CONFIRM_STAGING_MUTATION: STAGING_MUTATION_CONFIRMATION_TOKEN,
};

describe('Phase 2 Controlled Staging Environment Safety & Operational Guards', () => {
  it('rejects production project reference everywhere (URL, allowlist, and forbidden list)', () => {
    expect(KNOWN_PRODUCTION_PROJECT_REFS.has('fiqfszrqwyjngkolcdoy')).toBe(true);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co',
          NEXT_PUBLIC_SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co',
        },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(StagingEnvironmentSafetyError);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          PHOENIX_STAGING_PROJECT_REF: 'fiqfszrqwyjngkolcdoy',
          SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co',
        },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/forbidden\/production project ref/);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          PHOENIX_FORBIDDEN_PROJECT_REF: undefined,
          PHOENIX_FORBIDDEN_PROJECT_REFS: 'stgphoenixdemo01',
        },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/forbidden\/production project ref/);
  });

  it('rejects missing or incorrect environment identity and mismatched public/server URLs', () => {
    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, PHOENIX_ENV: 'production' },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/PHOENIX_ENV must equal 'staging'/);

    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, PHOENIX_ENV: undefined },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/PHOENIX_ENV must equal 'staging'/);

    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, PHOENIX_STAGING_PROJECT_REF: '<STAGING_PROJECT_REF>' },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/PHOENIX_STAGING_PROJECT_REF allowlist/);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          SUPABASE_URL: 'https://otherstaging99.supabase.co',
        },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/not in PHOENIX_STAGING_PROJECT_REF allowlist/);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          NEXT_PUBLIC_SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co',
        },
        { operation: 'backfill', requiresWriteConfirmation: false }
      )
    ).toThrowError(/does not match SUPABASE_URL/);
  });

  it('enforces missing variable checks, credential separation, and explicit write confirmation', () => {
    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, SUPABASE_URL: undefined },
        { operation: 'outbox', requiresWriteConfirmation: false }
      )
    ).toThrowError(/SUPABASE_URL must be explicitly set/);

    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, SUPABASE_SERVICE_ROLE_KEY: '' },
        { operation: 'outbox', requiresWriteConfirmation: false }
      )
    ).toThrowError(/SUPABASE_SERVICE_ROLE_KEY is required/);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          SUPABASE_SERVICE_ROLE_KEY: VALID_STAGING_ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        },
        { operation: 'outbox', requiresWriteConfirmation: false }
      )
    ).toThrowError(/must be distinct from NEXT_PUBLIC_SUPABASE_ANON_KEY/);

    expect(() =>
      assertStagingMigrationEnv(
        {
          ...VALID_STAGING_ENV,
          NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: 'leaked-key',
        },
        { operation: 'outbox', requiresWriteConfirmation: false }
      )
    ).toThrowError(/NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY must never be defined/);

    // Dry-run succeeds without --confirm-staging
    const readCheck = assertStagingMigrationEnv(
      { ...VALID_STAGING_ENV, PHOENIX_CONFIRM_STAGING_MUTATION: undefined },
      { operation: 'backfill (dry-run)', requiresWriteConfirmation: false }
    );
    expect(readCheck.projectRef).toBe('stgphoenixdemo01');

    // Write/apply fails without BOTH env token AND CLI --confirm-staging flag
    expect(() =>
      assertStagingMigrationEnv(
        { ...VALID_STAGING_ENV, PHOENIX_CONFIRM_STAGING_MUTATION: undefined },
        { operation: 'backfill (apply)', requiresWriteConfirmation: true, explicitConfirmFlag: true }
      )
    ).toThrowError(/PHOENIX_CONFIRM_STAGING_MUTATION/);

    expect(() =>
      assertStagingMigrationEnv(VALID_STAGING_ENV, {
        operation: 'backfill (apply)',
        requiresWriteConfirmation: true,
        explicitConfirmFlag: false,
      })
    ).toThrowError(/--confirm-staging/);

    const writeCheck = assertStagingMigrationEnv(VALID_STAGING_ENV, {
      operation: 'backfill (apply)',
      requiresWriteConfirmation: true,
      explicitConfirmFlag: true,
    });
    expect(writeCheck.requiresWriteConfirmation).toBe(true);
  });

  it('blocks remote/Supabase URLs in disposable PostgreSQL test runners', () => {
    expect(() =>
      assertDisposablePostgresUrl('postgresql://postgres:secret@db.fiqfszrqwyjngkolcdoy.supabase.co:5432/postgres')
    ).toThrowError(/not an isolated disposable/);

    expect(() =>
      assertDisposablePostgresUrl('postgresql://postgres:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres')
    ).toThrowError(/not an isolated disposable/);

    const validLocal = assertDisposablePostgresUrl('postgresql://postgres:phoenix_test_password@127.0.0.1:55432/phoenix_test');
    expect(validLocal.hostname).toBe('127.0.0.1');

    // Verify shell & PowerShell PG17 runners enforce identical block
    const sh = fs.readFileSync(
      path.join(process.cwd(), 'docs/phase2-review-sql/postgres-integration/run-pg17-tests.sh'),
      'utf-8'
    );
    const ps1 = fs.readFileSync(
      path.join(process.cwd(), 'docs/phase2-review-sql/postgres-integration/run-pg17-tests.ps1'),
      'utf-8'
    );
    expect(sh).toContain('fiqfszrqwyjngkolcdoy');
    expect(ps1).toContain('fiqfszrqwyjngkolcdoy');
  });

  it('guarantees backfill dry-run performs zero mutations and apply is idempotent across reruns', async () => {
    const seed = createSeedDatabase();
    const tables = new Map<string, Array<Record<string, unknown>>>();
    const runs = new Map<string, { run_key: string; source_revision: number; payload_sha256: string; last_completed_step: string; status: string }>();

    const upsertSpy = vi.fn(async (table: string, rows: Array<Record<string, unknown>>, onConflict: string) => {
      const existing = tables.get(table) ?? [];
      const keyCols = onConflict.split(',').map((k) => k.trim());
      const merged = [...existing];
      for (const row of rows) {
        const idx = merged.findIndex((m) => keyCols.every((c) => m[c] === row[c]));
        if (idx >= 0) merged[idx] = { ...merged[idx], ...row };
        else merged.push(row);
      }
      tables.set(table, merged);
      return rows;
    });
    const saveRunSpy = vi.fn(async (run) => {
      runs.set(run.run_key, run);
    });

    const adapter: BackfillStoreAdapter = {
      async readSourceState() {
        return { revision: 101, payload: seed, sqlAuditLogs: [] };
      },
      async getMigrationRun(runKey) {
        return runs.get(runKey) ?? null;
      },
      saveMigrationRun: saveRunSpy,
      upsertMany: upsertSpy,
      async selectAll(table) {
        return tables.get(table) ?? [];
      },
    };

    const dry = await runCompleteBackfill(adapter, { mode: 'dry-run' });
    expect(dry.mode).toBe('dry-run');
    expect(dry.completedSteps).toEqual([]);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(saveRunSpy).not.toHaveBeenCalled();
    expect(tables.size).toBe(0);

    const apply1 = await runCompleteBackfill(adapter, { mode: 'apply', runKey: 'staging-idemp-1' });
    expect(apply1.completedSteps.length).toBeGreaterThan(0);
    const credHashFirstRun = (tables.get('account_credentials') ?? []).map((c) => ({
      account_id: c.account_id,
      password_hash: c.password_hash,
    }));

    const apply2 = await runCompleteBackfill(adapter, { mode: 'apply', runKey: 'staging-idemp-1', resume: true });
    expect(apply2.resumedFromStep).toBe('completed');
    const credHashSecondRun = (tables.get('account_credentials') ?? []).map((c) => ({
      account_id: c.account_id,
      password_hash: c.password_hash,
    }));
    expect(credHashSecondRun).toEqual(credHashFirstRun);
  });

  it('rejects stale revision conflicts on reverse projection rollback without leaving partial commits', async () => {
    const emptySnapshot: RelationalSnapshotJson = {
      capturedAt: '2026-12-26T00:00:00.000Z',
      institutions: [],
      companies: [],
      accounts: [],
      students: [],
      teachers: [],
      teacher_assignments: [],
      parents: [],
      guardian_links: [],
      counsellors: [],
      counsellor_guidance_notes: [],
      projects: [],
      project_assignments: [],
      project_submissions: [],
      evaluations: [],
      certificates: [],
      skills: [],
      career_assessments: [],
      career_prep_profiles: [],
      career_pathways: [],
      higher_ed_specializations: [],
      mentors: [],
      mentorship_requests: [],
      student_timeline_events: [],
      jobs: [],
      applications: [],
      interviews: [],
      guidance_meetings: [],
      notifications: [],
      revoked_sessions: [],
      password_resets: [],
      guardian_invites: [],
      parent_teacher_messages: [],
      consent_records: [],
      audit_logs: [],
    };

    const liveRevision = 12;
    const adapter: ReverseExportAdapter = {
      async fetchConsistentSnapshot() {
        return emptySnapshot;
      },
      async commitReverseProjectionAtomic(params) {
        if (params.expectedRevision !== liveRevision) {
          throw new Error(`40001 Reverse projection revision conflict: expected ${params.expectedRevision}, live ${liveRevision}`);
        }
        return { revision: params.targetRevision };
      },
    };

    await expect(
      runConsistentReverseExportWithAdapter(adapter, {
        expectedRevision: 10,
        commit: true,
        actorAccountId: '44444444-4444-4444-8444-444444444499',
        reason: 'Staging rollback conflict check',
      })
    ).rejects.toThrowError(/40001 Reverse projection revision conflict/);
  });

  it('redacts credentials, emails, DOBs, hashes, tokens, and counselling notes from logs', () => {
    const raw = {
      mode: 'dry-run',
      sourceRevision: 101,
      service_role_key: 'sb_secret_real_secret_value_12345',
      email: 'student@school.edu',
      passwordHash: 'salt:deadbeef',
      date_of_birth: '2004-05-10',
      phone: '+91-9811100001',
      privateCounsellorNotes: 'Confidential discussion',
      nested: {
        tokenHash: 'abc123',
        connStr: 'postgresql://postgres:pw@db.example.supabase.co:5432/postgres',
      },
    };

    const cleaned = redactSensitiveForLog(raw) as Record<string, unknown>;
    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain('sb_secret_real_secret_value_12345');
    expect(serialized).not.toContain('student@school.edu');
    expect(serialized).not.toContain('salt:deadbeef');
    expect(serialized).not.toContain('2004-05-10');
    expect(serialized).not.toContain('+91-9811100001');
    expect(serialized).not.toContain('Confidential discussion');
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('postgresql://');
    expect(cleaned.sourceRevision).toBe(101);
  });

  it('preflight validates all 13 staging/production separation rules, never leaks credentials, and executes zero DB/network calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const synthEnv: Record<string, string | undefined> = {
      PHOENIX_ENV: 'staging',
      PHOENIX_STAGING_PROJECT_REF: 'stgphoenixsynth02',
      SUPABASE_URL: 'https://stgphoenixsynth02.supabase.co',
      NEXT_PUBLIC_SUPABASE_URL: 'https://stgphoenixsynth02.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synth_anon_key_value_not_real_1234567890',
      SUPABASE_SERVICE_ROLE_KEY: 'synth_service_role_value_not_real_0987654321',
      PHOENIX_AUTH_SECRET: 'synth_auth_secret_32_plus_chars_1234567890',
    };

    // Pass check & confirm secrets never appear in preflight JSON output AND zero fetch calls made
    const passReport = runStagingPreflight(synthEnv);
    expect(passReport.ok).toBe(true);
    expect(passReport.databaseConnected).toBe(false);
    expect(passReport.credentialSeparationPassed).toBe(true);
    expect(passReport.productionUrlsDiffer).toBe(true);
    expect(passReport.projectRef).toBe('stgphoenixsynth02');
    expect(passReport.supabaseHostname).toBe('stgphoenixsynth02.supabase.co');
    expect(passReport.credentialsConfigured).toEqual({
      serviceRoleKey: true,
      anonKey: true,
      authSecret: true,
    });
    const passSerialized = JSON.stringify(passReport);
    expect(passSerialized).not.toContain('synth_service_role_value_not_real_0987654321');
    expect(passSerialized).not.toContain('synth_anon_key_value_not_real_1234567890');
    expect(passSerialized).not.toContain('synth_auth_secret_32_plus_chars_1234567890');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Verify all rejection cases never leak secrets in error strings
    const failureCases: Array<[string, Record<string, string | undefined>]> = [
      ['1. Production project ref in allowlist', { ...synthEnv, PHOENIX_STAGING_PROJECT_REF: 'fiqfszrqwyjngkolcdoy', SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co' }],
      ['2. Missing staging project ref', { ...synthEnv, PHOENIX_STAGING_PROJECT_REF: '' }],
      ['3. Missing env variable (SUPABASE_URL)', { ...synthEnv, SUPABASE_URL: undefined }],
      ['4. Incorrect environment (production)', { ...synthEnv, PHOENIX_ENV: 'production' }],
      ['5. Production URL rejected', { ...synthEnv, SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co' }],
      ['6. URL/reference mismatch', { ...synthEnv, NEXT_PUBLIC_SUPABASE_URL: 'https://otherref999.supabase.co' }],
      ['7. Missing service role key', { ...synthEnv, SUPABASE_SERVICE_ROLE_KEY: '' }],
      ['8. Service role equals anon key', { ...synthEnv, SUPABASE_SERVICE_ROLE_KEY: synthEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY }],
      ['9. Public service role key set', { ...synthEnv, NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: 'synth_secret_exposed' }],
      ['10. Placeholder staging reference', { ...synthEnv, PHOENIX_STAGING_PROJECT_REF: '<your-staging-project-ref>' }],
    ];

    for (const [, badEnv] of failureCases) {
      const failReport = runStagingPreflight(badEnv);
      expect(failReport.ok).toBe(false);
      expect(failReport.databaseConnected).toBe(false);
      const outStr = JSON.stringify(failReport);
      expect(outStr).not.toContain('synth_service_role_value_not_real_0987654321');
      expect(outStr).not.toContain('synth_anon_key_value_not_real_1234567890');
      expect(outStr).not.toContain('synth_secret_exposed');
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Parse `.env.staging.example` placeholders and verify preflight refuses placeholder template cleanly
    const exampleEnv = parseEnvFileContent(
      fs.readFileSync(path.join(process.cwd(), '.env.staging.example'), 'utf-8')
    );
    const exampleReport = runStagingPreflight(exampleEnv);
    expect(exampleReport.ok).toBe(false);

    // 12 & 13: Read-only connectivity refuses unapproved/production projects BEFORE touching adapter
    const querySpy = vi.fn(async () => ({
      serverVersion: 'PostgreSQL 17.12',
      currentDatabase: 'postgres',
    }));
    const pingSpy = vi.fn(async () => ({
      reachable: true,
      status: 200,
      serviceName: 'GoTrue',
      version: 'v2.200.0',
    }));
    const mockAdapter: ReadOnlyConnectivityAdapter = {
      queryPostgresVersionAndDb: querySpy,
      probeAuthHealth: pingSpy,
    };

    const blockedCheck = await runReadOnlyStagingCheck(
      {
        ...synthEnv,
        PHOENIX_STAGING_PROJECT_REF: 'fiqfszrqwyjngkolcdoy',
        SUPABASE_URL: 'https://fiqfszrqwyjngkolcdoy.supabase.co',
        STAGING_READONLY_DATABASE_URL: 'postgresql://readonly:pw@db.fiqfszrqwyjngkolcdoy.supabase.co:5432/postgres',
      },
      mockAdapter
    );
    expect(blockedCheck.ok).toBe(false);
    expect(blockedCheck.mode).toBe('blocked');
    expect(querySpy).not.toHaveBeenCalled();
    expect(pingSpy).not.toHaveBeenCalled();

    // Read-only Postgres host mismatch refused cleanly
    expect(() =>
      validateReadOnlyPostgresTarget(
        'postgresql://ro:pw@db.fiqfszrqwyjngkolcdoy.supabase.co:5432/postgres',
        'stgphoenixsynth02'
      )
    ).toThrowError(/blocked production reference/);

    // Read-only PostgreSQL query executes cleanly on allowlisted staging ref
    const pgCheck = await runReadOnlyStagingCheck(
      {
        ...synthEnv,
        STAGING_READONLY_DATABASE_URL: 'postgresql://ro_user:pw@db.stgphoenixsynth02.supabase.co:5432/postgres',
      },
      mockAdapter
    );
    expect(pgCheck.ok).toBe(true);
    expect(pgCheck.mode).toBe('postgres-readonly');
    expect(pgCheck.serverVersion).toBe('PostgreSQL 17.12');
    expect(pgCheck.currentDatabase).toBe('postgres');
    expect(querySpy).toHaveBeenCalledTimes(1);

    // Without STAGING_READONLY_DATABASE_URL, falls back strictly to /auth/v1/health ping using publishable key + explicit limitation note
    const authPingCheck = await runReadOnlyStagingCheck(synthEnv, mockAdapter);
    expect(authPingCheck.ok).toBe(true);
    expect(authPingCheck.mode).toBe('auth-health-ping');
    expect(authPingCheck.authService).toEqual({
      name: 'GoTrue',
      version: 'v2.200.0',
      httpStatus: 200,
    });
    expect(authPingCheck.limitation).toContain('STAGING_READONLY_DATABASE_URL');
    expect(pingSpy).toHaveBeenCalledTimes(1);

    // Rejected invalid publishable key on /auth/v1/health fails cleanly with ok: false
    const invalidKeyAdapter: ReadOnlyConnectivityAdapter = {
      queryPostgresVersionAndDb: querySpy,
      probeAuthHealth: async () => ({
        reachable: false,
        status: 401,
        errorMessage: 'Invalid API key',
      }),
    };
    const invalidKeyResult = await runReadOnlyStagingCheck(synthEnv, invalidKeyAdapter);
    expect(invalidKeyResult.ok).toBe(false);
    expect(invalidKeyResult.mode).toBe('auth-health-ping');
    expect(invalidKeyResult.errors).toContain('Invalid API key');

    // Network failure / DNS error on adapter fails cleanly without throwing secrets
    const networkFailAdapter: ReadOnlyConnectivityAdapter = {
      queryPostgresVersionAndDb: querySpy,
      probeAuthHealth: async () => ({
        reachable: false,
        status: 0,
        errorMessage: 'getaddrinfo ENOTFOUND stgphoenixsynth02.supabase.co',
      }),
    };
    const networkFailResult = await runReadOnlyStagingCheck(synthEnv, networkFailAdapter);
    expect(networkFailResult.ok).toBe(false);
    expect(networkFailResult.mode).toBe('auth-health-ping');
    expect(networkFailResult.errors[0]).toContain('ENOTFOUND');

    vi.unstubAllGlobals();
  });

  it('createDefaultReadOnlyAdapter().probeAuthHealth handles 200 GoTrue, HTTP 401/500 errors, and network/timeout failures safely', async () => {
    const adapter = createDefaultReadOnlyAdapter();
    const synthUrl = 'https://stgphoenixsynth02.supabase.co';
    const synthAnon = 'sb_publishable_synth_anon_key_12345678901234';

    const mockHttpGet = (
      behavior:
        | { kind: 'response'; statusCode: number; body: string }
        | { kind: 'error'; message: string }
        | { kind: 'timeout' }
    ) =>
      vi.spyOn(https, 'get').mockImplementation(((
        url: string | URL,
        options: https.RequestOptions,
        cb?: (res: EventEmitter & { statusCode?: number }) => void
      ) => {
        expect(String(url)).toBe(`${synthUrl}/auth/v1/health`);
        expect((options.headers as Record<string, string>)?.apikey).toBe(synthAnon);

        const req = new EventEmitter() as EventEmitter & {
          destroy: (err?: Error) => void;
        };
        req.destroy = (err?: Error) => {
          queueMicrotask(() => {
            if (err) req.emit('error', err);
          });
        };

        queueMicrotask(() => {
          if (behavior.kind === 'error') {
            req.emit('error', new Error(behavior.message));
            return;
          }
          if (behavior.kind === 'timeout') {
            req.emit('timeout');
            return;
          }
          const res = new EventEmitter() as EventEmitter & { statusCode?: number };
          res.statusCode = behavior.statusCode;
          cb?.(res);
          res.emit('data', behavior.body);
          res.emit('end');
        });

        return req as unknown as ReturnType<typeof https.get>;
      }) as unknown as typeof https.get);

    // 1. Successful HTTP 200 GoTrue health JSON
    const spy200 = mockHttpGet({
      kind: 'response',
      statusCode: 200,
      body: JSON.stringify({
        version: 'v2.200.0',
        name: 'GoTrue',
        description: 'GoTrue API',
      }),
    });
    const okRes = await adapter.probeAuthHealth!(synthUrl, synthAnon);
    expect(okRes).toEqual({
      reachable: true,
      status: 200,
      serviceName: 'GoTrue',
      version: 'v2.200.0',
    });
    spy200.mockRestore();

    // 2. HTTP error (401 Invalid API key & 503 non-JSON)
    const spy401 = mockHttpGet({
      kind: 'response',
      statusCode: 401,
      body: JSON.stringify({ message: 'Invalid API key' }),
    });
    const err401 = await adapter.probeAuthHealth!(synthUrl, synthAnon);
    expect(err401).toEqual({
      reachable: false,
      status: 401,
      errorMessage: 'Invalid API key',
    });
    spy401.mockRestore();

    const spy503 = mockHttpGet({
      kind: 'response',
      statusCode: 503,
      body: 'Service Unavailable',
    });
    const err503 = await adapter.probeAuthHealth!(synthUrl, synthAnon);
    expect(err503.reachable).toBe(false);
    expect(err503.status).toBe(503);
    expect(err503.errorMessage).toContain('HTTP 503');
    spy503.mockRestore();

    // 3. Network error & socket timeout retry handling
    const spyNetErr = mockHttpGet({
      kind: 'error',
      message: 'getaddrinfo ENOTFOUND stgphoenixsynth02.supabase.co',
    });
    const netErr = await adapter.probeAuthHealth!(synthUrl, synthAnon);
    expect(netErr).toEqual({
      reachable: false,
      status: 0,
      errorMessage: 'getaddrinfo ENOTFOUND stgphoenixsynth02.supabase.co',
    });
    expect(spyNetErr).toHaveBeenCalledTimes(2);
    spyNetErr.mockRestore();

    const spyTimeout = mockHttpGet({ kind: 'timeout' });
    const timeoutErr = await adapter.probeAuthHealth!(synthUrl, synthAnon);
    expect(timeoutErr).toEqual({
      reachable: false,
      status: 0,
      errorMessage: 'CONNECT_TIMEOUT',
    });
    expect(spyTimeout).toHaveBeenCalledTimes(2);
    spyTimeout.mockRestore();
  });
});
