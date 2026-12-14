param(
  [switch]$RemoveData
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$PluginId = 'agy-powertools-mods-memo'
$PluginDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"
$DataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\$PluginId"

if (Test-Path -LiteralPath $PluginDir) {
  Remove-Item -LiteralPath $PluginDir -Recurse -Force
  Write-Host "[ptmod-memo] Removed plugin directory: $PluginDir"
} else {
  Write-Host "[ptmod-memo] Plugin directory not found: $PluginDir"
}

if ($RemoveData) {
  if (Test-Path -LiteralPath $DataDir) {
    Remove-Item -LiteralPath $DataDir -Recurse -Force
    Write-Host "[ptmod-memo] Removed plugin data directory: $DataDir"
  }
} else {
  Write-Host "[ptmod-memo] Preserved user data at: $DataDir (pass -RemoveData to delete it)"
}
