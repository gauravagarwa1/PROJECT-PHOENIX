param(
  [string]$EnvFile = "",
  [ValidateSet("full", "schema-only")]
  [string]$BackupType = "full",
  [string]$Schemas = "public",
  [string]$OutputDir = ".phoenix-backups",
  [string]$PgBinDir = "",
  [switch]$DisposableTest,
  [switch]$AllowDisposable,
  [string]$ProjectId = "",
  [switch]$SkipSourceCounts,
  [switch]$Help
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir "..\..\..")).Path
$SucraseBin = Join-Path $RepoRoot "node_modules\.bin\sucrase-node.cmd"
$BackupTs = Join-Path $ScriptDir "pg17-backup.ts"

if (-not (Test-Path $SucraseBin)) {
  Write-Error "MISSING_RUNNER: '$SucraseBin' not found. Run 'npm ci' from the repository root first."
  exit 2
}

$CliArgs = @($BackupTs)
if ($Help) {
  $CliArgs += "--help"
} else {
  $CliArgs += @("--backup-type", $BackupType, "--schemas", $Schemas, "--output-dir", $OutputDir)
  if ($EnvFile) { $CliArgs += @("--env-file", $EnvFile) }
  if ($PgBinDir) { $CliArgs += @("--pg-bin-dir", $PgBinDir) }
  if ($DisposableTest) { $CliArgs += "--disposable-test" }
  if ($AllowDisposable) { $CliArgs += "--allow-disposable" }
  if ($ProjectId) { $CliArgs += @("--project-id", $ProjectId) }
  if ($SkipSourceCounts) { $CliArgs += "--skip-source-counts" }
}

Push-Location $RepoRoot
try {
  & $SucraseBin @CliArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
