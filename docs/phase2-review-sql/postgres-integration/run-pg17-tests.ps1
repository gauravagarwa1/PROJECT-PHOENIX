$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..\..\..")
$Phase1SqlDir = Join-Path $RepoRoot "supabase\migrations"
$SqlDir = Join-Path $RepoRoot "docs\phase2-review-sql\migrations"

$PgUrl = $env:PHOENIX_PG_TEST_URL
$DockerCmd = Get-Command docker -ErrorAction SilentlyContinue
$PsqlCmd = Get-Command psql -ErrorAction SilentlyContinue
$UseDocker = $false

if ($PgUrl) {
  if ($PgUrl -match 'supabase\.(co|com)|pooler\.|fiqfszrqwyjngkolcdoy' -or $PgUrl -notmatch '^postgres(ql)?://[^/@]+@(127\.0\.0\.1|localhost|postgres|postgres17|host\.docker\.internal)(:[0-9]+)?/') {
    Write-Error "REFUSED: PHOENIX_PG_TEST_URL must point strictly to an isolated local/disposable database host."
    exit 3
  }
}

if (-not $PgUrl -and $DockerCmd) {
  $null = docker info 2>&1
  if ($LASTEXITCODE -eq 0) {
    $UseDocker = $true
    $PgUrl = "postgresql://postgres:phoenix_test_password@127.0.0.1:55432/phoenix_test"
  }
}

if (-not $PgUrl -or (-not $UseDocker -and -not $PsqlCmd)) {
  Write-Error "BLOCKED: Neither Docker with a running daemon nor a local psql client with PHOENIX_PG_TEST_URL is available for disposable PostgreSQL integration testing."
  exit 2
}

$PgBaseUrl = $PgUrl.Substring(0, $PgUrl.LastIndexOf('/'))
$ComposeFile = Join-Path $ScriptDir "docker-compose.postgres17.yml"
$TempSeedSql = Join-Path ([System.IO.Path]::GetTempPath()) "phoenix_canonical_seed_$([System.Diagnostics.Process]::GetCurrentProcess().Id).sql"

function Invoke-PsqlFile {
  param([string]$DbName, [string]$FilePath)
  if ($UseDocker) {
    Get-Content $FilePath -Raw | docker compose -f $ComposeFile exec -T postgres17 psql -U postgres -d $DbName -v ON_ERROR_STOP=1
  } else {
    psql "$PgBaseUrl/$DbName" -v ON_ERROR_STOP=1 -f $FilePath
  }
}

function Invoke-PsqlSql {
  param([string]$DbName, [string]$SqlText, [switch]$AtQuiet)
  $args = @("-v", "ON_ERROR_STOP=1")
  if ($AtQuiet) { $args += @("-At", "-q") }
  if ($UseDocker) {
    $SqlText | docker compose -f $ComposeFile exec -T postgres17 psql -U postgres -d $DbName @args
  } else {
    $SqlText | psql "$PgBaseUrl/$DbName" @args
  }
}

try {
  if ($UseDocker) {
    Write-Host "[PG17] Starting disposable PostgreSQL 17.12 container..."
    docker compose -f $ComposeFile up -d --wait
  }

  # ---------------------------------------------------------------------------
  # PART 1: Focused M1-M4 Integration Suite
  # ---------------------------------------------------------------------------
  $SqlFiles = @(
    (Join-Path $ScriptDir "00_supabase_test_shim.sql"),
    (Join-Path $SqlDir "20261226000000_m1_archive_and_preflight.sql"),
    (Join-Path $SqlDir "20261226010000_m2_uuid_schema.sql"),
    (Join-Path $SqlDir "20261226020000_m3_grants_triggers_indexes_rls.sql"),
    (Join-Path $SqlDir "20261226030000_m4_atomic_rpcs_and_outbox.sql"),
    (Join-Path $ScriptDir "pg17_integration_suite.sql")
  )

  foreach ($File in $SqlFiles) {
    Write-Host "[PG17] Executing $File"
    Invoke-PsqlFile -DbName "phoenix_test" -FilePath $File
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  # Parallel Test A: Two-session guardian invite redemption race
  $RaceHashBytes = [System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes("PG17-RACE-INVITE-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()))
  $RaceHash = ($RaceHashBytes | ForEach-Object { $_.ToString("x2") }) -join ""

  $InsertInviteSql = "INSERT INTO public.guardian_invites (institution_id, student_id, code_hash, invited_parent_email, expires_at, issued_by_account_id) VALUES ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666601', '$RaceHash', '*', now() + interval '1 day', '44444444-4444-4444-8444-444444444407');"
  Invoke-PsqlSql -DbName "phoenix_test" -SqlText $InsertInviteSql | Out-Null

  $Sql1 = "BEGIN;`nSET LOCAL ROLE service_role;`nSELECT public.register_verified_parent_atomic('parent.race.one@example.in', 'Priya Sharma', 'scrypt`$race1`$0123456789abcdef0123456789abcdef', 'adult.a@alpha.edu', '$RaceHash', '+91-9811100001');`nCOMMIT;"
  $Sql2 = "BEGIN;`nSET LOCAL ROLE service_role;`nSELECT public.register_verified_parent_atomic('parent.race.two@example.in', 'Rohan Verma', 'scrypt`$race2`$fedcba9876543210fedcba9876543210', 'adult.a@alpha.edu', '$RaceHash', '+91-9811100002');`nCOMMIT;"

  function Start-ParallelPsql {
    param([string]$DbName, [string]$SqlText)
    $tmpDir = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
    $id = [System.Guid]::NewGuid().ToString("N")
    $tmpIn = Join-Path $tmpDir "phoenix_in_$id.sql"
    $tmpOut = Join-Path $tmpDir "phoenix_out_$id.txt"
    $tmpErr = Join-Path $tmpDir "phoenix_err_$id.txt"
    [System.IO.File]::WriteAllText($tmpIn, $SqlText, [System.Text.UTF8Encoding]::new($false))
    if ($UseDocker) {
      $proc = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", "docker compose -f `"$ComposeFile`" exec -T postgres17 psql -U postgres -d $DbName -v ON_ERROR_STOP=1 -At -q < `"$tmpIn`"") -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr -WindowStyle Hidden -PassThru
    } else {
      $proc = Start-Process -FilePath $PsqlCmd.Source -ArgumentList @("$PgBaseUrl/$DbName", "-v", "ON_ERROR_STOP=1", "-At", "-q", "-f", $tmpIn) -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr -WindowStyle Hidden -PassThru
    }
    $null = $proc.Handle
    return @{ Proc = $proc; InFile = $tmpIn; OutFile = $tmpOut; ErrFile = $tmpErr }
  }

  function Complete-ParallelPsql {
    param($Handle)
    $Handle.Proc.WaitForExit()
    $out = Get-Content $Handle.OutFile -ErrorAction SilentlyContinue
    $err = Get-Content $Handle.ErrFile -Raw -ErrorAction SilentlyContinue
    $code = $Handle.Proc.ExitCode
    Remove-Item $Handle.InFile, $Handle.OutFile, $Handle.ErrFile -ErrorAction SilentlyContinue
    return @{ ExitCode = $code; Output = @($out); Error = $err }
  }

  $h1 = Start-ParallelPsql -DbName "phoenix_test" -SqlText $Sql1
  $h2 = Start-ParallelPsql -DbName "phoenix_test" -SqlText $Sql2
  $r1 = Complete-ParallelPsql $h1
  $r2 = Complete-ParallelPsql $h2
  $Winners = (@($r1.ExitCode, $r2.ExitCode) | Where-Object { $_ -eq 0 }).Count
  if ($Winners -ne 1) {
    throw "Expected exactly 1 concurrent guardian invite winner, got $Winners (err1=$($r1.Error) err2=$($r2.Error))"
  }

  # Parallel Test B: Two-session concurrent rate-limit race (limit=5, 8 total concurrent calls)
  $RlBucket = "pg17-concurrent-rl-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $rlHandles = @()
  for ($w = 0; $w -lt 2; $w++) {
    $batchSql = ""
    for ($i = 0; $i -lt 4; $i++) {
      $batchSql += "BEGIN;`nSET LOCAL ROLE service_role;`nSELECT (res->>'allowed') || '|' || (res->>'attempt_count') || '|' || COALESCE(res->>'blocked_until', 'null') FROM (SELECT public.check_and_record_rate_limit('$RlBucket', 5, 300, 300) AS res) q;`nCOMMIT;`n"
    }
    $rlHandles += Start-ParallelPsql -DbName "phoenix_test" -SqlText $batchSql
  }
  $RlOutputs = @()
  foreach ($rh in $rlHandles) {
    $res = Complete-ParallelPsql $rh
    $RlOutputs += $res.Output
  }

  $AllowedCount = ($RlOutputs | Where-Object { $_ -like "true|*" }).Count
  $BlockedCount = ($RlOutputs | Where-Object { $_ -like "false|*" }).Count
  if ($AllowedCount -ne 5 -or $BlockedCount -ne 3) {
    throw "Expected allowed=5 and blocked=3 across 8 concurrent rate-limit calls, got allowed=$AllowedCount blocked=$BlockedCount"
  }

  # ---------------------------------------------------------------------------
  # PART 2: Full-Chain (Phase 1 x5 -> Canonical Seed -> M1..M4 -> Runtime)
  # ---------------------------------------------------------------------------
  Write-Host "[PG17] Generating canonical seed SQL from src/lib/serverDb.ts..."
  & (Join-Path $RepoRoot "node_modules\.bin\sucrase-node.cmd") (Join-Path $ScriptDir "generate-canonical-seed-sql.ts") $TempSeedSql
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  # Non-empty legacy table rejection verification
  Write-Host "[PG17] Verifying M1 & M2 fail closed on non-empty colliding tables..."
  Invoke-PsqlSql -DbName "postgres" -SqlText "DROP DATABASE IF EXISTS phoenix_nonempty_check;" | Out-Null
  Invoke-PsqlSql -DbName "postgres" -SqlText "CREATE DATABASE phoenix_nonempty_check;" | Out-Null
  foreach ($f in @(
    (Join-Path $ScriptDir "00_roles_auth_only_shim.sql"),
    (Join-Path $Phase1SqlDir "20261204000000_phoenix_schema.sql"),
    (Join-Path $Phase1SqlDir "20261204010000_phoenix_relational_schema.sql"),
    (Join-Path $Phase1SqlDir "20261204020000_phoenix_fk_indexes_and_policies.sql"),
    (Join-Path $Phase1SqlDir "20261204030000_phoenix_phase1_hardening_review.sql"),
    (Join-Path $Phase1SqlDir "20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"),
    $TempSeedSql
  )) {
    Invoke-PsqlFile -DbName "phoenix_nonempty_check" -FilePath $f | Out-Null
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  Invoke-PsqlSql -DbName "phoenix_nonempty_check" -SqlText "INSERT INTO public.login_rate_limits (bucket_key, scope, attempt_count, expires_at) VALUES ('nonempty-legacy-bucket', 'login', 2, now() + interval '1 hour');" | Out-Null
  $m1Handle = Start-ParallelPsql -DbName "phoenix_nonempty_check" -SqlText (Get-Content (Join-Path $SqlDir "20261226000000_m1_archive_and_preflight.sql") -Raw)
  $m1Handle.Proc.WaitForExit()
  $m1Err = Get-Content $m1Handle.ErrFile -Raw -ErrorAction SilentlyContinue
  $m1Code = $m1Handle.Proc.ExitCode
  Remove-Item $m1Handle.InFile, $m1Handle.OutFile, $m1Handle.ErrFile -ErrorAction SilentlyContinue
  if ($m1Code -eq 0) { throw "FAIL: M1 unexpectedly succeeded with non-empty public.login_rate_limits" }
  if ($m1Err -notmatch "public\.login_rate_limits has 1 unexpected row") { throw "FAIL: Unexpected M1 rejection output: $m1Err" }

  # Verify M2 ALSO refuses non-empty relocation if someone bypasses M1
  Invoke-PsqlSql -DbName "phoenix_nonempty_check" -SqlText "CREATE TABLE IF NOT EXISTS public.phoenix_state_archive (archive_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), snapshot_tag text NOT NULL UNIQUE, source_id text NOT NULL, source_revision bigint NOT NULL, payload_sha256 text NOT NULL, payload_bytes integer NOT NULL, payload jsonb NOT NULL, source_updated_at timestamptz, captured_at timestamptz NOT NULL DEFAULT now()); INSERT INTO public.phoenix_state_archive (snapshot_tag, source_id, source_revision, payload_sha256, payload_bytes, payload) VALUES ('pre_phase2_baseline', 'main', 1, 'dummy', 2, '{}'::jsonb);" | Out-Null
  $m2Handle = Start-ParallelPsql -DbName "phoenix_nonempty_check" -SqlText (Get-Content (Join-Path $SqlDir "20261226010000_m2_uuid_schema.sql") -Raw)
  $m2Handle.Proc.WaitForExit()
  $m2Err = Get-Content $m2Handle.ErrFile -Raw -ErrorAction SilentlyContinue
  $m2Code = $m2Handle.Proc.ExitCode
  Remove-Item $m2Handle.InFile, $m2Handle.OutFile, $m2Handle.ErrFile -ErrorAction SilentlyContinue
  if ($m2Code -eq 0) { throw "FAIL: M2 unexpectedly succeeded with non-empty public.login_rate_limits" }
  if ($m2Err -notmatch "refusing non-empty relocation") { throw "FAIL: Unexpected M2 rejection output: $m2Err" }
  Write-Host "[PG17] PASS: Both M1 & M2 rejected non-empty colliding legacy table cleanly."

  # Complete Full Chain
  Write-Host "[PG17] Running full-chain Phase 1 -> Canonical Seed -> M1..M4 -> Runtime..."
  Invoke-PsqlSql -DbName "postgres" -SqlText "DROP DATABASE IF EXISTS phoenix_fullchain;" | Out-Null
  Invoke-PsqlSql -DbName "postgres" -SqlText "CREATE DATABASE phoenix_fullchain;" | Out-Null
  $FullChainFiles = @(
    (Join-Path $ScriptDir "00_roles_auth_only_shim.sql"),
    (Join-Path $Phase1SqlDir "20261204000000_phoenix_schema.sql"),
    (Join-Path $Phase1SqlDir "20261204010000_phoenix_relational_schema.sql"),
    (Join-Path $Phase1SqlDir "20261204020000_phoenix_fk_indexes_and_policies.sql"),
    (Join-Path $Phase1SqlDir "20261204030000_phoenix_phase1_hardening_review.sql"),
    (Join-Path $Phase1SqlDir "20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"),
    $TempSeedSql,
    (Join-Path $SqlDir "20261226000000_m1_archive_and_preflight.sql"),
    (Join-Path $SqlDir "20261226010000_m2_uuid_schema.sql"),
    (Join-Path $SqlDir "20261226020000_m3_grants_triggers_indexes_rls.sql"),
    (Join-Path $SqlDir "20261226030000_m4_atomic_rpcs_and_outbox.sql"),
    (Join-Path $Phase1SqlDir "20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"),
    (Join-Path $ScriptDir "fullchain_assertions.sql")
  )
  foreach ($File in $FullChainFiles) {
    Write-Host "[PG17] Full-chain executing $(Split-Path -Leaf $File)"
    Invoke-PsqlFile -DbName "phoenix_fullchain" -FilePath $File
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  $PgDumpCmd = Get-Command pg_dump -ErrorAction SilentlyContinue
  $Pg17Bin = if ($env:PHOENIX_PG17_BIN_DIR -and (Test-Path (Join-Path $env:PHOENIX_PG17_BIN_DIR "pg_dump.exe"))) {
    $env:PHOENIX_PG17_BIN_DIR
  } elseif (Test-Path "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe") {
    "C:\Program Files\PostgreSQL\17\bin"
  } elseif ($PgDumpCmd -and ((& $PgDumpCmd.Source --version) -match '\b17\.')) {
    Split-Path -Parent $PgDumpCmd.Source
  } else {
    $null
  }

  if ($Pg17Bin) {
    Write-Host "[PG17] Running disposable PostgreSQL 17 backup (full + schema-only) and scratch restore verification..."
    $BackupSmokeDir = Join-Path ([System.IO.Path]::GetTempPath()) "phoenix_pg17_backup_smoke_$([System.Diagnostics.Process]::GetCurrentProcess().Id)"
    New-Item -ItemType Directory -Force -Path $BackupSmokeDir | Out-Null
    try {
      $env:PHOENIX_PG_DISPOSABLE_SOURCE_URL = "$PgBaseUrl/phoenix_fullchain"
      $env:PHOENIX_PG_SCRATCH_URL = "$PgBaseUrl/phoenix_restore_scratch"
      $env:PHOENIX_CONFIRM_SCRATCH_RESTORE = "I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY"

      $fullJson = & (Join-Path $RepoRoot "docs\phase2-review-sql\scripts\pg17-backup.ps1") `
        -DisposableTest -AllowDisposable -BackupType "full" -Schemas "public,phoenix_v1_archive" `
        -OutputDir $BackupSmokeDir -PgBinDir $Pg17Bin -ProjectId "pg17-ps-fullchain" | Out-String
      if ($LASTEXITCODE -ne 0) { throw "pg17-backup.ps1 (full) failed." }
      $fullDump = ($fullJson | ConvertFrom-Json).backupFilePath

      & (Join-Path $RepoRoot "docs\phase2-review-sql\scripts\pg17-restore-verify.ps1") `
        -BackupFile $fullDump -PgBinDir $Pg17Bin -ConfirmScratchRestore -DropScratchAfter `
        -ReportOut (Join-Path $BackupSmokeDir "full.restore-verify.json") | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "pg17-restore-verify.ps1 (full) failed." }

      $schemaJson = & (Join-Path $RepoRoot "docs\phase2-review-sql\scripts\pg17-backup.ps1") `
        -DisposableTest -AllowDisposable -BackupType "schema-only" -Schemas "public,phoenix_v1_archive" `
        -OutputDir $BackupSmokeDir -PgBinDir $Pg17Bin -ProjectId "pg17-ps-schema" | Out-String
      if ($LASTEXITCODE -ne 0) { throw "pg17-backup.ps1 (schema-only) failed." }
      $schemaDump = ($schemaJson | ConvertFrom-Json).backupFilePath

      & (Join-Path $RepoRoot "docs\phase2-review-sql\scripts\pg17-restore-verify.ps1") `
        -BackupFile $schemaDump -PgBinDir $Pg17Bin -ConfirmScratchRestore -DropScratchAfter `
        -ReportOut (Join-Path $BackupSmokeDir "schema.restore-verify.json") | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "pg17-restore-verify.ps1 (schema-only) failed." }
    } finally {
      Remove-Item $BackupSmokeDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  } else {
    Write-Host "[PG17] SKIP backup/restore smoke test: PostgreSQL 17 client binaries not found locally."
  }

  Write-Host "[PG17] All focused M1-M4 AND full-chain SQL migration, security, privacy, race & concurrency checks passed."
}
finally {
  Remove-Item $TempSeedSql -ErrorAction SilentlyContinue
  if ($UseDocker) {
    docker compose -f $ComposeFile down -v | Out-Null
  }
}
