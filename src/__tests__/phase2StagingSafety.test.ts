import fs from 'node:fs';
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
});
