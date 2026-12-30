param(
  [string]$BackupFile = "",
  [string]$Manifest = "",
  [string]$ChecksumFile = "",
  [string]$ReportOut = "",
  [string]$EnvFile = "",
  [string]$PgBinDir = "",
  [switch]$ConfirmScratchRestore,
  [switch]$DropScratchAfter,
  [switch]$NoSupabaseShim,
  [switch]$Help
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir "..\..\..")).Path
$SucraseBin = Join-Path $RepoRoot "node_modules\.bin\sucrase-node.cmd"
$RestoreTs = Join-Path $ScriptDir "pg17-restore-verify.ts"

if (-not (Test-Path $SucraseBin)) {
  Write-Error "MISSING_RUNNER: '$SucraseBin' not found. Run 'npm ci' from the repository root first."
  exit 2
}

$CliArgs = @($RestoreTs)
if ($Help) {
  $CliArgs += "--help"
} else {
  if ($BackupFile) { $CliArgs += @("--backup-file", $BackupFile) }
  if ($Manifest) { $CliArgs += @("--manifest", $Manifest) }
  if ($ChecksumFile) { $CliArgs += @("--checksum-file", $ChecksumFile) }
  if ($ReportOut) { $CliArgs += @("--report-out", $ReportOut) }
  if ($EnvFile) { $CliArgs += @("--env-file", $EnvFile) }
  if ($PgBinDir) { $CliArgs += @("--pg-bin-dir", $PgBinDir) }
  if ($ConfirmScratchRestore) { $CliArgs += "--confirm-scratch-restore" }
  if ($DropScratchAfter) { $CliArgs += "--drop-scratch-after" }
  if ($NoSupabaseShim) { $CliArgs += "--no-supabase-shim" }
}

Push-Location $RepoRoot
try {
  & $SucraseBin @CliArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
