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
  'bin',
  'lib',
  'sidecars',
  'skills'
)

function Sync-Tree {
  param(
    [Parameter(Mandatory = $true)][string]$Src,
    [Parameter(Mandatory = $true)][string]$Dst
  )
  if (-not (Test-Path -LiteralPath $Src -PathType Container)) {
    Copy-Item -LiteralPath $Src -Destination $Dst -Force
    return
  }
  if (-not (Test-Path -LiteralPath $Dst -PathType Container)) {
    if (Test-Path -LiteralPath $Dst) {
      Remove-Item -LiteralPath $Dst -Force
    }
    New-Item -ItemType Directory -Path $Dst -Force | Out-Null
  }
  $expected = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($item in Get-ChildItem -LiteralPath $Src -Force) {
    [void]$expected.Add($item.Name)
    Sync-Tree -Src $item.FullName -Dst (Join-Path $Dst $item.Name)
  }
  foreach ($existing in Get-ChildItem -LiteralPath $Dst -Force) {
    if (-not $expected.Contains($existing.Name)) {
      Remove-Item -LiteralPath $existing.FullName -Recurse -Force
    }
  }
}

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

foreach ($rel in $RuntimePaths) {
  $src = Join-Path $SourceRoot $rel
  if (-not (Test-Path -LiteralPath $src)) {
    throw "Missing required plugin asset: $rel"
  }
  $dst = Join-Path $TargetDir $rel
  Sync-Tree -Src $src -Dst $dst
}

Write-Host "[ptmod-memo] Installed to $TargetDir"
Write-Host "[ptmod-memo] Personal data stays isolated at $env:USERPROFILE\.gemini\antigravity\plugin_data\$PluginId\memo.json"
Write-Host "[ptmod-memo] Requires Antigravity running with --remote-debugging-port=0 (shared with Agy Powertools)."
