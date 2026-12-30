import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatSha256File,
  parsePostgresMajorVersion,
  Pg17BackupError,
  resolveBackupSourceConfig,
  resolvePg17Tools,
  resolveScratchRestoreConfig,
  runPg17Backup,
  runPg17RestoreVerify,
  sanitizeSecretString,
  SCRATCH_RESTORE_CONFIRMATION_TOKEN,
  validateSchemas,
  type PgProcessAdapter,
} from '../../docs/phase2-review-sql/scripts/pg17-backup-lib';
import { parseBackupCliArgs } from '../../docs/phase2-review-sql/scripts/pg17-backup';
import { parseRestoreVerifyCliArgs } from '../../docs/phase2-review-sql/scripts/pg17-restore-verify';

const BASE_STAGING_ENV: Record<string, string | undefined> = {
  PHOENIX_ENV: 'staging',
  PHOENIX_STAGING_PROJECT_REF: 'stgphoenixdemo01',
  SUPABASE_URL: 'https://stgphoenixdemo01.supabase.co',
  NEXT_PUBLIC_SUPABASE_URL: 'https://stgphoenixdemo01.supabase.co',
  STAGING_BACKUP_DATABASE_URL:
    'postgresql://postgres:SynthStagePw_9988!@db.stgphoenixdemo01.supabase.co:5432/postgres?sslmode=require',
  PHOENIX_PG_SCRATCH_URL:
    'postgresql://postgres:SynthScratchPw_1122!@127.0.0.1:55432/phoenix_restore_scratch',
  PHOENIX_CONFIRM_SCRATCH_RESTORE: SCRATCH_RESTORE_CONFIRMATION_TOKEN,
};

const SYNTH_TABLES = [
  'public.phoenix_state',
  'public.audit_logs',
  'public.revoked_sessions',
  'public.students',
];

const SYNTH_PHOENIX_STATE_SHA = crypto
  .createHash('sha256')
  .update('{"synthetic":"seed"}')
  .digest('hex');

interface RecordedCall {
  executable: string;
  args: string[];
  envOverrides?: Record<string, string | undefined>;
  stdinInput?: string;
}

function createSyntheticPg17Adapter(overrides?: {
  dumpVersion?: string;
  restoreVersion?: string;
  psqlVersion?: string;
  serverVersion?: string;
  tocStdout?: string;
  tocExit?: number;
  dumpExit?: number;
  dumpEmptyFile?: boolean;
  dumpStderr?: string;
  restoreExit?: number;
  restoredTables?: string[];
  restoredCounts?: Record<string, number>;
  invalidIndexCount?: number;
  unvalidatedConstraintCount?: number;
  restoredPhoenixStateRev?: number;
  restoredPhoenixStateSha?: string;
  pathExists?: (p: string) => boolean;
  missingBin?: 'pg_dump' | 'pg_restore' | 'psql';
}): { adapter: PgProcessAdapter; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let inScratchVerifyPhase = false;

  const adapter: PgProcessAdapter = {
    pathExists: overrides?.pathExists ?? (() => false),
    execTool(executable, args, options) {
      calls.push({
        executable,
        args: [...args],
        envOverrides: options?.envOverrides,
        stdinInput: options?.stdinInput,
      });

      const base = path.basename(executable).toLowerCase();
      if (
        (overrides?.missingBin === 'pg_dump' && base.startsWith('pg_dump')) ||
        (overrides?.missingBin === 'pg_restore' && base.startsWith('pg_restore')) ||
        (overrides?.missingBin === 'psql' && base.startsWith('psql'))
      ) {
        return { status: null, stdout: '', stderr: 'spawn ENOENT', errorCode: 'ENOENT' };
      }

      if (args.includes('--version')) {
        if (base.startsWith('pg_dump')) {
          return {
            status: 0,
            stdout: overrides?.dumpVersion ?? 'pg_dump (PostgreSQL) 17.12\n',
            stderr: '',
          };
        }
        if (base.startsWith('pg_restore')) {
          return {
            status: 0,
            stdout: overrides?.restoreVersion ?? 'pg_restore (PostgreSQL) 17.12\n',
            stderr: '',
          };
        }
        return {
          status: 0,
          stdout: overrides?.psqlVersion ?? 'psql (PostgreSQL) 17.12\n',
          stderr: '',
        };
      }

      if (base.startsWith('pg_dump')) {
        const fileIdx = args.indexOf('--file');
        const outPath = fileIdx >= 0 ? args[fileIdx + 1] : '';
        if (overrides?.dumpExit && overrides.dumpExit !== 0) {
          return {
            status: overrides.dumpExit,
            stdout: '',
            stderr:
              overrides.dumpStderr ??
              'pg_dump: connection to server failed: SynthStagePw_9988!',
          };
        }
        if (outPath) {
          fs.writeFileSync(
            outPath,
            overrides?.dumpEmptyFile ? Buffer.alloc(0) : Buffer.from('PGDMP-SYNTH-ARCHIVE-V17')
          );
        }
        return { status: 0, stdout: '', stderr: '' };
      }

      if (base.startsWith('pg_restore')) {
        if (args.includes('--list')) {
          if (overrides?.tocExit && overrides.tocExit !== 0) {
            return { status: overrides.tocExit, stdout: '', stderr: 'pg_restore: invalid archive header' };
          }
          return {
            status: 0,
            stdout:
              overrides?.tocStdout ??
              ';\n; Archive created at 2026-12-30\n123; 1259 16385 TABLE public phoenix_state postgres\n124; 1259 16391 TABLE public audit_logs postgres\n',
            stderr: '',
          };
        }

        if (overrides?.restoreExit && overrides.restoreExit !== 0) {
          return { status: overrides.restoreExit, stdout: '', stderr: 'pg_restore: error restoring table' };
        }
        inScratchVerifyPhase = true;
        return { status: 0, stdout: '', stderr: '' };
      }

      if (base.startsWith('psql')) {
        const sql = options?.stdinInput ?? '';
        if (sql.includes('SELECT version();') && !sql.includes('__META_VERSION__')) {
          return {
            status: 0,
            stdout: `${overrides?.serverVersion ?? 'PostgreSQL 17.12 on x86_64-pc-linux-musl'}\n`,
            stderr: '',
          };
        }
        if (sql.includes('__META_VERSION__|')) {
          const serverVer = overrides?.serverVersion ?? 'PostgreSQL 17.12 on x86_64';
          const tblLines = SYNTH_TABLES.map((t) => `__TABLE__|${t}`).join('\n');
          return {
            status: 0,
            stdout: `__META_VERSION__|${serverVer}|postgres\n${tblLines}\n`,
            stderr: '',
          };
        }
        if (sql.includes('__RESTORED_TABLE__|')) {
          const tables = overrides?.restoredTables ?? SYNTH_TABLES;
          const tblLines = tables.map((t) => `__RESTORED_TABLE__|${t}`).join('\n');
          const invIdx = overrides?.invalidIndexCount ?? 0;
          const unvalCons = overrides?.unvalidatedConstraintCount ?? 0;
          return {
            status: 0,
            stdout: `${tblLines}\n__INVALID_INDEXES__|${invIdx}\n__UNVALIDATED_CONSTRAINTS__|${unvalCons}\n`,
            stderr: '',
          };
        }
        if (sql.includes('__COUNT__|')) {
          const defaultCounts: Record<string, number> = {
            'public.phoenix_state': 1,
            'public.audit_logs': 4,
            'public.revoked_sessions': 0,
            'public.students': 12,
          };
          const countMap = inScratchVerifyPhase
            ? { ...defaultCounts, ...(overrides?.restoredCounts ?? {}) }
            : defaultCounts;
          const lines: string[] = [];
          for (const t of SYNTH_TABLES) {
            if (sql.includes(t)) {
              lines.push(`__COUNT__|${t}|${countMap[t] ?? 0}`);
            }
          }
          if (sql.includes('__PHOENIX_STATE__|')) {
            const rev = inScratchVerifyPhase ? (overrides?.restoredPhoenixStateRev ?? 1) : 1;
            const sha = inScratchVerifyPhase
              ? (overrides?.restoredPhoenixStateSha ?? SYNTH_PHOENIX_STATE_SHA)
              : SYNTH_PHOENIX_STATE_SHA;
            lines.push(`__PHOENIX_STATE__|${rev}|${sha}`);
          }
          return { status: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
        }
        return { status: 0, stdout: 'OK\n', stderr: '' };
      }

      return { status: 1, stdout: '', stderr: `Unexpected tool: ${executable}` };
    },
  };

  return { adapter, calls };
}

describe('PostgreSQL 17 Backup & Safe Scratch Restore Verification Tooling', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-pg17-backup-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('validates PostgreSQL 17.x client & server versions, auto-resolves side-by-side PG17, and rejects missing/wrong binaries', () => {
    expect(parsePostgresMajorVersion('pg_dump (PostgreSQL) 17.12', 'pg_dump').major).toBe(17);
    expect(() => parsePostgresMajorVersion('pg_dump (PostgreSQL) 19.0', 'pg_dump')).toThrowError(
      /major version 19 detected, but PostgreSQL 17\.x is required/
    );
    expect(() => parsePostgresMajorVersion('psql (PostgreSQL) 16.8', 'psql')).toThrowError(
      /major version 16 detected/
    );

    const { adapter: pg19Adapter } = createSyntheticPg17Adapter({
      dumpVersion: 'pg_dump (PostgreSQL) 19.0\n',
      restoreVersion: 'pg_restore (PostgreSQL) 19.0\n',
      psqlVersion: 'psql (PostgreSQL) 19.0\n',
    });
    expect(() => resolvePg17Tools(pg19Adapter)).toThrowError(/PostgreSQL 17\.x is required/);

    const { adapter: mixedAdapter } = createSyntheticPg17Adapter({
      dumpVersion: 'pg_dump (PostgreSQL) 17.12\n',
      restoreVersion: 'pg_restore (PostgreSQL) 19.0\n',
    });
    expect(() => resolvePg17Tools(mixedAdapter)).toThrowError(/Incompatible pg_restore version/);

    const { adapter: missingDumpAdapter } = createSyntheticPg17Adapter({
      missingBin: 'pg_dump',
    });
    expect(() => resolvePg17Tools(missingDumpAdapter)).toThrowError(/Missing PostgreSQL 17 binary 'pg_dump'/);

    const { adapter: missingRestoreAdapter } = createSyntheticPg17Adapter({
      missingBin: 'pg_restore',
    });
    expect(() => resolvePg17Tools(missingRestoreAdapter)).toThrowError(/Missing PostgreSQL 17 binary 'pg_restore'/);

    const { adapter: missingPsqlAdapter } = createSyntheticPg17Adapter({
      missingBin: 'psql',
    });
    expect(() => resolvePg17Tools(missingPsqlAdapter)).toThrowError(/Missing PostgreSQL 17 binary 'psql'/);

    // Side-by-side PG17 fallback when PATH binary is PG 19 but C:\Program Files\PostgreSQL\17\bin or /usr/lib/postgresql/17/bin exists
    const callsSeen: string[] = [];
    const sideBySideAdapter: PgProcessAdapter = {
      pathExists: (p) => p.includes('17'),
      execTool(executable) {
        callsSeen.push(executable);
        if (!executable.includes('17')) {
          return { status: 0, stdout: 'pg_dump (PostgreSQL) 19.0\n', stderr: '' };
        }
        const tool = path.basename(executable).replace(/\.exe$/i, '');
        return { status: 0, stdout: `${tool} (PostgreSQL) 17.12\n`, stderr: '' };
      },
    };
    const resolvedSide = resolvePg17Tools(sideBySideAdapter);
    expect(resolvedSide.versions.majorVersion).toBe(17);
    expect(callsSeen.some((c) => c.includes('17'))).toBe(true);
  });

  it('rejects missing config, unestablished target identity, invalid protocols/schemas, and any production reference', () => {
    expect(() => resolveBackupSourceConfig({})).toThrowError(/PHOENIX_ENV must equal 'staging'/);

    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL: undefined,
        PG_STAGING_URL: undefined,
      })
    ).toThrowError(/database identity cannot be established/);

    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL: 'http://db.stgphoenixdemo01.supabase.co:5432/postgres',
      })
    ).toThrowError(/postgres:\/\/ or postgresql:\/\//);

    // Fails closed when host does not match allowlisted staging project ref
    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL:
          'postgresql://postgres:pw@db.otherprojectxyz.supabase.co:5432/postgres?sslmode=require',
      })
    ).toThrowError(/does not match verified staging project ref/);

    // Fails closed when pooler user does not belong to allowlisted staging ref
    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL:
          'postgresql://backup_user.wrongref:pw@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
      })
    ).toThrowError(/does not match verified staging project ref/);

    // Allows pooler when username ends with .<stagingRef> and SSL is required
    const poolerOk = resolveBackupSourceConfig({
      ...BASE_STAGING_ENV,
      STAGING_BACKUP_DATABASE_URL:
        'postgresql://phoenix_backup.stgphoenixdemo01:pw@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
    });
    expect(poolerOk.projectIdentifier).toBe('stgphoenixdemo01');

    // Blocks insecure TLS mode on remote staging
    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL:
          'postgresql://postgres:pw@db.stgphoenixdemo01.supabase.co:5432/postgres?sslmode=disable',
      })
    ).toThrowError(/must enforce SSL/);

    // Production reference blocked across all inputs
    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        PHOENIX_STAGING_PROJECT_REF: 'fiqfszrqwyjngkolcdoy',
      })
    ).toThrowError(/fiqfszrqwyjngkolcdoy/);

    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL:
          'postgresql://postgres:pw@db.fiqfszrqwyjngkolcdoy.supabase.co:5432/postgres?sslmode=require',
      })
    ).toThrowError(/blocked\/production project 'fiqfszrqwyjngkolcdoy'/);

    expect(() =>
      resolveBackupSourceConfig({
        ...BASE_STAGING_ENV,
        STAGING_BACKUP_DATABASE_URL:
          'postgresql://postgres.fiqfszrqwyjngkolcdoy:pw@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
      })
    ).toThrowError(/blocked\/production project 'fiqfszrqwyjngkolcdoy'/);

    expect(() =>
      resolveBackupSourceConfig(
        {
          ...BASE_STAGING_ENV,
          PHOENIX_PG_TEST_URL: 'postgresql://postgres:pw@127.0.0.1:55432/phoenix_test',
        },
        { targetMode: 'disposable-test', allowDisposable: false }
      )
    ).toThrowError(/requires explicit --allow-disposable/);

    expect(() =>
      resolveBackupSourceConfig(
        {
          ...BASE_STAGING_ENV,
          PHOENIX_PG_TEST_URL:
            'postgresql://postgres:pw@db.stgphoenixdemo01.supabase.co:5432/postgres',
        },
        { targetMode: 'disposable-test', allowDisposable: true }
      )
    ).toThrowError(/not an isolated disposable/);

    // Schema allowlist protection
    expect(() => validateSchemas(['auth'])).toThrowError(/managed internally/);
    expect(() => validateSchemas(['public; DROP TABLE x'])).toThrowError(/Invalid PostgreSQL schema name/);
  });

  it('creates compressed custom-format full & schema-only backups, SHA-256 checksums, TOC verification, and secret-free manifests', async () => {
    const { adapter: fullAdapter, calls: fullCalls } = createSyntheticPg17Adapter();
    const fixedDate = new Date('2026-12-30T15:10:00.000Z');

    const fullResult = await runPg17Backup(
      BASE_STAGING_ENV,
      {
        backupType: 'full',
        schemas: ['public'],
        outputDir: tempDir,
        now: fixedDate,
      },
      fullAdapter
    );

    expect(fullResult.ok).toBe(true);
    expect(fullResult.backupType).toBe('full');
    expect(fullResult.projectIdentifier).toBe('stgphoenixdemo01');
    expect(fs.existsSync(fullResult.backupFilePath)).toBe(true);
    expect(fs.existsSync(fullResult.checksumFilePath)).toBe(true);
    expect(fs.existsSync(fullResult.manifestFilePath)).toBe(true);
    expect(fullResult.manifest.backupTimestampUtc).toBe('2026-12-30T15:10:00.000Z');
    expect(fullResult.manifest.postgresClientVersions.majorVersion).toBe(17);
    expect(fullResult.manifest.format).toBe('custom');
    expect(fullResult.manifest.archiveIntegrity.pgRestoreListPassed).toBe(true);
    expect(fullResult.manifest.archiveIntegrity.tocEntryCount).toBe(2);
    expect(fullResult.manifest.selectedTableRowCounts['public.phoenix_state']).toBe(1);
    expect(fullResult.manifest.selectedTableRowCounts['public.students']).toBe(12);
    expect(fullResult.manifest.phoenixStateIntegrity.payloadSha256).toBe(SYNTH_PHOENIX_STATE_SHA);

    // Ensure pg_dump received structured host/user args with --format=custom --compress=6 and NEVER the password in argv
    const pgDumpCall = fullCalls.find(
      (c) => path.basename(c.executable).startsWith('pg_dump') && !c.args.includes('--version')
    );
    expect(pgDumpCall).toBeDefined();
    expect(pgDumpCall?.args).toContain('--format=custom');
    expect(pgDumpCall?.args).toContain('--compress=6');
    expect(pgDumpCall?.args).toContain('--no-owner');
    expect(pgDumpCall?.args).toContain('--no-privileges');
    expect(pgDumpCall?.args.join(' ')).not.toContain('SynthStagePw_9988!');
    expect(pgDumpCall?.args.join(' ')).not.toContain('postgresql://');
    expect(pgDumpCall?.envOverrides?.PGPASSWORD).toBe('SynthStagePw_9988!');

    // Confirm zero passwords or URIs exist inside manifest or checksum files on disk
    const manifestText = fs.readFileSync(fullResult.manifestFilePath, 'utf-8');
    expect(manifestText).not.toContain('SynthStagePw_9988!');
    expect(manifestText).not.toContain('postgresql://');
    const shaFileText = fs.readFileSync(fullResult.checksumFilePath, 'utf-8');
    expect(shaFileText).toBe(
      formatSha256File(fullResult.checksumSha256, path.basename(fullResult.backupFilePath))
    );

    // Schema-only mode
    const { adapter: schemaAdapter, calls: schemaCalls } = createSyntheticPg17Adapter();
    const schemaResult = await runPg17Backup(
      BASE_STAGING_ENV,
      {
        backupType: 'schema-only',
        outputDir: tempDir,
        now: new Date('2026-12-30T15:11:00.000Z'),
      },
      schemaAdapter
    );
    expect(schemaResult.backupType).toBe('schema-only');
    expect(schemaResult.manifest.selectedTableRowCounts['public.students']).toBe(0);
    const schemaDumpCall = schemaCalls.find(
      (c) => path.basename(c.executable).startsWith('pg_dump') && !c.args.includes('--version')
    );
    expect(schemaDumpCall?.args).toContain('--schema-only');
    expect(schemaDumpCall?.args).toContain('--format=custom');
  });

  it('redacts secrets cleanly on pg_dump failure and removes incomplete temp archive', async () => {
    const { adapter: failAdapter } = createSyntheticPg17Adapter({
      dumpExit: 2,
      dumpStderr:
        'pg_dump: failed connecting to postgresql://postgres:SynthStagePw_9988!@db.stgphoenixdemo01.supabase.co:5432/postgres',
    });

    let caughtMessage = '';
    try {
      await runPg17Backup(
        BASE_STAGING_ENV,
        { backupType: 'full', outputDir: tempDir },
        failAdapter
      );
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : '';
    }

    expect(caughtMessage).toContain('pg_dump failed');
    expect(caughtMessage).not.toContain('SynthStagePw_9988!');
    expect(caughtMessage).not.toContain('postgresql://');
    expect(fs.readdirSync(tempDir)).toEqual([]);

    expect(
      sanitizeSecretString(
        'error postgresql://user:MySecret%21Pw@host/db and sb_secret_xyz123',
        ['MySecret!Pw']
      )
    ).not.toMatch(/MySecret|sb_secret_xyz123|postgresql:\/\//);
  });

  it('rejects corrupted checksums, tampered archives, invalid pg_restore TOC, and unsafe restore targets', async () => {
    const { adapter: backupAdapter } = createSyntheticPg17Adapter();
    const backup = await runPg17Backup(
      BASE_STAGING_ENV,
      { backupType: 'full', outputDir: tempDir },
      backupAdapter
    );

    // Unsafe scratch targets: Supabase host, production ref, staging ref, protected DB name, missing confirmation
    expect(() =>
      resolveScratchRestoreConfig(
        {
          ...BASE_STAGING_ENV,
          PHOENIX_PG_SCRATCH_URL:
            'postgresql://postgres:pw@db.fiqfszrqwyjngkolcdoy.supabase.co:5432/phoenix_restore_scratch',
        },
        { confirmScratchRestore: true }
      )
    ).toThrowError(/blocked\/production project 'fiqfszrqwyjngkolcdoy'/);

    expect(() =>
      resolveScratchRestoreConfig(
        {
          ...BASE_STAGING_ENV,
          PHOENIX_PG_SCRATCH_URL:
            'postgresql://postgres:pw@db.stgphoenixdemo01.supabase.co:5432/phoenix_restore_scratch',
        },
        { confirmScratchRestore: true }
      )
    ).toThrowError(/stgphoenixdemo01/);

    expect(() =>
      resolveScratchRestoreConfig(
        {
          ...BASE_STAGING_ENV,
          PHOENIX_PG_SCRATCH_URL: 'postgresql://postgres:pw@127.0.0.1:55432/postgres',
        },
        { confirmScratchRestore: true }
      )
    ).toThrowError(/protected or invalid/);

    expect(() =>
      resolveScratchRestoreConfig(BASE_STAGING_ENV, { confirmScratchRestore: false })
    ).toThrowError(Pg17BackupError);

    expect(() =>
      resolveScratchRestoreConfig(
        { ...BASE_STAGING_ENV, PHOENIX_CONFIRM_SCRATCH_RESTORE: undefined },
        { confirmScratchRestore: true }
      )
    ).toThrowError(/PHOENIX_CONFIRM_SCRATCH_RESTORE/);

    // Invalid pg_restore --list TOC failure rejects archive
    const { adapter: badTocAdapter } = createSyntheticPg17Adapter({ tocExit: 1 });
    await expect(
      runPg17RestoreVerify(
        BASE_STAGING_ENV,
        { backupFilePath: backup.backupFilePath, confirmScratchRestore: true },
        badTocAdapter
      )
    ).rejects.toThrowError(/pg_restore --list failed/);

    // Corrupting the .sha256 file fails verification before touching scratch DB
    const badShaAdapterCalls: RecordedCall[] = [];
    const trackingAdapter: PgProcessAdapter = {
      pathExists: () => false,
      execTool(exe, args, opts) {
        badShaAdapterCalls.push({ executable: exe, args });
        return createSyntheticPg17Adapter().adapter.execTool(exe, args, opts);
      },
    };
    fs.writeFileSync(backup.checksumFilePath, `${'0'.repeat(64)}  file.dump\n`);
    await expect(
      runPg17RestoreVerify(
        BASE_STAGING_ENV,
        { backupFilePath: backup.backupFilePath, confirmScratchRestore: true },
        trackingAdapter
      )
    ).rejects.toThrowError(/Archive SHA-256 mismatch/);
    expect(badShaAdapterCalls.some((c) => path.basename(c.executable).startsWith('pg_restore') && !c.args.includes('--version'))).toBe(false);

    // Restoring correct .sha256 then tampering 1 byte of the .dump triggers size/checksum failure cleanly
    fs.writeFileSync(
      backup.checksumFilePath,
      formatSha256File(backup.checksumSha256, path.basename(backup.backupFilePath))
    );
    const originalBytes = fs.readFileSync(backup.backupFilePath);
    const tamperedBytes = Buffer.from(originalBytes);
    tamperedBytes[0] = tamperedBytes[0] ^ 0xff;
    fs.writeFileSync(backup.backupFilePath, tamperedBytes);
    await expect(
      runPg17RestoreVerify(
        BASE_STAGING_ENV,
        { backupFilePath: backup.backupFilePath, confirmScratchRestore: true },
        createSyntheticPg17Adapter().adapter
      )
    ).rejects.toThrowError(/Archive SHA-256 mismatch/);
  });

  it('verifies clean scratch restoration, row counts, schema integrity, report generation, and parity mismatch failures', async () => {
    const { adapter: backupAdapter } = createSyntheticPg17Adapter();
    const backup = await runPg17Backup(
      BASE_STAGING_ENV,
      { backupType: 'full', outputDir: tempDir },
      backupAdapter
    );

    const { adapter: verifyAdapter } = createSyntheticPg17Adapter();
    const report = await runPg17RestoreVerify(
      BASE_STAGING_ENV,
      {
        backupFilePath: backup.backupFilePath,
        confirmScratchRestore: true,
        dropScratchAfter: true,
        applySupabaseShim: true,
      },
      verifyAdapter
    );

    expect(report.ok).toBe(true);
    expect(report.checksumVerified).toBe(true);
    expect(report.archiveTocVerified).toBe(true);
    expect(report.scratchTarget.droppedAfter).toBe(true);
    expect(report.scratchTarget.database).toBe('phoenix_restore_scratch');
    expect(report.schemaCheck.passed).toBe(true);
    expect(report.schemaCheck.missingTables).toEqual([]);
    expect(report.rowCountCheck.passed).toBe(true);
    expect(report.integrityChecks.invalidIndexCount).toBe(0);
    expect(report.integrityChecks.unvalidatedConstraintCount).toBe(0);
    expect(report.integrityChecks.phoenixStateRevisionMatched).toBe(true);
    expect(report.integrityChecks.phoenixStateSha256Matched).toBe(true);
    expect(fs.existsSync(report.reportFilePath)).toBe(true);

    const reportDiskText = fs.readFileSync(report.reportFilePath, 'utf-8');
    expect(reportDiskText).not.toContain('SynthScratchPw_1122!');
    expect(reportDiskText).not.toContain('postgresql://');

    // Row count mismatch fails cleanly and still records diagnostic report
    const { adapter: mismatchAdapter } = createSyntheticPg17Adapter({
      restoredCounts: { 'public.students': 9 },
      invalidIndexCount: 1,
    });
    await expect(
      runPg17RestoreVerify(
        BASE_STAGING_ENV,
        {
          backupFilePath: backup.backupFilePath,
          confirmScratchRestore: true,
          reportOutPath: path.join(tempDir, 'failed.restore-verify.json'),
        },
        mismatchAdapter
      )
    ).rejects.toThrowError(/Row count mismatch for public\.students/);

    const failedReport = JSON.parse(
      fs.readFileSync(path.join(tempDir, 'failed.restore-verify.json'), 'utf-8')
    );
    expect(failedReport.ok).toBe(false);
    expect(failedReport.integrityChecks.invalidIndexCount).toBe(1);
    expect(failedReport.rowCountCheck.tables['public.students'].matched).toBe(false);
  });

  it('parses backup & restore CLI flags safely and enforces .gitignore coverage for backup artifacts', () => {
    const parsedBackup = parseBackupCliArgs([
      '--env-file',
      '.env.staging',
      '--backup-type',
      'schema-only',
      '--schemas',
      'public,phoenix_v1_archive',
      '--output-dir',
      '.phoenix-backups',
    ]);
    expect(parsedBackup.envFile).toBe('.env.staging');
    expect(parsedBackup.options.backupType).toBe('schema-only');
    expect(parsedBackup.options.schemas).toEqual(['public', 'phoenix_v1_archive']);

    expect(() => parseBackupCliArgs(['--backup-type', 'invalid'])).toThrowError(
      /Invalid --backup-type/
    );
    expect(() => parseRestoreVerifyCliArgs([])).toThrowError(/Missing required --backup-file/);

    const parsedRestore = parseRestoreVerifyCliArgs([
      '--backup-file',
      'archive.dump',
      '--confirm-scratch-restore',
      '--drop-scratch-after',
    ]);
    expect(parsedRestore.options.confirmScratchRestore).toBe(true);
    expect(parsedRestore.options.dropScratchAfter).toBe(true);

    const gitignore = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf-8');
    expect(gitignore).toContain('.phoenix-backups/');
    expect(gitignore).toContain('*.dump');
    expect(gitignore).toContain('*.dump.sha256');
    expect(gitignore).toContain('*.manifest.json');
    expect(gitignore).toContain('*.restore-verify.json');
  });
});
