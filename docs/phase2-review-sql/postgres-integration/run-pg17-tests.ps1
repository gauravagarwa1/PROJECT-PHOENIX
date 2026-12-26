$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir "..\..\..")
$SqlDir = Join-Path $RepoRoot "docs\phase2-review-sql\migrations"

$PgUrl = $env:PHOENIX_PG_TEST_URL
$DockerCmd = Get-Command docker -ErrorAction SilentlyContinue
$PsqlCmd = Get-Command psql -ErrorAction SilentlyContinue
$UseDocker = $false

if (-not $PgUrl -and $DockerCmd) {
  $null = docker info 2>&1
  if ($LASTEXITCODE -eq 0) {
    $UseDocker = $true
    $PgUrl = "postgresql://postgres:phoenix_test_password@127.0.0.1:55432/phoenix_test"
  }
}

if (-not $PgUrl -or (-not $UseDocker -and -not $PsqlCmd)) {
  Write-Error "BLOCKED: Neither Docker with a running daemon nor a local psql client with PHOENIX_PG_TEST_URL is available for disposable PostgreSQL 17 integration testing."
  exit 2
}

$ComposeFile = Join-Path $ScriptDir "docker-compose.postgres17.yml"

try {
  if ($UseDocker) {
    Write-Host "[PG17] Starting disposable PostgreSQL 17.12 container..."
    docker compose -f $ComposeFile up -d --wait
  }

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
    if ($UseDocker) {
      Get-Content $File -Raw | docker compose -f $ComposeFile exec -T postgres17 psql -U postgres -d phoenix_test -v ON_ERROR_STOP=1
    } else {
      psql $PgUrl -v ON_ERROR_STOP=1 -f $File
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  # Parallel concurrency tests (guardian invite race & rate-limit race)
  $RaceHashBytes = [System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes("PG17-RACE-INVITE"))
  $RaceHash = ($RaceHashBytes | ForEach-Object { $_.ToString("x2") }) -join ""

  $InsertInviteSql = "INSERT INTO public.guardian_invites (institution_id, student_id, code_hash, invited_parent_email, expires_at, issued_by_account_id) VALUES ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666601', '$RaceHash', 'race@parent.in', now() + interval '1 day', '44444444-4444-4444-8444-444444444407');"
  if ($UseDocker) {
    docker compose -f $ComposeFile exec -T postgres17 psql -U postgres -d phoenix_test -v ON_ERROR_STOP=1 -c $InsertInviteSql
  } else {
    psql $PgUrl -v ON_ERROR_STOP=1 -c $InsertInviteSql
  }

  $Sql1 = "SET LOCAL ROLE service_role; SELECT public.register_verified_parent_atomic('Parent One', 'race@parent.in', 'hash1', 'adult.a@alpha.edu', '$RaceHash', NULL);"
  $Sql2 = "SET LOCAL ROLE service_role; SELECT public.register_verified_parent_atomic('Parent Two', 'race@parent.in', 'hash2', 'adult.a@alpha.edu', '$RaceHash', NULL);"

  $Job1 = Start-Job -ScriptBlock { param($u, $c, $s, $d) if ($u) { docker compose -f $c exec -T postgres17 psql -U postgres -d phoenix_test -v ON_ERROR_STOP=1 -c $s } else { psql $d -v ON_ERROR_STOP=1 -c $s }; $LASTEXITCODE } -ArgumentList $UseDocker, $ComposeFile, $Sql1, $PgUrl
  $Job2 = Start-Job -ScriptBlock { param($u, $c, $s, $d) if ($u) { docker compose -f $c exec -T postgres17 psql -U postgres -d phoenix_test -v ON_ERROR_STOP=1 -c $s } else { psql $d -v ON_ERROR_STOP=1 -c $s }; $LASTEXITCODE } -ArgumentList $UseDocker, $ComposeFile, $Sql2, $PgUrl

  Wait-Job $Job1, $Job2 | Out-Null
  $ExitCodes = @((Receive-Job $Job1 | Select-Object -Last 1), (Receive-Job $Job2 | Select-Object -Last 1))
  Remove-Job $Job1, $Job2
  $Winners = ($ExitCodes | Where-Object { $_ -eq 0 }).Count
  if ($Winners -ne 1) {
    throw "Expected exactly 1 concurrent guardian invite winner, got $Winners"
  }

  Write-Host "[PG17] All SQL migration, security, privacy, and concurrency checks passed."
}
finally {
  if ($UseDocker) {
    docker compose -f $ComposeFile down -v | Out-Null
  }
}
