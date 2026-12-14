Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$PluginId = 'agy-powertools-mods-memo'
$SourceRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"

$RuntimePaths = @(
  'plugin.json',
  'LICENSE',
  'README.md',
  'assets',
  'lib',
  'sidecars'
)

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

foreach ($rel in $RuntimePaths) {
  $src = Join-Path $SourceRoot $rel
  if (-not (Test-Path -LiteralPath $src)) {
    throw "Missing required plugin asset: $rel"
  }
  $dst = Join-Path $TargetDir $rel
  if (Test-Path -LiteralPath $dst) {
    Remove-Item -LiteralPath $dst -Recurse -Force
  }
  Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
}

Write-Host "[ptmod-memo] Installed to $TargetDir"
Write-Host "[ptmod-memo] Personal data stays isolated at $env:USERPROFILE\.gemini\antigravity\plugin_data\$PluginId\memo.json"
Write-Host "[ptmod-memo] Requires Antigravity running with --remote-debugging-port=0 (shared with Agy Powertools)."
